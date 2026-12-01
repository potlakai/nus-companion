// The second read (0.1.40): Windows OCR leaves out a line made of one-character
// words ("x = 9"). The lines of ink the first read did not cover go behind a
// word from the same page on one sheet, the sheet is read, and the words go
// back where their ink is. Never a mark on a guess: only more word boxes.
const test = require('node:test');
const assert = require('node:assert/strict');

const { missedLines, buildSheet, readSheet, mergeReread, anchorWords } = require('../src/guide/reread');
const { parseMarkTag, parseOcrWords, resolveMark, findWords } = require('../src/guide/marks');
const { GuideSession } = require('../src/guide/session');

// ---- a drawn page ----------------------------------------------------------
// Each letter is two strokes and a bar, 12 px wide and 20 tall, 4 px apart; a
// space is 10 px more. Writing looks like that to the ink finder: many short strokes.
const W = 900, H = 500;
function page() {
  const buf = Buffer.alloc(W * H * 4, 255);
  const px = (x, y, v) => { const p = (y * W + x) * 4; buf[p] = v[0]; buf[p + 1] = v[1]; buf[p + 2] = v[2]; buf[p + 3] = 255; };
  const fill = (x0, y0, x1, y1, v) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) px(x, y, v); };
  // -> the words, each { t, x, y, w, h }, as OCR would give them
  const write = (x, y, text, v = [30, 30, 30]) => {
    const words = [];
    let cur = null;
    for (const c of text) {
      if (c === ' ') { cur = null; x += 10; continue; }
      fill(x, y, x + 3, y + 20, v); fill(x + 9, y, x + 12, y + 20, v); fill(x, y + 9, x + 12, y + 12, v);
      if (!cur) { cur = { t: '', x, y, w: 0, h: 20 }; words.push(cur); }
      cur.t += c; cur.w = x + 12 - cur.x;
      x += 16;
    }
    return words;
  };
  const read = [];
  read.push(write(40, 40, 'Question 3'));
  read.push(write(40, 100, '3x + 6 = 21'));
  read.push(write(40, 160, '3x = 27'));
  const missed = write(40, 220, 'x = 9');
  // A dark code block, one line read and one not.
  fill(420, 60, 860, 300, [16, 17, 23]);
  read.push(write(484, 100, 'def average', [230, 230, 230]));
  const code = write(484, 150, 'return total', [230, 230, 230]);
  // Not writing: a striped band, a smooth picture, a flat thumbnail.
  for (let y = 272; y < 282; y += 2) fill(40, y, 400, y + 1, [100, 100, 100]);
  for (let x = 40; x < 380; x++) { const v = Math.round(60 + (x - 40) * 140 / 340); fill(x, 330, x + 1, 470, [v, v, v]); }
  fill(420, 330, 600, 450, [200, 120, 40]);
  return { buf, read, missed, code };
}
const toOcr = (lines) => ({ width: W, height: H, lines: lines.map((words) => ({ words: words.map((w) => Object.assign({}, w)) })) });
const span = (words) => ({ x0: Math.min(...words.map((w) => w.x)), y0: Math.min(...words.map((w) => w.y)), x1: Math.max(...words.map((w) => w.x + w.w)), y1: Math.max(...words.map((w) => w.y + w.h)) });

test('the lines the first read missed are found where their ink is; read lines, pictures and stripes are not', () => {
  const p = page();
  const found = missedLines(p.buf, W, H, toOcr(p.read));
  const want = [span(p.missed), span(p.code)];
  assert.equal(found.lines.length, 2, JSON.stringify(found.lines));
  for (const w of want) {
    const got = found.lines.find((l) => Math.abs(l.y0 - w.y0) <= 2);
    assert.ok(got, 'found the line at y ' + w.y0);
    assert.ok(Math.abs(got.x0 - w.x0) <= 2 && Math.abs(got.x1 - w.x1) <= 2 && Math.abs(got.y1 - w.y1) <= 2, JSON.stringify([got, w]));
  }
  // Nothing at all to read first: nothing to look for.
  assert.equal(missedLines(p.buf, W, H, toOcr([])).lines.length, 0);
});

test('the sheet: each missed line behind a word from the page, light-on-dark turned over, read back to its own place', () => {
  const p = page();
  const first = toOcr(p.read);
  const found = missedLines(p.buf, W, H, first);
  const sheet = buildSheet(p.buf, W, H, first, found);
  assert.equal(sheet.rows.length, 2);
  assert.ok(anchorWords(first).some((w) => w.t === 'Question'));
  const lum = (x, y) => sheet.buf[(y * sheet.width + x) * 4 + 1];
  for (const r of sheet.rows) {
    // Dark writing on white in every row, the code line too.
    assert.ok(lum(r.at.x + 1, r.at.y + 1) > 200, 'the row is white behind the writing');
    let dark = 0;
    for (let y = r.at.y; y < r.at.y + r.src.h; y++) for (let x = r.at.x; x < r.at.x + r.src.w; x++) if (lum(x, y) < 100) dark++;
    assert.ok(dark > 100, 'the line itself is on the sheet, dark');
    // Something stands in front of it.
    let before = 0;
    for (let y = r.top; y < r.top + r.h; y++) for (let x = 0; x < r.at.x - 4; x++) if (lum(x, y) < 100) before++;
    assert.ok(before > 100, 'a word from the page in front of it');
  }
  // What OCR reads off the sheet goes back to the screen exactly.
  const row = sheet.rows.findIndex((r) => Math.abs(r.box.y0 - 220) <= 2);
  const r = sheet.rows[row];
  const at = (w) => ({ x: r.at.x + (w.x - r.src.x), y: r.at.y + (w.y - r.src.y), w: w.w, h: w.h, t: w.t });
  const sheetWords = [{ x: 10, y: r.top + 2, w: 124, h: 20, t: 'Question' }].concat(p.missed.map(at));
  // A word that runs from the stand-in into the line is not trusted.
  sheetWords.push({ x: r.at.x - 30, y: r.top + 2, w: 60, h: 20, t: 'Questionx' });
  const sheetOcr = { width: sheet.width, height: sheet.height, lines: [{ words: sheetWords }] };
  const back = readSheet(sheetOcr, sheet);
  assert.deepEqual(back[row].map((w) => [w.t, w.x, w.y, w.w, w.h]), p.missed.map((w) => [w.t, w.x, w.y, w.w, w.h]));
  assert.deepEqual(back[1 - row], []);
  // Merged into the first read in reading order, after the line above it.
  const merged = mergeReread(first, sheet, back);
  assert.equal(merged.lines, 1);
  const order = merged.ocr.lines.map((l) => l.words.map((w) => w.t).join(' '));
  assert.deepEqual(order, ['Question 3', '3x + 6 = 21', '3x = 27', 'x = 9', 'def average']);
  // So the red pen can mark it now, and could not before.
  const m = resolveMark(parseMarkTag('WRONG', '"x = 9" = x = 5'), { elements: [], ocr: merged.ocr, cap: { width: W, height: H, pxWidth: W, pxHeight: H }, originPhys: { x: 0, y: 0 }, ids: false });
  assert.deepEqual(m.rects[0], { x: 40, y: 220, w: 64, h: 20 });
  assert.equal(resolveMark(parseMarkTag('WRONG', '"x = 9" = x = 5'), { elements: [], ocr: first, cap: { width: W, height: H, pxWidth: W, pxHeight: H }, originPhys: { x: 0, y: 0 }, ids: false }), null);
});

test('a line the first read had more of stays as it was; one it had less of is replaced, not doubled', () => {
  const first = toOcr([[{ t: '3x', x: 40, y: 160, w: 28, h: 20 }, { t: '=', x: 82, y: 160, w: 12, h: 20 }, { t: '27', x: 108, y: 160, w: 28, h: 20 }]]);
  const sheet = { rows: [{ box: { x0: 40, y0: 160, x1: 136, y1: 180 } }] };
  const less = mergeReread(first, sheet, [[{ t: '27', x: 108, y: 160, w: 28, h: 20 }]]);
  assert.equal(less.lines, 0);
  assert.deepEqual(less.ocr.lines[0].words.map((w) => w.t), ['3x', '=', '27']);
  const partly = toOcr([[{ t: '27', x: 108, y: 160, w: 28, h: 20 }], [{ t: 'Total', x: 40, y: 300, w: 60, h: 20 }]]);
  const more = mergeReread(partly, sheet, [[{ t: '3x', x: 40, y: 160, w: 28, h: 20 }, { t: '=', x: 82, y: 160, w: 12, h: 20 }, { t: '27', x: 108, y: 160, w: 28, h: 20 }]]);
  assert.equal(more.lines, 1);
  // Nothing above it in its column: it goes after the rest.
  assert.deepEqual(more.ocr.lines.map((l) => l.words.map((w) => w.t).join(' ')), ['Total', '3x = 27']);
  assert.equal(findWords('27', more.ocr).count, 1, 'the number is there once, not twice');
});

test('the pen finds a number OCR ran together with its working, on its own share of the word, and only a whole number found once', () => {
  const CAP = { width: 1280, height: 720, pxWidth: 1920, pxHeight: 1080 };
  const ctx = (lines) => ({ elements: [], ocr: { width: 1920, height: 1080, lines: lines.map((ws) => ({ words: ws })) }, cap: CAP, originPhys: { x: 0, y: 0 }, ids: false });
  const merged = [{ t: '3x=27', x: 100, y: 200, w: 100, h: 20 }];
  const m = resolveMark(parseMarkTag('WRONG', '"27" = 15'), ctx([merged]));
  assert.deepEqual(m.rects[0], { x: 160, y: 200, w: 40, h: 20 });
  // Part of a longer number is not this number.
  assert.equal(resolveMark(parseMarkTag('WRONG', '"27" = 15'), ctx([[{ t: '3x=127', x: 100, y: 200, w: 120, h: 20 }]])), null);
  assert.equal(resolveMark(parseMarkTag('WRONG', '"27" = 15'), ctx([[{ t: 'x=2.27', x: 100, y: 200, w: 120, h: 20 }]])), null);
  // Twice on the screen: which one is not known, so neither.
  assert.equal(resolveMark(parseMarkTag('WRONG', '"27" = 15'), ctx([merged, [{ t: 'y=27+1', x: 100, y: 300, w: 120, h: 20 }]])), null);
  // A sentence word is not working; one digit is too little to go on.
  assert.equal(resolveMark(parseMarkTag('WRONG', '"27" = 15'), ctx([[{ t: 'chapter27’s', x: 100, y: 200, w: 120, h: 20 }]])), null);
  assert.equal(resolveMark(parseMarkTag('WRONG', '"9" = 5'), ctx([[{ t: 'x=9', x: 100, y: 200, w: 60, h: 20 }]])), null);
  // The plain marks never cut a word.
  assert.equal(resolveMark(parseMarkTag('CIRCLE', '"27"'), ctx([merged])), null);
});

// ---- in an answer --------------------------------------------------------------
const CAP = { dataUrl: 'data:image/jpeg;base64,AAAA', width: 1280, height: 720, pxWidth: 1920, pxHeight: 1080, display: { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 } };
const line = (y, words, x0 = 100) => { let x = x0; return words.map((w) => { const row = x + ' ' + y + ' ' + (w.length * 10) + ' 18 ' + w; x += w.length * 10 + 8; return row; }).join('\n'); };
const FULL = Object.assign({ width: 1920, height: 1080 }, parseOcrWords([line(200, ['3x', '+', '6', '=', '21']), line(240, ['3x', '=', '27']), line(280, ['x', '=', '9']), line(600, ['Total', '149'])].join('\n\n')));
const LOSSY = Object.assign({ width: 1920, height: 1080 }, parseOcrWords([line(200, ['3x', '+', '6', '=', '21']), line(240, ['3x', '=', '27']), line(600, ['Total', '149'])].join('\n\n')));
function harness(reply, reread) {
  const sent = [], logs = [], marksRecs = [];
  let rereads = 0;
  const g = new GuideSession({
    capture: async () => CAP,
    probe: { available: true, async request(op) { if (op === 'fg') return { hwnd: 7, title: 'Homework 4 - Firefox', process: 'firefox', pid: 5 }; if (op === 'uia.list') return { elements: [] }; return {}; }, async watch() { return { ok: true }; }, async unwatch() { return { ok: true }; }, status() { return { watching: null }; } },
    llm: () => ({ ready: true, provider: 'publik', async complete() { return reply; } }),
    send: (ch, p) => sent.push([ch, p]),
    screenToDip: (p) => p, dipToScreen: (p) => p,
    winBounds: () => ({ x: 0, y: 0, width: 1920, height: 1040 }),
    hashCapture: () => null, drawOn: () => true, readWords: async () => LOSSY,
    rereadWords: async (ocr) => { rereads += 1; assert.equal(ocr, LOSSY, 'the second read starts from the first'); return reread(); },
    onMarks: (rec) => marksRecs.push(rec),
    selfPid: 999, log: (m) => logs.push(m), sleep: async () => {}, now: () => 1000,
  });
  return { g, sent, logs, marksRecs, rereads: () => rereads };
}
const flush = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
const drawn = (h) => h.sent.filter(([c]) => c === 'guide:marks').map(([, p]) => p.marks[0]);

test('a check reads the missed lines once, beside the brain, and marks "x = 9" with them', async () => {
  const h = harness('I found two mistakes. Six was added, not taken away. [WRONG:"3x = 27" = 3x = 15] So x is five. [WRONG:"x = 9" = x = 5] The total is right. [RIGHT:"149"]', async () => ({ ocr: FULL, lines: 1, words: 3 }));
  await h.g.start('check my work', 'voice', { answer: 'check' });
  await flush();
  assert.deepEqual(drawn(h).map((m) => [m.shape, m.rects[0].y, m.fix || '']), [['wrong', 240, '3x = 15'], ['wrong', 280, 'x = 5'], ['right', 600, '']]);
  assert.equal(h.rereads(), 1, 'one second read for the whole answer');
  assert.equal(h.marksRecs[0].reread, 1, 'one mark could be placed only with it');
});

test('a second read that fails or finds nothing leaves the marks the first read placed', async () => {
  const h = harness('One mistake. [WRONG:"x = 9" = x = 5] And the total. [WRONG:"149" = 184]', async () => { throw new Error('probe gone'); });
  await h.g.start('check my work', 'typed', { answer: 'check' });
  await flush();
  assert.deepEqual(drawn(h).map((m) => m.rects[0].y), [600]);
  assert.ok(h.logs.some((l) => /no second read \(probe gone\)/.test(l)));
  assert.deepEqual(h.marksRecs[0].missed, ['wrong "x = 9"']);
  const none = harness('One mistake. [WRONG:"x = 9" = x = 5]', async () => null);
  await none.g.start('check my work', 'typed', { answer: 'check' });
  await flush();
  assert.equal(drawn(none).length, 0);
});

test('any other answer reads again only when a mark could not be placed', async () => {
  const placed = harness('The total is here. [CIRCLE:"149"]', async () => ({ ocr: FULL, lines: 1, words: 3 }));
  await placed.g.start('what is the total', 'typed', { answer: 'explain' });
  await flush();
  assert.equal(drawn(placed).length, 1);
  assert.equal(placed.rereads(), 0, 'every mark placed: no second read');
  const missing = harness('The last line says x is nine. [UNDERLINE:"x = 9"]', async () => ({ ocr: FULL, lines: 1, words: 3 }));
  await missing.g.start('explain this', 'typed', { answer: 'explain' });
  await flush();
  assert.equal(missing.rereads(), 1);
  assert.deepEqual(drawn(missing).map((m) => [m.shape, m.rects[0].y]), [['underline', 280]]);
});

// Security review 2026-11-24: the second read can hand a line back read worse than the first
// read had it ("Total 149" as "Tota1 l49"). A mark the first read places is not lost to that.
test('a line the second read hands back worse does not lose a mark the first read places', async () => {
  const WORSE = Object.assign({ width: 1920, height: 1080 }, parseOcrWords([line(200, ['3x', '+', '6', '=', '21']), line(240, ['3x', '=', '27']), line(280, ['x', '=', '9']), line(600, ['Tota1', 'l49'])].join('\n\n')));
  const h = harness('Two mistakes. [WRONG:"x = 9" = x = 5] And the total. [WRONG:"149" = 184]', async () => ({ ocr: WORSE, lines: 2, words: 5 }));
  await h.g.start('check my work', 'typed', { answer: 'check' });
  await flush();
  assert.deepEqual(drawn(h).map((m) => [m.rects[0].y, m.fix]), [[280, 'x = 5'], [600, '184']]);
  assert.equal(h.marksRecs[0].reread, 1, 'only "x = 9" needed the second read');
});
