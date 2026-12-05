'use strict';
// Persistance JSON simple (réglages, historique, tracé) dans le dossier userData d'Electron.
const fs = require('fs');
const path = require('path');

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

class JsonFile {
  constructor(dir, name, defaults, postLoad) {
    this.file = path.join(dir, name);
    this.defaults = defaults;
    this.data = defaults;
    this._timer = null;
    try {
      if (fs.existsSync(this.file)) {
        const raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
        this.data = isObj(defaults) ? deepMerge(defaults, raw) : raw;
        if (postLoad) postLoad(raw, this.data);
      }
    } catch (e) {
      try { fs.copyFileSync(this.file, this.file + '.corrupt-' + Date.now()); } catch {}
      this.data = defaults;
    }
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
    if (immediate) write(); else this._timer = setTimeout(write, 400);
  }
}

module.exports = { JsonFile, deepMerge, isObj };
