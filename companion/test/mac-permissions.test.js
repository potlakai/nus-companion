'use strict';
// The Mac's permissions card (2026-12-01): the permissions Nus needs, asked and turned on during
// onboarding. Seeing the screen and hearing the talk key, asked together right after
// the hello, live while the card is up, and from the tray any time after. Windows never sees it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '../..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const T = require('../src/tour');

const words = (c) => c.rows.map((r) => r.id + ':' + r.word + (r.action ? ' [' + r.action.id + ']' : ''));

test('the card: the two switches, what each is for, and Allow beside each one still off', () => {
  const c = T.permsCard({ status: { screen: 'denied', microphone: 'not-determined' } });
  assert.equal(c.kind, 'perms');
  assert.equal(c.step, T.STEP.mic, 'on the microphone card\'s number, which the Mac skips: the dots do not move');
  assert.equal(c.of, T.OF);
  assert.deepEqual(c.rows.map((r) => r.id), ['screen', 'microphone']);
  assert.deepEqual(words(c), ['screen:Not yet [tour-perm-screen]', 'microphone:Not yet [tour-perm-microphone]']);
  assert.match(c.rows[0].why, /point at things/);
  assert.match(c.rows[1].why, /only while you hold the talk keys/i, 'the microphone is for the talk key, never a room mic');
  assert.deepEqual(c.actions, [{ id: 'tour-next', label: 'Skip for now', primary: false }], 'never a wall: it can always be skipped');
  assert.equal(c.skip, true);
  assert.equal(c.spoken, T.PERMS_SPOKEN);
  for (const s of [c.title, c.body, c.spoken].concat(c.rows.map((r) => r.why))) assert.doesNotMatch(s, /—/, 'no em dashes');
});

test('after Allow, a switch still off opens System Settings again, never a Restart (fresh install, 2026-12-01)', () => {
  const asked = T.permsCard({ status: { screen: 'denied', microphone: 'denied' }, asked: { screen: true, microphone: true } });
  assert.deepEqual(words(asked), ['screen:Turn it on in System Settings [tour-perm-screen]', 'microphone:Turn it on in System Settings [tour-perm-microphone]']);
  assert.deepEqual(asked.rows.map((r) => r.action.label), ['Open Settings', 'Open Settings']);
  assert.equal(asked.status, T.PERMS_SCREEN_STEPS);
  assert.match(asked.status, /Quit & Reopen/, 'macOS restarts it: the card says to say yes to that');
  // Every way the screen can be off: no Restart button anywhere.
  for (const info of [{}, { asked: { screen: true } }, { askedBefore: { screen: true } }, { asked: { screen: true }, askedBefore: { screen: true } }]) {
    const c = T.permsCard(Object.assign({ status: { screen: 'denied', microphone: 'granted' } }, info));
    assert.ok(!c.rows.some((r) => r.action && r.action.id === 'tour-perm-restart'), JSON.stringify(info));
  }
});

test('still off after a restart: the card says so and Try again starts it fresh, instead of Allow from the top', () => {
  const again = T.permsCard({ status: { screen: 'denied', microphone: 'granted' }, askedBefore: { screen: true } });
  assert.deepEqual(words(again), ['screen:Still off [tour-perm-screen]', 'microphone:Allowed']);
  assert.equal(again.rows[0].action.label, 'Try again');
  assert.equal(again.status, T.PERMS_SCREEN_AGAIN);
  assert.deepEqual(again.actions, [{ id: 'tour-next', label: 'Skip for now', primary: false }], 'still never a wall');
  const thenAsked = T.permsCard({ status: { screen: 'denied', microphone: 'granted' }, asked: { screen: true }, askedBefore: { screen: true } });
  assert.equal(thenAsked.rows[0].word, 'Turn it on in System Settings', 'pressed again in this run: the steps');
  for (const s of [T.PERMS_SCREEN_STEPS, T.PERMS_SCREEN_AGAIN]) assert.doesNotMatch(s, /—/, 'no em dashes');
});

test('the screen needs a restart only once it is seen on while running (the person chose Later)', () => {
  const now = T.permsCard({ status: { screen: 'granted', microphone: 'granted' }, grantedNow: { screen: true } });
  assert.deepEqual(words(now), ['screen:Allowed. Restart me to use it [tour-perm-restart]', 'microphone:Allowed']);
  assert.equal(now.status, 'One restart and I can see your screen.');
  assert.deepEqual(now.actions, [{ id: 'tour-next', label: 'Continue', primary: true }]);
  const done = T.permsCard({ status: { screen: 'granted', microphone: 'granted' } });
  assert.deepEqual(words(done), ['screen:Allowed', 'microphone:Allowed']);
  assert.equal(done.status, 'All set.');
});

test('the Mac still skips the microphone card itself, and Windows has neither', () => {
  assert.equal(T.skipStep(T.STEP.mic, { mac: true, macTyped: false }), true);
  assert.equal(T.skipStep(T.STEP.mic, {}), false);
  assert.ok(!T.cachedLines(false).includes(T.PERMS_SPOKEN), 'not one of the Windows lines made ahead');
});

test('main: macOS\'s own answers, asked once right after the hello, and only when one is still off', () => {
  const main = read('companion/index.js');
  assert.match(main, /function macPermStatus\(\) \{\s*const st = \{ screen: 'unknown', microphone: 'unknown' \};\s*if \(!IS_MAC\) return st;/);
  assert.match(main, /st\[k\] = systemPreferences\.getMediaAccessStatus\(k\);/);
  assert.match(main, /function macPermsNeeded\(\) \{ if \(!IS_MAC\) return false; const s = macPermStatus\(\); return s\.screen !== 'granted' \|\| s\.microphone !== 'granted'; \}/);
  assert.match(main, /\} else if \(IS_MAC && !tour\.permsShown && tour\.step === Tour\.STEP\.hello && macPermsNeeded\(\)\) \{ tourPermsCard\(false\); return; \}/, 'after the hello');
  assert.match(main, /if \(IS_MAC && macPermsNeeded\(\)\) \{ tourPermsCard\(true\); return; \}\n  tourCardOut\(\);/, 'first on a tour started from Home, then the card it was on');
  assert.match(main, /if \(tour\.permsSame\) \{ tour\.permsSame = false; tour\.hear = Tour\.hearFor\(tour\.step\); tourCardOut\(\); return; \}/, 'back on its card, the tour hears again (review, 2026-12-01)');
  assert.match(main, /while \(tour\.step >= 1 && tour\.step < Tour\.OF && Tour\.skipStep\(tour\.step, tour\.caps\)\) tour\.step \+= 1;\n[^\n]*\n  tour\.hear = Tour\.hearFor\(tour\.step\);/, 'a tour started from Home or after a restart hears the name on the talk key card');
  const next = main.slice(main.indexOf('function tourNext()'), main.indexOf('function tourNext()') + 900);
  assert.ok(next.indexOf('tour.perms') < next.indexOf('Dictation\'s card'), 'beside the dictation card, not inside it');
});

test('main: Allow asks macOS, or opens the right pane of System Settings; the card follows within a second', () => {
  const main = read('companion/index.js');
  assert.match(main, /screen: 'x-apple\.systempreferences:com\.apple\.preference\.security\?Privacy_ScreenCapture',\s*microphone: 'x-apple\.systempreferences:com\.apple\.preference\.security\?Privacy_Microphone',/);
  const ask = main.slice(main.indexOf('async function tourPermAsk(which)'), main.indexOf('function tourPermsRestart()'));
  assert.match(ask, /if \(which === 'microphone' && before === 'not-determined'\) \{\s*try \{ await require\('electron'\)\.systemPreferences\.askForMediaAccess\('microphone'\);/);
  assert.match(ask, /desktopCapturer\.getSources\(\{ types: \['screen'\], thumbnailSize: \{ width: 1, height: 1 \} \}\)/, 'looking once puts Nus in the Screen Recording list');
  assert.match(ask, /if \(macPermStatus\(\)\[which\] !== 'granted'\) shell\.openExternal\(PERM_PANES\[which\]\)/);
  assert.match(main, /T\.permsTimer = setInterval\(\(\) => \{\s*if \(tour !== T \|\| !T\.perms\) \{ clearInterval\(T\.permsTimer\); return; \}/, 'live, and only while the card is up');
  assert.match(main, /\}, 1000\);/);
  assert.match(main, /if \(action === 'tour-perm-screen' && tour\.perms\)/);
  assert.match(main, /if \(action === 'tour-perm-microphone' && tour\.perms\)/);
  assert.match(main, /if \(action === 'tour-perm-restart' && tour\.perms\) \{ tourPermsRestart\(\); return; \}/);
  assert.match(main, /function tourEnd\(reason\) \{\s*if \(!tour\) return;\s*if \(tour\.perms\) tourPermsStop\(\);/, 'a skipped tour leaves no timer');
});

test('restart: the tour carries on at the next launch, and the tray opens the card any time', () => {
  const main = read('companion/index.js'), host = read('src/main-companion.js');
  assert.match(main, /function tourPermsRestart\(\) \{[\s\S]*?hooks\.tourPrefs\.set\('tour_resume', true\);\s*app\.relaunch\(\);\s*app\.quit\(\);/);
  assert.match(main, /if \(hooks\.tourPrefs && !T\.permsOnly\) hooks\.tourPrefs\.set\('tour_resume', true\);/, 'macOS\'s own Quit and Reopen picks it up too');
  assert.match(main, /function tourPermsStop\(\) \{[\s\S]*?hooks\.tourPrefs\.set\('tour_resume', false\);/);
  assert.match(host, /if \(process\.platform === 'darwin' && !SMOKE && !firstRun && api\.getPreferences\(\)\.tour_resume === true && api\.getPreferences\(\)\.tour_done !== true\) setTimeout\(\(\) => \{ try \{ companion\.startTour\('home'\); \}/);
  assert.match(main, /\.\.\.\(IS_MAC \? \[\{ label: 'Screen and microphone access', click: \(\) => permsOpen\(\) \}\] : \[\]\),/);
  assert.match(main, /if \(\(action === 'tour-skip' \|\| action === 'tour-finish'\) && tour\.permsOnly\) \{ tourPermsClose\(\); return; \}/, 'from the tray, closing it never ends the tour');
});

test('main: the first screen Allow of a run clears Nus\'s own old switch, then asks; the ask outlives the restart', () => {
  const main = read('companion/index.js');
  const reset = main.slice(main.indexOf('function macScreenReset()'), main.indexOf('function tourPermsView(T)'));
  assert.ok(reset.length > 0);
  assert.match(reset, /if \(!IS_MAC \|\| !app\.isPackaged \|\| macScreenResetTried\) return Promise\.resolve\(false\);\s*macScreenResetTried = true;/, 'the Mac app only, never a dev run, once a run');
  assert.match(reset, /path\.join\(path\.dirname\(path\.dirname\(process\.execPath\)\), 'Info\.plist'\)/, 'its own app id, read from its own Info.plist');
  assert.match(reset, /CFBundleIdentifier/);
  assert.match(reset, /if \(!\/\^\[A-Za-z0-9\.-\]\+\$\/\.test\(id\)\)/, 'nothing odd ever reaches the command');
  assert.match(reset, /execFile\('\/usr\/bin\/tccutil', \['reset', 'ScreenCapture', id\]/, 'only the Screen Recording entry, only for this app');
  const ask = main.slice(main.indexOf('async function tourPermAsk(which)'), main.indexOf('function tourPermsRestart()'));
  assert.match(ask, /\} else if \(which === 'screen' && before !== 'granted'\) \{\s*if \(hooks\.tourPrefs\) hooks\.tourPrefs\.set\('perms_screen_asked', true\);\s*await macScreenReset\(\);/, 'only while the screen is off, before macOS is asked');
  assert.ok(ask.indexOf('await macScreenReset()') < ask.indexOf('desktopCapturer.getSources'));
  assert.match(ask, /routeLog\('tour: screen ask failed: ' \+ \(\(e && e\.message\) \|\| String\(e\)\)\)/, 'Electron\'s bare string is logged, not "undefined"');
  assert.match(ask, /if \(T\.permsBusy\[which\]\) return;/, 'a second click while macOS asks does nothing');
  assert.ok(ask.indexOf('T.permsAsked[which] = true') > ask.indexOf('desktopCapturer.getSources'), 'the row moves on once macOS has answered');
  const card = main.slice(main.indexOf('function tourPermsCard(same)'), main.indexOf('function tourPermsStop()'));
  assert.match(card, /T\.permsBefore = \{ screen: p\.perms_screen_asked === true && T\.permsAtStart\.screen !== 'granted' \};/);
  assert.match(card, /if \(p\.perms_screen_asked === true && T\.permsAtStart\.screen === 'granted'\) hooks\.tourPrefs\.set\('perms_screen_asked', false\);/, 'forgotten once it is on');
  assert.match(main, /askedBefore: T\.permsBefore \|\| \{\}/);
  assert.match(card, /process\.execPath\.includes\('\/AppTranslocation\/'\)/, 'the log says when macOS runs a moved copy');
});

test('renderer: the rows drawn as text, and kept up to date', () => {
  const r = read('companion/renderer/renderer.js'), css = read('companion/renderer/styles.css');
  const rows = r.slice(r.indexOf('if (card.rows) {'), r.indexOf('if (card.input) {'));
  assert.ok(rows.length > 0);
  assert.doesNotMatch(rows, /innerHTML/, 'all as text');
  assert.match(rows, /if \(r\.action\) row\.appendChild\(tourButton\(r\.action\)\);/, 'its buttons send tour actions like every card');
  assert.match(r, /if \(p\.rows\) \{ tourCard\.rows = p\.rows; mid = true; \}/);
  assert.match(css, /\.tr-perm\.on \.tr-perm-state \{ color: rgb\(114,221,168\); \}/);
});

test('the review\'s tour fixes: reopened from Home, Not now, the tray card, a late answer (2026-12-01)', () => {
  const main = read('companion/index.js');
  assert.match(main, /function tourStart\(from\) \{\s*\/\/[^\n]*\n\s*if \(tour && tour\.permsOnly\) tourPermsClose\(\);\s*\/\/[^\n]*\n\s*if \(tour && tour\.perms\) \{ tourPermsCard\(tour\.permsSame\); return; \}/, 'Home\'s Show the tour with the card up: the card again, with its timer and flags');
  assert.match(main, /function tourLater\(\) \{\s*if \(!tour\) return;\s*tourPermsStop\(\);/, 'Not now leaves no timer and no tour picked up at the next launch');
  assert.match(main, /const real = !!tour && !tour\.permsOnly;[^\n]*\n\s*return \{ show: Tour\.shouldShow\(p\), done: p\.tour_done === true, running: real, step: real \? tour\.step : 0, of: Tour\.OF \};/, 'the tray card is not a running tour');
  assert.match(main, /if \(tour !== T \|\| !T\.perms\) return;[^\n]*\n\s*if \(macPermStatus\(\)\[which\] !== 'granted'\) shell\.openExternal/, 'a late answer from macOS never lands on the next card');
});

// The lag walk is a developer script that the public copy of the source leaves out, so this part is
// checked only where the script is.
const WALK = path.join(root, 'scripts', 'lag', 'mac-walk.cjs');
test('the lag walk keeps the sign-in file on disk and puts it back (review, 2026-12-01)', { skip: !fs.existsSync(WALK) && 'scripts/lag is not in this copy' }, () => {
  const walk = read('scripts/lag/mac-walk.cjs');
  assert.match(walk, /const KEPT = path\.join\(os\.tmpdir\(\), 'nus-mac-walk', 'publik-nus\.json\.kept'\);/, 'the sign-in file is kept on disk too');
  assert.match(walk, /if \(now === null \|\| STAND_IN\.test\(now\)\)/, 'a killed walk\'s copy goes back only over its own stand-in key');
  assert.match(walk, /for \(const sig of \['SIGINT', 'SIGTERM', 'SIGHUP'\]\)/, 'a closed terminal puts it back too');
  assert.match(walk, /\(a copy stays at ' \+ KEPT \+ '\)'\); return; \}/, 'a failed put-back keeps the copy for the next run');
});

