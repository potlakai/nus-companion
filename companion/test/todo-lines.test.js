// Turning a pasted list or a small note into lines the person can confirm:
// their own words, only dates they wrote, nothing made up.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { extractLines } = require('../src/todo-lines');

const TODAY = '2026-12-01'; // a Tuesday
const one = (line, today = TODAY) => extractLines(line, { today })[0];

test('the storyboard example: one dated at the start, one at the end, one undated', () => {
  const rows = extractLines('Dec 1: submit DB lab\nCalc exam Dec 4\nbuy graph paper', { today: TODAY });
  assert.deepEqual(rows.map((r) => [r.label, r.due, r.dueWords, r.needsConfirm]), [
    ['submit DB lab', '2026-12-01', 'Dec 1', false],
    ['Calc exam', '2026-12-04', 'Dec 4', false],
    ['buy graph paper', null, null, false],
  ]);
  assert.deepEqual(rows.map((r) => r.line), ['Dec 1: submit DB lab', 'Calc exam Dec 4', 'buy graph paper']);
});

test('keys are stable across pastes and ignore the list marker, the date and the case', () => {
  const a = extractLines('Dec 1: submit DB lab\nCalc exam Dec 4\nbuy graph paper', { today: TODAY });
  const b = extractLines('- [ ] Dec 1: submit DB lab\n* Calc exam Dec 4\n1. Buy graph paper', { today: TODAY });
  assert.deepEqual(a.map((r) => r.key), b.map((r) => r.key));
  assert.equal(new Set(a.map((r) => r.key)).size, 3);
  assert.match(a[0].key, /^[0-9a-f]{12}$/);
  assert.equal(one('Calc exam Dec 7').key, a[1].key, 'a moved date still finds the same task');
  const twin = extractLines('Quiz Dec 3\nQuiz Dec 10\nQuiz Dec 3', { today: TODAY });
  assert.deepEqual(twin.map((r) => r.due), ['2026-12-03', '2026-12-10'], 'same words, different dates: two lines; an exact repeat: one');
  assert.notEqual(twin[0].key, twin[1].key);
});

test('the date forms students write', () => {
  const cases = [
    ['submit lab Dec 1', 'submit lab', '2026-12-01', 'Dec 1'],
    ['essay December 4', 'essay', '2026-12-04', 'December 4'],
    ['essay Dec. 4th, 2026', 'essay', '2026-12-04', 'Dec. 4th, 2026'],
    ['read ch 5 4th of December', 'read ch 5', '2026-12-04', '4th of December'],
    ['pset 12/1', 'pset', '2026-12-01', '12/1'],
    ['pset 12/01/2026', 'pset', '2026-12-01', '12/01/2026'],
    ['pset 12/9/26', 'pset', '2026-12-09', '12/9/26'],
    ['pset 2026-12-09', 'pset', '2026-12-09', '2026-12-09'],
    ['Practice assessment Dec 3 at 5 pm', 'Practice assessment', '2026-12-03', 'Dec 3 at 5 pm'],
    ['lab report due by Dec 3, 11:59pm', 'lab report', '2026-12-03', 'Dec 3, 11:59pm'],
    ['Essay (due Dec 3)', 'Essay', '2026-12-03', 'Dec 3'],
    ['Calc exam - Dec 4', 'Calc exam', '2026-12-04', 'Dec 4'],
  ];
  for (const [line, label, due, words] of cases) {
    const r = one(line);
    assert.deepEqual([r.label, r.due, r.dueWords, r.needsConfirm], [label, due, words, false], line);
  }
});

test('a weekday, today or tomorrow becomes a proposed full date to confirm', () => {
  const cases = [
    ['essay Friday', 'essay', '2026-12-04', 'Friday'],
    ['essay fri', 'essay', '2026-12-04', 'fri'],
    ['essay this Friday', 'essay', '2026-12-04', 'this Friday'],
    ['essay next Friday', 'essay', '2026-12-11', 'next Friday'],
    ['quiz Tuesday', 'quiz', '2026-12-01', 'Tuesday'],
    ['quiz Monday', 'quiz', '2026-12-07', 'Monday'],
    ['email prof tomorrow', 'email prof', '2026-12-02', 'tomorrow'],
    ['Today: finish essay', 'finish essay', '2026-12-01', 'Today'],
  ];
  for (const [line, label, due, words] of cases) {
    const r = one(line);
    assert.deepEqual([r.label, r.due, r.dueWords, r.needsConfirm], [label, due, words, true], line);
  }
  assert.equal(one('SAT prep').due, null, 'SAT is not Saturday');
});

test('no year: the next one on or after today, and confirm when it is over six months away', () => {
  assert.deepEqual([one('thing Nov 20').due, one('thing Nov 20').needsConfirm], ['2027-11-20', true]);
  assert.deepEqual([one('thing Jan 15').due, one('thing Jan 15').needsConfirm], ['2027-01-15', false]);
  assert.deepEqual([one('thing Jun 1').due, one('thing Jun 1').needsConfirm], ['2027-06-01', false]);
  assert.deepEqual([one('thing Jun 2').due, one('thing Jun 2').needsConfirm], ['2027-06-02', true]);
  assert.deepEqual([one('thing 2/29').due, one('thing 2/29').needsConfirm], ['2028-02-29', true]);
  assert.equal(one('thing Dec 1', '2026-12-01').due, '2026-12-01');
  assert.deepEqual([one('pset 12/01/2025').due, one('pset 12/01/2025').needsConfirm], ['2025-12-01', true], 'a full date already gone is asked about');
});

test('not a date stays as words, and two different dates set none', () => {
  assert.deepEqual([one('Feb 30 thing').label, one('Feb 30 thing').due], ['Feb 30 thing', null]);
  const r = one('Calc exam Dec 4 or Dec 7');
  assert.deepEqual([r.label, r.due, r.dueWords, r.needsConfirm], ['Calc exam Dec 4 or Dec 7', null, 'Dec 4 / Dec 7', true]);
  const same = one('Calc exam Friday Dec 4');
  assert.deepEqual([same.label, same.due, same.needsConfirm], ['Calc exam', '2026-12-04', false], 'a weekday that agrees with the date');
});

test('checklists, bullets and numbers come off; the rest of the wording stays', () => {
  const rows = extractLines([
    '- [ ] submit DB lab',
    '* read **chapter 4**',
    '• email TA',
    '1. Read ch 4',
    '2) do the pset',
    '☐ call home',
    '[ ] water plants',
  ].join('\n'), { today: TODAY });
  assert.deepEqual(rows.map((r) => r.label), ['submit DB lab', 'read chapter 4', 'email TA', 'Read ch 4', 'do the pset', 'call home', 'water plants']);
});

test('skipped: blanks, headings, ticked boxes, identity facts, questions, links, prose and secrets', () => {
  const text = [
    '',
    '   ',
    '# Week 3',
    'To do:',
    'This week',
    '**Monday**',
    '-----',
    '- [x] already done',
    '✅ also done',
    '~~old thing~~',
    'CS major',
    "I'm a sophomore at UVA",
    'Name: Maya',
    'sophomore',
    'class of 2028',
    'what is due friday?',
    'https://canvas.example.edu/courses/12',
    'The midterm covers the first five chapters and the professor said it would be curved like last year.',
    'canvas password: hunter22',
    'card 4111 1111 1111 1111',
    'SSN 123-45-6789',
    'senior project proposal',
  ].join('\n');
  assert.deepEqual(extractLines(text, { today: TODAY }).map((r) => r.label), ['senior project proposal']);
});

test('a long bulleted line is kept but cut; plain short lines are kept', () => {
  const long = '- ' + 'review the notes '.repeat(20).trim();
  const r = one(long);
  assert.ok(r.label.length <= 200);
  assert.match(r.label, /…$/);
  assert.equal(one('groceries').label, 'groceries');
});

test('at most 40 candidates', () => {
  const text = Array.from({ length: 60 }, (_, i) => 'task number ' + i).join('\n');
  const rows = extractLines(text, { today: TODAY });
  assert.equal(rows.length, 40);
  assert.equal(rows[39].label, 'task number 39');
});

test('nothing is invented: empty input gives nothing, and today is required', () => {
  assert.deepEqual(extractLines('', { today: TODAY }), []);
  assert.deepEqual(extractLines(null, { today: TODAY }), []);
  assert.throws(() => extractLines('Dec 1 lab', {}), /full local date/);
  assert.throws(() => extractLines('Dec 1 lab', { today: '2026-02-30' }), /Invalid/);
  for (const r of extractLines('buy graph paper\nread ch 2', { today: TODAY })) {
    assert.equal(r.due, null);
    assert.equal(r.dueWords, null);
    assert.equal(r.needsConfirm, false);
  }
});

test('Windows line endings and a line that is only a date', () => {
  const rows = extractLines('Dec 1\r\nsubmit lab Dec 2\r\n', { today: TODAY });
  assert.deepEqual(rows.map((r) => [r.label, r.due, r.line]), [['submit lab', '2026-12-02', 'submit lab Dec 2']]);
});
