'use strict';
// Step 1 of the coach bench: speech with exact truth, and noise beds.
//
//   node companion/test/bench/coach/make-clips.js            (both parts)
//   node companion/test/bench/coach/make-clips.js --speech   (voices only)
//   node companion/test/bench/coach/make-clips.js --noise    (noise beds only)
//   options: --voices 0,5,25 (speaker ids)  --threads 4
//
// Speech: each of the 28 English Kokoro speakers the Knot's voice model holds
// (the Knot itself is 25, bm_fable) says the phrases of one practice-style
// script, one phrase per synthesis call. Each phrase is trimmed to its sound
// (10 ms frames, edges at 2% of the phrase's loudest frame) and stored on its
// own, so the scorer can put silences of exactly known length between them:
// speaking time and pause count are then known exactly (see assemble() in
// clips.js). The longest gap inside each phrase is kept too, so the truth can
// say whether a phrase holds a stop that a detector might fairly call a pause.
//
// Noise beds (3 minutes each, 16 kHz mono), all from files already on this PC:
//   keyboard  uisfx typing/press samples from the real-sfx skill, sequenced
//             into typing bursts (a UI sound library, not a microphone recording
//             of a keyboard: the nearest local thing)
//   music     an instrumental track from the brag skill's music folder
//   babble    six other creators' reel soundtracks (tmp/growth-instagram) summed
//             at offsets: several people talking at once, some with music under
//   room      SYNTHESISED: no room tone recording exists on this PC. Brown noise
//             (low rumble), a 60 Hz hum with harmonics, and a band of fan hiss
//   appvoice  the Knot's own shipped lines (vendor/voice-lines, Fable), laid
//             over the start of each round and once in the middle
const fs = require('fs');
const path = require('path');
const L = require('./lib');

const SCRIPTS = [
  [
    'The main idea is simple.', 'We help students keep their notes in one place.', 'Right now they lose half of what they write down.',
    'Our app listens during class and makes a short summary.', 'Then it builds flash cards from that summary.', 'The first test was with twelve people.',
    'Nine of them used it again the next week.', 'That told us the habit sticks.', 'What we need now is a way to reach more schools.',
    'So the plan for this month is to visit three of them.', 'And to ask each teacher for one class to try it.', 'If that works, we grow from there.',
  ],
  [
    'Let me explain how the engine works.', 'It starts with a goal that you choose yourself.', 'Then it waits for a good moment in your day.',
    'When you are free, it offers a short practice.', 'You talk for a minute about something real.', 'It listens and measures how you spoke.',
    'After that it gives you one thing to try next time.', 'It remembers what you worked on.', 'And over a few weeks you can see the change.',
    'Nothing is stored that you did not agree to.', 'You can delete all of it whenever you want.', 'That is the whole loop.',
  ],
  [
    'My story starts in a small kitchen.', 'My grandmother cooked for twenty people every Sunday.', 'She never wrote a recipe down.',
    'When she got sick, we tried to remember them.', 'Most of them were already gone.', 'So I started recording her while she cooked.',
    'Every week she taught me one dish.', 'I wrote each step on a card.', 'Now there are forty cards in a box on my shelf.',
    'My cousins come over to cook from them.', 'That box is why I care about keeping memories.', 'And it is why I build what I build.',
  ],
  [
    'Here is why the project slipped by two weeks.', 'The design took longer than we planned.', 'We changed the layout three times after testing.',
    'Each change meant new screens for the team.', 'Then two people were out sick in the same week.', 'We did not move the deadline early enough.',
    'That was my mistake, and I own it.', 'Next time I will check the plan every Friday.', 'If something slips, I will say so that day.',
    'The new date is the twentieth.', 'We have a buffer of three days built in.', 'I am confident we will make it.',
  ],
];

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const has = (name) => process.argv.includes(name);
const doSpeech = has('--speech') || !has('--noise');
const doNoise = has('--noise') || !has('--speech');

function frames10(f32) { const fl = L.RATE / 100; const v = []; for (let i = 0; i + fl <= f32.length; i += fl) v.push(L.rms(f32, i, i + fl)); return v; }

function trimPhrase(f32) {
  const v = frames10(f32); const peak = Math.max(...v); const th = peak * 0.02;
  let a = v.findIndex((x) => x > th); let b = v.length - 1 - [...v].reverse().findIndex((x) => x > th);
  if (a < 0) return null;
  a = Math.max(0, a - 2); b = Math.min(v.length - 1, b + 2); // 20 ms of edge kept each side
  let longest = 0, run = 0;
  for (let i = a; i <= b; i++) { if (v[i] <= th) { run++; longest = Math.max(longest, run); } else run = 0; }
  const fl = L.RATE / 100;
  return { samples: f32.slice(a * fl, (b + 1) * fl), innerGapSec: longest / 100 };
}

function makeSpeech() {
  const ids = arg('--voices') ? arg('--voices').split(',').map(Number) : L.VOICES.map((v) => v.sid);
  const tts = L.loadKokoro({ threads: Number(arg('--threads', 4)) });
  const dir = L.ensureWork('speech');
  for (const sid of ids) {
    const voice = L.VOICES[sid];
    const out = path.join(dir, `v${String(sid).padStart(2, '0')}-${voice.name}`);
    if (fs.existsSync(out + '.json')) { console.log('have', voice.name); continue; }
    const script = SCRIPTS[sid % SCRIPTS.length];
    const t0 = Date.now(); const parts = []; const meta = [];
    for (const text of script) {
      const a = tts.generate({ text, sid, speed: 1.0, enableExternalBuffer: false });
      const s16 = L.resample(a.samples, a.sampleRate);
      const t = trimPhrase(s16);
      if (!t) throw new Error('silent phrase from ' + voice.name);
      meta.push({ text, sec: t.samples.length / L.RATE, innerGapSec: t.innerGapSec, start: parts.reduce((n, p) => n + p.length, 0) });
      parts.push(t.samples);
    }
    const all = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0; for (const p of parts) { all.set(p, o); o += p.length; }
    // One level for every voice: speech at -26 dBFS active RMS, a normal close mic.
    const g = L.fromDb(-26) / L.activeRms(all);
    for (let i = 0; i < all.length; i++) all[i] *= g;
    L.writeWav(out + '.wav', all);
    fs.writeFileSync(out + '.json', JSON.stringify({ sid, name: voice.name, script: sid % SCRIPTS.length, phrases: meta.map((m) => ({ ...m, start: m.start })) }, null, 1));
    const sec = all.length / L.RATE;
    console.log(`${voice.name}: ${meta.length} phrases, ${sec.toFixed(1)} s of speech, longest inner gap ${Math.max(...meta.map((m) => m.innerGapSec)).toFixed(2)} s, made in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  }
}

// Music and talking come from a local sound folder (the one that
// holds .agents/skills/brag/assets/music and tmp/growth-instagram), named by
// COACH_BENCH_SOURCES; or each folder on its own with COACH_BENCH_MUSIC_DIR and
// COACH_BENCH_BABBLE_DIR. No path is written here: this file sits under
// companion/, where the product's source is kept free of old names.
function sourceDir(own, ...under) {
  if (process.env[own]) return process.env[own];
  if (process.env.COACH_BENCH_SOURCES) return path.join(process.env.COACH_BENCH_SOURCES, ...under);
  throw new Error('set COACH_BENCH_SOURCES to the workspace folder that holds ' + path.join(...under) + ' (or ' + own + ')');
}
const SFX = path.join(process.env.USERPROFILE || 'C:\\Users\\prana', '.claude', 'skills', 'real-sfx', 'vendor', 'node_modules', 'uisfx', 'sounds');
const BED_SEC = 180;

function normalise(f32, rmsTarget = L.fromDb(-26)) { const r = L.rms(f32); const g = r > 0 ? rmsTarget / r : 0; for (let i = 0; i < f32.length; i++) f32[i] *= g; return f32; }
function loopTo(f32, n) { const out = new Float32Array(n); for (let i = 0; i < n; i++) out[i] = f32[i % f32.length]; return out; }

// keyboard2 is a held-out bed for checking a tuned measure: other packs, a
// faster typist, and every hit cut to 30 to 60 ms with a quick fade, nearer a
// real key than the library's 87 to 163 ms sounds.
function keyboardBed(rand, { packs = ['mechanical', 'soft', 'studio', 'minimal', 'organic'], fast = false } = {}) {
  const hits = [];
  for (const p of packs) for (const f of ['typing.mp3', 'press.mp3', 'select.mp3']) {
    const file = path.join(SFX, p, f); if (!fs.existsSync(file)) continue;
    let h = L.decode(file);
    if (fast) { const keep = Math.floor(L.RATE * (0.03 + rand() * 0.03)); h = h.slice(0, keep); for (let i = 0; i < h.length; i++) h[i] *= Math.exp(-4 * i / h.length); }
    hits.push(h);
  }
  if (!hits.length) throw new Error('no uisfx keystroke sounds found under ' + SFX);
  const n = BED_SEC * L.RATE; const out = new Float32Array(n);
  let t = 0.2;
  while (t < BED_SEC - 1) {
    const burst = 1.5 + rand() * 5; const end = Math.min(BED_SEC - 1, t + burst);
    while (t < end) {
      const word = 3 + Math.floor(rand() * 5);
      for (let k = 0; k < word && t < end; k++) {
        const h = hits[Math.floor(rand() * hits.length)]; const g = 0.5 + rand() * 0.5; const at = Math.floor(t * L.RATE);
        for (let i = 0; i < h.length && at + i < n; i++) out[at + i] += h[i] * g;
        t += fast ? 0.06 + rand() * 0.06 : 0.08 + rand() * 0.09;
      }
      t += 0.12 + rand() * 0.2;
    }
    t += 0.5 + rand() * 2.5; // the typist stops to think
  }
  return { f32: out, source: 'uisfx typing/press/select from ' + packs.join(', ') + ' (real-sfx skill), sequenced into bursts' + (fast ? ', hits cut to 30-60 ms, faster typist' : '') };
}

function musicBed(which = 0) {
  const dir = sourceDir('COACH_BENCH_MUSIC_DIR', '.agents', 'skills', 'brag', 'assets', 'music');
  const file = fs.readdirSync(dir).filter((f) => f.endsWith('.mp3')).sort()[which];
  return { f32: loopTo(L.decode(path.join(dir, file), { seconds: BED_SEC }), BED_SEC * L.RATE), source: 'brag skill music: ' + file };
}

function babbleBed() {
  const dir = sourceDir('COACH_BENCH_BABBLE_DIR', 'tmp', 'growth-instagram');
  const seen = new Set(); // analysis-X and deep-X are the same reel
  const files = fs.readdirSync(dir).filter((d) => { const id = d.replace(/^[a-z]+-/, ''); if (seen.has(id)) return false; seen.add(id); return true; })
    .map((d) => path.join(dir, d, 'audio.mp3')).filter((f) => fs.existsSync(f)).slice(0, 6);
  if (files.length < 2) throw new Error('not enough talking audio for babble');
  const n = BED_SEC * L.RATE; const out = new Float32Array(n);
  files.forEach((f, k) => {
    const s = normalise(L.decode(f)); const off = Math.floor((k * 7.3 * L.RATE) % s.length);
    for (let i = 0; i < n; i++) out[i] += s[(i + off) % s.length];
  });
  return { f32: out, source: files.length + ' reel soundtracks summed (tmp/growth-instagram/*/audio.mp3): ' + files.map((f) => path.basename(path.dirname(f))).join(', ') };
}

function roomBed(rand) {
  const n = BED_SEC * L.RATE; const out = new Float32Array(n);
  // Steady, like a real room: a low rumble (white noise through two 150 Hz
  // low-pass stages), fan hiss (white through a gentle low-pass) and mains hum.
  let r1 = 0, r2 = 0, lp = 0;
  for (let i = 0; i < n; i++) {
    const w = rand() * 2 - 1;
    r1 += 0.057 * (w - r1); r2 += 0.057 * (r1 - r2);
    lp += 0.25 * (w - lp);
    const t = i / L.RATE;
    const hum = 0.5 * Math.sin(2 * Math.PI * 60 * t) + 0.25 * Math.sin(2 * Math.PI * 120 * t) + 0.1 * Math.sin(2 * Math.PI * 180 * t);
    out[i] = 6 * r2 + 0.4 * lp + 0.03 * hum;
  }
  return { f32: out, source: 'SYNTHESISED (no room tone recording on this PC): 150 Hz low rumble, fan hiss, 60/120/180 Hz hum, steady' };
}

function appVoiceLines() {
  const dir = path.join(L.REPO, 'vendor', 'voice-lines');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.wav')).sort();
  const lines = files.map((f) => L.decode(path.join(dir, f))).filter((s) => s.length > L.RATE * 1.2);
  // Stored back to back with an index, so the mixer can lay whole lines.
  const idx = []; let total = 0; for (const s of lines) { idx.push({ start: total, len: s.length }); total += s.length; }
  const all = new Float32Array(total); for (let k = 0; k < lines.length; k++) all.set(lines[k], idx[k].start);
  return { f32: all, index: idx, source: lines.length + ' shipped Fable lines from vendor/voice-lines' };
}

function makeNoise() {
  const dir = L.ensureWork('noise'); const rand = L.rng(1207); const info = {};
  for (const [kind, fn] of [['keyboard', () => keyboardBed(rand)], ['music', musicBed], ['babble', babbleBed], ['room', () => roomBed(rand)], ['appvoice', appVoiceLines],
    // Held out (score-measure.js --holdout): never used to tune measure.js.
    ['keyboard2', () => keyboardBed(rand, { packs: ['scifi', 'glass', 'rubber', 'zen', 'dreamy', 'cinematic'], fast: true })], ['music2', () => musicBed(1)]]) {
    const r = fn();
    if (kind !== 'appvoice') normalise(r.f32);
    L.writeWav(path.join(dir, kind + '.wav'), r.f32);
    info[kind] = { source: r.source, sec: +(r.f32.length / L.RATE).toFixed(1), index: r.index || null };
    console.log(kind + ': ' + r.source);
  }
  fs.writeFileSync(path.join(dir, 'noise.json'), JSON.stringify(info, null, 1));
}

if (require.main === module) {
  if (doNoise) makeNoise();
  if (doSpeech) makeSpeech();
}
module.exports = { SCRIPTS };
