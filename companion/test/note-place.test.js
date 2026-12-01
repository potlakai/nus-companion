// Where the red pen writes its fix (0.1.40). On his screen "effect" was written
// above a mistake in the middle of a sentence and landed on the line above.
// Main now sends the words around the mark; the overlay writes the fix where
// it covers none of them, nor another mark or fix, with a short line to it
// when it has to go further off.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const Marks = require('../renderer/marks');
const { parseOcrWords, nearWords } = require('../src/guide/marks');
const { GuideSession } = require('../src/guide/session');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8').replace(/\r\n/g, '\n');
const VIEW = { w: 1920, h: 1040 };
const hits = (box, rects) => rects.filter((r) => box.x < r.x + r.w && r.x < box.x + box.w && box.y < r.y + r.h && r.y < box.y + box.h);
// A paragraph: lines of words 18 px tall, 30 px apart, from x 100 to about 900.
function paragraph(y0, lines, x0 = 100, x1 = 900) {
  const out = [];
  for (let i = 0; i < lines; i++) for (let x = x0; x + 60 <= x1; x += 70) out.push({ x, y: y0 + i * 30, w: 60, h: 18 });
  return out;
}

test('the width of a fix is counted by its letters: digits wide, spaces narrow', () => {
  // Measured in the overlay's hand (Ink Free, bold) on the test page, 2026-11-23.
  assert.ok(Marks.noteWidth('184', 17.3) >= 36, 'digits: "184" was 36 px');
  assert.ok(Marks.noteWidth('They\'re going', 16.2) >= 96);
  assert.ok(Marks.noteWidth('x = 5', 18.4) >= 39);
  assert.ok(Marks.noteWidth('effect', 14) >= 40);
  assert.ok(Marks.noteWidth('1 1', 10) < Marks.noteWidth('111', 10));
});

test('without the words around it, the fix goes where it always did', () => {
  const m = { shape: 'wrong', rects: [{ x: 158, y: 600, w: 30, h: 18 }], fix: '184' };
  assert.deepEqual(Marks.placeNote(m, VIEW), Marks.notePlace(m, VIEW));
  const above = { shape: 'wrong', rects: [{ x: 700, y: 400, w: 110, h: 18 }], fix: 'They\'re going', above: true };
  assert.deepEqual(Marks.placeNote(above, VIEW), Marks.notePlace(above, VIEW));
});

test('room beside it: beside it, as before', () => {
  const words = [{ x: 100, y: 600, w: 50, h: 18 }];
  const n = Marks.placeNote({ shape: 'wrong', rects: [{ x: 158, y: 600, w: 30, h: 18 }], fix: '184', near: words }, VIEW);
  assert.ok(n.x > 188 + 16 && Math.abs(n.y - 615) < 12 && !n.leader, JSON.stringify(n));
});

test('in the middle of a sentence with lines above and below: never on a word, and joined by a short line when it goes further off', () => {
  // The mistake is a word in line 3 of 6; every near spot (beside, above, below, before) is on a word.
  const words = paragraph(300, 6);
  const mistake = { x: 380, y: 360, w: 60, h: 18 };
  const near = words.filter((w) => !(w.x === mistake.x && w.y === mistake.y));
  const n = Marks.placeNote({ shape: 'wrong', rects: [mistake], fix: 'effect', near }, VIEW);
  assert.ok(n && n.box, JSON.stringify(n));
  assert.deepEqual(hits(n.box, near), [], 'covers no word');
  assert.ok(n.leader, 'a short line to it');
  const [a, b] = n.leader;
  assert.ok(Math.hypot(a.x - (mistake.x + mistake.w / 2), a.y - (mistake.y + mistake.h / 2)) < 80, 'the line starts at the mistake');
  assert.ok(b.x >= n.box.x - 1 && b.x <= n.box.x + n.box.w + 1 && b.y >= n.box.y - 1 && b.y <= n.box.y + n.box.h + 1, 'and ends at the fix');
  assert.ok(Math.hypot(b.x - a.x, b.y - a.y) < 400, 'not across the screen');
});

test('a sentence that carries on, with room above: written above, as a proofreader does', () => {
  const words = [{ x: 820, y: 400, w: 80, h: 18 }, { x: 910, y: 400, w: 60, h: 18 }, { x: 600, y: 400, w: 90, h: 18 }];
  const mistake = { x: 700, y: 400, w: 110, h: 18 };
  const n = Marks.placeNote({ shape: 'wrong', rects: [mistake], fix: 'They\'re going', near: words }, VIEW);
  assert.ok(n.y < 400 && Math.abs(n.x - 700) < 2 && !n.leader, JSON.stringify(n));
  assert.deepEqual(hits(n.box, words), []);
});

test('a fix is not written over another mark or another fix', () => {
  const words = [{ x: 100, y: 200, w: 50, h: 18 }];
  const mistake = { x: 158, y: 200, w: 30, h: 18 };
  const free = Marks.placeNote({ shape: 'wrong', rects: [mistake], fix: '184', near: words }, VIEW);
  // The same spot already holds another fix: somewhere else, still on no word.
  const taken = [free.box];
  const n = Marks.placeNote({ shape: 'wrong', rects: [mistake], fix: '184', near: words }, VIEW, taken);
  assert.deepEqual(hits(n.box, taken), []);
  assert.deepEqual(hits(n.box, words), []);
});

test('nothing clear anywhere near: the near spot over the fewest words, never off the screen', () => {
  // Wall to wall words.
  const words = [];
  for (let y = 0; y < 1040; y += 22) for (let x = 0; x < 1920; x += 40) words.push({ x, y, w: 38, h: 18 });
  const mistake = { x: 400, y: 440, w: 38, h: 18 };
  const n = Marks.placeNote({ shape: 'wrong', rects: [mistake], fix: 'effect', near: words.filter((w) => !(w.x === 400 && w.y === 440)) }, VIEW);
  assert.ok(n && n.box.x >= 0 && n.box.x + n.box.w <= 1920 && n.box.y >= 0, JSON.stringify(n));
});

test('main sends the words around a fix, in the overlay\'s coordinates, and only for a fix', async () => {
  const line = (y, ws, x0 = 100) => { let x = x0; return ws.map((w) => { const r = x + ' ' + y + ' ' + (w.length * 10) + ' 18 ' + w; x += w.length * 10 + 8; return r; }).join('\n'); };
  const OCR = Object.assign({ width: 1920, height: 1080 }, parseOcrWords([line(370, ['Most', 'students', 'study', 'better']), line(400, ['Their', 'going', 'to', 'remember', 'more']), line(430, ['if', 'they', 'stop']), line(900, ['far', 'away', 'words'])].join('\n\n')));
  const CAP = { dataUrl: 'data:image/jpeg;base64,AAAA', width: 1280, height: 720, pxWidth: 1920, pxHeight: 1080, display: { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 } };
  // nearWords: the words in the box round the mark, nearest first, not the far ones.
  const near = nearWords([{ x: 100, y: 400, w: 108, h: 18 }], { ocr: OCR, cap: CAP, originPhys: { x: 0, y: 0 } }, { lines: 7, across: 640 });
  assert.ok(near.length >= 10 && near.every((r) => r.y < 600), JSON.stringify(near.slice(0, 3)));
  const sent = [];
  const g = new GuideSession({
    capture: async () => CAP,
    probe: { available: true, async request(op) { if (op === 'fg') return { hwnd: 7, title: 'Essay - Firefox', process: 'firefox', pid: 5 }; return { elements: [] }; }, async watch() { return { ok: true }; }, async unwatch() { return { ok: true }; }, status() { return { watching: null }; } },
    llm: () => ({ ready: true, provider: 'publik', async complete() { return 'Two slips. Their should be they\'re. [WRONG:"Their going" = They\'re going] The rest reads well. [RIGHT:"if they stop"]'; } }),
    send: (ch, p) => sent.push([ch, p]),
    // The overlay window starts 40 px down: what is sent is in its coordinates.
    screenToDip: (p) => p, dipToScreen: (p) => p, winBounds: () => ({ x: 0, y: 40, width: 1920, height: 1040 }),
    hashCapture: () => null, drawOn: () => true, readWords: async () => OCR,
    selfPid: 999, log: () => {}, sleep: async () => {}, now: () => 1000,
  });
  await g.start('check my work', 'typed', { answer: 'check' });
  for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
  const marks = sent.filter(([c]) => c === 'guide:marks').map(([, p]) => p.marks[0]);
  const wrong = marks.find((m) => m.shape === 'wrong'), tick = marks.find((m) => m.shape === 'right');
  assert.ok(Array.isArray(wrong.near) && wrong.near.length >= 8, 'the words go with a fix');
  assert.ok(wrong.near.some((r) => r.y === 370 - 40), 'in the overlay\'s coordinates (40 px up)');
  assert.ok(!('near' in tick), 'a tick writes nothing, so nothing goes with it');
  // And the overlay takes them, writes the fix with them, and draws the line to it.
  assert.match(read('renderer/renderer.js'), /Array\.isArray\(m\.near\) \? \{ near: m\.near\.map\(markRect\) \} : \{\}/);
  const layer = read('renderer/marks.js');
  assert.match(layer, /const note = mark\.shape === 'wrong' \? placeNote\(mark, view, taken\) : null;/);
  assert.match(layer, /p\.setAttribute\('class', 'mark-' \+ layer \+ ' mark-leader'\);/);
  assert.match(read('renderer/styles.css'), /#marks-layer \.mark-leader\.mark-core \{ stroke-width: 1\.8; \}/);
});
