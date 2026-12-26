'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const M = require('../src/memory');
const { GROUPS, placeFact } = require('../src/memory-groups');
const L = require('../home/notes-list');

const note = (v) => placeFact('note', v);
const PASTE = ['name: Sam Rivera', 'school: Lakeside College', 'study_preference: You want worked examples before practice.',
  'communication_preference: You like short answers.', 'person: Dana, lab partner', 'project: Solar oven', 'tool: Desmos',
  'favorite_snack: pretzels', 'course: BIO 1010', 'left handed'].join('\n');

test('a raw label becomes a group, and is not repeated on the row', () => {
  assert.deepEqual(note('study_preference: you want the why.'), { group: 'study', label: '', text: 'You want the why.' });
  assert.deepEqual(note('communication_preference: You like short answers.'), { group: 'talk', label: '', text: 'You like short answers.' });
  assert.deepEqual(note('person: Dana, lab partner'), { group: 'people', label: '', text: 'Dana, lab partner' });
});

test('a label that adds something stays, in words', () => {
  assert.deepEqual(note('favorite_snack: pretzels'), { group: 'interests', label: 'Favorite snack', text: 'pretzels' });
  assert.deepEqual(note('exam_date: May 4'), { group: 'classes', label: 'Exam date', text: 'May 4' });
  assert.deepEqual(note('blood_type: O'), { group: 'other', label: 'Blood type', text: 'O' });
});

test('words with a colon that are not a label are left whole', () => {
  for (const v of ['Class is at 3:30 on Monday', 'https://example.com/a', 'I would like you to know this: tea first']) {
    assert.equal(note(v).label, '', v);
    assert.equal(note(v).text.toLowerCase(), v.toLowerCase());
  }
  assert.equal(note('I take CS 2110 with Professor Lee').group, 'classes');
  assert.equal(note('left handed').group, 'other');
});

test('the panel sorts every fact into a known group, and what is saved does not change', () => {
  const m = M.createMemory();
  m.merge('chatgpt', M.parseAiMemory(PASTE));
  const p = m.panel(), ids = new Set(GROUPS.map((g) => g.id));
  assert.ok(p.facts.every((f) => ids.has(f.group) && f.text));
  assert.doesNotMatch(p.facts.map((f) => f.label + f.text).join(' '), /_/);
  assert.equal(p.facts.find((f) => f.group === 'study').value, 'study_preference: You want worked examples before practice.');
  assert.deepEqual(L.sort(p).map((g) => g.id), ['about', 'classes', 'study', 'talk', 'people', 'projects', 'tools', 'interests', 'other']);
  assert.equal(L.sort(p).reduce((n, g) => n + g.facts.length, 0), p.facts.length, 'nothing dropped, nothing twice');
});

test('a private note names its kind and shows no more than its last four', () => {
  const m = M.createMemory();
  m.add('note', 'passport number: X1234567');
  const f = m.panel().facts[0];
  assert.deepEqual([f.group, f.label, f.text], ['private', 'Passport number', '•••• 4567']);
  assert.doesNotMatch(JSON.stringify(m.panel()), /X123/);
});

test('search and the source filter narrow the list', () => {
  const m = M.createMemory();
  m.merge('chatgpt', M.parseAiMemory(PASTE));
  m.add('note', 'prefers tea', 'you');
  const p = m.panel();
  assert.deepEqual(L.sort(p, { source: 'You told Pip' }).flatMap((g) => g.facts.map((f) => f.text)), ['Prefers tea']);
  assert.deepEqual(L.sort(p, { search: 'DANA lab' }).flatMap((g) => g.facts.map((f) => f.text)), ['Dana, lab partner']);
  assert.equal(L.sort(p, { search: 'how you study' })[0].id, 'study', 'a group is found by its name');
  assert.deepEqual(L.sourcesOf(p.facts), [['ChatGPT', 10], ['You told Pip', 1]]);
});

test('every kind in the add form lands in its own group, and the import prompt asks for the same labels', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'home', 'index.html'), 'utf8');
  const want = { course: 'classes', 'study preference': 'study', 'communication preference': 'talk', person: 'people', project: 'projects' };
  for (const [key, group] of Object.entries(want)) {
    assert.ok(html.includes('<option value="' + key + '">'), key);
    const m = M.createMemory();
    m.add(key, 'something');
    const f = m.panel().facts[0];
    assert.deepEqual([f.group, f.label], [group, ''], key);
    assert.ok(M.MEMORY_PROMPT.includes(key), key);
  }
});
