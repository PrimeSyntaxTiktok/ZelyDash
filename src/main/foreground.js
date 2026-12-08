'use strict';
// Surveille la fenêtre au premier plan (telemetry-bridge.exe --foreground) pour n'afficher les overlays
// que lorsque le joueur est dans le jeu ou dans ZelyDash.
const { spawn } = require('child_process');
const readline = require('readline');
const EventEmitter = require('events');
const { bridgePath } = require('./telemetry');

const GAME_EXES = new Set(['eurotrucks2.exe', 'amtrucks.exe']);

class ForegroundWatcher extends EventEmitter {
  constructor() {
    super();
    this.pid = 0; this.exe = ''; this.proc = null; this.stopped = false; this.ok = false;
  }

  start() {
    const exe = bridgePath();
    if (!exe) return;              // sans surveillance possible, on n'empêche jamais l'affichage
    const proc = spawn(exe, ['--foreground'], { windowsHide: true, stdio: ['pipe', 'pipe', 'ignore'] });
    this.proc = proc;
    readline.createInterface({ input: proc.stdout }).on('line', line => {
      let m; try { m = JSON.parse(line); } catch { return; }
      if (m.t !== 'fg') return;
      this.ok = true;
      if (m.pid !== this.pid || m.exe !== this.exe) { this.pid = m.pid; this.exe = m.exe; this.emit('change', this.state()); }
    });
    proc.on('exit', () => {
      if (this.proc !== proc) return;
      this.proc = null; this.ok = false;
      if (!this.stopped) setTimeout(() => this.start(), 2000);
    });
    proc.on('error', () => {});
  }

  state() { return { pid: this.pid, exe: this.exe, game: GAME_EXES.has(this.exe), self: this.pid === process.pid }; }

  // Vrai si le premier plan est le jeu ou une fenêtre de ZelyDash (ou si la surveillance ne fonctionne pas)
  allowsOverlay() {
    if (!this.ok) return true;
    const s = this.state();
    return s.game || s.self;
  }

  stop() { this.stopped = true; if (this.proc) { try { this.proc.stdin.end(); this.proc.kill(); } catch {} this.proc = null; } }
}

module.exports = { ForegroundWatcher, GAME_EXES };
