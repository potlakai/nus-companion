'use strict';
// Bench-only: the real measure.js plus one proposed extra check, so the
// scorer can show what the change would do before anyone edits app code
// (`score-measure.js --variant`). Not app code.
//
// The check: keyboard typing reaches the frames as many short loud runs
// (single keystrokes) separated by short gaps, and measure.js bridges them
// into "speech". Speech, read with the same hysteresis, comes in longer runs.
// So: using measure.js's own thresholds, count loud runs shorter than
// SHORT_MS; when there are more than PER_MIN of them per minute of round, the
// round is marked 'noisy' (shown as "not measured, noisy room"), its numbers
// untouched. Optionally a stricter separation (SEP_DB) as well.
const path = require('path');
const real = require(path.join(__dirname, '..', '..', '..', 'src', 'growth', 'measure.js'));

function shortRunsPerMin(frames, o) {
  const list = Array.from(frames, Number).filter((x) => Number.isFinite(x) && x >= 0);
  const peakLin = Math.max(...list, 0); if (!(peakLin > 0)) return 0;
  const D = real.DEFAULTS; const maxRange = o.maxRangeDb || D.maxRangeDb;
  const tiny = peakLin * Math.pow(10, -maxRange / 20);
  const db = list.map((x) => 20 * Math.log10(Math.max(x, tiny) / peakLin));
  const s = db.slice().sort((a, b) => a - b); const pc = (p) => s[Math.min(s.length - 1, Math.max(0, Math.round(p * (s.length - 1))))];
  const floor = pc(D.floorPct), peak = pc(D.peakPct), range = peak - floor;
  const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
  const onDb = floor + clamp(0.4 * range, 4, 18), offDb = floor + clamp(0.25 * range, 3, 12);
  let inS = false, run = 0, short = 0; const shortFrames = Math.round(o.shortMs / o.frameMs);
  for (let i = 0; i <= db.length; i++) {
    const v = i < db.length && (inS ? db[i] >= offDb : db[i] >= onDb); inS = v;
    if (v) run++; else { if (run > 0 && run <= shortFrames) short++; run = 0; }
  }
  return short / (list.length * o.frameMs / 60000);
}

function measure(frames, options = {}) {
  const { shortMs = 120, perMin = 40, sepDb = null, ...rest } = options;
  const m = real.measure(frames, sepDb ? { ...rest, minSeparationDb: sepDb } : rest);
  const rate = shortRunsPerMin(frames, { frameMs: rest.frameMs || 20, shortMs, maxRangeDb: rest.maxRangeDb });
  return { ...m, shortRunsPerMin: Math.round(rate), quality: m.quality === 'ok' && rate > perMin ? 'noisy' : m.quality };
}
module.exports = { measure, shortRunsPerMin };
