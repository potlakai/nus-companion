# Coach bench (run by hand)

Checks the speech measures and the local speech models for the 0.1.43 coach.
Nothing here is a suite test: no file is named `*.test.js`, and none of it runs
in `npm test`. Results go in a results file kept with the project papers
(the papers folder outside the repo).

Everything generated goes under `%TEMP%\coach-bench` (set `COACH_BENCH_DIR` to
move it): about 50 MB of speech and noise, plus result JSON. Nothing mixed is
written to disk; rounds are built in memory. Delete the folder when done:

```powershell
Remove-Item -Recurse -Force "$env:TEMP\coach-bench"
```

Music and talking for the noise beds come from a local sound folder
(the one holding `.agents/skills/brag/assets/music` and `tmp/growth-instagram`):
set `COACH_BENCH_SOURCES` to it before `make-clips.js` (or point
`COACH_BENCH_MUSIC_DIR` and `COACH_BENCH_BABBLE_DIR` at the two folders). The
exact path is in the results file.

Needs: Node, `ffmpeg` on the PATH, the repo's `node_modules` and `vendor`
(Kokoro voice, whisper), and for Parakeet the model the installed Companion keeps
in `%APPDATA%\Nus Companion\speech` (or `NUS_PARAKEET_DIR`). Downloads nothing.
Run one heavy step at a time (1, 3, 4 use the CPU hard).

| File | What it is |
|---|---|
| `make-clips.js` | Step 1. The 28 English Kokoro speakers (the Knot is 25, bm_fable) each say one of four scripts, one phrase at a time; phrases are trimmed and stored. Noise beds from files already on this PC (sources printed and kept in `noise\noise.json`). About 8 minutes. |
| `clips.js` | Builds rounds with silences of exactly known length between phrases (the truth), adds a mic's own hiss, mixes noise at 20, 10 and 3 dB below the speech. |
| `score-measure.js` | Step 2. Scores `companion/src/growth/measure.js` per condition against the pass bar. Seconds. |
| `variant-measure.js` | Bench-only: the real `measure.js` plus a proposed click check, for `score-measure.js --variant`. Not app code. |
| `ref-measure.js` | Bench-only plain reference detector (`--ref`), used to check the bench's own plumbing. |
| `load-run.js` | Step 3. A 10 minute practice through the local speech model in pieces under 25 s, in real time, with CPU and memory sampled (`scripts/bench/ps/sampler.ps1`). 10 minutes per run. |
| `filler-check.js` | Step 4. What Whisper and Parakeet write for "um" and "uh". About 3 minutes. |
| `engines.js`, `lib.js` | Whisper through `src/stt-local.js` (never `companion/src/stt.js`, which can go to the cloud); Parakeet through `companion/src/voice/parakeet-worker.js`; shared helpers. |

## Commands

From the repo root:

```powershell
node companion/test/bench/coach/make-clips.js
```

```powershell
node companion/test/bench/coach/score-measure.js
```

```powershell
node companion/test/bench/coach/score-measure.js --variant --opt "perMin=20,sepDb=12"
```

```powershell
node companion/test/bench/coach/load-run.js
```

```powershell
node companion/test/bench/coach/load-run.js --cores 2
```

```powershell
node companion/test/bench/coach/load-run.js --engine parakeet
```

```powershell
node companion/test/bench/coach/filler-check.js
```

Useful options: `score-measure.js --holdout` (rounds and sounds measure.js was not tuned on: new pause patterns, keyboard2 and music2 beds, 15 and 6 dB); `score-measure.js --seeds 2 --voices 0,25 --opt minSeparationDb=12 --brief --words`;
`load-run.js --minutes 10 --piece 20 --label name`; `make-clips.js --speech|--noise --voices 25`.

## Rules the bench uses

- Truth: speaking time is the sum of the phrases' own lengths; a pause is a
  silence between two phrases of at least `measure.js`'s `MIN_PAUSE_SEC` (0.5 s).
  Lead-in and tail are not pauses. Gaps used: 0.12, 0.2, 0.25 (joins) and 1.0,
  1.4, 2.0, 3.0 s (pauses); the scorer refuses a gap within 0.15 s of the threshold.
  The longest stop inside any one phrase is 0.18 s, so no phrase hides a pause.
- Pass bar : speaking time within 15% of truth; pause count
  within one per 30 s of round. A condition passes a measure when 90% of its
  rounds marked `ok` are inside the bar. Rounds `measure.js` marks `noisy` are
  hidden by the app, so they are counted apart: "shown wrong" is a round marked
  `ok` and outside the bar, the number that matters.
- Frames are Int16-scale RMS per 20 ms (as `wav.rms16`), the form the header of
  `measure.js` asks for.
