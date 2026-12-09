'use strict';
// The two local speech models, called the way the app calls them.
//
// whisper:  src/stt-local.js transcribePcm() as it is (the resident
//           whisper-server, whisper-cli when that is not up). Never
//           companion/src/stt.js, which can fall back to cloud models.
// parakeet: companion/src/voice/parakeet-worker.js in its own process, loaded
//           from the installed Companion's model folder (lib.parakeetDir()).
//           Plain Node runs it; the app runs it under Electron's Node.
const path = require('path');
const { spawn } = require('child_process');
const L = require('./lib');

function whisper() {
  const stt = require(path.join(L.REPO, 'src', 'stt-local.js'));
  stt.init({ userData: L.ensureWork('userdata') });
  const st = stt.status();
  if (!st.available) throw new Error('local whisper not available: ' + JSON.stringify(st));
  return {
    name: 'whisper',
    warm: async () => { stt.warm(); await stt.transcribePcm(L.toPcm16(new Float32Array(L.RATE).map((_, i) => 0.05 * Math.sin(i / 5)))); },
    transcribe: async (pcm16) => { const r = await stt.transcribePcm(pcm16); return r.error ? { error: r.error, text: '' } : { text: r.text || '' }; },
    close: () => {},
  };
}

function parakeet({ threads = 4 } = {}) {
  const dir = L.parakeetDir();
  if (!dir) throw new Error('Parakeet is not installed in this PC\'s Companion profile');
  const w = spawn(process.execPath, [path.join(L.REPO, 'companion', 'src', 'voice', 'parakeet-worker.js')], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'], serialization: 'advanced' });
  let seq = 0; const waiting = new Map(); let ready;
  const loaded = new Promise((res, rej) => { ready = { res, rej }; });
  w.on('message', (m) => {
    if (!m) return;
    if (m.type === 'hello') w.send({ type: 'load', dir, threads });
    else if (m.type === 'ready') ready.res(m.ms);
    else if (m.type === 'text') { const p = waiting.get(m.id); if (p) { waiting.delete(m.id); p.res({ text: m.text, ms: m.ms }); } }
    else if (m.type === 'error') { const p = waiting.get(m.id); if (p) { waiting.delete(m.id); p.res({ error: m.message, text: '' }); } else ready.rej(new Error(m.message)); }
  });
  w.on('exit', () => { ready.rej(new Error('parakeet worker exited')); for (const p of waiting.values()) p.res({ error: 'exited', text: '' }); });
  return {
    name: 'parakeet', pid: w.pid,
    warm: () => loaded,
    transcribe: async (pcm16) => { await loaded; const id = ++seq; return new Promise((res) => { waiting.set(id, { res }); w.send({ type: 'decode', id, pcm: pcm16 }); }); },
    close: () => { try { w.kill(); } catch (_) { /* gone */ } },
  };
}

module.exports = { whisper, parakeet };
