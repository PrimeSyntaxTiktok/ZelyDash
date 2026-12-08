'use strict';
const { app, BrowserWindow, Tray, Menu, nativeImage, globalShortcut, ipcMain, screen, shell, Notification } = require('electron');
const path = require('path');
const fs = require('fs');
const { JsonFile, deepMerge } = require('./store');
const { DEFAULT_SETTINGS } = require('./defaults');
const { Telemetry } = require('./telemetry');
const { Server } = require('./server');
const { Tts } = require('./tts');
const { checkGames, installPlugin } = require('./plugins');
const { Updater } = require('./updater');
const { ForegroundWatcher } = require('./foreground');

// Dossier de données alternatif (tests) : ETS2DASH_DATA=C:\chemin
app.setName('ZelyDash');
if (process.env.ETS2DASH_DATA) app.setPath('userData', process.env.ETS2DASH_DATA);
else app.setPath('userData', path.join(app.getPath('appData'), 'ZelyDash'));
const HEADLESS = process.argv.includes('--headless'); // serveur + télémétrie seulement (tests navigateur)

if (!process.env.ETS2DASH_DATA && !app.requestSingleInstanceLock()) { app.quit(); process.exit(0); }

app.setAppUserModelId('com.zelydash.app');
// Les annonces vocales doivent pouvoir jouer sans clic préalable dans la fenêtre
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
// Les overlays transparents sont plus fluides sans le throttling d'arrière-plan
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');

let settings, history, telemetry, server, tts, updater, foreground;
let dashboardWin = null, overlayWin = null, tray = null;
let overlayManual = true;   // basculé par le raccourci
let overlayEdit = false;
let quitting = false;

// ------------------------------------------------------------------ icône (dessinée en mémoire)
function makeIcon(size) {
  const buf = Buffer.alloc(size * size * 4);
  const c = size / 2, R = size / 2 - 0.5;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = x + 0.5 - c, dy = y + 0.5 - c, d = Math.hypot(dx, dy);
    let r = 0, g = 0, b = 0, a = 0;
    if (d <= R) {
      a = Math.max(0, Math.min(1, R - d + 0.5)) * 255;
      r = 0xff; g = 0x8a; b = 0x1f;                                   // disque orange
      if (d < R * 0.78) { r = 0x14; g = 0x17; b = 0x1d; }             // fond sombre
      const ang = Math.atan2(dy, dx);
      if (d > R * 0.55 && d < R * 0.7 && (ang < -0.35 || ang > Math.PI - 0.35 + 0.0) && dy < size * 0.08) { r = 0xff; g = 0xff; b = 0xff; } // arc
      // aiguille
      const nx = Math.cos(-0.8), ny = Math.sin(-0.8);
      const t = dx * nx + dy * ny, perp = Math.abs(-dx * ny + dy * nx);
      if (t > -R * 0.1 && t < R * 0.62 && perp < Math.max(1, size * 0.045)) { r = 0xff; g = 0x8a; b = 0x1f; }
      if (d < R * 0.12) { r = 0xff; g = 0xff; b = 0xff; }
    }
    const i = (y * size + x) * 4;
    buf[i] = b; buf[i + 1] = g; buf[i + 2] = r; buf[i + 3] = a;           // BGRA
  }
  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function appIcon(size) {
  const f = path.join(__dirname, '..', '..', 'assets', 'icon.png');
  if (fs.existsSync(f)) { const img = nativeImage.createFromPath(f); if (!img.isEmpty()) return img.resize({ width: size, height: size, quality: 'best' }); }
  return makeIcon(size);
}

// ------------------------------------------------------------------ fenêtres
function baseUrl() { return `http://127.0.0.1:${server.port}`; }

function logRenderer(win, name) {
  win.webContents.on('console-message', (e) => {
    const lvl = e.level ?? 0;
    if (lvl === 'error' || lvl === 'warning' || lvl >= 2) console.log(`[${name}] ${e.message} (${e.sourceId}:${e.lineNumber})`);
  });
  win.webContents.on('render-process-gone', (_e, d) => console.log(`[${name}] renderer gone: ${d.reason}`));
  win.webContents.on('did-fail-load', (_e, code, desc) => console.log(`[${name}] load failed ${code} ${desc}`));
  win.webContents.on('did-finish-load', () => console.log(`[${name}] chargé`));
}

function createDashboard(show = true) {
  if (dashboardWin && !dashboardWin.isDestroyed()) { if (show) { dashboardWin.show(); dashboardWin.focus(); } return; }
  dashboardWin = new BrowserWindow({
    width: 1480, height: 920, minWidth: 900, minHeight: 600, show: false,
    backgroundColor: '#0e1015', title: 'ZelyDash', icon: appIcon(64),
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#0e1015', symbolColor: '#c9ced8', height: 38 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  logRenderer(dashboardWin, 'dashboard');
  dashboardWin.loadURL(`${baseUrl()}/index.html`);
  dashboardWin.once('ready-to-show', () => { if (show) dashboardWin.show(); });
  dashboardWin.on('close', e => {
    if (!quitting) {
      e.preventDefault();
      dashboardWin.hide();
      if (!settings.data._trayHintShown && Notification.isSupported()) {
        new Notification({ title: 'ZelyDash', icon: appIcon(64), body: 'L\'application continue dans la zone de notification (overlays actifs). Clic droit sur l\'icône pour quitter.' }).show();
        settings.data._trayHintShown = true; settings.save();
      }
    }
  });
  dashboardWin.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

function targetDisplay() {
  const id = settings.data.overlay.displayId;
  return screen.getAllDisplays().find(d => d.id === id) || screen.getPrimaryDisplay();
}

function createOverlay() {
  const d = targetDisplay();
  overlayWin = new BrowserWindow({
    x: d.bounds.x, y: d.bounds.y, width: d.bounds.width, height: d.bounds.height,
    transparent: true, frame: false, resizable: false, movable: false, minimizable: false, maximizable: false,
    skipTaskbar: true, focusable: false, hasShadow: false, show: false, backgroundColor: '#00000000',
    alwaysOnTop: true, fullscreenable: false, title: 'ZelyDash Overlay',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }
  });
  overlayWin.setAlwaysOnTop(true, 'screen-saver');
  overlayWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  overlayWin.setIgnoreMouseEvents(true, { forward: true });
  logRenderer(overlayWin, 'overlay');
  overlayWin.loadURL(`${baseUrl()}/overlay.html`);
  overlayWin.on('closed', () => { overlayWin = null; });
  placeOverlay();
  overlayWin.webContents.once('did-finish-load', updateOverlayVisibility);
}

// Windows réduit les fenêtres à la zone de travail (barre des tâches exclue) : on force la taille de l'écran complet.
function placeOverlay() {
  if (!overlayWin) return;
  const b = targetDisplay().bounds;
  overlayWin.setResizable(true);
  overlayWin.setMinimumSize(b.width, b.height);
  overlayWin.setMaximumSize(b.width, b.height);
  overlayWin.setBounds(b);
  overlayWin.setResizable(false);
}

function overlayShouldShow() {
  const o = settings.data.overlay;
  if (overlayEdit) return true;
  if (!o.enabled || !overlayManual) return false;
  const st = telemetry.status();
  if (o.hideWhenDisconnected && !(st.connected && st.sdkActive)) return false;
  if (o.hideWhenPaused && st.paused) return false;
  // hors du jeu et hors de ZelyDash (navigateur, bureau, autre logiciel…) : rien à l'écran
  if (o.onlyInGame !== false && foreground && !foreground.allowsOverlay()) return false;
  return true;
}

function updateOverlayVisibility() {
  if (!overlayWin) return;
  const show = overlayShouldShow();
  if (show && !overlayWin.isVisible()) { overlayWin.showInactive(); placeOverlay(); overlayWin.setAlwaysOnTop(true, 'screen-saver'); }
  else if (!show && overlayWin.isVisible()) overlayWin.hide();
  refreshTray();
}

function setOverlayEdit(on) {
  overlayEdit = !!on;
  if (!overlayWin) return;
  if (overlayEdit) {
    overlayWin.setIgnoreMouseEvents(false);
    overlayWin.setFocusable(true);
    updateOverlayVisibility();
    overlayWin.focus();
  } else {
    overlayWin.setIgnoreMouseEvents(true, { forward: true });
    overlayWin.setFocusable(false);
    updateOverlayVisibility();
  }
  overlayWin.webContents.send('overlay:editMode', overlayEdit);
  server.broadcast({ t: 'overlayEdit', on: overlayEdit });
  refreshTray();
}

// ------------------------------------------------------------------ tray & raccourcis
function refreshTray() {
  if (!tray) return;
  const o = settings.data.overlay;
  const profiles = Object.keys(o.profiles);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Ouvrir le dashboard', click: () => createDashboard(true) },
    { type: 'separator' },
    { label: 'Overlays visibles', type: 'checkbox', checked: o.enabled && overlayManual, click: m => { overlayManual = m.checked; if (m.checked && !o.enabled) applySettings({ overlay: { enabled: true } }); updateOverlayVisibility(); } },
    { label: 'Mode édition des overlays', type: 'checkbox', checked: overlayEdit, click: m => setOverlayEdit(m.checked) },
    { label: 'Profil d\'overlay', submenu: profiles.map(p => ({ label: p, type: 'radio', checked: p === o.profile, click: () => applySettings({ overlay: { profile: p } }) })) },
    { type: 'separator' },
    { label: settings.data.demo ? 'Mode démo (actif)' : 'Mode démo', type: 'checkbox', checked: !!settings.data.demo, click: m => applySettings({ demo: m.checked }) },
    { label: 'Ouvrir dans le navigateur', click: () => shell.openExternal(baseUrl() + '/') },
    { type: 'separator' },
    { label: 'Quitter', click: () => { quitting = true; app.quit(); } }
  ]));
  const st = telemetry.status();
  tray.setToolTip(`ZelyDash — ${st.mode === 'demo' ? 'démo' : st.connected && st.sdkActive ? 'jeu connecté' : 'en attente du jeu'}`);
}

function registerShortcuts() {
  globalShortcut.unregisterAll();
  const h = settings.data.hotkeys;
  const reg = (acc, fn) => { if (!acc) return; try { if (!globalShortcut.register(acc, fn)) console.warn('raccourci indisponible', acc); } catch (e) { console.warn('raccourci invalide', acc); } };
  reg(h.toggleOverlay, () => { overlayManual = !overlayManual; if (overlayManual && !settings.data.overlay.enabled) applySettings({ overlay: { enabled: true } }); updateOverlayVisibility(); });
  reg(h.editOverlay, () => setOverlayEdit(!overlayEdit));
  reg(h.nextProfile, () => {
    const o = settings.data.overlay, names = Object.keys(o.profiles);
    const next = names[(names.indexOf(o.profile) + 1) % names.length];
    applySettings({ overlay: { profile: next } });
    server.broadcast({ t: 'notify', notify: { id: 'profile-' + Date.now(), level: 'info', title: 'Profil d\'overlay', text: next } });
  });
  reg(h.showDashboard, () => {
    if (dashboardWin && dashboardWin.isVisible() && dashboardWin.isFocused()) dashboardWin.hide(); else createDashboard(true);
  });
}

// ------------------------------------------------------------------ réglages & actions
function applySettings(patch) {
  const before = settings.data;
  settings.data = deepMerge(settings.data, patch);
  // remplacement complet des listes de profils si fourni avec la clé spéciale
  if (patch.overlay && patch.overlay.__replaceProfiles) {
    settings.data.overlay.profiles = patch.overlay.__replaceProfiles;
    delete settings.data.overlay.__replaceProfiles;
  }
  const s = settings.data;
  if (!s.overlay.profiles[s.overlay.profile]) s.overlay.profile = Object.keys(s.overlay.profiles)[0] || 'Conduite';
  settings.save();
  server.broadcast({ t: 'settings', settings: s });

  if (before.rateHz !== s.rateHz) { server.startBroadcastLoop(); if (!s.demo) telemetry.restart(); }
  if (before.demo !== s.demo) telemetry.restart();
  if (JSON.stringify(before.hotkeys) !== JSON.stringify(s.hotkeys)) registerShortcuts();
  if (before.alerts.voiceId !== s.alerts.voiceId || before.alerts.voiceRate !== s.alerts.voiceRate || before.units.speed !== s.units.speed) { tts.stop(); setTimeout(warmupVoice, 300); }
  if (before.overlay.displayId !== s.overlay.displayId) placeOverlay();
  if (before.lan.enabled !== s.lan.enabled || before.lan.port !== s.lan.port) {
    server.restart().then(port => {
      server.broadcast({ t: 'urls', urls: server.urls() });
      for (const w of [dashboardWin, overlayWin]) if (w && !w.isDestroyed() && !w.webContents.getURL().includes(`:${port}/`)) {
        const page = new URL(w.webContents.getURL()).pathname;
        w.loadURL(`${baseUrl()}${page}`);
      }
    }).catch(e => console.error('LAN restart', e));
  }
  updateOverlayVisibility();
  refreshTray();
}

async function onAction(action, args) {
  switch (action) {
    case 'resetSession': telemetry.resetSession(); return true;
    case 'clearHistory': history.data.events = []; history.save(true); server.broadcast({ t: 'historyChanged' }); return true;
    case 'deleteEvent': history.data.events = history.data.events.filter(e => e.ts !== args.ts); history.save(); server.broadcast({ t: 'historyChanged' }); return true;
    case 'importHistory':
      if (Array.isArray(args.events)) { history.data.events = args.events; history.save(true); server.broadcast({ t: 'historyChanged' }); }
      return true;
    case 'clearTrace': telemetry.trace = []; telemetry.lastTracePt = null; server.broadcast({ t: 'trace', points: [] }); return true;
    case 'openDashboard': createDashboard(true); return true;
    case 'toggleOverlay': overlayManual = args.on != null ? !!args.on : !overlayManual; updateOverlayVisibility(); return overlayManual;
    case 'editOverlay': setOverlayEdit(args.on != null ? args.on : !overlayEdit); return overlayEdit;
    case 'restartBridge': telemetry.restart(); return true;
    case 'checkPlugins':
    case 'games': return checkGames();
    case 'installPlugin': {
      try { const r = await installPlugin(args.dir); setTimeout(() => telemetry.restart(), 500); return { ...r, games: await checkGames() }; }
      catch (e) { return { ok: false, error: e.message, games: await checkGames() }; }
    }
    case 'voices': return { voices: tts.voices(), current: tts.voiceId(), available: tts.available() };
    case 'installVoice': {
      try {
        await tts.installVoice(args.id, p => server.broadcast({ t: 'voiceProgress', id: args.id, p }));
        server.broadcast({ t: 'voiceProgress', id: args.id, p: 1, done: true });
        return { ok: true, voices: tts.voices() };
      } catch (e) { server.broadcast({ t: 'voiceProgress', id: args.id, error: e.message }); return { ok: false, error: e.message }; }
    }
    case 'testVoice': playAlert({ level: 'info', sound: true, speak: args.text || 'Bonjour ! Je suis votre copilote ZelyDash. Bonne route.' }, true); return true;
    case 'clearVoiceCache': tts.clearCache(); return true;
    case 'updateState': return updater.state;
    case 'checkUpdate': return updater.check();
    case 'downloadUpdate': updater.download(); return true;
    case 'installUpdate': saveAll('avant-maj'); return updater.install();
    case 'appInfo': return { version: app.getVersion(), packaged: app.isPackaged, data: app.getPath('userData') };
    case 'finishSetup': applySettings({ firstRunDone: true }); return true;
    case 'openPluginFolder': if (args.dir) shell.openPath(args.dir); return true;
    case 'openDataFolder': shell.openPath(app.getPath('userData')); return true;
    case 'displays': return screen.getAllDisplays().map((d, i) => ({ id: d.id, label: `Écran ${i + 1} — ${d.size.width}×${d.size.height}${d.id === screen.getPrimaryDisplay().id ? ' (principal)' : ''}` }));
    case 'debugWindows': {
      const d = targetDisplay();
      return { foreground: foreground ? { ...foreground.state(), allows: foreground.allowsOverlay() } : null, display: d.bounds, workArea: d.workArea, scale: d.scaleFactor, overlay: overlayWin ? overlayWin.getBounds() : null, overlayContent: overlayWin ? overlayWin.getContentBounds() : null, visible: overlayWin ? overlayWin.isVisible() : false };
    }
    case 'testAlert': {
      const n = { id: 'test-' + Date.now(), level: 'warn', title: 'Test d\'alerte', text: 'Voici à quoi ressemble une alerte', speak: 'Attention, la vitesse est limitée à 90.', sound: true };
      server.broadcast({ t: 'notify', notify: n }); playAlert(n, true); return true;
    }
  }
  return null;
}

// ------------------------------------------------------------------ annonces vocales
// Le son est joué UNIQUEMENT par la fenêtre overlay de l'application (jamais par les navigateurs/tablettes),
// une seule fois par alerte : la voix Piper est générée ici puis envoyée en .wav.
async function playAlert(n, force = false) {
  const A = settings.data.alerts;
  if (HEADLESS || (!n.speak && !n.sound)) return;
  const job = { id: n.id || String(Date.now()), level: n.level || 'info', sound: !!(A.sound && n.sound), volume: A.volume ?? 0.7, rate: A.voiceRate || 1 };
  if ((A.voice || force) && n.speak) {
    if (tts.available()) {
      try { job.url = `${baseUrl()}/tts/${await tts.synth(n.speak)}`; } catch (e) { job.text = n.speak; }
    } else job.text = n.speak;
  }
  if (!job.sound && !job.url && !job.text) return;
  const win = [overlayWin, dashboardWin].find(w => w && !w.isDestroyed() && !w.webContents.isLoading());
  if (win) win.webContents.send('audio:play', job);
}

function warmupVoice() {
  if (!tts.available()) return;
  const phrases = ['Il fait nuit. Allumez vos phares.', 'Il fait nuit. Passez en feux de croisement.', 'Le frein de parc est serré.',
    'Le camion a été endommagé.', 'La pression d\'air est basse.', 'Le niveau d\'AdBlue est bas.', 'Vous êtes en retard pour cette livraison.',
    'Bonjour ! Je suis votre copilote ZelyDash. Bonne route.'];
  const mph = settings.data.units.speed === 'mph';
  for (const v of (mph ? [25, 35, 45, 55, 65, 70, 75] : [30, 50, 60, 70, 80, 90, 100, 110, 130])) phrases.push(`Attention, la vitesse est limitée à ${v}.`);
  tts.warmup(phrases);
}

// Récupère les réglages de l'ancienne version (« ETS2 Dashboard ») au premier lancement de ZelyDash
function migrateOldData(dir) {
  try {
    const old = path.join(app.getPath('appData'), 'ETS2 Dashboard');
    if (fs.existsSync(path.join(dir, 'settings.json')) || !fs.existsSync(path.join(old, 'settings.json'))) return;
    fs.mkdirSync(dir, { recursive: true });
    for (const f of ['settings.json', 'history.json']) if (fs.existsSync(path.join(old, f))) fs.copyFileSync(path.join(old, f), path.join(dir, f));
    console.log('[ZelyDash] données de l\'ancienne version reprises');
  } catch (e) { console.warn('migration', e.message); }
}

// ------------------------------------------------------------------ démarrage
app.whenReady().then(async () => {
  const dir = app.getPath('userData');
  if (!process.env.ETS2DASH_DATA) migrateOldData(dir);
  settings = new JsonFile(dir, 'settings.json', DEFAULT_SETTINGS, (raw, merged) => {
    if (raw.overlay && raw.overlay.profiles) merged.overlay.profiles = raw.overlay.profiles;
  });
  history = new JsonFile(dir, 'history.json', { events: [] });
  settings.backup('demarrage'); history.backup('demarrage');
  if (!Array.isArray(history.data.events)) history.data.events = [];

  telemetry = new Telemetry({ settings, history });
  tts = new Tts({ userData: dir, settings });
  updater = new Updater();
  server = new Server({ telemetry, settings, history, onSettingsChanged: applySettings, onAction, ttsDir: tts.cacheDir });
  try { await server.start(); } catch (e) { console.error('Serveur impossible à démarrer', e); app.quit(); return; }

  telemetry.on('frame', f => server.queueFrame(f));
  telemetry.on('status', st => { server.broadcast({ t: 'status', status: st }); updateOverlayVisibility(); });
  telemetry.on('event', ev => server.broadcast({ t: 'event', event: ev }));
  telemetry.on('notify', n => { server.broadcast({ t: 'notify', notify: n }); playAlert(n); });
  telemetry.on('trace', pt => server.broadcast({ t: 'tracePt', pt }));
  telemetry.start();

  foreground = new ForegroundWatcher();
  let fgTimer = null;
  foreground.on('change', () => {
    clearTimeout(fgTimer);
    // petit délai avant de masquer pour éviter un clignotement pendant Alt+Tab
    if (foreground.allowsOverlay()) updateOverlayVisibility(); else fgTimer = setTimeout(updateOverlayVisibility, 350);
  });
  if (!HEADLESS) foreground.start();

  console.log(`[ZelyDash] serveur sur ${server.urls().join(' ')}`);
  if (HEADLESS) return;

  tray = new Tray(appIcon(16));
  tray.on('click', () => createDashboard(true));
  refreshTray();

  createOverlay();
  createDashboard(!(settings.data.startMinimized || process.argv.includes('--hidden')));
  registerShortcuts();

  setTimeout(warmupVoice, 4000);
  updater.on('state', st => {
    server.broadcast({ t: 'update', state: st });
    if (st.status === 'available' && Notification.isSupported()) {
      const nt = new Notification({ title: 'ZelyDash — mise à jour disponible', body: `La version ${st.available.version} est prête à être installée. Cliquez pour l'ouvrir.`, icon: appIcon(64) });
      nt.on('click', () => { createDashboard(true); server.broadcast({ t: 'goto', page: 'updates' }); });
      nt.show();
    }
  });
  if (settings.data.updates.auto) { setTimeout(() => updater.check(), 8000); setInterval(() => updater.check(), 6 * 3600 * 1000); }

  screen.on('display-removed', placeOverlay);
  screen.on('display-metrics-changed', placeOverlay);
});

ipcMain.handle('overlay:setEdit', (_e, on) => { setOverlayEdit(on); return overlayEdit; });
ipcMain.handle('app:displays', () => onAction('displays'));
ipcMain.handle('app:openExternal', (_e, url) => { if (/^https?:\/\//.test(url)) shell.openExternal(url); });
ipcMain.handle('app:openPath', (_e, p) => shell.openPath(p));
ipcMain.on('win:minimize', e => BrowserWindow.fromWebContents(e.sender)?.minimize());

app.on('second-instance', () => createDashboard(true));
// Écrit immédiatement réglages et historique sur le disque (+ copie de secours si tag)
function saveAll(tag) {
  if (settings) { settings.save(true); if (tag) settings.backup(tag); }
  if (history) { history.save(true); if (tag) history.backup(tag); }
}

app.on('before-quit', () => { quitting = true; saveAll(); });
app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  if (telemetry) telemetry.stop();
  if (tts) tts.stop();
  if (foreground) foreground.stop();
  if (settings) settings.save(true);
  if (history) history.save(true);
});
app.on('window-all-closed', () => { /* reste dans la zone de notification */ });
