'use strict';
// Persistance JSON (réglages, historique) dans %APPDATA%\ZelyDash, indépendante du dossier d'installation :
// une mise à jour ne touche jamais à ces fichiers. Écriture atomique + copies de secours horodatées.
const fs = require('fs');
const path = require('path');

const KEEP_BACKUPS = 15;

function isObj(v) { return v && typeof v === 'object' && !Array.isArray(v); }

function deepMerge(base, patch) {
  if (!isObj(base) || !isObj(patch)) return patch === undefined ? base : patch;
  const out = { ...base };
  for (const k of Object.keys(patch)) {
    const v = patch[k];
    if (v === null) { delete out[k]; continue; }
    out[k] = isObj(v) && isObj(base[k]) ? deepMerge(base[k], v) : v;
  }
  return out;
}

const stamp = () => new Date().toISOString().replace(/[-:]/g, '').replace('T', '-').slice(0, 19);

class JsonFile {
  constructor(dir, name, defaults, postLoad) {
    this.dir = dir;
    this.name = name;
    this.file = path.join(dir, name);
    this.backupDir = path.join(dir, 'backups');
    this.defaults = defaults;
    this.postLoad = postLoad;
    this.data = defaults;
    this.loadedFrom = null;
    this._timer = null;
    // fichier principal, sinon fichier temporaire d'une écriture interrompue, sinon la copie de secours la plus récente
    const candidates = [this.file, this.file + '.tmp', ...this.backups()];
    for (const f of candidates) {
      if (this.tryLoad(f)) { this.loadedFrom = f; break; }
    }
    if (this.loadedFrom && this.loadedFrom !== this.file) {
      console.warn(`[store] ${name} restauré depuis ${path.basename(this.loadedFrom)}`);
      this.save(true);
    }
  }

  tryLoad(f) {
    try {
      if (!fs.existsSync(f)) return false;
      const raw = JSON.parse(fs.readFileSync(f, 'utf8'));
      if (raw == null || typeof raw !== 'object') return false;
      this.data = isObj(this.defaults) ? deepMerge(this.defaults, raw) : raw;
      if (this.postLoad) this.postLoad(raw, this.data);
      return true;
    } catch (e) {
      if (f === this.file) try { fs.copyFileSync(f, f + '.corrupt-' + Date.now()); } catch {}
      return false;
    }
  }

  // Copies de secours, la plus récente d'abord
  backups() {
    try {
      const base = path.parse(this.name).name;
      return fs.readdirSync(this.backupDir).filter(f => f.startsWith(base + '-') && f.endsWith('.json'))
        .sort().reverse().map(f => path.join(this.backupDir, f));
    } catch { return []; }
  }

  // Copie horodatée du fichier tel qu'il est sur le disque (au démarrage, avant une mise à jour…)
  backup(tag = '') {
    try {
      if (!fs.existsSync(this.file)) return null;
      fs.mkdirSync(this.backupDir, { recursive: true });
      const base = path.parse(this.name).name;
      const dest = path.join(this.backupDir, `${base}-${stamp()}${tag ? '-' + tag.replace(/[^\w.-]/g, '') : ''}.json`);
      fs.copyFileSync(this.file, dest);
      for (const old of this.backups().slice(KEEP_BACKUPS)) try { fs.unlinkSync(old); } catch {}
      return dest;
    } catch (e) { console.error('[store] backup failed', e.message); return null; }
  }

  save(immediate = false) {
    clearTimeout(this._timer);
    const write = () => {
      try {
        fs.mkdirSync(path.dirname(this.file), { recursive: true });
        const tmp = this.file + '.tmp';
        fs.writeFileSync(tmp, JSON.stringify(this.data, null, 1));
        fs.renameSync(tmp, this.file);
      } catch (e) { console.error('[store] save failed', this.file, e.message); }
    };
    if (immediate) write(); else this._timer = setTimeout(write, 300);
  }
}

module.exports = { JsonFile, deepMerge, isObj };
