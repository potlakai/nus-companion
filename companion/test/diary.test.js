// The diary (src/diary.js): what is kept and what never is, the caps, and
// "where you left off" across a midnight, a week and a half-hour break.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createDiary, askText, looksLikeCode, stepOf, whenWords, MAX_ENTRIES, MAX_AGE_MS, TEXT_MAX } = require('../src/diary');

const MIN = 60000;
const DAY = 86400000;
// Local times, so the day boundaries are the ones the person sees.
const at = (m, d, h = 9, min = 0) => new Date(2026, m - 1, d, h, min, 0).getTime();

function rig(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-diary-'));
  const file = path.join(dir, 'diary.jsonl');
  const clock = { t: opts.t || at(11, 25, 9) }; // Wed 25 Nov 2026
  const on = { v: true };
  const make = () => createDiary({ file, now: () => clock.t, enabled: () => on.v });
  return { d: make(), make, file, clock, on, raw: () => (fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : ''), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('askText: plain words kept, sensitive and typed words not', () => {
  assert.deepEqual(askText('  what is   due this week? '), { text: 'what is due this week?' });
  assert.equal(askText(''), null);
  assert.equal(askText('   '), null);
  assert.deepEqual(askText('my password is hunter2'), { text: '', private: true });
  assert.deepEqual(askText('remember my card 4111 1111 1111 1111'), { text: '', private: true });
  assert.deepEqual(askText('my ssn is 123-45-6789'), { text: '', private: true });
  for (const t of ['type hello world', 'write dear professor', 'please type my address', 'can you write the intro for me', 'hey nus, dictate this', 'OK so enter 42']) {
    assert.deepEqual(askText(t), { text: '', typed: true }, t);
  }
  // "write" mid-sentence is not typing.
  assert.deepEqual(askText('how do I write a cover letter'), { text: 'how do I write a cover letter' });
  const long = askText('a'.repeat(500));
  assert.equal(long.text.length, TEXT_MAX);
  assert.ok(long.text.endsWith('…'));
});

test('stepOf: labelled steps keep what was opened, type_text keeps nothing', () => {
  assert.equal(stepOf(null), null);
  assert.equal(stepOf({}), null);
  assert.deepEqual(stepOf({ intent: 'type_text', text: 'my secret essay', label: 'my secret essay' }), { intent: 'type_text' });
  assert.deepEqual(stepOf({ intent: 'snap_left', label: 'Snap left' }), { intent: 'snap_left' });
  assert.deepEqual(stepOf({ intent: 'open_app', appKey: 'excel', appName: 'Excel', label: 'Excel' }), { intent: 'open_app', label: 'Excel', appKey: 'excel', appName: 'Excel' });
  assert.deepEqual(stepOf({ intent: 'open_site', url: 'https://mail.google.com', label: 'Gmail' }), { intent: 'open_site', label: 'Gmail', url: 'https://mail.google.com' });
  // A search for something sensitive keeps only that a search happened.
  assert.deepEqual(stepOf({ intent: 'web_search', label: 'reset my password' }), { intent: 'web_search' });
});

test('whenWords: today, yesterday, a weekday, then a date', () => {
  const wedEarly = at(11, 25, 0, 5);
  assert.equal(whenWords('2026-11-25', wedEarly), 'Earlier today');
  assert.equal(whenWords('2026-11-24', wedEarly), 'Yesterday');
  assert.equal(whenWords('2026-11-23', wedEarly), 'On Monday');
  assert.equal(whenWords('2026-11-19', wedEarly), 'On Thursday');
  assert.equal(whenWords('2026-11-18', wedEarly), 'On Nov 18');
  assert.equal(whenWords('2026-10-31', wedEarly), 'On Oct 31');
});

test('a sensitive ask keeps no words, in memory or in the file', () => {
  const { d, raw, done } = rig();
  const e = d.note({ kind: 'ask', text: 'my password is hunter2' });
  assert.equal(e.text, '');
  assert.equal(e.private, true);
  assert.ok(!raw().includes('hunter2'));
  done();
});

test('a "type ..." or "write ..." ask keeps no words', () => {
  const { d, raw, done } = rig();
  const a = d.note({ kind: 'ask', text: 'type dear professor smith' });
  const b = d.note({ kind: 'ask', text: 'write I will be late today' });
  assert.equal(a.text, ''); assert.equal(a.typed, true);
  assert.equal(b.text, ''); assert.equal(b.typed, true);
  assert.ok(!/professor|late today/.test(raw()));
  done();
});

test('a type_text step keeps no text', () => {
  const { d, raw, done } = rig();
  const e = d.note({ kind: 'action', step: { intent: 'type_text', text: 'secret words here', label: 'secret words here' } });
  assert.deepEqual(e.step, { intent: 'type_text' });
  assert.equal(e.text, 'type text');
  assert.ok(!raw().includes('secret words'));
  done();
});

test('unknown kinds, empty asks and steps with no intent are not kept', () => {
  const { d, done } = rig();
  assert.equal(d.note({ kind: 'screen', text: 'whatever' }), null);
  assert.equal(d.note({ kind: 'ask', text: '  ' }), null);
  assert.equal(d.note({ kind: 'action', step: {} }), null);
  assert.equal(d.note(null), null);
  assert.equal(d.count, 0);
  done();
});

test('a find is kept unless it looks sensitive, with where it was', () => {
  const { d, done } = rig();
  const e = d.note({ kind: 'found', text: 'Your OA from Acme is ready', where: 'Gmail' });
  assert.equal(e.text, 'Your OA from Acme is ready');
  assert.equal(e.where, 'Gmail');
  assert.equal(d.note({ kind: 'found', text: 'Your new password is X9!k' }), null);
  done();
});

test('entries survive a reload from the file, newest first', () => {
  const { d, make, clock, done } = rig();
  d.note({ kind: 'ask', text: 'open excel' });
  clock.t += MIN;
  d.note({ kind: 'action', step: { intent: 'open_app', appKey: 'excel', appName: 'Excel', label: 'Excel' } });
  clock.t += MIN;
  d.note({ kind: 'routine', name: 'Morning routine' });
  const again = make();
  assert.equal(again.count, 3);
  assert.deepEqual(again.list().map((e) => e.kind), ['routine', 'action', 'ask']);
  assert.deepEqual(again.list({ kinds: ['ask'] }).map((e) => e.text), ['open excel']);
  assert.equal(again.list({ limit: 1 })[0].kind, 'routine');
  done();
});

test('a torn last line is skipped and the rest loads', () => {
  const { d, make, file, done } = rig();
  d.note({ kind: 'ask', text: 'first' });
  d.note({ kind: 'ask', text: 'second' });
  fs.appendFileSync(file, '{"id":"abc","at":17');
  const again = make();
  assert.deepEqual(again.list().map((e) => e.text), ['second', 'first']);
  // A line that parses but is not an entry is skipped too.
  fs.appendFileSync(file, '\n{"kind":"ask"}\nnot json\n');
  assert.equal(make().count, 2);
  done();
});

test('cap by count: never more than MAX_ENTRIES after a load', () => {
  const { make, file, clock, raw, done } = rig();
  const lines = [];
  for (let i = 0; i < MAX_ENTRIES + 50; i++) lines.push(JSON.stringify({ id: 'e' + i, at: clock.t - (MAX_ENTRIES + 50 - i) * 1000, kind: 'ask', text: 'ask ' + i }));
  fs.writeFileSync(file, lines.join('\n') + '\n');
  const d = make();
  assert.equal(d.count, MAX_ENTRIES);
  assert.equal(d.list({ limit: 1 })[0].text, 'ask ' + (MAX_ENTRIES + 49), 'the newest are kept');
  assert.equal(raw().trim().split('\n').length, MAX_ENTRIES, 'and the file is rewritten');
  done();
});

test('cap by count while running: the file is trimmed past the slack', () => {
  const { d, make, clock, done } = rig();
  for (let i = 0; i < MAX_ENTRIES + 101; i++) { clock.t += 1000; d.note({ kind: 'ask', text: 'ask ' + i }); }
  assert.equal(d.count, MAX_ENTRIES);
  assert.equal(make().count, MAX_ENTRIES);
  done();
});

test('cap by age: older than 45 days is dropped, at load and while running', () => {
  const { d, make, clock, done } = rig();
  d.note({ kind: 'ask', text: 'old one' });
  clock.t += MAX_AGE_MS + MIN;
  assert.equal(make().count, 0, 'dropped at load');
  // The same diary object, never reloaded, after more than a day of slack.
  clock.t += DAY;
  d.note({ kind: 'ask', text: 'new one' });
  assert.deepEqual(d.list().map((e) => e.text), ['new one']);
  assert.deepEqual(make().list().map((e) => e.text), ['new one']);
  done();
});

test('remove one line and clear all of it', () => {
  const { d, make, done } = rig();
  const a = d.note({ kind: 'ask', text: 'keep me' });
  const b = d.note({ kind: 'ask', text: 'drop me' });
  assert.equal(d.remove(b.id), true);
  assert.equal(d.remove('nope'), false);
  assert.deepEqual(make().list().map((e) => e.id), [a.id]);
  d.note({ kind: 'ask', text: 'another' });
  assert.equal(d.clear(), 2);
  assert.equal(d.count, 0);
  assert.equal(make().count, 0);
  done();
});

test('tag adds the app in front to an entry already written', () => {
  const { d, make, done } = rig();
  const e = d.note({ kind: 'ask', text: 'summarize this' });
  assert.equal(d.tag(e.id, { app: 'Firefox', feature: 'summarize' }), true);
  assert.equal(d.tag('nope', { app: 'x' }), false);
  const back = make().list()[0];
  assert.equal(back.app, 'Firefox');
  assert.equal(back.feature, 'summarize');
  done();
});

test('the enabled callback off writes nothing', () => {
  const { d, on, file, done } = rig();
  on.v = false;
  assert.equal(d.note({ kind: 'ask', text: 'open excel' }), null);
  assert.equal(d.note({ kind: 'action', step: { intent: 'open_app', appName: 'Excel' } }), null);
  assert.equal(fs.existsSync(file), false);
  assert.equal(d.panel().on, false);
  done();
});

test('leftOff: null with an empty diary', () => {
  const { d, done } = rig();
  assert.equal(d.leftOff(), null);
  assert.equal(d.leftOff({ includeToday: true }), null);
  done();
});

test('leftOff: "Yesterday" across a midnight', () => {
  const { d, clock, done } = rig({ t: at(11, 24, 23, 40) });
  const e = d.note({ kind: 'ask', text: 'open my chem notes.' });
  d.tag(e.id, { app: 'OneNote' });
  clock.t = at(11, 24, 23, 50);
  d.note({ kind: 'ask', text: 'what is due tomorrow?' });
  clock.t = at(11, 25, 0, 10); // twenty minutes later, but a new day
  const l = d.leftOff();
  assert.equal(l.day, '2026-11-24');
  assert.equal(l.daysAgo, 1);
  assert.equal(l.when, 'Yesterday');
  assert.equal(l.lastAsk, 'what is due tomorrow', 'trailing punctuation dropped');
  assert.deepEqual(l.asks, ['open my chem notes', 'what is due tomorrow']);
  // The last ask has no app of its own, so the day's app stands in.
  assert.equal(l.line, 'Yesterday you were in OneNote. Your last ask: "what is due tomorrow".');
  assert.ok(l.show.includes('· open my chem notes'));
  done();
});

test('leftOff: the last day before today, by weekday and then by date', () => {
  const { d, clock, done } = rig({ t: at(11, 17, 15) }); // Tue 17 Nov
  d.note({ kind: 'ask', text: 'outline my history essay' });
  clock.t = at(11, 20, 9); // Fri
  assert.equal(d.leftOff().when, 'On Tuesday');
  assert.equal(d.leftOff().daysAgo, 3);
  clock.t = at(11, 25, 9); // Wed, 8 days on
  assert.equal(d.leftOff().when, 'On Nov 17');
  done();
});

test('leftOff: the newest earlier day wins, and today is left out by default', () => {
  const { d, clock, done } = rig({ t: at(11, 20, 9) });
  d.note({ kind: 'ask', text: 'friday thing' });
  clock.t = at(11, 23, 9);
  d.note({ kind: 'ask', text: 'monday thing' });
  clock.t = at(11, 25, 8);
  d.note({ kind: 'ask', text: 'this morning' });
  clock.t = at(11, 25, 11);
  const l = d.leftOff();
  assert.equal(l.lastAsk, 'monday thing');
  assert.equal(l.when, 'On Monday');
  done();
});

test('leftOff: null when the last use is more than 14 days old, or only today', () => {
  const { d, clock, done } = rig({ t: at(11, 1, 10) });
  d.note({ kind: 'ask', text: 'long ago' });
  clock.t = at(11, 16, 10);
  assert.equal(d.leftOff(), null);
  d.note({ kind: 'ask', text: 'today only' });
  clock.t += MIN;
  assert.equal(d.leftOff(), null, 'today is not "where you left off" for the morning greeting');
  done();
});

test('leftOff: private and typed asks are never said back', () => {
  const { d, clock, done } = rig({ t: at(11, 24, 10) });
  d.note({ kind: 'ask', text: 'open canvas' });
  d.note({ kind: 'ask', text: 'my password is hunter2' });
  d.note({ kind: 'ask', text: 'type see you at 5' });
  clock.t = at(11, 25, 9);
  const l = d.leftOff();
  assert.deepEqual(l.asks, ['open canvas']);
  assert.ok(!/hunter2|see you/.test(l.show));
  done();
});

test('leftOff: names the app and hands back the step that opened it', () => {
  const { d, clock, done } = rig({ t: at(11, 24, 10) });
  d.note({ kind: 'action', step: { intent: 'open_app', appKey: 'excel', appName: 'Excel', label: 'Excel' } });
  const e = d.note({ kind: 'ask', text: 'make a chart of column B' });
  d.tag(e.id, { app: 'Excel' });
  clock.t = at(11, 25, 9);
  const l = d.leftOff();
  assert.equal(l.app, 'Excel');
  assert.equal(l.line, 'Yesterday you were in Excel. Your last ask: "make a chart of column B".');
  assert.deepEqual(l.launch, { intent: 'open_app', label: 'Excel', appKey: 'excel', appName: 'Excel' });
  done();
});

test('leftOff: only actions still makes a line', () => {
  const { d, clock, done } = rig({ t: at(11, 24, 10) });
  d.note({ kind: 'action', step: { intent: 'snap_left' } });
  clock.t = at(11, 25, 9);
  assert.equal(d.leftOff().line, 'Yesterday I did this for you: snap left.');
  done();
});

test('leftOff includeToday: earlier today only after a half-hour gap', () => {
  const { d, clock, done } = rig({ t: at(11, 25, 9, 0) });
  d.note({ kind: 'ask', text: 'first today' });
  clock.t = at(11, 25, 9, 10);
  d.note({ kind: 'ask', text: 'second today' });
  clock.t = at(11, 25, 9, 20);
  assert.equal(d.leftOff({ includeToday: true }), null, 'still the same sitting, and no earlier day');
  clock.t = at(11, 25, 9, 41);
  const l = d.leftOff({ includeToday: true });
  assert.equal(l.when, 'Earlier today');
  assert.equal(l.daysAgo, 0);
  assert.equal(l.lastAsk, 'second today');
  done();
});

test('leftOff includeToday: the sitting before the last gap, else the day before', () => {
  const { d, clock, done } = rig({ t: at(11, 24, 15) });
  d.note({ kind: 'ask', text: 'yesterday ask' });
  clock.t = at(11, 25, 9, 0);
  d.note({ kind: 'ask', text: 'morning a' });
  clock.t = at(11, 25, 9, 5);
  d.note({ kind: 'ask', text: 'morning b' });
  clock.t = at(11, 25, 10, 0);
  d.note({ kind: 'ask', text: 'now c' });
  clock.t = at(11, 25, 10, 5);
  assert.equal(d.leftOff({ includeToday: true }).lastAsk, 'morning b', 'the break was between b and c');
  // No break today at all: back to yesterday.
  const r = rig({ t: at(11, 24, 15) });
  r.d.note({ kind: 'ask', text: 'yesterday ask' });
  r.clock.t = at(11, 25, 9, 0);
  r.d.note({ kind: 'ask', text: 'today a' });
  r.clock.t = at(11, 25, 9, 10);
  const l = r.d.leftOff({ includeToday: true });
  assert.equal(l.lastAsk, 'yesterday ask');
  assert.equal(l.when, 'Yesterday');
  r.done();
  done();
});

test('answerRecent: the asks by day, newest first, and null when none', () => {
  const { d, clock, done } = rig({ t: at(11, 23, 10) });
  assert.equal(d.answerRecent({ sinceMs: 0 }), null);
  const a = d.note({ kind: 'ask', text: 'monday ask' });
  d.tag(a.id, { app: 'Word' });
  clock.t = at(11, 24, 10);
  d.note({ kind: 'ask', text: 'tuesday one' });
  d.note({ kind: 'ask', text: 'my password is hunter2' });
  clock.t = at(11, 24, 11);
  d.note({ kind: 'ask', text: 'tuesday two?' });
  clock.t = at(11, 25, 9);
  const r = d.answerRecent({ sinceMs: at(11, 23, 0), label: 'this week' });
  assert.equal(r.count, 3);
  assert.equal(r.say, 'From what you asked me in this week: most recently, "tuesday two". 3 asks over 2 days.');
  assert.equal(r.show, 'Yesterday: "tuesday one", "tuesday two"\nMonday (Word): "monday ask"');
  assert.ok(!r.show.includes('hunter2'));
  assert.match(d.answerRecent({ sinceMs: at(11, 24, 0), label: 'since Tuesday' }).say, /^From what you asked me since Tuesday:/);
  assert.equal(d.answerRecent({ sinceMs: at(11, 25, 0) }), null, 'nothing in that window');
  done();
});

test('panel: newest first, in plain words, private and typed never shown', () => {
  const { d, clock, done } = rig({ t: at(11, 24, 10) });
  d.note({ kind: 'ask', text: 'my password is hunter2' });
  d.note({ kind: 'ask', text: 'type hi mom' });
  d.note({ kind: 'action', step: { intent: 'open_app', appName: 'Excel', label: 'Excel' } });
  clock.t = at(11, 25, 9);
  d.note({ kind: 'routine', name: 'Morning routine' });
  d.note({ kind: 'found', text: 'OA invite from Acme', where: 'Gmail' });
  d.note({ kind: 'ask', text: 'open canvas' });
  const p = d.panel();
  assert.equal(p.on, true);
  assert.equal(p.count, 6);
  assert.deepEqual(p.rows.map((r) => r.text), ['open canvas', 'Found in Gmail: OA invite from Acme', 'Ran Morning routine', 'Did: Excel', '(typed something for you)', '(private, not kept)']);
  assert.deepEqual(p.rows.map((r) => r.when), ['Earlier today', 'Earlier today', 'Earlier today', 'Yesterday', 'Yesterday', 'Yesterday']);
  assert.equal(p.rows[3].day, '2026-11-24');
  assert.equal(d.panel({ limit: 2 }).rows.length, 2);
  done();
});

test('no file: works in memory and writes nothing', () => {
  const d = createDiary({ now: () => at(11, 25) });
  assert.ok(d.note({ kind: 'ask', text: 'hello' }));
  assert.equal(d.count, 1);
  assert.equal(d.clear(), 1);
});

// ---- "Words typed or dictated for you are never kept" (the review of 2026-11-30) ----
test('askText: typing that comes after other words keeps only the words before it', () => {
  assert.deepEqual(askText('open notepad and type my address is 12 Main Street'), { text: 'open notepad', typed: true });
  assert.deepEqual(askText('create a new note, write the door code is 4471'), { text: 'create a new note', typed: true });
  const kept = {
    'open notepad and then type hello there': 'open notepad',
    'open notepad, and then please write dear professor smith': 'open notepad',
    'Open Word then enter my student number 20417': 'Open Word',
    'Open Word. Type my name is Maya': 'Open Word',
    'go to the search box and, um, dictate pizza near me': 'go to the search box',
    'hey nus, open notepad and could you type see you at 5': 'hey nus, open notepad',
    // Nothing safe comes before the typing, so no words are kept.
    'type hello world and open notepad': '',
    'hey nus. dictate this for me': '',
    'ok, then write I will be late': '',
  };
  for (const [said, text] of Object.entries(kept)) assert.deepEqual(askText(said), { text, typed: true }, said);
});

test('askText: one slip of the fingers on the verb is still typing, another word is not', () => {
  assert.deepEqual(askText('open notepad and then wrtie my todo list'), { text: 'open notepad', typed: true });
  for (const said of ['wrtie hello', 'wirte hello', 'wrte hello', 'writte hello', 'tyep hello', 'typ hello', 'typpe hello', 'etner 42', 'entr 42', 'dictaet this', 'dicate this']) {
    assert.deepEqual(askText(said), { text: '', typed: true }, said);
  }
  for (const said of ['white the background of this slide', 'wrote this essay last night, is it good', 'typo in my essay, find it', 'types of loops in python', 'writer account settings', 'entry level jobs near me']) {
    assert.deepEqual(askText(said), { text: said }, said);
  }
});

test('askText: a sentence that only holds the word is an ordinary ask, kept whole', () => {
  for (const said of ['what type of chart is this', 'how do I write a for loop', 'help me write my essay intro', 'how do I write a cover letter', 'where do I enter my grades', 'which key do I press to dictate', 'what should I write about', 'is this the right type, or should I change it']) {
    assert.deepEqual(askText(said), { text: said }, said);
  }
});

test('typed words never reach the file, the dashboard, or what is said back', () => {
  const { d, make, raw, clock, done } = rig({ t: at(11, 24, 10) });
  const a = d.note({ kind: 'ask', text: 'open notepad and type my address is 12 Main Street' });
  const b = d.note({ kind: 'ask', text: 'create a new note, write the door code is 4471' });
  assert.equal(a.text, 'open notepad'); assert.equal(a.typed, true);
  assert.equal(b.text, 'create a new note'); assert.equal(b.typed, true);
  assert.ok(!/Main Street|address|4471|door code/.test(raw()), 'not in the file');
  d.note({ kind: 'ask', text: 'open canvas' });
  clock.t = at(11, 25, 9);
  const again = make();
  const rows = again.panel().rows.map((r) => r.text);
  assert.deepEqual(rows, ['open canvas', 'create a new note (then typed something for you)', 'open notepad (then typed something for you)'], 'the person can read what was kept');
  const all = JSON.stringify([again.panel(), again.leftOff(), again.leftOff({ includeToday: true }), again.answerRecent({ sinceMs: 0 }), again.list()]);
  assert.ok(!/Main Street|address|4471|door code/.test(all), 'and nothing that reads the diary can give them back');
  // An ask that had typing in it is shown on the dashboard but not said back.
  assert.deepEqual(again.leftOff().asks, ['open canvas']);
  done();
});

// ---- what a watch found: kept, but never a one-time code ----
test('looksLikeCode: a code word and four digits in a row, in either order', () => {
  for (const line of ['Your verification code is 482913', 'Acme security code: 4829', '482913 is your Acme verification code', 'Use OTP 482 913 to sign in to Acme', 'G-482913 is your Google verification code',
    'Your one-time passcode 771204 expires in 10 minutes', 'For your security, use 558201 to finish signing in', 'Your PIN: 4821', 'Codes: 11223344']) {
    assert.equal(looksLikeCode(line), true, line);
  }
  for (const line of ['Your OA from Acme is ready', 'Acme OA invite, complete it by Dec 4', 'Coding challenge 2027 invite from Acme', 'Use the code in your email to start', 'Room 2110 lab moved to Friday', 'Internship 2027 applications are open', '']) {
    assert.equal(looksLikeCode(line), false, line);
  }
});

test('looksLikeCode: ordinary lines with "security" or "code" and a number are kept (second review, 2026-11-30)', () => {
  for (const line of ['Security Engineer Intern, Summer 2027', 'Zip code 14850', 'Course code CS2110 moved to Friday', 'Error code 5003 when I submit', 'Promo code 2026 ends tonight', 'Area code 607 5551',
    'Code review for PR 4821 is due', 'Cybersecurity club meets in room 2140', 'Verify your enrollment for Spring 2027', 'Order 48213 has shipped', 'Version 12.3456 released', 'Pinned: lab 1204 moved']) {
    assert.equal(looksLikeCode(line), false, line);
  }
  for (const line of ['Your code is 482913', 'Door code is 4471', 'Code: 4829', 'Your login code 771204', 'Sign-in code: 55 8201'.replace('55 8201', '558201'), 'Use 482913 to verify your account', '482913 is your code', 'Enter PIN 4821 to continue', 'Reset code 90210']) {
    assert.equal(looksLikeCode(line), true, line);
  }
});

test('looksLikeCode: codes in capitals, with "is:" or spaced out are codes; a job number or a pinned post is not (review 2026-12-01)', () => {
  for (const line of ['Your Apple ID Code is: 482913. Do not share it with anyone.', 'Your code is: 482913', 'Your Steam Guard code is F7K2P', 'Your Slack confirmation code is MQV-3KL', 'Use verification code A1B2C3 for Discord',
    'Your GitHub device code is WDJB-MJHT', 'Your authentication code: 123456789', 'Enter the code 4 8 2 9 1 3', 'Your bank token is 48291356']) {
    assert.equal(looksLikeCode(line), true, line);
  }
  for (const line of ['Security Engineer Intern (Req 482913)', 'Security Engineer Intern - Job ID 20270115', 'Cyber Security Intern R-1048233 New York', 'Sign in to Handshake to view Software Intern 1048233',
    'Pin 2027 internship megathread', 'The code is on GitHub', 'Code of conduct updated for 2027', 'CODE RED: servers down', 'Your code is ready for review', 'Honor code quiz due Friday', 'Verification of enrollment letter 2026-2027']) {
    assert.equal(looksLikeCode(line), false, line);
  }
});

test('a diary file with a torn last line is repaired, so the next line is not lost with it', () => {
  const { d, make, raw, file, done } = rig();
  d.note({ kind: 'ask', text: 'open canvas' });
  fs.appendFileSync(file, '{"id":"abc","at":17');
  const again = make();
  again.note({ kind: 'ask', text: 'after the torn line' });
  assert.ok(!/"at":17\{/.test(raw()), 'not glued to the fragment');
  assert.deepEqual(make().panel().rows.map((r) => r.text), ['after the torn line', 'open canvas']);
  done();
});

test('askText: a question is one ask all the way through, typing words or not', () => {
  for (const said of ['what is the difference between read and write permissions', 'how do I open notepad and type in it', 'explain touch typing, then write speed', 'can you tell me how to copy and enter a formula',
    'Why does this say read, write and execute?', 'should I use single quotes and write it on one line']) {
    assert.deepEqual(askText(said), { text: said }, said);
  }
  // A new sentence after the question is still typing.
  assert.deepEqual(askText('What is this? Type my address is 12 Main Street'), { text: 'What is this', typed: true });
});

test('typedFor: when Just Click typed for an ask whose words did not say so, none of its words are kept', () => {
  const { d, make, raw, clock, done } = rig({ t: at(11, 24, 10) });
  d.note({ kind: 'ask', text: 'open canvas' });
  clock.t += 5000;
  const a = d.note({ kind: 'ask', text: 'put my address 12 Main Street in the box' });
  assert.equal(a.text, 'put my address 12 Main Street in the box', 'the words alone do not say typing');
  assert.equal(d.typedFor(), true);
  assert.ok(!/Main Street/.test(raw()), 'gone from the file');
  assert.equal(d.typedFor(), false, 'once');
  const rows = make().panel().rows.map((r) => r.text);
  assert.deepEqual(rows, ['(typed something for you)', 'open canvas']);
  // The host can also know before the ask is written.
  clock.t += 5000;
  const b = d.note({ kind: 'ask', text: 'make the title say Quarterly numbers for Dana', typed: true });
  assert.equal(b.text, ''); assert.equal(b.typed, true);
  assert.ok(!/Dana/.test(raw()));
  // An old ask is left alone.
  clock.t += 5000;
  d.note({ kind: 'ask', text: 'what is on this page' });
  clock.t += 10 * 60000;
  assert.equal(d.typedFor(), false);
  assert.ok(/what is on this page/.test(raw()));
  done();
});

test('a find that reads like a one-time code is not kept, even with a watched word in it', () => {
  const { d, raw, done } = rig();
  assert.equal(d.note({ kind: 'found', text: 'Your verification code is 482913', where: 'Gmail' }), null);
  assert.equal(d.note({ kind: 'found', text: 'Acme internship portal: your security code is 4829' }), null);
  assert.equal(d.note({ kind: 'found', text: 'Use OTP 482 913 to finish your Acme OA sign-in' }), null);
  assert.equal(d.count, 0);
  assert.ok(!/482913|4829|482 913/.test(raw()));
  assert.ok(d.note({ kind: 'found', text: 'Acme internship 2027: applications are open', where: 'Handshake' }), 'a year in an ordinary line is fine');
  done();
});

test('lines an older build kept are brought up to the rules when the file is read', () => {
  const { make, file, clock, raw, done } = rig();
  const line = (o) => JSON.stringify(Object.assign({ at: clock.t - 60000 }, o));
  fs.writeFileSync(file, [
    line({ id: 'a1', kind: 'ask', text: 'open notepad and type my address is 12 Main Street', app: 'Notepad' }),
    line({ id: 'a2', kind: 'ask', text: 'create a new note, write the door code is 4471' }),
    line({ id: 'a3', kind: 'ask', text: 'how do I write a for loop' }),
    line({ id: 'f1', kind: 'found', text: 'Your verification code is 482913', where: 'Gmail' }),
    line({ id: 'f2', kind: 'found', text: 'Your OA from Acme is ready', where: 'Gmail' }),
  ].join('\n') + '\n');
  const d = make();
  assert.deepEqual(d.list().map((e) => [e.id, e.text, Boolean(e.typed)]), [['f2', 'Your OA from Acme is ready', false], ['a3', 'how do I write a for loop', false], ['a2', 'create a new note', true], ['a1', 'open notepad', true]]);
  assert.equal(d.list().find((e) => e.id === 'a1').app, 'Notepad', 'the rest of the line is untouched');
  assert.ok(!/Main Street|4471|482913/.test(raw()), 'and the file is rewritten without them');
  done();
});
