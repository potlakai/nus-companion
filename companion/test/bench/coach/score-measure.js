'use strict';
// Step 2: score companion/src/growth/measure.js against rounds of known truth.
//
//   node companion/test/bench/coach/score-measure.js            (every voice, every condition)
//   options: --voices 0,25  --seeds 2  --frame-ms 20  --min-pause 0.5  --words (also whisper word counts, a subset)
//
// For each voice and seed a round is assembled (clips.assemble: phrases with
// silences of known length), then played through each condition: clean; each
// noise kind (keyboard, music, room, babble, the Knot's own voice) at three
// levels (speech above noise by 20, 10 and 3 dB); a quiet mic (-14 dB) and a
// hot mic (+10 dB). Loudness frames are made the way the talk-key path would
// (Int16 RMS per frame, as wav.rms16) and handed to measure().
//
// Pass bar: speaking time within 15% of truth;
// pause count within one per 30 seconds of round. A condition passes a measure
// when at least 90% of its rounds are inside the bar. Rounds that measure.js
// itself flags `noisy` are counted apart: the app shows "not measured, noisy
// room" for them, so they do not need to be right, but they are not a pass
// either if the flag fires on a clean round. Writes %TEMP%\coach-bench\score.json.
const fs = require('fs');
const path = require('path');
const L = require('./lib');
const C = require('./clips');

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
// --opt minSeparationDb=12,minBurstMs=100 : passed to measure() to try other settings.
const OPTS = Object.fromEntries(String(arg('--opt', '')).split(',').filter(Boolean).map((kv) => { const [k, v] = kv.split('='); return [k, Number(v)]; }));
// --measure FILE scores another copy (an older version, say) in place of the app's.
const MEASURE = arg('--measure', null) ? path.resolve(arg('--measure')) : path.join(L.REPO, 'companion', 'src', 'growth', 'measure.js');

function loadMeasure() {
  if (process.argv.includes('--ref')) { const R = require('./ref-measure'); return { M: {}, fn: (f, o) => R.measure(f, { ...o, minPauseSec: Number(arg('--min-pause', 0.5)) }) }; }
  if (process.argv.includes('--variant')) { const V = require('./variant-measure'); return { M: require(MEASURE), fn: V.measure }; }
  if (!fs.existsSync(MEASURE)) throw new Error('measure.js is not there yet: ' + MEASURE);
  const M = require(MEASURE);
  const fn = typeof M === 'function' ? M : (M.measure || M.default);
  if (typeof fn !== 'function') throw new Error('measure.js exports no measure function');
  return { M, fn };
}

// Int16-scale RMS per frame (wav.rms16 over frameMs of samples).
function framesOf(f32, frameMs) {
  const n = Math.round(L.RATE * frameMs / 1000); const out = [];
  for (let i = 0; i + n <= f32.length; i += n) {
    let s = 0; for (let k = i; k < i + n; k++) { const v = Math.round(Math.max(-1, Math.min(1, f32[k])) * 32767); s += v * v; }
    out.push(Math.sqrt(s / n));
  }
  return out;
}

// --holdout: rounds and sounds measure.js was never tuned on. New pause
// patterns (seeds 3 and up), the held-out keyboard2 and music2 beds, and noise
// levels between the tuned ones (speech above noise by 15 and 6 dB).
const HOLDOUT = process.argv.includes('--holdout');
function conditions() {
  if (HOLDOUT) {
    const list = [{ id: 'clean', kind: 'clean', level: '-', snr: null, gain: 0 }];
    for (const kind of ['keyboard2', 'music2', 'babble', 'room', 'appvoice']) for (const snr of [15, 6]) list.push({ id: `${kind}-${snr}dB`, kind, level: snr + ' dB', snr, gain: 0 });
    list.push({ id: 'quiet-mic-music2', kind: 'music2', level: 'mic -14 dB, music 15 dB', snr: 15, gain: -14 });
    return list;
  }
  const list = [{ id: 'clean', kind: 'clean', level: '-', snr: null, gain: 0 }];
  for (const kind of C.KINDS) for (const [level, snr] of Object.entries(C.LEVELS)) list.push({ id: `${kind}-${level}`, kind, level, snr, gain: 0 });
  list.push({ id: 'quiet-mic', kind: 'clean', level: 'mic -14 dB', snr: null, gain: -14 });
  list.push({ id: 'quiet-mic-room', kind: 'room', level: 'mic -14 dB, room medium', snr: 10, gain: -14 });
  list.push({ id: 'hot-mic', kind: 'clean', level: 'mic +10 dB', snr: null, gain: 10 });
  return list;
}

function pct(n, d) { return d ? Math.round(100 * n / d) : null; }
function mean(xs) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; }
function median(xs) { if (!xs.length) return null; const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; }

async function main() {
  const { M, fn } = loadMeasure();
  const frameMs = Number(arg('--frame-ms', (M.DEFAULTS && M.DEFAULTS.frameMs) || M.FRAME_MS || 20));
  const minPause = Number(arg('--min-pause', (M.MIN_PAUSE_MS || M.PAUSE_MS || 0) / 1000 || (M.MIN_PAUSE_SEC || 0) || 0.5));
  const near = C.DEFAULT_GAPS.filter((g) => Math.abs(g - minPause) < 0.15);
  if (near.length) throw new Error(`gap set ${C.DEFAULT_GAPS} has gaps within 0.15 s of the ${minPause} s pause threshold; set COACH_BENCH_GAPS`);
  const seeds = Number(arg('--seeds', 2));
  const files = C.voiceFiles().filter((f) => !arg('--voices') || arg('--voices').split(',').map(Number).includes(JSON.parse(fs.readFileSync(f, 'utf8')).sid));
  if (!files.length) throw new Error('no speech: run make-clips.js first');
  const conds = conditions();
  const rows = [];
  for (const f of files) {
    const v = C.voice(f);
    for (let s = HOLDOUT ? 3 : 1; s <= (HOLDOUT ? 2 : 0) + seeds; s++) {
      const a = C.assemble(v, { seed: v.sid * 100 + s });
      for (const c of conds) {
        let audio = C.mix(a.f32, c.kind === 'clean' ? null : c.kind, c.snr, { seed: v.sid * 100 + s });
        if (c.gain) audio = C.gain(audio, c.gain);
        const frames = framesOf(audio, frameMs);
        const m = fn(frames, { frameMs, ...OPTS });
        const t = a.truth; const allowed = t.sec / 30;
        const truthPauses = t.pauses(minPause);
        rows.push({
          voice: v.name, seed: s, cond: c.id, sec: +t.sec.toFixed(2),
          truth: { speakSec: +t.speakSec.toFixed(2), pauses: truthPauses, pauseSec: +t.pauseSec(minPause).toFixed(2), longestPause: t.longestPause },
          got: { speakSec: m.speakSec, pauses: m.pauses, pauseSec: m.pauseSec, longestPause: m.longestPause, quality: m.quality },
          speakErrPct: +(100 * (m.speakSec - t.speakSec) / t.speakSec).toFixed(1),
          pauseErr: m.pauses - truthPauses, pauseAllowed: +allowed.toFixed(2),
          speakOk: Math.abs(m.speakSec - t.speakSec) <= 0.15 * t.speakSec,
          pausesOk: Math.abs(m.pauses - truthPauses) <= allowed,
          pauseSecErr: m.pauseSec != null ? +(m.pauseSec - t.pauseSec(minPause)).toFixed(2) : null,
          longestErr: m.longestPause != null ? +(m.longestPause - t.longestPause).toFixed(2) : null,
        });
      }
    }
  }
  const summary = conds.map((c) => {
    const rs = rows.filter((r) => r.cond === c.id); const ok = rs.filter((r) => r.got.quality !== 'noisy');
    return {
      cond: c.id, kind: c.kind, level: c.level, snr: c.snr, gain: c.gain, rounds: rs.length, flaggedNoisy: rs.length - ok.length,
      shownWrong: ok.filter((r) => !r.speakOk || !r.pausesOk).length,
      speak: { inBarPct: pct(ok.filter((r) => r.speakOk).length, ok.length), medianErrPct: median(ok.map((r) => r.speakErrPct)), worstErrPct: ok.length ? Math.max(...ok.map((r) => Math.abs(r.speakErrPct))) : null },
      pauses: { inBarPct: pct(ok.filter((r) => r.pausesOk).length, ok.length), meanErr: ok.length ? +mean(ok.map((r) => r.pauseErr)).toFixed(2) : null, worstErr: ok.length ? Math.max(...ok.map((r) => Math.abs(r.pauseErr))) : null },
      pauseSec: { meanErr: ok.length ? +mean(ok.map((r) => r.pauseSecErr ?? 0)).toFixed(2) : null },
      longestPause: { meanErr: ok.length ? +mean(ok.map((r) => r.longestErr ?? 0)).toFixed(2) : null },
      speakPass: ok.length ? ok.filter((r) => r.speakOk).length / ok.length >= 0.9 : null,
      pausesPass: ok.length ? ok.filter((r) => r.pausesOk).length / ok.length >= 0.9 : null,
    };
  });
  // Two totals that matter for the app: a round marked ok whose numbers are
  // outside the bar is drawn wrong; a round marked noisy where the sound was
  // easy (clean, mic level, light noise) is hidden for nothing.
  const easy = (c) => c.kind === 'clean' || (c.snr != null && c.snr >= 15 && !c.gain);
  const totals = {
    shownWrong: summary.reduce((a, s) => a + s.shownWrong, 0), rounds: rows.length,
    hiddenEasy: summary.filter(easy).reduce((a, s) => a + s.flaggedNoisy, 0), easyRounds: summary.filter(easy).reduce((a, s) => a + s.rounds, 0),
    speakPassConds: summary.filter((s) => s.speakPass).length, pausePassConds: summary.filter((s) => s.pausesPass).length, conds: summary.length,
  };
  const out = { at: new Date().toISOString(), opts: OPTS, totals, frameMs, minPause, gaps: C.DEFAULT_GAPS, voices: files.length, seeds, summary, rows };
  if (process.argv.includes('--words')) out.words = await words(files, conds);
  fs.writeFileSync(path.join(L.ensureWork(), arg('--out', process.argv.includes('--ref') ? 'score-ref.json' : 'score.json')), JSON.stringify(out, null, 1));
  if (process.argv.includes('--brief')) { console.log(JSON.stringify(OPTS), JSON.stringify(totals), summary.map((s) => s.cond + ':' + s.flaggedNoisy + '/' + s.shownWrong).join(' ')); process.exit(0); }
  console.log(`frameMs ${frameMs}, pause = silence of ${minPause} s or more, ${files.length} voices x ${seeds} rounds per condition`);
  console.log('condition              rounds noisy wrong | speak in-bar median worst | pauses in-bar meanErr worst | pauseSec err | longest err');
  for (const s of summary) {
    console.log(`${s.cond.padEnd(22)} ${String(s.rounds).padStart(5)} ${String(s.flaggedNoisy).padStart(5)} ${String(s.shownWrong).padStart(5)} | ${String(s.speak.inBarPct).padStart(5)}% ${String(s.speak.medianErrPct).padStart(6)}% ${String(s.speak.worstErrPct).padStart(5)}% ${s.speakPass ? 'PASS' : s.speakPass === null ? '  - ' : 'FAIL'} | ${String(s.pauses.inBarPct).padStart(5)}% ${String(s.pauses.meanErr).padStart(6)} ${String(s.pauses.worstErr).padStart(4)} ${s.pausesPass ? 'PASS' : s.pausesPass === null ? '  - ' : 'FAIL'} | ${String(s.pauseSec.meanErr).padStart(6)} | ${String(s.longestPause.meanErr).padStart(6)}`);
  }
  if (out.words) console.log('\nwords (whisper count vs script):', JSON.stringify(out.words, null, 1));
  process.exit(0);
}

// Words and pace need a transcript: whisper through stt-local on a subset
// (4 voices, one round each) in the clean and medium-level conditions. The
// round is cut into pieces under 25 s at its silences, as the coach would.
async function words(files, conds) {
  const E = require('./engines');
  const eng = E.whisper(); await eng.warm();
  const pick = files.filter((_, i) => i % Math.ceil(files.length / 4) === 0).slice(0, 4);
  const res = {};
  for (const c of conds.filter((x) => x.level === 'medium' || x.id === 'clean' || x.id === 'quiet-mic')) {
    const errs = [];
    for (const f of pick) {
      const v = C.voice(f); const a = C.assemble(v, { seed: v.sid * 100 + 1 });
      let audio = C.mix(a.f32, c.kind === 'clean' ? null : c.kind, c.snr, { seed: v.sid * 100 + 1 }); if (c.gain) audio = C.gain(audio, c.gain);
      const sp = a.truth.spans; const cuts = [0];
      for (let j = 1; j < sp.length; j++) if (sp[j][1] - cuts[cuts.length - 1] / L.RATE > 24) cuts.push(Math.floor((sp[j - 1][1] + sp[j][0]) / 2 * L.RATE));
      cuts.push(audio.length);
      let got = 0;
      for (let j = 1; j < cuts.length; j++) {
        const r = await eng.transcribe(L.toPcm16(audio.subarray(cuts[j - 1], cuts[j])));
        got += String(r.text).split(/\s+/).filter((w) => /[a-z0-9]/i.test(w)).length;
      }
      errs.push(100 * (got - a.truth.words) / a.truth.words);
    }
    res[c.id] = { meanErrPct: +mean(errs).toFixed(1), worstErrPct: +Math.max(...errs.map(Math.abs)).toFixed(1), inBar15: errs.filter((e) => Math.abs(e) <= 15).length + '/' + errs.length };
  }
  eng.close();
  return res;
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
