'use strict';
// A plain reference detector, bench-only: the same input form as measure.js
// (loudness frames, { frameMs }) so the scorer can run it side by side
// (`score-measure.js --ref`). It is here to check the bench's own plumbing and
// to show what a simple rule reaches on the same rounds; it is not app code.
//
// Rule: noise floor = 10th percentile of frame level in dB; speech = frames
// more than 12 dB above that floor (and above an absolute 60, about -55 dBFS);
// a run of non-speech of minPause or more between two speech frames is a pause;
// shorter gaps count as speaking time. quality 'noisy' when the loud frames
// (90th percentile) stand less than 15 dB above the floor.
function refMeasure(frames, { frameMs = 20, minPauseSec = 0.5 } = {}) {
  const dB = frames.map((v) => 20 * Math.log10(Math.max(v, 1)));
  const s = [...dB].sort((a, b) => a - b);
  const floor = s[Math.floor(s.length * 0.1)]; const loud = s[Math.floor(s.length * 0.9)];
  const th = Math.max(floor + 12, 20 * Math.log10(60));
  const on = dB.map((d) => d > th);
  const first = on.indexOf(true); const last = on.lastIndexOf(true);
  if (first < 0) return { speakSec: 0, pauses: 0, pauseSec: 0, longestPause: 0, quality: 'unknown' };
  const minRun = Math.round(minPauseSec * 1000 / frameMs);
  let pauses = 0, pauseFrames = 0, longest = 0, run = 0;
  for (let i = first; i <= last; i++) {
    if (!on[i]) { run++; continue; }
    if (run >= minRun) { pauses++; pauseFrames += run; longest = Math.max(longest, run); }
    run = 0;
  }
  const span = last - first + 1;
  return {
    speakSec: (span - pauseFrames) * frameMs / 1000, pauses, pauseSec: pauseFrames * frameMs / 1000,
    longestPause: longest * frameMs / 1000, quality: loud - floor < 15 ? 'noisy' : 'ok',
  };
}
module.exports = { measure: refMeasure };
