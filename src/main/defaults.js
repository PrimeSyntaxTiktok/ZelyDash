'use strict';
// Réglages par défaut. Positions d'overlay en fractions de l'écran (0..1) pour être indépendantes de la résolution.

const w = (x, y, scale = 1, extra = {}) => ({ enabled: true, x, y, scale, opacity: 1, background: true, ...extra });

const DEFAULT_SETTINGS = {
  version: 1,
  firstRunDone: false,
  updates: { auto: true },
  units: { speed: 'kmh', distance: 'km', temp: 'c', volume: 'l', mass: 't', pressure: 'bar', currency: 'auto' },
  theme: { accent: '#ff8a1f', mode: 'dark', font: 'system', overlayFontScale: 1 },
  rateHz: 30,
  demo: false,
  startMinimized: false,
  lan: { enabled: false, port: 31377 },
  economy: { fuelPrice: 1.65, adbluePrice: 0.9 },
  hotkeys: {
    toggleOverlay: 'CommandOrControl+Shift+H',
    editOverlay: 'CommandOrControl+Shift+E',
    nextProfile: 'CommandOrControl+Shift+P',
    showDashboard: 'CommandOrControl+Shift+D'
  },
  overlay: {
    enabled: true,
    displayId: null,
    hideWhenDisconnected: true,
    hideWhenPaused: false,
    onlyInGame: true,        // masqués quand on est ailleurs que dans le jeu ou ZelyDash
    fps: 20,
    snap: true,
    globalOpacity: { enabled: false, value: 0.85 },
    grid: 0.005,
    profile: 'Conduite',
    profiles: {
      'Conduite': {
        widgets: {
          speed: w(0.33, 0.73, 1),
          tacho: w(0.435, 0.655, 1),
          gear: w(0.56, 0.75, 1),
          indicators: w(0.365, 0.885, 1),
          fuel: w(0.015, 0.78, 1),
          nav: w(0.84, 0.78, 1),
          limit: w(0.735, 0.75, 1, { background: false }),
          alerts: w(0.37, 0.02, 1, { background: false }),
          clock: w(0.86, 0.02, 1),
          job: w(0.015, 0.02, 1),
          blinkers: w(0.42, 0.56, 1, { background: false })
        }
      },
      'Minimal': {
        widgets: {
          speed: w(0.45, 0.86, 0.9),
          limit: w(0.54, 0.865, 0.9, { background: false }),
          alerts: w(0.37, 0.02, 1, { background: false }),
          blinkers: w(0.42, 0.78, 1, { background: false })
        }
      },
      'Livraison': {
        widgets: {
          job: w(0.015, 0.02, 1.1),
          nav: w(0.015, 0.30, 1.1),
          rest: w(0.015, 0.47, 1),
          damage: w(0.84, 0.02, 1),
          trailer: w(0.84, 0.32, 1),
          speed: w(0.45, 0.86, 0.9),
          alerts: w(0.37, 0.02, 1, { background: false })
        }
      }
    }
  },
  dashboard: {
    columns: 'auto',
    widgets: [
      { id: 'speedo', enabled: true, span: 1 },
      { id: 'tacho', enabled: true, span: 1 },
      { id: 'gear', enabled: true, span: 1 },
      { id: 'indicators', enabled: true, span: 2 },
      { id: 'fuel', enabled: true, span: 1 },
      { id: 'adblue', enabled: true, span: 1 },
      { id: 'engine', enabled: true, span: 2 },
      { id: 'job', enabled: true, span: 2 },
      { id: 'nav', enabled: true, span: 1 },
      { id: 'clock', enabled: true, span: 1 },
      { id: 'rest', enabled: true, span: 1 },
      { id: 'damage', enabled: true, span: 1 },
      { id: 'trailer', enabled: true, span: 2 },
      { id: 'pedals', enabled: true, span: 1 },
      { id: 'gforce', enabled: true, span: 1 },
      { id: 'chartSpeed', enabled: true, span: 2 },
      { id: 'chartRpm', enabled: true, span: 2 },
      { id: 'consumption', enabled: true, span: 1 },
      { id: 'session', enabled: true, span: 1 },
      { id: 'earnings', enabled: true, span: 1 },
      { id: 'compass', enabled: true, span: 1 },
      { id: 'map', enabled: true, span: 2 },
      { id: 'wheels', enabled: true, span: 2 },
      { id: 'truckinfo', enabled: true, span: 1 },
      { id: 'events', enabled: true, span: 2 },
      { id: 'alerts', enabled: true, span: 2 },
      { id: 'position', enabled: false, span: 1 },
      { id: 'speed', enabled: false, span: 1 },
      { id: 'limit', enabled: false, span: 1 },
      { id: 'blinkers', enabled: false, span: 1 },
      { id: 'cruise', enabled: false, span: 1 },
      { id: 'game', enabled: true, span: 1 }
    ]
  },
  alerts: {
    voice: true,
    sound: true,
    volume: 0.7,
    voiceRate: 1,
    voiceId: 'fr_FR-siwis-medium',
    speeding: { enabled: true, tolerance: 5, delay: 2 },
    fuel: { enabled: true, percent: 15 },
    adblue: { enabled: true, percent: 10 },
    rest: { enabled: true, minutes: 60 },
    deadline: { enabled: true, minutes: 60 },
    damage: { enabled: true, step: 1 },
    cargoDamage: { enabled: true, step: 1 },
    warnings: { enabled: true },
    lights: { enabled: true, from: 21, to: 6 },
    parkingBrake: { enabled: true }
  }
};

module.exports = { DEFAULT_SETTINGS };
