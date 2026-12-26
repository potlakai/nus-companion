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

test('the card: a switch each, what it is for, and Allow beside each one still off', () => {
  const c = T.permsCard({ status: { screen: 'denied', microphone: 'not-determined', accessibility: 'denied' } });
  assert.equal(c.kind, 'perms');
  assert.equal(c.step, T.STEP.mic, 'on the microphone card\'s number, which the Mac skips: the dots do not move');
  assert.equal(c.of, T.OF);
  assert.deepEqual(words(c), ['screen: [tour-perm-screen]', 'microphone: [tour-perm-microphone]', 'accessibility: [tour-perm-accessibility]']);
  assert.match(c.rows[1].why, /only when you press the talk keys/i, 'the microphone is for the talk key, never a room mic');
  assert.match(c.rows[2].why, /^Optional\./);
  assert.deepEqual(c.rows.map((r) => r.next), [true, false, false], 'one at a time, the screen first');
  assert.ok(c.rows.every((r) => !r.steps.length), 'no steps before macOS has been asked');
  assert.deepEqual(c.actions, [{ id: 'tour-next', label: 'Skip for now', primary: false }], 'never a wall: it can always be skipped');
  assert.equal(c.skip, true);
  assert.equal(c.spoken, T.PERMS_SPOKEN);
  for (const s of [c.title, c.body, c.spoken, T.PERMS_SCREEN_AGAIN].concat(...T.PERMS.map((p) => [p.why, ...p.steps]))) assert.doesNotMatch(s, /—/, 'no em dashes');
});

test('a build that cannot click leaves Accessibility out, and Continue never waits for it', () => {
  const none = T.permsCard({ status: { screen: 'granted', microphone: 'granted', accessibility: 'unavailable' } });
  assert.deepEqual(words(none), ['screen:Allowed', 'microphone:Allowed']);
  assert.equal(none.status, 'All set.');
  const two = T.permsCard({ status: { screen: 'granted', microphone: 'granted', accessibility: 'denied' } });
  assert.equal(two.status, '2 of 3 allowed');
  assert.deepEqual(two.actions, [{ id: 'tour-next', label: 'Continue', primary: true }]);
  assert.equal(two.rows[2].next, true);
});

test('after Allow, a switch still off shows its steps and opens System Settings again, with no Restart on its row (fresh install, 2026-12-01)', () => {
  const status = { screen: 'denied', microphone: 'denied', accessibility: 'denied' };
  const asked = T.permsCard({ status, asked: { screen: true, microphone: true }, last: 'microphone' });
  assert.deepEqual(asked.rows.map((r) => r.action.label), ['Open Settings', 'Open Settings', 'Allow']);
  assert.deepEqual(asked.rows.map((r) => r.steps.length), [0, 1, 0], 'steps on the row asked last, and only there');
  const screen = T.permsCard({ status, asked: { screen: true }, last: 'screen' });
  assert.match(screen.rows[0].steps.join(' '), /find Just Click[\s\S]*Quit & Reopen/, 'macOS restarts it: the steps say to say yes to that');
  // Every way the screen can be off: no Restart button anywhere.
  for (const info of [{}, { asked: { screen: true } }, { askedBefore: { screen: true } }, { asked: { screen: true }, askedBefore: { screen: true } }]) {
    const c = T.permsCard(Object.assign({ status: { screen: 'denied', microphone: 'granted' } }, info));
    assert.ok(!c.rows.some((r) => r.action && r.action.id === 'tour-perm-restart'), JSON.stringify(info));
    // After an Allow the person can say so themselves, for a switch this run cannot see; never the main button.
    const own = c.actions.find((a) => a.id === 'tour-perm-restart');
    assert.equal(Boolean(own), Boolean(info.asked), JSON.stringify(info));
    if (own) { assert.equal(own.primary, false); assert.match(own.label, /I turned it on/); }
  }
});

test('still off after a restart: the card says so and Try again starts it fresh, instead of Allow from the top', () => {
  const again = T.permsCard({ status: { screen: 'denied', microphone: 'granted' }, askedBefore: { screen: true } });
  assert.deepEqual(words(again), ['screen:Still off [tour-perm-screen]', 'microphone:Allowed']);
  assert.equal(again.rows[0].action.label, 'Try again');
  assert.equal(again.status, T.PERMS_SCREEN_AGAIN);
  assert.deepEqual(again.actions, [{ id: 'tour-next', label: 'Skip for now', primary: false }], 'still never a wall');
  const thenAsked = T.permsCard({ status: { screen: 'denied', microphone: 'granted' }, asked: { screen: true }, last: 'screen', askedBefore: { screen: true } });
  assert.equal(thenAsked.rows[0].steps.length, 2, 'pressed again in this run: the steps');
});

test('the screen needs a restart only once it is seen on while running (the person chose Later)', () => {
  const now = T.permsCard({ status: { screen: 'granted', microphone: 'granted' }, grantedNow: { screen: true } });
  assert.deepEqual(words(now), ['screen:On. One restart to go [tour-perm-restart]', 'microphone:Allowed']);
  assert.equal(now.status, 'One restart and I can see your screen.');
  assert.deepEqual(now.actions, [{ id: 'tour-next', label: 'Continue', primary: false }], 'the restart is the main button');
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
  assert.match(main, /if \(macPermsNeeded\(\) \|\| access\) \{ tourPermsCard\(true\); return; \}\n  tourCardOut\(\);/, 'first on a tour started from Home, then the card it was on');
  assert.match(main, /if \(tour\.permsSame\) \{ tour\.permsSame = false; tour\.hear = Tour\.hearFor\(tour\.step\); tourCardOut\(\); return; \}/, 'back on its card, the tour hears again (review, 2026-12-01)');
  assert.match(main, /if \(from !== 'hello'\) tour\.step = Tour\.firstStep\(tour\.caps\);/, 'a tour started from Home begins on this computer\'s first card');
  assert.match(main, /tour\.hear = Tour\.hearFor\(tour\.step\);/, 'a tour started from Home or after a restart hears the name on the talk key card');
  const next = main.slice(main.indexOf('function tourNext()'), main.indexOf('function tourNext()') + 900);
  assert.ok(next.indexOf('tour.perms') < next.indexOf('Dictation\'s card'), 'beside the dictation card, not inside it');
});

test('main: Allow asks macOS, or opens the right pane of System Settings; the card follows within a second', () => {
  const main = read('companion/index.js');
  assert.match(main, /screen: 'x-apple\.systempreferences:com\.apple\.preference\.security\?Privacy_ScreenCapture',\s*microphone: 'x-apple\.systempreferences:com\.apple\.preference\.security\?Privacy_Microphone',/);
  const ask = main.slice(main.indexOf('async function tourPermAsk(which)'), main.indexOf('function tourPermsRestart()'));
  assert.match(ask, /if \(which === 'microphone' && before !== 'granted'\) \{[^{]*?if \(before !== 'not-determined'\) await macClearOld\('microphone'\);\s*try \{ await require\('electron'\)\.systemPreferences\.askForMediaAccess\('microphone'\);/, 'a No, or an older build\'s switch, is cleared so macOS asks again');
  assert.match(ask, /desktopCapturer\.getSources\(\{ types: \['screen'\], thumbnailSize: \{ width: 1, height: 1 \} \}\)/, 'looking once puts Just Click in the Screen Recording list');
  assert.match(ask, /if \(tourPermStatus\(T\)\[which\] !== 'granted'\) shell\.openExternal\(PERM_PANES\[which\]\)/);
  assert.match(main, /T\.permsTimer = setInterval\(\(\) => \{\s*if \(tour !== T \|\| !T\.perms\) \{ clearInterval\(T\.permsTimer\); return; \}/, 'live, and only while the card is up');
  assert.match(main, /\}, 1000\);/);
  assert.match(main, /if \(action === 'tour-perm-screen' && tour\.perms\)/);
  assert.match(main, /if \(action === 'tour-perm-microphone' && tour\.perms\)/);
  assert.match(main, /if \(action === 'tour-perm-accessibility' && tour\.perms\)/);
  assert.match(ask, /which === 'accessibility' && before !== 'granted'\) \{ macAccessNoteAsked\(\); await macClearOld\('accessibility'\); try \{ require\('electron'\)\.systemPreferences\.isTrustedAccessibilityClient\(true\);/, 'asking puts Just Click in the list');
  assert.match(main, /accessibility: 'x-apple\.systempreferences:com\.apple\.preference\.security\?Privacy_Accessibility'/);
  assert.match(main, /st\.accessibility = !macHelperPath\(\) \? 'unavailable'/);
  assert.match(main, /if \(action === 'tour-perm-restart' && tour\.perms\) \{ tourPermsRestart\(\); return; \}/);
  assert.match(main, /function tourEnd\(reason\) \{\s*if \(!tour\) return;\s*if \(tour\.perms\) tourPermsStop\(\);/, 'a skipped tour leaves no timer');
});

test('main: a screen switch turned on while Just Click runs is seen, so the card offers the restart', async () => {
  const main = read('companion/index.js'), { screenAccess } = require('../src/eyes/mac');
  const look = main.slice(main.indexOf('async function macScreenLook(T, now = false)'), main.indexOf('function tourPermsView(T)'));
  assert.match(look, /!\(now \|\| T\.permsAsked\.screen \|\| T\.permsBefore\.screen\)/, 'each second only after an Allow, or as part of one');
  assert.match(look, /if \(T\.screenOn\) st\.screen = 'granted'/);
  assert.match(main, /const st = tourPermStatus\(T\), at = T\.permsAtStart/, 'the card and its Restart button read it');
  assert.match(main, /if \(tour !== T \|\| !T\.perms\) \{ clearInterval\(T\.permsTimer\); return; \}\s*macScreenLook\(T\)/, 'while the card is up');
  const answers = (err, out) => screenAccess('/x', { execFile: (exe, args, o, cb) => { assert.deepEqual(args, ['--screen-access']); assert.ok(o.timeout); cb(err, out); } });
  assert.equal(await answers(null, 'on\n'), 'on');
  assert.equal(await answers(null, 'off\n'), 'off');
  assert.equal(await answers(null, '{"ev":"ready"}'), '', 'an older helper is no answer');
  assert.equal(await answers(new Error('gone'), 'on\n'), '');
  const swift = read('companion/src/mac/nus-eyes/main.swift');
  assert.ok(swift.indexOf('"--screen-access"') < swift.indexOf('emit(["ev": "ready"'), 'it answers and ends before anything else starts');
  assert.doesNotMatch(swift, /CGRequestScreenCaptureAccess/, 'it never asks');
});

test('restart: the tour carries on at the next launch, and the tray opens the card any time', () => {
  const main = read('companion/index.js'), host = read('src/main-companion.js');
  assert.match(main, /function tourPermsRestart\(\) \{[^}]*hooks\.restartApp\(\);/);
  assert.match(main, /beforeRestart: \(\) => tourArmResume\(\),/, 'any restart in the middle of the tour picks it up again');
  const card = main.slice(main.indexOf('function tourPermsCard(same)'), main.indexOf('function tourPermsStop()'));
  assert.doesNotMatch(card.slice(0, card.indexOf('setInterval(')), /tour_resume'|tourArmResume/, 'the card merely showing never brings it back at every launch');
  assert.match(card, /if \(T\.screenOn\) tourArmResume\(\);/, 'macOS\'s own Quit and Reopen picks it up too');
  assert.match(main, /function tourPermsStop\(\) \{[\s\S]*?hooks\.tourPrefs\.set\('tour_resume', false\);/);
  assert.match(host, /if \(process\.platform === 'darwin' && !SMOKE && !firstRun && companion\.isEnabled\(\) && api\.getPreferences\(\)\.tour_resume\) setTimeout\(\(\) => \{ try \{ companion\.resumeTour\(\); \}/, 'also for a tour taken again after it was done');
  assert.match(main, /\.\.\.\(IS_MAC \? \[\{ label: 'Mac permissions', click: \(\) => permsOpen\(\) \}\] : \[\]\),/);
  assert.match(main, /if \(\(action === 'tour-skip' \|\| action === 'tour-finish'\) && tour\.permsOnly\) \{ tourPermsClose\(\); return; \}/, 'from the tray, closing it never ends the tour');
});

test('main: the first screen Allow of a run clears Just Click\'s own old switch, then asks; the ask outlives the restart', () => {
  const main = read('companion/index.js');
  assert.match(main, /function macClearOld\(which\) \{\s*if \(!IS_MAC \|\| !app\.isPackaged\) return Promise\.resolve\(false\);/, 'the Mac app only, never a dev run');
  const ask = main.slice(main.indexOf('async function tourPermAsk(which)'), main.indexOf('function tourPermsRestart()'));
  assert.match(ask, /\} else if \(which === 'screen' && before !== 'granted'\) \{\s*if \(hooks\.tourPrefs\) hooks\.tourPrefs\.set\('perms_screen_asked', true\);[\s\S]*?await macScreenLook\(T, true\)[^\n]*\n\s*if \(!T\.screenOn\) await macClearOld\('screen'\);/, 'only while the screen is off, before macOS is asked');
  assert.ok(ask.indexOf("await macClearOld('screen')") < ask.indexOf('desktopCapturer.getSources'));
  assert.match(ask, /routeLog\('tour: screen ask failed: ' \+ \(\(e && e\.message\) \|\| String\(e\)\)\)/, 'Electron\'s bare string is logged, not "undefined"');
  assert.match(ask, /if \(T\.permsBusy\[which\]\) return;/, 'a second click while macOS asks does nothing');
  assert.ok(ask.indexOf('T.permsAsked[which] = true') > ask.indexOf('desktopCapturer.getSources'), 'the row moves on once macOS has answered');
  const card = main.slice(main.indexOf('function tourPermsCard(same)'), main.indexOf('function tourPermsStop()'));
  assert.match(card, /T\.permsBefore = \{ screen: p\.perms_screen_asked === true && T\.permsAtStart\.screen !== 'granted' \};/);
  assert.match(card, /if \(p\.perms_screen_asked === true && T\.permsAtStart\.screen === 'granted'\) hooks\.tourPrefs\.set\('perms_screen_asked', false\);/, 'forgotten once it is on');
  assert.match(main, /askedBefore: T\.permsBefore \|\| \{\}/);
  assert.match(card, /process\.execPath\.includes\('\/AppTranslocation\/'\)/, 'the log says when macOS runs a moved copy');
});

test('a Mac with the screen off is never looked at, so macOS is asked only by Allow', async () => {
  const { screenAllowed } = require('../src/screen');
  const says = (word) => ({ platform: 'darwin', systemPreferences: { getMediaAccessStatus: (k) => { assert.equal(k, 'screen'); return word; } } });
  assert.equal(screenAllowed(says('granted')), true);
  for (const word of ['denied', 'not-determined', 'restricted']) assert.equal(screenAllowed(says(word)), false, word);
  assert.equal(screenAllowed({ platform: 'win32', systemPreferences: null }), true, 'Windows is as it was');
  const src = read('companion/src/screen.js');
  for (const name of ['captureScreenshot', 'captureDisplay']) assert.match(src, new RegExp('async function ' + name + '\\([^\\n]*\\) \\{\\n  mustBeAllowed\\(\\);'), name + ' checks before it looks');
  assert.equal((src.match(/desktopCapturer\.getSources/g) || []).length, 2);
  const main = read('companion/index.js');
  assert.equal((main.match(/desktopCapturer\.getSources/g) || []).length, 2, 'the Allow button, and meeting audio, which checks too');
  assert.match(main, /if \(!screenAllowed\(\)\) \{ callback\(\); return; \}[^\n]*\n    desktopCapturer/);
});

test('clearing an older build\'s switch: one entry, this app only, once a run', async () => {
  const P = require('../src/mac-perms');
  const calls = [], logs = [];
  const execFile = (cmd, args, o, cb) => { calls.push([cmd].concat(args).join(' ')); cb(args[1] === 'Microphone' ? new Error('no') : null, '', ''); };
  const reset = P.createReset({ id: 'com.example.app', execFile, log: (m) => logs.push(m) });
  assert.equal(await reset('screen'), true);
  assert.equal(await reset('screen'), false, 'a switch turned on after the first Allow is never cleared');
  assert.equal(await reset('accessibility'), true);
  assert.equal(await reset('microphone'), false);
  assert.equal(await reset('camera'), false, 'nothing Just Click does not use');
  assert.deepEqual(calls, ['ScreenCapture', 'Accessibility', 'Microphone'].map((s) => '/usr/bin/tccutil reset ' + s + ' com.example.app'));
  assert.match(logs[2], /not cleared: no/);
  calls.length = 0;
  assert.equal(await P.createReset({ id: '', execFile })('screen'), false);
  assert.equal(calls.length, 0, 'without its own id it would clear every app: never run');
  const plist = (id) => ({ fsImpl: { readFileSync: (f) => { assert.equal(f, path.join('/A.app/Contents', 'Info.plist')); return '<key>CFBundleIdentifier</key>\n<string>' + id + '</string>'; } } });
  assert.equal(P.appId('/A.app/Contents/MacOS/A', plist('com.example.app')), 'com.example.app');
  assert.equal(P.appId('/A.app/Contents/MacOS/A', plist('x; rm')), '');
});

test('after an update: only what the last build had and this one lost, once per build', () => {
  const { lostInUpdate } = require('../src/mac-perms');
  const now = { screen: 'denied', microphone: 'granted', accessibility: 'denied' }, wanted = ['screen', 'microphone', 'accessibility'];
  assert.deepEqual(lostInUpdate({ build: 'b', saved: { build: 'a', had: ['screen', 'microphone'] }, now, wanted }), ['screen'], 'Accessibility was never on: not mentioned');
  assert.deepEqual(lostInUpdate({ build: 'b', saved: { build: 'b', had: ['screen'] }, now, wanted }), [], 'the same build: turned off by hand');
  assert.deepEqual(lostInUpdate({ build: 'b', saved: undefined, now, wanted }), ['screen', 'accessibility'], 'an older version kept no record');
  assert.deepEqual(lostInUpdate({ build: '', saved: undefined, now, wanted }), []);
  assert.deepEqual(lostInUpdate({ build: 'b', saved: { build: 'a', had: wanted }, now: { ...now, accessibility: 'unavailable' }, wanted }), ['screen']);
  const main = read('companion/index.js'), host = read('src/main-companion.js');
  assert.match(main, /if \(prefs\.tour_done !== true \|\| !lost\.length \|\| tour \|\| !isOn\(\)\) return;/, 'never over the setup, never while Pip is off');
  assert.match(host, /tour_resume\) setTimeout[^\n]*\n[^\n]*\n  else if \(process\.platform === 'darwin' && !SMOKE && !firstRun\)[^\n]*permsAfterUpdate/);
  const c = T.permsCard({ status: { screen: 'denied', microphone: 'not-determined', accessibility: 'denied' }, updated: true });
  assert.match(c.body, /switches can look on and still belong to the old version/);
  assert.deepEqual(words(c), ['screen:Off for this version [tour-perm-screen]', 'microphone:Off for this version [tour-perm-microphone]', 'accessibility: [tour-perm-accessibility]']);
});

test('each permission is tried, not only read: Works, or what to do', () => {
  const status = { screen: 'granted', microphone: 'granted', accessibility: 'granted' };
  assert.deepEqual(words(T.permsCard({ status, works: { screen: 'yes', accessibility: 'yes' } })), ['screen:Works', 'microphone:Allowed [tour-perm-hear]', 'accessibility:Works']);
  assert.deepEqual(words(T.permsCard({ status, works: { screen: 'checking', microphone: 'heard' } })), ['screen:Allowed', 'microphone:Works. I heard you.', 'accessibility:Allowed']);
  const no = T.permsCard({ status, works: { screen: 'no' } });
  assert.deepEqual(words(no)[0], 'screen:On, but it does not work yet [tour-perm-restart]');
  assert.equal(no.status, 'One restart should fix that.');
  assert.equal(no.rows[0].warn, true, 'never in the green of a thing that works');
  const alone = T.permsCard({ status, works: {}, alone: true });
  assert.equal(alone.skip, false, 'opened by itself there is no tour to skip'); assert.equal(alone.actions[0].label, 'Done');
  const mic = (m) => T.permsCard({ status, works: { microphone: m } }).rows[1];
  assert.equal(mic('checking').action.disabled, true);
  assert.match(mic('silent').word, /heard nothing/); assert.equal(mic('silent').action.label, 'Test again');
  assert.match(mic('failed').word, /did not open/);
  const main = read('companion/index.js'), r = read('companion/renderer/renderer.js');
  const hear = r.slice(r.indexOf('async function permHear()'), r.indexOf('function renderTourMid(card)'));
  assert.match(hear, /getTracks\(\)\.forEach\(\(t\) => t\.stop\(\)\)/); assert.match(hear, /> 6000\) end\('silent'\)/);
  assert.match(r, /if \(a\.id === 'tour-perm-hear'\) permHear\(\);/, 'only its button opens the microphone');
  assert.equal((r.match(/permHear\(\)/g) || []).length, 2);
  assert.match(main, /if \(tour && tour\.perms\) send\('tour:update', \{ stopHearing: true \}\);/, 'Stop ends it');
});

test('Accessibility is asked for by one function: never when it works, one card per build, then a line', () => {
  const main = read('companion/index.js');
  assert.equal((main.match(/accessCard\('needs-access'/g) || []).length, 1, 'nothing else puts the card up');
  const cut = (from, to) => main.slice(main.indexOf(from), main.indexOf(to));
  const run = (trusted) => {
    const sent = [], prefs = {};
    const make = () => new Function('macTrusted', 'flash', 'send', 'MacHands', 'MacPerms', 'hooks', 'process', cut('function macAskAccess(opts)', 'function getReflex()') + '; return macAskAccess;')(
      () => trusted, () => sent.push('line'), () => sent.push('card'), { ACCESS_LINES: { again: 'x' }, accessCard: () => ({}) }, { buildId: () => run.build }, { tourPrefs: { get: () => prefs, set: (k, v) => { prefs[k] = v; } } }, { resourcesPath: '/r' });
    return { sent, make };
  };
  run.build = 'a';
  const off = run(false), ask = off.make();
  assert.equal(ask(), true); ask(); ask();
  off.make()();   // the next launch of the same build
  assert.deepEqual(off.sent, ['card', 'line', 'line', 'line']);
  run.build = 'b'; off.make()();
  assert.equal(off.sent.at(-1), 'card', 'a new build asks once again');
  const on = run(true); assert.equal(on.make()(), false); assert.deepEqual(on.sent, []);
  const keys = cut('function macKeysNoAccess()', '// The one place that asks');
  assert.ok(keys.indexOf('macTrusted(true)') < keys.indexOf('macAskAccess('), 'on, but the helper says off: a restart, never the card');
});

test('renderer: the rows drawn as text, and kept up to date', () => {
  const r = read('companion/renderer/renderer.js'), css = read('companion/renderer/styles.css');
  const rows = r.slice(r.indexOf('if (card.rows) {'), r.indexOf('if (card.input) {'));
  assert.ok(rows.length > 0);
  assert.doesNotMatch(rows, /innerHTML/, 'all as text');
  assert.match(rows, /if \(r\.action\) row\.appendChild\(tourButton\(r\.action\)\);/, 'its buttons send tour actions like every card');
  assert.match(r, /if \(p\.rows\) \{ tourCard\.rows = p\.rows; mid = true; \}/);
  assert.match(css, /\.tr-perm\.on \.tr-perm-state \{ color: rgb\(101,214,161\); \}/);
});

test('the review\'s tour fixes: reopened from Home, Not now, the tray card, a late answer (2026-12-01)', () => {
  const main = read('companion/index.js');
  assert.match(main, /function tourStart\(from\) \{[\s\S]{0,700}?\n\s*if \(tour && tour\.permsOnly\) tourPermsClose\(\);\s*\/\/[^\n]*\n\s*if \(tour && tour\.perms\) \{ tourPermsCard\(tour\.permsSame\); return; \}/, 'Home\'s Show the tour with the card up: the card again, with its timer and flags');
  assert.match(main, /function tourLater\(\) \{\s*if \(!tour\) return;\s*tourPermsStop\(\);/, 'Not now leaves no timer and no tour picked up at the next launch');
  assert.match(main, /const real = !!tour && !tour\.permsOnly;[^\n]*[\s\S]{0,300}running: real,/, 'the tray card is not a running tour');
  assert.match(main, /if \(tour !== T \|\| !T\.perms\) return;[^\n]*\n\s*if \(tourPermStatus\(T\)\[which\] !== 'granted'\) shell\.openExternal/, 'a late answer from macOS never lands on the next card');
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

test('main: a setup picked up after a restart goes on when the screen and microphone work, Accessibility on or off', () => {
  const main = read('companion/index.js');
  const cut = (name) => { const at = main.indexOf('function ' + name + '('); return main.slice(at, main.indexOf('\nfunction ', at + 1)); };
  const needed = main.match(/^function macPermsNeeded\(\).*$/m)[0] + '\n' + main.match(/^function macAccessPending\(\).*$/m)[0];
  const start = cut('tourStart').replace(/\n(async function|\/\/ The first-run hello)[\s\S]*$/, '');
  const opens = (status, asked = false) => {
    const out = [], prefs = { tour_resume: true, tour_step: 3, perms_access_asked: asked };
    const Tour = { STEP: { hello: 0 }, QUESTIONS: [], firstStep: () => 2, order: () => [2, 3, 4], hearFor: () => null };
    const run = new Function('Tour', 'hooks', 'IS_MAC', 'macPermStatus', 'tourPermsCard', 'tourCardOut', 'tourCaps', 'firstName', 'routeLog', 'handsAppList', 'tourAskAi',
      'let tour = null; const tourInviteDue = () => false;\n' + needed + '\n' + start + "\ntourStart('resume'); return tour;");
    const tour = run(Tour, { tourPrefs: { get: () => ({ ...prefs }), set: (k, v) => { prefs[k] = v; } } }, true, () => status,
      () => out.push('permissions'), () => out.push('tour'), () => ({ voice: {} }), () => '', () => {}, () => {}, () => {});
    assert.equal(prefs.perms_access_asked, false, 'once');
    return { out, step: tour.step, resume: prefs.tour_resume };
  };
  const on = { screen: 'granted', microphone: 'granted' };
  assert.deepEqual(opens({ ...on, accessibility: 'denied' }), { out: ['tour'], step: 3, resume: false });
  assert.deepEqual(opens({ ...on, accessibility: 'granted' }).out, ['tour']);
  assert.deepEqual(opens({ ...on, accessibility: 'denied' }, true).out, ['permissions'], 'its Allow was pressed and the switch never came on (a real Mac, 2026-12-26)');
  assert.deepEqual(opens({ ...on, accessibility: 'granted' }, true).out, ['tour']);
  assert.deepEqual(opens({ ...on, microphone: 'not-determined', accessibility: 'denied' }).out, ['permissions']);
  assert.deepEqual(opens({ ...on, screen: 'denied', accessibility: 'granted' }).out, ['permissions']);
});

test('Quit & Reopen is announced before macOS shows its box, and named again while the box is up', () => {
  const off = { screen: 'denied', microphone: 'not-determined', accessibility: 'denied' };
  for (const info of [{}, { updated: true, alone: true }, { askedBefore: { screen: true } }]) {
    const c = T.permsCard({ status: off, ...info });
    assert.deepEqual(c.rows.map((r) => r.box), [T.PERMS_BOX_SOON, '', ''], 'before Allow is pressed');
  }
  const asked = T.permsCard({ status: off, asked: { screen: true }, last: 'screen' }).rows[0];
  assert.equal(asked.box, '');
  assert.match(asked.steps[1], /box\. Press Quit & Reopen/);
  // Back to the heads-up when another row's steps are showing.
  assert.equal(T.permsCard({ status: off, asked: { screen: true, microphone: true }, last: 'microphone' }).rows[0].box, T.PERMS_BOX_SOON);
  assert.equal(T.permsCard({ status: { ...off, screen: 'granted' }, grantedNow: { screen: true } }).rows[0].box, T.PERMS_BOX_NOW, 'switch on, box up');
  assert.equal(T.permsCard({ status: { ...off, screen: 'granted' } }).rows[0].box, '', 'after the restart');
  for (const s of [T.PERMS_BOX_SOON, T.PERMS_BOX_NOW, T.PERMS_RESTARTING]) assert.match(s, /Press Quit & Reopen/);
  assert.match(T.PERMS_BOX_SPOKEN, /press Quit and Reopen/);
  const main = read('companion/index.js');
  const ask = main.slice(main.indexOf('async function tourPermAsk(which)'), main.indexOf('function tourPermsRestart()'));
  assert.ok(ask.indexOf('tourSay(Tour.PERMS_BOX_SPOKEN)') > 0 && ask.indexOf('tourSay(Tour.PERMS_BOX_SPOKEN)') < ask.indexOf('desktopCapturer.getSources'), 'said before macOS is asked');
  assert.match(main, /const PERMS_RESTART_MS = 10000;/, 'time to press it before the restart comes by itself');
  assert.match(read('companion/renderer/renderer.js'), /box\.className = 'tr-perm-box'; box\.textContent = r\.box;/);
});

test('a switch turned on by hand in System Settings: the card says to press its button, looks by itself, and logs each press', async () => {
  const off = { screen: 'denied', microphone: 'not-determined', accessibility: 'denied' };
  const hints = (info) => T.permsCard({ status: off, ...info }).rows.map((r) => r.hint);
  assert.deepEqual(hints({ updated: true }), [T.PERMS_BY_HAND, '', ''], 'after an update, from the start');
  assert.deepEqual(hints({ idle: true }), [T.PERMS_BY_HAND, '', ''], 'on any card left alone for a while');
  assert.deepEqual(hints({}), ['', '', ''], 'not on a first card just shown');
  assert.deepEqual(hints({ updated: true, asked: { screen: true }, last: 'screen' }), ['', '', ''], 'the steps are there after Allow');
  assert.deepEqual(hints({ updated: true, status: { ...off, screen: 'granted' } }), ['', T.PERMS_BY_HAND, '']);
  const main = read('companion/index.js');
  // The real look: every 5 s before an Allow, each time after one, never once the screen works.
  const src = main.slice(main.indexOf('async function macScreenLook('), main.indexOf('\n}\n', main.indexOf('async function macScreenLook(')) + 2);
  let at = 100000, asks = 0, screen = 'denied';
  const look = new Function('macPermStatus', 'Eyes', 'MacHands', 'process', 'path', '__dirname', 'app', 'routeLog', 'Date', src + '\nreturn macScreenLook;')(
    () => ({ screen }), { eyesPath: () => 'eyes', screenAccess: async () => { asks += 1; return 'off'; } }, { runnableHelper: (b) => b }, { resourcesPath: '' }, path, '', { getPath: () => '' }, () => {}, { now: () => at });
  const card = { permsAsked: {}, permsBefore: {} };
  await look(card); at += 1000; await look(card); assert.equal(asks, 1);
  at += 4000; await look(card); assert.equal(asks, 2);
  card.permsAsked.screen = true; at += 1000; await look(card); assert.equal(asks, 3);
  screen = 'granted'; at += 9000; await look(card); assert.equal(asks, 3);
  const act = main.slice(main.indexOf('function tourAction(action, text)'), main.indexOf('function tourAction(action, text)') + 1200);
  const pressed = new RegExp(act.match(/if \(tour\.perms && \/(.+?)\/\.test\(action\)\)/)[1]);
  for (const a of ['tour-perm-screen', 'tour-perm-microphone', 'tour-perm-accessibility', 'tour-perm-restart', 'tour-next', 'tour-skip']) assert.match(a, pressed);
  assert.doesNotMatch('tour-perm-heard', pressed, 'the test\'s own answer is not a press');
  assert.ok(act.indexOf('pressed ') < act.indexOf("tourPermAsk('screen')"));
});

test('main: the card for a new version says so again after a restart, also when that restart was the update', () => {
  const main = read('companion/index.js');
  const arm = main.match(/^function tourArmResume\(\).*$/m)[0];
  const from = main.indexOf('    resumeTour: () => {'), body = main.slice(from + '    resumeTour: '.length, main.indexOf('    permsAfterUpdate:', from)).trim().replace(/,$/, '');
  const go = (tour, lostNow, needed = true, access = false) => {
    const prefs = { perms_access_asked: access }, out = [];
    const hooks = { tourPrefs: { get: () => ({ ...prefs }), set: (k, v) => { prefs[k] = v; } } };
    new Function('hooks', 'tour', arm + '\ntourArmResume();')(hooks, tour);
    new Function('hooks', 'forceShow', 'tourStart', 'log', 'lostNow', 'macPermsNeeded', 'macAccessPending', 'tourAfterPerms', `let tour = null;
      const permsOpen = ({ updated = false } = {}) => { tour = {}; log(updated ? 'new version card' : 'card'); };
      const macPermsAfterUpdate = () => { if (lostNow) permsOpen({ updated: true }); };
      (${body})();`)(hooks, () => {}, (how) => out.push('tour ' + how), (m) => out.push(m), lostNow, () => needed, () => prefs.perms_access_asked, () => out.push('dashboard'));
    return out;
  };
  assert.deepEqual(go({ permsOnly: true, permsUpdated: true }, false), ['new version card']);
  assert.deepEqual(go({ permsOnly: true, permsUpdated: false }, false), ['card']);
  assert.deepEqual(go({ permsOnly: true, permsUpdated: false }, true), ['new version card'], 'once, not two cards');
  assert.deepEqual(go({ permsOnly: false }, true), ['tour resume']);
  assert.deepEqual(go({ permsOnly: true, permsUpdated: true }, false, false, true), ['new version card'], 'only Accessibility left, and it was asked for');
  assert.deepEqual(go({ permsOnly: true }, false, false), ['dashboard'], 'nothing left: no card');
  assert.match(main, /if \(which === 'accessibility' && before !== 'granted'\) \{ tourArmResume\(\); if \(hooks\.tourPrefs\) hooks\.tourPrefs\.set\('perms_access_asked', true\); \}/);
});
