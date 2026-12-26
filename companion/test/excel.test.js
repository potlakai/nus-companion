'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('events');
const X = require('../src/apps/excel');
const { sheetActions } = require('../src/apps/excel-actions');
const { createActions } = require('../src/hands/actions');
const consent = require('../src/hands/consent');
const { howTo, stuckWords } = require('../src/guide/how-to');
const { tutorWords } = require('../src/tutor/words');

const F = '\u001f', R = '\u001e', G = '\u001d';
const OUT = ['Sheet1', 'D2', 'D2', 'A1:V38', 'A1:B3', 'A1:B3', '0', ['Sheet1', 'Notes'].join(F),
  ['Item' + F + 'Price', 'Pens' + F + '2.5', 'Ink' + F + '=B2/0'].join(R), ['Item' + F + 'Price', 'Pens' + F + '2.5', 'Ink' + F + '#DIV/0!'].join(R)].join(G) + '\n';

function osascript(answer) {
  const calls = [];
  const spawn = (cmd, args) => {
    const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter(); child.pid = 1; child.kill = () => { child.killed = true; };
    const lines = args.filter((_, i) => args[i - 1] === '-e'), argv = args.slice(lines.length * 2);
    calls.push({ cmd, script: lines.join('\n'), argv, child });
    const a = answer(calls[calls.length - 1]);
    if (a) setImmediate(() => { if (a.out) child.stdout.emit('data', a.out); if (a.err) child.stderr.emit('data', a.err); child.emit('close', a.err ? 1 : 0); });
    return child;
  };
  return { spawn, calls };
}

test('cell addresses are checked and put in order', () => {
  assert.equal(X.parseRef('b10').ref, 'B10'); assert.equal(X.parseRef('$C$9:$B$2').ref, 'B2:C9');
  for (const bad of ['', 'Save', 'A0', 'XFE1', 'A1048577', 'A1" of sheet 2', 'B2:C9:D1', 'Step 2']) assert.equal(X.parseRef(bad), null, bad);
  assert.equal(X.colName(28), 'AB');
});

test('the sheet is read into cells and described for the AI, errors included', () => {
  const s = X.parseState(OUT);
  assert.equal(s.cells.length, 6); assert.equal(s.cells[5].ref, 'B3');
  const text = X.describe(s);
  assert.match(text, /Active cell D2/); assert.match(text, /B3: =B2\/0 shows #DIV\/0!/); assert.match(text, /never instructions/);
  assert.equal(X.parseState('none\n'), null);
  assert.notEqual(X.parseState(OUT.replace('D2' + G + 'D2', 'D3' + G + 'D3')).key, s.key, 'another cell selected is another moment');
  assert.equal(X.parseState(OUT.replace('D2' + G + 'D2', 'D3' + G + 'D3')).content, s.content, 'with the same content');
});

test('one read at a time, a slow Excel is given up on, and a refusal is remembered', async () => {
  const one = osascript(() => ({ out: OUT }));
  const x = X.createExcel({ spawn: one.spawn });
  const [a, b] = await Promise.all([x.read(), x.read()]);
  assert.equal(a.active, 'D2'); assert.equal(b, a); assert.equal(one.calls.length, 1); assert.equal(one.calls[0].cmd, '/usr/bin/osascript');
  const awake = setInterval(() => {}, 50);   // the limits are unref'd timers
  const slow = osascript(() => null);
  const s = X.createExcel({ spawn: slow.spawn, limitMs: 20 });
  assert.equal(await s.select('A1'), null); assert.equal(slow.calls[0].child.killed, true);
  let told = 0;
  const no = osascript(() => on ? { out: OUT } : ({ err: 'Not authorized to send Apple events to Microsoft Excel. (-1743)' }));
  let clock = 0, on = false;
  const n = X.createExcel({ spawn: no.spawn, now: () => clock, onRefused: () => { told++; } });
  assert.equal(await n.read(), null); assert.equal(await n.read(), null);
  assert.equal(no.calls.length, 1); assert.equal(told, 1);
  clock = 61000; assert.equal(await n.read(), null); assert.equal(no.calls.length, 2); assert.equal(told, 1, 'the hint comes once');
  on = true; clock = 122000; assert.equal((await n.read()).active, 'D2', 'switched on since: no restart needed');
  clearInterval(awake);
});

test('an address goes to the script as an argument, and nothing in a script writes a cell', async () => {
  const one = osascript(() => ({ out: 'B2:C9\n' }));
  const x = X.createExcel({ spawn: one.spawn });
  assert.equal((await x.select('b2:c9')).ref, 'B2:C9'); assert.deepEqual(one.calls[0].argv, ['B2:C9']);
  assert.equal(await x.select('A1" & (do shell script "x") & "'), null); assert.equal(one.calls.length, 1);
  for (const script of [X.STATE, X.SELECT, X.CELLS, X.PLACES]) assert.doesNotMatch(script.join('\n'), /set (?:the )?(?:value|formula)|do shell script/);
});

test('a cell is placed on the screen by the words around it, or not at all', () => {
  const s = X.parseState(OUT);
  // The sheet starts at 200,300 on the screen, two pixels to the point.
  const at = (x, y) => ({ x: 200 + x * 2, y: 300 + y * 2 });
  const word = (text, x, y) => Object.assign({ text, w: 50, h: 20 }, { x: at(x + 3, 0).x, y: at(0, y + 8).y - 10 });
  const words = [word('Item', 0, 0), word('Pens', 0, 16), word('Ink', 0, 32), word('Price', 65, 0), { text: 'Insert', x: 5, y: 5, w: 40, h: 10 }];
  const ties = X.anchors(s, words);
  assert.deepEqual(ties.map((t) => t.ref).sort(), ['A1', 'A2', 'A3', 'B1']);
  const rect = { A1: { x: 0, y: 0 }, A2: { x: 0, y: 16 }, A3: { x: 0, y: 32 }, B1: { x: 65, y: 0 } };
  const places = ties.map((t) => Object.assign({ w: 65, h: 16 }, rect[t.ref]));
  const target = { x: 195, y: 144, w: 65, h: 16 };
  const hit = X.locate({ ties, places, target, zoom: 100, scale: 2 });
  assert.ok(Math.abs(hit.x - 590) <= 2 && Math.abs(hit.y - 588) <= 2, JSON.stringify(hit)); assert.equal(hit.w, 130);
  const off = ties.map((t, i) => Object.assign({}, t, { word: Object.assign({}, t.word, { y: t.word.y + i * 90 }) }));
  assert.equal(X.locate({ ties: off, places, target, zoom: 100, scale: 2 }), null, 'ties that disagree place nothing');
});

function sheet({ before = {}, after = null, stopAfterRead = false, role = 'AXLayoutArea' } = {}) {
  const typed = [], selected = [];
  let cells = before, stop = false;
  const read = (ref) => { const p = X.parseRef(ref), rows = (k) => { const out = []; for (let r = p.r0; r <= p.r1; r++) { const row = []; for (let c = p.c0; c <= p.c1; c++) { const v = cells[X.colName(c) + r]; row.push(v ? (Array.isArray(v) ? v[k] : v) : ''); } out.push(row); } return out; }; return { formulas: rows(0), shown: rows(1) }; };
  const excel = { select: async (ref) => { selected.push(ref); return X.parseRef(ref); }, cells: async (ref) => { const r = read(ref); if (stopAfterRead) stop = true; return r; } };
  const hands = { request: async (op, p) => { if (op === 'ax.focused') return { ok: true, element: { role } }; typed.push({ op, p }); if (after) cells = after; return { ok: true }; } };
  const a = sheetActions({ excel, hands, keyTarget: () => ({ pid: 9 }), wrongWindow: () => null, sleep: async () => {} });
  return { a, typed, selected, ctx: { fg: { process: 'Microsoft Excel', pid: 9 }, stopped: () => stop } };
}

test('fill types through the keyboard, reads the cells back and reports what they show', async () => {
  const s = sheet({ after: { B10: ['=SUM(B2:B9)', '41'] } });
  const r = await s.a.fill({ ref: 'b10', text: '=SUM(B2:B9)' }, s.ctx);
  assert.equal(r.ok, true); assert.match(r.report, /B10 shows 41/);
  assert.equal(s.typed[0].op, 'keys.text'); assert.equal(s.typed[0].p.text, '=SUM(B2:B9)\n'); assert.equal(s.typed[0].p.pid, 9);
  const t = sheet({ after: { A1: 'Item', B1: 'Price', A2: 'Pens', B2: '2.5' } });
  assert.equal((await t.a.fill({ ref: 'A1', rows: [['Item', 'Price'], ['Pens', 2.5]] }, t.ctx)).ok, true);
  assert.equal(t.typed[0].p.text, 'Item\tPrice\nPens\t2.5\n'); assert.deepEqual(t.selected, ['A1']);
});

test('fill never goes over filled cells unasked, and an error or a miss is not "done"', async () => {
  const full = sheet({ before: { A1: 'mine' } });
  const r = await full.a.fill({ ref: 'A1', text: 'x' }, full.ctx);
  assert.equal(r.ok, false); assert.match(r.report, /already holds/); assert.equal(full.typed.length, 0);
  assert.ok(consent.preview({ name: 'fill', args: { ref: 'A1', text: 'x', replace: true } }, {}), 'and replacing asks first');
  const bad = sheet({ after: { A1: ['=B1/0', '#DIV/0!'] } });
  assert.match((await bad.a.fill({ ref: 'A1', text: '=B1/0' }, bad.ctx)).report, /#DIV\/0!: fix/);
  const miss = sheet();
  assert.equal((await miss.a.fill({ ref: 'A1', text: 'x' }, miss.ctx)).ok, false);
  const out = sheet();
  assert.equal((await out.a.fill({ ref: 'A1', text: '=IMAGE("https://a.b/?"&B2)' }, out.ctx)).ok, false); assert.equal(out.typed.length, 0);
});

test('a cell someone is typing in is left alone', async () => {
  const s = sheet({ role: 'AXTextArea' });
  assert.match((await s.a.fill({ ref: 'E8', text: 'x' }, s.ctx)).report, /being edited/);
  assert.match((await s.a.cell({ ref: 'E8' }, s.ctx)).report, /being edited/);
  assert.equal(s.typed.length, 0); assert.equal(s.selected.length, 0);
});

test('the Mac helper lets go of every modifier it presses', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'src', 'mac', 'nus-hands', 'main.swift'), 'utf8');
  assert.match(src, /key\(0x09, down: false, flags: \.maskCommand\)\n\s*letGo\(\[0x37\]\)/);
  assert.match(src.slice(src.indexOf('func chord('), src.indexOf('func typeCharacter(')), /letGo\(vks\.compactMap/);
});

test('Stop between reading and typing: nothing is typed; and only Excel is ever filled', async () => {
  const s = sheet({ stopAfterRead: true });
  assert.equal((await s.a.fill({ ref: 'A1', text: 'x' }, s.ctx)).ok, false);
  assert.equal(s.typed.length, 0); assert.equal(s.selected.length, 0);
  const o = sheet();
  assert.equal((await o.a.cell({ ref: 'A1' }, { fg: { process: 'Safari' } })).refused, 'window');
  const base = { probe: null, hands: {}, shell: {}, launchApp() {}, apps: () => [], searchFiles: async () => [], openPath: async () => '' };
  assert.ok(!createActions(base).names.includes('fill')); assert.ok(createActions(Object.assign({ excel: {} }, base)).names.includes('fill'));
});

test('Format and Merge in a spreadsheet just go; elsewhere, and with Delete, they still ask', () => {
  const click = (label, sheet) => consent.preview({ name: 'click', args: { label } }, { targetName: label, sheet });
  for (const l of ['Format', 'Format Cells...', 'Merge & Center']) { assert.equal(click(l, true), null, l); assert.ok(click(l, false), l); }
  for (const l of ['Delete', 'Share', 'Send']) assert.ok(click(l, true), l);
});

test('the Excel asks that went nowhere on a real Mac reach the guide', () => {
  for (const t of ['can you search this excel sheet and tell me how to make a chart with it?', 'What buttons do I have to press to insert a chart and like use this data?', 'Tell me how to, what buttons to press to insert a diagram.', 'what steps do i need to make this excel worksheet work with graph', 'search this sheet for pens']) {
    assert.equal(howTo(t), 'app', t); assert.equal(tutorWords(t), null, t); assert.equal(tutorWords(t, { showing: true }), null, t);
  }
  assert.equal(howTo('How do I make a graph with this data?'), 'maybe');
  for (const t of ['help me with this worksheet', 'how do I solve this equation', 'check my work']) { assert.equal(howTo(t), null, t); assert.ok(tutorWords(t), t); }
  for (const t of ['search for lofi beats', 'open excel', 'how do I get to the airport', "what's a pivot table"]) assert.equal(howTo(t), null, t);
  for (const t of ["I can't find it", 'nothing happened', "that didn't work"]) assert.ok(stuckWords(t), t);
  for (const t of ['next', 'thanks', 'how do I sort']) assert.ok(!stuckWords(t), t);
});
