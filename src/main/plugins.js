'use strict';
// Détection des jeux SCS (Steam) et installation automatique du plugin de télémétrie.
const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { resourcesDir } = require('./tts');

const GAMES = [
  { id: 'ets2', name: 'Euro Truck Simulator 2', folder: 'Euro Truck Simulator 2', exe: 'eurotrucks2.exe' },
  { id: 'ats', name: 'American Truck Simulator', folder: 'American Truck Simulator', exe: 'amtrucks.exe' }
];

const bundledDll = () => path.join(resourcesDir(), 'plugin', 'scs-telemetry.dll');
const sha = f => { try { return crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex'); } catch { return null; } };

function steamLibraries() {
  return new Promise(resolve => {
    execFile('reg', ['query', 'HKCU\\Software\\Valve\\Steam', '/v', 'SteamPath'], { windowsHide: true }, (err, out) => {
      const libs = new Set(['C:/Program Files (x86)/Steam', 'C:/Program Files/Steam']);
      const m = !err && /SteamPath\s+REG_SZ\s+(.+)/.exec(out || '');
      if (m) libs.add(m[1].trim());
      for (const root of [...libs]) {
        try {
          const vdf = fs.readFileSync(path.join(root, 'steamapps', 'libraryfolders.vdf'), 'utf8');
          for (const mm of vdf.matchAll(/"path"\s+"([^"]+)"/g)) libs.add(mm[1].replace(/\\\\/g, '\\'));
        } catch {}
      }
      const uniq = new Map();
      for (const l of libs) uniq.set(path.resolve(l).toLowerCase(), path.resolve(l));
      resolve([...uniq.values()]);
    });
  });
}

function isRunning(exe) {
  return new Promise(resolve => execFile('tasklist', ['/FI', `IMAGENAME eq ${exe}`, '/NH'], { windowsHide: true }, (e, out) => resolve(!e && out.toLowerCase().includes(exe))));
}

async function checkGames(extraDirs = []) {
  const libs = await steamLibraries();
  const bundledHash = sha(bundledDll());
  const out = [];
  for (const g of GAMES) {
    const dirs = libs.map(l => path.join(l, 'steamapps', 'common', g.folder)).concat(extraDirs.filter(d => d.toLowerCase().includes(g.folder.toLowerCase())));
    const seen = new Set();
    for (const dir of dirs) {
      const key = path.resolve(dir).toLowerCase();
      if (seen.has(key) || !fs.existsSync(path.join(dir, 'bin', 'win_x64'))) continue;
      seen.add(key);
      const plugins = path.join(dir, 'bin', 'win_x64', 'plugins');
      const dll = path.join(plugins, 'scs-telemetry.dll');
      const installed = fs.existsSync(dll);
      const hash = installed ? sha(dll) : null;
      out.push({ id: g.id, name: g.name, dir, plugins, installed, upToDate: installed && (!bundledHash || hash === bundledHash), running: await isRunning(g.exe) });
    }
  }
  return out;
}

// Copie la DLL ; si le dossier est protégé (Program Files), relance la copie avec les droits administrateur (UAC).
async function installPlugin(dir) {
  const src = bundledDll();
  if (!fs.existsSync(src)) throw new Error('Plugin introuvable dans ZelyDash');
  const g = GAMES.find(x => dir.toLowerCase().includes(x.folder.toLowerCase()));
  if (g && await isRunning(g.exe)) throw new Error(`Ferme ${g.name} avant d'installer le plugin (le jeu verrouille le fichier).`);
  const plugins = path.join(dir, 'bin', 'win_x64', 'plugins');
  const dest = path.join(plugins, 'scs-telemetry.dll');
  try {
    fs.mkdirSync(plugins, { recursive: true });
    fs.copyFileSync(src, dest);
    return { ok: true, elevated: false };
  } catch (e) {
    if (!['EPERM', 'EACCES', 'EBUSY'].includes(e.code)) throw e;
  }
  const ps = `New-Item -ItemType Directory -Force -Path '${plugins.replace(/'/g, "''")}' | Out-Null; Copy-Item -Force -Path '${src.replace(/'/g, "''")}' -Destination '${dest.replace(/'/g, "''")}'`;
  await new Promise((resolve, reject) => {
    execFile('powershell', ['-NoProfile', '-Command', `Start-Process powershell -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-Command',"${ps.replace(/"/g, '`"')}"`],
      { windowsHide: true }, err => err ? reject(new Error('Autorisation administrateur refusée')) : resolve());
  });
  if (!fs.existsSync(dest) || sha(dest) !== sha(src)) throw new Error('La copie a échoué');
  return { ok: true, elevated: true };
}

module.exports = { checkGames, installPlugin, steamLibraries, GAMES };
