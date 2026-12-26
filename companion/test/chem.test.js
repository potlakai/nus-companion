'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { load } = require('../src/chem/kit');
const { checkStep } = require('../src/chem/arrows');
const { asDrawn } = require('../src/chem/drawn');
const { readChem, checkChem, showsAnswer } = require('../src/chem/check');
const { parseLesson, systemFor } = require('../src/tutor/request');
const { Tutor } = require('../src/tutor/session');
const { mathParts, proseParts } = require('../renderer/lesson-card');
// The second file holds the verdict after the app had doubted it: that one was "done".
const realReplies = [...require('./chem-problems/real-replies-1.json'), ...require('./chem-problems/real-replies-2.json').map((r) => (r.id === 'samedrawing' ? { ...r, verdict: 'done' } : r))];
const { mark } = require('./chem-problems/run');
const problems = require('./chem-problems/problems');

const arrows = (...list) => list.map((a) => { const [from, to, half] = a.split(' '); return { from, to, ...(half ? { half: true } : {}) }; });
const names = (kit, smiles) => kit.stereo(kit.read(smiles).graph).map((x) => x.is).join(',');

test('structures: possible or not, formula, unsaturation, meso, R/S and E/Z', async () => {
  const kit = await load(), facts = (s) => kit.facts(kit.read(s).graph);
  assert.match(kit.read('CC(C)(C)(C)C').why, /carbon.*5 bonds/);
  assert.match(kit.read('CN(C)(C)C').why, /nitrogen.*4 bonds/);
  assert.equal(kit.read('not a molecule').ok, false);
  assert.equal(facts('CC(=O)Oc1ccccc1C(=O)O').formula, 'C9H8O4');
  assert.equal(facts('CC(=O)Oc1ccccc1C(=O)O').unsaturation, 6);
  assert.equal(facts('CC(=O)[O-]').formula, 'C2H3O2^-');
  assert.equal(facts('O=C(O)[C@@H](O)[C@@H](O)C(=O)O').meso, true);
  assert.equal(facts('O=C(O)[C@H](O)[C@@H](O)C(=O)O').chiral, true);
  assert.equal(facts('Cc1ccc(C)cc1').carbons, 3);
  // Checked by hand: L-alanine is S, D-glyceraldehyde is R, natural fumaric acid is E.
  assert.equal(names(kit, 'C[C@H](N)C(=O)O'), 'S');
  assert.equal(names(kit, 'O=C[C@H](O)CO'), 'R');
  assert.equal(names(kit, 'OC(=O)/C=C/C(=O)O'), 'E');
});

test('two drawings: the same compound, enantiomers, diastereomers or constitutional isomers', async () => {
  const kit = await load(), rel = (a, b) => kit.relation(kit.read(a).graph, kit.read(b).graph);
  assert.equal(rel('CC[C@H](C)Br', 'C[C@@H](CC)Br'), 'the same compound');
  assert.equal(rel('CC[C@H](C)Br', 'CC[C@@H](C)Br'), 'enantiomers');
  assert.equal(rel('C/C=C/C', 'C/C=C\\C'), 'diastereomers');
  assert.equal(rel('CCO', 'COC'), 'constitutional isomers');
  assert.equal(rel('C1=CC=CC=C1C', 'Cc1ccccc1'), 'the same compound');
});

test('arrows: the right mechanisms hold, and each classic mistake is named', async () => {
  const kit = await load(), step = (from, list, to) => checkStep(kit, { from, arrows: list, to });
  const sn2 = '[CH3:1][C@H:2]([Br:3])[CH2:4][CH3:5].[OH-:6]';
  assert.equal(step(sn2, arrows('lp:6 a:2', 'b:2-3 a:3'), 'C[C@@H](O)CC.[Br-]').ok, true);
  assert.match(step(sn2, arrows('lp:6 a:2', 'b:2-3 a:3'), 'C[C@H](O)CC').why, /turns carbon 2 over/);
  assert.match(step(sn2, arrows('lp:6 a:2'), 'C[C@@H](O)CC').why, /carbon 2 would have 10 electrons/);
  assert.match(step(sn2, arrows('a:2 a:6', 'b:2-3 a:3'), 'CC(O)CC').why, /starts at an atom/);
  assert.equal(step('[CH3:1][CH:2]([Br:3])[CH2:4][H:5].[O-:6][CH2:7][CH3:8]', arrows('lp:6 a:5', 'b:4-5 b:4-2', 'b:2-3 a:3'), 'CC=C.CCO.[Br-]').ok, true);
  // Markovnikov: the arrows to the end carbon give the secondary cation, not the primary one.
  assert.equal(step('[CH3:1][CH:2]=[CH2:3].[H:4][Br:5]', arrows('b:2-3 b:3-4', 'b:4-5 a:5'), 'C[CH+]C.[Br-]').ok, true);
  assert.match(step('[CH3:1][CH:2]=[CH2:3].[H:4][Br:5]', arrows('b:2-3 b:2-4', 'b:4-5 a:5'), 'C[CH+]C.[Br-]').why, /the arrows give/);
  assert.equal(step('[CH3:1][C:2]([CH3:3])([H:4])[CH+:5][CH3:6]', arrows('b:2-4 b:4-5'), 'C[C+](C)CC').ok, true);
  assert.equal(step('[CH:1]1=[CH:2][CH:3]=[CH:4][CH:5]=[CH:6]1.[N+:7](=[O:8])=[O:9]', arrows('b:1-2 b:1-7', 'b:7-8 a:8'), 'O=[N+]([O-])C1C=CC=C[CH+]1').ok, true);
  assert.equal(step('[CH2:1]=[CH:2][CH:3]=[CH2:4].[CH2:5]=[CH2:6]', arrows('b:1-2 b:2-3', 'b:3-4 b:4-5', 'b:5-6 b:6-1'), 'C1=CCCCC1').ok, true);
  assert.equal(step('[Cl:1][Cl:2]', arrows('b:1-2 a:1 half', 'b:1-2 a:2 half'), '[Cl].[Cl]').ok, true);
  assert.match(step('[Cl:1][Cl:2]', arrows('b:1-2 a:1 half'), '[Cl].[Cl]').why, /odd electron/);
});

// What the pages in shots/ show, read off the pictures by eye: which way round, and which are wedges.
test('from the drawing to R or S: wedges, dashes, Fischer, Newman and double bonds', async () => {
  const kit = await load(), seen = (smiles, ...notes) => { const r = asDrawn(kit.read(smiles).graph, notes); assert.deepEqual(r.why, []); return kit.stereo(r.graph).map((x) => x.is).join(','); };
  assert.equal(seen('[CH3:1][C:2]([OH:3])([CH2:4][CH3:5])[C:6]#[CH:7]', { atom: 2, clockwise: [1, 3, 4, 6], dash: [1] }), 'S');
  assert.equal(seen('[CH3:1][CH:2]([Cl:3])[CH:4]([CH3:5])[OH:6]', { atom: 2, clockwise: [3, 4, 1], dash: [1] }, { atom: 4, clockwise: [2, 5, 6], wedge: [5] }).split(',').sort().join(), 'R,S');
  assert.equal(seen('[CH2:1]1[CH2:2][CH2:3][CH:4]([OH:5])[CH:6]1[OH:7]', { atom: 4, clockwise: [3, 6, 5], wedge: [5] }, { atom: 6, clockwise: [4, 1, 7], wedge: [7] }).split(',').sort().join(), 'R,S');
  assert.equal(seen('[CH:1](=[O:2])[CH:3]([OH:4])[CH2:5][OH:6]', { atom: 3, clockwise: [1, 4, 5], wedge: [4], dash: [1, 5] }), 'R');
  // Newman, front carbon of 2-bromobutane: Br up, H lower right, CH3 lower left, the rest behind.
  // By hand: Br, ethyl, methyl run anticlockwise with the hydrogen turned away, so S.
  assert.equal(seen('[CH3:1][C:2]([H:3])([Br:4])[CH2:5][CH3:6]', { atom: 2, clockwise: [4, 3, 1], dash: [5] }), 'S');
  assert.equal(seen('[CH3:1][CH:2]=[CH:3][CH3:4]', { bond: [2, 3], same: [1, 4] }), 'Z');
  const bad = asDrawn(kit.read('[CH3:1][CH:2]([Br:3])[CH2:4][CH3:5]').graph, [{ atom: 2, clockwise: [1, 3, 5], wedge: [3] }]);
  assert.match(bad.why[0], /not joined/);
});

test('the claims in a reply are held against the structures', async () => {
  const found = async (chem, o) => (await checkChem(readChem(chem), o)).problems.join(' | ');
  const A = { name: 'A', role: 'given', smiles: 'CC[C@H](C)Br' }, B = { name: 'B', role: 'given', smiles: 'CC[C@@H](C)Br' };
  assert.equal(await found({ structures: [A, B], claims: [{ about: 'A', what: 'stereo', is: '(S)' }, { about: 'A', what: 'relation', to: 'B', is: 'enantiomers' }, { about: 'A', what: 'formula', is: 'C4H9Br' }] }), '');
  const drawnA = { name: 'A', role: 'given', smiles: '[CH3:1][CH2:2][CH:3]([CH3:4])[Br:5]', drawn: [{ atom: 3, clockwise: [4, 5, 2], dash: [4] }] };
  assert.match(await found({ structures: [drawnA], claims: [{ about: 'A', what: 'stereo', is: 'R' }] }), /A is S as you wrote it, not R/, 'what was seen on the page outweighs a letter');
  // With nothing seen, the letter outweighs an @: a model gets the @ wrong more often (real runs, 2026-12-26).
  assert.equal((await checkChem(readChem({ structures: [{ ...A, role: 'answer' }], claims: [{ about: 'A', what: 'stereo', is: 'R' }] }))).answers[0].smiles, 'CC[C@@H](C)Br');
  assert.match(await found({ structures: [A, B], claims: [{ about: 'A', what: 'relation', to: 'B', is: 'diastereomers' }] }), /are enantiomers, not diastereomers/);
  assert.match(await found({ structures: [A], claims: [{ about: 'A', what: 'formula', is: 'C4H8Br' }] }), /C4H9Br, not C4H8Br/);
  // Their right answer drawn another way must not be marked wrong, nor a wrong hand passed as right.
  const work = (mine) => ({ structures: [{ name: 'theirs', role: 'theirs', smiles: mine }, { name: 'answer', role: 'answer', smiles: 'CC[C@H](C)Br' }] });
  assert.match(await found(work('C[C@@H](CC)Br'), { verdict: 'mistake' }), /same compound as your answer/);
  assert.match(await found(work('CC[C@@H](C)Br'), { verdict: 'done' }), /are enantiomers/);
  assert.equal(await found(work('C[C@@H](CC)Br'), { verdict: 'done' }), '');
  assert.match(await found({ mechanism: [{ from: '[CH3:1][C:2]([CH3:3])([CH3:4])[Br:5]', arrows: arrows('b:2-5 a:5'), to: 'C[C+](C)C.[Br-]' }, { from: '[CH3:1][CH2:2][CH2+:3].[OH-:4]', arrows: arrows('lp:4 a:3'), to: 'CCCO' }] }), /step 2 does not start from what step 1 gave/);
  assert.equal(readChem(null), null);
  assert.equal(readChem({ structures: [] }), null);
});

// ---- in the tutor --------------------------------------------------------------------
const lesson = (o = {}) => ({
  found: true, same: false, label: 'Problem 1', problem: 'Draw the major product of (R)-2-bromopentane with NaCN in DMSO', answer: '(S)-2-methylpentanenitrile', check: '',
  confidence: 0.9,
  chem: { structures: [{ name: '(R)-2-bromopentane', role: 'given', smiles: 'C[C@@H](Br)CCC' }, { name: '(S)-2-methylpentanenitrile', role: 'answer', smiles: 'C[C@H](C#N)CCC' }], claims: [], mechanism: [{ from: '[CH3:1][C@@H:2]([Br:3])[CH2:4][CH2:5][CH3:6].[C-:7]#[N:8]', arrows: arrows('lp:7 a:2', 'b:2-3 a:3'), to: 'C[C@H](C#N)CCC.[Br-]' }] },
  lines: [], verdict: 'none', nudge: { say: 'Cyanide is a strong nucleophile and a weak base. What does that favour?', simple: '', math: [] },
  steps: [{ title: 'Pathway', say: 'Decide which pathway a secondary carbon takes here.', math: [], work: ['SN2: CH3CH2CH2CHBrCH3 + CN^-'] }, { title: 'Shape', say: 'Think about which side the cyanide comes from. That gives (S)-2-methylpentanenitrile.', math: [], work: ['(S)-2-methylpentanenitrile'] }], ...o,
});
const wrongHand = () => { const l = lesson(); l.chem.structures[1].smiles = 'C[C@@H](C#N)CCC'; l.chem.mechanism[0].to = 'C[C@@H](C#N)CCC.[Br-]'; return l; };
function rig(replies) {
  const calls = [], busy = [], records = [];
  const t = new Tutor({ settings: () => ({}), front: async () => ({ title: 'PS 6' }), capture: async () => ({ dataUrl: 'data:image/png;base64,AA' }), send: (c, p) => { if (c === 'tutor:view' && p) busy.push(p.busy); }, record: (r) => records.push(r),
    complete: async (r) => { calls.push(r); const n = replies.shift(); if (n instanceof Error) throw n; const s = JSON.stringify(n); if (r.onDelta) r.onDelta(s); return s; } });
  return { t, calls, busy, records };
}

test('sound chemistry costs one ask, and nothing shows before it is checked', async () => {
  const r = rig([lesson()]);
  await r.t.help();
  assert.equal(r.calls.length, 1);
  assert.equal(r.t.partial, false);
  assert.equal(r.t.phase, 'lesson');
  r.t.action('next'); r.t.action('next');
  const card = JSON.stringify(r.t.view());
  assert.ok(!card.includes('methylpentanenitrile'), 'a hint that names the product is cut');
  assert.ok(!/smiles|C#N/.test(card), 'the structures stay in the main process');
});

test('the full working shows the checked mechanism and the answer drawn, and no hint does', async () => {
  const l = lesson(); l.steps[0].draw = { kind: 'molecule', smiles: 'C[C@H](C#N)CCC' }; l.nudge.draw = { kind: 'molecule', smiles: 'C[C@@H](Br)CCC' };
  const r = rig([l]), drawn = () => r.t.view().body.filter((b) => b.type === 'drawing').map((b) => b.draw.kind + ' ' + (b.draw.smiles || b.draw.to));
  await r.t.help();
  assert.deepEqual(drawn(), ['molecule C[C@@H](Br)CCC']);
  r.t.action('next');
  assert.deepEqual(drawn(), [], 'a drawing of the product stays out of a hint');
  r.t.action('full');
  assert.deepEqual(drawn(), ['mechanism C[C@H](C#N)CCC.[Br-]', 'molecule CCC[C@H](C)C#N']);
  // As many arrows as steps: each drawing sits under its own step.
  const one = lesson(); one.steps.length = 1;
  const q = rig([one]);
  await q.t.help(); q.t.action('next'); q.t.action('full');
  assert.deepEqual(q.t.view().body.map((b) => b.type), ['say', 'math', 'drawing', 'answer', 'drawing']);
});

test('chemistry that does not hold is looked at once more, told what is wrong', async () => {
  const r = rig([wrongHand(), lesson()]);
  await r.t.help();
  assert.equal(r.calls.length, 2);
  assert.match(r.calls[1].text, /turns carbon 2 over/);
  assert.equal(r.calls[1].careful, true);
  assert.equal(r.calls[1].image, r.calls[0].image);
  assert.ok(r.busy.includes('Checking the chemistry'));
  assert.equal(r.t.lesson.chem.structures[1].smiles, 'C[C@H](C#N)CCC');
  assert.equal(r.records[0].again, true);
});

test('chemistry that still does not hold is never presented as sure', async () => {
  const work = { verdict: 'mistake', lines: [{ text: 'my structure', ok: 'no', why: 'wrong hand' }] };
  const r = rig([{ ...wrongHand(), ...work }, { ...wrongHand(), ...work }]);
  await r.t.check();
  assert.equal(r.calls.length, 2, 'two asks and no more');
  assert.equal(r.t.lesson.verdict, 'unsure');
  assert.match(JSON.stringify(r.t.view()), /do not add up/);
  const s = rig([wrongHand(), new Error('usage limit')]);
  await s.t.help();
  assert.equal(s.t.phase, 'lesson');
  s.t.action('next'); s.t.action('full');
  assert.match(JSON.stringify(s.t.view()), /could not confirm/);
});

test('a second look that finds a part it cannot read says so, and gets the same pictures', async () => {
  const r = rig([wrongHand(), { ...lesson(), unread: 'which bond is the wedge', answer: '', steps: [], nudge: {} }]);
  r.t.d.capture = async () => ({ dataUrl: 'data:image/png;base64,AA', closeUp: 'data:image/png;base64,BB', reading: 'READING LINES' });
  await r.t.help();
  assert.deepEqual(r.calls.map((c) => c.closeUp), ['data:image/png;base64,BB', 'data:image/png;base64,BB']);
  assert.match(r.calls[1].text, /READING LINES/);
  assert.match(JSON.stringify(r.t.view()), /which bond is the wedge/);
});

test('a problem without molecules never loads any of this', async () => {
  const r = rig([lesson({ chem: null, problem: 'Solve 2x + 5 = 23', answer: 'x = 9' })]);
  let looked = 0;
  r.t.d.checkChem = async () => { looked++; };
  await r.t.help();
  assert.equal(looked, 0);
  assert.equal(r.calls.length, 1);
});

test('the prompt asks for what the checker reads', () => {
  const s = systemFor('college', 'full');
  for (const word of ['"chem"', '"structures"', '"drawn"', '"mechanism"', 'clockwise', 'lp:6']) assert.ok(s.includes(word), word);
  assert.ok(parseLesson(JSON.stringify(lesson())).lesson.chem.mechanism.length === 1);
});

test('a drawing of the answer is known for what it is', async () => {
  const c = await checkChem(readChem(lesson().chem));
  assert.equal(await showsAnswer('N#C[C@@H](C)CCC', c.hidden), true);
  assert.equal(await showsAnswer('C[C@@H](Br)CCC', c.hidden), false);
});

test('formulas on the card: counts below the line, charges above, maths left alone', () => {
  const f = (t) => mathParts(t).parts.map((p) => (p.k ? p.k + '(' + p.t + ')' : p.i ? '/' + p.t + '/' : p.t)).join('');
  assert.equal(f('(CH3)3CBr -> (CH3)3C^+ + Br^-'), '(CHsub(3))sub(3)CBr → (CHsub(3))sub(3)Csup(+) + Brsup(−)');
  assert.equal(f('Ca^2+'), 'Casup(2+)');
  assert.equal(f('CH3CH^+CH(CH3)2'), 'CHsub(3)CHsup(+)CH(CHsub(3))sub(2)');
  assert.equal(f('x^2+y'), '/x/sup(2)+/y/');
  assert.equal(f('x^2 + C'), '/x/sup(2) + /C/');
  assert.equal(f('AB + BC = AC'), '/AB/ + /BC/ = /AC/');
  assert.equal(mathParts('CH3CH2Br + NaOH -> CH3CH2OH + NaBr').prose, false);
  assert.deepEqual(proseParts('Add H2O.'), [{ t: 'Add ' }, { t: 'H' }, { t: '2', k: 'sub' }, { t: 'O' }, { t: '.' }]);
});

test('the practice problems: every key is a possible structure, and the marking works', async () => {
  const kit = await load();
  for (const p of problems) for (const s of [...p.see.map((x) => x.smiles), ...p.answer, ...(p.work ? [p.work.smiles] : [])]) assert.ok(kit.read(s).ok, p.id + ' ' + s);
  const sn2 = problems.find((p) => p.id === 'sn2'), other = lesson(), read = (l) => parseLesson(JSON.stringify(l)).lesson;
  assert.equal((await mark(sn2, read(lesson()))).right, true);
  other.chem.structures[1] = { name: '(R)-2-methylpentanenitrile', role: 'answer', smiles: 'C[C@@H](C#N)CCC' };
  assert.equal((await mark(sn2, read(other))).right, false);
});

// Ten answers from a real AI plan, two runs on 2026-12-26. It wrote good chemistry in its own way,
// and six of the ten were called unsure, most for the way they were written.
test('real answers: the ways a model writes structures and arrows are understood', async () => {
  const kit = await load();
  for (const [n, r] of realReplies.entries()) {
    const c = await checkChem(readChem(r.chem), { verdict: r.verdict });
    assert.deepEqual(c.problems, [], r.id);
    const m = await mark(problems.find((p) => p.id === r.id), { ...r, chem: readChem(r.chem) });
    // sn2 counted one carbon too many off the picture both times, and the first retention gave no answer structure: its own misses.
    assert.equal(m.right, r.id !== 'sn2' && !(r.id === 'retention' && n < 5), r.id + ' ' + m.why);
  }
  // Generous with how it is written, not with what it says.
  assert.match(kit.read('[CH3:1][C:2]([CH3:3])([CH3:4])([CH3:5])[H:6]').why, /5 bonds/);
  const markov = { from: '[CH3:1][CH:2]=[CH2:3].[H:4][Br:5]', arrows: arrows('b:2-3 a:4', 'b:4-5 a:5') };
  assert.equal(checkStep(kit, { ...markov, to: 'C[CH+]C.[Br-]' }).ok, true);
  assert.equal(checkStep(kit, { ...markov, to: 'CC(Br)C' }).ok, false);
  const flat = { name: 'P', role: 'answer', smiles: 'CC(O)C(Cl)C' };
  assert.deepEqual((await checkChem(readChem({ structures: [{ ...flat, smiles: 'CC(O)CC' }], claims: [{ about: 'P', what: 'stereo', is: 'R' }] }))).answers.map((a) => names(kit, a.smiles)), ['R']);
  assert.match((await checkChem(readChem({ structures: [flat], claims: [{ about: 'P', what: 'stereo', is: '2R,3S' }] }))).problems[0], /without its stereochemistry/, 'two compounds fit those letters');
});

const slowly = (l) => async (r) => { const s = JSON.stringify(l), at = s.indexOf('"steps"') + 60; r.onDelta(s.slice(0, at)); await new Promise((d) => setTimeout(d, 60)); r.onDelta(s.slice(at)); return s; };
test('chemistry that holds shows its first hint while the rest is still being written', async () => {
  const shown = async (l, how) => {
    const r = rig([]); let during = null;
    const answer = slowly(l);
    r.t.d.complete = async (q) => { r.calls.push(q); const p = answer(q); setTimeout(() => { during = during || JSON.parse(JSON.stringify(r.t.view())); }, 45); return p; };
    await how(r.t);
    return { during, after: r.t.view(), r };
  };
  const help = await shown(lesson(), (t) => t.help());
  assert.match(JSON.stringify(help.during.body), /strong nucleophile/);
  assert.equal(help.r.calls.length, 1);
  assert.match(JSON.stringify(help.after.body), /strong nucleophile/);
  const mine = lesson({ verdict: 'mistake', lines: [{ text: 'my product', ok: 'no', why: 'look at the side it comes from' }] });
  const check = await shown(mine, (t) => t.check());
  assert.equal(check.during.phase, 'checked');
  assert.equal(check.during.lines[0].word, 'Look here');
  assert.equal(check.after.phase, 'checked');
  // One that does not hold shows nothing early.
  const bad = await shown(wrongHand(), (t) => t.help());
  assert.equal(bad.during.phase, 'reading');
});

test('a traced drawing: the points must match the SMILES, and the student sees how it was read', async () => {
  const at = [[499, 266], [418, 328], [430, 412], [323, 290], [243, 353], [149, 316]];
  const seen = (smiles, trace) => ({ name: 'start', role: 'given', smiles, trace, drawn: [{ atom: 2, clockwise: [1, 3, 4], wedge: [1] }] });
  const five = '[CH3:1][CH:2]([Br:3])[CH2:4][CH2:5][CH3:6]', six = '[CH3:1][CH:2]([Br:3])[CH2:4][CH2:5][CH2:6][CH3:7]';
  const look = async (s) => checkChem(readChem({ structures: [s] }));
  const good = await look(seen(five, at));
  assert.deepEqual(good.problems, []);
  assert.equal(good.read.length, 1);
  assert.match((await look(seen(six, at))).problems[0], /traced 6 .* 7 atoms/);
  assert.match((await look(seen(six, [...at, [150, 318]]))).problems[0], /uneven/, 'a corner counted twice');
  const l = lesson(); l.chem.structures[0] = seen(five, at);
  const r = rig([l, lesson()]);
  await r.t.help();
  const pic = r.t.view().body.find((b) => b.type === 'drawing');
  assert.equal(pic.draw.caption, 'How I read the drawing');
  r.t.action('misread');
  await new Promise((d) => setTimeout(d, 20));
  assert.match(r.calls[1].text, /read the structure on the page wrong/);
});

test('mechanisms: a double bond no arrow touches keeps its E or Z', async () => {
  const kit = await load();
  const sn2 = (from, to) => checkStep(kit, { from, to, arrows: [{ from: 'lp:6', to: 'b:6-4' }, { from: 'b:4-5', to: 'a:5' }] });
  const E = '[CH3:1]/[CH:2]=[CH:3]/[CH2:4][Br:5].[OH-:6]', Z = '[CH3:1]/[CH:2]=[CH:3]\\[CH2:4][Br:5].[OH-:6]';
  assert.equal(sn2(E, 'C/C=C/CO.[Br-]').ok, true); assert.equal(sn2(Z, 'C/C=C\\CO.[Br-]').ok, true);
  const bad = sn2(E, 'C/C=C\\CO.[Br-]'); assert.equal(bad.ok, false); assert.match(bad.why, /keeps its shape and is E/);
  assert.equal(sn2(Z, 'C/C=C/CO.[Br-]').ok, false);
  assert.equal(sn2(E, 'CC=CCO.[Br-]').ok, true, 'written flat: nothing is claimed');
  assert.equal(sn2('[CH3:1][CH:2]=[CH:3][CH2:4][Br:5].[OH-:6]', 'C/C=C/CO.[Br-]').ok, true, 'the start left it open');
  // E2 makes the double bond, so the arrows alone do not say E or Z.
  const e2 = (to) => checkStep(kit, { from: '[OH-:9].[H:8][CH:2]([CH3:1])[CH:3]([CH3:4])[Br:5]', to, arrows: [{ from: 'lp:9', to: 'b:9-8' }, { from: 'b:2-8', to: 'b:2-3' }, { from: 'b:3-5', to: 'a:5' }] });
  assert.equal(e2('C/C=C/C.O.[Br-]').ok, true, e2('C/C=C/C.O.[Br-]').why); assert.equal(e2('C/C=C\\C.O.[Br-]').ok, true);
});
