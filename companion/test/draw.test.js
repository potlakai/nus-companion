'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { compile } = require('../src/draw/expr');
const { readDraw, drawText, KINDS } = require('../src/draw/spec');
const { drawIt } = require('../src/draw');
const { drawnViews } = require('../src/draw/on-card');
const { drawWords } = require('../src/draw/words');
const { Examples, LEFT_OUT } = require('../src/draw/example');
const { INKS, reagentRuns } = require('../src/draw/scene');

const SN2 = { kind: 'mechanism', from: '[OH-:1].[CH3:2][Br:3]', arrows: [{ from: 'lp:1', to: 'a:2' }, { from: 'b:2-3', to: 'a:3' }], to: '[OH:1][CH3:2].[Br-:3]' };
const NO_EXIT = { ...SN2, arrows: [SN2.arrows[0]] };   // nothing leaves: carbon would hold ten electrons
const PARABOLA = { kind: 'graph', x: [-3, 3], curves: [{ f: 'x^2 - 4', label: 'f' }], points: [{ x: 2, on: 'x^2 - 4', label: '(2, 0)' }] };
const words = (scene) => scene.items.filter((i) => i.t === 'text').map((i) => i.runs.map((r) => r.t).join(''));

test('formulas are read the way a student writes them, and never run as code', () => {
  const at = (f, x) => compile(f)(x);
  assert.equal(at('x^2 - 2x', 3), 3);
  assert.equal(at('-x^2', 3), -9);
  assert.equal(at('2^3^2', 0), 512);
  assert.equal(at('y = 3(x+1)/2', 1), 3);
  assert.equal(at('f(x) = |x - 5|', 1), 4);
  assert.ok(Math.abs(at('sin 2x', Math.PI / 4) - 1) < 1e-12);
  assert.ok(Math.abs(at('sin^2(x) + cos^2(x)', 0.7) - 1) < 1e-12);
  assert.ok(Math.abs(at('x sin(x)', 2) - 2 * Math.sin(2)) < 1e-12);
  assert.ok(Math.abs(at('x^(1/3)', -8) + 2) < 1e-12);
  assert.ok(Math.abs(at('x^(2/3)', -8) - 4) < 1e-12);
  assert.ok(Math.abs(at('e^(-x)', 1) - Math.exp(-1)) < 1e-12);
  for (const bad of ['process.exit()', 'x;1', 'constructor', 'x +', '(x', 'foo(x)', '', 'z^2', 'require("fs")']) assert.equal(compile(bad), null, bad);
});

test('what the model sends is read into a clean description, or refused', () => {
  assert.equal(readDraw(null), null);
  assert.equal(readDraw({ kind: 'svg', svg: '<script>' }), null);
  assert.equal(readDraw({ kind: 'molecule', smiles: 'C<img>' }), null);
  assert.equal(readDraw({ kind: 'chair', groups: [{ at: 1, up: true, text: 'OH' }, { at: 1, up: true, text: 'H' }] }), null, 'two groups in one place');
  assert.equal(readDraw({ kind: 'diagram', shapes: [{ t: 'line', from: 'A', to: [1, 1] }] }), null, 'a point that was never given');
  assert.equal(readDraw({ kind: 'mechanism', from: 'C', arrows: [{ from: 'O', to: 'C' }] }), null);
  assert.equal(readDraw({ ...SN2, extra: 'x' }).extra, undefined);
  for (const k of KINDS) assert.ok(drawText().includes('"kind": "' + k + '"'), k + ' is explained to the model');
});

test('every example in the instructions can be drawn', async () => {
  let n = 0;
  for (const line of drawText().split('\n')) {
    const m = /^- (\{"kind".*\})/.exec(line);
    if (!m || /<|\.\.\./.test(m[1])) continue;
    const r = await drawIt(JSON.parse(m[1]));
    // The molecule's mark names an atom number that its SMILES does not carry: the text says it must.
    if (/"kind": "molecule"/.test(line)) { assert.equal(r.ok, false); assert.match(r.why, /not there/); } else assert.equal(r.ok, true, line + ' ' + r.why);
    n++;
  }
  assert.ok(n >= 6);
});

test('a mechanism is drawn only when its arrows lead to what comes next', async () => {
  const good = await drawIt(SN2), bad = await drawIt(NO_EXIT), wrong = await drawIt({ ...SN2, to: '[OH:1][CH2+:2].[Br-:3]' });
  assert.equal(good.ok, true);
  assert.equal(good.scene.items.filter((i) => i.ink === 'accent' && !i.fill).length, 2, 'two curly arrows');
  assert.equal(bad.ok, false); assert.match(bad.why, /electrons/);
  assert.equal(wrong.ok, false);
  assert.match((await drawIt({ kind: 'molecule', smiles: 'CC(C)(C)(C)C' })).why, /5 bonds/);
});

test('R and S, axial and equatorial are worked out by code', async () => {
  assert.ok(words((await drawIt({ kind: 'molecule', smiles: 'C[C@H](O)CC', stereo: true })).scene).includes('(S)'));
  assert.ok(words((await drawIt({ kind: 'molecule', smiles: 'C[C@@H](O)CC', stereo: true })).scene).includes('(R)'));
  const chair = async (groups) => words((await drawIt({ kind: 'chair', groups })).scene).at(-1) && words((await drawIt({ kind: 'chair', groups })).scene).find((w) => /axial|equatorial/.test(w));
  assert.equal(await chair([{ at: 1, up: true, text: 'CH3' }, { at: 2, up: false, text: 'CH3' }]), 'axial, axial', 'trans-1,2 is both axial or both equatorial');
  assert.equal(await chair([{ at: 1, up: true, text: 'CH3' }, { at: 4, up: true, text: 'CH3' }]), 'axial, equatorial', 'cis-1,4 is one of each');
});

test('a wedge still means the same after the molecule is turned to face its partner', async () => {
  // Turned in the plane of the page, never flipped: reading the picture back gives the same hand.
  const { load } = require('../src/chem/kit'), kit = await load();
  const { reaction } = require('../src/draw/molecule');
  const from = '[N:1]#[C-:2].[CH3:3][C@H:4]([Br:5])[CH2:6][CH3:7]', laid = kit.layout(from);
  const s = reaction({ from, to: '', arrows: [{ from: 'lp:2', to: 'a:4' }, { from: 'b:4-5', to: 'a:5' }], marks: [] }, () => laid);
  assert.ok(s);
  const xy = laid.atoms.map((a) => [a.x, a.y]), cross = (p, q, r) => Math.sign((q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]));
  const { row } = require('../src/draw/molecule'), r = row(laid, { arrows: [{ from: 'lp:2', to: 'a:4' }, { from: 'b:4-5', to: 'a:5' }] }), at = (m) => r.pos.get(r.byMap.get(m)), was = (m) => xy[r.byMap.get(m)];
  // The page runs downward, so a turn keeps the sense of every corner once y is counted up again.
  const up = (p) => [p[0], -p[1]];
  assert.equal(cross(up(at(4)), up(at(3)), up(at(5))), cross(was(4), was(3), was(5)));
  assert.equal(cross(up(at(4)), up(at(5)), up(at(6))), cross(was(4), was(5), was(6)));
  assert.ok(at(2)[0] < at(4)[0] && at(4)[0] < at(5)[0], 'the nucleophile, then the carbon, then what leaves');
});

test('graphs: curves keep out of their own gaps, and points sit on the curve', async () => {
  const pieces = async (f, x = [-5, 5]) => (await drawIt({ kind: 'graph', x, y: [-4, 4], curves: [{ f }] })).scene.items.filter((i) => i.ink === 'curve1').length;
  assert.equal(await pieces('1/x'), 2);
  assert.equal(await pieces('x^3'), 1);
  assert.equal(await pieces('floor(x)', [0.5, 3.5]), 4);
  const { scene } = await drawIt(PARABOLA), dot = scene.items.find((i) => i.t === 'dot'), curve = scene.items.find((i) => i.ink === 'curve1');
  assert.ok(curve.d.some((c) => Math.hypot(c[1] - dot.x, c[2] - dot.y) < 4));
  assert.equal((await drawIt({ kind: 'graph', curves: [{ f: 'alert(1)' }] })).ok, false);
});

test('a square corner is drawn only on a right angle', async () => {
  const corner = (C) => drawIt({ kind: 'diagram', points: { A: [10, 10], B: [80, 10], C }, shapes: [{ t: 'polygon', points: ['A', 'B', 'C'] }, { t: 'angle', at: 'A', from: 'B', to: 'C', right: true }] });
  assert.equal((await corner([10, 60])).ok, true);
  assert.equal((await corner([30, 60])).ok, false);
});

test('a scene holds only numbers, words and known inks', async () => {
  for (const d of [SN2, PARABOLA, { kind: 'energy', levels: [{ e: 0, label: '<b>hi</b>' }, { e: 5 }] }]) {
    const { scene } = await drawIt(d);
    for (const i of scene.items) { assert.ok(['path', 'dot', 'text'].includes(i.t)); assert.ok(INKS.has(i.ink)); if (i.d) assert.ok(i.d.every((c) => /^[MLCQZ]$/.test(c[0]) && c.slice(1).every(Number.isFinite))); }
  }
  assert.ok(!/innerHTML/.test(fs.readFileSync(path.join(__dirname, '../renderer/drawing.js'), 'utf8')));
  const css = fs.readFileSync(path.join(__dirname, '../renderer/drawing.css'), 'utf8');
  for (const ink of INKS) assert.ok(css.includes('.dr-' + ink + ' '), ink + ' has a colour');
  assert.ok(!/#[0-9a-f]{3,6}\b/i.test(css), 'colours come from tokens.css');
  assert.equal(reagentRuns('1. H2SO4').filter((r) => r.k === 'sub').length, 2);
  assert.ok(reagentRuns('heat, 2 hours').every((r) => !r.k));
});

test('the card gets shapes, never the description, and never one that came too late', async () => {
  const sent = [];
  let free;
  const show = drawnViews({ draw: (d) => (d.slow ? new Promise((r) => { free = () => r({ ok: true, scene: { d } }); }) : Promise.resolve(d.bad ? { ok: false, why: 'x' } : { ok: true, scene: { d } })), send: (v) => sent.push(v) });
  await show({ body: [{ type: 'say' }, { type: 'drawing', draw: { a: 1 } }] });
  assert.deepEqual(sent[0].body[1], { type: 'drawing', wait: true });
  assert.ok(sent[1].body[1].scene);
  await show({ body: [{ type: 'drawing', draw: { a: 1 } }] });
  assert.equal(sent.length, 3, 'worked out once');
  await show({ body: [{ type: 'drawing', draw: { bad: 1 } }] });
  assert.deepEqual(sent.at(-1).body, []);
  const late = show({ body: [{ type: 'drawing', draw: { slow: 1 } }] });
  show(null); free(); await late;
  assert.equal(sent.at(-1), null, 'a closed card stays closed');
});

test('asks for a drawing or an example are told from everything else', () => {
  const act = (t, o) => { const w = drawWords(t, o); return w && w.act + (w.screen ? ' screen' : ''); };
  for (const t of ['draw the SN2 mechanism', 'can you draw me benzene', 'graph y = x^2 - 4', 'show me an example of integration by parts', 'what does a chair conformation look like', 'show me a free body diagram for a block on a ramp', 'show me the structure of caffeine']) assert.equal(act(t), 'example', t);
  for (const t of ['draw this', 'graph this function', 'draw the mechanism for problem 3', 'show me an example like this one']) assert.equal(act(t), 'example screen', t);
  for (const t of ['draw a circle around the save button', 'draw a graph in excel', 'give me an example of a cover letter', 'how do I draw a chart', 'open the graph', 'what is an example of irony', 'draw attention to the title', 'give me an example', 'check my work', 'next step']) assert.equal(act(t), null, t);
  assert.equal(act('another example', { showing: true }), 'another');
  assert.equal(act('give me an example', { lesson: true }), 'example screen');
});

// ---- the example on the card ---------------------------------------------------------------
const EXAMPLE = { title: 'SN2 on bromomethane', steps: [{ say: 'Hydroxide attacks the carbon from behind.', draw: SN2 }, { say: 'The product is methanol.', draw: { kind: 'molecule', smiles: 'CO' } }] };
function rig({ replies = [], settings = {}, title = '', draw = drawIt } = {}) {
  const views = [], said = [], calls = [], records = [];
  const t = new Examples({
    draw, settings: () => settings, front: async () => ({ title }), capture: async () => ({ dataUrl: 'data:image/jpeg;base64,AA' }),
    complete: async (req) => { calls.push(req); const r = replies.shift(); return typeof r === 'function' ? r(req) : typeof r === 'string' ? r : JSON.stringify(r); },
    send: (c, p) => { if (c === 'tutor:view') views.push(p && JSON.parse(JSON.stringify(p))); else said.push(p.text); }, record: (r) => records.push(r),
  });
  return { t, views, said, calls, records, view: () => views.at(-1), ids: () => views.at(-1).actions.map((a) => a.id) };
}

test('a worked example goes through its steps, says each one, and answers a question', async () => {
  const r = rig({ replies: [EXAMPLE, { steps: [{ say: 'Because bromide holds the charge well.', draw: null }] }] });
  assert.equal(await r.t.example('draw the SN2 mechanism'), true);
  assert.equal(r.calls.length, 1); assert.equal(r.calls[0].image, undefined, 'the screen is not read for a textbook example');
  assert.deepEqual(r.view().steps, { at: 1, of: 2 });
  assert.equal(r.view().body[0].draw.kind, 'mechanism');
  r.t.action('next');
  assert.equal(r.view().body[0].draw.smiles, 'CO');
  assert.deepEqual(r.said, ['Hydroxide attacks the carbon from behind.', 'The product is methanol.']);
  assert.ok(r.ids().includes('another'));
  await r.t.ask('why does bromide leave?');
  assert.match(r.view().body[0].text[0], /bromide holds/);
  r.t.action('back'); assert.equal(r.view().steps.at, 2);
  r.t.action('back'); assert.equal(r.view().steps.at, 1);
});

test('a drawing that does not hold goes back once with the reason, and is left out if it fails again', async () => {
  const bad = { ...EXAMPLE, steps: [{ ...EXAMPLE.steps[0], draw: NO_EXIT }, EXAMPLE.steps[1]] };
  const fixed = rig({ replies: [bad, { steps: [{ step: 1, say: 'Hydroxide attacks as bromide leaves.', draw: SN2 }] }] });
  await fixed.t.example('draw SN2');
  assert.match(fixed.calls[1].text, /step 1: .*electrons/);
  assert.equal(fixed.view().body[0].draw.arrows.length, 2);
  assert.equal(fixed.view().body[1].text[0], 'Hydroxide attacks as bromide leaves.');
  assert.ok(!JSON.stringify(fixed.views).includes('"arrows":[{"from":"lp:1","to":"a:2"}]'), 'the wrong one was never on the card');
  const still = rig({ replies: [bad, { steps: [{ step: 1, draw: NO_EXIT }] }] });
  await still.t.example('draw SN2');
  assert.equal(still.calls.length, 2);
  assert.deepEqual(still.view().body.map((b) => b.type), ['say', 'note']);
  assert.equal(still.view().body[1].text, LEFT_OUT);
});

test('Stop ends an example at once, and nothing of it lands later', async () => {
  let free;
  const r = rig({ replies: [() => new Promise((ok) => { free = () => ok(JSON.stringify(EXAMPLE)); })] });
  const p = r.t.example('draw SN2');
  await new Promise((x) => setTimeout(x, 5));
  assert.equal(r.view().busy, 'Working it out');
  assert.equal(r.t.stop(true), true);
  assert.equal(r.view(), null);
  const n = r.views.length; free(); await p;
  assert.equal(r.views.length, n); assert.equal(r.said.length, 0); assert.equal(r.t.working(), false);
  // Once it is all there, Stop quiets Pip and leaves it up; another Stop closes it, and it can come back.
  const q = rig({ replies: [EXAMPLE] });
  await q.t.example('draw SN2');
  q.t.stop(true); assert.ok(q.view());
  q.t.stop(false); assert.equal(q.view(), null);
  assert.equal(q.t.kept(), true); q.t.reopen(); assert.equal(q.view().steps.of, 2);
});

test('a class set to hints only gets a different example, not its own problem solved', async () => {
  const held = /does not allow showing solutions/;
  const settings = { classes: [{ name: 'Organic Chemistry', rule: 'hints' }, { name: 'Physics', rule: 'full' }] };
  const one = async (title) => { const r = rig({ replies: [EXAMPLE], settings, title }); await r.t.example('draw this', { screen: true }); assert.ok(r.calls[0].image); return held.test(r.calls[0].system); };
  assert.equal(await one('Organic Chemistry, problem set 2'), true);
  assert.equal(await one('Physics lab'), false);
  assert.equal(await one('Untitled'), true, 'no class to go by: the strictest one counts');
});

test('an example can be opened beside a homework problem, and the hint is still there after', async () => {
  const lesson = { found: true, same: false, label: 'Problem 3', problem: 'Solve 2x + 5 = 23', answer: 'x = 9', lines: [], verdict: 'none', nudge: { say: 'Undo the 5 first.' }, steps: [{ title: 'Undo', say: 'Take 5 from both sides.', work: ['2x = 18'] }], confidence: 0.9 };
  const r = rig({ replies: [lesson, EXAMPLE] });
  await r.t.help('');
  await r.t.example('give me an example', { screen: true });
  assert.match(r.calls[1].text, /working on: Solve 2x/); assert.match(r.calls[1].system, /does not allow/); assert.ok(!r.calls[1].text.includes('x = 9'));
  r.t.action('lesson');
  assert.equal(r.view().title, 'Problem 3');
  assert.equal(r.t.exampleUp, false);
});
