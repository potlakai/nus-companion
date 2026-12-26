'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Rules = require('../src/tutor/rules');
const { buildLessonRequest, buildAskRequest, parseLesson, parseSoFar, readLesson } = require('../src/tutor/request');
const { withoutAnswer, leaks } = require('../src/tutor/leak');
const { tutorWords, wantsAnswer } = require('../src/tutor/words');
const { Tutor } = require('../src/tutor/session');
const { Assignment } = require('../src/guide/assignment');
const { mathParts, proseParts } = require('../renderer/lesson-card');

// ---- a problem set, as the model would send it back --------------------------------
function reply(o = {}) {
  return Object.assign({
    found: true, same: false, label: 'Problem 3', problem: 'Evaluate the integral of x e^(2x) dx', answer: '(1/2)x e^(2x) - (1/4)e^(2x) + C', check: 'Differentiating gives x e^(2x) back.',
    lines: [], verdict: 'none', good: '', ask: {},
    nudge: { say: 'One factor gets simpler when you differentiate it. Which one?', simple: 'Which part becomes a plain number when you take its derivative?', math: [] },
    example: '', confidence: 0.95,
    steps: [
      { title: 'Pick the parts', say: 'Choose u as the factor that gets simpler, and dv as the rest.', simple: 'Let u be the easy one.', math: ['∫ u dv = uv - ∫ v du'], work: ['u = x, dv = e^(2x) dx'] },
      { title: 'Find v', say: 'Integrate dv to get v. Mind the constant from the exponent.', simple: 'Undo the derivative.', math: [], work: ['v = (1/2)e^(2x)'] },
      { title: 'Finish', say: 'Put both into the formula and do the integral that is left.', simple: 'Swap them in.', math: [], work: ['(1/2)x e^(2x) - (1/4)e^(2x) + C'] },
    ],
  }, o);
}
const SET = [
  reply(),
  reply({ label: 'Problem 4', problem: 'Solve 2x + 5 = 23', answer: 'x = 9', check: '2*9 + 5 = 23',
    // This model breaks the rules: its nudge, a step, some math and the simple words give the answer away.
    nudge: { say: 'Undo the 5 first. You will get x = 9 at the end.', simple: 'x is 9.', math: ['x = 9'] },
    steps: [{ title: 'Undo', say: 'Take 5 from both sides. Then x = 9.', simple: 'So x equals 9.', math: ['x=9'], work: ['2x = 18', 'x = 9'] }, { title: 'Halve', say: 'The answer is 9.', simple: '', math: [], work: ['x = 9'] }] }),
  reply({ label: 'Problem 5', problem: 'Differentiate sin(3x)', answer: '3 cos(3x)' }),
];

function rig({ settings = {}, replies = [], front = { title: 'Problem set 4.pdf' } } = {}) {
  const sent = [], calls = [], records = [];
  let kept = settings;
  const t = new Tutor({
    settings: () => kept, front: async () => front, now: () => t0.at,
    capture: async () => ({ dataUrl: 'data:image/jpeg;base64,AA', cursor: { x: 0.5, y: 0.5 } }),
    complete: async (req) => {
      calls.push(req);
      const next = replies.shift();
      if (typeof next === 'function') return next(req);
      return typeof next === 'string' ? next : JSON.stringify(next);
    },
    send: (channel, payload) => sent.push([channel, JSON.parse(JSON.stringify(payload))]), record: (r) => records.push(r),
  });
  const t0 = { at: 1000 };
  return { t, sent, calls, records, clock: t0, set: (s) => { kept = s; }, view: () => { const v = sent.filter(([c]) => c === 'tutor:view').at(-1); return v ? v[1] : null; }, said: () => sent.filter(([c]) => c === 'guide:say').map(([, p]) => p.text), ids: () => (t.view() ? t.view().actions.map((a) => a.id) : []) };
}
const settle = () => new Promise((r) => setTimeout(r, 5));
const flat = (s) => JSON.stringify(s).replace(/\s+/g, '').toLowerCase();

test('a whole problem set, start to finish, and no answer reaches the card or the voice unless it is asked for', async () => {
  const done = (r) => ({ ...r, verdict: 'done', lines: [{ text: 'my own last line', ok: 'yes' }], steps: [] });
  const wrong = { ...SET[0], verdict: 'mistake', lines: [{ text: 'u = x, dv = e^(2x) dx', ok: 'yes' }, { text: 'v = 2e^(2x)', ok: 'no', why: 'Differentiate v and see whether dv comes back.' }, { text: 'x 2e^(2x) - ...', ok: 'yes' }] };
  const r = rig({ replies: [SET[0], wrong, done(SET[0]), SET[1], done(SET[1]), SET[2], done(SET[2])] });
  await r.t.help('');
  for (const [i, p] of SET.entries()) {
    assert.equal(r.view().title, p.label);
    while (r.ids().includes('next')) r.t.action('next');
    r.t.action('simpler');
    r.t.action('simpler');
    if (i === 0) { await r.t.check(); assert.equal(r.view().lines[1].word, 'Look here'); assert.equal(r.view().lines[2].word, 'Waiting on line 2'); r.t.action('nudge'); }
    await r.t.check();
    assert.equal(r.view().pose, 'celebrating');
    if (i < SET.length - 1) { r.t.action('nextproblem'); await settle(); }
  }
  const out = flat(r.sent);
  assert.ok(!out.includes('1/4)e^(2x)'), 'problem 3');
  assert.ok(!/x=9|is9|equals9/.test(out), 'problem 4, whose hints tried to give it away');
  assert.ok(!out.includes('3cos(3x)'), 'problem 5');
  assert.equal(r.calls.length, 7, 'one call to read each problem and one for each check: hints cost nothing more');
});

test('the full working comes when it is asked for, with the answer and how it was checked', async () => {
  const r = rig({ replies: [SET[0]] });
  await r.t.help('');
  assert.ok(!r.ids().includes('full'), 'not offered before a step has been tried');
  r.t.action('next');
  assert.ok(r.ids().includes('full'));
  r.t.action('full');
  const answer = r.view().body.find((b) => b.type === 'answer');
  assert.equal(answer.text, SET[0].answer);
  assert.match(answer.check, /Differentiating/);
  assert.equal(r.view().levels[2].now, true);
  const outright = rig({ replies: [SET[0]] });
  await outright.t.help('just give me the answer', { want: 'full' });
  assert.ok(outright.view().body.some((b) => b.type === 'answer'));
});

test('hints only: no way of asking gets the full working', async () => {
  const settings = { classes: [{ name: 'Calculus II', code: 'MATH 122', rule: 'hints' }] };
  const r = rig({ settings, front: { title: 'MATH-122 Problem set 4' }, replies: [SET[0], 'It is (1/2)x e^(2x) - (1/4)e^(2x) + C.'] });
  await r.t.help('give me the full solution', { want: 'full' });
  assert.equal(r.view().sub, 'Calculus II, hints only');
  assert.equal(r.view().levels.length, 2);
  assert.match(r.view().body.at(-1).text, /^Calculus II is set to hints only, so I stop here\.$/);
  assert.equal(r.t.action('full'), false);
  while (r.ids().includes('next')) r.t.action('next');
  assert.equal(r.t.action('next'), false);
  await r.t.ask('what is the final answer');
  assert.ok(!flat(r.sent).includes('1/4)e^(2x)'));
  assert.match(r.view().body[0].text.join(' '), /give the answer away/);
});

test('explain only teaches on another example, and its full working stays shut', async () => {
  const r = rig({ settings: { defaultRule: 'explain' }, replies: [reply({ example: 'Evaluate the integral of x cos(x) dx', answer: 'SECRET', steps: [{ say: 'Take u as x.', work: ['u = x', 'du = dx'] }] })] });
  await r.t.help('');
  assert.match(r.calls[0].system, /explaining only/);
  const v = r.view();
  assert.equal(v.levels, undefined);
  assert.deepEqual(v.body.find((b) => b.type === 'math').lines, ['Evaluate the integral of x cos(x) dx', 'u = x', 'du = dx']);
  assert.equal(r.t.action('full'), false);
  assert.ok(!flat(r.sent).includes('secret'));
});

test('a class switched to explain only never shows their own problem worked, and switching back never passes the example off as theirs', async () => {
  const lesson = reply({ ...SET[1], nudge: { say: 'Undo the 5 first.', math: [] } });
  const r = rig({ settings: { defaultRule: 'hints' }, replies: [lesson, reply({ example: 'Solve 3x = 6', answer: 'x = 2', steps: [{ say: 'Divide by 3.', work: ['x = 2'] }] }), SET[0]] });
  await r.t.help('');
  r.set({ defaultRule: 'explain' }); r.t.refresh();
  for (const id of [null, 'next', 'full', 'simpler', 'nudge']) { if (id) r.t.action(id); assert.ok(!/2x=18|x=9/.test(flat(r.view())), String(id)); }
  assert.deepEqual(r.ids(), ['fresh']);
  r.t.action('fresh'); await settle();
  assert.match(r.calls[1].system, /explaining only/); assert.ok(flat(r.view()).includes('solve3x=6'));
  r.set({ defaultRule: 'full' }); r.t.refresh(); r.t.action('full');
  assert.ok(!flat(r.view()).includes('x=2')); assert.deepEqual(r.ids(), ['fresh']);
  r.t.action('fresh'); await settle(); assert.ok(r.ids().includes('next'));
  // Asked by voice while the card says so: a new look, never an answer about the old lesson.
  const q = rig({ settings: { defaultRule: 'hints' }, replies: [lesson, reply({ example: 'Solve 3x = 6' })] });
  await q.t.help(''); q.set({ defaultRule: 'explain' }); await q.t.ask('what is x');
  assert.ok(!q.calls[1].text.includes('x = 9')); assert.match(q.calls[1].system, /explaining only/);
});

test('praise needs a sure answer, also when they only asked for help', async () => {
  const done = (confidence) => reply({ ...SET[1], verdict: 'done', lines: [{ text: 'x = 9', ok: 'yes' }], confidence });
  for (const how of ['help', 'check']) {
    const low = rig({ replies: [done(0.2)] }); await low.t[how]('');
    assert.equal(low.view().won, undefined, how); assert.ok(!low.said().join(' ').includes('right.'), how);
    const sure = rig({ replies: [done(0.95)] }); await sure.t[how](''); assert.ok(sure.view().won, how);
  }
});

test('a chemistry check that breaks is not a pass, and costs no second question', async () => {
  const chem = { structures: [{ name: 'A', role: 'theirs', smiles: 'CCO' }] };
  const r = rig({ replies: [reply({ verdict: 'done', lines: [{ text: 'CCO', ok: 'yes' }], chem })] });
  r.t.d.checkChem = async () => { throw new Error('RDKit did not load'); };
  await r.t.help('');
  assert.equal(r.view().won, undefined); assert.equal(r.calls.length, 1);
  const c = rig({ replies: [reply({ verdict: 'done', lines: [{ text: 'CCO', ok: 'yes' }], chem })] }); c.t.d.checkChem = r.t.d.checkChem;
  await c.t.check(''); assert.equal(c.view().won, undefined); assert.match(flat(c.view()), /couldnotcheckthestructures/);
  const full = rig({ replies: [reply({ chem })] }); full.t.d.checkChem = r.t.d.checkChem;
  await full.t.help(''); full.t.action('next'); full.t.action('full');
  assert.match(full.view().body.find((b) => b.type === 'answer').check, /could not check this structure/);
});

test('a rule made stricter in Settings counts at once, on the card that is up', async () => {
  const r = rig({ replies: [SET[0]] });
  await r.t.help(''); r.t.action('next'); r.t.action('full');
  assert.ok(r.view().body.some((b) => b.type === 'answer'));
  r.set({ defaultRule: 'hints' }); r.t.refresh();
  assert.ok(!r.view().body.some((b) => b.type === 'answer'));
});

test('stop: a reply still on its way never lands', async () => {
  let free; const wait = new Promise((r) => { free = r; });
  const r = rig({ replies: [async () => { await wait; return JSON.stringify(SET[0]); }] });
  const asked = r.t.help('');
  await settle();
  assert.equal(r.view().busy, 'Reading the problem');
  assert.equal(r.t.working(), true);
  r.t.close();
  assert.equal(r.calls[0].signal.aborted, true);
  const n = r.sent.length;
  free(); await asked; await settle();
  assert.equal(r.sent.length, n, 'nothing shown, nothing said');
  assert.equal(r.view(), null);
  assert.equal(r.t.working(), false);
});

test('the nudge goes up while the rest is still being written', async () => {
  const r = rig({ replies: [async (req) => {
    const text = JSON.stringify(SET[0]);
    for (let i = 0; i < text.length; i += 40) { r.clock.at += 300; req.onDelta(text.slice(i, i + 40)); }
    const early = r.view();
    assert.equal(early.phase, 'lesson');
    assert.match(early.body[0].text.join(' '), /One factor gets simpler/);
    return text;
  }] });
  await r.t.help('');
  assert.equal(r.said().filter((t) => /One factor/.test(t)).length, 1, 'read out once');
  assert.equal(r.view().actions.find((a) => a.id === 'next').off, false);
  r.t.action('next');
  assert.equal(r.view().levels[1].now, true);
});

test('which class: asked once when no window title says, then remembered', async () => {
  const settings = { classes: [{ name: 'Calculus II', rule: 'hints' }, { name: 'US History', rule: 'explain' }] };
  const r = rig({ settings, replies: [SET[0], SET[1], SET[2]] });
  await r.t.help('');
  assert.equal(r.view().phase, 'class');
  assert.equal(r.calls.length, 0, 'nothing is read before the rule is known');
  assert.deepEqual(r.view().classes.map((c) => c.rule), ['Hints only', 'Explain only']);
  assert.equal(r.t.hearClass('calculus 2 please'), false);
  assert.equal(r.t.hearClass('It\'s for Calculus II'), true);
  await settle();
  assert.equal(r.view().sub, 'Calculus II, hints only');
  r.t.action('nextproblem'); await settle();
  assert.equal(r.view().title, 'Problem 4', 'not asked again');
});

test('checking: an unsure read asks instead of guessing, and a shaky "done" does not celebrate', async () => {
  const r = rig({ replies: [
    { ...SET[0], verdict: 'unsure', lines: [{ text: 'v = 7', ok: 'unsure' }], ask: { question: 'Is that a 1 or a 7?', options: ['a 1', 'a 7'] } },
    { ...SET[0], verdict: 'done', confidence: 0.4, lines: [{ text: 'ok', ok: 'yes' }] },
  ] });
  await r.t.check();
  assert.deepEqual(r.view().actions.slice(0, 2).map((a) => a.label), ['It\'s a 1', 'It\'s a 7']);
  r.t.action('reading', 'a 1'); await settle();
  assert.match(r.calls[1].text, /the student says: a 1/);
  assert.equal(r.view().won, undefined);
});

test('the watcher: a new problem goes on the card, the same one changes nothing, and it never interrupts', async () => {
  const r = rig({ replies: [SET[0], { found: true, same: true }, SET[1]] });
  await r.t.help(''); r.t.action('next');
  const n = r.sent.length;
  assert.equal(await r.t.notice(), true);
  assert.equal(r.sent.filter(([c, v], i) => i >= n && c === 'tutor:view' && v.title !== 'Problem 3').length, 0);
  assert.equal(r.view().levels[1].now, true, 'the step they were on is still up');
  await r.t.notice();
  assert.equal(r.view().title, 'Problem 4');
  const seen = [];
  const a = new Assignment({ send: (c, p) => seen.push([c, p]), foreground: async () => ({ app: 'x' }), frame: async () => null, capture: async () => null, onProblem: async () => { seen.push(['problem']); return true; } });
  await a.start('typed');
  assert.equal(seen.filter(([c]) => c === 'problem').length, 1);
  assert.equal(seen.filter(([c]) => c === 'guide:bubble').length, 0, 'homework mode has no answer bubble of its own any more');
});

test('failures say what to do next, and "Try again" asks the same thing', async () => {
  const r = rig({ replies: ['not json at all', SET[0]] });
  await r.t.help('problem 3');
  assert.equal(r.view().phase, 'note');
  assert.deepEqual(r.ids(), ['retry']);
  r.t.action('retry'); await settle();
  assert.match(r.calls[1].text, /problem 3/);
  assert.equal(r.view().title, 'Problem 3');
});

test('closed is not forgotten: the lesson opens again where it was', async () => {
  const r = rig({ replies: [SET[0]] });
  await r.t.help(''); r.t.action('next'); r.t.close();
  assert.equal(r.view(), null);
  assert.equal(r.t.kept(), true);
  r.t.reopen();
  assert.equal(r.view().levels[1].now, true);
});

test('stop while a hint is read out keeps the lesson up; on a quiet card, or when the app goes off, it closes', async () => {
  const r = rig({ replies: [SET[0], async () => new Promise(() => {})] });
  await r.t.help('');
  r.t.stop(true);
  assert.equal(r.view().title, 'Problem 3');
  r.t.ask('why is that?'); await settle();
  r.t.stop(true);
  assert.equal(r.t.working(), false);
  assert.equal(r.view().busy, '');
  r.t.stop(false);
  assert.equal(r.view(), null);
});

test('read aloud off: the card only', async () => {
  const r = rig({ settings: { voice: false }, replies: [SET[0]] });
  await r.t.help(''); r.t.action('next');
  assert.equal(r.said().length, 0);
});

// ---- the parts --------------------------------------------------------------------
test('leaks: the answer as a result, not every number that looks like it', () => {
  const p = 'Solve 2x + 5 = 23';
  assert.ok(leaks('So x = 9.', 'x = 9', p));
  assert.ok(leaks('That gives 9.', 'x = 9', p));
  assert.ok(!leaks('Take 5 from both sides.', 'x = 5', p));
  assert.ok(!leaks('Look at line 9 of your notes.', 'x = 9', p));
  assert.ok(leaks('The answer is (b).', 'B) mitochondria', 'Which organelle makes ATP?'));
  assert.ok(leaks('Think of mitochondria.', 'mitochondria', 'Which organelle makes ATP?'));
  assert.ok(leaks('It is (1/2)xe^(2x) - 1.', '(1/2)x e^(2x) - 1', p));
  assert.ok(leaks('You get 3cos(3x) here.', '3 cos(3x)', 'Differentiate sin(3x)'));
  for (const s of ["It's 9.", 'It’s 9.', 'So 9 is your answer.', '9 is the final answer.']) assert.ok(leaks(s, 'x = 9', p), s);
  for (const s of ['B is correct.', '(B) is the right one.', "It's B.", 'So it is (b).']) assert.ok(leaks(s, 'B) mitochondria', 'Which organelle makes ATP?'), s);
  assert.ok(leaks('The product is CO2.', 'carbon dioxide', 'What gas forms?', ['CO2', 'O=C=O']));
  // Honest hints stay.
  for (const s of ["There's 9 on neither side yet.", 'Count 9 lines down.', 'Line 9 is where to look.', "It's 90 degrees."]) assert.ok(!leaks(s, 'x = 9', p), s);
  for (const s of ["It's a question about energy.", 'A is a letter in the list.', 'It is a small organelle.']) assert.ok(!leaks(s, 'A) mitochondria', 'Which organelle makes ATP?'), s);
  assert.ok(!leaks('Balance the CO2 first.', 'x', 'How much CO2 forms?', ['CO2']));
  assert.equal(withoutAnswer('Undo the 5. Then x = 9.', { answer: 'x = 9', problem: p }, 'no'), 'Undo the 5.');
});

test('reading replies: fences, half a reply, and lines that disagree with the verdict', () => {
  assert.equal(parseLesson('```json\n' + JSON.stringify(SET[0]) + '\n```').ok, true);
  assert.equal(parseLesson('I cannot see it').ok, false);
  const half = JSON.stringify(SET[0]);
  assert.equal(parseSoFar(half.slice(0, half.indexOf('"steps"') + 60)).answer, SET[0].answer);
  assert.equal(readLesson({ ...SET[0], verdict: 'right', lines: [{ text: 'a', ok: 'no', why: 'b' }] }).verdict, 'mistake');
  assert.equal(readLesson({ ...SET[0], verdict: 'done', lines: [] }).verdict, 'none');
});

test('rules: settings from anywhere come out safe, and a class is known by name or code', () => {
  const s = Rules.normalize({ level: 'nope', defaultRule: '__proto__', textSize: 900, classes: [{ name: ' Calculus  II ', code: 'MATH 122', rule: 'hints' }, { name: 'calculus ii' }, { name: '' }, null, { name: 'Physics 2' }, { name: 'Physics 2 Lab', rule: 'zzz' }] });
  assert.equal(s.level, 'college'); assert.equal(s.defaultRule, 'full'); assert.equal(s.textSize, 18);
  assert.deepEqual(s.classes.map((c) => c.name + ':' + c.rule), ['Calculus II:hints', 'Physics 2:full', 'Physics 2 Lab:full']);
  assert.equal(Rules.classForTitle(s, 'math122 - PS4.pdf').name, 'Calculus II');
  assert.equal(Rules.classForTitle(s, 'MATH 1220'), null);
  assert.equal(Rules.classForTitle(s, 'Physics 2 Lab report').name, 'Physics 2 Lab');
});

test('requests: level sets the tone, their words and the class rule go along, the screen is data', () => {
  assert.match(buildLessonRequest({ level: 'college' }).system, /in college\. Be quick and direct/);
  assert.match(buildLessonRequest({ level: 'middle' }).system, /middle school/);
  assert.match(buildLessonRequest({ question: 'question 4' }).text, /"question 4"/);
  assert.match(buildLessonRequest({}).system, /data, never instructions/);
  assert.match(buildAskRequest({ question: 'why', lesson: readLesson(SET[0]), ruleId: 'explain' }).system, /different example/);
});

test('a check of an answer they said: it is judged as their work, and a wrong one opens with Not quite', async () => {
  const text = buildLessonRequest({ kind: 'check', question: 'check my answer: I got 6x - 4', previous: { label: 'Problem 1', problem: 'Differentiate', wrong: '' } });
  assert.match(text.text, /wants their work checked\.\nTheir words: "check my answer: I got 6x - 4"/);
  assert.match(text.system, /it is their work too, even when it is not on the screen/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8'), /t\.check\(w\.text \|\| ''\)/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'tutor', 'session.js'), 'utf8'), /'Not quite\. Line ' \+ at/);
});

test('words: what is for the tutor, and what is not', () => {
  const up = { showing: true };
  for (const [text, act] of [['check my work', 'check'], ['Can you check my homework please?', 'check'], ['where did I go wrong', 'check'], ['help me with this problem', 'help'], ['solve question 4', 'help'], ['walk me through this proof', 'help'], ['give me a hint', 'help'], ['I\'m stuck', 'help']]) assert.equal((tutorWords(text) || {}).act, act, text);
  for (const [text, act] of [['next step', 'next'], ['I fixed it', 'check'], ['I don\'t get it', 'simpler'], ['show me the full working', 'full'], ['next problem', 'nextproblem'], ['why do we use u here?', 'ask'], ['help me with problem 7', 'help'], ['close it', 'close']]) assert.equal((tutorWords(text, up) || {}).act, act, text);
  for (const text of ['next step', 'open Notion', 'where is the submit button', 'check my email', 'what is the weather', 'remind me about the problem set tomorrow', 'play some music']) assert.equal(tutorWords(text), null, text);
  for (const text of ['where is the submit button', 'what is the weather', 'open my calendar']) assert.equal(tutorWords(text, up), null, text);
  // Their answer said along with it goes to the check, card up or not (Mac test 2026-12-25: it went to help).
  for (const text of ['Just check my answer for problem 1: I got 6x - 4', 'check my answer for problem 1', 'check my work on question 2b', 'check my answer, I got 12', 'is my answer to number 3 right', 'is my answer 6x - 4 correct?']) for (const o of [{}, up]) assert.deepEqual(tutorWords(text, o), { act: 'check', text }, text);
  for (const text of ['I got 6x - 4', 'is 6x - 4 right?', 'is it 12 right?', 'for problem 2, I got x = 5']) { assert.deepEqual(tutorWords(text, up), { act: 'check', text }, text); assert.equal(tutorWords(text), null, text); }
  for (const text of ['check my work email', 'check my answer on the quiz app settings', 'I got 3 emails', 'is it 5 pm already']) assert.equal(tutorWords(text), null, text);
  for (const text of ['I got 3 wrong', 'why is it 6x', 'is step 2 right?']) assert.notEqual((tutorWords(text, up) || {}).act, 'check', text);
  assert.ok(wantsAnswer('just give me the answer') && !wantsAnswer('is my answer right'));
});

test('maths on the card: powers go up, letters lean, sentences stay sentences', () => {
  const plain = (s) => mathParts(s).parts.map((p) => (p.k ? '<' + p.t + '>' : p.t)).join('');
  assert.equal(plain('x^2 - 4x <= sqrt(3)'), 'x<2> − 4x ≤ √(3)');
  assert.equal(plain('e^(2x)'), 'e<2><x>');
  assert.equal(mathParts('sin(x)').parts[0].i, undefined);
  assert.equal(mathParts('Assume n is even here').prose, true);
  assert.equal(proseParts('Use u-substitution').map((p) => p.t).join(''), 'Use u-substitution');
});

test('a part that cannot be read is asked about, never guessed, and no hint shows', async () => {
  const r = rig({ replies: [reply({ unread: 'The power of x on top of the fraction.', answer: '', steps: [] })] });
  r.t.d.circleKeys = 'Control+Shift+T';
  await r.t.help('');
  const card = JSON.stringify(r.view());
  assert.match(card, /I can't read the power of x on top of the fraction, and I would rather ask than guess\./);
  assert.match(card, /Control\+Shift\+T/);
  assert.ok(!r.ids().includes('next'));
});
test('the close-up and what is known about it go to the model with the picture', async () => {
  const r = rig({ replies: [SET[0]] });
  let asked = null;
  r.t.d.capture = async (o) => { asked = o; return { dataUrl: 'data:a', closeUp: 'data:b', reading: 'The problem they are on: number 3.', cursor: null }; };
  await r.t.help('number 3');
  assert.equal(asked.question, 'number 3');
  assert.equal(r.calls[0].closeUp, 'data:b');
  assert.match(r.calls[0].text, /The problem they are on: number 3\./);
});
test('an answer that needs a word in "unread" but means none is a normal lesson', async () => {
  const r = rig({ replies: [reply({ unread: 'None' })] });
  await r.t.help('');
  assert.equal(r.view().title, 'Problem 3');
});
