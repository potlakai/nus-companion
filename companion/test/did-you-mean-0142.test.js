'use strict';
// Never go silent on a bad hearing (0.1.42, phase 2 D). What was heard is always shown, the Knot asks
// to hear it again, and up to three "Did you mean" choices run only when picked.
// Typed asks that match nothing get the same.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const D = require('../src/did-you-mean');
const S = require('../src/stats');

const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const index = read('companion/index.js');
const APPS = [{ name: 'Google Chrome', describe: 'Google Chrome (chrome, the browser)' }, { name: 'Spotify', describe: 'Spotify' },
  { name: 'Notepad', describe: 'Notepad (notepad, note pad)' }, { name: 'Discord' }];

test('choices: an installed app by the sound of its name, a site, the closest quick command, the last similar ask', () => {
  assert.deepEqual(D.candidates('oogle crome', { apps: APPS })[0], { label: 'Open Google Chrome', text: 'open Google Chrome' }, 'as people type it');
  assert.equal(D.candidates('can u open oogle crome', { apps: APPS })[0].text, 'open Google Chrome');
  assert.equal(D.candidates('close spotifi', { apps: APPS })[0].text, 'close Spotify');
  assert.equal(D.candidates('youtub', { apps: APPS })[0].text, 'go to youtube');
  assert.equal(D.candidates('pauze', { apps: APPS })[0].text, 'pause');
  assert.equal(D.candidates('whare did i leve off', { apps: APPS })[0].label, 'Where did I leave off');
  assert.equal(D.candidates('opn notpad', { apps: [], recent: [{ text: 'open notepad' }] })[0].text, 'open notepad');
  assert.deepEqual(D.candidates('blorp', { apps: APPS }), [], 'nothing close: no choices, only "say it again"');
  assert.ok(D.candidates('spotfy', { apps: APPS }).length <= 3);
  assert.deepEqual(D.candidates('', { apps: APPS }), []);
});

test('a pick only by number or ordinal; a yes never runs a guess; anything else is a new ask', () => {
  assert.deepEqual(['one', '2', 'the second', 'number three', 'yes', 'yeah do it', 'sure', 'Three.', 'four', 'open chrome', 'two of them'].map((t) => D.pickOf(t, 3)), [0, 1, 1, 2, -1, -1, -1, 2, -1, -1, -1]);
  assert.equal(D.pickOf('three', 2), -1, 'only as many as were shown');
});

test('the host: every not-caught path shows what was heard and asks again; nothing runs by itself', () => {
  assert.match(index, /if \(!out\.fired && !out\.down && !out\.held && !out\.offer && !openMicSource\(source\)\) notCaught\(text, source\);/);
  assert.match(index, /routeLog\('one unknown word, not sent: "' \+ kind\.text\.slice\(0, 40\) \+ '"'\); if \(!openMicSource\(source\)\) notCaught\(kind\.text, source\);/);
  assert.equal((index.match(/notCaught\('', 'voice'\)/g) || []).length, 3, 'the three empty hearings');
  const fn = /function notCaught\(heard, source\) \{[\s\S]*?\n\}\n/.exec(index)[0];
  assert.match(fn, /'I heard "' \+ said\.slice\(0, 80\) \+ '"\.'/, 'what was heard is shown');
  assert.match(fn, /Say it again\?/);
  assert.match(fn, /Or say it again\./);
  assert.doesNotMatch(fn, /routeUtterance\(/, 'showing the card runs nothing');
  assert.match(index, /if \(p && p\.action && \/\^dym-\[0-2\]\$\/\.test\(String\(p\.action\)\)\) \{ dymPick\(/);
  assert.match(index, /i = require\('\.\/src\/did-you-mean'\)\.pickOf\(text, p\.cands\.length\);/);
  assert.match(index, /const DYM_MS = 60000;/);
  assert.match(index, /if \(Date\.now\(\) - p\.at < DYM_MS && !openMicSource\(source\) && !\(agent && agent\.asking\(\)\)\)/, 'never from the room mic or over a Hands card');
  assert.match(index, /function guideDismiss\(reason\) \{\n  fileContext = null;\n  \/\/ [^\n]*\n  dymPending = null;/, 'a card that goes takes its choices');
  assert.equal(NOT_CAUGHT_FLASHES(), 0, 'no ask path ends on the old silent flash');
});
function NOT_CAUGHT_FLASHES() { return (index.match(/flash\(NOT_CAUGHT_LINE/g) || []).length + (index.match(/flash\('I did not catch that\.', 2500\)/g) || []).length; }

test('stats: asked to repeat, did-you-mean shown, picked; fixed labels only, through the waiting list', async () => {
  assert.deepEqual(S.HEAR_PROMPTS, ['repeat', 'dym_shown', 'dym_picked']);
  assert.ok(S.EVENTS.has('hear_prompt') && S.PROP_KEYS.has('prompt') && S.ELEVENTH.has('hear_prompt'));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-dym-'));
  const calls = [];
  const stats = S.createStats({ userData: dir, settings: { get: () => ({}), set() {} }, appVersion: '0.1.42', platform: 'win32', packaged: true, env: {},
    fetch: async (u, i) => { calls.push(JSON.parse(i.body)); return { status: 204 }; }, setInterval: () => ({ unref() {} }), clearInterval() {} });
  await stats.hearPrompt('dym_shown'); await stats.hearPrompt('dym_picked'); await stats.hearPrompt('open chrome');
  assert.deepEqual(calls.map((c) => [c.name, c.props]), [['hear_prompt', { prompt: 'dym_shown' }], ['hear_prompt', { prompt: 'dym_picked' }]]);
  fs.rmSync(dir, { recursive: true, force: true });
  assert.match(read('src/main-companion.js'), /onHearPrompt: kind => stats\.hearPrompt\(kind\),/);
});

test('no choice that cannot work: "go to google" is cut as the start of a search, so it is never offered', () => {
  const src = read('companion/src/reflex/index.js');
  const dangling = new Function('return ' + /const DANGLING = (\/[^\n]+\/i);/.exec(src)[1])();
  assert.ok(dangling.test('go to google'), 'that is why');
  for (const t of ['go to googl', 'go to googles', 'open googl', 'go to gogle', 'googel']) {
    assert.ok(!D.candidates(t, { apps: APPS }).some((c) => /google$/i.test(c.text)), t);
  }
  for (const k of Object.keys(D.SITES)) assert.ok(!dangling.test('go to ' + k), k);
  for (const q of D.QUICK) assert.ok(!dangling.test(q), q);
});

test('any other bubble takes the choices with it, and the Hands offer\'s buttons go with its card', () => {
  const src = /\nfunction send\(channel, data\) \{[\s\S]*?\n\}\n/.exec(index)[0];
  // IS_MAC: the public send() has a Mac-only line; this runs it as Windows.
  const S2 = new Function('const IS_MAC = false; let dymPending = null, handsOfferUp = false, agent = null, tour = null, win = null, companionVoiceEnabled = true, speakMuteUntil = 0, listener = null, speechTurn = 0; const hooks = {}, ptt = {}, speechOwner = new Map();'
    + src + 'return { send, set: () => { dymPending = { cands: [] }; handsOfferUp = true; }, get: () => [!!dymPending, handsOfferUp] };')();
  S2.set(); S2.send('guide:bubble', { text: 'an answer' });
  assert.deepEqual(S2.get(), [false, false]);
  S2.set(); S2.send('guide:bubble', { text: 'x', kicker: 'say it again' });
  assert.deepEqual(S2.get(), [true, false], 'its own card keeps the choices');
  S2.set(); S2.send('guide:done', {});
  assert.equal(S2.get()[1], false);
  S2.set(); S2.send('guide:hint', { text: 'Opened Notepad' });
  assert.deepEqual(S2.get(), [true, true], 'a line of text leaves the card');
});

// Left out of 0.1.42: the typo check also asked about ordinary sentences (one that ends in a full stop,
// some folder names). An ask a letter or two off a quick command goes on as in 0.1.41.
test('no typo check in this release: a fresh ask goes on as before, and a not-caught card says it did not catch it', () => {
  assert.equal(D.nearQuick, undefined, 'did-you-mean has no typo check');
  for (const w of ['slipAsk', 'slipOf', 'slipSure', 'Just as I said it']) assert.ok(!index.includes(w), w);
  const ra = /function routeAnswer\(kind, text, source, heardAt\) \{[\s\S]*?\n\}\n/.exec(index)[0];
  assert.doesNotMatch(ra, /slip/i, 'routeAnswer asks nothing first');
  const slow = /function routeUtteranceSlow\(text, source, heardAt\) \{[\s\S]*?\n\}\n/.exec(index)[0];
  const q = slow.split('\n').find((l) => l.includes('-> queued behind Hands'));
  assert.doesNotMatch(q, /Say it again when this is done/, 'a task said while Hands works queues as before');
  assert.ok(q.indexOf('submitHandsTask(kind.text, source)') > 0);
  const fn = /function notCaught\(heard, source\) \{[\s\S]*?\n\}\n/.exec(index);
  assert.ok(fn, 'the card takes no choices from outside');
  assert.match(fn[0], /'I did not catch that\. Did you mean ' \+ cands\[0\]\.label/);
});

// The card itself, run: the app's own notCaught and dymPick over stand-ins, so a fault in the card
// (a second press that runs again, a typed card read aloud, a button that runs another choice) is noticed.
test('the card for a bad hearing, run: numbered choices, read aloud only when spoken, nothing runs until one pick, and a pick runs once', () => {
  const src = /\nconst DYM_MS = 60000;[\s\S]*?\nfunction dymPick\(i\) \{[\s\S]*?\n\}\n/.exec(index)[0];
  const sent = [], routed = [], closed = [], lines = [], stats = [];
  const env = { require: (p) => (p === './src/did-you-mean' ? D : { prettyKey: () => 'Ctrl + Alt' }), handsAppList: () => APPS,
    send: (ch, p) => sent.push([ch, p]), flash: (t) => lines.push(t), routeLog: () => {}, guideDismiss: (why) => closed.push(why),
    routeUtterance: (t, s) => routed.push([t, s]), recentAsks: [], ptt: {}, store: { getSettings: () => ({ shortcuts: {} }) }, DEFAULT_PTT_SHORTCUT: 'Control+Alt',
    hooks: { onHearPrompt: (k) => stats.push(k) } };
  const api = new Function(...Object.keys(env), src + '\nreturn { notCaught, dymPick, pending: () => dymPending };')(...Object.values(env));
  api.notCaught('oogle crome', 'voice');
  const card = sent[0][1];
  assert.equal(sent[0][0], 'guide:bubble');
  assert.equal(card.text, 'I heard "oogle crome". Did you mean one of these? Or say it again.');
  assert.equal(card.kicker, 'say it again');
  assert.deepEqual(card.actions.map((a) => [a.id, a.label]), [['dym-0', '1. Open Google Chrome'], ['dismiss', 'None of these']]);
  assert.equal(card.speak, 'I did not catch that. Did you mean Open Google Chrome?');
  assert.deepEqual(routed, [], 'showing the card runs nothing');
  assert.deepEqual(stats, ['dym_shown']);
  assert.equal(api.dymPick(9), false, 'a number that is not there');
  assert.deepEqual(routed, []);
  api.notCaught('oogle crome', 'voice');
  assert.equal(api.dymPick(0), true);
  assert.deepEqual(routed, [['open Google Chrome', 'voice']]);
  assert.deepEqual(closed, ['dym']);
  assert.equal(api.dymPick(0), false, 'a second press');
  assert.equal(routed.length, 1);
  // Typed: the same card, never read aloud, and the pick goes on as typed.
  sent.length = 0; routed.length = 0;
  api.notCaught('oogle crome', 'typed');
  assert.equal(sent[0][1].speak, undefined);
  api.dymPick(0);
  assert.deepEqual(routed, [['open Google Chrome', 'typed']]);
  // Nothing close: no choices, one OK button. Nothing heard: one quiet line, no card.
  sent.length = 0;
  api.notCaught('blorp', 'voice');
  assert.equal(sent[0][1].text, 'I heard "blorp". Say it again?');
  assert.deepEqual(sent[0][1].actions.map((a) => a.id), ['dismiss']);
  assert.equal(sent[0][1].speak, 'I did not catch that. Say it again?');
  assert.equal(api.pending(), null);
  sent.length = 0;
  api.notCaught('', 'voice');
  assert.equal(sent.length, 0);
  assert.match(lines[0], /^I did not hear any words\. Hold Ctrl \+ Alt and say it again\.$/);
});

test('no em dashes', () => { assert.doesNotMatch(read('companion/src/did-you-mean.js'), /—/); });
