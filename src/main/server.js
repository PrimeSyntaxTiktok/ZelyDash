'use strict';
// Serveur HTTP + WebSocket : sert l'interface web (dashboard, overlay, accès tablette/téléphone)
// et diffuse la télémétrie en temps réel.
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');

const WEB_ROOT = path.join(__dirname, '..', 'web');
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.wav': 'audio/wav'
};

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

class Server {
  constructor({ telemetry, settings, history, onSettingsChanged, onAction, ttsDir }) {
    this.ttsDir = ttsDir;
    this.telemetry = telemetry;
    this.settings = settings;
    this.history = history;
    this.onSettingsChanged = onSettingsChanged;
    this.onAction = onAction;
    this.http = null;
    this.wss = null;
    this.port = null;
    this.host = null;
    this.pending = null;
    this.timer = null;
  }

  start() {
    const s = this.settings.data;
    this.host = s.lan.enabled ? '0.0.0.0' : '127.0.0.1';
    this.port = s.lan.port || 31377;
    this.http = http.createServer((req, res) => this.handle(req, res));
    this.wss = new WebSocketServer({ server: this.http, path: '/ws', perMessageDeflate: false });
    this.wss.on('connection', (ws, req) => this.onConnection(ws, req));
    return new Promise((resolve, reject) => {
      this.http.once('error', err => {
        if (err.code === 'EADDRINUSE' && this.port < (s.lan.port || 31377) + 20) {
          this.port++;
          this.http.listen(this.port, this.host);
        } else reject(err);
      });
      this.http.listen(this.port, this.host, () => {
        this.startBroadcastLoop();
        resolve(this.port);
      });
      this.http.on('listening', () => resolve(this.port));
    });
  }

  async restart() {
    await this.stop();
    return this.start();
  }

  stop() {
    clearInterval(this.timer);
    return new Promise(resolve => {
      if (!this.http) return resolve();
      for (const c of this.wss.clients) { try { c.terminate(); } catch {} }
      this.wss.close();
      this.http.close(() => resolve());
      setTimeout(resolve, 500);
    });
  }

  urls() {
    const list = [`http://127.0.0.1:${this.port}/`];
    if (this.host === '0.0.0.0') for (const ip of lanAddresses()) list.push(`http://${ip}:${this.port}/`);
    return list;
  }

  // ------------------------------------------------------------ broadcast
  startBroadcastLoop() {
    clearInterval(this.timer);
    const hz = Math.max(1, Math.min(60, this.settings.data.rateHz || 30));
    this.timer = setInterval(() => {
      if (!this.pending) return;
      const msg = JSON.stringify(this.pending);
      this.pending = null;
      for (const c of this.wss.clients) if (c.readyState === 1 && c.bufferedAmount < 2e6) c.send(msg);
    }, 1000 / hz);
  }

  queueFrame(frame) { this.pending = frame; }

  broadcast(obj) {
    if (!this.wss) return;
    const msg = JSON.stringify(obj);
    for (const c of this.wss.clients) if (c.readyState === 1) c.send(msg);
  }

  onConnection(ws, req) {
    const t = this.telemetry;
    ws.send(JSON.stringify({
      t: 'hello', settings: this.settings.data, status: t.status(), urls: this.urls(),
      frame: t.frame, recentEvents: this.history.data.events.slice(-50)
    }));
    ws.on('message', data => {
      let msg; try { msg = JSON.parse(data); } catch { return; }
      if (msg.t === 'settings' && msg.patch) this.onSettingsChanged(msg.patch);
      else if (msg.t === 'action') this.onAction(msg.action, msg.args || {});
      else if (msg.t === 'getTrace') ws.send(JSON.stringify({ t: 'trace', points: t.trace }));
    });
  }

  // ------------------------------------------------------------ http
  json(res, code, obj) {
    res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify(obj));
  }

  readBody(req) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      req.on('data', c => { size += c.length; if (size > 5e6) { reject(new Error('too large')); req.destroy(); } else chunks.push(c); });
      req.on('end', () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); } catch (e) { reject(e); } });
    });
  }

  async handle(req, res) {
    const url = new URL(req.url, 'http://localhost');
    const p = decodeURIComponent(url.pathname);
    try {
      if (p === '/api/state') return this.json(res, 200, { settings: this.settings.data, status: this.telemetry.status(), frame: this.telemetry.frame, urls: this.urls() });
      if (p === '/api/settings' && req.method === 'GET') return this.json(res, 200, this.settings.data);
      if (p === '/api/settings' && req.method === 'POST') { const patch = await this.readBody(req); this.onSettingsChanged(patch); return this.json(res, 200, this.settings.data); }
      if (p === '/api/history') return this.json(res, 200, this.history.data);
      if (p === '/api/trace') return this.json(res, 200, { points: this.telemetry.trace });
      if (p === '/api/action' && req.method === 'POST') { const b = await this.readBody(req); const r = await this.onAction(b.action, b.args || {}); return this.json(res, 200, { ok: true, result: r ?? null }); }
      if (p === '/api/history.csv') return this.csv(res);
      if (p.startsWith('/tts/') && this.ttsDir) {
        const f = path.basename(p);
        if (!/^[0-9a-f]{16}\.wav$/.test(f)) { res.writeHead(404); return res.end(); }
        return fs.readFile(path.join(this.ttsDir, f), (err, data) => {
          if (err) { res.writeHead(404); return res.end(); }
          res.writeHead(200, { 'Content-Type': 'audio/wav', 'Cache-Control': 'max-age=86400' }); res.end(data);
        });
      }
      return this.serveStatic(p, res);
    } catch (e) {
      return this.json(res, 500, { error: e.message });
    }
  }

  csv(res) {
    const cols = ['date', 'type', 'montant', 'cargaison', 'masse_kg', 'depart', 'societe_depart', 'arrivee', 'societe_arrivee', 'distance_km', 'degats_pct', 'xp', 'detail', 'camion', 'jeu'];
    const esc = v => { const s = v == null ? '' : String(v); return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
    const rows = [cols.join(';')];
    for (const e of this.history.data.events) {
      rows.push([
        new Date(e.ts).toLocaleString('fr-FR'), e.kind, e.amount, e.cargo, e.cargoMass, e.citySrc, e.companySrc, e.cityDst, e.companyDst,
        e.distanceKm ?? e.plannedDistanceKm, e.cargoDamage != null ? (e.cargoDamage * 100).toFixed(1) : '', e.xp,
        e.label || (e.source ? `${e.source} → ${e.target}` : '') || (e.liters ? `${e.liters.toFixed(0)} L` : ''), e.truck, e.game
      ].map(esc).join(';'));
    }
    res.writeHead(200, { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="zelydash-historique.csv"' });
    res.end('﻿' + rows.join('\r\n'));
  }

  serveStatic(p, res) {
    if (p === '/' || p === '') p = '/index.html';
    const file = path.normalize(path.join(WEB_ROOT, p));
    if (!file.startsWith(WEB_ROOT)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, data) => {
      if (err) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(data);
    });
  }
}

module.exports = { Server, lanAddresses };
