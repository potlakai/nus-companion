// Circle something and ask (2026-12-25): what a circle means, the picture the plan gets, and the
// wiring that keeps the mouse, Stop and the question where they belong.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Circle = require('../src/circle');
const Layer = require('../renderer/circle');

const read = (p) => fs.readFileSync(path.join(__dirname, '..', p), 'utf8');
const main = read('index.js');

// A 1000 x 600 page: three problems down the left, one beside them, a note far off.
const line = (x, y, text) => { let at = x; return { words: text.split(' ').map((t) => { const w = { t, x: at, y, w: t.length * 10, h: 20 }; at += t.length * 10 + 8; return w; }) }; };
const PAGE = { width: 1000, height: 600, lines: [
  line(100, 100, '3. Solve x + 4 = 9'), line(120, 130, 'x = 13'), line(100, 200, '4. Find the slope'), line(100, 300, '5. Read the graph'), line(700, 100, 'Due on Friday'),
] };
const loop = (x, y, w, h) => Array.from({ length: 40 }, (_, i) => ({ x: (x + w / 2 + w / 2 * Math.cos(i / 39 * 6.28)) / 1000, y: (y + h / 2 + h / 2 * Math.sin(i / 39 * 6.28)) / 600 }));
const aim = (points, tap) => Circle.aim({ points, tap: !!tap, ocr: PAGE, aspect: 1000 / 600 });

test('a circle round one line is that line, by its own words', () => {
  const r = aim(loop(70, 180, 260, 60));
  assert.equal(r.text, '4. Find the slope');
  assert.equal(r.label, '4. Find the slope');
  assert.deepEqual(r.choices, []);
});

test('a circle round part of a line takes only that part', () => {
  assert.equal(aim(loop(105, 118, 90, 44)).text, 'x = 13');
  assert.doesNotMatch(aim(loop(700, 85, 60, 50)).text, /Friday/);
});

test('one numbered problem and its working is one thing; two are a question', () => {
  assert.deepEqual(aim(loop(40, 70, 320, 110)).choices, []);
  const two = aim(loop(20, 60, 380, 190));
  assert.deepEqual(two.choices.map((c) => c.label), ['Number 3: Solve x + 4 = 9', 'Number 4: Find the slope']);
  assert.equal(two.choices[0].text, '3. Solve x + 4 = 9\nx = 13', 'the working under a problem belongs to it');
  assert.ok(two.choices[0].box.y + two.choices[0].box.h <= 200 / 600, 'its box stops before the next problem');
});

test('a decimal at the start of a line is not a problem number', () => {
  assert.equal(Circle.problemNumber('3.5 metres'), null);
  assert.equal(Circle.problemNumber('12) Name'), '12');
  assert.equal(Circle.problemNumber('Problem 7: prove'), '7');
});

test('a line drawn under words means the words on it', () => {
  const r = aim(Array.from({ length: 20 }, (_, i) => ({ x: (100 + i * 10) / 1000, y: 224 / 600 })));
  assert.match(r.text, /Find the/);
});

test('a click takes the line under it, and says so when there are no words', () => {
  assert.equal(aim([{ x: 0.13, y: 210 / 600 }], true).text, '4. Find the slope');
  const none = aim([{ x: 0.8, y: 0.8 }], true);
  assert.equal(none.words, false);
  assert.equal(none.label, Circle.NO_WORDS);
});

test('with no reader the place still goes, with no words', () => {
  const r = Circle.aim({ points: loop(100, 100, 200, 100), tap: false, ocr: null });
  assert.equal(r.words, false);
  assert.ok(r.box.w > 0.19 && r.box.h > 0.15);
});

test('what the page sends is checked', () => {
  const id = (x, y) => ({ x, y });
  assert.equal(Circle.cleanPoints(null, id), null);
  assert.equal(Circle.cleanPoints([], id), null);
  assert.equal(Circle.cleanPoints([[1, 'a']], id), null);
  assert.equal(Circle.cleanPoints(Array(5000).fill([0, 0]), id), null);
  assert.deepEqual(Circle.cleanPoints([[-1, 2]], id), [{ x: 0, y: 1 }]);
});

const canvas = (w, h, v, paint) => { const b = Buffer.alloc(w * h * 4, v); if (paint) paint((x, y, c) => b.fill(c, (y * w + x) * 4, (y * w + x) * 4 + 4)); return b; };
test('an empty margin or a soft gradient is nothing; a thin graph line is something', () => {
  assert.equal(Circle.hasInk(canvas(300, 200, 255), 300, 200), false);
  assert.equal(Circle.hasInk(canvas(300, 200, 0, (dot) => { for (let y = 0; y < 200; y++) for (let x = 0; x < 300; x++) dot(x, y, Math.floor(x / 2)); }), 300, 200), false);
  assert.equal(Circle.hasInk(canvas(300, 200, 255, (dot) => { for (let x = 40; x < 260; x++) dot(x, 100, 0); }), 300, 200), true);
  assert.equal(Circle.hasInk(canvas(300, 200, 255, (dot) => { for (let y = 40; y < 160; y++) dot(100, y, 0); }), 300, 200), true);
});

test('the plan gets one picture: the screen with the place outlined, and the close-up under it', () => {
  const box = { x: 0.25, y: 0.25, w: 0.25, h: 0.25 };
  const plan = Circle.layout({ width: 3200, height: 2000 }, box);
  assert.deepEqual(plan.full, { width: 1280, height: 800 });
  assert.ok(plan.close.width <= 1280 && plan.close.height <= 600);
  assert.ok(plan.close.width / plan.crop.width > 0.4, 'the close-up is sharper than the same place on the screen above');
  const out = Circle.compose({ buf: canvas(80, 40, 255), width: 80, height: 40 }, { buf: canvas(60, 20, 128), width: 60, height: 20 }, box);
  assert.equal(out.width, 80); assert.equal(out.height, 40 + Circle.BAR + 20);
  const at = (x, y) => [...out.buf.subarray((y * 80 + x) * 4, (y * 80 + x) * 4 + 3)];
  assert.deepEqual(at(19, 15), [0xBF, 0x5F, 0x1F], 'outlined in the person\'s blue');
  assert.deepEqual(at(30, 15), [255, 255, 255], 'and not painted over');
  assert.deepEqual(at(5, 40 + Circle.BAR + 5), [128, 128, 128]);
  assert.deepEqual(at(5, 45), [0, 0, 0]);
});

test("Pip's mark may only land in or beside the circle", () => {
  const near = Circle.wordsNear(PAGE, aim(loop(70, 180, 260, 60)).box);
  assert.deepEqual(near.lines.map((l) => l.words.map((w) => w.t).join(' ')), ['4. Find the slope']);
});

test('the stroke: a click is told from a circle, and a long one is thinned', () => {
  assert.equal(Layer.isTap([[5, 5], [9, 8]]), true);
  assert.equal(Layer.isTap([[5, 5], [40, 8]]), false);
  const t = Layer.thin(Array.from({ length: 3000 }, (_, i) => [i, 0]), Layer.MAX_SENT);
  assert.equal(t.length, Layer.MAX_SENT); assert.deepEqual(t[0], [0, 0]); assert.deepEqual(t.at(-1), [2999, 0]);
});

test('the keys: a circle on a Mac, the control under the pointer elsewhere', () => {
  assert.match(main, /if \(IS_MAC\) chord\('Control\+Shift\+T', STANDALONE \|\| !FOUNDER \? circleStart : harnessStep\);/);
  assert.match(main, /else if \(STANDALONE\) chord\('CommandOrControl\+Shift\+T', selectAtCursor\);/);
});

test('the wiring: the mouse is held only while drawing, and everything ends it', () => {
  assert.match(read('preload.js'), /'circle'/);
  const html = read('renderer/index.html'), js = read('renderer/renderer.js');
  assert.ok(html.indexOf('circle.js') > 0 && html.indexOf('circle.js') < html.indexOf('renderer.js?'));
  assert.match(js, /if \(circle && circle\.drawing\) return true;/);
  assert.match(read('renderer/styles.css'), /#circle-layer \{[^}]*pointer-events: none/);
  const dismiss = /function guideDismiss\(reason\) \{([\s\S]*?)\n\}/.exec(main)[1];
  assert.match(dismiss, /send\('circle', \{ type: 'end' \}\)/, 'Esc, Stop, Pause and Off all come through here');
});

test('a waiting circle takes the next words, but "stop" is still a stop', () => {
  assert.match(main, /if \(circleWaiting\(\) && !sound\) \{\n\s+if \(saysStop\(text\)\) stopEverything\('voice'\);/);
  assert.match(main, /if \(p\.about && circleWaiting\(\)\) \{ answerCircle\(p\.text, 'typed'\); return; \}/);
  // Every wait asks again before it shows anything.
  const answer = /async function answerCircle\([\s\S]*?\n\}/.exec(main)[0];
  assert.match(answer, /takeBusy\(\), stopped = stopCheck\(\)/);
  assert.match(answer, /if \(stopped\(\) \|\| selection !== sel/);
  assert.match(answer, /const llm = guideLlm\(\);/, 'the class rules ride along with every question');
});

// ---- the bug hunt of 2026-12-25 (reviews/freebuff/circle-settings-bugs.md) ----
test('an underline that is not level still reads its line, and only that one', () => {
  for (const rise of [0, 20, 30, 35, 60]) {
    const r = aim(Array.from({ length: 30 }, (_, i) => ({ x: (90 + i * 8.6) / 1000, y: (228 + rise / 2 - i / 29 * rise) / 600 })));
    assert.match(r.text, /Find the/, rise + ' px of rise');
    assert.doesNotMatch(r.text, /\n/);
  }
});

test('the ends of two numbered lines are only those words', () => {
  const r = aim(loop(225, 85, 80, 150));
  assert.match(r.text, /9/); assert.match(r.text, /slope/);
  assert.deepEqual(r.choices, []);
});

test('most of a numbered line is that problem, even with its number left out', () => {
  assert.deepEqual(aim(loop(112, 60, 330, 190)).choices.map((c) => c.number), [3, 4]);
});

test('"Which one do you mean?" can be answered aloud', () => {
  const choices = [{ number: 3, label: 'a' }, { number: 12, label: 'b' }, { all: true, label: 'All of it' }];
  const says = (t) => Circle.spokenChoice(t, choices);
  assert.deepEqual(says('Number three.'), { index: 0, rest: '' });
  assert.deepEqual(says('um, the second one please'), { index: 1, rest: '' });
  assert.deepEqual(says('12'), { index: 1, rest: '' });
  assert.deepEqual(says('the last one'), { index: 1, rest: '' });
  assert.deepEqual(says('All of it.'), { index: 2, rest: '' });
  assert.deepEqual(says('How do I start number 3?'), { index: 0, rest: 'How do I start number 3?' });
  assert.equal(says('how do I start this'), null);
  assert.equal(says('number five'), null);
  assert.equal(says('compare number 3 and number 12'), null, 'two at once is not a pick');
});

test('opening a circle quiets Pip and drops what was said before it, with the microphone left on', () => {
  const start = /async function circleStart\([\s\S]*?\n\}/.exec(main)[0];
  assert.match(start, /hushSpeech\('circle'\)/);
  assert.match(start, /ptt\.heldText = null; ptt\.chunks = \[\];/);
  assert.doesNotMatch(start, /pttCancel/);
  assert.match(main, /if \(meta && beforeCircle\(meta\.began\)\)/);
  assert.match(main, /if \(source !== 'typed' && beforeCircle\(heardAt\)\)/);
});

test("Pip's ring is placed on the display the picture was taken of", () => {
  assert.match(main, /m\.rects\.map\(\(r\) => physRectToWindow\(r, cap\.display\)\), verified: m\.verified, light: bright/);
});

// A page small enough to drive the layer: what it listens to, and a clock.
function rig(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const node = () => ({ on: {}, style: {}, classList: { set: new Set(), add(c) { this.set.add(c); }, remove(c) { this.set.delete(c); } }, setAttribute() {}, appendChild() {}, remove() { this.gone = true; }, setPointerCapture() {}, addEventListener(k, f) { this.on[k] = f; } });
  const made = [], doc = { createElement: () => { const n = node(); made.push(n); return n; }, createElementNS: node, body: node() };
  const out = { done: [], cancelled: [] };
  const layer = Layer.createLayer(doc, { done: (d) => out.done.push(d), cancel: (id) => out.cancelled.push(id) });
  layer.start({ id: 7 });
  const fire = (k, x, y, buttons = 1) => made[0].on[k]({ pointerId: 1, button: 0, buttons, clientX: x, clientY: y, preventDefault() {} });
  return { layer, out, fire };
}
test('a release that never arrives does not hold the screen', (t) => {
  const a = rig(t);
  a.fire('pointerdown', 10, 10); a.fire('pointermove', 80, 60);
  t.mock.timers.tick(Layer.IDLE_MS - 1); assert.equal(a.layer.drawing, true);
  a.fire('pointermove', 90, 70);
  t.mock.timers.tick(Layer.IDLE_MS - 1); assert.equal(a.layer.drawing, true, 'a slow stroke is not cut off');
  t.mock.timers.tick(1);
  assert.equal(a.layer.drawing, false); assert.deepEqual(a.out.cancelled, [7]); assert.equal(a.out.done.length, 0);
});
test('the pointer moving with the button already up ends the stroke', (t) => {
  const a = rig(t);
  a.fire('pointerdown', 10, 10); a.fire('pointermove', 80, 60); a.fire('pointermove', 300, 300, 0);
  assert.equal(a.out.done.length, 1); assert.deepEqual(a.out.done[0].points.at(-1), [80, 60]);
  t.mock.timers.tick(Layer.IDLE_MS * 2); assert.deepEqual(a.out.cancelled, [], 'and the clock is off');
});
