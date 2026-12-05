// Bibliothèque de widgets partagée entre le dashboard et les overlays.
// Chaque widget : { id, name, cat, desc, create(el, ctx) -> { update(frame, ctx), destroy? } }
(function () {
  'use strict';
  const W = {};
  const list = [];
  const reg = def => { W[def.id] = def; list.push(def); };

  // ------------------------------------------------------------------ helpers
  function refs(el) { const r = {}; el.querySelectorAll('[data-k]').forEach(n => { r[n.dataset.k] = n; }); return r; }
  function txt(n, v) { if (n && n.__v !== v) { n.__v = v; n.textContent = v; } }
  function html(n, v) { if (n && n.__h !== v) { n.__h = v; n.innerHTML = v; } }
  function cls(n, c, on) { if (n) n.classList.toggle(c, !!on); }
  function bar(n, frac) { if (n) { const v = Math.max(0, Math.min(1, frac || 0)); if (n.__f !== v) { n.__f = v; n.style.width = (v * 100).toFixed(1) + '%'; } } }
  function vbar(n, frac) { if (n) { const v = Math.max(0, Math.min(1, frac || 0)); n.style.height = (v * 100).toFixed(1) + '%'; } }
  function lvlColor(frac) { // 0 = bon, 1 = mauvais
    const f = Math.max(0, Math.min(1, frac));
    return f < 0.15 ? 'var(--ok)' : f < 0.4 ? 'var(--warn)' : 'var(--danger)';
  }
  const noData = f => !f || !f.sdk || !f.sdk.active;

  // Jauge SVG en arc (270°)
  const A0 = -225, SWEEP = 270;
  function polar(cx, cy, r, deg) { const a = deg * Math.PI / 180; return [cx + r * Math.cos(a), cy + r * Math.sin(a)]; }
  function arcPath(cx, cy, r, d0, d1) {
    const [x0, y0] = polar(cx, cy, r, d0), [x1, y1] = polar(cx, cy, r, d1);
    return `M${x0.toFixed(2)} ${y0.toFixed(2)} A${r} ${r} 0 ${d1 - d0 > 180 ? 1 : 0} 1 ${x1.toFixed(2)} ${y1.toFixed(2)}`;
  }
  function gaugeSvg({ max, step, labelStep, labelDiv = 1, bands = [] }) {
    const cx = 100, cy = 100, r = 86;
    let s = `<svg viewBox="0 0 200 200" class="gauge">`;
    s += `<path d="${arcPath(cx, cy, r, A0, A0 + SWEEP)}" class="g-track"/>`;
    for (const b of bands) s += `<path d="${arcPath(cx, cy, r, A0 + SWEEP * b.from / max, A0 + SWEEP * Math.min(1, b.to / max))}" class="g-band ${b.cls}"/>`;
    s += `<path data-k="arc" d="" class="g-val"/>`;
    for (let v = 0; v <= max + 1e-6; v += step) {
      const d = A0 + SWEEP * v / max, major = Math.abs(v / labelStep - Math.round(v / labelStep)) < 1e-6;
      const [x0, y0] = polar(cx, cy, r - (major ? 14 : 8), d), [x1, y1] = polar(cx, cy, r - 3, d);
      s += `<line x1="${x0.toFixed(1)}" y1="${y0.toFixed(1)}" x2="${x1.toFixed(1)}" y2="${y1.toFixed(1)}" class="g-tick ${major ? 'major' : ''}"/>`;
      if (major) { const [tx, ty] = polar(cx, cy, r - 26, d); s += `<text x="${tx.toFixed(1)}" y="${(ty + 4).toFixed(1)}" class="g-lbl">${Math.round(v / labelDiv)}</text>`; }
    }
    s += `<line data-k="mark" x1="0" y1="0" x2="0" y2="0" class="g-mark"/>`;
    s += `<line data-k="mark2" x1="0" y1="0" x2="0" y2="0" class="g-mark2"/>`;
    s += `<g data-k="needle" class="g-needle"><line x1="${cx}" y1="${cy}" x2="${cx + r - 10}" y2="${cy}"/><circle cx="${cx}" cy="${cy}" r="7"/></g>`;
    s += `</svg>`;
    return s;
  }
  function gaugeSet(r, value, max) {
    const f = Math.round(Math.max(0, Math.min(1, value / max)) * 1000) / 1000;
    if (r.__gf === f) return;
    r.__gf = f;
    const d = A0 + SWEEP * f;
    r.needle.setAttribute('transform', `rotate(${d.toFixed(2)} 100 100)`);
    r.arc.setAttribute('d', f > 0.002 ? arcPath(100, 100, 86, A0, d) : '');
  }
  function gaugeMark(n, value, max) {
    const key = Math.round((value || 0) * 10);
    if (n.__mk === key) return;
    n.__mk = key;
    if (!value || value <= 0) { n.style.display = 'none'; return; }
    n.style.display = '';
    const d = A0 + SWEEP * Math.min(1, value / max);
    const [x0, y0] = polar(100, 100, 92, d), [x1, y1] = polar(100, 100, 74, d);
    n.setAttribute('x1', x0); n.setAttribute('y1', y0); n.setAttribute('x2', x1); n.setAttribute('y2', y1);
  }

  // Icônes (SVG inline, 24x24)
  const I = {
    left: '<path d="M10 5 3 12l7 7v-4h11V9H10z"/>',
    right: '<path d="M14 5l7 7-7 7v-4H3V9h11z"/>',
    low: '<path d="M10 6c-3.5 0-6 2.7-6 6s2.5 6 6 6h2V6zM14 8l7 1.5M14 11l7 1.5M14 14l7 1.5M14 17l7 1.5" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M10 6c-3.5 0-6 2.7-6 6s2.5 6 6 6h2V6z"/>',
    high: '<path d="M10 6c-3.5 0-6 2.7-6 6s2.5 6 6 6h2V6z"/><path d="M14 7h7M14 10h7M14 13h7M14 16h7" stroke="currentColor" stroke-width="1.8"/>',
    park: '<circle cx="8" cy="12" r="4"/><circle cx="16" cy="12" r="4"/><path d="M2 12h2M20 12h2M8 5v2M16 5v2M8 17v2M16 17v2" stroke="currentColor" stroke-width="1.6"/>',
    beacon: '<path d="M7 18v-6a5 5 0 0 1 10 0v6zM5 20h14v2H5zM12 2v3M4.5 5.5l2 2M19.5 5.5l-2 2" stroke="currentColor" stroke-width="1.5"/>',
    hazard: '<path d="M12 3 2 20h20zm0 5 5.8 10H6.2z" fill-rule="evenodd"/>',
    pbrake: '<circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2"/><text x="12" y="16.5" text-anchor="middle" font-size="12" font-weight="800">P</text>',
    ebrake: '<text x="12" y="16" text-anchor="middle" font-size="10" font-weight="800">EB</text><path d="M3 12a9 9 0 0 1 3-6.7M21 12a9 9 0 0 0-3-6.7" stroke="currentColor" stroke-width="2" fill="none"/>',
    retarder: '<text x="12" y="16.5" text-anchor="middle" font-size="12" font-weight="800">R</text><circle cx="12" cy="12" r="9.5" fill="none" stroke="currentColor" stroke-width="1.6" stroke-dasharray="3 2"/>',
    cruise: '<path d="M4 16a8 8 0 1 1 16 0" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 16l4-6" stroke="currentColor" stroke-width="2.2"/><circle cx="12" cy="16" r="2"/>',
    diff: '<circle cx="12" cy="12" r="4" fill="none" stroke="currentColor" stroke-width="2"/><path d="M2 12h6M16 12h6M12 2v6M12 16v6" stroke="currentColor" stroke-width="2"/>',
    lift: '<circle cx="7" cy="16" r="3"/><circle cx="17" cy="16" r="3"/><path d="M12 3v8M8.5 6.5 12 3l3.5 3.5" stroke="currentColor" stroke-width="2" fill="none"/>',
    wipers: '<path d="M3 18a12 12 0 0 1 18 0" fill="none" stroke="currentColor" stroke-width="2"/><path d="M12 18 7 7M12 18l5-11" stroke="currentColor" stroke-width="2"/>',
    engine: '<path d="M4 9h2V7h5v2h3l2 2h2v-2h2v8h-2v-2h-2l-2 2H7l-1-2H4z"/>',
    battery: '<path d="M3 7h18v12H3zM6 5h3v2H6zM15 5h3v2h-3z"/><path d="M6 13h4M15 11v4M13 13h4" stroke="var(--bg-ico,#000)" stroke-width="1.6"/>',
    oil: '<path d="M3 10h7l2-2 9 2-5 6H5zM20 14c0 1.5 1 2.5 1 3.5a1 1 0 0 1-2 0c0-1 1-2 1-3.5z"/>',
    temp: '<path d="M11 3h2v10.3a3.5 3.5 0 1 1-2 0zM15 6h4M15 9h3M15 12h4" stroke="currentColor" stroke-width="1.4"/>',
    air: '<circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2"/><text x="12" y="15.5" text-anchor="middle" font-size="8" font-weight="800">AIR</text>',
    fuel: '<path d="M4 4h9v16H4zM6 6v5h5V6zM13 9h2l2 2v6a1.5 1.5 0 0 0 3 0V8l-3-3" fill-rule="evenodd"/>',
    adblue: '<path d="M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z"/>',
    electric: '<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',
    trailer: '<path d="M2 6h15v10H2zM17 14h3v2h-3zM5 18a1.5 1.5 0 1 0 0 .1M12 18a1.5 1.5 0 1 0 0 .1"/>',
    reverse: '<text x="12" y="16.5" text-anchor="middle" font-size="12" font-weight="800">R</text><rect x="3" y="3" width="18" height="18" rx="4" fill="none" stroke="currentColor" stroke-width="1.6"/>',
    brake: '<circle cx="12" cy="12" r="5"/><path d="M5 6a9 9 0 0 0 0 12M19 6a9 9 0 0 1 0 12" stroke="currentColor" stroke-width="2" fill="none"/>'
  };
  const ico = (k, extra = '') => `<svg viewBox="0 0 24 24" class="ico ${extra}" fill="currentColor">${I[k] || ''}</svg>`;

  // Graphique canvas léger
  function setupCanvas(cv) {
    const dpr = window.devicePixelRatio || 1;
    const rect = cv.getBoundingClientRect();
    const w = Math.max(10, rect.width), h = Math.max(10, rect.height);
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { g, w, h };
  }
  function cssVar(name) { return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888'; }

  // ================================================================== WIDGETS

  reg({
    id: 'speed', name: 'Vitesse (numérique)', cat: 'Conduite', desc: 'Grande vitesse, limitation et régulateur.',
    create(el) {
      el.innerHTML = `<div class="w-speed"><div class="big" data-k="v">0</div><div class="unit" data-k="u"></div>
        <div class="row-chips"><span class="chip" data-k="cc"></span><span class="chip lim" data-k="lim"></span></div></div>`;
      const r = refs(el);
      return {
        update(f) {
          const t = f && f.truck; const v = t ? Math.abs(U.speed(t.speed)) : 0;
          txt(r.v, Math.round(v)); txt(r.u, U.speedUnit());
          const lim = f ? U.speed(f.nav.speedLimit) : 0;
          cls(r.v, 'over', lim > 1 && v > lim + 1);
          txt(r.lim, lim > 1 ? `Limite ${Math.round(lim)}` : 'Pas de limite'); cls(r.lim, 'hidden', !f);
          txt(r.cc, t && t.cruise ? `Régul. ${Math.round(U.speed(t.cruiseSpeed))}` : ''); cls(r.cc, 'hidden', !(t && t.cruise));
        }
      };
    }
  });

  reg({
    id: 'speedo', name: 'Compteur de vitesse', cat: 'Conduite', desc: 'Compteur analogique avec repère de limitation et régulateur.',
    create(el) {
      let max = 0, r;
      const build = () => {
        max = U.speedUnit() === 'mph' ? 90 : 140;
        el.innerHTML = `<div class="w-gauge">${gaugeSvg({ max, step: 5, labelStep: 20, bands: [] })}
          <div class="g-center"><div class="g-big" data-k="v">0</div><div class="g-unit" data-k="u"></div><div class="g-sub" data-k="s"></div></div></div>`;
        r = refs(el);
      };
      build();
      return {
        update(f) {
          if ((U.speedUnit() === 'mph' ? 90 : 140) !== max) build();
          const t = f && f.truck; const v = t ? Math.abs(U.speed(t.speed)) : 0;
          gaugeSet(r, v, max); txt(r.v, Math.round(v)); txt(r.u, U.speedUnit());
          const lim = f ? U.speed(f.nav.speedLimit) : 0;
          gaugeMark(r.mark, lim, max); gaugeMark(r.mark2, t && t.cruise ? U.speed(t.cruiseSpeed) : 0, max);
          cls(r.v, 'over', lim > 1 && v > lim + 1);
          txt(r.s, t && t.cruise ? `Régul. ${Math.round(U.speed(t.cruiseSpeed))}` : lim > 1 ? `Limite ${Math.round(lim)}` : '');
        }
      };
    }
  });

  reg({
    id: 'tacho', name: 'Compte-tours', cat: 'Conduite', desc: 'Régime moteur, zone verte économique, zone rouge, rapport engagé.',
    create(el) {
      let max = 0, r;
      const build = rpmMax => {
        max = Math.max(2500, Math.ceil((rpmMax || 2500) / 500) * 500 + 500);
        const red = rpmMax || 2500;
        el.innerHTML = `<div class="w-gauge">${gaugeSvg({ max, step: 100, labelStep: 500, labelDiv: 100, bands: [{ from: 1000, to: 1500, cls: 'green' }, { from: red * 0.92, to: max, cls: 'red' }] })}
          <div class="g-center"><div class="g-big gear" data-k="g">N</div><div class="g-unit">×100 tr/min</div><div class="g-sub" data-k="s"></div></div></div>`;
        r = refs(el); r._rpmMax = rpmMax;
      };
      build(2500);
      return {
        update(f) {
          const t = f && f.truck;
          if (t && t.rpmMax && t.rpmMax !== r._rpmMax) build(t.rpmMax);
          const rpm = t ? t.rpm : 0;
          gaugeSet(r, rpm, max); txt(r.g, F.gear(t)); txt(r.s, `${Math.round(rpm)} tr/min`);
          cls(r.g, 'over', t && t.rpmMax && rpm > t.rpmMax * 0.92);
        }
      };
    }
  });

  reg({
    id: 'gear', name: 'Rapport & boîte', cat: 'Conduite', desc: 'Rapport engagé, type de boîte, ralentisseur, demi-rapport.',
    create(el) {
      el.innerHTML = `<div class="w-gear"><div class="gear-big" data-k="g">N</div>
        <div class="gear-info"><div data-k="st" class="muted"></div><div class="ret"><span class="muted">Ralentisseur</span><div class="steps" data-k="ret"></div></div>
        <div class="muted small" data-k="tg"></div></div></div>`;
      const r = refs(el);
      return {
        update(f) {
          const t = f && f.truck;
          txt(r.g, F.gear(t)); txt(r.st, t ? `${F.shifter(t.shifterType)} · ${t.gears} rapports` : '–');
          const n = t ? t.retarderSteps : 0, cur = t ? t.retarder : 0;
          let s = ''; for (let i = 1; i <= n; i++) s += `<i class="${i <= cur ? 'on' : ''}"></i>`;
          html(r.ret, n ? s : '<span class="muted small">aucun</span>');
          txt(r.tg, t && t.shifterType === 'hshifter' ? `Range ${t.shifterToggle[0] ? 'haute' : 'basse'} · Splitter ${t.shifterToggle[1] ? 'haut' : 'bas'}` : '');
        }
      };
    }
  });

  function tankWidget(id, name, desc, key, capKey, warnKey, icon) {
    reg({
      id, name, cat: 'Camion', desc,
      create(el) {
        el.innerHTML = `<div class="w-tank"><div class="tank-head">${ico(icon)}<span data-k="pct" class="tank-pct">–</span><span class="muted" data-k="abs"></span></div>
          <div class="meter"><div class="fill" data-k="bar"></div><div class="warnline" data-k="wl"></div></div>
          <div class="kv3" data-k="extra"></div></div>`;
        const r = refs(el);
        return {
          update(f) {
            const t = f && f.truck; if (!t) { txt(r.pct, '–'); return; }
            const cap = t[capKey] || 0, v = t[key] || 0, frac = cap ? v / cap : 0;
            txt(r.pct, `${Math.round(frac * 100)} %`); txt(r.abs, `${F.n(U.vol(v))} / ${F.n(U.vol(cap))} ${U.volUnit()}`);
            bar(r.bar, frac); r.wl.style.left = ((t[warnKey] || 0) * 100) + '%';
            cls(r.bar, 'low', t.warnings[key === 'fuel' ? 'fuel' : 'adblue'] || frac < (t[warnKey] || 0));
            if (key === 'fuel') {
              html(r.extra, `<div><b>${F.n(U.distKm(t.fuelRange))}</b><span>${U.distUnit()} autonomie</span></div>
                <div><b>${F.n(U.cons(t.fuelAvgConsumption * 100), 1)}</b><span>${U.consUnit()} moy.</span></div>
                <div><b>${F.money((cap - v) * ((Core.settings.economy || {}).fuelPrice || 0))}</b><span>pour le plein</span></div>`);
            } else html(r.extra, '');
          }
        };
      }
    });
  }
  tankWidget('fuel', 'Carburant', 'Niveau, autonomie, consommation moyenne et coût du plein.', 'fuel', 'fuelCapacity', 'fuelWarningFactor', 'fuel');
  tankWidget('adblue', 'AdBlue', 'Niveau d\'AdBlue.', 'adblue', 'adblueCapacity', 'adblueWarningFactor', 'adblue');

  reg({
    id: 'engine', name: 'Moteur & freins', cat: 'Camion', desc: 'Températures huile/eau, pressions huile/air, batterie, température des freins.',
    create(el) {
      const tile = (k, icon, label) => `<div class="metric" data-k="${k}"><div class="m-top">${ico(icon)}<span>${label}</span></div><div class="m-val" data-k="${k}V">–</div><div class="mini"><div data-k="${k}B"></div></div></div>`;
      el.innerHTML = `<div class="w-metrics">${tile('oilT', 'oil', 'Huile')}${tile('water', 'temp', 'Eau')}${tile('oilP', 'oil', 'Pression huile')}
        ${tile('air', 'air', 'Pression air')}${tile('batt', 'battery', 'Batterie')}${tile('brake', 'brake', 'Freins')}</div>`;
      const r = refs(el);
      const set = (k, val, frac, warn) => { txt(r[k + 'V'], val); bar(r[k + 'B'], frac); cls(r[k], 'warn', warn); };
      return {
        update(f) {
          const t = f && f.truck; if (!t) return;
          set('oilT', `${F.n(U.temp(t.oilTemperature))} ${U.tempUnit()}`, t.oilTemperature / 130, t.oilTemperature > 120);
          set('water', `${F.n(U.temp(t.waterTemperature))} ${U.tempUnit()}`, t.waterTemperature / (t.waterTemperatureWarning || 105), t.warnings.waterTemperature);
          set('oilP', `${F.n(U.pressure(t.oilPressure), 1)} ${U.pressureUnit()}`, t.oilPressure / 100, t.warnings.oilPressure && t.engine);
          set('air', `${F.n(U.pressure(t.airPressure), 1)} ${U.pressureUnit()}`, t.airPressure / 150, t.warnings.airPressure || t.warnings.airPressureEmergency);
          set('batt', `${F.n(t.batteryVoltage, 1)} V`, t.batteryVoltage / 30, t.warnings.batteryVoltage && t.engine);
          set('brake', `${F.n(U.temp(t.brakeTemperature))} ${U.tempUnit()}`, t.brakeTemperature / 400, t.brakeTemperature > 300);
        }
      };
    }
  });

  reg({
    id: 'indicators', name: 'Voyants', cat: 'Conduite', desc: 'Clignotants, feux, gyrophares, frein de parc, frein moteur, ralentisseur, régulateur, blocage de différentiel, essieu relevable, essuie-glaces, alertes.',
    create(el) {
      const keys = [['bl', 'left', 'Clignotant G', 'green'], ['low', 'low', 'Feux de croisement', 'green'], ['high', 'high', 'Feux de route', 'blue'], ['park', 'park', 'Feux de position', 'green'],
        ['beacon', 'beacon', 'Gyrophares', 'amber'], ['hazard', 'hazard', 'Warnings', 'red'], ['pb', 'pbrake', 'Frein de parc', 'red'], ['eb', 'ebrake', 'Frein moteur', 'amber'],
        ['ret', 'retarder', 'Ralentisseur', 'amber'], ['cc', 'cruise', 'Régulateur', 'green'], ['diff', 'diff', 'Blocage diff.', 'amber'], ['lift', 'lift', 'Essieu relevé', 'amber'],
        ['wip', 'wipers', 'Essuie-glaces', 'blue'], ['brk', 'brake', 'Feux stop', 'red'], ['rev', 'reverse', 'Marche arrière', 'white'],
        ['wFuel', 'fuel', 'Carburant', 'amber'], ['wAir', 'air', 'Pression air', 'red'], ['wOil', 'oil', 'Pression huile', 'red'], ['wWat', 'temp', 'Température', 'red'], ['wBat', 'battery', 'Batterie', 'red'],
        ['elec', 'electric', 'Contact', 'green'], ['eng', 'engine', 'Moteur', 'green'], ['br', 'right', 'Clignotant D', 'green']];
      el.innerHTML = `<div class="w-ind">${keys.map(([k, i, t, c]) => `<span class="ind ${c}" data-k="${k}" title="${t}">${ico(i)}</span>`).join('')}</div>`;
      const r = refs(el);
      return {
        update(f) {
          const t = f && f.truck, L = t ? t.lights : {}, Wn = t ? t.warnings : {};
          const s = (k, on) => cls(r[k], 'on', !!(t && on));
          s('bl', L.blinkerLeftOn); s('br', L.blinkerRightOn); s('low', L.beamLow); s('high', L.beamHigh); s('park', L.parking);
          s('beacon', L.beacon); s('hazard', L.hazard); s('pb', t && t.parkBrake); s('eb', t && t.motorBrake); s('ret', t && t.retarder > 0);
          s('cc', t && t.cruise); s('diff', t && t.differentialLock); s('lift', t && (t.liftAxleIndicator || t.trailerLiftAxleIndicator)); s('wip', t && t.wipers);
          s('brk', L.brake); s('rev', L.reverse); s('wFuel', Wn.fuel); s('wAir', Wn.airPressure || Wn.airPressureEmergency);
          s('wOil', Wn.oilPressure && t && t.engine); s('wWat', Wn.waterTemperature); s('wBat', Wn.batteryVoltage && t && t.engine);
          s('elec', t && t.electric); s('eng', t && t.engine);
        }
      };
    }
  });

  reg({
    id: 'blinkers', name: 'Clignotants (grands)', cat: 'Conduite', desc: 'Deux grandes flèches qui clignotent, idéal en overlay.',
    create(el) {
      el.innerHTML = `<div class="w-blink"><span data-k="l">${ico('left')}</span><span data-k="r">${ico('right')}</span></div>`;
      const r = refs(el);
      return { update(f) { const L = f && f.truck ? f.truck.lights : {}; cls(r.l, 'on', L.blinkerLeftOn); cls(r.r, 'on', L.blinkerRightOn); cls(el.firstChild, 'hazard', L.hazard); } };
    }
  });

  reg({
    id: 'limit', name: 'Panneau de limitation', cat: 'Conduite', desc: 'Panneau de limitation de vitesse (style européen ou américain).',
    create(el) {
      el.innerHTML = `<div class="w-limit"><div class="sign" data-k="s"><span data-k="v">–</span></div></div>`;
      const r = refs(el);
      return {
        update(f) {
          const lim = f ? U.speed(f.nav.speedLimit) : 0;
          const us = (f && f.sdk.game === 'ats') || U.speedUnit() === 'mph';
          cls(r.s, 'us', us); cls(r.s, 'none', !(lim > 1));
          txt(r.v, lim > 1 ? Math.round(lim / (us && U.speedUnit() !== 'mph' ? 1 : 1)) : '∅');
          const v = f && f.truck ? Math.abs(U.speed(f.truck.speed)) : 0;
          cls(r.s, 'flash', lim > 1 && v > lim + ((Core.settings.alerts.speeding || {}).tolerance || 5));
        }
      };
    }
  });

  reg({
    id: 'cruise', name: 'Régulateur', cat: 'Conduite', desc: 'État et vitesse du régulateur.',
    create(el) {
      el.innerHTML = `<div class="w-cruise">${ico('cruise')}<div><div class="big2" data-k="v">OFF</div><div class="muted small" data-k="d"></div></div></div>`;
      const r = refs(el);
      return {
        update(f) {
          const t = f && f.truck, on = t && t.cruise;
          txt(r.v, on ? `${Math.round(U.speed(t.cruiseSpeed))} ${U.speedUnit()}` : 'OFF'); cls(el.firstChild, 'on', on);
          txt(r.d, on ? `écart ${F.n(U.speed(t.speed - t.cruiseSpeed), 1)}` : 'Régulateur inactif');
        }
      };
    }
  });

  reg({
    id: 'pedals', name: 'Pédales & volant', cat: 'Conduite', desc: 'Accélérateur, frein, embrayage (entrée joueur vs effectif) et direction.',
    create(el) {
      const p = (k, l) => `<div class="pedal"><div class="ptrack"><div class="pfill eff" data-k="${k}E"></div><div class="pfill usr" data-k="${k}U"></div></div><span>${l}</span></div>`;
      el.innerHTML = `<div class="w-pedals"><div class="pedals">${p('c', 'Embr.')}${p('b', 'Frein')}${p('t', 'Accél.')}</div>
        <div class="steer"><div class="strack"><div class="sdot" data-k="s"></div><div class="sdot eff" data-k="se"></div></div><span class="muted small">Direction</span></div></div>`;
      const r = refs(el);
      return {
        update(f) {
          const t = f && f.truck; if (!t) return;
          vbar(r.tU, t.input.throttle); vbar(r.tE, t.effective.throttle); vbar(r.bU, t.input.brake); vbar(r.bE, t.effective.brake);
          vbar(r.cU, t.input.clutch); vbar(r.cE, t.effective.clutch);
          r.s.style.left = (50 - t.input.steer * 50) + '%'; r.se.style.left = (50 - t.effective.steer * 50) + '%';
        }
      };
    }
  });

  reg({
    id: 'damage', name: 'Usure & dégâts', cat: 'Camion', desc: 'Usure moteur, transmission, cabine, châssis, roues, remorque et cargaison.',
    create(el) {
      const rows = [['engine', 'Moteur'], ['transmission', 'Transmission'], ['cabin', 'Cabine'], ['chassis', 'Châssis'], ['wheels', 'Roues'], ['trailer', 'Remorque'], ['cargo', 'Cargaison']];
      el.innerHTML = `<div class="w-bars">${rows.map(([k, l]) => `<div class="brow"><span>${l}</span><div class="meter sm"><div class="fill" data-k="${k}"></div></div><b data-k="${k}V">–</b></div>`).join('')}</div>`;
      const r = refs(el);
      return {
        update(f) {
          const t = f && f.truck; if (!t) return;
          const tr = f.trailers.find(x => x.attached) || f.trailers[0];
          const vals = { ...t.wear, trailer: tr ? Math.max(tr.wear.chassis, tr.wear.wheels, tr.wear.body) : null, cargo: f.job.onJob ? f.job.cargoDamage : null };
          for (const k in vals) {
            const v = vals[k];
            if (!r[k]) continue;
            bar(r[k], v || 0); r[k].style.background = lvlColor(v || 0);
            txt(r[k + 'V'], v == null ? '–' : F.pct(v, 1));
          }
        }
      };
    }
  });

  reg({
    id: 'job', name: 'Mission', cat: 'Livraison', desc: 'Cargaison, masse, trajet, revenu, délai restant, distance prévue, marché.',
    create(el) {
      el.innerHTML = `<div class="w-job"><div class="job-none muted" data-k="none">Pas de mission en cours</div>
        <div data-k="body"><div class="job-cargo"><b data-k="cargo"></b><span class="muted" data-k="mass"></span><span class="tag" data-k="spec">Spéciale</span></div>
        <div class="route"><div><small class="muted">Départ</small><div data-k="src"></div></div><div class="arrow">→</div><div><small class="muted">Arrivée</small><div data-k="dst"></div></div></div>
        <div class="kv3"><div><b data-k="inc"></b><span>Revenu</span></div><div><b data-k="left"></b><span>Délai restant</span></div><div><b data-k="km"></b><span>Distance prévue</span></div></div>
        <div class="muted small" data-k="meta"></div></div></div>`;
      const r = refs(el);
      const MK = { cargo_market: 'Marché du fret', freight_market: 'Marché du fret', quick_job: 'Mission rapide', external_contracts: 'Contrats externes', external_market: 'Contrat externe', online_contracts: 'World of Trucks' };
      return {
        update(f) {
          const j = f && f.job; const on = j && j.onJob && j.cargo;
          cls(r.none, 'hidden', on); cls(r.body, 'hidden', !on);
          if (!on) return;
          txt(r.cargo, j.cargo); txt(r.mass, `${F.n(U.mass(j.cargoMass), 1)} ${U.massUnit()}${j.unitCount > 1 ? ` · ${j.unitCount} unités` : ''}`);
          cls(r.spec, 'hidden', !j.special);
          html(r.src, F.city(j.citySrc, j.companySrc)); html(r.dst, F.city(j.cityDst, j.companyDst));
          txt(r.inc, F.money(j.income));
          const left = j.deliveryTime ? j.deliveryTime - f.game.timeAbs : null;
          txt(r.left, left == null || j.deliveryTime > 4e9 ? '∞' : F.duration(left)); cls(r.left, 'bad', left != null && left < 0);
          txt(r.km, `${F.n(U.distKm(j.plannedDistanceKm))} ${U.distUnit()}`);
          txt(r.meta, `${MK[j.market] || j.market || ''}${j.deliveryTime ? ` · livraison avant ${F.gameDayShort(j.deliveryTime)} ${F.gameClock(j.deliveryTime)}` : ''} · dégâts ${F.pct(j.cargoDamage, 1)}`);
        }
      };
    }
  });

  reg({
    id: 'nav', name: 'Navigation', cat: 'Livraison', desc: 'Distance restante, temps réel restant, heure d\'arrivée réelle et dans le jeu, limitation.',
    create(el) {
      el.innerHTML = `<div class="w-nav"><div class="nav-dist"><b data-k="d">–</b><span data-k="du"></span></div>
        <div class="kv2"><div><span>Temps restant (réel)</span><b data-k="rt">–</b></div><div><span>Arrivée (heure réelle)</span><b data-k="reta">–</b></div>
        <div><span>Temps restant (jeu)</span><b data-k="t">–</b></div><div><span>Arrivée (jeu)</span><b data-k="eta">–</b></div>
        <div><span>Limitation</span><b data-k="lim">–</b></div><div><span>Progression</span><b data-k="prog">–</b></div></div>
        <div class="meter sm"><div class="fill" data-k="bar"></div></div></div>`;
      const r = refs(el);
      // Le temps du jeu défile plus vite que le temps réel (échelle ≈ 19 sur route en ETS2, 20 en ATS, 3 en ville).
      // L'estimation du GPS (en temps de jeu) est divisée par l'échelle des routes (la plus grande observée).
      let maxScale = 0, game = null;
      return {
        update(f) {
          if (!f) return;
          const n = f.nav, has = n.distance > 1;
          if (f.sdk.game !== game) { game = f.sdk.game; maxScale = 0; }
          const sc = Number(f.game.scale) || 0;
          if (sc > maxScale && sc < 100) maxScale = sc;
          const realMin = has ? n.time / Math.max(maxScale, game === 'ats' ? 20 : 19) / 60 : null;
          txt(r.d, has ? F.n(U.dist(n.distance), n.distance < 10000 ? 1 : 0) : '–'); txt(r.du, has ? U.distUnit() : 'Aucun itinéraire');
          txt(r.rt, has ? (realMin < 1 ? '< 1 min' : realMin < 60 ? `${Math.round(realMin)} min` : F.duration(realMin)) : '–');
          if (has) { const at = new Date(Date.now() + realMin * 60000); txt(r.reta, `${F.pad(at.getHours())}:${F.pad(at.getMinutes())}`); } else txt(r.reta, '–');
          txt(r.t, has ? F.duration(n.time / 60) : '–');
          txt(r.eta, has ? `${F.gameDayShort(f.game.timeAbs + n.time / 60)} ${F.gameClock(Math.round(f.game.timeAbs + n.time / 60))}` : '–');
          const lim = U.speed(n.speedLimit); txt(r.lim, lim > 1 ? `${Math.round(lim)} ${U.speedUnit()}` : '–');
          const planned = f.job.onJob ? f.job.plannedDistanceKm * 1000 : 0;
          const prog = planned > 0 && has ? 1 - Math.min(1, n.distance / planned) : 0;
          txt(r.prog, planned > 0 && has ? F.pct(prog) : '–'); bar(r.bar, prog);
        }
      };
    }
  });

  reg({
    id: 'clock', name: 'Horloge', cat: 'Jeu', desc: 'Heure et jour dans le jeu, heure réelle.',
    create(el) {
      el.innerHTML = `<div class="w-clock"><div class="clk" data-k="g">--:--</div><div class="muted" data-k="d"></div><div class="small muted" data-k="r"></div></div>`;
      const r = refs(el);
      return {
        update(f) {
          const now = new Date();
          txt(r.r, `Réel ${F.pad(now.getHours())}:${F.pad(now.getMinutes())}`);
          if (noData(f)) { txt(r.g, '--:--'); txt(r.d, 'Jeu non connecté'); return; }
          txt(r.g, F.gameClock(f.game.timeAbs)); txt(r.d, F.gameDay(f.game.timeAbs) + (f.sdk.paused ? ' · pause' : ''));
        }
      };
    }
  });

  reg({
    id: 'rest', name: 'Repos', cat: 'Livraison', desc: 'Temps avant le prochain repos obligatoire.',
    create(el) {
      el.innerHTML = `<div class="w-rest"><div class="muted small">Prochain repos dans</div><div class="big2" data-k="v">–</div><div class="meter sm"><div class="fill" data-k="bar"></div></div><div class="muted small" data-k="at"></div></div>`;
      const r = refs(el);
      return {
        update(f) {
          if (noData(f)) return;
          const rs = f.game.restStop;
          txt(r.v, rs <= 0 ? 'Maintenant !' : F.duration(rs)); cls(r.v, 'bad', rs < 60);
          bar(r.bar, Math.max(0, Math.min(1, rs / 660))); r.bar.style.background = lvlColor(1 - rs / 660);
          txt(r.at, rs > 0 ? `vers ${F.gameDayShort(f.game.timeAbs + rs)} ${F.gameClock(f.game.timeAbs + rs)}` : 'Trouvez un parking pour dormir');
        }
      };
    }
  });

  reg({
    id: 'trailer', name: 'Remorques', cat: 'Livraison', desc: 'Remorques attelées : modèle, immatriculation, usure, dégâts cargaison.',
    create(el) {
      el.innerHTML = `<div class="w-trailers" data-k="list"></div>`;
      const r = refs(el);
      return {
        update(f) {
          if (!f) return;
          if (!f.trailers.length) { html(r.list, '<div class="muted">Aucune remorque</div>'); return; }
          html(r.list, f.trailers.map(t => `<div class="trl ${t.attached ? '' : 'detached'}">
            <div class="trl-head">${ico('trailer')}<b>${F.esc(t.brand)} ${F.esc(t.name)}</b><span class="tag ${t.attached ? 'ok' : ''}">${t.attached ? 'Attelée' : 'Dételée'}</span></div>
            <div class="small muted">${F.esc(t.plate)} ${t.plateCountry ? '· ' + F.esc(t.plateCountry) : ''} · ${F.esc(t.bodyType || '')} · ${t.wheelCount} roues</div>
            <div class="kv3 sm"><div><b>${F.pct(t.wear.chassis, 1)}</b><span>Châssis</span></div><div><b>${F.pct(t.wear.wheels, 1)}</b><span>Roues</span></div><div><b>${F.pct(t.wear.body, 1)}</b><span>Carrosserie</span></div><div><b>${F.pct(t.cargoDamage, 1)}</b><span>Cargaison</span></div></div></div>`).join(''));
        }
      };
    }
  });

  reg({
    id: 'truckinfo', name: 'Camion', cat: 'Camion', desc: 'Marque, modèle, immatriculation, compteur kilométrique, caractéristiques.',
    create(el) {
      el.innerHTML = `<div class="w-kv" data-k="kv"></div>`;
      const r = refs(el);
      return {
        update(f) {
          if (noData(f)) return;
          const t = f.truck;
          html(r.kv, [
            ['Camion', `${F.esc(t.brand)} ${F.esc(t.name)}`], ['Immatriculation', `${F.esc(t.plate)} <span class="muted">${F.esc(t.plateCountry)}</span>`],
            ['Compteur', `${F.n(U.distKm(t.odometer))} ${U.distUnit()}`], ['Boîte', `${F.shifter(t.shifterType)} · ${t.gears}+${t.gearsReverse}`],
            ['Régime max', `${F.n(t.rpmMax)} tr/min`], ['Pont', F.n(t.gearDifferential, 2)], ['Réservoir', `${F.n(U.vol(t.fuelCapacity))} ${U.volUnit()}`],
            ['Roues', `${t.wheelCount} (${t.wheels.filter(w => w.powered).length} motrices)`], ['Ralentisseur', t.retarderSteps ? `${t.retarderSteps} crans` : 'non']
          ].map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join(''));
        }
      };
    }
  });

  reg({
    id: 'gforce', name: 'Forces G', cat: 'Conduite', desc: 'Accélérations latérale et longitudinale avec pics.',
    create(el) {
      el.innerHTML = `<div class="w-gf"><canvas data-k="c"></canvas><div class="gf-vals small"><span data-k="lat"></span><span data-k="lon"></span></div></div>`;
      const r = refs(el); const trail = []; let peak = 0, last = 0;
      return {
        update(f) {
          if (noData(f) || Date.now() - last < 66) return;
          last = Date.now();
          const a = f.truck.acceleration.linear; const lat = a[0] / 9.81, lon = -a[2] / 9.81;
          trail.push([lat, lon]); if (trail.length > 40) trail.shift();
          peak = Math.max(peak * 0.999, Math.hypot(lat, lon));
          const { g, w, h } = setupCanvas(r.c); const cx = w / 2, cy = h / 2, R = Math.min(w, h) / 2 - 6, sc = R / 0.6;
          g.clearRect(0, 0, w, h);
          g.strokeStyle = cssVar('--line'); g.lineWidth = 1;
          for (const k of [0.2, 0.4, 0.6]) { g.beginPath(); g.arc(cx, cy, k * sc, 0, Math.PI * 2); g.stroke(); }
          g.beginPath(); g.moveTo(cx - R, cy); g.lineTo(cx + R, cy); g.moveTo(cx, cy - R); g.lineTo(cx, cy + R); g.stroke();
          g.fillStyle = cssVar('--accent');
          trail.forEach(([x, y], i) => { g.globalAlpha = (i + 1) / trail.length * 0.5; g.beginPath(); g.arc(cx + x * sc, cy - y * sc, 2, 0, 7); g.fill(); });
          g.globalAlpha = 1; g.beginPath(); g.arc(cx + Math.max(-0.6, Math.min(0.6, lat)) * sc, cy - Math.max(-0.6, Math.min(0.6, lon)) * sc, 6, 0, 7); g.fill();
          txt(r.lat, `Lat. ${F.n(lat, 2)} g`); txt(r.lon, `Long. ${F.n(lon, 2)} g · pic ${F.n(peak, 2)}`);
        }
      };
    }
  });

  function chartWidget(id, name, desc, series) {
    reg({
      id, name, cat: 'Graphiques', desc,
      create(el) {
        el.innerHTML = `<div class="w-chart"><div class="legend">${series.map(s => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join('')}<span class="muted small" data-k="win"></span></div><canvas data-k="c"></canvas></div>`;
        const r = refs(el); const buf = []; let last = 0; const SPAN = 180000;
        return {
          update(f) {
            const now = Date.now();
            if (now - last < 200) return;
            last = now;
            if (!noData(f) && !f.sdk.paused) buf.push([now, ...series.map(s => s.get(f))]);
            while (buf.length && buf[0][0] < now - SPAN) buf.shift();
            const { g, w, h } = setupCanvas(r.c);
            g.clearRect(0, 0, w, h);
            g.strokeStyle = cssVar('--line'); g.lineWidth = 1; g.fillStyle = cssVar('--muted'); g.font = '10px system-ui';
            for (let i = 0; i <= 4; i++) { const y = 4 + (h - 8) * i / 4; g.beginPath(); g.moveTo(0, y); g.lineTo(w, y); g.stroke(); }
            series.forEach((s, si) => {
              const max = typeof s.max === 'function' ? s.max(f) : s.max;
              g.strokeStyle = s.color.startsWith('var(') ? cssVar(s.color.slice(4, -1)) : s.color; g.lineWidth = s.width || 2; g.setLineDash(s.dash || []);
              g.beginPath(); let started = false;
              for (const p of buf) {
                const x = w - (now - p[0]) / SPAN * w, y = h - 4 - Math.max(0, Math.min(1, p[si + 1] / max)) * (h - 8);
                if (!started) { g.moveTo(x, y); started = true; } else g.lineTo(x, y);
              }
              g.stroke(); g.setLineDash([]);
              if (si === 0) g.fillText(`${Math.round(max)}${s.unit ? ' ' + s.unit() : ''}`, 4, 14);
            });
            txt(r.win, '3 dernières minutes');
          }
        };
      }
    });
  }
  chartWidget('chartSpeed', 'Graphique vitesse', 'Vitesse, limitation et régulateur sur 3 minutes.', [
    { label: 'Vitesse', color: 'var(--accent)', get: f => Math.abs(U.speed(f.truck.speed)), max: () => U.speedUnit() === 'mph' ? 90 : 140, unit: () => U.speedUnit() },
    { label: 'Limite', color: '#e5484d', get: f => U.speed(f.nav.speedLimit), max: () => U.speedUnit() === 'mph' ? 90 : 140, dash: [4, 4], width: 1.5 },
    { label: 'Régulateur', color: '#3dd68c', get: f => f.truck.cruise ? U.speed(f.truck.cruiseSpeed) : 0, max: () => U.speedUnit() === 'mph' ? 90 : 140, width: 1 }
  ]);
  chartWidget('chartRpm', 'Graphique régime & pédales', 'Régime moteur, accélérateur et frein sur 3 minutes.', [
    { label: 'Régime', color: 'var(--accent)', get: f => f.truck.rpm, max: f => (f && f.truck.rpmMax) || 2500, unit: () => 'tr/min' },
    { label: 'Accélérateur', color: '#3dd68c', get: f => f.truck.effective.throttle, max: 1, width: 1.2 },
    { label: 'Frein', color: '#e5484d', get: f => f.truck.effective.brake, max: 1, width: 1.2 }
  ]);

  reg({
    id: 'consumption', name: 'Consommation', cat: 'Camion', desc: 'Consommation instantanée, moyenne jeu, moyenne session, coût au km.',
    create(el) {
      el.innerHTML = `<div class="w-cons"><div class="big2"><span data-k="inst">–</span> <small data-k="u"></small></div><div class="muted small">instantanée (30 s glissantes)</div>
        <div class="kv2"><div><span>Moyenne jeu</span><b data-k="avg"></b></div><div><span>Session</span><b data-k="ses"></b></div>
        <div><span>Coût / 100 km</span><b data-k="cost"></b></div><div><span>Carburant utilisé</span><b data-k="used"></b></div></div></div>`;
      const r = refs(el); const win = [];
      return {
        update(f) {
          if (noData(f)) return;
          const t = f.truck, now = Date.now();
          if (!f.sdk.paused) { win.push([now, t.odometer, t.fuel]); while (win.length && win[0][0] < now - 30000) win.shift(); }
          let inst = null;
          if (win.length > 2) { const a = win[0], b = win[win.length - 1]; const dk = b[1] - a[1], df = a[2] - b[2]; if (dk > 0.05 && df >= 0) inst = df / dk * 100; }
          txt(r.inst, inst == null ? '–' : F.n(U.cons(inst), 1)); txt(r.u, U.consUnit());
          const avg = t.fuelAvgConsumption * 100;
          txt(r.avg, `${F.n(U.cons(avg), 1)} ${U.consUnit()}`);
          txt(r.ses, f.session && f.session.fuelPer100 ? `${F.n(U.cons(f.session.fuelPer100), 1)} ${U.consUnit()}` : '–');
          txt(r.cost, F.money(avg * ((Core.settings.economy || {}).fuelPrice || 0)));
          txt(r.used, f.session ? `${F.n(U.vol(f.session.fuelUsed), 1)} ${U.volUnit()}` : '–');
        }
      };
    }
  });

  reg({
    id: 'session', name: 'Session', cat: 'Statistiques', desc: 'Distance, temps de conduite, vitesses moyenne/max, livraisons depuis le lancement.',
    create(el) {
      el.innerHTML = `<div class="w-kv" data-k="kv"></div><button class="btn-mini" data-k="reset">Réinitialiser</button>`;
      const r = refs(el);
      r.reset.onclick = () => Core.action('resetSession');
      return {
        update(f) {
          const s = f && f.session; if (!s) return;
          html(r.kv, [
            ['Distance', `${F.n(U.distKm(s.distanceKm), 1)} ${U.distUnit()}`], ['Temps de conduite', F.secs(s.drivingTimeS)],
            ['Vitesse moyenne', `${F.n(U.speed(s.avgSpeed))} ${U.speedUnit()}`], ['Vitesse max', `${F.n(U.speed(s.maxSpeed))} ${U.speedUnit()}`],
            ['Livraisons', s.deliveries], ['Gains / dépenses', `<span class="good">+${F.money(s.income)}</span> / <span class="bad">-${F.money(s.expenses)}</span>`]
          ].map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join(''));
        }
      };
    }
  });

  reg({
    id: 'earnings', name: 'Finances', cat: 'Statistiques', desc: 'Revenus et dépenses du jour et des 7 derniers jours (historique).',
    create(el) {
      el.innerHTML = `<div class="w-kv" data-k="kv"><div class="muted">Chargement…</div></div>`;
      const r = refs(el); let events = [];
      const load = () => fetch('/api/history').then(x => x.json()).then(h => { events = h.events || []; render(); }).catch(() => {});
      const sum = (since) => {
        let inc = 0, exp = 0, n = 0;
        for (const e of events) if (e.ts >= since && !e.demo === !(Core.status.mode === 'demo')) { if (e.amount > 0) { inc += e.amount; } else exp -= e.amount || 0; if (e.kind === 'delivered') n++; }
        return { inc, exp, n };
      };
      const render = () => {
        const d0 = new Date(); d0.setHours(0, 0, 0, 0);
        const today = sum(d0.getTime()), week = sum(Date.now() - 7 * 864e5);
        html(r.kv, [
          ['Aujourd\'hui', `<span class="good">+${F.money(today.inc)}</span> <span class="bad">-${F.money(today.exp)}</span>`],
          ['Net du jour', F.money(today.inc - today.exp)], ['Livraisons du jour', today.n],
          ['7 jours', `<span class="good">+${F.money(week.inc)}</span> <span class="bad">-${F.money(week.exp)}</span>`], ['Livraisons 7 j', week.n]
        ].map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join(''));
      };
      load();
      const off1 = Core.on('event', e => { events.push(e); render(); });
      const off2 = Core.on('historyChanged', load);
      return { update() {}, destroy() { off1(); off2(); } };
    }
  });

  reg({
    id: 'compass', name: 'Boussole & altitude', cat: 'Navigation', desc: 'Cap, altitude, pente de la route, roulis.',
    create(el) {
      el.innerHTML = `<div class="w-compass"><div class="strip"><div class="strip-in" data-k="s"></div><div class="caret"></div></div>
        <div class="kv3"><div><b data-k="h"></b><span>Cap</span></div><div><b data-k="alt"></b><span>Altitude</span></div><div><b data-k="sl"></b><span>Pente</span></div></div></div>`;
      const r = refs(el);
      let marks = '';
      for (let d = -360; d <= 720; d += 15) {
        const dd = (d + 360) % 360; const lbl = dd % 45 === 0 ? F.compass(dd) : '';
        marks += `<i style="left:${(d + 360) * 2}px" class="${lbl ? 'maj' : ''}">${lbl}</i>`;
      }
      r.s.innerHTML = marks;
      return {
        update(f) {
          if (noData(f)) return;
          const p = f.truck.pos, deg = F.heading(p.heading);
          r.s.style.transform = `translateX(${-(deg + 360) * 2}px)`;
          txt(r.h, `${Math.round(deg)}° ${F.compass(deg)}`); txt(r.alt, `${F.n(p.y)} m`);
          const slope = Math.tan(p.pitch * 2 * Math.PI) * 100; txt(r.sl, `${F.n(slope, 1)} %`);
        }
      };
    }
  });

  reg({
    id: 'map', name: 'Tracé GPS', cat: 'Navigation', desc: 'Trajet parcouru depuis le lancement, position et cap du camion (zoom molette).',
    create(el) {
      el.innerHTML = `<div class="w-map"><canvas data-k="c"></canvas><div class="map-tools"><button data-k="zin">+</button><button data-k="zout">−</button><button data-k="fit" title="Tout afficher">⤢</button><button data-k="clr" title="Effacer">🗑</button></div><div class="map-info small muted" data-k="info"></div></div>`;
      const r = refs(el); let zoom = 0.25, follow = true;
      r.zin.onclick = () => { zoom *= 1.5; follow = true; }; r.zout.onclick = () => { zoom /= 1.5; };
      r.fit.onclick = () => { follow = false; }; r.clr.onclick = () => Core.action('clearTrace');
      r.c.addEventListener('wheel', e => { e.preventDefault(); zoom *= e.deltaY < 0 ? 1.2 : 1 / 1.2; follow = true; }, { passive: false });
      let lastDraw = 0;
      return {
        update(f) {
          const now = Date.now(); if (now - lastDraw < 100) return; lastDraw = now;
          const { g, w, h } = setupCanvas(r.c);
          g.clearRect(0, 0, w, h);
          const pts = Core.trace; const p = f && f.truck ? f.truck.pos : null;
          let cx, cz, sc;
          if (follow && p) { cx = p.x; cz = p.z; sc = zoom; }
          else {
            let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
            for (const q of pts) if (q) { x0 = Math.min(x0, q[0]); x1 = Math.max(x1, q[0]); z0 = Math.min(z0, q[1]); z1 = Math.max(z1, q[1]); }
            if (p) { x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); z0 = Math.min(z0, p.z); z1 = Math.max(z1, p.z); }
            if (!isFinite(x0)) { x0 = -1000; x1 = 1000; z0 = -1000; z1 = 1000; }
            cx = (x0 + x1) / 2; cz = (z0 + z1) / 2; sc = Math.min(w / Math.max(200, x1 - x0), h / Math.max(200, z1 - z0)) * 0.85;
          }
          const X = x => w / 2 + (x - cx) * sc, Y = z => h / 2 + (z - cz) * sc;
          // grille 1 km (échelle 1:19 dans ETS2 -> unités de jeu)
          g.strokeStyle = cssVar('--line'); g.lineWidth = 1;
          const step = Math.pow(10, Math.ceil(Math.log10(60 / sc)));
          for (let x = Math.floor((cx - w / 2 / sc) / step) * step; x < cx + w / 2 / sc; x += step) { g.beginPath(); g.moveTo(X(x), 0); g.lineTo(X(x), h); g.stroke(); }
          for (let z = Math.floor((cz - h / 2 / sc) / step) * step; z < cz + h / 2 / sc; z += step) { g.beginPath(); g.moveTo(0, Y(z)); g.lineTo(w, Y(z)); g.stroke(); }
          g.strokeStyle = cssVar('--accent'); g.lineWidth = 3; g.lineJoin = 'round'; g.lineCap = 'round';
          g.beginPath(); let pen = false;
          for (const q of pts) { if (!q) { pen = false; continue; } if (!pen) { g.moveTo(X(q[0]), Y(q[1])); pen = true; } else g.lineTo(X(q[0]), Y(q[1])); }
          if (p && pen) g.lineTo(X(p.x), Y(p.z));
          g.stroke();
          if (p) {
            const a = -p.heading * Math.PI * 2; // 0 = nord (-z)
            g.save(); g.translate(X(p.x), Y(p.z)); g.rotate(a);
            g.fillStyle = '#fff'; g.strokeStyle = '#000'; g.lineWidth = 1.5;
            g.beginPath(); g.moveTo(0, -11); g.lineTo(7, 8); g.lineTo(0, 4); g.lineTo(-7, 8); g.closePath(); g.fill(); g.stroke(); g.restore();
          }
          txt(r.info, `${pts.filter(Boolean).length} points · grille ${F.n(step)} m (unités jeu)`);
        }
      };
    }
  });

  reg({
    id: 'wheels', name: 'Roues & suspensions', cat: 'Camion', desc: 'Vue de dessus des roues du camion et de la remorque : suspension, contact au sol, surface, essieux relevés.',
    create(el) {
      el.innerHTML = `<div class="w-wheels"><canvas data-k="c"></canvas><div class="small muted" data-k="info"></div></div>`;
      const r = refs(el); let last = 0;
      return {
        update(f) {
          const now = Date.now(); if (now - last < 120 || noData(f)) return; last = now;
          const { g, w, h } = setupCanvas(r.c); g.clearRect(0, 0, w, h);
          const groups = [{ wheels: f.truck.wheels, off: 0 }];
          const tr = f.trailers.find(t => t.attached);
          if (tr) groups.push({ wheels: tr.wheels, off: 1 });
          const all = [];
          groups.forEach((gr, gi) => gr.wheels.forEach(wh => all.push({ ...wh, gi })));
          if (!all.length) return;
          // positions : z = longitudinal, x = latéral ; on place les groupes côte à côte horizontalement
          const segW = w / groups.length;
          groups.forEach((gr, gi) => {
            const ws = gr.wheels; if (!ws.length) return;
            const zs = ws.map(q => q.pos[2]), xs = ws.map(q => q.pos[0]);
            const z0 = Math.min(...zs), z1 = Math.max(...zs), x0 = Math.min(...xs), x1 = Math.max(...xs);
            const sc = Math.min((segW - 40) / Math.max(1, z1 - z0 + 1.5), (h - 30) / Math.max(1, x1 - x0 + 1.5));
            const ox = gi * segW + segW / 2, oy = h / 2;
            g.fillStyle = cssVar('--panel2'); g.strokeStyle = cssVar('--line');
            g.fillRect(ox - (z1 - z0) / 2 * sc - 10, oy - (x1 - x0) / 2 * sc + 4, (z1 - z0) * sc + 20, (x1 - x0) * sc - 8);
            g.fillStyle = cssVar('--muted'); g.font = '10px system-ui'; g.fillText(gi ? 'Remorque' : 'Camion', gi * segW + 6, 12);
            ws.forEach(q => {
              const x = ox + (q.pos[2] - (z0 + z1) / 2) * sc, y = oy + (q.pos[0] - (x0 + x1) / 2) * sc;
              const lifted = q.lift > 0.5 || !q.onGround;
              const susp = Math.min(1, Math.abs(q.susp) * 8);
              g.fillStyle = lifted ? cssVar('--muted') : q.powered ? cssVar('--accent') : '#7a8494';
              g.globalAlpha = lifted ? 0.35 : 1;
              g.fillRect(x - 9, y - 5, 18, 10);
              g.globalAlpha = 1;
              g.fillStyle = `rgba(229,72,77,${susp})`; g.fillRect(x - 9, y - 5, 18, 10);
            });
          });
          const subs = f.game.substances || [];
          const s0 = f.truck.wheels[0] ? subs[f.truck.wheels[0].substance] : '';
          txt(r.info, `Surface : ${s0 || '–'} · orange = motrice · rouge = débattement · gris = relevée/en l'air`);
        }
      };
    }
  });

  reg({
    id: 'events', name: 'Journal d\'événements', cat: 'Statistiques', desc: 'Dernières livraisons, amendes, péages, ferries, trains, pleins.',
    create(el) {
      el.innerHTML = `<div class="w-events" data-k="list"></div>`;
      const r = refs(el);
      const render = () => html(r.list, window.EventFmt.list(Core.recentEvents.slice(-12).reverse()) || '<div class="muted">Aucun événement pour l\'instant</div>');
      render();
      const off = Core.on('event', render);
      return { update() {}, destroy: off };
    }
  });

  reg({
    id: 'alerts', name: 'Alertes', cat: 'Conduite', desc: 'Alertes actives (vitesse, carburant, repos, voyants…) et notifications.',
    create(el, ctx) {
      el.innerHTML = `<div class="w-alerts"><div data-k="list"></div><div data-k="toasts" class="toasts"></div></div>`;
      const r = refs(el); const toasts = [];
      const off = Core.on('notify', m => {
        const n = m.notify; if (n.id && /^(speeding|fuel|adblue|rest|deadline|warnings|lights|parkbrake)$/.test(n.id)) return; // déjà dans la liste active
        toasts.push({ ...n, until: Date.now() + 7000 });
      });
      return {
        update(f) {
          const now = Date.now();
          while (toasts.length && toasts[0].until < now) toasts.shift();
          const act = (f && f.alerts) || [];
          html(r.list, act.map(a => `<div class="alert ${a.level}"><b>${F.esc(a.title)}</b><span>${F.esc(a.text)}</span></div>`).join('') ||
            (ctx.overlay ? '' : '<div class="muted">Aucune alerte active</div>'));
          html(r.toasts, toasts.slice(-3).map(a => `<div class="alert toast ${a.level}"><b>${F.esc(a.title)}</b><span>${F.esc(a.text || '')}</span></div>`).join(''));
        },
        destroy: off
      };
    }
  });

  reg({
    id: 'position', name: 'Coordonnées', cat: 'Navigation', desc: 'Position monde, cap, tangage, roulis, vitesses angulaires.',
    create(el) {
      el.innerHTML = `<div class="w-kv" data-k="kv"></div>`;
      const r = refs(el);
      return {
        update(f) {
          if (noData(f)) return;
          const p = f.truck.pos;
          html(r.kv, [['X', F.n(p.x, 1)], ['Y (alt.)', F.n(p.y, 1)], ['Z', F.n(p.z, 1)], ['Cap', `${F.n(F.heading(p.heading), 1)}°`],
            ['Tangage', `${F.n(p.pitch * 360, 2)}°`], ['Roulis', `${F.n(p.roll * 360, 2)}°`]].map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join(''));
        }
      };
    }
  });

  reg({
    id: 'game', name: 'Jeu & plugin', cat: 'Jeu', desc: 'Jeu détecté, versions, état du plugin, échelle de temps, pause.',
    create(el) {
      el.innerHTML = `<div class="w-kv" data-k="kv"></div>`;
      const r = refs(el);
      return {
        update(f) {
          const st = Core.status;
          html(r.kv, [
            ['Source', st.mode === 'demo' ? 'Démo' : st.connected ? 'Plugin connecté' : 'En attente'],
            ['Jeu', f ? (f.sdk.game === 'ats' ? 'American Truck Simulator' : f.sdk.game === 'ets2' ? 'Euro Truck Simulator 2' : '–') : '–'],
            ['Version', f ? f.sdk.gameVersion : '–'], ['Télémétrie SDK', f ? f.sdk.telemetryVersion : '–'], ['Plugin rév.', f ? f.sdk.pluginRevision : '–'],
            ['État', f ? (f.sdk.active ? (f.sdk.paused ? 'Pause' : 'En jeu') : 'Inactif') : '–'], ['Échelle de temps', f ? `×${F.n(f.game.scale, 0)}` : '–'],
            ['Multijoueur', f && f.sdk.multiplayerTimeOffset ? 'Oui (TruckersMP/Convoi)' : 'Non']
          ].map(([k, v]) => `<div><span>${k}</span><b>${v}</b></div>`).join(''));
        }
      };
    }
  });

  // ------------------------------------------------------------------ formatage des événements (partagé)
  const EV = {
    delivered: ['Livraison', 'good'], cancelled: ['Annulation', 'bad'], fine: ['Amende', 'bad'], toll: ['Péage', 'bad'], ferry: ['Ferry', 'bad'],
    train: ['Train', 'bad'], refuel: ['Plein', 'bad'], jobStarted: ['Nouvelle mission', 'info']
  };
  window.EventFmt = {
    label: k => (EV[k] || [k])[0],
    detail(e) {
      switch (e.kind) {
        case 'delivered': return `${F.esc(e.cargo || '')} · ${F.esc(e.citySrc || '?')} → ${F.esc(e.cityDst || '?')} · ${F.n(U.distKm(e.distanceKm || 0))} ${U.distUnit()} · ${F.pct(e.cargoDamage || 0, 1)} dégâts · ${e.xp || 0} XP`;
        case 'cancelled': return `${F.esc(e.cargo || '')} · ${F.esc(e.citySrc || '')} → ${F.esc(e.cityDst || '')}`;
        case 'fine': return F.esc(e.label || e.offence);
        case 'ferry': case 'train': return `${F.esc(e.source)} → ${F.esc(e.target)}`;
        case 'refuel': return `${F.n(U.vol(e.liters), 0)} ${U.volUnit()}`;
        case 'jobStarted': return `${F.esc(e.cargo)} · ${F.esc(e.citySrc)} → ${F.esc(e.cityDst)} · ${F.money(e.income, e.game)}`;
      }
      return '';
    },
    list(evs) {
      return evs.map(e => `<div class="ev"><span class="ev-k ${(EV[e.kind] || [])[1] || ''}">${EV[e.kind] ? EV[e.kind][0] : e.kind}</span>
        <span class="ev-d">${this.detail(e)}</span><span class="ev-a ${e.amount > 0 ? 'good' : e.amount < 0 ? 'bad' : ''}">${e.amount ? (e.amount > 0 ? '+' : '') + F.money(e.amount, e.game) : ''}</span>
        <span class="ev-t muted">${new Date(e.ts).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</span></div>`).join('');
    }
  };

  window.Widgets = { all: W, list, ico, refs, txt, html, cls, bar, setupCanvas, cssVar };
})();
