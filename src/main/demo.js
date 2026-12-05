'use strict';
// Générateur de télémétrie simulée (même format que telemetry-bridge.exe) pour tester sans le jeu.

const CITIES = [
  ['paris', 'Paris', 'stokes', 'Stokes'], ['lyon', 'Lyon', 'tradeaux', 'Tradeaux'], ['berlin', 'Berlin', 'lkwlog', 'LKW Log'],
  ['milano', 'Milano', 'itcc', 'ITCC'], ['bruxelles', 'Bruxelles', 'posped', 'Posped'], ['frankfurt', 'Frankfurt am Main', 'fcp', 'FCP'],
  ['marseille', 'Marseille', 'eurogoodies', 'EuroGoodies'], ['amsterdam', 'Amsterdam', 'nbfc', 'NBFC']
];
const CARGOS = [['frozen_veg', 'Légumes surgelés', 18200], ['tyres', 'Pneus', 9800], ['machinery', 'Machines agricoles', 23500], ['chemicals', 'Produits chimiques', 16400]];

function wheel(i, n, powered) {
  const axle = Math.floor(i / 2);
  return {
    radius: 0.52, steerable: axle === 0, simulated: true, powered: powered && axle > 0, liftable: false, onGround: true,
    substance: 1, susp: 0, velocity: 0, steering: 0, rotation: 0, lift: 0, liftOffset: 0,
    pos: [i % 2 ? 1.0 : -1.0, 0.5, axle === 0 ? -1.5 : 2.2 + (axle - 1) * 1.35]
  };
}

class DemoSource {
  constructor(onFrame) {
    this.onFrame = onFrame;
    this.t0 = Date.now();
    this.s = {
      speed: 0, target: 22, limit: 22.22, x: -16228, y: 48, z: 7455, heading: 0.25, headingRate: 0, odometer: 152340.2,
      fuel: 820, adblue: 70, timeAbs: 3 * 1440 + 8 * 60 + 12, gameSecAcc: 0, gear: 0, rpm: 650, wear: 0.031, cargoDamage: 0,
      routeDist: 412000, jobIdx: 0, blinker: 0, blinkUntil: 0, segUntil: 0, flags: {}, gameplay: {}, restStop: 540,
      throttle: 0, brake: 0, steer: 0, lastAccel: 0, phase: 0
    };
    this.flags = { onJob: true, jobFinished: false, jobCancelled: false, jobDelivered: false, fined: false, tollgate: false, ferry: false, train: false, refuel: false, refuelPayed: false };
    this.gameplay = {
      delivered: { revenue: 0, earnedXp: 0, cargoDamage: 0, distanceKm: 0, deliveryTime: 0, autoparkUsed: false, autoloadUsed: false },
      cancelled: { penalty: 0 }, fine: { offence: '', amount: 0 }, tollgate: { amount: 0 },
      ferry: { source: '', target: '', sourceId: '', targetId: '', amount: 0 },
      train: { source: '', target: '', sourceId: '', targetId: '', amount: 0 }, refuelAmount: 0
    };
    this.newJob();
    this.nextEventAt = Date.now() + 25000;
    this.timer = null;
  }

  newJob() {
    const s = this.s;
    const a = CITIES[s.jobIdx % CITIES.length], b = CITIES[(s.jobIdx + 3) % CITIES.length], c = CARGOS[s.jobIdx % CARGOS.length];
    s.job = { src: a, dst: b, cargo: c, income: 8000 + Math.round(Math.random() * 12000), deliveryTime: s.timeAbs + 9 * 60 + 30, planned: 640, start: s.timeAbs };
    s.routeDist = 640000;
    s.cargoDamage = 0;
  }

  start() { this.timer = setInterval(() => this.tick(), 1000 / 30); }
  stop() { clearInterval(this.timer); this.timer = null; }

  tick() {
    const s = this.s, dt = 1 / 30, now = Date.now();
    // segments de route : ville / nationale / autoroute
    if (now > s.segUntil) {
      const r = Math.random();
      s.limit = r < 0.25 ? 13.89 : r < 0.55 ? 22.22 : r < 0.85 ? 25 : 30.55;
      s.target = s.limit * (0.9 + Math.random() * 0.25);
      if (Math.random() < 0.08) s.target = 0; // arrêt
      s.segUntil = now + 15000 + Math.random() * 25000;
      s.headingRate = (Math.random() - 0.5) * 0.004;
      if (Math.random() < 0.4) { s.blinker = Math.random() < 0.5 ? 1 : 2; s.blinkUntil = now + 4000; }
    }
    if (now > s.blinkUntil) s.blinker = 0;
    const diff = s.target - s.speed;
    s.throttle = Math.max(0, Math.min(1, diff * 0.35));
    s.brake = Math.max(0, Math.min(1, -diff * 0.25));
    const accel = s.throttle * 1.1 - s.brake * 3 - 0.05 * Math.sign(s.speed);
    s.lastAccel = accel;
    s.speed = Math.max(0, s.speed + accel * dt);
    s.heading = (s.heading + s.headingRate * dt * (s.speed / 20) + 1) % 1;
    s.steer = s.headingRate * 150;
    const ang = s.heading * Math.PI * 2;
    s.x -= Math.sin(ang) * s.speed * dt;
    s.z -= Math.cos(ang) * s.speed * dt;
    s.odometer += s.speed * dt / 1000;
    s.routeDist = Math.max(0, s.routeDist - s.speed * dt);
    s.fuel = Math.max(0, s.fuel - (0.12 + s.throttle * 0.5) / 1000 * s.speed * dt);
    s.adblue = Math.max(0, s.adblue - 0.00002 * s.speed * dt);
    s.wear += 0.0000004 * s.speed * dt;
    // boîte auto 12 rapports
    const kmh = s.speed * 3.6;
    const gear = s.speed < 0.3 && s.target === 0 ? 0 : Math.max(1, Math.min(12, Math.ceil(kmh / 7.5)));
    s.gear = gear;
    const ratio = gear ? 14.9 / Math.pow(1.27, gear - 1) : 0;
    s.rpm = gear ? Math.max(650, Math.min(2300, s.speed / 0.52 * ratio * 2.64 * 60 / (2 * Math.PI))) : 650 + s.throttle * 300;
    // temps de jeu (échelle 19)
    s.gameSecAcc += dt * 19;
    while (s.gameSecAcc >= 60) { s.gameSecAcc -= 60; s.timeAbs++; s.restStop--; }
    if (s.restStop < -60) s.restStop = 660;

    if (now > this.nextEventAt) this.randomEvent();
    if (s.routeDist <= 0 && this.flags.onJob) this.deliver();

    this.onFrame(this.frame());
  }

  randomEvent() {
    const r = Math.random(), g = this.gameplay, f = this.flags;
    if (r < 0.4) { g.tollgate.amount = 12 + Math.round(Math.random() * 40); f.tollgate = !f.tollgate; }
    else if (r < 0.6) { g.fine.offence = ['speeding_camera', 'red_signal', 'no_lights', 'crash'][Math.floor(Math.random() * 4)]; g.fine.amount = 150 + Math.round(Math.random() * 600); f.fined = !f.fined; }
    else if (r < 0.75) { this.s.fuel = Math.min(1290, this.s.fuel + 350); g.refuelAmount = 350; f.refuelPayed = true; setTimeout(() => { f.refuelPayed = false; }, 1500); }
    else if (r < 0.85) { g.ferry = { source: 'Calais', target: 'Dover', sourceId: 'calais', targetId: 'dover', amount: 420 }; f.ferry = !f.ferry; }
    else { this.s.cargoDamage = Math.min(1, this.s.cargoDamage + 0.012); }
    this.nextEventAt = Date.now() + 40000 + Math.random() * 60000;
  }

  deliver() {
    const s = this.s, g = this.gameplay, f = this.flags;
    g.delivered = { revenue: s.job.income, earnedXp: 640, cargoDamage: s.cargoDamage, distanceKm: s.job.planned, deliveryTime: s.timeAbs - s.job.start, autoparkUsed: false, autoloadUsed: false };
    f.jobDelivered = !f.jobDelivered; f.jobFinished = !f.jobFinished; f.onJob = false;
    setTimeout(() => { s.jobIdx++; this.newJob(); f.onJob = true; }, 8000);
  }

  frame() {
    const s = this.s, j = s.job, onJob = this.flags.onJob;
    const nW = 6;
    const wheels = [];
    for (let i = 0; i < nW; i++) {
      const wh = wheel(i, nW, true);
      wh.velocity = s.speed / 0.52; wh.rotation = ((Date.now() / 1000) * wh.velocity / (2 * Math.PI)) % 1;
      wh.susp = 0.01 * Math.sin(Date.now() / 300 + i);
      wh.steering = wh.steerable ? s.steer * 0.1 : 0;
      wheels.push(wh);
    }
    const tWheels = [];
    for (let i = 0; i < 6; i++) { const wh = wheel(i + 2, 6, false); wh.steerable = false; wh.velocity = s.speed / 0.52; tWheels.push(wh); }
    const elapsed = Date.now() - this.t0;
    return {
      t: 'frame', demo: true,
      sdk: { active: true, paused: false, time: elapsed * 1000, simulatedTime: elapsed * 1000, renderTime: elapsed * 1000, multiplayerTimeOffset: 0, pluginRevision: 12, game: 'ets2', gameVersion: '1.62', telemetryVersion: '1.14' },
      game: { timeAbs: s.timeAbs, scale: s.limit < 15 ? 3 : 19, restStop: s.restStop, maxTrailerCount: 10, substances: ['static', 'road', 'road_snow', 'dirt', 'snow', 'grass', 'road_dirt', 'invis', 'ice', 'metal', 'rubber', 'rumble_stripe', 'plastic', 'glass', 'wood', 'soft', 'road_smooth', 'road_coarse', 'gravel', 'concrete'] },
      truck: {
        brand: 'Scania', brandId: 'scania', id: 'vehicle.scania.s_2016', name: 'S', plate: 'DM-042-ET', plateCountry: 'France', plateCountryId: 'france',
        speed: s.speed, rpm: s.rpm, rpmMax: 2500, gear: s.gear, gearDashboard: s.gear, gears: 12, gearsReverse: 4,
        shifterType: 'automatic', shifterSlot: 0, selectorCount: 1, shifterToggle: [false, false],
        retarder: s.brake > 0.3 ? 2 : 0, retarderSteps: 5, cruise: s.target > 20 && Math.abs(s.target - s.speed) < 1, cruiseSpeed: s.target > 20 ? s.target : 0,
        input: { steer: s.steer, throttle: s.throttle, brake: s.brake, clutch: 0 },
        effective: { steer: s.steer, throttle: s.throttle, brake: s.brake, clutch: 0 },
        fuel: s.fuel, fuelCapacity: 1290, fuelWarningFactor: 0.15, fuelAvgConsumption: 0.312, fuelRange: s.fuel / 0.312,
        adblue: s.adblue, adblueCapacity: 80, adblueWarningFactor: 0.15,
        airPressure: 125 - s.brake * 15, airPressureWarning: 65, airPressureEmergency: 35, brakeTemperature: 40 + s.brake * 160,
        oilPressure: 55 + s.rpm / 100, oilPressureWarning: 10, oilTemperature: 82 + s.throttle * 8, waterTemperature: 86 + s.throttle * 6,
        waterTemperatureWarning: 105, batteryVoltage: 27.6, batteryVoltageWarning: 22,
        warnings: { airPressure: false, airPressureEmergency: false, fuel: s.fuel / 1290 < 0.15, adblue: false, oilPressure: false, waterTemperature: false, batteryVoltage: false },
        lights: {
          dashboard: 0.6, parking: true, beamLow: (s.timeAbs % 1440) > 1200 || (s.timeAbs % 1440) < 360, beamHigh: false, beacon: false,
          brake: s.brake > 0.05, reverse: false, hazard: false, auxFront: 0, auxRoof: 0,
          blinkerLeftActive: s.blinker === 1, blinkerRightActive: s.blinker === 2,
          blinkerLeftOn: s.blinker === 1 && (Date.now() % 800) < 400, blinkerRightOn: s.blinker === 2 && (Date.now() % 800) < 400
        },
        parkBrake: s.speed < 0.1 && s.target === 0, motorBrake: s.brake > 0.5, electric: true, engine: true, wipers: false,
        differentialLock: false, liftAxle: false, liftAxleIndicator: false, trailerLiftAxle: false, trailerLiftAxleIndicator: false,
        wear: { engine: s.wear, transmission: s.wear * 0.8, cabin: s.wear * 1.4, chassis: s.wear * 1.1, wheels: s.wear * 2 },
        odometer: s.odometer, gearDifferential: 2.64,
        gearRatiosForward: Array.from({ length: 12 }, (_, i) => +(14.9 / Math.pow(1.27, i)).toFixed(3)), gearRatiosReverse: [-14.9, -11.7, -3.4, -2.6],
        wheelCount: nW, wheels,
        hshifter: { position: [], bitmask: [], resulting: [] },
        velocity: { linear: [0, 0, -s.speed], angular: [0, s.headingRate, 0] },
        acceleration: { linear: [s.steer * s.speed * 0.02, 0, -s.lastAccel], angular: [0, 0, 0] },
        cabin: { position: [0, 1.6, -1.2], offset: [0, 0, 0, 0, 0, 0], angularVelocity: [0, 0, 0], angularAcceleration: [0, 0, 0] },
        head: { position: [-0.5, 2.2, -1.4], offset: [0, 0, 0, 0, 0, 0] },
        hook: [0, 1.1, 3.2],
        pos: { x: s.x, y: s.y + Math.sin(s.x / 300) * 8, z: s.z, heading: s.heading, pitch: Math.sin(s.x / 200) * 0.005, roll: 0 }
      },
      nav: { distance: onJob ? s.routeDist : 0, time: onJob ? s.routeDist / 22 * 19 : 0, speedLimit: s.limit },
      job: onJob ? {
        onJob: true, cargo: j.cargo[1], cargoId: j.cargo[0], cargoMass: j.cargo[2], cargoDamage: s.cargoDamage, cargoLoaded: true, special: false,
        market: 'freight_market', income: j.income, deliveryTime: j.deliveryTime, startingTime: j.start, finishedTime: 0, plannedDistanceKm: j.planned,
        unitCount: 1, unitMass: j.cargo[2], citySrc: j.src[1], citySrcId: j.src[0], companySrc: j.src[3], companySrcId: j.src[2],
        cityDst: j.dst[1], cityDstId: j.dst[0], companyDst: j.dst[3], companyDstId: j.dst[2]
      } : {
        onJob: false, cargo: '', cargoId: '', cargoMass: 0, cargoDamage: 0, cargoLoaded: false, special: false, market: '', income: 0, deliveryTime: 0,
        startingTime: 0, finishedTime: s.timeAbs, plannedDistanceKm: 0, unitCount: 0, unitMass: 0, citySrc: '', citySrcId: '', companySrc: '',
        companySrcId: '', cityDst: '', cityDstId: '', companyDst: '', companyDstId: ''
      },
      trailers: onJob ? [{
        index: 0, attached: true, id: 'trailer.scs.box', cargoAccessoryId: '', bodyType: 'refrigerated', brandId: 'krone', brand: 'Krone', name: 'Cool Liner',
        chainType: 'single', plate: 'AB-123-CD', plateCountry: 'France', plateCountryId: 'france', cargoDamage: s.cargoDamage,
        wear: { chassis: s.wear * 0.9, wheels: s.wear * 1.5, body: s.wear * 0.7 }, wheelCount: 6, wheels: tWheels, hook: [0, 1.1, -6.5],
        velocity: { linear: [0, 0, -s.speed], angular: [0, 0, 0] }, acceleration: { linear: [0, 0, 0], angular: [0, 0, 0] },
        pos: { x: s.x + 8, y: s.y, z: s.z + 8, heading: s.heading, pitch: 0, roll: 0 }
      }] : [],
      gameplay: JSON.parse(JSON.stringify(this.gameplay)),
      flags: { ...this.flags }
    };
  }
}

module.exports = { DemoSource };
