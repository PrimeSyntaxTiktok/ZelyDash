// Noyau commun (dashboard, overlay, navigateur distant) : connexion WebSocket, état, unités, formatage.
(function () {
  'use strict';

  const listeners = {};
  const Core = {
    settings: null,
    status: { connected: false, mode: 'none' },
    frame: null,
    urls: [],
    recentEvents: [],
    trace: [],
    ws: null,
    role: 'dashboard',
    isElectron: !!(window.ets2App && window.ets2App.isElectron),

    on(type, fn) { (listeners[type] = listeners[type] || []).push(fn); return () => { listeners[type] = listeners[type].filter(f => f !== fn); }; },
    emit(type, data) { (listeners[type] || []).forEach(fn => { try { fn(data); } catch (e) { console.error(type, e); } }); },

    connect(role) {
      this.role = role || 'dashboard';
      const proto = location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${proto}://${location.host}/ws`);
      this.ws = ws;
      ws.onmessage = ev => {
        let m; try { m = JSON.parse(ev.data); } catch { return; }
        switch (m.t) {
          case 'hello':
            this.settings = m.settings; this.status = m.status; this.urls = m.urls || []; this.recentEvents = m.recentEvents || [];
            if (m.frame) this.frame = m.frame;
            this.applyTheme();
            this.emit('settings', this.settings); this.emit('status', this.status);
            if (m.frame) this.emit('frame', m.frame);
            this.emit('ready');
            ws.send(JSON.stringify({ t: 'getTrace' }));
            break;
          case 'frame': this.frame = m; this.emit('frame', m); break;
          case 'status': this.status = m.status; this.emit('status', m.status); break;
          case 'settings': this.settings = m.settings; this.applyTheme(); this.emit('settings', m.settings); break;
          case 'event': this.recentEvents.push(m.event); if (this.recentEvents.length > 200) this.recentEvents.shift(); this.emit('event', m.event); break;
          case 'notify': this.emit('notify', m); break;
          case 'trace': this.trace = m.points || []; this.emit('trace', this.trace); break;
          case 'tracePt': this.trace.push(m.pt); this.emit('tracePt', m.pt); break;
          case 'urls': this.urls = m.urls; this.emit('urls', m.urls); break;
          case 'historyChanged': this.emit('historyChanged'); break;
          case 'overlayEdit': this.emit('overlayEdit', m.on); break;
          default: if (m.t) this.emit(m.t, m);
        }
      };
      ws.onclose = () => {
        this.status = { connected: false, mode: 'offline', serverDown: true };
        this.emit('status', this.status);
        setTimeout(() => this.connect(this.role), 1500);
      };
      ws.onerror = () => { try { ws.close(); } catch {} };
    },

    send(obj) { if (this.ws && this.ws.readyState === 1) this.ws.send(JSON.stringify(obj)); },
    patchSettings(patch) {
      this.send({ t: 'settings', patch });
    },
    async action(action, args) {
      const r = await fetch('/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, args: args || {} }) });
      const j = await r.json(); return j.result;
    },

    applyTheme() {
      const t = (this.settings && this.settings.theme) || {};
      const root = document.documentElement;
      if (t.accent) root.style.setProperty('--accent', t.accent);
      root.dataset.theme = t.mode || 'dark';
      root.style.setProperty('--ov-font-scale', t.overlayFontScale || 1);
    }
  };

  // ------------------------------------------------------------------ unités
  const U = {
    get s() { return (Core.settings && Core.settings.units) || {}; },
    speed(ms) { return this.s.speed === 'mph' ? ms * 2.236936 : ms * 3.6; },
    speedUnit() { return this.s.speed === 'mph' ? 'mph' : 'km/h'; },
    dist(m) { return this.s.distance === 'mi' ? m / 1609.344 : m / 1000; },
    distKm(km) { return this.s.distance === 'mi' ? km / 1.609344 : km; },
    distUnit() { return this.s.distance === 'mi' ? 'mi' : 'km'; },
    vol(l) { return this.s.volume === 'gal' ? l / 3.785411 : l; },
    volUnit() { return this.s.volume === 'gal' ? 'gal' : 'L'; },
    cons(lPer100) { return this.s.volume === 'gal' ? (lPer100 > 0 ? 235.215 / lPer100 : 0) : lPer100; },
    consUnit() { return this.s.volume === 'gal' ? 'mpg' : 'L/100'; },
    temp(c) { return this.s.temp === 'f' ? c * 9 / 5 + 32 : c; },
    tempUnit() { return this.s.temp === 'f' ? '°F' : '°C'; },
    mass(kg) { return this.s.mass === 'lb' ? kg * 2.20462 : kg / 1000; },
    massUnit() { return this.s.mass === 'lb' ? 'lb' : 't'; },
    pressure(psi) { return this.s.pressure === 'psi' ? psi : psi * 0.0689476; },
    pressureUnit() { return this.s.pressure === 'psi' ? 'psi' : 'bar'; },
    currency(game) {
      const c = this.s.currency;
      if (c && c !== 'auto') return c;
      return (game || (Core.frame && Core.frame.sdk.game)) === 'ats' ? '$' : '€';
    }
  };

  // ------------------------------------------------------------------ formatage
  const DAYS = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
  const F = {
    n(v, d = 0) { if (v == null || !isFinite(v)) return '–'; return Number(v).toLocaleString('fr-FR', { minimumFractionDigits: d, maximumFractionDigits: d }); },
    pct(v, d = 0) { return F.n((v || 0) * 100, d) + ' %'; },
    money(v, game) { if (v == null) return '–'; return `${Math.round(v).toLocaleString('fr-FR')} ${U.currency(game)}`; },
    pad(v) { return String(v).padStart(2, '0'); },
    gameClock(min) { if (min == null) return '--:--'; const m = ((min % 1440) + 1440) % 1440; return `${F.pad(Math.floor(m / 60))}:${F.pad(m % 60)}`; },
    gameDay(min) { return DAYS[Math.floor(min / 1440) % 7] || ''; },
    gameDayShort(min) { return (DAYS[Math.floor(min / 1440) % 7] || '').slice(0, 3); },
    duration(min) {
      if (min == null || !isFinite(min)) return '–';
      const neg = min < 0; min = Math.abs(Math.round(min));
      const d = Math.floor(min / 1440), h = Math.floor((min % 1440) / 60), m = min % 60;
      return (neg ? '-' : '') + (d ? `${d} j ` : '') + `${h} h ${F.pad(m)}`;
    },
    secs(s) {
      if (s == null || !isFinite(s)) return '–';
      s = Math.round(s); const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), ss = s % 60;
      return h ? `${h} h ${F.pad(m)}` : `${m} min ${F.pad(ss)}`;
    },
    gear(t) {
      if (!t) return 'N';
      const g = t.gearDashboard;
      if (g === 0) return 'N';
      if (g < 0) return 'R' + (t.gearsReverse > 1 ? Math.abs(g) : '');
      const st = t.shifterType;
      return (st === 'automatic' || st === 'arcade' ? 'A' : st === 'manual' ? 'M' : '') + g;
    },
    shifter(st) { return ({ arcade: 'Arcade', automatic: 'Automatique', manual: 'Séquentielle', hshifter: 'Boîte en H' })[st] || st || '–'; },
    heading(h) {
      // heading SDK : 0 = nord, sens anti-horaire, fraction de tour
      const deg = ((1 - (h || 0)) % 1) * 360;
      return (deg + 360) % 360;
    },
    compass(deg) { return ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(deg / 45) % 8]; },
    esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]); },
    city(name, comp) { return name ? `${F.esc(name)}${comp ? ` <span class="muted">· ${F.esc(comp)}</span>` : ''}` : '<span class="muted">–</span>'; }
  };

  // ------------------------------------------------------------------ audio (alertes)
  // Les sons ne viennent QUE du processus principal (IPC audio:play) : une seule fenêtre joue chaque alerte,
  // une à la fois, sans doublon. Les navigateurs / tablettes n'émettent jamais de son.
  const AlertAudio = {
    ctx: null, queue: [], playing: false, recent: new Map(),
    ac() { this.ctx = this.ctx || new (window.AudioContext || window.webkitAudioContext)(); if (this.ctx.state === 'suspended') this.ctx.resume(); return this.ctx; },
    // carillon doux (deux notes en fondu) — plus discret qu'un bip
    chime(level, volume) {
      try {
        const ctx = this.ac(), t0 = ctx.currentTime + 0.02;
        const notes = level === 'danger' ? [784, 587.3] : level === 'warn' ? [659.3, 880] : [880, 1174.7];
        notes.forEach((f, i) => {
          const t = t0 + i * 0.17;
          for (const [mult, amp] of [[1, 1], [2, 0.18]]) {
            const o = ctx.createOscillator(), g = ctx.createGain();
            o.type = 'sine'; o.frequency.value = f * mult;
            g.gain.setValueAtTime(0, t);
            g.gain.linearRampToValueAtTime(volume * 0.22 * amp, t + 0.015);
            g.gain.exponentialRampToValueAtTime(0.0001, t + 0.55);
            o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + 0.6);
          }
        });
        return 380;
      } catch { return 0; }
    },
    enqueue(job) {
      const key = job.url || job.text || ('chime-' + job.level);
      const now = Date.now();
      if (now - (this.recent.get(key) || 0) < 4000) return;   // même annonce reçue deux fois : ignorée
      this.recent.set(key, now);
      if (this.queue.length > 3) this.queue.shift();          // pas d'empilement interminable
      this.queue.push(job);
      this.pump();
    },
    async pump() {
      if (this.playing || !this.queue.length) return;
      this.playing = true;
      const job = this.queue.shift();
      try {
        const vol = Math.max(0, Math.min(1, job.volume ?? 0.7));
        if (job.sound) { const d = this.chime(job.level, vol); await new Promise(r => setTimeout(r, d)); }
        if (job.url) await this.playUrl(job.url, vol);
        else if (job.text) await this.speakText(job.text, vol, job.rate);
      } catch (e) { console.warn('audio', e); }
      await new Promise(r => setTimeout(r, 250));
      this.playing = false;
      this.pump();
    },
    playUrl(url, vol) {
      return new Promise(resolve => {
        const a = new window.Audio(url);
        a.volume = vol;
        const done = () => resolve();
        a.onended = done; a.onerror = done;
        setTimeout(done, 15000);
        a.play().catch(done);
      });
    },
    speakText(text, vol, rate) {
      return new Promise(resolve => {
        if (!window.speechSynthesis) return resolve();
        const u = new SpeechSynthesisUtterance(text);
        u.lang = 'fr-FR'; u.rate = rate || 1; u.volume = vol;
        const voices = speechSynthesis.getVoices().filter(v => /^fr/i.test(v.lang));
        u.voice = voices.find(v => /natural|neural|online/i.test(v.name)) || voices[0] || null;
        u.onend = resolve; u.onerror = resolve;
        setTimeout(resolve, 12000);
        speechSynthesis.speak(u);
      });
    },
    handle() { /* les notifications WebSocket n'émettent plus de son (évite les lectures en double) */ }
  };
  if (window.ets2App && window.ets2App.onAudio) window.ets2App.onAudio(job => AlertAudio.enqueue(job));

  window.Core = Core; window.U = U; window.F = F; window.AlertAudio = AlertAudio;
})();
