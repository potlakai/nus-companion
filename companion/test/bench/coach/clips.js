'use strict';
// Building test rounds from the stored phrases and noise beds (make-clips.js),
// in memory: nothing mixed is written to disk, so the bench stays small.
//
// assemble(): phrases with silences of exactly known length between them.
//   truth.speakSec  = the sum of the phrases' own lengths (what was spoken)
//   truth.gaps      = every silence between two phrases, in seconds
//   truth.pauses(minSec) = how many of those gaps are at least minSec long
// The lead-in before the first word and the tail after the last are silence
// but not pauses (nobody has started or everyone has stopped).
const fs = require('fs');
const path = require('path');
const L = require('./lib');

// Gaps between phrases. Short joins (a breath between sentences, never a pause
// under any sane rule) and real pauses well clear of the usual thresholds; the
// scorer reads measure.js's own minimum and refuses a gap set that sits within
// 0.15 s of it. Override with COACH_BENCH_GAPS="0.15,0.2,1,2".
const DEFAULT_GAPS = (process.env.COACH_BENCH_GAPS || '0.12,0.2,0.25,1.0,1.4,2.0,3.0').split(',').map(Number);

function voiceFiles() {
  const dir = path.join(L.WORK, 'speech');
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().map((f) => path.join(dir, f));
}

const cache = new Map();
function loadVoice(jsonFile) {
  if (cache.has(jsonFile)) return cache.get(jsonFile);
  const meta = JSON.parse(fs.readFileSync(jsonFile, 'utf8'));
  const all = L.decode(jsonFile.replace(/\.json$/, '.wav'));
  const phrases = meta.phrases.map((p) => all.slice(p.start, p.start + Math.round(p.sec * L.RATE)));
  const v = { ...meta, phrases };
  cache.set(jsonFile, v);
  return v;
}

function assemble(voice, { seed = 1, gaps = DEFAULT_GAPS, lead = 0.6, tail = 0.8, repeat = 1 } = {}) {
  const rand = L.rng(seed);
  const order = []; for (let r = 0; r < repeat; r++) for (let k = 0; k < voice.phrases.length; k++) order.push(k);
  const gapList = order.slice(1).map(() => gaps[Math.floor(rand() * gaps.length)]);
  const n = Math.round((lead + tail + gapList.reduce((a, b) => a + b, 0)) * L.RATE) + order.reduce((a, k) => a + voice.phrases[k].length, 0);
  const f32 = new Float32Array(n);
  let at = Math.round(lead * L.RATE); const spans = [];
  order.forEach((k, i) => {
    const p = voice.phrases[k];
    f32.set(p, at); spans.push([at / L.RATE, (at + p.length) / L.RATE]);
    at += p.length;
    if (i < gapList.length) at += Math.round(gapList[i] * L.RATE);
  });
  const speakSec = order.reduce((a, k) => a + voice.phrases[k].length, 0) / L.RATE;
  return {
    f32,
    truth: {
      sec: n / L.RATE, speakSec, gaps: gapList, spans, lead, tail,
      pauses: (minSec) => gapList.filter((g) => g >= minSec).length,
      pauseSec: (minSec) => gapList.filter((g) => g >= minSec).reduce((a, b) => a + b, 0),
      longestPause: Math.max(0, ...gapList),
      words: order.map((k) => voice.textOf(k)).join(' ').split(/\s+/).filter(Boolean).length,
      text: order.map((k) => voice.textOf(k)).join(' '),
    },
  };
}

// The voice with its phrase text attached (for word counts).
function voice(jsonFile) {
  const v = loadVoice(jsonFile);
  if (!v.textOf) v.textOf = (k) => v.phrasesMeta ? v.phrasesMeta[k].text : '';
  if (!v.phrasesMeta) { const meta = JSON.parse(fs.readFileSync(jsonFile, 'utf8')); v.phrasesMeta = meta.phrases; }
  return v;
}

let beds = null;
function noiseBeds() {
  if (beds) return beds;
  const dir = path.join(L.WORK, 'noise');
  const info = JSON.parse(fs.readFileSync(path.join(dir, 'noise.json'), 'utf8'));
  beds = {};
  for (const k of Object.keys(info)) beds[k] = { f32: L.decode(path.join(dir, k + '.wav')), ...info[k] };
  return beds;
}

const KINDS = ['keyboard', 'music', 'room', 'babble', 'appvoice'];
// Three levels: speech above the noise by 20 dB (light), 10 dB (medium), 3 dB (heavy).
const LEVELS = { light: 20, medium: 10, heavy: 3 };

// Speech + one kind of noise at `snrDb` below the speech's active level.
// appvoice lays whole Knot lines: one at the very start of the round (the
// prompt still being read as the person starts) and one somewhere in the middle.
function mix(speech, kind, snrDb, { seed = 1 } = {}) {
  const out = Float32Array.from(speech);
  // Every round, clean included, carries a microphone's own hiss at about
  // -66 dBFS: a real mic is never digitally silent between words.
  const hiss = L.rng(seed * 31 + 7); const hg = L.fromDb(-66) * Math.sqrt(3);
  for (let i = 0; i < out.length; i++) out[i] += (hiss() * 2 - 1) * hg;
  if (!kind || kind === 'clean') return out;
  const b = noiseBeds()[kind]; const rand = L.rng(seed * 7919 + kind.length);
  const speechLevel = L.activeRms(speech);
  if (kind === 'appvoice') {
    const idx = b.index; const pick = () => idx[Math.floor(rand() * idx.length)];
    const places = [0, Math.floor(out.length * (0.3 + rand() * 0.4))];
    for (const at of places) {
      const l = pick(); const line = b.f32.subarray(l.start, l.start + l.len);
      const g = speechLevel * L.fromDb(-snrDb) / L.activeRms(line);
      for (let i = 0; i < line.length && at + i < out.length; i++) out[at + i] += line[i] * g;
    }
    return out;
  }
  const off = Math.floor(rand() * (b.f32.length - 1));
  const g = speechLevel * L.fromDb(-snrDb) / L.rms(b.f32);
  for (let i = 0; i < out.length; i++) out[i] += b.f32[(off + i) % b.f32.length] * g;
  return out;
}

function gain(f32, dB) { const g = L.fromDb(dB); const o = new Float32Array(f32.length); for (let i = 0; i < f32.length; i++) o[i] = f32[i] * g; return o; }

module.exports = { DEFAULT_GAPS, voiceFiles, voice, assemble, mix, gain, noiseBeds, KINDS, LEVELS };
