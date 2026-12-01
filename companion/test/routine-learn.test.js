// Noticing a routine (src/reflex/learn.js): the same things opened at the
// start of three days, offered once; never what was turned down or is saved.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { candidate, openers, MIN_DAYS, START_WINDOW_MS } = require('../src/reflex/learn');
const { signature } = require('../src/reflex/routines');

const MIN = 60000;
const at = (d, h = 9, min = 0) => new Date(2026, 10, d, h, min, 0).getTime(); // November 2026, local
const excel = { intent: 'open_app', label: 'Excel', appKey: 'excel', appName: 'Excel' };
const gmail = { intent: 'open_site', label: 'Gmail', url: 'https://mail.google.com/mail/u/0' };
const spotify = { intent: 'open_app', label: 'Spotify', appKey: 'spotify', appName: 'Spotify' };
const act = (t, step) => ({ id: 'a' + t, at: t, kind: 'action', step, text: step.label || step.intent });
const ask = (t, text) => ({ id: 'q' + t, at: t, kind: 'ask', text });
// A morning: an ask, then the launches a few minutes apart.
const morningOf = (d, steps, startH = 9) => [ask(at(d, startH), 'good morning')].concat(steps.map((s, i) => act(at(d, startH, 2 + i * 3), s)));
const NOW = at(25, 9, 30);

test('three days including today is a candidate, in the usual order', () => {
  const entries = [].concat(morningOf(23, [excel, gmail]), morningOf(24, [excel, gmail]), morningOf(25, [gmail, excel]));
  const c = candidate(entries, { now: NOW });
  assert.equal(MIN_DAYS, 3);
  assert.deepEqual(c.steps.map((s) => s.label), ['Excel', 'Gmail'], 'Excel usually comes first');
  assert.equal(c.days, 3);
  assert.equal(c.signature, signature([excel, gmail]));
});

test('two days is not a candidate', () => {
  const entries = [].concat(morningOf(24, [excel]), morningOf(25, [excel]));
  assert.equal(candidate(entries, { now: NOW }), null);
});

test('three days that do not include today are not offered today', () => {
  const entries = [].concat(morningOf(21, [excel]), morningOf(22, [excel]), morningOf(23, [excel]), [ask(at(25, 9), 'hello')]);
  assert.equal(candidate(entries, { now: NOW }), null);
});

test('only the launches seen on three days are offered', () => {
  const entries = [].concat(morningOf(23, [excel, spotify]), morningOf(24, [excel]), morningOf(25, [excel, spotify]));
  const c = candidate(entries, { now: NOW });
  assert.deepEqual(c.steps.map((s) => s.label), ['Excel']);
});

test('a launch outside the first 45 minutes of the day does not count', () => {
  const late = (d) => [ask(at(d, 9), 'hi'), act(at(d, 9) + START_WINDOW_MS + MIN, excel)];
  const entries = [].concat(morningOf(23, [excel]), late(24), morningOf(25, [excel]));
  assert.equal(candidate(entries, { now: NOW }), null, 'the 24th opened Excel 46 minutes in');
  // The window starts at the first thing they did, not at midnight.
  const lateStart = [].concat(morningOf(23, [excel], 14), morningOf(24, [excel], 20), morningOf(25, [excel], 8));
  assert.equal(candidate(lateStart, { now: at(25, 8, 30) }).days, 3);
});

test('a declined signature is never returned, nor a part or a bigger version of it', () => {
  const entries = [].concat(morningOf(23, [excel, gmail]), morningOf(24, [excel, gmail]), morningOf(25, [excel, gmail]));
  const sig = signature([excel, gmail]);
  assert.equal(candidate(entries, { now: NOW, declined: [sig] }), null);
  assert.ok(candidate(entries, { now: NOW, declined: ['open_app:word'] }), 'an unrelated no does not block it');
  assert.equal(candidate(entries, { now: NOW, declined: [signature([excel, gmail, spotify])] }), null, 'already said no to more than this');
  assert.equal(candidate(entries, { now: NOW, declined: [signature([excel])] }), null, 'already said no to part of this');
});

test('a pattern a saved routine already covers is not returned', () => {
  const entries = [].concat(morningOf(23, [excel, gmail]), morningOf(24, [excel, gmail]), morningOf(25, [excel, gmail]));
  assert.equal(candidate(entries, { now: NOW, known: [{ name: 'Study', steps: [gmail, spotify, excel] }] }), null);
  assert.ok(candidate(entries, { now: NOW, known: [{ name: 'Half', steps: [excel] }] }), 'a routine with only some of it does not');
  assert.ok(candidate(entries, { now: NOW, known: [{ name: 'Broken' }] }));
});

test('nothing when today has no opening launches', () => {
  const past = [].concat(morningOf(22, [excel]), morningOf(23, [excel]), morningOf(24, [excel]));
  assert.equal(candidate(past.concat([ask(at(25, 9), 'what is due')]), { now: NOW }), null, 'only an ask today');
  assert.equal(candidate(past, { now: NOW }), null, 'nothing at all today');
  assert.equal(candidate([], { now: NOW }), null);
  assert.equal(candidate(null, { now: NOW }), null);
});

test('only actions count: an ask that names an app is not a launch', () => {
  const day = (d) => [ask(at(d, 9), 'open excel'), { id: 'x' + d, at: at(d, 9, 1), kind: 'action', step: { intent: 'type_text' } }];
  assert.equal(candidate([].concat(day(23), day(24), day(25)), { now: NOW }), null);
});

test('days older than the lookback are not counted', () => {
  const entries = [].concat(morningOf(10, [excel]), morningOf(11, [excel]), morningOf(25, [excel]));
  assert.equal(candidate(entries, { now: NOW }), null);
  assert.ok(candidate(entries, { now: NOW, lookbackDays: 20 }));
});

test('the diary order (newest first) does not matter', () => {
  const entries = [].concat(morningOf(23, [excel, gmail]), morningOf(24, [excel, gmail]), morningOf(25, [excel, gmail])).reverse();
  assert.deepEqual(candidate(entries, { now: NOW }).steps.map((s) => s.label), ['Excel', 'Gmail']);
});

test('openers: once each per day, in order, only launches in the window', () => {
  const entries = [ask(at(25, 9), 'hi'), act(at(25, 9, 1), excel), act(at(25, 9, 2), excel), act(at(25, 9, 3), gmail), act(at(25, 11), spotify)];
  const m = openers(entries);
  assert.deepEqual(Array.from(m.keys()), ['2026-11-25']);
  assert.deepEqual(m.get('2026-11-25').steps.map((s) => s.label), ['Excel', 'Gmail']);
  assert.deepEqual(openers(entries, { windowMs: 3 * 60 * MIN }).get('2026-11-25').steps.map((s) => s.label), ['Excel', 'Gmail', 'Spotify']);
});
