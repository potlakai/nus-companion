# Old tests on Just Click

Branch: `freebuff/fix-old-tests`, started from `just-click/make-it-ours` at `4610ecf`.
Run on Linux with Node v24.22.1 and `npm test`.

| | Tests | Pass | Fail | Cancelled | Skipped |
|---|---:|---:|---:|---:|---:|
| Before | 1812 | 1782 | 22 | 0 | 8 |
| After | 1820 | 1807 | 0 | 0 | 13 |

The test count is higher because one test file that crashed now loads its tests, and three
tests were split so the checks that can run here still run. Five checks now skip with a
reason: they need upstream files that are not in this repo.

Line numbers below refer to the base commit before the test edits.

## Real app bugs

None. The app was not changed. Every failure came from an old test, a test setup that
depended on local files, or a wrong test parameter.

## Why tests failed and what changed

1. `companion/test/knot-spec.test.js:11` read `docs/knot-playground.html` when the file
   loaded. That design file is not in this repo, so the whole file failed before any test
   ran. It now loads the file only if it is there. The two tests that compare with the
   playground skip with that reason. The other four tests run, including the state,
   gesture and helper checks.

2. `companion/test/listen-parakeet.test.js:32` used a fake resident whisper server but
   did not give `createListener` a `transcribe` stand-in. `findWhisper()` then found no
   whisper binary or model, and `push()` returned at `companion/src/reflex/listen.js:308`
   for every chunk. So all 16 tests got no finals or partials, and `answer` was never set
   in the new-press test. The rig now gives the listener a `transcribe` stand-in that
   fails if whisper-cli is called. The 16 tests pass.

3. `companion/test/parakeet.test.js:295` read `docs/release.md`, which is not in this
   repo. The test is split: the asar and THIRD-PARTY checks still run, and the release pin
   check skips with a reason.

4. `companion/test/parakeet.test.js:338` used `speechModel: null` for the dropped-connection
   retry case. With Parakeet not chosen, `autoInstall()` correctly does nothing (the
   earlier test in the same file checks this), so `tries` stayed 0 instead of 2. The case
   now uses the chosen default (`parakeet`). The test passes.

5. `companion/test/select-ask.test.js:69` read `src/main.js` (now `src/main-companion.js`)
   and matched the old single Claude pool/API-key code. The guide now asks through the
   person's chosen plan (`src/ai.js` -> `src/plans/`). The test now checks the current
   path: `GUIDE_FAST_MODEL = 'quick'`, `hooks.desktopComplete(...)` with system, image,
   onDelta and signal after the stop check, `ai.complete()` passing them to the plan,
   Claude's quick model and image block, and the locked CLI arguments.

6. `companion/test/tasks-ledger.test.js:119` read `scripts/bench/lib/session.cjs`, which is
   not in this repo. The bench-source checks moved to a separate test that skips with a
   reason. The median, Home and Activity checks still run.

7. `companion/test/tasks-retention.test.js:364` read `docs/tasks-core.md`, which is not in
   this repo. That check moved to a separate test that skips with a reason. The copy,
   label and main comment checks still run.

## Skips

The 8 skips that were already there keep their reasons (Windows only, Mac only, no
vendored whisper, no lag scripts, no installed model, and other platform/build checks).
The 5 new skips name the missing file in their reason: `docs/knot-playground.html` (two
tests), `docs/release.md`, `scripts/bench`, and `docs/tasks-core.md`. They run again if
those files are present.

## Not checked

Only Linux was run. No Mac or Windows machine was used.
