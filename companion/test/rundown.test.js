// The morning list: storyboard order, honest time labels, the person's own
// words, and nothing made up.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { rundown, renderText, renderCard } = require('../src/rundown');
const { createTodo } = require('../src/todo');
const { extractLines } = require('../src/todo-lines');

const TODAY = '2026-12-01'; // Tuesday
const at = (h, m = 0, day = 1) => new Date(2026, 11, day, h, m).getTime(); // local clock
const MORNING = at(8);
const task = (id, label, due, source, revisedByUser = false) => ({ id, label, due, source, locator: id, revisedByUser });

test('Maya: a reminder, a lab due today and her weekly goal', () => {
  const rows = rundown({
    today: TODAY, now: MORNING,
    reminders: [{ id: 'r1', at: at(10, 30), what: 'meet lab partner', kind: 'reminder' }, { id: 't', at: at(8, 10), what: '', label: '10 minute timer', kind: 'timer' }],
    tasks: [task('t1', 'Submit the joins lab', TODAY, 'DB lab checklist')],
    goal: { text: 'finish the practice set', until: '2026-12-06' },
  });
  assert.deepEqual(rows, [
    { text: 'Meet lab partner.', when: 'Today 10:30 AM', source: 'Your reminder', kind: 'reminder', id: 'r1' },
    { text: 'Submit the joins lab.', when: 'Due today', source: 'DB lab checklist', kind: 'task', id: 't1' },
    { text: 'Finish the practice set.', when: 'This week', source: 'Your weekly goal', kind: 'goal', id: null },
  ]);
  assert.equal(renderText(rows, { today: TODAY }), [
    'Tuesday, December 1',
    '1. Meet lab partner. · Today 10:30 AM · Your reminder',
    '2. Submit the joins lab. · Due today · DB lab checklist',
    '3. Finish the practice set. · This week · Your weekly goal',
  ].join('\n'));
});

test('Eli: one due today and one due Thursday', () => {
  const rows = rundown({
    today: TODAY, now: MORNING,
    tasks: [task('a', 'Send portfolio to campus recruiter', TODAY, 'Recruiting note'), task('b', 'Finish the practice assessment', '2026-12-03', 'Saved chat item')],
  });
  assert.equal(renderText(rows, { today: TODAY }), [
    'Tuesday, December 1',
    '1. Send portfolio to campus recruiter. · Due today · Recruiting note',
    '2. Finish the practice assessment. · Due Dec 3 · Saved chat item',
  ].join('\n'));
  assert.deepEqual(rows.map((r) => r.id), ['a', 'b']);
});

test('Riya: only her goal, and no deadline is made up', () => {
  const rows = rundown({ today: TODAY, now: MORNING, goal: { text: 'get through two calc review sheets this week', until: TODAY } });
  assert.equal(renderText(rows, { today: TODAY }), 'Tuesday, December 1\n1. Get through two calc review sheets this week. · This week · Your weekly goal');
  assert.equal(rows[0].kind, 'goal');
  assert.ok(!/Due/.test(rows[0].when), 'a goal on its last day is still not a deadline');
});

test('nothing to show: an empty list and empty text', () => {
  const rows = rundown({ today: TODAY, now: MORNING });
  assert.deepEqual(rows, []);
  assert.equal(renderText(rows, { today: TODAY }), '');
  assert.equal(renderCard(rows), '');
  assert.deepEqual(rundown({ today: TODAY, tasks: null, reminders: undefined, goal: { text: '  ' }, leftOff: { lastAsk: '' } }), []);
  assert.throws(() => rundown({}), /full local date/);
});

test('reminders: today only, earliest first, timers and past ones left out', () => {
  const rows = rundown({
    today: TODAY, now: at(9),
    reminders: [
      { id: 'late', at: at(15), what: 'call mom', kind: 'reminder' },
      { id: 'early', at: at(9, 30), what: 'stretch', kind: 'reminder' },
      { id: 'gone', at: at(8, 45), what: 'already fired', kind: 'reminder' },
      { id: 'tmrw', at: at(9, 0, 2), what: 'tomorrow thing', kind: 'reminder' },
      { id: 'tm', at: at(9, 5), what: 'pasta', kind: 'timer' },
    ],
  });
  assert.deepEqual(rows.map((r) => [r.id, r.when]), [['early', 'Today 9:30 AM'], ['late', 'Today 3:00 PM']]);
  assert.equal(rundown({ today: TODAY, reminders: [{ id: 'x', at: at(7), what: 'early bird', kind: 'reminder' }] }).length, 1, 'with no now, every reminder today shows');
});

test('the storyboard order holds and stops at three', () => {
  const rows = rundown({
    today: TODAY, now: MORNING,
    leftOff: { lastAsk: 'how to sort by date', app: 'Excel', when: 'Yesterday' },
    goal: { text: 'weekly goal', until: '2026-12-06' },
    tasks: [task('u', 'undated thing', null, 'Pasted list'), task('n', 'next thing', '2026-12-03', 'Pasted list'), task('d', 'due thing', TODAY, 'Pasted list')],
    reminders: [{ id: 'r', at: at(11), what: 'reminder thing', kind: 'reminder' }],
  });
  assert.deepEqual(rows.map((r) => r.kind + ':' + r.text), ['reminder:Reminder thing.', 'task:Due thing.', 'task:Next thing.']);
  const lower = rundown({ today: TODAY, goal: { text: 'weekly goal' }, tasks: [task('u', 'undated thing', null, 'Pasted list')], leftOff: { lastAsk: 'how to sort by date', app: 'Excel', when: 'Yesterday' } });
  assert.deepEqual(lower.map((r) => [r.text, r.when, r.source]), [
    ['Weekly goal.', 'This week', 'Your weekly goal'],
    ['Undated thing.', 'My list', 'Pasted list'],
    ['You asked about "how to sort by date" in Excel.', 'Yesterday', 'Your diary'],
  ]);
});

test('only one upcoming task, the nearest within seven days; past and far dates never show', () => {
  const rows = rundown({
    today: TODAY,
    tasks: [task('far', 'far one', '2026-12-09', 'L'), task('late', 'later one', '2026-12-05', 'L'), task('near', 'near one', '2026-12-02', 'L'), task('old', 'old one', '2026-11-30', 'L')],
  });
  assert.deepEqual(rows.map((r) => [r.id, r.when]), [['near', 'Due Dec 2']]);
  assert.deepEqual(rundown({ today: TODAY, tasks: [task('edge', 'edge one', '2026-12-08', 'L')] }).map((r) => r.when), ['Due Dec 8']);
});

test('a goal past its week is dropped; an unreadable end date drops it too', () => {
  assert.deepEqual(rundown({ today: TODAY, goal: { text: 'old goal', until: '2026-11-29' } }), []);
  assert.deepEqual(rundown({ today: TODAY, goal: { text: 'odd goal', until: 'next week' } }), []);
  assert.equal(rundown({ today: TODAY, goal: { text: 'open goal' } }).length, 1);
});

test('no duplicates of the same words, whatever the case or full stop', () => {
  const rows = rundown({
    today: TODAY, now: MORNING,
    reminders: [{ id: 'r', at: at(10), what: 'Submit the joins lab', kind: 'reminder' }],
    tasks: [task('t', 'submit the joins lab.', TODAY, 'DB lab checklist'), task('u', 'Buy graph paper', null, 'L')],
    goal: { text: 'buy graph paper' },
  });
  assert.deepEqual(rows.map((r) => [r.kind, r.text]), [['reminder', 'Submit the joins lab.'], ['goal', 'Buy graph paper.']]);
});

test('a date the person changed says so', () => {
  const rows = rundown({ today: TODAY, tasks: [task('t', 'Submit joins lab', '2026-12-04', 'DB lab checklist', true)] });
  assert.deepEqual(rows[0], { text: 'Submit joins lab.', when: 'Due Dec 4', source: 'Date updated by you', kind: 'task', id: 't' });
});

test('the resume row: their last ask, the day in words, cut when long', () => {
  const [row] = rundown({ today: TODAY, leftOff: { lastAsk: 'how do I sort by date?', app: '', when: 'On Monday' } });
  assert.deepEqual(row, { text: 'You asked about "how do I sort by date".', when: 'Monday', source: 'Your diary', kind: 'resume', id: null });
  const [long] = rundown({ today: TODAY, leftOff: { lastAsk: 'word '.repeat(40), when: 'Yesterday' } });
  assert.ok(long.text.length < 110);
  assert.match(long.text, /…"\.$/);
  assert.deepEqual(rundown({ today: TODAY, leftOff: { app: 'Excel', when: 'Yesterday' } }), [], 'no ask, no row: nothing is claimed about the app');
});

test('renderCard: the same rows, short, with no date and no source', () => {
  const rows = rundown({ today: TODAY, tasks: [task('a', 'Send portfolio', TODAY, 'Recruiting note'), task('b', 'Finish the assessment', '2026-12-03', 'Saved chat item')] });
  assert.equal(renderCard(rows), '1. Send portfolio. · Due today\n2. Finish the assessment. · Due Dec 3');
});

test('end to end: a pasted note, confirmed lines, a corrected date, then the morning', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-rundown-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createTodo({ file: path.join(dir, 'todo.json') });
  const source = store.addSource('DB lab checklist', { kind: 'pasted' });
  const ids = extractLines('Dec 1: submit DB lab\nCalc exam Dec 4\nbuy graph paper', { today: TODAY })
    .map((c) => store.confirmTask(source, c.key, c.label, c.due));
  let rows = rundown({ today: TODAY, tasks: store.list(TODAY) });
  assert.equal(renderText(rows, { today: TODAY }), [
    'Tuesday, December 1',
    '1. Submit DB lab. · Due today · DB lab checklist',
    '2. Calc exam. · Due Dec 4 · DB lab checklist',
    '3. Buy graph paper. · My list · DB lab checklist',
  ].join('\n'));
  // "actually that moved to friday", then the same note pasted again.
  store.correctDate(ids[0], '2026-12-04');
  for (const c of extractLines('Dec 1: submit DB lab\nCalc exam Dec 4\nbuy graph paper', { today: TODAY })) store.confirmTask(source, c.key, c.label, c.due);
  rows = rundown({ today: TODAY, tasks: store.list(TODAY) });
  assert.deepEqual(rows.map((r) => [r.text, r.when, r.source]), [
    ['Submit DB lab.', 'Due Dec 4', 'Date updated by you'],
    ['Buy graph paper.', 'My list', 'DB lab checklist'],
  ], 'one row for the lab, on the new date; the list holds only one upcoming');
  store.markDone(ids[0]);
  assert.deepEqual(rundown({ today: TODAY, tasks: store.list(TODAY) }).map((r) => r.text), ['Calc exam.', 'Buy graph paper.']);
});
