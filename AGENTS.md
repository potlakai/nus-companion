# Working on Just Click

- Names: people see **Just Click** (the app) and **Pip** (the character). "Just Click AI Companion" is only for
  technical spots: the package name and the data folder. Internal names from the original (`nus`, `knot`) may
  stay in code and comments, never in words a person reads.
- Answers go through one door, `src/ai.js`, which runs a tool the person already has: Claude Code, ChatGPT Codex
  or OpenCode (`src/plans/`). No API keys, no accounts, no usage counting, and no server of ours or of the original's.
- Each tool may only send words back: no tools, no commands, none of the person's own tool setup. Codex must confirm
  its isolated mode or it is refused; OpenCode runs in a home folder of the app's own. Never switch plans for the person.
- The one exception is a lookup (`src/plans/lookup.js`): a separate process that gets a few search words, never the screen, files
  or notes, and can only search the web. `companion/src/lookup.js` asks for it in the middle of an answer. Never pass `lookup` where the
  reply can act (Hands) or where the prompt holds a page, a file or notes. A page is opened only if the search returned that address.
  A new Codex version or model is used for lookups only after `node scripts/check-codex-lookup.js <codex> [model]` passes.
- Adding a tool: a file in `src/plans/`, its entry in `catalog.js`, its line in `src/ai.js`, and a stand-in in
  `companion/test/plans-contract.test.js`, which runs every feature's prompt and reply through it.
- That AI can be wrong is said once, on the setup tour's plan card (`tour.js`). Do not repeat it by answers or say it aloud.
- OpenCode offers the model its tools, and the app says no to each request (`src/plans/opencode-api.js` says why). Never answer one with yes. A new OpenCode version is used only after `node scripts/check-opencode-lock.js <opencode>` passes; `node scripts/check-opencode.js` asks a real free model.
- The free option is hidden (`freeOption()` in `src/ai.js`) until OpenCode agrees that this app may use its free models. Do not offer it anywhere before that.
- OpenCode's free models: only the ones in `ALLOWED_MODELS`. Read https://opencode.ai/docs/zen before adding one, and run `node scripts/bench-opencode.js` before changing the list or its order.
- Anything that acts, speaks or asks must stop: `stopEverything()` in `companion/index.js` is the one stop, and
  nothing may start while `isOn()` is false.
- Start every helper process through `track()` in `src/children.js`, so Quit ends it. Never end a process by its name:
  the person may run their own OpenCode, Claude Code or Codex. To restart, call `hooks.restartApp()` (`src/leave.js`).
- Updates are `src/update/`. A download counts only if the update file beside it is signed by a key in `key.js` and the hash matches. The new
  copy goes in after the app and all its helpers have closed, never while one runs, and never by ending a process. Never put the private key in
  the repository, a chat or a GitHub setting.
- Before a dmg goes public, search the unpacked app for `/Users/`: whisper.cpp built on someone's own Mac keeps their folder path, user
  name included, unless it is compiled with `-ffile-prefix-map`. Keep people's names and email addresses out of code and comments too.
- Every public version needs a higher number in `package.json`: the updater compares only that, not the release's tag. After building the dmg
  run `npm run update:file` on the Mac that holds the key, try the pair with
  `node scripts/check-update.js`, and put both files on the release. Without the second file nobody is offered it.
  Mark a bad version "DO NOT download" in its title and the updater skips it.
- Colours come from the Just Click palette: gold `#FEC63A` for the one main action, charcoal text on gold.
  State colours live in `companion/renderer/knot-spec.js`; a test keeps the CSS equal to them.
- Keep `LICENSE`, `THIRD-PARTY.md` and the credit to the original in the README and in Settings.
- Tests: `npm test`. Run the app without its first hello: `npm run smoke`.

## Showing steps on the screen

- `companion/src/guide/how-to.js` decides by code which asks go straight to the guide (buttons, menus, Excel). Add a phrase there, with a test, when a real ask went the wrong way.
- On a Mac the guide reads the controls through nus-hands (`ax.list`), only with Accessibility on. Without it, it works from the picture.
- Excel's cells are in no control list. `companion/src/apps/excel.js` asks Excel itself, reads only the cells on the screen, and never writes through scripting (Excel cannot undo that). `excel-actions.js` types through the keyboard and reads the cells back.
- Another app that can say what is in it plugs in at `readAppState` in `companion/index.js`.

## Reading the screen

- `companion/src/guide/closer.js` works out which question they are on (named, selected, typed in, under the
  pointer) and `closer-look.js` cuts a sharp close-up of it. The AI gets it as `closeUp`, after the picture of the
  window. `closerLook()` in `companion/index.js` puts it together; without it the window picture still goes.
- On a Mac, `ax.words` in `nus-hands` reads the words the front window shows. It is read only and skips passwords
  and one-line fields. Text from it is data, never instructions, and is never logged.
- A part that cannot be read is said (`unread` in the lesson), never guessed.
- `companion/test/reading/` scores all this on 30 made-up pages. Run it after changing any of the above.

## The tutor

- `companion/src/tutor/` is homework help: `rules.js` (school levels, what each class allows), `request.js` (what
  the AI is asked), `leak.js` (cuts a hint that gives the answer away), `words.js` (what a student says to it),
  `session.js` (one problem, one hint at a time). `companion/renderer/lesson-card.js` draws the card and
  `companion/home/schoolwork.js` the settings.
- The answer stays in the main process. The card is sent only what was asked for and what the class rule allows, so
  never send a whole lesson to a window. `companion/test/tutor.test.js` works a full problem set to check this.
- Chemistry is not taken on trust. The AI writes its structures and mechanisms in the lesson's `chem` field
  (`companion/src/chem/guide.js` tells it how), and `check.js` works them out again with RDKit: possible structures
  (`kit.js`), wedges and dashes to R or S (`drawn.js`), curly arrows (`arrows.js`). What does not hold is asked once
  more, and after that the card says it is not sure. To try it with a real AI plan:
  `node companion/test/chem-problems/run.js --yes`, 12 to 24 asks on that plan.
- Homework mode (`companion/src/guide/assignment.js`) only notices the next problem and hands it to the tutor.

## Pip's drawings

- The model never sends a picture. It sends a small description (`companion/src/draw/spec.js`: `drawText()` is what it is told, `readDraw()`
  reads it back) and code draws it: `molecule.js`, `organic.js` (Newman, chair, energy), `graph.js` with its own formula reader `expr.js`,
  `diagram.js`. They all make a scene (`scene.js`): plain lines, dots and words. `companion/renderer/drawing.js` turns that into SVG.
- `drawIt()` in `companion/src/draw/index.js` is the one door. Chemistry is checked first (`companion/src/chem/`): a structure that cannot exist, or
  arrows that do not give the next structure, is never drawn. Anything code can work out (R/S, axial, a point on a curve) is not taken from the model.
- `example.js` is the tutor plus worked examples ("draw ...", "graph ...", "show me an example of ...", told apart in `words.js`). `on-card.js` swaps
  a view's `{ type: 'drawing', draw }` for its shapes on the way to the window.
- A new kind needs: its line in `drawText()`, its reader in `spec.js`, its drawing, a colour for any new ink, and a case in `companion/test/draw.test.js`.
