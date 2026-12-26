'use strict';
// The Mac's intro (2026-12-25): its order, the keys that call Pip and changing them, and stopping him.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const T = require('../src/tour');
const K = require('../renderer/talk-key');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const mac = { mac: true, macTyped: false, whisper: true, source: true, cli: true, aiKnown: true, ptt: 'Control+Shift+Space' };
const S = T.STEP;

test('a Mac goes voice, plan, keys, first question, stopping, where he sits, dashboard, done; Windows keeps its ten', () => {
  const walk = (caps) => { const out = []; let s = S.hello; do { s = T.nextStep(s, caps); out.push(s); } while (s !== S.done); return out; };
  assert.deepEqual(walk(mac), [S.voice, S.ai, S.key, S.guide, S.stop, S.home, S.dashboard, S.done]);
  assert.deepEqual(walk({}), [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(T.nextStep(S.done, mac), S.done, 'nothing after the last');
  assert.equal(T.nextStep(S.sharing, mac), S.voice, 'a card that is not on the way leads back to the start of it');
  assert.equal(T.firstStep(mac), S.voice);
});

test('the count is of the cards this computer shows', () => {
  assert.deepEqual(T.card(S.key, { caps: mac }).place, { n: 3, of: 8 });
  assert.deepEqual(T.card(S.done, { caps: mac }).place, { n: 8, of: 8 });
  assert.deepEqual(T.card(S.key, { caps: {} }).place, { n: 2, of: 10 });
  assert.equal(T.card(S.hello, { caps: mac }).place, null);
  assert.equal(T.tuckLine(S.guide, 'Here.', mac), 'Step 4 of 8. Here.');
});

test('the stop card: practised on the spot, with the ways that last longer', () => {
  const c = T.card(S.stop, { caps: mac });
  assert.match(c.body, /Esc/); assert.match(c.body, /Stop button/);
  assert.match(c.ways.map((w) => w.text).join(' '), /pause me for an hour or turn me off/);
  assert.equal(c.actions.find((a) => a.id === 'tour-next').disabled, true);
  assert.ok(T.stuck(c.actions), 'and it lights by itself, so nobody is held there');
  assert.ok(c.spoken.length > 150, 'long enough to be cut off');
  assert.ok(T.cachedLines(true).includes(c.spoken));
  assert.ok(!T.cachedLines(false).includes(c.spoken));
});

test('the last card on a Mac sums up: the live keys, clicking, Esc', () => {
  const ways = T.card(S.done, { caps: mac }).ways;
  assert.deepEqual(ways[0].keys, ['Control', 'Shift', 'Space']);
  assert.ok(ways.some((w) => (w.keys || [])[0] === 'Esc'));
  assert.ok(!T.card(S.done, { caps: Object.assign({}, mac, { macTyped: true }) }).ways.some((w) => /Hold/.test(w.text)), 'no keys to hold when it cannot hear');
});

test('the talk key card offers other keys on a Mac that can hear, and only there', () => {
  const has = (caps) => T.card(S.key, { caps }).actions.some((a) => a.id === 'tour-key-change');
  assert.equal(has(mac), true); assert.equal(has({}), false); assert.equal(has(Object.assign({}, mac, { macTyped: true, whisper: false })), false);
  const r = T.keyRecordCard(mac, 'No.');
  assert.equal(r.status, 'No.'); assert.deepEqual(r.keys, ['Control', 'Shift', 'Space']);
});

test('keys are read by their place, because Option changes the letter a Mac types', () => {
  const ev = (o) => Object.assign({ ctrlKey: false, altKey: false, shiftKey: false, metaKey: false }, o);
  assert.deepEqual(K.fromEvent(ev({ code: 'KeyK', key: '˚', ctrlKey: true, altKey: true }), true), { accelerator: 'Control+Alt+K' });
  assert.deepEqual(K.fromEvent(ev({ code: 'Space', key: ' ', altKey: true, shiftKey: true }), true), { accelerator: 'Alt+Shift+Space' });
  assert.deepEqual(K.fromEvent(ev({ code: 'ShiftLeft', key: 'Shift', shiftKey: true }), true), { waiting: true });
  assert.deepEqual(K.fromEvent(ev({ code: 'ArrowLeft', key: 'ArrowLeft', altKey: true }), true), { accelerator: 'Alt+Left' });
  assert.deepEqual(K.fromEvent(ev({ code: 'F5', key: 'F5' }), true), { accelerator: 'F5' });
  assert.ok(K.fromEvent(ev({ code: 'ArrowUp', key: 'ArrowUp', altKey: true, shiftKey: true }), false).error, 'Windows keeps its shorter list');
  assert.ok(K.fromEvent(ev({ code: 'Escape', key: 'Escape', altKey: true }), true).error, 'Esc is Stop');
});

test('Mac names are understood, in any order', () => {
  assert.equal(K.normalize('Option + shift+space'), 'Alt+Shift+Space');
  assert.equal(K.normalize('Shift+Cmd+m'), 'CommandOrControl+Shift+M');
  assert.equal(K.words('Alt+Shift+Space', true), 'Option, Shift and Space');
});

test('keys that would take something away from every app are refused, with the reason', () => {
  for (const bad of ['Shift+A', 'Shift+Space', 'CommandOrControl+C', 'K', 'Space', 'Left', 'Return', 'Control+Alt', 'CommandOrControl+Tab', 'CommandOrControl+Space', 'Alt+Bogus', 'CommandOrControl+Alt+Space', 'CommandOrControl+Shift+4']) assert.equal(K.check(bad, true).ok, false, bad);
  assert.match(K.check('Command+Option+Space', true).error, /Finder search/);
  for (const good of ['Control+Shift+Space', 'Control+Shift+K', 'Control+F5']) assert.deepEqual(K.check(good, true), { ok: true }, good);
  const old = K.check('Control+Option+Space', true);
  assert.equal(old.ok, true); assert.match(old.warn, /keyboard language/);
  assert.equal(K.check('Shift+A', false).ok, true, 'Windows has its own rules');
});

test('a Mac takes any other keys, one alone included, and says what they get in the way of', () => {
  const left = K.check('Option+Left', true);
  assert.equal(left.ok, true); assert.match(left.warn, /back a word/);
  for (const [keys, why] of [['Alt+E', /symbol or an accent/], ['Alt+Space', /Gemini and ChatGPT/], ['Control+Space', /keyboard language/], ['Control+Left', /Mission Control/], ['CommandOrControl+J', /Many apps/], ['F5', /fn key/], ['`', /cannot type/], ['Home', /cannot use/]]) {
    const r = K.check(keys, true); assert.equal(r.ok, true, keys); assert.match(r.warn, why, keys);
  }
  assert.equal(K.words('Alt+Left', true), 'Option and Left Arrow');
  assert.deepEqual(T.keycaps('Alt+Left', true), ['Option', 'Left Arrow']);
  assert.equal(K.alone('F5'), true); assert.equal(K.alone('Alt+Left'), false); assert.equal(K.alone(''), false);
});

test('press once: another press sends, nothing watches for letting go, and every word says so', () => {
  const main = read('index.js'), ui = read('renderer/renderer.js');
  const make = (set, accel, open) => new Function('TalkKey', 'store', 'ptt', 'IS_MAC', 'OPEN_MIC', /function pttOnce\(\) \{[^\n]*\}/.exec(main)[0] + '; return pttOnce();')(K, { getSettings: () => ({ pttOnce: set }) }, { accelerator: accel }, true, open);
  assert.equal(make(false, 'Alt+Left', false), false, 'Option+Left Arrow can be held');
  assert.equal(make(true, 'Alt+Left', false), true);
  assert.equal(make(false, 'F5', false), true, 'one key alone has no release to see');
  assert.equal(make(false, 'Alt+Left', true), true);
  assert.match(main, /if \(!IS_MAC \|\| pttOnce\(\) \|\| probeReady\(\)\) return;/);
  assert.match(main, /\(OPEN_MIC \|\| pttOnce\(\) \|\| !probeReady\(\)\) && Date\.now\(\) - ptt\.startedAt > 700\) pttStop\('toggle'\)/);
  assert.match(ui, /pttAgain \? 'Press again to send' : 'Release to send'/);
  const caps = Object.assign({}, mac, { once: true });
  for (const s of [S.key, S.guide, S.done]) { const c = T.card(s, { caps: Object.assign({ source: true }, caps) }); assert.doesNotMatch(JSON.stringify([c.body, c.spoken, c.ways]), /[Hh]old|let go/); }
  assert.match(read('../src/main-companion.js'), /for \(const key of \['openMic', 'pttOnce'/);
});

test('main: the Mac default is clear of macOS and of Pip\'s own keys', () => {
  const main = read('index.js');
  const usual = /const MAC_PTT_SHORTCUT = '([^']+)'/.exec(main)[1];
  assert.deepEqual(K.check(usual, true), { ok: true });
  const reserved = main.slice(main.indexOf('const RESERVED_SHORTCUTS'), main.indexOf('const KNOT_CORNERS'));
  assert.ok(!reserved.includes("'" + usual.toLowerCase() + "'"));
  assert.ok(reserved.includes("'" + /const MAC_TOGGLE_SHORTCUT = '([^']+)'/.exec(main)[1].toLowerCase() + "'"), 'nobody can pick show or hide as the talk key');
  assert.match(read('home/home.js'), /\['Show or hide',MAC_KEYS\?'Ctrl\+Shift\+P':/, 'and Settings names it');
  assert.doesNotMatch(usual, /^Alt\+(?:Shift\+)?Space$/, 'Gemini and the ChatGPT pet open with those');
  assert.ok(K.check('Alt+Shift+Space', true).warn, 'still allowed, with a word about Gemini');
});

test('Esc is Stop: held only while there is something to stop', () => {
  const main = read('index.js'), ui = read('renderer/renderer.js');
  assert.match(main, /if \(escBusy \|\| \(tour && tour\.stopPractice\)\) \{ stopEverything\('esc'\); send\('stop:all', \{\}\); return; \}/);
  assert.match(main, /if \(on\) armEsc\(\); else releaseEsc\(\);/);
  assert.match(main, /if \(!harness\.esc \|\| escBusy \|\|/, 'nothing else lets go of Esc while Pip is busy');
  assert.match(ui, /const want = pttHeld \|\| \(stoppable\(state\) && !captureOn\(\)\);/);
  assert.match(read('preload.js'), /'stop:all'/);
});

test('where he sits: Floating beside Island, never called Free, which is the free AI plan', () => {
  const c = T.card(S.home, { caps: mac });
  assert.deepEqual(c.choices.map((x) => x.label), ['Floating', 'Island']);
  assert.ok(c.choices.every((x) => x.text), 'each says what it is, so they can be compared');
  assert.doesNotMatch(JSON.stringify([c.title, c.body, c.spoken, c.choices.map((x) => [x.label, x.text])]), /\bfree\b/i);
  assert.ok(T.cachedLines(true).includes(c.spoken));
});

test('a line is heard to its end before the next: nothing in the intro follows one after a fixed time', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  const walk = main.slice(main.indexOf('async function tourDashboardDemo()'), main.indexOf('function tourEnd('));
  assert.match(walk, /talking = await tourSay\(stop\.line\)/);
  assert.match(walk, /let talking = await T\.said/, 'the card\'s own line ends before the walk talks');
  assert.doesNotMatch(walk, /sleep\(/);
  assert.doesNotMatch(main, /setTimeout\([^\n]*tourSay\(/);
  for (const line of T.cachedLines(true)) assert.ok(T.lineCapMs(line) > T.readMs(line) + 5000, line);
});

test('Home counts the tour as the cards do, and says no number where they show none', () => {
  const main = read('index.js'), home = read('home/home.js');
  const pub = main.slice(main.indexOf('function tourPublicState()'), main.indexOf('function tourNotifyHome()'));
  assert.match(pub, /Tour\.place\(tour\.step, tour\.caps\)/);
  assert.doesNotMatch(pub, /Tour\.OF/);
  assert.match(home, /\(st\.step\?', step '\+st\.step\+' of '\+st\.of:''\)/);
});

test('the name card has one Continue: the box has no button, and Continue sends what is typed', () => {
  for (const caps of [mac, Object.assign({}, mac, { whisper: false })]) assert.equal(T.card(S.key, { caps }).input.label, undefined);
  const r = read('renderer/renderer.js');
  assert.match(r, /a\.id === 'tour-next' && tourTyped\(\)\) \{ trMid\.querySelector\('\.tr-input'\)\.requestSubmit\(\)/);
});

test('the Mac hello waits for a TextEdit that is only just starting, and logs what macOS said', () => {
  const H = require('../src/mac-hello'), script = H.SCRIPT.join('\n');
  assert.ok(script.indexOf('launch') < script.indexOf('make new document'));
  assert.match(script, /k is not in \{-600, -609\}/, 'a refusal is never asked again');
  assert.match(H.readResult(1, '', 'execution error: TextEdit got an error: Application isn\u2019t running. (-600)').why, /^TextEdit not available: .*\(-600\)$/);
});

test('after the permissions the dashboard opens on Home and asks for the introduction, once somebody has not begun it', () => {
  const main = read('index.js'), host = read('../src/main-companion.js'), home = read('home/home.js'), page = read('home/index.html');
  const next = main.slice(main.indexOf('function tourNext() {'), main.indexOf('function tourTargetShown('));
  assert.match(next, /if \(tour\.permsOnly\) \{ tourPermsClose\(\); if \(!macPermsNeeded\(\)\) tourAfterPerms\(\); return; \}/, 'the card on its own');
  assert.match(next, /if \(tourInviteDue\(\)\) \{ tourPermsClose\(\); tourAfterPerms\(\); return; \}/, 'Continue in the setup');
  assert.match(main, /if \(from === 'resume' && !tour && tourInviteDue\(\) && !macPermsNeeded\(\) && !macAccessPending\(\)\)/, 'back from the restart, nothing left to allow');
  assert.match(main, /return IS_MAC && Tour\.shouldShow\(p\) && p\.tour_begun !== true;/, 'never again once begun, done or skipped');
  assert.match(host, /process\.platform === 'darwin' && !atLogin && api\.getPreferences\(\)\.tour_resume\) openHome\(\)/, 'the restart itself brings the window back');
  assert.match(host, /showIntro: invite =>/);
  assert.match(home, /if\(p&&p\.invite&&!\$\('#tour-card'\)\.hidden\)tourInvite\(true\)/);
  assert.ok(page.indexOf('id="tour-card"') < page.indexOf('class="d-grid"'), 'above everything else on Home');
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'home', 'pip-greeting.png')));
});

test('main: Mac talk keys nobody chose move to the new default, and chosen ones stay', () => {
  const main = read('index.js');
  const at = main.indexOf('function registerPttShortcut()'), fn = main.slice(at, main.indexOf('\n}\n', at) + 3);
  const consts = ['DEFAULT_PTT_SHORTCUT', 'MAC_PTT_SHORTCUT', 'MAC_OLD_PTT_SHORTCUT', 'LEGACY_PTT_SHORTCUT'].map((n) => new RegExp('^const ' + n + ' = .*$', 'm').exec(main)[0]).join('\n');
  const reserved = /const RESERVED_SHORTCUTS = new Set\(\[[\s\S]*?\]\);/.exec(main)[0];
  const falls = /const PTT_FALLBACKS = [\s\S]*?;/.exec(main)[0];
  const run = (shortcuts, taken = []) => new Function('shortcuts', 'taken', `const IS_MAC = true, SMOKE_RUN = false, ptt = {}, probe = null, dict = {}, console = { log() {} };
    const globalShortcut = { register: (a) => !taken.includes(a), unregister() {} }, store = { getSettings: () => ({ shortcuts }) };
    const createSTT = () => ({ available: false }), probeReady = () => false, applyProbeBase = () => {}, vkOf = () => 32, pttPressMac = () => {}, pttStart = () => {};
    const modifierChord = (a) => a === 'Control+Alt';
    ${consts}\n${reserved}\n${falls}\n${fn}\nregisterPttShortcut(); return ptt.accelerator;`)(shortcuts, taken);
  assert.equal(run({ ptt: 'Control+Alt' }), 'Control+Shift+Space', 'the stored default');
  assert.equal(run({ ptt: 'Alt+Shift+Space' }), 'Control+Shift+Space', 'the old Mac default');
  assert.equal(run({ ptt: 'Alt+Shift+Space', pttChosen: true }), 'Alt+Shift+Space');
  assert.equal(run({ ptt: 'Control+Shift+P', pttChosen: true }), 'Control+Shift+P', 'chosen before show or hide moved there');
  assert.equal(run({ ptt: 'Control+Alt' }, ['Control+Shift+Space']), 'Control+Shift+K', 'taken by another app');
});
