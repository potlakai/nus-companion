'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const M = require('../src/memory');
const { pickNotes } = require('../src/memory-pick');

const FACTS = ['course: BIO 1010 with Professor Hale', 'course: Calculus II on Tuesdays', 'person: Dana, lab partner', 'person: Priya, roommate from Ohio',
  'project: Solar oven for the science fair', 'tool: Desmos for graphs', 'favorite_snack: pretzels', 'passport number: X1234567'];
// A big import: how to help, then 40 filler notes, and the telling ones last, where they used to be cut.
function big() {
  const m = M.createMemory({ now: () => 1 });
  m.merge('chatgpt', [['name.full', 'Sam Rivera'], ...Array.from({ length: 14 }, (_, i) => ['note', 'study_preference: You want worked example style number ' + i + '.']),
    ['note', 'communication_preference: You like short answers.'], ...Array.from({ length: 40 }, (_, i) => ['note', 'interest: hobby entry ' + i + ' in the garden']), ...FACTS.map((v) => ['note', v])]);
  return m;
}
const noteLines = (s) => s.split('\n').filter((l) => l.startsWith('- '));

test('the note that answers the question is sent, where it used to be cut', () => {
  const m = big();
  for (const [q, want] of [["what's my roommate's name", /Priya/], ['help me revise for bio', /BIO 1010/], ['open my calc homework', /Calculus II/],
    ['who is Dana', /lab partner/], ['graphing this function', /Desmos/], ['what snacks do I like', /pretzels/]]) {
    assert.doesNotMatch(m.summary(), want, 'cut before: ' + q);
    assert.match(noteLines(m.picked(q))[0], want, q);
  }
});

test('never more than before: 25 notes and the same number of characters, none sent twice', () => {
  const m = big();
  for (const q of ['', 'hobby garden example', "what's my roommate's name", 'zebra']) {
    const a = m.standing(), b = m.picked(q);
    assert.ok(a.length + b.length <= M.SUMMARY_LIMIT, q);
    const notes = noteLines(a).concat(noteLines(b)).filter((l) => !l.startsWith('- name:'));
    assert.ok(notes.length <= M.NOTE_LIMIT, String(notes.length));
    assert.equal(new Set(notes).size, notes.length);
    assert.ok(notes.length >= 18, 'the room is used even when nothing fits: ' + notes.length);
  }
});

test('how the person wants to be helped goes on every ask, and does not change with the question', () => {
  const m = big(), a = m.standing();
  m.picked('who is Dana');
  assert.equal(m.standing(), a);
  assert.match(a, /study_preference/);
  assert.match(a, /short answers/, 'not crowded out by study habits');
  assert.match(a, /name: Sam Rivera/);
});

test('when every note fits, nothing changes', () => {
  const m = M.createMemory();
  m.add('name.full', 'Sam Rivera'); m.add('note', 'left handed'); m.add('person', 'Dana');
  assert.equal(m.standing(), m.summary());
  assert.equal(m.picked('who is Dana'), '');
  assert.equal(M.createMemory().picked('hi'), '');
});

test('a private note is named, never shown, and cannot be found by what it holds', () => {
  const m = big();
  assert.match(noteLines(m.picked('where is my passport'))[0], /^- \(private, ask before using\) passport number$/);
  for (const q of ['X1234567', 'passport']) assert.doesNotMatch(m.standing() + m.picked(q), /X1234567/);
});

test('with nothing to go on, the notes keep their order; 1000 notes are picked in a moment', () => {
  const notes = Array.from({ length: 1000 }, (_, i) => ({ text: 'note ' + i + ' about studying cells and long division for class' }));
  assert.deepEqual(pickNotes('', notes), notes);
  assert.deepEqual(pickNotes('zebra', notes), notes);
  const t = process.hrtime.bigint();
  pickNotes('help me with cell division and a few other words in this fairly long question', notes);
  assert.ok(Number(process.hrtime.bigint() - t) / 1e6 < 250, 'a loose ceiling, for a slow computer');
});

test('the picked notes ride with the question, and the system prompt stays the one that was warmed', async () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  const cut = (from, to) => { const a = main.indexOf(from), b = main.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return main.slice(a, b); };
  const m = big(), sent = [];
  const ctx = { STANDALONE: true, guide: null, hooks: {}, vaultRoot: () => '', appGuide: () => 'APP', weekBlock: () => '', getMemory: () => m, folderRefs: new Map(), console };
  vm.runInNewContext(cut('const NOTES_BY_QUESTION', "// The Knot's own voice") + cut('function guideSystemPrompt(', '// Start a Claude Code process'), ctx);
  const llm = vm.runInNewContext('companionGuideContext', ctx)({ ready: true, complete: async (p) => { sent.push(p); return 'ok'; } });
  await llm.complete({ system: 'S', ask: 'who is Priya', turns: [{ role: 'user', text: 'LONG PROMPT' }] });
  await llm.complete({ system: 'S', ask: 'who is Dana', turns: [{ role: 'user', text: 'LONG PROMPT' }] });
  assert.equal(sent[0].system, sent[1].system);
  assert.equal(sent[0].system, vm.runInNewContext("guideSystemPrompt('S')", ctx));
  assert.match(sent[0].turns[0].text, /^More of the user's own saved details[^\n]*\n- person: Priya, roommate from Ohio\n[\s\S]*\n\nLONG PROMPT$/);
  assert.match(sent[1].turns[0].text, /\n- person: Dana/);
  assert.equal('ask' in sent[0], false, 'the plan is not handed a field it does not know');
});
