'use strict';
// 0.1.42: Hands is off for a new install (src/store.js, tested in store-save.test.js) and never
// switched on silently. It is offered once, to an install that updated and, after its first win, to a
// new one. The person is told once, in one line, what it does, how to stop it and where the switch is.
// Every consent card stays as it was: this file pins that too.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Tour = require('../src/tour');

const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const index = read('companion/index.js');

test('the told line: what it does, how to stop it, where the switch is; once, at the first Hands run', () => {
  const m = /const HANDS_TOLD_LINE = '([^']+)';/.exec(index);
  assert.ok(m);
  assert.match(m[1], /click and type for you/);
  assert.match(m[1], /Esc or say "stop"/);
  assert.match(m[1], /Settings, Voice, Hands/);
  assert.match(index, /if \(on\) \{ featureBegin\('hands'\); armEsc\(\); handsFirstNotice\(\); \}/);
  assert.match(index, /if \(store\.getSettings\(\)\.handsTold === true\) return;\n    store\.setSettings\(\{ handsTold: true \}\);/);
});

test('the tour card says Hands is on and where the switch is, only when it is on; its spoken line is unchanged', () => {
  const caps = { whisper: true, source: true, hands: true, english: true, voice: { installed: true } };
  const on = Tour.card(Tour.STEP.hands, { caps: { ...caps, handsOn: true } });
  const off = Tour.card(Tour.STEP.hands, { caps: { ...caps, handsOn: false } });
  assert.match(on.body, /Hands is on/);
  assert.match(on.body, /Settings, Voice, Hands/);
  assert.doesNotMatch(off.body, /Hands is on/);
  assert.equal(on.spoken, off.spoken, 'the voice line is pre-made and stays the same');
});

// The real function, lifted out of index.js and run over stand-ins.
function offerRig({ hands = false, handsOffered, winsTotal = 0, wins = {}, had = false, probe = true, free = true, setup = false, pop = true } = {}) {
  const fn = /function rtTryHandsOffer\(\) \{[\s\S]*?\n\}\n/.exec(index);
  assert.ok(fn);
  const saved = [], shown = [];
  const s = { hands, handsOffered };
  const env = {
    rtFree: () => free, setupActive: () => setup, probeReady: () => probe, routeLog: () => {}, WHATS_NEW_MS: 1, HANDS_OFFER_TEXT: 'x', focusGuard: null,
    store: { getSettings: () => s, setSettings: (p) => { saved.push(p); Object.assign(s, p); } },
    getRetention: () => ({ record: () => ({ winsTotal, wins }), hadBefore: () => had, handsOffered: () => false, handsOfferShown: () => {} }),
    rtShow: (hook, kicker, text, actions) => { if (!pop) return false; shown.push({ hook, actions }); return true; },
  };
  const run = new Function(...Object.keys(env), 'let handsOfferUp = false;\n' + fn[0] + '\nreturn rtTryHandsOffer;')(...Object.values(env));
  return { run, saved, shown };
}

test('the offer: a new install gets it once, and only after its first win', () => {
  const before = offerRig({ winsTotal: 0 });
  assert.equal(before.run(), false, 'nothing has worked yet');
  assert.equal(before.shown.length, 0);
  const after = offerRig({ winsTotal: 1 });
  assert.equal(after.run(), true);
  assert.equal(after.shown[0].hook, 'hands_offer');
  assert.deepEqual(after.shown[0].actions.map((a) => a.label), ['Turn on Hands', 'Not now']);
  assert.deepEqual(after.saved, [{ handsOffered: true }]);
  assert.equal(after.run(), false, 'once, pressed or not');
});

test('the offer: an install that had Nus before the update gets it once too, win or no win', () => {
  const r = offerRig({ winsTotal: 0, had: true });
  assert.equal(r.run(), true);
  assert.equal(r.run(), false);
});

// Someone who used Hands before this update and has it off now chose that: no "New:" offer for them.
test('the offer: never to an install that has already used Hands', () => {
  const r = offerRig({ winsTotal: 4, had: true, wins: { hands: 1, guide: 3 } });
  assert.equal(r.run(), false);
  assert.equal(r.shown.length, 0);
  assert.deepEqual(r.saved, [], 'not marked as shown');
  const other = offerRig({ winsTotal: 4, had: true, wins: { guide: 4 } });
  assert.equal(other.run(), true, 'other wins only: it still comes');
});

test('the offer: never with Hands on, never twice, never over something else, and a refused pop-up spends nothing', () => {
  for (const o of [{ hands: true }, { handsOffered: true }, { probe: false }, { free: false }, { setup: true }]) {
    const r = offerRig({ winsTotal: 3, had: true, ...o });
    assert.equal(r.run(), false, JSON.stringify(o));
    assert.equal(r.shown.length, 0);
  }
  const held = offerRig({ winsTotal: 3, pop: false });   // the holdout, or the budget is spent
  assert.equal(held.run(), false);
  assert.deepEqual(held.saved, [], 'not marked as shown');
});

test('the offer spends the shared budget and never reaches the no-pop-up holdout or a quiet spell', () => {
  const { createRetention } = require('../src/retention');
  const os = require('os');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-offer-'));
  const on = createRetention({ file: path.join(dir, 'on.json'), nudgeGroup: () => 'on' });
  const off = createRetention({ file: path.join(dir, 'off.json'), nudgeGroup: () => 'off' });
  assert.equal(on.canPop('hands_offer'), true);
  assert.equal(off.canPop('hands_offer'), false);
  on.popped('hands_offer');
  assert.equal(on.canPop('knot_report'), false, 'it took the day');
  fs.rmSync(dir, { recursive: true, force: true });
  assert.match(index, /if \(rtTryWhatsNew\(\)\) return true;\n  if \(rtTryHandsOffer\(\)\) return true;/);
  const text = /const HANDS_OFFER_TEXT = '([^']+)';/.exec(index)[1];
  assert.match(text, /^New: I can click and type for you\. /);
  assert.match(text, /I ask before I click a button named send, buy or delete, and I never click in a box marked as a password or type a line into it\./);
  assert.match(text, /Say "open Notepad and type hello" and watch\./, 'words that run with no question back');
  assert.match(text, /Settings, Voice, Hands/);
});

test('the app promises no more than it does: the Hands card, password boxes, closing an app, the dictation keys', () => {
  for (const f of ['companion/index.js', 'companion/src/self-manual.js', 'companion/src/tour.js', 'companion/home/index.html']) {
    assert.doesNotMatch(read(f), /asks? (?:first )?before anything that sends|never touch(?:es)? a password (?:box|field)|open or close an app|on your mouse/i, f);
  }
  const M = require('../src/self-manual');
  for (const list of [M.SETTINGS, M.FEATURES]) assert.match(list.find((x) => x.id === 'hands').what, /before it clicks a button named send, buy or delete/);
  const st = { version: '0', talkKey: 'Control+Alt', hands: true, settings: {} };
  assert.match(M.answer({ topic: 'hands_status' }, st).text, /I ask before I click a button named send, buy or delete/);
  const does = M.answer({ topic: 'capabilities' }, st);
  assert.match(does.text, /open an app, go to a site/);
  assert.match(does.text, /when Dictation is on: hold Ctrl and Win/, 'dictation is on for half of new installs');
  assert.match(M.answer({ topic: 'keys' }, st).speak, /Ctrl and Win to dictate, when Dictation is on/);
  assert.match(require('../src/tour').HANDS_DONE_LINE, /With Hands on, /, 'the demo ran with Hands off: the line may not promise it is on');
});

test('how an install got Hands is told in a fixed label: the offer, Settings, or the words', () => {
  const fn = /function applySettingsPatch\(patch, from\) \{[\s\S]*?\n\}\n/.exec(index);
  assert.ok(fn, 'applySettingsPatch takes where the change came from');
  const got = /const HANDS_FROM = (\{[^}]+\});/.exec(index);
  assert.ok(got);
  assert.deepEqual(new Function('return ' + got[1])(), { offer: 'hands_offer', settings: 'hands_settings', voice: 'hands_voice' });
  const note = /function noteHandsOn\([\s\S]*?\n\}\n/.exec(index);
  assert.ok(note);
  const sent = [], saved = [];
  const run = new Function('HANDS_FROM', 'noteHook', 'store', note[0] + '\nreturn noteHandsOn;')(new Function('return ' + got[1])(), (k, h) => sent.push([k, h]), { setSettings: (p) => saved.push(p) });
  run(false, { hands: true }, 'offer');
  run(false, { hands: true }, 'voice');
  run(false, { hands: true });                    // the dashboard passes no second argument
  run(false, { hands: true }, { anything: 1 });   // never a label that is not on the list
  run(true, { hands: true }, 'offer');            // it was on already
  run(false, { hands: false }, 'voice');
  run(false, { sounds: true });
  run(false, null);
  assert.deepEqual(sent, [['used', 'hands_offer'], ['used', 'hands_voice'], ['used', 'hands_settings'], ['used', 'hands_settings']]);
  assert.deepEqual(saved.filter((p) => p.handsFrom).map((p) => p.handsFrom), ['offer', 'voice', 'settings', 'settings']);
  assert.equal(saved.filter((p) => p.handsOffered === true).length, 4, 'each real change marks the switch as known');
  assert.match(index, /applySettingsPatch\(\{ hands: true \}, 'offer'\)/);
  assert.match(index, /applySettingsPatch\(\{ \[sv\.key\]: sv\.on \}, 'voice'\)/);
  const { HOOKS } = require('../src/stats');
  for (const h of ['hands_offer', 'hands_settings', 'hands_voice']) assert.ok(HOOKS.includes(h), h);
});

test('nothing in the app says Hands starts on', () => {
  const home = read('companion/home/index.html');
  const handsRow = home.slice(home.indexOf('<input id="hands"'), home.indexOf('<input id="tasks"'));
  assert.match(handsRow, /Off until you turn it on\./, 'what Settings says');
  assert.doesNotMatch(handsRow, /from the start|since 0\.1\.42|new install/i);
  for (const f of ['companion/index.js', 'companion/src/store.js', 'companion/src/tour.js', 'companion/src/self-manual.js', 'companion/home/index.html', 'companion/home/home.js']) {
    assert.doesNotMatch(read(f), /Hands (?:is|starts|comes) on (?:by default|for a new)|new install(?:'s default| \([^)]*\): Hands starts on)|handsFrom = 'new'|handsFrom === 'new'/i, f);
  }
});

test('the consent gate is untouched: the risky labels, money and keys still ask', () => {
  const C = require('../src/hands/consent');
  assert.ok(C.preview({ name: 'click', args: { text: 'Send' } }, { targetName: 'Send' }), 'Send asks');
  assert.ok(C.preview({ name: 'click', args: { text: 'Place order' } }, { targetName: 'Place order' }), 'buying asks');
  assert.ok(C.preview({ name: 'press', args: { keys: 'ctrl+enter' } }, {}), 'a sending key asks');
  assert.equal(C.preview({ name: 'click', args: { text: 'Search' } }, { targetName: 'Search' }), null, 'a plain click does not');
});

test('no em dashes in the new lines', () => {
  for (const m of index.matchAll(/const (HANDS_TOLD_LINE|HANDS_OFFER_TEXT) = '([^']+)';/g)) assert.doesNotMatch(m[2], /—/);
});
