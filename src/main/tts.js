'use strict';
// Synthèse vocale neuronale hors ligne (Piper). Un processus persistant génère des .wav, mis en cache par phrase.
const { spawn } = require('child_process');
const readline = require('readline');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');
const https = require('https');

// Voix proposées (Hugging Face rhasspy/piper-voices). La première est livrée avec ZelyDash.
const VOICES = [
  { id: 'fr_FR-siwis-medium', label: 'Siwis (femme, claire)', size: 63, bundled: true },
  { id: 'fr_FR-tom-medium', label: 'Tom (homme, posé)', size: 63 },
  { id: 'fr_FR-upmc-medium', label: 'UPMC (femme/homme)', size: 76 },
  { id: 'fr_FR-gilles-low', label: 'Gilles (homme, léger)', size: 28 }
];

function resourcesDir() {
  const packaged = path.join(process.resourcesPath || '', 'resources');
  if (fs.existsSync(path.join(packaged, 'piper'))) return packaged;
  return path.join(__dirname, '..', '..', 'resources');
}

// Les configurations récentes (Piper 1.5) contiennent des phonèmes multi-caractères que le moteur Windows refuse.
function patchVoiceConfig(file) {
  try {
    const d = JSON.parse(fs.readFileSync(file, 'utf8'));
    let changed = false;
    for (const k of Object.keys(d.phoneme_id_map || {})) if ([...k].length > 1) { delete d.phoneme_id_map[k]; changed = true; }
    if (d.vowel_clusters) { delete d.vowel_clusters; changed = true; }
    if (changed) fs.writeFileSync(file, JSON.stringify(d));
  } catch {}
}

function download(url, dest, onProgress, redirects = 0) {
  return new Promise((resolve, reject) => {
    https.get(url, { headers: { 'User-Agent': 'ZelyDash' } }, res => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 8) {
        res.resume();
        return resolve(download(new URL(res.headers.location, url).toString(), dest, onProgress, redirects + 1));
      }
      if (res.statusCode !== 200) { res.resume(); return reject(new Error('HTTP ' + res.statusCode)); }
      const total = Number(res.headers['content-length']) || 0; let got = 0;
      const tmp = dest + '.part'; const out = fs.createWriteStream(tmp);
      res.on('data', c => { got += c.length; if (onProgress && total) onProgress(got / total); });
      res.pipe(out);
      out.on('finish', () => out.close(() => { fs.renameSync(tmp, dest); resolve(); }));
      out.on('error', reject);
    }).on('error', reject);
  });
}

class Tts {
  constructor({ userData, settings }) {
    this.settings = settings;
    this.cacheDir = path.join(userData, 'tts-cache');
    this.userVoices = path.join(userData, 'voices');
    fs.mkdirSync(this.cacheDir, { recursive: true });
    fs.mkdirSync(this.userVoices, { recursive: true });
    this.proc = null; this.procVoice = null; this.procRate = null;
    this.queue = [];     // { text, file, resolve, reject }
    this.busy = null;
    this.res = resourcesDir();
  }

  get exe() { return path.join(this.res, 'piper', 'piper.exe'); }
  available() { return fs.existsSync(this.exe) && !!this.modelPath(this.voiceId()); }
  voiceId() { return (this.settings.data.alerts.voiceId) || VOICES[0].id; }
  modelPath(id) {
    for (const dir of [path.join(this.res, 'voices'), this.userVoices]) {
      const p = path.join(dir, id + '.onnx');
      if (fs.existsSync(p) && fs.existsSync(p + '.json')) return p;
    }
    return null;
  }
  voices() { return VOICES.map(v => ({ ...v, installed: !!this.modelPath(v.id) })); }

  async installVoice(id, onProgress) {
    const v = VOICES.find(x => x.id === id); if (!v) throw new Error('voix inconnue');
    const [lang, name, quality] = [id.split('-')[0], id.split('-')[1], id.split('-')[2]];
    const base = `https://huggingface.co/rhasspy/piper-voices/resolve/main/${lang.split('_')[0]}/${lang}/${name}/${quality}/${id}`;
    const dest = path.join(this.userVoices, id + '.onnx');
    await download(base + '.onnx.json', dest + '.json');
    patchVoiceConfig(dest + '.json');
    await download(base + '.onnx', dest, onProgress);
    return true;
  }

  rate() { const r = Number(this.settings.data.alerts.voiceRate) || 1; return Math.max(0.6, Math.min(1.6, r)); }

  ensureProc() {
    const voice = this.voiceId(), rate = this.rate();
    if (this.proc && this.procVoice === voice && this.procRate === rate) return true;
    this.stop();
    const model = this.modelPath(voice);
    if (!model || !fs.existsSync(this.exe)) return false;
    patchVoiceConfig(model + '.json');
    const outDir = path.join(this.cacheDir, 'out');
    fs.mkdirSync(outDir, { recursive: true });
    const proc = spawn(this.exe, ['--model', model, '--output_dir', outDir, '--length_scale', (1 / rate).toFixed(3), '--sentence_silence', '0.12', '--noise_scale', '0.5', '--noise_w', '0.6'],
      { cwd: path.dirname(this.exe), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc = proc; this.procVoice = voice; this.procRate = rate;
    readline.createInterface({ input: proc.stdout }).on('line', line => {
      const out = line.trim(); if (!out.toLowerCase().endsWith('.wav') || !this.busy) return;
      const job = this.busy; this.busy = null;
      try { fs.renameSync(out, job.file); job.resolve(job.file); } catch (e) { job.reject(e); }
      this.pump();
    });
    proc.stderr.on('data', () => {});
    proc.on('exit', () => {
      if (this.proc !== proc) return;
      this.proc = null;
      if (this.busy) { this.busy.reject(new Error('piper arrêté')); this.busy = null; }
      this.pump();
    });
    return true;
  }

  pump() {
    if (this.busy || !this.queue.length) return;
    if (!this.ensureProc()) { while (this.queue.length) this.queue.shift().reject(new Error('Piper indisponible')); return; }
    this.busy = this.queue.shift();
    this.proc.stdin.write(this.busy.text.replace(/\s+/g, ' ') + '\n', 'utf8');
  }

  // Renvoie le nom du fichier .wav (dans le cache) pour ce texte
  synth(text) {
    const key = crypto.createHash('sha1').update(`${this.voiceId()}|${this.rate()}|${text}`).digest('hex').slice(0, 16);
    const file = path.join(this.cacheDir, key + '.wav');
    if (fs.existsSync(file)) return Promise.resolve(path.basename(file));
    return new Promise((resolve, reject) => {
      this.queue.push({ text, file, resolve: f => resolve(path.basename(f)), reject });
      this.pump();
    });
  }

  // Pré-génère les phrases fréquentes pour que les annonces soient instantanées
  warmup(phrases) { for (const p of phrases) this.synth(p).catch(() => {}); }

  clearCache() {
    for (const f of fs.readdirSync(this.cacheDir)) if (f.endsWith('.wav')) try { fs.unlinkSync(path.join(this.cacheDir, f)); } catch {}
  }

  stop() { if (this.proc) { try { this.proc.stdin.end(); this.proc.kill(); } catch {} this.proc = null; } }
}

module.exports = { Tts, VOICES, download, resourcesDir };
