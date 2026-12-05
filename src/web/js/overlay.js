// Fenêtre overlay transparente (aussi utilisable comme "source navigateur" dans OBS : http://127.0.0.1:31377/overlay.html)
(function () {
  'use strict';
  const $ = s => document.querySelector(s);
  const { all: WD, list: WLIST } = window.Widgets;
  const root = $('#root');
  const params = new URLSearchParams(location.search);
  let edit = params.get('edit') === '1';
  let mounted = {};       // id -> { el, inst }
  let latest = null, raf = false, profileSig = '', selected = null;
  const ctx = { overlay: true };

  const profile = () => { const o = Core.settings.overlay; return o.profiles[params.get('profile') || o.profile] || { widgets: {} }; };
  const profileName = () => params.get('profile') || Core.settings.overlay.profile;
  const patchWidget = (id, obj) => Core.patchSettings({ overlay: { profiles: { [profileName()]: { widgets: { [id]: obj } } } } });

  function place(m, w) {
    m.el.style.left = (w.x * window.innerWidth) + 'px';
    m.el.style.top = (w.y * window.innerHeight) + 'px';
    m.el.style.transform = `scale(${w.scale || 1})`;
    const g = Core.settings.overlay.globalOpacity;
    m.el.style.opacity = g && g.enabled ? g.value : (w.opacity ?? 1);
    m.el.classList.toggle('bg', w.background !== false);
  }

  function build() {
    const ws = profile().widgets || {};
    for (const id of Object.keys(mounted)) {
      if (!ws[id] || !ws[id].enabled) { const m = mounted[id]; m.inst.destroy && m.inst.destroy(); m.el.remove(); delete mounted[id]; }
    }
    for (const [id, w] of Object.entries(ws)) {
      if (!w.enabled || !WD[id]) continue;
      let m = mounted[id];
      if (!m) {
        const el = document.createElement('div');
        el.className = 'ov-w'; el.dataset.id = id;
        el.innerHTML = `<span class="ov-label">${WD[id].name}</span><div class="ov-body"></div><span class="ov-handle"></span>`;
        root.appendChild(el);
        m = mounted[id] = { el, inst: WD[id].create(el.querySelector('.ov-body'), ctx) };
        attachEdit(id, m);
      }
      place(m, w);
    }
    schedule();
  }

  let lastPaint = 0, pendingTimer = null;
  function schedule() {
    if (raf) return;
    const fps = (Core.settings && Core.settings.overlay.fps) || 20;
    const wait = 1000 / fps - (performance.now() - lastPaint);
    if (wait > 0) { if (!pendingTimer) pendingTimer = setTimeout(() => { pendingTimer = null; schedule(); }, wait); return; }
    raf = true;
    requestAnimationFrame(() => {
      raf = false; lastPaint = performance.now();
      for (const id in mounted) { try { mounted[id].inst.update(latest, ctx); } catch (e) { console.error(id, e); } }
    });
  }

  // ------------------------------------------------------------------ mode placement
  function setEdit(on) {
    edit = !!on;
    document.body.classList.toggle('edit', edit);
    if (!edit) { closeMenus(); selected = null; document.querySelectorAll('.ov-w.sel').forEach(n => n.classList.remove('sel')); }
    renderToolbar();
  }

  function snapV(v) { const s = Core.settings.overlay; if (!s.snap) return v; const g = s.grid || 0.005; return Math.round(v / g) * g; }

  function attachEdit(id, m) {
    const el = m.el;
    el.addEventListener('pointerdown', e => {
      if (!edit || e.button !== 0) return;
      e.preventDefault(); select(id);
      const resize = e.target.classList.contains('ov-handle');
      const w = { ...profile().widgets[id] };
      const sx = e.clientX, sy = e.clientY, ox = w.x, oy = w.y, os = w.scale || 1;
      const rect = el.getBoundingClientRect();
      el.setPointerCapture(e.pointerId);
      const move = ev => {
        if (resize) {
          const ns = Math.max(0.3, Math.min(4, os * (rect.width + (ev.clientX - sx)) / rect.width));
          w.scale = Math.round(ns * 100) / 100;
        } else {
          w.x = Math.max(-0.05, Math.min(0.99, snapV(ox + (ev.clientX - sx) / window.innerWidth)));
          w.y = Math.max(-0.05, Math.min(0.99, snapV(oy + (ev.clientY - sy) / window.innerHeight)));
        }
        place(m, w);
      };
      const up = () => {
        el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', up);
        patchWidget(id, resize ? { scale: w.scale } : { x: +w.x.toFixed(4), y: +w.y.toFixed(4) });
      };
      el.addEventListener('pointermove', move); el.addEventListener('pointerup', up);
    });
    el.addEventListener('wheel', e => {
      if (!edit) return; e.preventDefault();
      const w = profile().widgets[id]; const ns = Math.max(0.3, Math.min(4, (w.scale || 1) * (e.deltaY < 0 ? 1.05 : 1 / 1.05)));
      place(m, { ...w, scale: ns });
      clearTimeout(el.__wt); el.__wt = setTimeout(() => patchWidget(id, { scale: Math.round(ns * 100) / 100 }), 250);
    }, { passive: false });
    el.addEventListener('contextmenu', e => { if (!edit) return; e.preventDefault(); select(id); openProps(id, e.clientX, e.clientY); });
  }

  function select(id) {
    selected = id;
    document.querySelectorAll('.ov-w').forEach(n => n.classList.toggle('sel', n.dataset.id === id));
  }

  function closeMenus() { document.querySelectorAll('.ov-addmenu, .ov-props').forEach(n => n.remove()); }

  function openProps(id, x, y) {
    closeMenus();
    const w = profile().widgets[id];
    const p = document.createElement('div'); p.className = 'ov-props';
    p.style.left = Math.min(x, window.innerWidth - 260) + 'px'; p.style.top = Math.min(y, window.innerHeight - 200) + 'px';
    p.innerHTML = `<b>${WD[id].name}</b>
      <div class="row">Taille <input type="range" min="0.3" max="3" step="0.05" value="${w.scale || 1}" data-f="scale"></div>
      ${Core.settings.overlay.globalOpacity && Core.settings.overlay.globalOpacity.enabled
        ? '<div class="row small muted">Transparence réglée pour tous les widgets (barre du haut)</div>'
        : `<div class="row">Opacité <input type="range" min="0.15" max="1" step="0.05" value="${w.opacity ?? 1}" data-f="opacity"></div>`}
      <div class="row">Fond <input type="checkbox" data-f="background" ${w.background !== false ? 'checked' : ''}></div>
      <div class="row"><button class="btn danger" data-a="rm">Retirer</button><button class="btn" data-a="close">Fermer</button></div>`;
    document.body.appendChild(p);
    p.querySelectorAll('[data-f]').forEach(c => c.onchange = c.oninput = () => {
      const val = c.type === 'checkbox' ? c.checked : Number(c.value);
      place(mounted[id], { ...profile().widgets[id], [c.dataset.f]: val });
      clearTimeout(c.__t); c.__t = setTimeout(() => patchWidget(id, { [c.dataset.f]: val }), 200);
    });
    p.querySelector('[data-a=rm]').onclick = () => { patchWidget(id, { enabled: false }); closeMenus(); };
    p.querySelector('[data-a=close]').onclick = closeMenus;
  }

  function openAdd() {
    if (document.querySelector('.ov-addmenu')) return closeMenus();
    closeMenus();
    const ws = profile().widgets || {};
    const m = document.createElement('div'); m.className = 'ov-addmenu';
    m.innerHTML = WLIST.map(d => `<button data-id="${d.id}" class="${ws[d.id] && ws[d.id].enabled ? 'on' : ''}" title="${d.desc}">${ws[d.id] && ws[d.id].enabled ? '✓ ' : '+ '}${d.name}</button>`).join('');
    document.body.appendChild(m);
    m.querySelectorAll('button').forEach(b => b.onclick = () => {
      const id = b.dataset.id, cur = ws[id];
      if (cur && cur.enabled) patchWidget(id, { enabled: false });
      else patchWidget(id, cur ? { enabled: true } : { enabled: true, x: 0.42, y: 0.4, scale: 1, opacity: 1, background: true });
      closeMenus();
    });
  }

  function renderToolbar() {
    if (!Core.settings) return;
    const o = Core.settings.overlay;
    $('#tbProfile').innerHTML = Object.keys(o.profiles).map(p => `<option ${p === o.profile ? 'selected' : ''}>${F.esc(p)}</option>`).join('');
    $('#tbSnap').checked = !!o.snap;
    const g = o.globalOpacity || { enabled: false, value: 0.85 };
    $('#tbGlobal').checked = !!g.enabled;
    $('#tbOpacity').value = g.value; $('#tbOpacity').disabled = !g.enabled;
    $('#tbOpVal').textContent = Math.round(g.value * 100) + ' %';
  }
  $('#tbGlobal').onchange = e => Core.patchSettings({ overlay: { globalOpacity: { enabled: e.target.checked } } });
  $('#tbOpacity').oninput = e => {
    const v = Number(e.target.value); $('#tbOpVal').textContent = Math.round(v * 100) + ' %';
    for (const id in mounted) mounted[id].el.style.opacity = v;
    clearTimeout(e.target.__t); e.target.__t = setTimeout(() => Core.patchSettings({ overlay: { globalOpacity: { value: v } } }), 200);
  };
  $('#tbProfile').onchange = e => Core.patchSettings({ overlay: { profile: e.target.value } });
  $('#tbSnap').onchange = e => Core.patchSettings({ overlay: { snap: e.target.checked } });
  $('#tbAdd').onclick = openAdd;
  $('#tbDone').onclick = () => finishEdit();
  function finishEdit() {
    if (window.ets2App) window.ets2App.setOverlayEdit(false); else setEdit(false);
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && edit) finishEdit(); });
  root.addEventListener('pointerdown', e => { if (e.target === root) { closeMenus(); select(null); } });

  // ------------------------------------------------------------------ Core
  Core.on('settings', s => {
    const sig = JSON.stringify(profile()) + profileName() + JSON.stringify(s.units) + JSON.stringify(s.overlay.globalOpacity);
    if (sig !== profileSig) { profileSig = sig; build(); }
    renderToolbar();
  });
  Core.on('frame', f => { latest = f; schedule(); });
  Core.on('status', schedule);
  Core.on('notify', m => AlertAudio.handle(m, 'overlay'));
  Core.on('overlayEdit', on => { if (!window.ets2App) return; setEdit(on); });
  if (window.ets2App) window.ets2App.onEditMode(setEdit);
  window.addEventListener('resize', () => { profileSig = ''; Core.emit('settings', Core.settings); });
  setInterval(schedule, 1000);
  setEdit(edit);
  Core.connect('overlay');
})();
