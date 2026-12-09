// Speaking time and pauses from loudness alone, with an honest quality flag.
// Synthetic rounds: speech with syllable dips over a noise floor, pauses of
// known length, the lead-in and tail never counted as pauses.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { measure, MIN_PAUSE_SEC, DEFAULTS } = require('../src/growth/measure');

function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }

// parts: [['speech', sec], ['gap', sec], ...]; floor and level in rms16 units.
function round(parts, { frameMs = 20, floor = 60, level = 3000, jitter = 0.5, seed = 7, dipEvery = 0.22, dipMs = 60 } = {}) {
  const rand = rng(seed);
  const frames = [];
  for (const [kind, sec] of parts) {
    const n = Math.round(sec * 1000 / frameMs);
    for (let i = 0; i < n; i++) {
      const noise = floor * (0.7 + 0.6 * rand());
      if (kind === 'speech') {
        // Short dips between syllables (stops, breaths), never a pause.
        const t = i * frameMs / 1000;
        const inDip = (t % dipEvery) < dipMs / 1000;
        frames.push(inDip ? noise * 2 : level * (1 - jitter / 2 + jitter * rand()) + noise);
      } else frames.push(noise);
    }
  }
  return frames;
}

test('exports its own pause minimum for the bench', () => {
  assert.equal(MIN_PAUSE_SEC, 0.5);
  assert.equal(DEFAULTS.frameMs, 20);
});

test('nothing, or silence only, is unknown with zeros', () => {
  assert.deepEqual(measure([]).quality, 'unknown');
  assert.equal(measure([]).speakSec, 0);
  assert.equal(measure(new Array(100).fill(0)).quality, 'unknown');
  assert.equal(measure(null).pauses, 0);
});

test('clean speech with three known pauses', () => {
  const frames = round([['gap', 0.6], ['speech', 8], ['gap', 1.0], ['speech', 6], ['gap', 2.0], ['speech', 5], ['gap', 1.4], ['speech', 4], ['gap', 0.8]]);
  const m = measure(frames, { frameMs: 20 });
  assert.equal(m.quality, 'ok');
  assert.equal(m.pauses, 3);
  assert.ok(Math.abs(m.speakSec - 23) / 23 < 0.15, 'speakSec ' + m.speakSec);
  assert.ok(Math.abs(m.pauseSec - 4.4) < 0.4, 'pauseSec ' + m.pauseSec);
  assert.ok(Math.abs(m.longestPause - 2.0) < 0.2, 'longest ' + m.longestPause);
});

test('short joins between sentences are not pauses', () => {
  const frames = round([['gap', 0.5], ['speech', 3], ['gap', 0.2], ['speech', 3], ['gap', 0.25], ['speech', 3], ['gap', 0.12], ['speech', 3], ['gap', 0.5]]);
  const m = measure(frames);
  assert.equal(m.pauses, 0);
  assert.ok(Math.abs(m.speakSec - 12.6) < 1.5, 'speakSec ' + m.speakSec);
});

test('the scale of the values and the frame length do not matter', () => {
  const parts = [['gap', 0.5], ['speech', 5], ['gap', 1.2], ['speech', 5], ['gap', 0.5]];
  const a = measure(round(parts), { frameMs: 20 });
  const scaled = round(parts).map((x) => x / 32768);
  const b = measure(scaled, { frameMs: 20 });
  assert.equal(a.pauses, b.pauses);
  assert.equal(a.speakSec, b.speakSec);
  const tenMs = measure(round(parts, { frameMs: 10 }), { frameMs: 10 });
  assert.equal(tenMs.pauses, 1);
  assert.ok(Math.abs(tenMs.speakSec - 10) < 1.5);
});

test('a keyboard click inside a pause does not split or fill it', () => {
  const frames = round([['gap', 0.5], ['speech', 4], ['gap', 1.5], ['speech', 4], ['gap', 0.5]]);
  // A 40 ms click in the middle of the pause.
  const mid = Math.round((0.5 + 4 + 0.75) / 0.02);
  frames[mid] = 2500; frames[mid + 1] = 2500;
  const m = measure(frames);
  assert.equal(m.pauses, 1);
  assert.ok(m.longestPause > 1.2);
});

// Sharp 20 to 40 ms clacks, loud as speech, at about `perMin` a minute.
function addTyping(frames, perMin, { seed = 11, level = 4000 } = {}) {
  const rand = rng(seed);
  const out = frames.slice();
  const every = Math.round(60 / perMin / 0.02);
  for (let i = 5; i < out.length - 2; i += Math.max(3, Math.round(every * (0.5 + rand())))) {
    out[i] = Math.max(out[i], level);
    if (rand() < 0.5) out[i + 1] = Math.max(out[i + 1], level * 0.8);
  }
  return out;
}

test('typing through the round is noisy, not a wrong number', () => {
  const frames = round([['gap', 0.6], ['speech', 8], ['gap', 1.0], ['speech', 6], ['gap', 2.0], ['speech', 5], ['gap', 0.8]]);
  assert.equal(measure(frames).quality, 'ok');
  assert.equal(measure(addTyping(frames, 120)).quality, 'noisy');
});

test('a few stray clicks in a minute leave the round measured', () => {
  const parts = [];
  // 7.92 s = 36 whole syllables of the generator, so no stub is left at the end.
  for (let i = 0; i < 6; i++) parts.push(['speech', 7.92], ['gap', 1.2]);
  const frames = round([['gap', 0.6], ...parts]);
  const mid = (sec) => Math.round(sec / 0.02);
  for (const s of [9.12, 27.36, 45.6]) frames[mid(s)] = 2500;  // three, inside pauses
  const m = measure(frames);
  assert.equal(m.quality, 'ok');
  assert.equal(m.pauses, 5);
});

test('smoothing can be turned off and the plain reading still works', () => {
  const frames = round([['gap', 0.6], ['speech', 8], ['gap', 1.0], ['speech', 6], ['gap', 0.8]]);
  const m = measure(frames, { smoothFrames: 1, peakRelDb: null, maxClicksPerMin: Infinity });
  assert.equal(m.quality, 'ok');
  assert.equal(m.pauses, 1);
  assert.equal(DEFAULTS.smoothFrames, 9);
});

test('speech that does not stand clear of the floor is noisy', () => {
  const frames = round([['gap', 0.5], ['speech', 5], ['gap', 1.2], ['speech', 5], ['gap', 0.5]], { floor: 1500, level: 900, jitter: 0.9 });
  assert.equal(measure(frames).quality, 'noisy');
});

test('a steady noise bed with no speech is not called ok', () => {
  const rand = rng(3);
  const frames = Array.from({ length: 500 }, () => 800 * (0.8 + 0.4 * rand()));
  assert.notEqual(measure(frames).quality, 'ok');
});

test('the lead-in and the tail are silence, not pauses', () => {
  const frames = round([['gap', 3], ['speech', 6], ['gap', 4]]);
  const m = measure(frames);
  assert.equal(m.pauses, 0);
  assert.equal(m.pauseSec, 0);
  assert.ok(Math.abs(m.speakSec - 6) < 1);
  assert.equal(m.sec, 13);
});

test('a ten minute round is measured quickly', () => {
  const parts = [];
  for (let i = 0; i < 60; i++) parts.push(['speech', 8], ['gap', i % 3 === 0 ? 1.2 : 0.2]);
  const frames = round(parts);
  const t0 = process.hrtime.bigint();
  const m = measure(frames);
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 500, 'took ' + ms + ' ms');
  assert.equal(m.pauses, 20);
});
