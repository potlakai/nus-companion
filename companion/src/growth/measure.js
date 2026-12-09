'use strict';
// Speaking time and pauses from loudness alone. No words, no model, no file.
//
// Input: one loudness value per frame (linear RMS on any scale: rms16 output
// on 0..32768, or 0..1 floats), in time order, frameMs apart.
//
// How it reads them:
//  1. Work in decibels relative to the round itself, so the mic gain and the
//     scale of the values do not matter.
//  2. The noise floor is a low percentile of the round, the speech level a
//     high one (both from the raw frames). Speech must stand at least
//     minRangeDb clear of the floor, else the round is 'noisy' (or 'unknown'
//     when there is nothing at all).
//  3. The frames are smoothed with a running median (smoothFrames), so music
//     beats, chatter and key clacks do not chop speech or fill pauses.
//  4. A smoothed frame is speech above an onset threshold and stays speech
//     down to a lower release threshold (hysteresis), both set between floor
//     and peak, and never more than peakRelDb under the speech level.
//  5. Bursts shorter than a click are dropped, gaps shorter than a pause are
//     bridged (the breaths and stops inside speech), and a lone short burst
//     left between two long silences is dropped as noise.
//  6. A pause is a silence of at least minPauseSec between two stretches of
//     speech. The lead-in before the first word and the tail after the last
//     are silence, not pauses. speakSec is first word to last word minus the
//     pauses.
//
// quality: 'ok' (speech clear of the floor), 'noisy' (it is not, or the round
// is full of sharp clicks such as typing: the numbers are returned but must
// not be drawn or fed into a trend), 'unknown' (no frames, or no speech).
//
// Tuned on coach-bench's 1,064 synthetic rounds (2026-12-07): rounds shown
// with a wrong number fell from 320 to 37; clean, light noise, other voices
// from the speakers and quiet or hot mics are all still measured.

const DEFAULTS = Object.freeze({
  frameMs: 20,
  minPauseSec: 0.5,     // silence this long or longer between words is a pause
  minBurstMs: 60,       // shorter loud runs are clicks, not speech
  minIsolatedMs: 200,   // a lone run this short between pauses is noise
  floorPct: 0.05,
  peakPct: 0.95,
  minRangeDb: 9,        // speech must stand this far above the floor
  minSeparationDb: 8,   // median speech frame over median silent frame
  maxRangeDb: 60,
  smoothFrames: 9,      // running median width (9 x 20 ms = 180 ms); 1 = off
  peakRelDb: 18,        // onset never more than this under the speech level
  clickMs: 40,          // a loud run this short is a click (typing)
  clickOverDb: 6,       // ...when it peaks this far over the onset level
  maxClicksPerMin: 5,   // more clicks a minute than this: 'noisy'
});
const MIN_PAUSE_SEC = DEFAULTS.minPauseSec;

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round(p * (sorted.length - 1))));
  return sorted[i];
}
function median(list) {
  if (!list.length) return 0;
  const s = list.slice().sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}
const round1 = (x) => Math.round(x * 10) / 10;
const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

function empty(quality, sec = 0) {
  return { speakSec: 0, pauses: 0, pauseSec: 0, longestPause: 0, quality, sec: round1(sec) };
}

// Runs of true in a boolean array: [[start, endExclusive], ...].
function runs(flags) {
  const out = [];
  let start = -1;
  for (let i = 0; i <= flags.length; i++) {
    const on = i < flags.length && flags[i];
    if (on && start < 0) start = i;
    if (!on && start >= 0) { out.push([start, i]); start = -1; }
  }
  return out;
}

// Running median over `width` frames (centred; shorter at the edges).
function smooth(list, width) {
  const w = Math.max(1, Math.floor(width));
  if (w <= 1) return list.slice();
  const half = w >> 1;
  const out = new Array(list.length);
  for (let i = 0; i < list.length; i++) {
    const win = list.slice(Math.max(0, i - half), i + half + 1).sort((a, b) => a - b);
    out[i] = win[win.length >> 1];
  }
  return out;
}

// Short sharp runs a minute, on the raw frames: keys and clicks rise and fall
// within clickMs, speech does not.
function clicksPerMin(raw, onDb, offDb, o) {
  const most = Math.max(1, Math.round(o.clickMs / o.frameMs));
  let on = false, len = 0, top = -Infinity, n = 0;
  for (let i = 0; i <= raw.length; i++) {
    on = i < raw.length && (on ? raw[i] >= offDb : raw[i] >= onDb);
    if (on) { len++; top = Math.max(top, raw[i]); continue; }
    if (len && len <= most && top >= onDb + o.clickOverDb) n++;
    len = 0; top = -Infinity;
  }
  return n / ((raw.length * o.frameMs) / 60000);
}

function measure(frames, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const list = Array.from(frames || [], Number).filter((x) => Number.isFinite(x) && x >= 0);
  const frameSec = o.frameMs / 1000;
  const sec = list.length * frameSec;
  if (!list.length) return empty('unknown');
  let peakLin = 0; for (const x of list) if (x > peakLin) peakLin = x;
  if (!(peakLin > 0)) return empty('unknown', sec);

  // Decibels against the loudest frame, clamped maxRangeDb down.
  const tiny = peakLin * Math.pow(10, -o.maxRangeDb / 20);
  const raw = list.map((x) => 20 * Math.log10(Math.max(x, tiny) / peakLin));
  const sorted = raw.slice().sort((a, b) => a - b);
  const floor = percentile(sorted, o.floorPct);
  const peak = percentile(sorted, o.peakPct);
  const range = peak - floor;
  const baseOn = floor + clamp(0.4 * range, 4, 18);
  const baseOff = floor + clamp(0.25 * range, 3, 12);
  const lift = Number.isFinite(o.peakRelDb) ? peak - o.peakRelDb : -Infinity;
  const onDb = Math.max(baseOn, lift);
  const offDb = Math.max(baseOff, lift - 6);
  const clicks = o.maxClicksPerMin > 0 && Number.isFinite(o.maxClicksPerMin)
    ? clicksPerMin(raw, baseOn, baseOff, o) : 0;

  // Hysteresis on the smoothed frames.
  const db = smooth(raw, o.smoothFrames);
  const speech = new Array(db.length).fill(false);
  let inSpeech = false;
  for (let i = 0; i < db.length; i++) {
    inSpeech = inSpeech ? db[i] >= offDb : db[i] >= onDb;
    speech[i] = inSpeech;
  }
  // Drop clicks.
  const minBurst = Math.max(1, Math.round(o.minBurstMs / o.frameMs));
  for (const [a, b] of runs(speech)) if (b - a < minBurst) for (let i = a; i < b; i++) speech[i] = false;
  // Bridge gaps shorter than a pause.
  const minPause = Math.max(1, Math.round(o.minPauseSec / frameSec));
  let segs = runs(speech);
  const merged = [];
  for (const s of segs) {
    const last = merged[merged.length - 1];
    if (last && s[0] - last[1] < minPause) last[1] = s[1];
    else merged.push([s[0], s[1]]);
  }
  // Drop lone short bursts (a cough, a keyboard clack in a pause).
  const minIsolated = Math.max(1, Math.round(o.minIsolatedMs / o.frameMs));
  segs = merged.filter(([a, b]) => b - a >= minIsolated);
  if (!segs.length) return empty(range < o.minRangeDb ? 'noisy' : 'unknown', sec);

  const gaps = [];
  for (let i = 1; i < segs.length; i++) gaps.push((segs[i][0] - segs[i - 1][1]) * frameSec);
  const pauseSec = gaps.reduce((a, b) => a + b, 0);
  const span = (segs[segs.length - 1][1] - segs[0][0]) * frameSec;

  // Does speech stand clear of the floor (raw frames)?
  const inside = new Array(db.length).fill(false);
  for (const [a, b] of segs) for (let i = a; i < b; i++) inside[i] = true;
  const speechDb = [], quietDb = [];
  for (let i = 0; i < db.length; i++) {
    if (inside[i] && speech[i]) speechDb.push(raw[i]);
    else if (!inside[i]) quietDb.push(raw[i]);
  }
  const separation = quietDb.length ? median(speechDb) - median(quietDb) : range;
  const quality = range < o.minRangeDb || separation < o.minSeparationDb || clicks > o.maxClicksPerMin
    ? 'noisy' : 'ok';

  return {
    speakSec: round1(span - pauseSec),
    pauses: gaps.length,
    pauseSec: round1(pauseSec),
    longestPause: round1(gaps.length ? Math.max(...gaps) : 0),
    quality,
    sec: round1(sec),
  };
}

module.exports = { measure, DEFAULTS, MIN_PAUSE_SEC };
