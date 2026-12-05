'use strict';
// Mises à jour automatiques depuis les releases GitHub (electron-updater).
// L'installateur NSIS conserve %APPDATA%\ZelyDash (réglages, historique) et recrée le raccourci du Bureau.
const { app } = require('electron');
const EventEmitter = require('events');

// Notes de version (HTML généré par GitHub depuis release-notes/vX.Y.Z.md) : [{ version, html }], la plus récente d'abord
function notesOf(info) {
  const n = info.releaseNotes;
  if (Array.isArray(n)) return n.filter(x => x && x.note).map(x => ({ version: x.version, html: String(x.note) }));
  if (typeof n === 'string' && n.trim()) return [{ version: info.version, html: n }];
  return [];
}

class Updater extends EventEmitter {
  constructor() {
    super();
    this.state = { status: 'idle', version: app.getVersion(), available: null, progress: 0, error: null };
    this.au = null;
    if (!app.isPackaged) { this.state.status = 'dev'; return; }
    try {
      this.au = require('electron-updater').autoUpdater;
    } catch (e) { this.state.status = 'unavailable'; return; }
    const au = this.au;
    au.autoDownload = false;
    au.autoInstallOnAppQuit = true;
    au.fullChangelog = true;   // notes de toutes les versions manquées, pas seulement la dernière
    au.on('checking-for-update', () => this.set({ status: 'checking', error: null }));
    au.on('update-available', i => this.set({ status: 'available', available: { version: i.version, notes: notesOf(i), date: i.releaseDate } }));
    au.on('update-not-available', () => this.set({ status: 'uptodate' }));
    au.on('download-progress', p => this.set({ status: 'downloading', progress: p.percent / 100 }));
    au.on('update-downloaded', () => this.set({ status: 'ready', progress: 1 }));
    au.on('error', e => this.fail(e));
  }
  set(p) { Object.assign(this.state, p); this.emit('state', this.state); }
  // Aucune release publiée = rien à installer ; hors ligne = message clair
  fail(e) {
    const msg = String((e && e.message) || e).split('\n')[0];
    if (/No published versions|HttpError: 404|latest\.yml/i.test(msg)) return this.set({ status: 'uptodate', error: null });
    if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ENETUNREACH|EAI_AGAIN|net::ERR/i.test(msg)) return this.set({ status: 'error', error: 'pas de connexion Internet' });
    this.set({ status: 'error', error: msg.slice(0, 160) });
  }
  async check() {
    if (!this.au || ['downloading', 'ready'].includes(this.state.status)) return this.state;
    try { await this.au.checkForUpdates(); } catch (e) { this.fail(e); }
    return this.state;
  }
  async download() {
    if (!this.au) return;
    this.set({ status: 'downloading', progress: 0 });
    try { await this.au.downloadUpdate(); } catch (e) { this.fail(e); }
  }
  // Installation silencieuse puis relance automatique de ZelyDash
  install() { if (this.au && this.state.status === 'ready') { setImmediate(() => this.au.quitAndInstall(true, true)); return true; } return false; }
}

module.exports = { Updater };
