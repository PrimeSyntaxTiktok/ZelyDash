'use strict';
// Source de télémétrie : lance telemetry-bridge.exe (ou le mode démo), détecte les événements,
// calcule la session, les alertes et le tracé GPS.
const { spawn } = require('child_process');
const readline = require('readline');
const path = require('path');
const fs = require('fs');
const EventEmitter = require('events');
const { DemoSource } = require('./demo');

const TOGGLE_EVENTS = ['jobCancelled', 'jobDelivered', 'fined', 'tollgate', 'ferry', 'train'];

const FINE_LABELS = {
  crash: 'Collision', avoid_sleeping: 'Conduite sans repos', wrong_way: 'Contresens', speeding_camera: 'Radar de vitesse',
  no_lights: 'Feux éteints', red_signal: 'Feu rouge grillé', speeding: 'Excès de vitesse', avoid_weighing: 'Contrôle de poids évité',
  illegal_trailer: 'Remorque illégale', avoid_inspection: 'Inspection évitée', illegal_border_crossing: 'Passage de frontière illégal',
  hard_shoulder_violation: 'Bande d\'arrêt d\'urgence', damaged_vehicle_usage: 'Véhicule endommagé', generic: 'Infraction'
};

function bridgePath() {
  const candidates = [
    path.join(process.resourcesPath || '', 'bin', 'telemetry-bridge.exe'),
    path.join(__dirname, '..', '..', 'bin', 'telemetry-bridge.exe')
  ];
  return candidates.find(p => { try { return fs.existsSync(p); } catch { return false; } });
}

class Telemetry extends EventEmitter {
  constructor({ settings, history }) {
    super();
    this.settings = settings;   // JsonFile
    this.history = history;     // JsonFile
    this.proc = null;
    this.demo = null;
    this.mode = 'none';
    this.connected = false;     // mémoire partagée trouvée
    this.frame = null;
    this.prevFlags = null;
    this.lastJob = null;
    this.alerts = new Map();
    this.alertState = {};
    this.lightsSig = null;
    this.lightsChangedAt = 0;
    this.engineSince = 0;
    this.lastDamage = null;
    this.lastCargoDamage = null;
    this.trace = [];
    this.lastTracePt = null;
    this.prevFuel = null;
    this.lastFrameAt = 0;
    this.session = this.newSession();
    this.bridgeError = null;
  }

  newSession() {
    return { startedAt: Date.now(), distanceKm: 0, drivingTimeS: 0, maxSpeed: 0, fuelUsed: 0, startOdometer: null, lastOdometer: null, income: 0, expenses: 0, deliveries: 0 };
  }

  start() {
    if (this.settings.data.demo || process.argv.includes('--demo')) this.startDemo();
    else this.startBridge();
  }

  stop() {
    if (this.proc) { try { this.proc.stdin.end(); this.proc.kill(); } catch {} this.proc = null; }
    if (this.demo) { this.demo.stop(); this.demo = null; }
    this.mode = 'none';
  }

  restart() { this.stop(); this.prevFlags = null; this.start(); }

  startDemo() {
    this.mode = 'demo';
    this.connected = true;
    this.demo = new DemoSource(f => this.handleFrame(f));
    this.demo.start();
    this.emit('status', this.status());
  }

  startBridge() {
    const exe = bridgePath();
    this.mode = 'game';
    if (!exe) {
      this.bridgeError = 'telemetry-bridge.exe introuvable (lancer "npm run build:bridge")';
      this.emit('status', this.status());
      return;
    }
    const hz = Math.max(10, Math.min(60, this.settings.data.rateHz || 30));
    const proc = spawn(exe, ['--hz', String(hz)], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = proc;
    this.bridgeError = null;
    const rl = readline.createInterface({ input: proc.stdout });
    rl.on('line', line => {
      if (!line) return;
      let msg;
      try { msg = JSON.parse(line); } catch { return; }
      if (msg.t === 'frame') this.handleFrame(msg);
      else if (msg.t === 'status') this.setConnected(!!msg.connected);
      else if (msg.t === 'error') { this.bridgeError = msg.message; this.emit('status', this.status()); }
    });
    proc.stderr.on('data', d => { this.bridgeError = String(d).slice(0, 300); });
    proc.on('exit', code => {
      if (this.proc !== proc) return;
      this.proc = null;
      this.setConnected(false);
      if (this.mode === 'game') {
        this.bridgeError = `Bridge arrêté (code ${code}), redémarrage…`;
        setTimeout(() => { if (this.mode === 'game' && !this.proc) this.startBridge(); }, 2000);
      }
    });
    proc.on('error', e => { this.bridgeError = e.message; this.emit('status', this.status()); });
  }

  setConnected(v) {
    if (this.connected === v) return;
    this.connected = v;
    if (!v) { this.frame = null; this.prevFlags = null; }
    this.emit('status', this.status());
  }

  status() {
    const f = this.frame;
    return {
      mode: this.mode,
      connected: this.connected,
      sdkActive: !!(f && f.sdk.active),
      paused: !!(f && f.sdk.paused),
      game: f ? f.sdk.game : null,
      gameVersion: f ? f.sdk.gameVersion : null,
      pluginRevision: f ? f.sdk.pluginRevision : null,
      error: this.bridgeError
    };
  }

  // ------------------------------------------------------------------ frames
  handleFrame(f) {
    const wasActive = this.frame && this.frame.sdk.active;
    const wasPaused = this.frame && this.frame.sdk.paused;
    if (!this.connected) this.setConnected(true);
    const now = Date.now();
    const dt = this.lastFrameAt ? Math.min(1, (now - this.lastFrameAt) / 1000) : 0;
    this.lastFrameAt = now;
    this.frame = f;

    if (f.sdk.active) {
      this.detectEvents(f);
      if (!f.sdk.paused) {
        this.updateSession(f, dt);
        this.updateTrace(f);
      }
      this.evaluateAlerts(f);
    }
    f.session = this.sessionPublic();
    f.alerts = [...this.alerts.values()];
    if (wasActive !== f.sdk.active || wasPaused !== f.sdk.paused) this.emit('status', this.status());
    this.emit('frame', f);
  }

  // ------------------------------------------------------------------ events
  detectEvents(f) {
    const fl = f.flags;
    if (f.job.onJob && f.job.cargo) {
      this.lastJob = { ...f.job, trailer: f.trailers[0] ? `${f.trailers[0].brand} ${f.trailers[0].name}`.trim() : '' };
    }
    if (!this.prevFlags) { this.prevFlags = { ...fl }; return; }
    const p = this.prevFlags;
    const g = f.gameplay;
    const job = this.lastJob || {};
    const jobInfo = {
      cargo: job.cargo, cargoId: job.cargoId, cargoMass: job.cargoMass, citySrc: job.citySrc, companySrc: job.companySrc,
      cityDst: job.cityDst, companyDst: job.companyDst, income: job.income, plannedDistanceKm: job.plannedDistanceKm,
      market: job.market, special: job.special, trailer: job.trailer
    };
    for (const k of TOGGLE_EVENTS) {
      if (fl[k] === p[k]) continue;
      let ev = null;
      switch (k) {
        case 'jobDelivered':
          ev = { kind: 'delivered', amount: g.delivered.revenue, xp: g.delivered.earnedXp, cargoDamage: g.delivered.cargoDamage,
            distanceKm: g.delivered.distanceKm, deliveryTime: g.delivered.deliveryTime, autopark: g.delivered.autoparkUsed,
            autoload: g.delivered.autoloadUsed, ...jobInfo };
          break;
        case 'jobCancelled':
          ev = { kind: 'cancelled', amount: -Math.abs(g.cancelled.penalty), ...jobInfo };
          break;
        case 'fined':
          ev = { kind: 'fine', amount: -Math.abs(g.fine.amount), offence: g.fine.offence, label: FINE_LABELS[g.fine.offence] || g.fine.offence };
          break;
        case 'tollgate':
          ev = { kind: 'toll', amount: -Math.abs(g.tollgate.amount) };
          break;
        case 'ferry':
          ev = { kind: 'ferry', amount: -Math.abs(g.ferry.amount), source: g.ferry.source, target: g.ferry.target };
          break;
        case 'train':
          ev = { kind: 'train', amount: -Math.abs(g.train.amount), source: g.train.source, target: g.train.target };
          break;
      }
      if (ev) this.pushEvent(ev, f);
    }
    if (fl.refuelPayed && !p.refuelPayed && g.refuelAmount > 0.5) {
      const price = this.settings.data.economy.fuelPrice || 0;
      this.pushEvent({ kind: 'refuel', liters: g.refuelAmount, amount: -Math.round(g.refuelAmount * price) }, f);
    }
    if (fl.onJob && !p.onJob && f.job.cargo) {
      this.pushEvent({ kind: 'jobStarted', amount: 0, cargo: f.job.cargo, cargoMass: f.job.cargoMass, citySrc: f.job.citySrc, companySrc: f.job.companySrc,
        cityDst: f.job.cityDst, companyDst: f.job.companyDst, income: f.job.income, plannedDistanceKm: f.job.plannedDistanceKm, market: f.job.market }, f);
    }
    this.prevFlags = { ...fl };
  }

  pushEvent(ev, f) {
    ev.ts = Date.now();
    ev.gameTime = f.game.timeAbs;
    ev.game = f.sdk.game;
    ev.demo = !!f.demo;
    ev.truck = `${f.truck.brand} ${f.truck.name}`.trim();
    if (ev.kind === 'delivered') { this.session.income += ev.amount || 0; this.session.deliveries++; }
    else if (ev.amount < 0) this.session.expenses += -ev.amount;
    const h = this.history.data;
    h.events.push(ev);
    if (h.events.length > 20000) h.events.splice(0, h.events.length - 20000);
    this.history.save();
    this.emit('event', ev);
    const say = this.describeEvent(ev);
    if (say) this.emit('notify', { id: 'ev-' + ev.ts, level: ev.amount < 0 ? 'warn' : 'info', title: say.title, text: say.text, speak: say.speak });
  }

  describeEvent(ev) {
    const cur = ev.game === 'ats' ? '$' : '€';
    const amt = Math.abs(ev.amount || 0).toLocaleString('fr-FR');
    switch (ev.kind) {
      case 'delivered': return { title: 'Livraison terminée', text: `${ev.cargo || 'Cargaison'} → ${ev.cityDst || ''} : +${amt} ${cur}`, speak: `Livraison terminée. ${amt} ${ev.game === 'ats' ? 'dollars' : 'euros'} gagnés.` };
      case 'cancelled': return { title: 'Mission annulée', text: `Pénalité ${amt} ${cur}`, speak: 'Mission annulée.' };
      case 'fine': return { title: 'Amende', text: `${ev.label} : -${amt} ${cur}`, speak: `Amende : ${ev.label}.` };
      case 'toll': return { title: 'Péage', text: `-${amt} ${cur}` };
      case 'ferry': return { title: 'Ferry', text: `${ev.source} → ${ev.target} : -${amt} ${cur}` };
      case 'train': return { title: 'Train', text: `${ev.source} → ${ev.target} : -${amt} ${cur}` };
      case 'refuel': return { title: 'Plein effectué', text: `${ev.liters.toFixed(0)} L` };
      case 'jobStarted': return { title: 'Nouvelle mission', text: `${ev.cargo} : ${ev.citySrc} → ${ev.cityDst}`, speak: `Nouvelle mission vers ${ev.cityDst}.` };
    }
    return null;
  }

  // ------------------------------------------------------------------ session
  updateSession(f, dt) {
    const s = this.session, t = f.truck;
    if (t.odometer > 0) {
      if (s.lastOdometer != null) {
        const d = t.odometer - s.lastOdometer;
        if (d > 0 && d < 1) s.distanceKm += d; // ignore téléportations / ferries
      }
      s.lastOdometer = t.odometer;
    } else {
      s.distanceKm += Math.abs(t.speed) * dt / 1000;
    }
    if (Math.abs(t.speed) > 0.5) s.drivingTimeS += dt;
    s.maxSpeed = Math.max(s.maxSpeed, Math.abs(t.speed));
    if (this.prevFuel != null) {
      const d = this.prevFuel - t.fuel;
      if (d > 0 && d < 2) s.fuelUsed += d;
    }
    this.prevFuel = t.fuel;
  }

  sessionPublic() {
    const s = this.session;
    return {
      startedAt: s.startedAt, distanceKm: s.distanceKm, drivingTimeS: s.drivingTimeS, maxSpeed: s.maxSpeed,
      avgSpeed: s.drivingTimeS > 10 ? (s.distanceKm * 1000) / s.drivingTimeS : 0,
      fuelUsed: s.fuelUsed, fuelPer100: s.distanceKm > 1 ? (s.fuelUsed / s.distanceKm) * 100 : 0,
      income: s.income, expenses: s.expenses, deliveries: s.deliveries
    };
  }

  resetSession() { this.session = this.newSession(); this.prevFuel = null; }

  // ------------------------------------------------------------------ trace
  updateTrace(f) {
    const p = f.truck.pos;
    if (!p || (p.x === 0 && p.z === 0)) return;
    const last = this.lastTracePt;
    if (last) {
      const d = Math.hypot(p.x - last[0], p.z - last[1]);
      if (d < 25) return;
      if (d > 3000) this.trace.push(null); // saut (ferry, téléportation)
    }
    const pt = [Math.round(p.x), Math.round(p.z)];
    this.trace.push(pt);
    this.lastTracePt = pt;
    if (this.trace.length > 40000) this.trace.splice(0, 5000);
    this.emit('trace', pt);
  }

  // ------------------------------------------------------------------ alertes
  // Chaque règle : délai avant déclenchement (on), maintien avant extinction (off), délai minimum avant
  // de répéter l'annonce vocale (cooldown) et répétition optionnelle tant qu'elle reste active (repeat).
  rule(id, cond, def, opt = {}) {
    const now = Date.now();
    const st = this.alertState[id] || (this.alertState[id] = { active: false, onSince: 0, offSince: 0, lastSpoken: 0 });
    const on = opt.on || 0, off = opt.off || 0, cooldown = (opt.cooldown ?? 120) * 1000, repeat = (opt.repeat || 0) * 1000;
    if (cond) {
      st.offSince = 0;
      if (!st.onSince) st.onSince = now;
      if (!st.active && now - st.onSince >= on * 1000) {
        st.active = true;
        const speak = now - st.lastSpoken >= cooldown;
        if (speak) st.lastSpoken = now;
        const a = { id, ...def, since: now };
        this.alerts.set(id, a);
        this.emit('notify', { ...a, speak: speak ? def.speak : null, sound: speak });
      } else if (st.active) {
        const a = this.alerts.get(id); if (a) { a.text = def.text; a.title = def.title; a.level = def.level; }
        if (repeat && now - st.lastSpoken >= repeat) { st.lastSpoken = now; this.emit('notify', { id, ...def, speak: def.speak, sound: true, repeat: true }); }
      }
    } else {
      st.onSince = 0;
      if (st.active) {
        if (!st.offSince) st.offSince = now;
        if (now - st.offSince >= off * 1000) { st.active = false; this.alerts.delete(id); }
      }
    }
    return st.active;
  }

  clearAlerts() { this.alerts.clear(); for (const k in this.alertState) { this.alertState[k].active = false; this.alertState[k].onSince = 0; } }

  evaluateAlerts(f) {
    const A = this.settings.data.alerts, t = f.truck, u = this.settings.data.units;
    if (f.sdk.paused) return;
    const now = Date.now();
    const kmh = Math.abs(t.speed) * 3.6, limit = f.nav.speedLimit * 3.6;
    const mph = u.speed === 'mph';
    const spd = v => mph ? Math.round(v / 1.609) : Math.round(v);
    const unit = mph ? 'mph' : 'km/h';
    const moving = kmh > 5;

    // moteur démarré depuis combien de temps (la pression d'air est basse au démarrage : normal)
    if (t.engine && !this.engineSince) this.engineSince = now;
    if (!t.engine) this.engineSince = 0;
    const engineWarm = this.engineSince && now - this.engineSince > 25000;

    // --- vitesse (hystérésis : se déclenche au-dessus de limite+tolérance, s'éteint sous limite+tolérance-3)
    const tol = A.speeding.tolerance;
    const wasOver = this.alertState.speeding && this.alertState.speeding.active;
    const over = A.speeding.enabled && limit > 1 && kmh > limit + (wasOver ? tol - 3 : tol);
    this.rule('speeding', over, {
      level: 'danger', title: 'Excès de vitesse', text: `${spd(kmh)} ${unit} pour une limite de ${spd(limit)}`,
      speak: `Attention, la vitesse est limitée à ${spd(limit)}.`
    }, { on: A.speeding.delay, off: 1.5, cooldown: 40 });

    // --- carburant / AdBlue
    const fuelPct = t.fuelCapacity > 0 ? (t.fuel / t.fuelCapacity) * 100 : 100;
    const range = Math.round(mph ? t.fuelRange / 1.609 : t.fuelRange), dUnit = mph ? 'miles' : 'kilomètres';
    this.rule('fuel', A.fuel.enabled && t.fuelCapacity > 0 && fuelPct < A.fuel.percent && fuelPct >= A.fuel.percent / 2, {
      level: 'warn', title: 'Carburant bas', text: `${fuelPct.toFixed(0)} % · environ ${range} ${mph ? 'mi' : 'km'} d'autonomie`,
      speak: `Le réservoir est bientôt vide. Il reste environ ${range} ${dUnit}.`
    }, { on: 3, off: 20, cooldown: 900 });
    this.rule('fuelCritical', A.fuel.enabled && t.fuelCapacity > 0 && fuelPct < A.fuel.percent / 2, {
      level: 'danger', title: 'Carburant très bas', text: `${fuelPct.toFixed(0)} % · environ ${range} ${mph ? 'mi' : 'km'}`,
      speak: `Réserve de carburant presque épuisée. Faites le plein dès que possible.`
    }, { on: 3, off: 20, cooldown: 600, repeat: 900 });
    const adPct = t.adblueCapacity > 0 ? (t.adblue / t.adblueCapacity) * 100 : 100;
    this.rule('adblue', A.adblue.enabled && t.adblueCapacity > 0 && adPct < A.adblue.percent, {
      level: 'warn', title: 'AdBlue bas', text: `${adPct.toFixed(0)} %`, speak: `Le niveau d'AdBlue est bas.`
    }, { on: 3, off: 20, cooldown: 1800 });

    // --- repos (restStop = minutes de jeu avant le repos obligatoire)
    const rs = f.game.restStop;
    const hm = m => { const h = Math.floor(m / 60), mm = m % 60; return h ? `${h} heure${h > 1 ? 's' : ''}${mm ? ' ' + mm : ''}` : `${mm} minutes`; };
    this.rule('restSoon', A.rest.enabled && t.engine && rs > 0 && rs < A.rest.minutes, {
      level: 'warn', title: 'Repos bientôt nécessaire', text: `Dans ${Math.floor(rs / 60)} h ${String(rs % 60).padStart(2, '0')} (temps de jeu)`,
      speak: `Pensez à votre pause. Vous devrez dormir dans environ ${hm(rs)}.`
    }, { on: 2, off: 30, cooldown: 3600 });
    this.rule('restNow', A.rest.enabled && t.engine && rs <= 0 && rs > -100000 && rs !== 0, {
      level: 'danger', title: 'Repos obligatoire', text: 'Trouvez un parking ou une aire pour dormir',
      speak: `Vous êtes fatigué. Arrêtez-vous pour dormir dès que possible.`
    }, { on: 2, off: 30, cooldown: 600, repeat: 900 });

    // --- délai de livraison
    const left = f.job.onJob && f.job.deliveryTime > 0 && f.job.deliveryTime < 4e9 ? f.job.deliveryTime - f.game.timeAbs : null;
    this.rule('deadline', A.deadline.enabled && left != null && left >= 0 && left < A.deadline.minutes, {
      level: 'warn', title: 'Délai de livraison proche', text: `Reste ${Math.floor((left || 0) / 60)} h ${String((left || 0) % 60).padStart(2, '0')}`,
      speak: `La livraison doit être faite dans moins de ${hm(Math.max(1, left || 0))}.`
    }, { on: 2, off: 30, cooldown: 3600 });
    this.rule('late', A.deadline.enabled && left != null && left < 0, {
      level: 'danger', title: 'Livraison en retard', text: `Retard de ${Math.floor(-(left || 0) / 60)} h ${String(-(left || 0) % 60).padStart(2, '0')}`,
      speak: `Vous êtes en retard pour cette livraison.`
    }, { on: 2, off: 30, cooldown: 3600 });

    // --- voyants (seulement moteur chaud ou en roulant, pour ignorer la montée en pression au démarrage)
    const W = t.warnings, warn = [];
    if (W.airPressureEmergency && (engineWarm || moving)) warn.push(['Pression d\'air critique', 'La pression d\'air est critique. Arrêtez-vous.']);
    else if (W.airPressure && (engineWarm || moving)) warn.push(['Pression d\'air basse', 'La pression d\'air est basse.']);
    if (W.oilPressure && engineWarm) warn.push(['Pression d\'huile', 'Alerte pression d\'huile.']);
    if (W.waterTemperature && t.engine) warn.push(['Moteur trop chaud', 'Le moteur surchauffe.']);
    if (W.batteryVoltage && engineWarm) warn.push(['Batterie', 'Problème de charge de la batterie.']);
    this.rule('warnings', A.warnings.enabled && t.electric && warn.length > 0, {
      level: 'danger', title: warn.length ? warn[0][0] : 'Voyant', text: warn.map(w => w[0]).join(' · '), speak: warn.length ? warn[0][1] : null
    }, { on: 3, off: 3, cooldown: 180 });

    // --- phares la nuit
    const L = t.lights;
    const sig = `${L.parking}|${L.beamLow}|${L.beamHigh}`;
    if (sig !== this.lightsSig) { this.lightsSig = sig; this.lightsChangedAt = now; }
    const hour = Math.floor((((f.game.timeAbs % 1440) + 1440) % 1440) / 60);
    const from = A.lights.from ?? 21, to = A.lights.to ?? 6;
    const night = from > to ? (hour >= from || hour < to) : (hour >= from && hour < to);
    const headlights = L.beamLow || L.beamHigh;
    const justTouched = now - (this.lightsChangedAt || 0) < 8000;
    const needLights = A.lights.enabled && t.engine && night && kmh > 20 && !headlights;
    this.rule('lights', needLights && !justTouched, {
      level: 'warn', title: 'Phares éteints', text: L.parking ? 'Feux de position seulement : passez en feux de croisement' : 'Il fait nuit : allumez vos phares',
      speak: L.parking ? 'Il fait nuit. Passez en feux de croisement.' : 'Il fait nuit. Allumez vos phares.'
    }, { on: 10, off: 0, cooldown: 300 });

    // --- frein de parc serré en roulant
    this.rule('parkbrake', A.parkingBrake.enabled && t.parkBrake && kmh > 5, {
      level: 'danger', title: 'Frein de parc serré', text: 'Le camion roule avec le frein de parc', speak: 'Le frein de parc est serré.'
    }, { on: 1.5, off: 0, cooldown: 30 });

    // --- dégâts (événements)
    const dmg = Math.max(t.wear.engine, t.wear.transmission, t.wear.cabin, t.wear.chassis, t.wear.wheels) * 100;
    if (this.lastDamage == null || dmg < this.lastDamage) this.lastDamage = dmg;
    if (A.damage.enabled && dmg - this.lastDamage >= A.damage.step) {
      this.emit('notify', { id: 'damage-' + now, level: 'warn', title: 'Dégâts camion', text: `+${(dmg - this.lastDamage).toFixed(1)} % (usure max ${dmg.toFixed(1)} %)`, speak: 'Le camion a été endommagé.', sound: true });
      this.lastDamage = dmg;
    }
    const cdmg = (f.job.cargoDamage || 0) * 100;
    if (this.lastCargoDamage == null || !f.job.onJob || cdmg < this.lastCargoDamage) this.lastCargoDamage = cdmg;
    if (A.cargoDamage.enabled && cdmg - this.lastCargoDamage >= A.cargoDamage.step) {
      this.emit('notify', { id: 'cargo-' + now, level: 'warn', title: 'Cargaison endommagée', text: `${cdmg.toFixed(1)} % de dégâts`, speak: `Attention, la cargaison est endommagée à ${Math.round(cdmg)} pour cent.`, sound: true });
      this.lastCargoDamage = cdmg;
    }
  }
}

module.exports = { Telemetry, FINE_LABELS, bridgePath };
