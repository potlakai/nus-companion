// The walkthrough, drawn (0.1.40): besides the Knot's thread, each step rings
// the control Windows confirmed, so a tutorial's next click is plain to see.
// The ring comes off when the step is taken, and the walkthrough's end clears
// the overlay. Drawing off: exactly as before.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { GuideSession } = require('../src/guide/session');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8').replace(/\r\n/g, '\n');
const CAP = { dataUrl: 'data:image/png;base64,AAAA', width: 1280, height: 720, pxWidth: 1920, pxHeight: 1080, display: { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 } };
const ELEMENTS = [
  { id: 1, name: 'APIs & Services', type: 'Hyperlink', rect: { x: 100, y: 200, w: 120, h: 24 } },
  { id: 2, name: 'Enable APIs and services', type: 'Button', rect: { x: 1500, y: 900, w: 160, h: 40 } },
];
function harness(replies, draw) {
  const sent = [];
  let hashN = 0;
  const probe = {
    available: true, watching: null,
    async request(op) { if (op === 'fg') return { hwnd: 77, title: 'Google Cloud console - Chrome', process: 'chrome', pid: 500 }; if (op === 'uia.list') return { elements: ELEMENTS }; if (op === 'uia.frompoint') return { element: null }; return {}; },
    async watch(o) { probe.watching = o; return { ok: true }; }, async unwatch() { probe.watching = null; return { ok: true }; }, status() { return { watching: probe.watching }; },
  };
  const g = new GuideSession({
    capture: async () => CAP, probe,
    llm: () => ({ ready: true, provider: 'gemini', async complete() { return JSON.stringify(replies.shift()); } }),
    send: (ch, p) => sent.push([ch, p]),
    screenToDip: (p) => p, dipToScreen: (p) => p, winBounds: () => ({ x: 0, y: 0, width: 1920, height: 1040 }),
    hashCapture: () => { hashN += 1; const h = Uint8Array.from({ length: 32 }, (_, i) => (hashN * 73 + i * 31) & 255); return { whole: h, crop: h }; },
    drawOn: () => draw, selfPid: 999, log: () => {}, sleep: async () => {}, now: () => 1000, onKeep: () => {},
  });
  return { g, sent };
}

test('each step of a walkthrough rings the control it points at, and the ring goes when the step is taken', async () => {
  const { g, sent } = harness([
    { instruction: 'Open APIs and Services', target: { kind: 'element', id: 1 }, confidence: 0.9 },
    { instruction: 'Click Enable APIs and services', target: { kind: 'element', id: 2 }, confidence: 0.9 },
  ], true);
  await g.start('help me set up the gemini api in google cloud', 'typed');
  const order = sent.map(([c]) => c);
  const ring1 = sent.find(([c]) => c === 'guide:marks')[1];
  assert.deepEqual(ring1.marks, [{ shape: 'circle', rects: [{ x: 100, y: 200, w: 120, h: 24 }], verified: true }]);
  assert.ok(order.indexOf('guide:target') < order.indexOf('guide:marks'), 'the thread goes out, and the ring is drawn round where it points');
  g.onArrived();
  await g.onClick({ x: 160, y: 212 });
  const after = sent.map(([c, p]) => c + (p && p.why ? ':' + p.why : ''));
  const taken = after.indexOf('guide:marks:clear:step taken');
  assert.ok(taken > 0, 'the ring came off when the step was taken');
  const rings = sent.filter(([c]) => c === 'guide:marks').map(([, p]) => p.marks[0].rects[0]);
  assert.deepEqual(rings[1], { x: 1500, y: 900, w: 160, h: 40 }, 'the next step has its own ring');
  assert.ok(after.lastIndexOf('guide:target') > taken && after.lastIndexOf('guide:marks') > taken);
});

test('with drawing off a walkthrough draws nothing, exactly as before', async () => {
  const { g, sent } = harness([{ instruction: 'Open APIs and Services', target: { kind: 'element', id: 1 }, confidence: 0.9 }], false);
  await g.start('help me set up the gemini api', 'typed');
  assert.ok(sent.some(([c]) => c === 'guide:target'));
  assert.equal(sent.some(([c]) => c === 'guide:marks' || c === 'guide:marks:clear'), false);
});

test('a quick pick is not ringed until the model agrees; one taken back takes its ring with it; the end clears the overlay', () => {
  const src = read('src/guide/session.js');
  assert.match(src, /if \(!opts\.fast\) this\.ringStep\(target\);/);
  assert.match(src, /\/\/ The quick pick is the step after all: now it is ringed\.\n    this\.ringStep\(s\.target\);/);
  assert.match(src, /this\.unringStep\('taken back'\);\n    this\.d\.send\('guide:retract'/);
  // guide:done (the walkthrough's end, a dismiss, Esc) clears every mark in the overlay.
  assert.match(read('renderer/renderer.js'), /nus\.on\('guide:done', onGuideDone\);/);
});
