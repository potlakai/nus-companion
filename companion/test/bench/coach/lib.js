'use strict';
// Shared helpers for the coach bench (run by hand, never by the suite).
// Everything generated goes under %TEMP%\coach-bench (WORK below), never the repo.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const REPO = path.resolve(__dirname, '..', '..', '..', '..');
const WORK = process.env.COACH_BENCH_DIR || path.join(os.tmpdir(), 'coach-bench');
const RATE = 16000;

function ensureWork(sub) { const d = sub ? path.join(WORK, sub) : WORK; fs.mkdirSync(d, { recursive: true }); return d; }

// Deterministic random numbers (mulberry32) so a rerun makes the same clips.
function rng(seed) {
  let a = seed >>> 0;
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

// Any audio file -> Float32Array mono 16 kHz, through ffmpeg (on PATH via winget).
function decode(file, { seconds } = {}) {
  const args = ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(RATE)];
  if (seconds) args.push('-t', String(seconds));
  args.push('-f', 'f32le', 'pipe:1');
  const r = spawnSync('ffmpeg', args, { maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error('ffmpeg could not read ' + file + ': ' + String(r.stderr).slice(0, 200));
  const b = r.stdout;
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
}

// Float32 at `from` Hz -> Float32 at 16 kHz, through ffmpeg (proper filter, not linear).
function resample(samples, from) {
  if (from === RATE) return Float32Array.from(samples);
  const input = Buffer.from(Float32Array.from(samples).buffer);
  const r = spawnSync('ffmpeg', ['-v', 'error', '-f', 'f32le', '-ar', String(from), '-ac', '1', '-i', 'pipe:0', '-ar', String(RATE), '-f', 'f32le', 'pipe:1'], { input, maxBuffer: 1 << 30 });
  if (r.status !== 0) throw new Error('ffmpeg resample failed');
  const b = r.stdout;
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
}

function writeF32(file, f32) { fs.writeFileSync(file, Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength)); }
function readF32(file) { const b = fs.readFileSync(file); return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); }

// Float32 [-1, 1] -> Int16 LE bytes, the form the talk-key path sends.
function toPcm16(f32) {
  const out = Buffer.alloc(f32.length * 2);
  for (let i = 0; i < f32.length; i++) { const v = Math.max(-1, Math.min(1, f32[i])); out.writeInt16LE(Math.round(v * 32767), i * 2); }
  return out;
}

function rms(f32, from = 0, to = f32.length) {
  let s = 0; const n = Math.max(1, to - from);
  for (let i = from; i < to; i++) s += f32[i] * f32[i];
  return Math.sqrt(s / n);
}

// RMS over the frames that carry speech (above 10% of the loudest 10 ms frame),
// so a level in dB means the same for a clip with many pauses as for one with few.
function activeRms(f32) {
  const fl = RATE / 100; const vals = [];
  for (let i = 0; i + fl <= f32.length; i += fl) vals.push(rms(f32, i, i + fl));
  const peak = Math.max(...vals, 1e-9);
  const act = vals.filter((v) => v > peak * 0.1);
  return Math.sqrt(act.reduce((a, v) => a + v * v, 0) / Math.max(1, act.length));
}

function db(x) { return 20 * Math.log10(Math.max(x, 1e-12)); }
function fromDb(d) { return Math.pow(10, d / 20); }

function wavHeader(dataBytes, rate = RATE) {
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + dataBytes, 4); h.write('WAVE', 8); h.write('fmt ', 12);
  h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22); h.writeUInt32LE(rate, 24);
  h.writeUInt32LE(rate * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write('data', 36); h.writeUInt32LE(dataBytes, 40);
  return h;
}
function writeWav(file, f32) { const pcm = toPcm16(f32); fs.writeFileSync(file, Buffer.concat([wavHeader(pcm.length), pcm])); }

// Kokoro through sherpa-onnx, the same engine and files the Knot speaks with
// (companion/src/voice/engine-worker.js), loaded straight from vendor/voice.
function loadKokoro({ threads = 4 } = {}) {
  const sherpa = require(path.join(REPO, 'node_modules', 'sherpa-onnx-node'));
  const dir = path.join(REPO, 'vendor', 'voice', 'kokoro-multi-lang-v1_0');
  const lexicon = ['lexicon-gb-en.txt', 'lexicon-us-en.txt'].map((f) => path.join(dir, f)).filter((f) => fs.existsSync(f)).join(',');
  const prevWrite = process.stderr.write;
  process.stderr.write = () => true; // the lexicon's "Duplicated word" chatter
  try {
    return new sherpa.OfflineTts({
      model: { kokoro: { model: path.join(dir, 'model.onnx'), voices: path.join(dir, 'voices.bin'), tokens: path.join(dir, 'tokens.txt'), dataDir: path.join(dir, 'espeak-ng-data'), lexicon, lang: 'en-us' }, numThreads: threads, debug: 0, provider: 'cpu' },
      maxNumSentences: 1,
    });
  } finally { process.stderr.write = prevWrite; }
}

// The English speakers in kokoro-multi-lang v1.0's voice table (0..27).
// 25 is bm_fable, the Knot's own voice.
const VOICES = [
  'af_alloy', 'af_aoede', 'af_bella', 'af_heart', 'af_jessica', 'af_kore', 'af_nicole', 'af_nova', 'af_river', 'af_sarah', 'af_sky',
  'am_adam', 'am_echo', 'am_eric', 'am_fenrir', 'am_liam', 'am_michael', 'am_onyx', 'am_puck', 'am_santa',
  'bf_alice', 'bf_emma', 'bf_isabella', 'bf_lily',
  'bm_daniel', 'bm_fable', 'bm_george', 'bm_lewis',
].map((name, sid) => ({ sid, name }));

// Parakeet v3 from this PC's installed Companion profile (not the repo: it is a
// one-time download the app keeps under userData\speech).
function parakeetDir() {
  const base = process.env.NUS_PARAKEET_DIR || path.join(process.env.APPDATA || '', 'Nus Companion', 'speech', 'sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8');
  return fs.existsSync(path.join(base, 'encoder.int8.onnx')) ? base : null;
}

module.exports = { REPO, WORK, RATE, ensureWork, rng, decode, resample, writeF32, readF32, toPcm16, rms, activeRms, db, fromDb, writeWav, loadKokoro, VOICES, parakeetDir };
