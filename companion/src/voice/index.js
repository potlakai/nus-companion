'use strict';
// Pip's own voice, run locally through sherpa-onnx in a child process. The
// voice is a one-time download (pinned file, checked by hash, resumable by
// re-running), kept under userData, and starts only when the person says so: in
// the setup, on Home or in Settings, each with its size beside the button. Until
// it is there, or if it is switched off, the system voice speaks.
//
// Lines are synthesized one at a time in order; the renderer plays line N
// while line N+1 is being made, so a streamed reply sounds continuous. stop()
// drops everything queued and whatever the worker is in the middle of.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const http = require('http');
const { spawn, execFile } = require('child_process');

// Which voices there are, and which one is the default: catalog.js, the one place to swap them.
const { MODELS, VOICES, DEFAULT_VOICE } = require('./catalog');
// The worker goes away after 30 quiet minutes (the model is ~300 MB in
// memory). At five, the first line after a short break paid the reload.
const IDLE_UNLOAD_MS = 30 * 60 * 1000;

function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex'))).on('error', reject);
  });
}

// A download cut off part way (the PC shut down, the Wi-Fi dropped) picks up
// where it stopped next time: the .part file is kept and the rest is asked for
// with a Range header. Before 0.1.40 every try began again from zero, so on a
// slow line Parakeet's 465 MB (then fetched in the background 45 s after each start
// until it landed) could take a piece of every start and never finish. A server
// that sends the whole file again (200, not 206) starts it over, a file that
// ends short is never called finished, and the hash checked after it catches
// anything else.
//
// Three limits (security review 2026-11-24). Only https, and a redirect that
// steps down to plain http is not followed: plain http is for a server on this
// computer, which is what the tests use. A part that is no use (HTTP 416) is
// started over once; when it cannot be removed, or the server says 416 again,
// the try ends instead of asking for ever. And no file here is anywhere near
// MAX_DOWNLOAD_BYTES (the largest is 465 MB), so a server that keeps sending
// past it is stopped and nothing of it is kept.
const MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024 * 1024;
// opts.signal: an AbortSignal that ends it. The part so far stays on disk.
function download(url, file, onProgress, redirects = 0, opts = {}) {
  return new Promise((resolve, reject) => {
    let target = null;
    try { target = new URL(String(url)); } catch (_) { reject(new Error('download failed: not an address')); return; }
    const onThisComputer = ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname);
    if (target.protocol !== 'https:' && !(target.protocol === 'http:' && onThisComputer)) { reject(new Error('download failed: not a secure address')); return; }
    const signal = opts.signal;
    if (signal && signal.aborted) { reject(new Error('download stopped')); return; }
    const limit = Number(opts.maxBytes) > 0 ? Number(opts.maxBytes) : MAX_DOWNLOAD_BYTES;
    const part = file + '.part';
    let have = 0;
    try { have = fs.statSync(part).size; } catch (_) { have = 0; }
    const headers = { 'User-Agent': 'nus-companion' };
    if (have > 0) headers.Range = 'bytes=' + have + '-';
    const get = target.protocol === 'http:' ? http.get : https.get;
    let over = false;
    const fail = (e) => { if (!over) reject(e); };
    const req = get(url, { headers }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location && redirects < 5) { res.resume(); download(new URL(res.headers.location, url).toString(), file, onProgress, redirects + 1, opts).then(resolve, reject); return; }
      // Asked for more than there is: what was kept is no use, start again, once.
      if (res.statusCode === 416 && have > 0) {
        res.resume();
        if (opts.restarted) { reject(new Error('download failed: HTTP 416')); return; }
        fs.unlink(part, (e) => {
          if (e && e.code !== 'ENOENT') { reject(new Error('download failed: the part kept from last time could not be removed (' + e.code + ')')); return; }
          download(url, file, onProgress, redirects, Object.assign({}, opts, { restarted: true })).then(resolve, reject);
        });
        return;
      }
      const resumed = res.statusCode === 206 && have > 0;
      if (res.statusCode !== 200 && !resumed) { res.resume(); reject(new Error('download failed: HTTP ' + res.statusCode)); return; }
      const rest = Number(res.headers['content-length']) || 0;
      const total = rest ? (resumed ? have + rest : rest) : 0;
      let got = resumed ? have : 0;
      const out = fs.createWriteStream(part, { flags: resumed ? 'a' : 'w' });
      res.on('data', (chunk) => {
        if (over) return;
        got += chunk.length;
        if (got > limit) {
          over = true;
          try { res.unpipe(out); } catch (_) { /* already apart */ }
          req.destroy();
          // Removed once the file is closed: Windows will not remove one that is still open.
          out.once('close', () => fs.unlink(part, () => reject(new Error('download failed: more than ' + limit + ' bytes were sent'))));
          out.destroy();
          return;
        }
        if (onProgress) onProgress(got, total);
      });
      res.pipe(out);
      out.on('finish', () => {
        if (over) return;
        if (total && got < total) { reject(new Error('download cut off at ' + got + ' of ' + total + ' bytes')); return; }
        fs.rename(part, file, (e) => (e ? reject(e) : resolve(file)));
      });
      out.on('error', fail);
      res.on('error', (e) => { if (signal && signal.aborted) out.destroy(); fail(e); });
    });
    req.on('error', fail);
    if (signal) {
      const stop = () => req.destroy(new Error('download stopped'));
      signal.addEventListener('abort', stop, { once: true });
      req.once('close', () => signal.removeEventListener('abort', stop));
    }
  });
}

// Unpacking the voice. Windows ships its own tar (System32, libarchive), which reads .tar.bz2
// and takes C:\ paths. A plain "tar" is whichever comes first on the PATH, and on a PC with Git
// or MSYS ahead of System32 that is GNU tar, which reads "C:" as the name of another computer:
// "Cannot connect to C: resolve failed", and the voice never installs (found 2026-11-11 on a
// first-run walk started from a Git shell; one user reported "voice would not download" with
// no cause found). So Windows' own tar is called by its full path; the PATH's tar is the
// fallback, first as it is, then told that C: is local.
function tarAttempts({ platform = process.platform, env = process.env, exists = fs.existsSync } = {}) {
  const tries = [];
  if (platform === 'win32') {
    const own = path.join(env.SystemRoot || env.windir || 'C:\\Windows', 'System32', 'tar.exe');
    if (exists(own)) tries.push({ file: own, extra: [] });
  }
  tries.push({ file: 'tar', extra: [] });
  if (platform === 'win32') tries.push({ file: 'tar', extra: ['--force-local'] });
  return tries;
}
function extract(archive, into, { run = execFile, attempts = tarAttempts() } = {}) {
  fs.mkdirSync(into, { recursive: true });
  const one = (t) => new Promise((resolve, reject) => {
    run(t.file, [...t.extra, '-xjf', archive, '-C', into], { windowsHide: true, timeout: 600000 }, (e, _out, err) => (e ? reject(new Error('extract failed: ' + String(err || e.message).slice(0, 200))) : resolve()));
  });
  return attempts.reduce((before, t) => before.catch(() => one(t)), Promise.reject(new Error('extract failed: no tar')));
}

// Free bytes on the disk that holds a folder (its nearest parent that exists), or null when unknown.
function freeBytes(dir) {
  for (let d = path.resolve(dir); ; d = path.dirname(d)) {
    try { const st = fs.statfsSync(d); return Number(st.bavail) * Number(st.bsize); } catch (_) { if (d === path.dirname(d)) return null; }
  }
}
// The packed file and the unpacked one are both on disk for a moment.
function spaceNeeded(m) { return m.bytes + (m.unpacked || m.bytes * 2); }
function checkSpace(need, free, what) {
  if (free == null || free >= need) return;
  const mb = (n) => Math.ceil(n / 1e6) + ' MB';
  throw new Error('There is not enough free space for ' + what + '. It needs ' + mb(need) + ' while it installs, and ' + mb(free) + ' is free.');
}

// electron: process.execPath runs the worker with ELECTRON_RUN_AS_NODE (the
// native addon is N-API, so it loads in Electron's Node as it does in Node).
// A Windows build has the default voice inside the installer (electron-builder copies
// vendor/voice/<folder> to resources/voice/<folder>), and a dev run reads vendor/voice. The Mac app
// has none: there the person is asked first, with the size (2026-12-26).
function bundledRoots() {
  const out = [];
  if (process.resourcesPath) out.push(path.join(process.resourcesPath, 'voice'));
  out.push(path.join(__dirname, '..', '..', '..', 'vendor', 'voice'));
  return out;
}
function hasModel(d, m) { return m.files.every((f) => fs.existsSync(path.join(d, f))); }

function createVoice({ userData, settings, log = () => {}, spawnFn = spawn, executable = process.execPath, now = () => Date.now(), onState = () => {}, bundled = bundledRoots(), fetchFn = download, unpackFn = extract, hashFn = sha256File, freeFn = freeBytes }) {
  const root = path.join(userData, 'voice');
  let worker = null, loaded = null, ready = null, seq = 0, idleTimer = null, loading = null;
  const pending = new Map();      // id -> { resolve, reject, at }
  let downloading = null;         // { got, total, voice, abort }

  // No choice made, or a saved choice this version no longer has: the default voice once its
  // model is on this computer, the system voice before.
  function voiceName() { const s = settings.get(); if (s && (s.voice === 'system' || VOICES[s.voice])) return s.voice; return installed(VOICES[DEFAULT_VOICE]) ? DEFAULT_VOICE : 'system'; }
  function wanted() { return VOICES[voiceName()] || null; }
  // The bundled copy when it is there, else a downloaded one in the profile.
  function modelDir(v) {
    const m = MODELS[v.model];
    for (const r of bundled || []) { const d = path.join(r, m.folder); if (hasModel(d, m)) return d; }
    return path.join(root, m.folder);
  }
  function installed(v) { return hasModel(modelDir(v), MODELS[v.model]); }

  // What would speak if the person said yes: their saved choice, else the default voice.
  function own() { const s = settings.get(); return VOICES[s && s.voice] || VOICES[DEFAULT_VOICE]; }

  // `own` is Pip's own voice whatever speaks now: whether it is here, how big, and the room for it.
  function status() {
    const v = wanted(), o = own(), s = settings.get(), here = installed(o);
    return {
      saved: (s && s.voice) || '',
      own: { installed: here, bytes: MODELS[o.model].bytes, need: spaceNeeded(MODELS[o.model]), free: here ? null : freeFn(root) },
      voice: voiceName(), label: v ? v.label : 'System voice', available: Object.keys(VOICES), defaultVoice: DEFAULT_VOICE,
      installed: v ? installed(v) : false, ready: Boolean(v && installed(v) && worker && loaded === v && ready && ready.ok),
      downloading: downloading ? { got: downloading.got, total: downloading.total } : null,
      modelBytes: v ? MODELS[v.model].bytes : 0,
    };
  }
  function announce() { try { onState(status()); } catch (_) { /* a listener, never a failure */ } }

  // The one-time download for the chosen voice. Resolves to status().
  async function install(name) {
    const v = VOICES[name || DEFAULT_VOICE];
    if (!v) throw new Error('unknown voice');
    if (installed(v)) return status();
    if (downloading) return status();
    const m = MODELS[v.model];
    checkSpace(spaceNeeded(m), freeFn(root), 'Pip\'s voice');
    fs.mkdirSync(root, { recursive: true });
    const archive = path.join(root, path.basename(m.url));
    const abort = new AbortController();
    downloading = { got: 0, total: m.bytes, voice: name || DEFAULT_VOICE, abort };
    announce();
    try {
      if (!fs.existsSync(archive)) {
        let last = 0;
        await fetchFn(m.url, archive, (got, total) => { downloading.got = got; if (total) downloading.total = total; if (now() - last > 500) { last = now(); announce(); } }, 0, { signal: abort.signal });
      }
      if (m.sha256) {
        const sum = await hashFn(archive);
        if (sum !== m.sha256) { fs.unlinkSync(archive); throw new Error('the downloaded voice did not match its expected hash; try again'); }
      }
      if (abort.signal.aborted) throw new Error('download stopped');
      // Unpacked beside its place and moved in whole, so one cut off half way never passes for installed.
      const half = path.join(root, 'unpacking');
      fs.rmSync(half, { recursive: true, force: true });
      try {
        await unpackFn(archive, half);
        fs.rmSync(path.join(root, m.folder), { recursive: true, force: true });
        fs.renameSync(path.join(half, m.folder), path.join(root, m.folder));
      } finally { fs.rmSync(half, { recursive: true, force: true }); }
      if (!installed(v)) throw new Error('the voice files are incomplete after extracting');
      try { fs.unlinkSync(archive); } catch (_) { /* keep going */ }
      log('voice installed: ' + v.label);
    } catch (e) {
      if (!abort.signal.aborted) throw e;
      dropParts();
      log('voice download stopped');
    } finally { downloading = null; announce(); }
    return status();
  }

  // The person chose the computer's own voice instead: end a download and give back what it took.
  function cancel() { if (downloading) downloading.abort.abort(); else dropParts(); }
  function dropParts() {
    for (const m of Object.values(MODELS)) for (const end of ['', '.part']) { try { fs.unlinkSync(path.join(root, path.basename(m.url) + end)); } catch (_) { /* not there */ } }
  }

  function ensureWorker() {
    const v = wanted();
    if (!v || !installed(v)) return null;
    // Another voice was chosen since this one was loaded: let it go and load the new one.
    if (worker && loaded !== v) { dropPending(); letGo(); }
    if (worker) return loading || Promise.resolve(worker);
    const env = { ...process.env, ELECTRON_RUN_AS_NODE: '1' };
    const w = spawnFn(executable, [path.join(__dirname, 'engine-worker.js')], { env, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], serialization: 'advanced' });
    worker = w; ready = null; loaded = v;
    loading = new Promise((resolve, reject) => {
      const t0 = now();
      // A worker that was let go (a swap, close) reports its exit late: by then the lines
      // waiting belong to the next one.
      const fail = (e) => { if (worker === w) { worker = null; ready = null; loading = null; for (const p of pending.values()) p.reject(e); pending.clear(); announce(); } reject(e); };
      w.on('error', (e) => fail(e));
      w.on('exit', () => fail(new Error('voice worker exited')));
      w.on('message', (m) => {
        if (!m) return;
        if (m.type === 'hello') { w.send({ type: 'load', engine: MODELS[v.model].engine, dir: modelDir(v), speaker: v.speaker, steps: v.steps, threads: 4 }); return; }
        if (m.type === 'ready') { ready = { ok: true, sampleRate: m.sampleRate, ms: m.ms }; loading = null; log('voice ready in ' + (now() - t0) + 'ms (' + m.model + ')'); announce(); resolve(w); return; }
        if (m.type === 'audio') { const p = pending.get(m.id); if (p) { pending.delete(m.id); p.resolve({ sampleRate: m.sampleRate, pcm: Buffer.from(m.pcm), ms: m.ms, secs: m.secs }); } touch(); return; }
        if (m.type === 'error') { const p = m.id != null ? pending.get(m.id) : null; if (p) { pending.delete(m.id); p.reject(new Error(m.message)); } else if (!ready) fail(new Error(m.message)); else log('voice: ' + m.message); }
      });
    });
    return loading;
  }

  function touch() { clearTimeout(idleTimer); idleTimer = setTimeout(() => { if (worker && !pending.size) { log('voice idle, unloading'); close(); } }, IDLE_UNLOAD_MS); if (idleTimer.unref) idleTimer.unref(); }

  // Warm the voice (load the model) ahead of the first line.
  // touch(): a voice loaded here and then not used (a typed ask, an answer that
  // is only shown) still unloads after its quiet time. Before 0.1.40 only a
  // spoken line started that clock, and the warm-up now runs on every ask.
  async function warm() { try { await ensureWorker(); touch(); } catch (e) { log('voice warm failed: ' + e.message); } }

  // One line -> { sampleRate, pcm (Int16 LE bytes), ms, secs }. Rejects when the
  // voice is off, not installed, or the line was cut off by stop().
  let stopSeq = 0;
  async function synth(text) {
    const v = wanted();
    if (!v) throw new Error('system voice');
    const gen = stopSeq;
    const w = await ensureWorker();
    if (!w) throw new Error('voice not installed');
    if (gen !== stopSeq) throw new Error('stopped');       // a stop() landed while the model was loading
    const id = ++seq;
    touch();
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject, at: now() });
      try { w.send({ type: 'say', id, text: String(text || ''), speed: v.speed }); } catch (e) { pending.delete(id); reject(e); }
    });
  }

  function dropPending() { for (const p of pending.values()) p.reject(new Error('stopped')); pending.clear(); }
  function letGo() { if (!worker) return; const w = worker; worker = null; ready = null; loading = null; try { w.kill(); } catch (_) { /* gone */ } }
  function stop() {
    stopSeq++;
    dropPending();
    if (worker) { try { worker.send({ type: 'stop' }); } catch (_) { /* gone */ } }
  }

  function close() { stop(); clearTimeout(idleTimer); letGo(); announce(); }

  // One instance is made before the sign-in window (to load the voice while the person signs in) and
  // handed to the companion, which sets its own listener here.
  function setOnState(fn) { onState = typeof fn === 'function' ? fn : () => {}; announce(); }
  return { status, install, cancel, warm, synth, stop, close, setOnState, modelDir: () => { const v = wanted(); return v ? modelDir(v) : ''; }, idle: () => !pending.size, VOICES, MODELS };
}

module.exports = { createVoice, bundledRoots, VOICES, MODELS, DEFAULT_VOICE, IDLE_UNLOAD_MS, sha256File, extract, tarAttempts, download, freeBytes, spaceNeeded, checkSpace };
