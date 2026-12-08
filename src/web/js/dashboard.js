// ZelyDash — application principale (fenêtre dashboard et accès navigateur / tablette)
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const { all: WD, list: WLIST } = window.Widgets;

  let page = 'dash';
  let latest = null, rafPending = false;
  const mounted = {};      // page -> [{id, inst, el}]

  // ------------------------------------------------------------------ petites aides
  const getPath = (obj, p) => p.split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
  const patchFor = (p, v) => p.split('.').reduceRight((acc, k) => ({ [k]: acc }), v);
  const setSetting = (p, v) => Core.patchSettings(patchFor(p, v));
  const fmtKey = k => k ? k.replace('CommandOrControl', 'Ctrl').split('+').map(x => `<kbd>${F.esc(x)}</kbd>`).join('<i class="plus">+</i>') : '<span class="muted">aucun</span>';
  const bindings = [];
  // Actions sur le PC (plugin, voix) : depuis l'application ou ce PC, pas depuis une tablette
  const LOCAL = Core.isElectron || ['127.0.0.1', 'localhost'].includes(location.hostname);

  function toast(text, kind = '') {
    let box = $('#toasts');
    if (!box) { box = document.createElement('div'); box.id = 'toasts'; document.body.appendChild(box); }
    const t = document.createElement('div'); t.className = 'tst ' + kind; t.innerHTML = text;
    box.appendChild(t);
    setTimeout(() => { t.classList.add('out'); setTimeout(() => t.remove(), 300); }, 4200);
  }

  // Une ligne de réglage : libellé + explication à gauche, contrôle à droite.
  function field(container, label, path, type, opts = {}) {
    const row = document.createElement('div');
    row.className = 'srow' + (opts.sub ? ' sub' : '');
    row.innerHTML = `<div class="sl"><b>${label}</b>${opts.hint ? `<small>${opts.hint}</small>` : ''}</div><div class="sc"></div>`;
    const sc = row.querySelector('.sc');
    let ctl, out = null;
    const cur = getPath(Core.settings, path);
    if (type === 'switch') {
      const wrap = document.createElement('label'); wrap.className = 'switch';
      wrap.innerHTML = '<input type="checkbox"><i></i>'; ctl = wrap.firstChild; ctl.checked = !!cur;
      ctl.onchange = () => setSetting(path, ctl.checked);
      sc.appendChild(wrap);
    } else if (type === 'select') {
      ctl = document.createElement('select');
      for (const [v, t] of opts.options) { const o = document.createElement('option'); o.value = v; o.textContent = t; ctl.appendChild(o); }
      ctl.value = cur == null ? 'null' : String(cur);
      ctl.onchange = () => setSetting(path, opts.number ? Number(ctl.value) : ctl.value === 'null' ? null : ctl.value);
      sc.appendChild(ctl);
    } else if (type === 'number') {
      ctl = document.createElement('input'); ctl.type = 'number';
      if (opts.min != null) ctl.min = opts.min; if (opts.max != null) ctl.max = opts.max; if (opts.step != null) ctl.step = opts.step;
      ctl.value = cur;
      ctl.onchange = () => { const v = Number(ctl.value); if (isFinite(v)) setSetting(path, v); };
      sc.appendChild(ctl);
      if (opts.unit) { const u = document.createElement('span'); u.className = 'unit'; u.textContent = opts.unit; sc.appendChild(u); }
    } else if (type === 'range') {
      ctl = document.createElement('input'); ctl.type = 'range';
      ctl.min = opts.min; ctl.max = opts.max; ctl.step = opts.step; ctl.value = cur;
      out = document.createElement('span'); out.className = 'rval';
      const fmt = opts.fmt || (v => v);
      out.textContent = fmt(Number(cur));
      ctl.oninput = () => { out.textContent = fmt(Number(ctl.value)); clearTimeout(ctl.__t); ctl.__t = setTimeout(() => setSetting(path, Number(ctl.value)), 120); };
      sc.appendChild(ctl); sc.appendChild(out);
      ctl.__fmt = fmt; ctl.__out = out;
    } else if (type === 'color') {
      ctl = document.createElement('input'); ctl.type = 'color'; ctl.value = cur;
      ctl.oninput = () => setSetting(path, ctl.value);
      sc.appendChild(ctl);
    } else if (type === 'hotkey') {
      ctl = document.createElement('input'); ctl.type = 'text'; ctl.className = 'hotkey'; ctl.value = (cur || '').replace('CommandOrControl', 'Ctrl'); ctl.placeholder = 'Aucun';
      ctl.onkeydown = e => {
        e.preventDefault();
        if (e.key === 'Backspace' || e.key === 'Delete') { ctl.value = ''; setSetting(path, ''); return; }
        if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;
        const parts = [];
        if (e.ctrlKey) parts.push('CommandOrControl'); if (e.altKey) parts.push('Alt'); if (e.shiftKey) parts.push('Shift');
        let k = e.key.length === 1 ? e.key.toUpperCase() : e.key;
        if (k === ' ') k = 'Space';
        parts.push(k);
        const acc = parts.join('+');
        ctl.value = acc.replace('CommandOrControl', 'Ctrl'); setSetting(path, acc);
      };
      sc.appendChild(ctl);
    }
    container.appendChild(row);
    bindings.push({ ctl, path, type, row, dep: opts.dep });
    return ctl;
  }
  function refreshBindings() {
    for (const b of bindings) {
      if (b.dep) b.row.classList.toggle('off', !getPath(Core.settings, b.dep));
      if (document.activeElement === b.ctl) continue;
      const v = getPath(Core.settings, b.path);
      if (b.type === 'switch') b.ctl.checked = !!v;
      else if (b.type === 'hotkey') b.ctl.value = (v || '').replace('CommandOrControl', 'Ctrl');
      else if (b.type === 'select') b.ctl.value = v == null ? 'null' : String(v);
      else { b.ctl.value = v == null ? '' : String(v); if (b.ctl.__out) b.ctl.__out.textContent = b.ctl.__fmt(Number(v)); }
    }
  }

  // ------------------------------------------------------------------ navigation
  function showPage(p, tab) {
    page = p;
    $$('nav.side a').forEach(a => a.classList.toggle('active', a.dataset.page === p));
    $$('.page').forEach(s => s.classList.toggle('active', s.id === 'page-' + p));
    if (location.hash !== '#' + p) history.replaceState(null, '', '#' + p);
    if (p === 'stats') renderStats();
    if (p === 'history') renderHistory();
    if (p === 'settings') { if (tab) showTab(tab); renderGamesBox($('#pluginBox')); refreshUpdate(); }
    if (p === 'raw') rawBuilt = false;
    if (p === 'overlays') renderOverlayPage();
    if (p === 'alerts') renderVoices();
    $('main').scrollTop = 0;
    schedule();
  }
  $$('nav.side a').forEach(a => a.onclick = () => showPage(a.dataset.page));
  window.addEventListener('hashchange', () => { const p = location.hash.slice(1); if (p !== page && $('#page-' + p)) showPage(p); });

  function showTab(t) {
    $$('#setTabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === t));
    $$('#page-settings .tab').forEach(s => s.classList.toggle('active', s.dataset.tab === t));
    if (t === 'game') renderGamesBox($('#pluginBox'));
    if (t === 'updates') refreshUpdate();
  }
  $$('#setTabs button').forEach(b => b.onclick = () => showTab(b.dataset.tab));

  // ------------------------------------------------------------------ montage des widgets
  function mountWidget(container, id, opts = {}) {
    const def = WD[id]; if (!def) return null;
    const card = document.createElement('div');
    card.className = 'card' + (opts.span > 1 ? ' span' + opts.span : '');
    card.dataset.id = id;
    card.innerHTML = `<div class="card-head"><span>${def.name}</span><span class="spacer"></span>${opts.controls ? '<button data-a="span" title="Changer la largeur">⇔</button><button data-a="hide" title="Masquer ce widget">✕</button>' : ''}</div><div class="card-body"></div>`;
    container.appendChild(card);
    const inst = def.create(card.querySelector('.card-body'), { overlay: false });
    return { id, inst, el: card };
  }
  function unmount(p) { (mounted[p] || []).forEach(m => m.inst.destroy && m.inst.destroy()); mounted[p] = []; }

  // ------------------------------------------------------------------ tableau de bord
  function dashList() {
    const cur = (Core.settings.dashboard.widgets || []).filter(w => WD[w.id]);
    for (const def of WLIST) if (!cur.find(w => w.id === def.id)) cur.push({ id: def.id, enabled: false, span: 1 });
    return cur;
  }
  function saveDash(list) { Core.patchSettings({ dashboard: { widgets: list } }); }

  function renderDash() {
    unmount('dash');
    const grid = $('#dashGrid'); grid.innerHTML = '';
    const list = dashList();
    for (const w of list.filter(w => w.enabled)) {
      const m = mountWidget(grid, w.id, { span: w.span, controls: true });
      if (!m) continue;
      mounted.dash.push(m);
      const card = m.el; card.draggable = true;
      card.querySelector('[data-a=span]').onclick = () => { const l = dashList(); const it = l.find(x => x.id === w.id); it.span = it.span >= 3 ? 1 : it.span + 1; saveDash(l); };
      card.querySelector('[data-a=hide]').onclick = () => { const l = dashList(); l.find(x => x.id === w.id).enabled = false; saveDash(l); };
      card.addEventListener('dragstart', e => { card.classList.add('dragging'); e.dataTransfer.setData('text/plain', w.id); });
      card.addEventListener('dragend', () => card.classList.remove('dragging'));
      card.addEventListener('dragover', e => { e.preventDefault(); card.classList.add('dropover'); });
      card.addEventListener('dragleave', () => card.classList.remove('dropover'));
      card.addEventListener('drop', e => {
        e.preventDefault(); card.classList.remove('dropover');
        const from = e.dataTransfer.getData('text/plain'); if (from === w.id) return;
        const l = dashList(); const a = l.findIndex(x => x.id === from), item = l.splice(a, 1)[0];
        const b = l.findIndex(x => x.id === w.id); l.splice(b, 0, item); saveDash(l);
      });
    }
    renderDashCustom();
    schedule();
  }

  function renderDashCustom() {
    const box = $('#dashCustomList'); const list = dashList();
    const cats = {};
    for (const w of list) { const d = WD[w.id]; (cats[d.cat] = cats[d.cat] || []).push([w, d]); }
    box.innerHTML = Object.entries(cats).map(([c, items]) => `<div class="cat-title">${c}</div><div class="wlist">${items.map(([w, d]) => `
      <label class="witem compact ${w.enabled ? 'on' : ''}"><div class="wtxt"><b>${d.name}</b><small>${d.desc}</small></div>
      <span class="switch"><input type="checkbox" data-id="${w.id}" ${w.enabled ? 'checked' : ''}><i></i></span></label>`).join('')}</div>`).join('');
    box.querySelectorAll('[data-id]').forEach(ctl => ctl.onchange = () => {
      const l = dashList(); l.find(x => x.id === ctl.dataset.id).enabled = ctl.checked; saveDash(l);
    });
  }
  $('#dashCustomize').onclick = () => $('#dashCustom').classList.toggle('hidden');
  $('#dashCustomClose').onclick = () => $('#dashCustom').classList.add('hidden');

  // Jeux détectés (mis en cache pour la bannière)
  let gamesCache = null, gamesAt = 0;
  async function getGames(force) {
    if (!force && gamesCache && Date.now() - gamesAt < 30000) return gamesCache;
    try { gamesCache = await Core.action('games') || []; gamesAt = Date.now(); } catch { gamesCache = gamesCache || []; }
    return gamesCache;
  }

  async function renderBanner() {
    const st = Core.status, b = $('#dashBanner');
    let html = '';
    if (st.serverDown) html = `<div class="banner warn"><span class="dot warn"></span><div>Connexion à ZelyDash perdue… reconnexion en cours.</div></div>`;
    else if (st.mode === 'demo') html = `<div class="banner"><span class="dot warn"></span><div><b>Mode démo</b> — les données sont simulées.</div><span class="spacer"></span><button class="btn" data-act="nodemo">Utiliser le vrai jeu</button></div>`;
    else if (!st.connected) {
      const games = LOCAL ? await getGames() : [];
      const missing = games.filter(g => !g.installed || !g.upToDate);
      if (missing.length) html = `<div class="banner warn"><span class="dot warn"></span><div><b>Le plugin de ZelyDash n'est pas installé${missing.length < games.length ? ' pour tous tes jeux' : ''}.</b><br><span class="muted">Sans lui, le jeu ne peut pas envoyer ses informations. L'installation prend 2 secondes.</span></div><span class="spacer"></span><button class="btn primary" data-act="plugin">Installer le plugin</button></div>`;
      else if (games.length) html = `<div class="banner"><span class="dot warn"></span><div><b>En attente du jeu.</b> Lance ${F.esc(games.map(g => g.name).join(' ou '))}. Au premier lancement, le jeu affiche un message sur les « fonctions SDK avancées » : clique sur <b>OK</b>.</div></div>`;
      else html = `<div class="banner"><span class="dot warn"></span><div><b>En attente du jeu.</b> Lance Euro Truck Simulator 2 ou American Truck Simulator.</div><span class="spacer"></span><button class="btn" data-act="plugin">Vérifier le plugin</button></div>`;
    }
    if (b.__html !== html) {
      b.__html = html; b.innerHTML = html;
      b.querySelectorAll('[data-act=plugin]').forEach(x => x.onclick = () => showPage('settings', 'game'));
      b.querySelectorAll('[data-act=nodemo]').forEach(x => x.onclick = () => setSetting('demo', false));
    }
  }

  // ------------------------------------------------------------------ boucle de rendu
  function schedule() {
    if (rafPending) return; rafPending = true;
    requestAnimationFrame(() => {
      rafPending = false;
      const f = latest, ctx = { overlay: false };
      const list = page === 'dash' ? mounted.dash : page === 'map' ? mounted.map : null;
      if (list) for (const m of list) { try { m.inst.update(f, ctx); } catch (e) { console.error(m.id, e); } }
      if (page === 'raw') renderRaw(f);
    });
  }

  function renderStatus() {
    const st = Core.status, f = latest;
    const dot = $('#stDot');
    dot.className = 'dot ' + (st.serverDown ? 'bad' : st.mode === 'demo' ? 'warn' : st.connected && st.sdkActive ? 'ok' : 'warn');
    $('#stText').textContent = st.serverDown ? 'Application déconnectée' : st.mode === 'demo' ? 'Mode démo' : st.connected ? (st.sdkActive ? (st.paused ? 'Jeu en pause' : 'Jeu connecté') : 'Plugin trouvé, jeu inactif') : 'En attente du jeu';
    $('#stGame').textContent = f && f.sdk.active ? `${f.sdk.game === 'ats' ? 'ATS' : 'ETS2'} ${f.sdk.gameVersion}` : '–';
    renderBanner();
  }

  // ------------------------------------------------------------------ overlays
  let ovBuilt = false;
  function buildOverlayForms() {
    const g = $('#ovGeneral'); g.innerHTML = '';
    field(g, 'Afficher les overlays', 'overlay.enabled', 'switch', { hint: 'Interrupteur général.' });
    field(g, 'Masquer quand le jeu est fermé', 'overlay.hideWhenDisconnected', 'switch', { hint: 'Les overlays n\'apparaissent que pendant que tu joues.' });
    field(g, 'Masquer pendant la pause', 'overlay.hideWhenPaused', 'switch');
    field(g, 'Seulement dans le jeu ou ZelyDash', 'overlay.onlyInGame', 'switch', { hint: 'Les overlays disparaissent dès que tu passes sur une autre fenêtre (navigateur, bureau, Discord…) et reviennent quand tu retournes dans le jeu.' });
    const disp = field(g, 'Écran', 'overlay.displayId', 'select', { number: false, options: [['null', 'Écran principal']], hint: 'Si tu as plusieurs écrans : celui où tourne le jeu.' });
    disp.onchange = () => setSetting('overlay.displayId', disp.value === 'null' ? null : Number(disp.value));
    Core.action('displays').then(list => {
      disp.innerHTML = `<option value="null">Écran principal</option>` + (list || []).map(d => `<option value="${d.id}">${F.esc(d.label)}</option>`).join('');
      disp.value = Core.settings.overlay.displayId == null ? 'null' : String(Core.settings.overlay.displayId);
    }).catch(() => {});
    field(g, 'Taille du texte', 'theme.overlayFontScale', 'range', { min: 0.7, max: 1.6, step: 0.05, fmt: v => Math.round(v * 100) + ' %' });
    field(g, 'Fluidité', 'overlay.fps', 'select', { number: true, options: [[10, '10 images/s (très léger)'], [15, '15 images/s'], [20, '20 images/s (recommandé)'], [30, '30 images/s'], [60, '60 images/s (plus gourmand)']], hint: 'Plus c\'est haut, plus c\'est fluide, mais plus ça consomme.' });

    const o = $('#ovOpacity'); o.innerHTML = '';
    field(o, 'Même transparence pour tous', 'overlay.globalOpacity.enabled', 'switch', { hint: 'Cochée : un seul réglage pour tous les widgets. Décochée : chaque widget a son propre réglage (liste ci-dessous, ou clic droit en mode placement).' });
    field(o, 'Opacité de tous les widgets', 'overlay.globalOpacity.value', 'range', { min: 0.15, max: 1, step: 0.05, sub: true, dep: 'overlay.globalOpacity.enabled', fmt: v => Math.round(v * 100) + ' %' });
    ovBuilt = true;
  }

  function renderOverlayPage() {
    if (!Core.settings) return;
    if (!ovBuilt) buildOverlayForms();
    const o = Core.settings.overlay;
    $('#ovProfile').innerHTML = Object.keys(o.profiles).map(p => `<option ${p === o.profile ? 'selected' : ''}>${F.esc(p)}</option>`).join('');
    const h = Core.settings.hotkeys;
    $('#hkToggle').innerHTML = fmtKey(h.toggleOverlay); $('#hkEdit').innerHTML = fmtKey(h.editOverlay); $('#hkProfile').innerHTML = fmtKey(h.nextProfile);
    const prof = o.profiles[o.profile] || { widgets: {} };
    const global = o.globalOpacity && o.globalOpacity.enabled;
    const cats = {};
    for (const d of WLIST) (cats[d.cat] = cats[d.cat] || []).push(d);
    $('#ovList').innerHTML = Object.entries(cats).map(([c, defs]) => `<div class="cat-title">${c}</div><div class="wlist">${defs.map(d => {
      const w = prof.widgets[d.id] || {};
      return `<div class="witem ${w.enabled ? 'on' : ''}"><div class="wtxt"><b>${d.name}</b><small>${d.desc}</small>
        <div class="wopts">
          <label>Taille <input type="range" min="0.4" max="2.5" step="0.05" value="${w.scale || 1}" data-id="${d.id}" data-f="scale"></label>
          <label class="${global ? 'dis' : ''}" title="${global ? 'Réglée pour tous les widgets (Transparence)' : ''}">Opacité <input type="range" min="0.15" max="1" step="0.05" value="${global ? o.globalOpacity.value : (w.opacity ?? 1)}" data-id="${d.id}" data-f="opacity" ${global ? 'disabled' : ''}></label>
          <label class="check"><input type="checkbox" data-id="${d.id}" data-f="background" ${w.background !== false ? 'checked' : ''}> Fond</label>
        </div></div>
        <label class="switch"><input type="checkbox" data-id="${d.id}" data-f="enabled" ${w.enabled ? 'checked' : ''}><i></i></label></div>`;
    }).join('')}</div>`).join('');
    $('#ovList').querySelectorAll('[data-id]').forEach(ctl => {
      ctl.onchange = () => {
        const id = ctl.dataset.id, f = ctl.dataset.f;
        const cur = (Core.settings.overlay.profiles[Core.settings.overlay.profile].widgets || {})[id];
        const val = ctl.type === 'checkbox' ? ctl.checked : Number(ctl.value);
        const base = cur ? {} : { x: 0.4, y: 0.4, scale: 1, opacity: 1, background: true };
        Core.patchSettings({ overlay: { profiles: { [Core.settings.overlay.profile]: { widgets: { [id]: { ...base, [f]: val } } } } } });
      };
    });
  }
  $('#ovProfile').onchange = e => setSetting('overlay.profile', e.target.value);
  $('#ovEdit').onclick = () => Core.action('editOverlay', { on: true });
  const profilesCopy = () => JSON.parse(JSON.stringify(Core.settings.overlay.profiles));
  $('#ovNewProfile').onclick = () => {
    const name = prompt('Nom du nouveau profil :'); if (!name) return;
    const p = profilesCopy(); p[name] = { widgets: {} };
    Core.patchSettings({ overlay: { __replaceProfiles: p, profile: name } });
  };
  $('#ovDupProfile').onclick = () => {
    const o = Core.settings.overlay; const name = prompt('Nom de la copie :', o.profile + ' (copie)'); if (!name) return;
    const p = profilesCopy(); p[name] = JSON.parse(JSON.stringify(p[o.profile]));
    Core.patchSettings({ overlay: { __replaceProfiles: p, profile: name } });
  };
  $('#ovRenProfile').onclick = () => {
    const o = Core.settings.overlay; const name = prompt('Nouveau nom :', o.profile); if (!name || name === o.profile) return;
    const p = profilesCopy(); p[name] = p[o.profile]; delete p[o.profile];
    Core.patchSettings({ overlay: { __replaceProfiles: p, profile: name } });
  };
  $('#ovDelProfile').onclick = () => {
    const o = Core.settings.overlay; if (Object.keys(o.profiles).length < 2) return alert('Il faut garder au moins un profil.');
    if (!confirm(`Supprimer le profil « ${o.profile} » ?`)) return;
    const p = profilesCopy(); delete p[o.profile];
    Core.patchSettings({ overlay: { __replaceProfiles: p, profile: Object.keys(p)[0] } });
  };

  // ------------------------------------------------------------------ historique & statistiques
  let historyCache = null;
  async function loadHistory(force) {
    if (!historyCache || force) historyCache = (await (await fetch('/api/history')).json()).events || [];
    return historyCache;
  }
  Core.on('event', e => { if (historyCache) historyCache.push(e); if (page === 'history') renderHistory(); if (page === 'stats') renderStats(); });
  Core.on('historyChanged', () => { historyCache = null; if (page === 'history') renderHistory(); if (page === 'stats') renderStats(); });

  let sortKey = 'ts', sortDir = -1;
  async function renderHistory() {
    const evs = await loadHistory();
    const filt = $('#histFilter').value, q = $('#histSearch').value.trim().toLowerCase();
    let rows = evs.filter(e => (!filt || e.kind === filt) && (!q || JSON.stringify(e).toLowerCase().includes(q)));
    rows = rows.slice().sort((a, b) => { const x = a[sortKey] ?? '', y = b[sortKey] ?? ''; return (x > y ? 1 : x < y ? -1 : 0) * sortDir; });
    const cols = [['ts', 'Date'], ['kind', 'Type'], ['detail', 'Détail'], ['gameTime', 'Heure jeu'], ['amount', 'Montant'], ['', '']];
    $('#histTable').innerHTML = `<thead><tr>${cols.map(([k, l]) => `<th data-k="${k}">${l}${k === sortKey ? (sortDir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}</tr></thead><tbody>${rows.slice(0, 2000).map(e => `<tr>
      <td>${new Date(e.ts).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' })}</td>
      <td>${EventFmt.label(e.kind)}${e.demo ? ' <span class="tag">démo</span>' : ''}</td>
      <td class="muted">${EventFmt.detail(e)}</td>
      <td class="muted">${e.gameTime != null ? F.gameDayShort(e.gameTime) + ' ' + F.gameClock(e.gameTime) : ''}</td>
      <td class="num ${e.amount > 0 ? 'good' : e.amount < 0 ? 'bad' : ''}">${e.amount ? F.money(e.amount, e.game) : ''}</td>
      <td><button class="btn-mini" data-del="${e.ts}" title="Supprimer">✕</button></td></tr>`).join('')}</tbody>`;
    if (!rows.length) $('#histTable').innerHTML += `<tr><td colspan="6" class="muted">Aucun événement. Les livraisons, amendes, péages… s'enregistrent automatiquement pendant que tu joues.</td></tr>`;
    $('#histTable').querySelectorAll('th[data-k]').forEach(th => th.onclick = () => { if (!th.dataset.k) return; if (sortKey === th.dataset.k) sortDir *= -1; else { sortKey = th.dataset.k; sortDir = -1; } renderHistory(); });
    $('#histTable').querySelectorAll('[data-del]').forEach(b => b.onclick = () => { if (confirm('Supprimer cet événement ?')) Core.action('deleteEvent', { ts: Number(b.dataset.del) }); });
  }
  $('#histFilter').onchange = renderHistory;
  $('#histSearch').oninput = renderHistory;
  $('#histClear').onclick = () => { if (confirm('Effacer définitivement tout l\'historique ? (pense à faire une sauvegarde JSON avant)')) Core.action('clearHistory'); };
  $('#histExport').onclick = async () => {
    const evs = await loadHistory(true);
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify({ events: evs }, null, 1)], { type: 'application/json' }));
    a.download = `zelydash-historique-${new Date().toISOString().slice(0, 10)}.json`; a.click();
  };
  $('#histImport').onclick = () => $('#histFile').click();
  $('#histFile').onchange = async e => {
    const file = e.target.files[0]; if (!file) return;
    try {
      const data = JSON.parse(await file.text()); const evs = Array.isArray(data) ? data : data.events;
      if (!Array.isArray(evs)) throw new Error('format');
      if (confirm(`Remplacer l'historique actuel par ${evs.length} événements ?`)) await Core.action('importHistory', { events: evs });
    } catch { alert('Fichier invalide.'); }
    e.target.value = '';
  };

  async function renderStats() {
    const evs = await loadHistory();
    const days = Number($('#statRange').value);
    const since = days ? (days === 1 ? new Date(new Date().setHours(0, 0, 0, 0)).getTime() : Date.now() - days * 864e5) : 0;
    const demo = Core.status.mode === 'demo';
    const E = evs.filter(e => e.ts >= since && !!e.demo === demo);
    const del = E.filter(e => e.kind === 'delivered');
    const income = del.reduce((s, e) => s + (e.amount || 0), 0);
    const exp = E.filter(e => e.amount < 0).reduce((s, e) => s - e.amount, 0);
    const km = del.reduce((s, e) => s + (e.distanceKm || 0), 0);
    const xp = del.reduce((s, e) => s + (e.xp || 0), 0);
    const avgDmg = del.length ? del.reduce((s, e) => s + (e.cargoDamage || 0), 0) / del.length : 0;
    const tile = (l, v, c = '') => `<div class="stat"><span>${l}</span><b class="${c}">${v}</b></div>`;
    $('#statTiles').innerHTML = tile('Livraisons', del.length) + tile('Revenus', F.money(income), 'good') + tile('Dépenses', F.money(exp), 'bad') + tile('Bénéfice net', F.money(income - exp)) +
      tile('Distance livrée', `${F.n(U.distKm(km))} ${U.distUnit()}`) + tile('Revenu moyen / ' + U.distUnit(), km ? F.money(income / U.distKm(km)) : '–') + tile('XP gagnée', F.n(xp)) +
      tile('Dégâts moyens', F.pct(avgDmg, 1)) + tile('Amendes', E.filter(e => e.kind === 'fine').length) + tile('Annulations', E.filter(e => e.kind === 'cancelled').length);

    // revenus par jour
    const byDay = new Map();
    const nDays = days || Math.max(1, Math.ceil((Date.now() - (E[0] ? E[0].ts : Date.now())) / 864e5));
    const span = Math.min(nDays, 60);
    for (let i = span - 1; i >= 0; i--) { const d = new Date(Date.now() - i * 864e5); byDay.set(d.toDateString(), 0); }
    for (const e of E) { const k = new Date(e.ts).toDateString(); if (byDay.has(k)) byDay.set(k, byDay.get(k) + (e.amount || 0)); }
    drawBars($('#chartIncome'), [...byDay.entries()]);

    const groupSum = (arr, key, val = e => e.amount) => { const m = {}; for (const e of arr) { const k = key(e) || '?'; m[k] = (m[k] || 0) + val(e); } return Object.entries(m).sort((a, b) => b[1] - a[1]); };
    const listHtml = (rows, fmt) => rows.length ? `<div class="w-bars">${rows.slice(0, 8).map(([k, v]) => `<div class="brow" style="grid-template-columns:1fr 120px 90px"><span>${F.esc(k)}</span><div class="meter sm"><div class="fill" style="width:${(v / rows[0][1] * 100).toFixed(0)}%"></div></div><b>${fmt(v)}</b></div>`).join('')}</div>` : '<div class="muted">Pas encore de données</div>';
    const labels = { fine: 'Amendes', toll: 'Péages', ferry: 'Ferries', train: 'Trains', refuel: 'Carburant', cancelled: 'Annulations' };
    $('#expBreak').innerHTML = listHtml(groupSum(E.filter(e => e.amount < 0), e => labels[e.kind] || e.kind, e => -e.amount), v => F.money(v));
    $('#topCargo').innerHTML = listHtml(groupSum(del, e => e.cargo), v => F.money(v));
    $('#topCities').innerHTML = listHtml(groupSum(del, e => e.cityDst, () => 1), v => `${v} ×`);
    $('#topFines').innerHTML = listHtml(groupSum(E.filter(e => e.kind === 'fine'), e => e.label, () => 1), v => `${v} ×`);
    const best = del.slice().sort((a, b) => b.amount - a.amount).slice(0, 8);
    $('#bestJobs').innerHTML = best.length ? `<div class="w-events">${EventFmt.list(best)}</div>` : '<div class="muted">Pas encore de livraison</div>';
  }
  $('#statRange').onchange = renderStats;

  function drawBars(cv, data) {
    const { g, w, h } = window.Widgets.setupCanvas(cv);
    g.clearRect(0, 0, w, h);
    const max = Math.max(1, ...data.map(d => Math.abs(d[1])));
    const bw = w / data.length, base = h - 18;
    g.font = '10px system-ui'; g.fillStyle = window.Widgets.cssVar('--muted');
    data.forEach(([k, v], i) => {
      const bh = Math.abs(v) / max * (base - 10);
      g.fillStyle = v >= 0 ? window.Widgets.cssVar('--accent') : window.Widgets.cssVar('--danger');
      g.fillRect(i * bw + 2, base - bh, Math.max(1, bw - 4), bh);
      if (data.length <= 31 && (i % Math.ceil(data.length / 10) === 0)) { g.fillStyle = window.Widgets.cssVar('--muted'); const d = new Date(k); g.fillText(`${d.getDate()}/${d.getMonth() + 1}`, i * bw + 2, h - 4); }
    });
    g.fillStyle = window.Widgets.cssVar('--muted'); g.fillText(F.money(max), 4, 10);
  }

  // ------------------------------------------------------------------ carte
  function renderMapPage() {
    unmount('map');
    $('#bigMap').innerHTML = ''; $('#mapSide').innerHTML = '';
    const m = mountWidget($('#bigMap'), 'map'); m.el.classList.remove('card'); m.el.querySelector('canvas').style.height = '60vh';
    mounted.map.push(m);
    for (const id of ['compass', 'nav', 'position']) mounted.map.push(mountWidget($('#mapSide'), id));
  }

  // ------------------------------------------------------------------ données brutes
  let rawBuilt = false, rawPaused = false, rawRows = new Map(), rawLast = 0;
  function flatten(obj, prefix, out, long) {
    for (const [k, v] of Object.entries(obj)) {
      const p = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object') {
        if (Array.isArray(v) && !long && (v.length > 12 || k === 'wheels') && p !== 'trailers') { out.push([p, `[${v.length} éléments]`]); continue; }
        if (Array.isArray(v) && v.every(x => typeof x !== 'object') && v.length <= 6) { out.push([p, v]); continue; }
        flatten(v, p, out, long);
      } else out.push([p, v]);
    }
    return out;
  }
  function fmtRaw(v) {
    if (typeof v === 'number') return Number.isInteger(v) ? String(v) : v.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
    if (Array.isArray(v)) return '[' + v.map(fmtRaw).join(', ') + ']';
    if (typeof v === 'string') return v === '' ? '""' : v;
    return String(v);
  }
  function renderRaw(f) {
    if (!f || rawPaused) return;
    const now = Date.now(); if (rawBuilt && now - rawLast < 150) return; rawLast = now;
    const { t, ...rest } = f;
    const rows = flatten(rest, '', [], $('#rawWheels').checked);
    const q = $('#rawSearch').value.trim().toLowerCase();
    const vis = q ? rows.filter(([k, v]) => k.toLowerCase().includes(q) || String(v).toLowerCase().includes(q)) : rows;
    const sig = vis.map(r => r[0]).join('|');
    const tree = $('#rawTree');
    if (!rawBuilt || tree.dataset.sig !== sig) {
      tree.dataset.sig = sig; rawRows = new Map();
      tree.innerHTML = vis.map(([k]) => `<div class="row"><span class="k">${F.esc(k)}</span><span class="v" data-p="${F.esc(k)}"></span></div>`).join('');
      tree.querySelectorAll('.v').forEach(n => rawRows.set(n.dataset.p, n));
      rawBuilt = true;
    }
    for (const [k, v] of vis) {
      const n = rawRows.get(k); if (!n) continue;
      const s = fmtRaw(v);
      if (n.__v !== s) {
        if (n.__v !== undefined) { n.classList.add('flash'); clearTimeout(n.__t); n.__t = setTimeout(() => n.classList.remove('flash'), 300); }
        n.__v = s; n.textContent = s;
        n.className = 'v ' + (typeof v === 'number' ? 'num' : typeof v === 'boolean' ? 'bool-' + v : typeof v === 'string' ? 'str' : '') + (n.classList.contains('flash') ? ' flash' : '');
      }
    }
    $('#rawCount').textContent = rows.length;
  }
  $('#rawSearch').oninput = () => { rawBuilt = false; schedule(); };
  $('#rawWheels').onchange = () => { rawBuilt = false; schedule(); };
  $('#rawPause').onclick = e => { rawPaused = !rawPaused; e.target.textContent = rawPaused ? 'Reprendre' : 'Figer'; };
  $('#rawCopy').onclick = () => { navigator.clipboard.writeText(JSON.stringify(latest, null, 2)); };

  // ------------------------------------------------------------------ alertes & voix
  function buildForms() {
    bindings.length = 0;
    const ao = $('#alertOut'); ao.innerHTML = '';
    field(ao, 'Annonces vocales', 'alerts.voice', 'switch', { hint: 'Une voix naturelle lit chaque alerte, une seule fois.' });
    field(ao, 'Carillon avant l\'annonce', 'alerts.sound', 'switch', { hint: 'Deux notes douces pour attirer l\'attention.' });
    field(ao, 'Volume', 'alerts.volume', 'range', { min: 0, max: 1, step: 0.05, fmt: v => Math.round(v * 100) + ' %' });
    field(ao, 'Débit de parole', 'alerts.voiceRate', 'range', { min: 0.75, max: 1.35, step: 0.05, fmt: v => v < 0.95 ? 'posé' : v > 1.1 ? 'rapide' : 'normal', hint: 'Normal conseillé.' });

    const ar = $('#alertRules'); ar.innerHTML = '';
    const unit = () => Core.settings.units.speed === 'mph' ? 'mph' : 'km/h';
    field(ar, 'Excès de vitesse', 'alerts.speeding.enabled', 'switch', { hint: 'Quand tu dépasses la limite pendant quelques secondes. Rappel au maximum toutes les 40 s.' });
    field(ar, 'Tolérance', 'alerts.speeding.tolerance', 'number', { min: 0, max: 30, unit: unit(), sub: true, dep: 'alerts.speeding.enabled' });
    field(ar, 'Délai avant l\'alerte', 'alerts.speeding.delay', 'number', { min: 0, max: 30, unit: 's', sub: true, dep: 'alerts.speeding.enabled' });
    field(ar, 'Phares éteints la nuit', 'alerts.lights.enabled', 'switch', { hint: 'Seulement s\'il fait nuit, que tu roules et que tes feux de croisement ou de route sont éteints. Jamais juste après que tu as touché aux phares.' });
    field(ar, 'Début de la nuit', 'alerts.lights.from', 'number', { min: 0, max: 23, unit: 'h (heure du jeu)', sub: true, dep: 'alerts.lights.enabled' });
    field(ar, 'Fin de la nuit', 'alerts.lights.to', 'number', { min: 0, max: 23, unit: 'h (heure du jeu)', sub: true, dep: 'alerts.lights.enabled' });
    field(ar, 'Carburant bas', 'alerts.fuel.enabled', 'switch', { hint: 'Une fois sous le seuil, puis une seconde fois quand il devient critique.' });
    field(ar, 'Seuil', 'alerts.fuel.percent', 'number', { min: 1, max: 60, unit: '%', sub: true, dep: 'alerts.fuel.enabled' });
    field(ar, 'AdBlue bas', 'alerts.adblue.enabled', 'switch');
    field(ar, 'Seuil', 'alerts.adblue.percent', 'number', { min: 1, max: 60, unit: '%', sub: true, dep: 'alerts.adblue.enabled' });
    field(ar, 'Pause / sommeil', 'alerts.rest.enabled', 'switch', { hint: 'Avant que la fatigue n\'arrive.' });
    field(ar, 'Prévenir', 'alerts.rest.minutes', 'number', { min: 0, max: 600, unit: 'min avant (temps de jeu)', sub: true, dep: 'alerts.rest.enabled' });
    field(ar, 'Délai de livraison', 'alerts.deadline.enabled', 'switch');
    field(ar, 'Prévenir', 'alerts.deadline.minutes', 'number', { min: 0, max: 1440, unit: 'min avant (temps de jeu)', sub: true, dep: 'alerts.deadline.enabled' });
    field(ar, 'Frein de parc serré en roulant', 'alerts.parkingBrake.enabled', 'switch');
    field(ar, 'Voyants d\'alerte', 'alerts.warnings.enabled', 'switch', { hint: 'Pression d\'air ou d\'huile, surchauffe, batterie. Ignorés pendant le démarrage du moteur.' });
    field(ar, 'Dégâts du camion', 'alerts.damage.enabled', 'switch');
    field(ar, 'À chaque hausse de', 'alerts.damage.step', 'number', { min: 0.1, max: 20, step: 0.1, unit: '%', sub: true, dep: 'alerts.damage.enabled' });
    field(ar, 'Dégâts de la cargaison', 'alerts.cargoDamage.enabled', 'switch');
    field(ar, 'À chaque hausse de', 'alerts.cargoDamage.step', 'number', { min: 0.1, max: 20, step: 0.1, unit: '%', sub: true, dep: 'alerts.cargoDamage.enabled' });

    // --- paramètres
    const su = $('#setUnits'); su.innerHTML = '';
    field(su, 'Vitesse', 'units.speed', 'select', { options: [['kmh', 'km/h'], ['mph', 'mph']] });
    field(su, 'Distance', 'units.distance', 'select', { options: [['km', 'Kilomètres'], ['mi', 'Miles']] });
    field(su, 'Volume', 'units.volume', 'select', { options: [['l', 'Litres'], ['gal', 'Gallons US']] });
    field(su, 'Température', 'units.temp', 'select', { options: [['c', '°C'], ['f', '°F']] });
    field(su, 'Masse', 'units.mass', 'select', { options: [['t', 'Tonnes'], ['lb', 'Livres']] });
    field(su, 'Pression', 'units.pressure', 'select', { options: [['bar', 'bar'], ['psi', 'psi']] });
    field(su, 'Monnaie', 'units.currency', 'select', { options: [['auto', 'Automatique (€ ETS2 / $ ATS)'], ['€', '€'], ['$', '$'], ['£', '£'], ['CHF', 'CHF']] });
    renderPresets($('#unitPresets'));

    const se = $('#setEco'); se.innerHTML = '';
    field(se, 'Prix du carburant', 'economy.fuelPrice', 'number', { min: 0, max: 10, step: 0.01, unit: 'par litre', hint: 'Sert à estimer le coût des pleins (le jeu ne donne pas le prix payé).' });

    const st = $('#setTheme'); st.innerHTML = '';
    field(st, 'Thème', 'theme.mode', 'select', { options: [['dark', 'Sombre'], ['light', 'Clair']] });
    field(st, 'Couleur principale', 'theme.accent', 'color');
    field(st, 'Fréquence de mise à jour', 'rateHz', 'select', { number: true, options: [[10, '10 fois/s (économe)'], [20, '20 fois/s'], [30, '30 fois/s (recommandé)'], [60, '60 fois/s (très fluide)']], hint: 'À quelle vitesse ZelyDash lit les informations du jeu.' });

    const sk = $('#setKeys'); sk.innerHTML = '';
    field(sk, 'Afficher / masquer les overlays', 'hotkeys.toggleOverlay', 'hotkey');
    field(sk, 'Placer les overlays', 'hotkeys.editOverlay', 'hotkey');
    field(sk, 'Profil d\'overlay suivant', 'hotkeys.nextProfile', 'hotkey');
    field(sk, 'Afficher / masquer ZelyDash', 'hotkeys.showDashboard', 'hotkey');

    const su2 = $('#setUpdates'); su2.innerHTML = '';
    field(su2, 'Vérifier automatiquement', 'updates.auto', 'switch', { hint: 'Au démarrage puis toutes les 6 heures. Rien n\'est installé sans ton accord.' });

    const sl = $('#setLan'); sl.innerHTML = '';
    field(sl, 'Accès depuis le réseau local', 'lan.enabled', 'switch', { hint: 'Ouvre le tableau de bord sur une tablette ou un téléphone connecté au même Wi-Fi. Windows peut demander une autorisation du pare-feu.' });
    field(sl, 'Port', 'lan.port', 'number', { min: 1024, max: 65535, sub: true, dep: 'lan.enabled' });

    const sa = $('#setAdv'); sa.innerHTML = '';
    field(sa, 'Mode démo', 'demo', 'switch', { hint: 'Données simulées pour découvrir ZelyDash sans lancer le jeu.' });
    field(sa, 'Démarrer en arrière-plan', 'startMinimized', 'switch', { hint: 'ZelyDash démarre directement dans la zone de notification.' });
    renderUrls();
    refreshBindings();
  }
  $('#alertTest').onclick = () => Core.action('testAlert');
  $('#advRestart').onclick = () => { Core.action('restartBridge'); toast('Lecture du jeu relancée'); };
  $('#advData').onclick = () => Core.action('openDataFolder');
  $('#advTrace').onclick = () => { Core.action('clearTrace'); toast('Tracé GPS effacé'); };
  $('#advVoiceCache').onclick = () => { Core.action('clearVoiceCache'); toast('Cache de la voix vidé'); };
  $('#setWizard').onclick = () => Wizard.open();

  const PRESETS = [
    { id: 'eu', name: 'Europe', desc: 'km/h · litres · °C · tonnes', units: { speed: 'kmh', distance: 'km', volume: 'l', temp: 'c', mass: 't', pressure: 'bar', currency: 'auto' } },
    { id: 'uk', name: 'Royaume-Uni', desc: 'mph · litres · °C · tonnes', units: { speed: 'mph', distance: 'mi', volume: 'l', temp: 'c', mass: 't', pressure: 'bar', currency: 'auto' } },
    { id: 'us', name: 'Amérique', desc: 'mph · gallons · °F · livres', units: { speed: 'mph', distance: 'mi', volume: 'gal', temp: 'f', mass: 'lb', pressure: 'psi', currency: 'auto' } }
  ];
  function renderPresets(box) {
    const u = Core.settings.units;
    const cur = PRESETS.find(p => Object.entries(p.units).every(([k, v]) => u[k] === v));
    box.innerHTML = PRESETS.map(p => `<button class="choice ${cur && cur.id === p.id ? 'on' : ''}" data-p="${p.id}"><b>${p.name}</b><small>${p.desc}</small></button>`).join('');
    box.querySelectorAll('[data-p]').forEach(b => b.onclick = () => {
      Core.patchSettings({ units: PRESETS.find(p => p.id === b.dataset.p).units });
      box.querySelectorAll('.choice').forEach(x => x.classList.toggle('on', x === b));
    });
  }

  // --- voix
  let voiceProgress = {};
  async function renderVoices(box = $('#voiceList')) {
    if (!LOCAL) { box.innerHTML = '<p class="muted small">Le choix de la voix se fait dans l\'application ZelyDash sur le PC.</p>'; return; }
    let info; try { info = await Core.action('voices'); } catch { return; }
    if (!info) return;
    box.innerHTML = `<div class="vlist">${info.voices.map(v => {
      const cur = v.id === info.current, p = voiceProgress[v.id];
      return `<div class="vitem ${cur ? 'on' : ''}">
        <div class="vtxt"><b>${F.esc(v.label)}</b><small>${v.installed ? (v.bundled ? 'Incluse' : 'Installée') : `À télécharger · ${v.size} Mo`}</small>
        ${p != null && p < 1 ? `<div class="meter sm"><div class="fill" style="width:${(p * 100).toFixed(0)}%"></div></div>` : ''}</div>
        ${v.installed ? (cur ? '<span class="tag ok">Utilisée</span>' : `<button class="btn" data-use="${v.id}">Utiliser</button>`)
          : p != null && p < 1 ? `<span class="small muted">${Math.round(p * 100)} %</span>` : `<button class="btn" data-dl="${v.id}">Télécharger</button>`}
      </div>`;
    }).join('')}</div><div class="btnrow"><button class="btn primary" id="voiceTest">▶ Écouter la voix</button></div>`;
    box.querySelectorAll('[data-use]').forEach(b => b.onclick = () => { setSetting('alerts.voiceId', b.dataset.use); setTimeout(() => { renderVoices(box); Core.action('testVoice'); }, 400); });
    box.querySelectorAll('[data-dl]').forEach(b => b.onclick = async () => {
      voiceProgress[b.dataset.dl] = 0; renderVoices(box);
      const r = await Core.action('installVoice', { id: b.dataset.dl });
      delete voiceProgress[b.dataset.dl];
      if (r && r.ok) { toast('Voix installée ✔', 'ok'); setSetting('alerts.voiceId', b.dataset.dl); setTimeout(() => Core.action('testVoice'), 500); }
      else toast('Téléchargement impossible : ' + F.esc((r && r.error) || 'erreur'), 'bad');
      setTimeout(() => renderVoices(box), 300);
    });
    box.querySelector('#voiceTest').onclick = () => Core.action('testVoice');
  }
  Core.on('voiceProgress', m => {
    if (m.p != null && !m.done) voiceProgress[m.id] = m.p;
    clearTimeout(renderVoices.__t);
    renderVoices.__t = setTimeout(() => { if (page === 'alerts') renderVoices(); if (Wizard.active) Wizard.refreshVoices(); }, 150);
  });

  function renderUrls() {
    const u = Core.urls || [];
    $('#lanUrls').innerHTML = u.length > 1 ? `<p class="muted small">Ouvre une de ces adresses sur ta tablette :</p><div class="btnrow">${u.slice(1).map(x => `<a class="btn" href="${x}" target="_blank">${x}</a>`).join('')}</div>` : '';
  }
  Core.on('urls', renderUrls);

  // ------------------------------------------------------------------ plugin du jeu
  async function renderGamesBox(box, opts = {}) {
    if (!box) return;
    if (!LOCAL) { box.innerHTML = '<div class="panel"><p class="muted">L\'installation du plugin se fait dans l\'application ZelyDash sur le PC.</p></div>'; return; }
    if (!box.innerHTML) box.innerHTML = `<div class="panel"><h2>Ton jeu</h2><p class="muted">Recherche des jeux installés…</p></div>`;
    const games = await getGames(true);
    const st = Core.status;
    const row = g => {
      const state = g.installed && g.upToDate ? 'ok' : 'warn';
      const label = g.installed ? (g.upToDate ? 'Plugin installé' : 'Plugin à mettre à jour') : 'Plugin non installé';
      const btn = g.installed && g.upToDate
        ? `<button class="btn" data-open="${F.esc(g.plugins)}">Ouvrir le dossier</button>`
        : `<button class="btn primary" data-inst="${F.esc(g.dir)}" ${g.running ? 'disabled' : ''}>${g.installed ? 'Mettre à jour' : 'Installer le plugin'}</button>`;
      return `<div class="game ${state}">
        <div class="gicon">${g.id === 'ats' ? 'ATS' : 'ETS2'}</div>
        <div class="gtxt"><b>${F.esc(g.name)}</b><span class="gstate"><span class="dot ${state}"></span>${label}</span>
          ${g.running && !(g.installed && g.upToDate) ? '<small class="warntxt">Ferme le jeu pour installer le plugin.</small>' : ''}
          <small class="muted path">${F.esc(g.dir)}</small></div>
        ${btn}</div>`;
    };
    box.innerHTML = `<div class="panel">
      ${opts.compact ? '' : '<h2>Ton jeu</h2><p class="muted small">ZelyDash a besoin d\'un petit plugin dans le dossier du jeu pour recevoir les informations (vitesse, mission, carburant…). Il est fourni avec ZelyDash : un clic suffit.</p>'}
      ${games.length ? `<div class="games">${games.map(row).join('')}</div>`
        : '<div class="banner warn"><span class="dot warn"></span><div><b>Aucun jeu trouvé dans Steam.</b><br><span class="muted">Vérifie qu\'Euro Truck Simulator 2 ou American Truck Simulator est installé avec Steam, puis clique sur Actualiser.</span></div></div>'}
      <div class="btnrow"><button class="btn" data-refresh>Actualiser</button>
      ${opts.compact ? '' : `<span class="muted small">État : <b>${st.mode === 'demo' ? 'mode démo' : st.connected ? (st.sdkActive ? 'jeu connecté ✔' : 'plugin détecté, jeu en attente') : 'jeu non détecté'}</b></span>`}</div>
      ${opts.compact ? '' : '<p class="muted small">Au premier lancement du jeu avec le plugin, un message parle des « fonctions SDK avancées » : clique sur <b>OK</b>. C\'est normal.</p>'}
    </div>`;
    box.querySelector('[data-refresh]').onclick = () => renderGamesBox(box, opts);
    box.querySelectorAll('[data-open]').forEach(b => b.onclick = () => Core.action('openPluginFolder', { dir: b.dataset.open }));
    box.querySelectorAll('[data-inst]').forEach(b => b.onclick = async () => {
      b.disabled = true; b.textContent = 'Installation…';
      const r = await Core.action('installPlugin', { dir: b.dataset.inst });
      if (r && r.ok) toast(r.elevated ? 'Plugin installé ✔ (avec autorisation administrateur)' : 'Plugin installé ✔', 'ok');
      else toast(F.esc((r && r.error) || 'Installation impossible'), 'bad');
      gamesCache = r && r.games || null; gamesAt = Date.now();
      renderGamesBox(box, opts); renderBanner();
    });
  }

  // ------------------------------------------------------------------ mises à jour
  let upd = null;
  // Notes de version : on ne garde que du texte et une mise en forme simple (titres, listes, gras…)
  const NOTE_TAGS = new Set(['H1', 'H2', 'H3', 'H4', 'P', 'UL', 'OL', 'LI', 'STRONG', 'B', 'EM', 'I', 'CODE', 'BR']);
  function cleanNotes(html) {
    const doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
    const walk = node => {
      for (const c of [...node.childNodes]) {
        if (c.nodeType === 3) continue;
        if (c.nodeType !== 1) { c.remove(); continue; }
        walk(c);
        if (!NOTE_TAGS.has(c.tagName)) { c.replaceWith(...c.childNodes); continue; }
        for (const a of [...c.attributes]) c.removeAttribute(a.name);
      }
    };
    doc.body.querySelectorAll('script, style, template, iframe, object, embed, noscript, svg, math').forEach(e => e.remove());
    walk(doc.body);
    // le titre « ZelyDash x.y.z » est déjà affiché au-dessus
    doc.body.querySelectorAll('h1, h2').forEach(h => { if (/^\s*ZelyDash\s+\d/i.test(h.textContent)) h.remove(); });
    return doc.body.innerHTML;
  }
  function notesHtml(s) {
    const list = (s.available && s.available.notes) || [];
    if (!Array.isArray(list) || !list.length) return '';
    return `<div class="relnotes"><div class="rn-title">Ce qui change</div>${list.map(n => `<div class="rn"><div class="rn-v">Version ${F.esc(n.version || '')}</div>${cleanNotes(n.html)}</div>`).join('')}</div>`;
  }
  async function refreshUpdate() { try { upd = await Core.action('updateState'); } catch {} renderUpdate(); }
  function renderUpdate() {
    const s = upd || { status: 'idle' };
    const chip = $('#navUpdate');
    chip.classList.toggle('hidden', !['available', 'downloading', 'ready'].includes(s.status));
    chip.textContent = s.status === 'ready' ? 'Redémarrer pour mettre à jour' : s.status === 'downloading' ? `Téléchargement ${Math.round((s.progress || 0) * 100)} %` : 'Mise à jour disponible';
    if (s.version) $('#navFoot').textContent = 'ZelyDash v' + s.version;
    const box = $('#updateBox'); if (!box) return;
    const v = s.version ? `v${s.version}` : '';
    const msg = {
      dev: ['', `Version de développement ${v}. Les mises à jour automatiques fonctionnent dans la version installée avec l'installateur.`],
      unavailable: ['warn', 'Module de mise à jour indisponible.'],
      idle: ['', `Tu utilises ZelyDash ${v}.`],
      checking: ['', 'Recherche d\'une nouvelle version…'],
      uptodate: ['ok', `ZelyDash est à jour (${v}).`],
      available: ['warn', `Nouvelle version disponible : <b>v${s.available && s.available.version}</b> (tu as ${v}). Tes réglages et ton historique sont conservés.`],
      downloading: ['', `Téléchargement de la mise à jour… ${Math.round((s.progress || 0) * 100)} %`],
      ready: ['ok', 'Mise à jour téléchargée. ZelyDash va redémarrer pour l\'installer (quelques secondes).'],
      error: ['warn', `Impossible de vérifier les mises à jour : ${F.esc(s.error || '')}`]
    }[s.status] || ['', ''];
    box.innerHTML = `<div class="banner ${msg[0]}"><span class="dot ${msg[0] || ''}"></span><div style="flex:1">${msg[1]}
      ${s.status === 'downloading' ? `<div class="meter sm" style="margin-top:8px"><div class="fill" style="width:${((s.progress || 0) * 100).toFixed(0)}%"></div></div>` : ''}</div>
      ${s.status === 'available' ? '<button class="btn primary" data-u="download">Télécharger et installer</button>' : ''}
      ${s.status === 'ready' ? '<button class="btn primary" data-u="install">Redémarrer maintenant</button>' : ''}
      ${['idle', 'uptodate', 'error'].includes(s.status) ? '<button class="btn" data-u="check">Rechercher</button>' : ''}</div>
      ${['available', 'downloading', 'ready'].includes(s.status) ? notesHtml(s) : ''}`;
    box.querySelectorAll('[data-u]').forEach(b => b.onclick = () => {
      const a = b.dataset.u;
      if (a === 'check') Core.action('checkUpdate');
      if (a === 'download') Core.action('downloadUpdate');
      if (a === 'install') Core.action('installUpdate');
    });
  }
  Core.on('update', m => { upd = m.state; renderUpdate(); if (m.state.status === 'ready') toast('Mise à jour prête : redémarre ZelyDash pour l\'installer.', 'ok'); });
  Core.on('goto', m => showPage('settings', m.page));
  $('#navUpdate').onclick = () => {
    showPage('settings', 'updates');   // on affiche d'abord ce qui change ; l'installation se lance depuis le bouton
  };

  // ------------------------------------------------------------------ assistant de premier lancement
  const Wizard = {
    active: false, i: 0, voiceBox: null,
    steps: [
      { title: 'Bienvenue', render(b) {
        b.innerHTML = `<div class="wz-hero"><img src="img/logo.png" alt=""><h1>Bienvenue dans Zely<b>Dash</b></h1>
          <p>Ton tableau de bord pour Euro Truck Simulator 2 et American Truck Simulator.</p></div>
          <div class="wz-feats">
            <div><b>Tableau de bord</b><span>Vitesse, mission, carburant, dégâts… tout en direct.</span></div>
            <div><b>Overlays</b><span>Des infos affichées par-dessus le jeu pendant que tu roules.</span></div>
            <div><b>Copilote vocal</b><span>Une voix naturelle te prévient seulement quand c'est utile.</span></div>
          </div>
          <p class="muted center">Cet assistant prend moins d'une minute. Tout reste modifiable ensuite dans Paramètres.</p>`;
      } },
      { title: 'Ton jeu', render(b) {
        b.innerHTML = `<h2>Connecter ZelyDash à ton jeu</h2><p class="muted">Clique sur <b>Installer le plugin</b> pour chaque jeu. ZelyDash copie lui-même le fichier au bon endroit. Si Windows demande une autorisation, accepte-la.</p><div id="wzGames"></div>`;
        renderGamesBox(b.querySelector('#wzGames'), { compact: true });
      } },
      { title: 'Unités', render(b) {
        b.innerHTML = `<h2>Tes unités</h2><p class="muted">Comment veux-tu voir la vitesse, les distances et les volumes ?</p><div class="presets big" id="wzUnits"></div>`;
        renderPresets(b.querySelector('#wzUnits'));
      } },
      { title: 'Overlays', render(b) {
        const o = Core.settings.overlay;
        const desc = { 'Conduite': 'Vitesse, compte-tours, rapport, voyants, carburant, GPS.', 'Minimal': 'Juste la vitesse, la limite et les clignotants.', 'Livraison': 'Mission, navigation, repos, dégâts et remorque.' };
        b.innerHTML = `<h2>Que veux-tu voir en jeu ?</h2><p class="muted">Choisis une disposition de départ. Tu pourras déplacer et redimensionner chaque élément ensuite.</p>
          <div class="presets big">${Object.keys(o.profiles).map(p => `<button class="choice ${o.enabled && o.profile === p ? 'on' : ''}" data-p="${F.esc(p)}"><b>${F.esc(p)}</b><small>${desc[p] || 'Profil personnalisé'}</small></button>`).join('')}
          <button class="choice ${!o.enabled ? 'on' : ''}" data-p=""><b>Aucun overlay</b><small>Seulement le tableau de bord dans cette fenêtre.</small></button></div>
          <div class="tip"><svg viewBox="0 0 24 24" fill="currentColor"><path d="M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zm1 15h-2v-6h2zm0-8h-2V7h2z"/></svg><div>Dans le jeu, règle l'affichage sur <b>Plein écran fenêtré</b> (Options → Graphismes) pour voir les overlays.</div></div>`;
        b.querySelectorAll('[data-p]').forEach(x => x.onclick = () => {
          const p = x.dataset.p;
          Core.patchSettings(p ? { overlay: { enabled: true, profile: p } } : { overlay: { enabled: false } });
          b.querySelectorAll('.choice').forEach(c => c.classList.toggle('on', c === x));
        });
      } },
      { title: 'Voix', render(b) {
        const A = Core.settings.alerts;
        const mode = A.voice ? 'voice' : A.sound ? 'chime' : 'mute';
        b.innerHTML = `<h2>Ton copilote vocal</h2><p class="muted">Il annonce les excès de vitesse, les phares oubliés la nuit, le carburant bas… une seule fois, seulement quand c'est utile.</p>
          <div class="presets big">
            <button class="choice ${mode === 'voice' ? 'on' : ''}" data-m="voice"><b>Voix + carillon</b><small>Recommandé</small></button>
            <button class="choice ${mode === 'chime' ? 'on' : ''}" data-m="chime"><b>Carillon seulement</b><small>Un son discret, sans parole</small></button>
            <button class="choice ${mode === 'mute' ? 'on' : ''}" data-m="mute"><b>Silencieux</b><small>Alertes affichées à l'écran uniquement</small></button>
          </div><div id="wzVoices"></div>`;
        b.querySelectorAll('[data-m]').forEach(x => x.onclick = () => {
          const m = x.dataset.m;
          Core.patchSettings({ alerts: { voice: m === 'voice', sound: m !== 'mute' } });
          b.querySelectorAll('.choice').forEach(c => c.classList.toggle('on', c === x));
          if (m !== 'mute') setTimeout(() => Core.action(m === 'voice' ? 'testVoice' : 'testAlert'), 300);
        });
        this.voiceBox = b.querySelector('#wzVoices');
        renderVoices(this.voiceBox);
      } },
      { title: 'C\'est prêt', render(b) {
        const h = Core.settings.hotkeys;
        b.innerHTML = `<div class="wz-hero small"><h1>Tout est prêt</h1><p>Lance ton jeu : ZelyDash se connecte tout seul.</p></div>
          <div class="keys-recap">
            <div><span>Afficher / masquer les overlays</span><div>${fmtKey(h.toggleOverlay)}</div></div>
            <div><span>Placer les overlays (glisser, molette pour la taille)</span><div>${fmtKey(h.editOverlay)}</div></div>
            <div><span>Changer de profil d'overlay</span><div>${fmtKey(h.nextProfile)}</div></div>
            <div><span>Afficher / masquer ZelyDash</span><div>${fmtKey(h.showDashboard)}</div></div>
          </div>
          <p class="muted center">Quand tu fermes la fenêtre, ZelyDash continue dans la zone de notification (à côté de l'horloge) pour garder les overlays et la voix.</p>`;
      } }
    ],
    open() { this.active = true; this.i = 0; $('#wizard').classList.remove('hidden'); this.render(); },
    close(done = true) { this.active = false; $('#wizard').classList.add('hidden'); if (done) Core.action('finishSetup'); },
    render() {
      $('#wzSteps').innerHTML = this.steps.map((s, i) => `<div class="${i === this.i ? 'cur' : i < this.i ? 'done' : ''}"><i>${i < this.i ? '✓' : i + 1}</i><span>${s.title}</span></div>`).join('');
      const body = $('#wzBody'); body.innerHTML = ''; body.scrollTop = 0;
      this.steps[this.i].render.call(this, body);
      $('#wzPrev').style.visibility = this.i ? 'visible' : 'hidden';
      $('#wzNext').textContent = this.i === this.steps.length - 1 ? 'Commencer' : this.i === 0 ? 'C\'est parti' : 'Suivant';
    },
    refreshVoices() { if (this.voiceBox && this.voiceBox.isConnected) renderVoices(this.voiceBox); }
  };
  $('#wzNext').onclick = () => { if (Wizard.i >= Wizard.steps.length - 1) return Wizard.close(true); Wizard.i++; Wizard.render(); };
  $('#wzPrev').onclick = () => { if (Wizard.i > 0) { Wizard.i--; Wizard.render(); } };
  $('#wzSkip').onclick = () => Wizard.close(true);

  // ------------------------------------------------------------------ événements Core
  let dashSig = '', firstSettings = true;
  Core.on('settings', s => {
    const sig = JSON.stringify(s.dashboard) + JSON.stringify(s.units);
    if (sig !== dashSig) { dashSig = sig; renderDash(); }
    if (!bindings.length) buildForms(); else refreshBindings();
    if (page === 'overlays') {
      const sig2 = JSON.stringify(s.overlay.profiles[s.overlay.profile]) + s.overlay.profile + JSON.stringify(s.overlay.globalOpacity) + Object.keys(s.overlay.profiles).join();
      if (sig2 !== renderOverlayPage.sig && !(document.activeElement && document.activeElement.closest && document.activeElement.closest('#ovList'))) { renderOverlayPage.sig = sig2; renderOverlayPage(); }
    }
    if (firstSettings) {
      firstSettings = false;
      if (!s.firstRunDone && Core.isElectron) Wizard.open();
    }
    schedule();
  });
  Core.on('ready', () => { renderMapPage(); if (page === 'overlays') renderOverlayPage(); refreshUpdate(); });
  Core.on('status', () => { renderStatus(); schedule(); });
  Core.on('frame', f => {
    latest = f;
    const c = $('#stClock'); const txt = f.sdk.active ? `${F.gameDayShort(f.game.timeAbs)} ${F.gameClock(f.game.timeAbs)}` : '--:--';
    if (c.textContent !== txt) c.textContent = txt;
    if (!renderStatus.last || Date.now() - renderStatus.last > 1000) { renderStatus.last = Date.now(); renderStatus(); }
    schedule();
  });
  setInterval(schedule, 1000); // horloge réelle, graphiques

  // routage initial
  const initial = (location.hash || '#dash').slice(1);
  if (!Core.isElectron) document.querySelector('.titlebar').style.paddingRight = '14px';
  Core.connect('dashboard');
  showPage($('#page-' + initial) ? initial : 'dash');
})();
