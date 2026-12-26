'use strict';
// The guide in an app that can say what is in it (Excel on a Mac): cells by address, steps done on
// the keyboard, a click that did nothing, and "I can't find it".
const test = require('node:test');
const assert = require('node:assert/strict');
const { GuideSession } = require('../src/guide/session');
const { HandsAgent } = require('../src/hands/agent');
const { userTurn } = require('../src/hands/prompt');

const CAP = { dataUrl: 'data:image/png;base64,AAAA', width: 1000, height: 1000, pxWidth: 1000, pxHeight: 1000, display: { bounds: { x: 0, y: 0, width: 1000, height: 1000 }, scaleFactor: 1 } };
const tick = () => new Promise((r) => setImmediate(r));
async function until(fn) { for (let i = 0; i < 400; i++) { if (fn()) return true; await new Promise((r) => setTimeout(r, i < 100 ? 0 : 10)); } return false; }

function harness(replies, opts = {}) {
  const sent = [], asked = [];
  let app = { content: 'empty', selection: 'A1' };
  const g = new GuideSession({
    capture: async () => CAP, probe: null,
    front: async () => ({ hwnd: 5, pid: 5, title: 'Book1', process: 'Microsoft Excel', rect: { x: 0, y: 0, w: 1000, h: 1000 } }),
    appState: opts.noApp ? undefined : async () => ({ text: 'SHEET ' + app.content, rules: 'EXCEL RULES', key: app.content + app.selection, content: app.content, selection: app.selection, place: opts.place || (async () => null) }),
    llm: () => ({ ready: true, provider: 'x', async complete(p) { asked.push(p.turns[0].text); return replies.shift() || 'Done. [POINT:none] [DONE]'; } }),
    send: (ch, p) => sent.push([ch, p]), screenToDip: (p) => p, dipToScreen: (p) => p,
    winBounds: () => ({ x: 0, y: 0, width: 1000, height: 1000 }),
    hashCapture: () => ({ whole: new Uint8Array(32), crop: new Uint8Array(32) }),
    selfPid: 999, log: (m) => { if (process.env.DBG) console.log(m); }, sleep: () => tick(), now: () => 1000,
    guessClicks: Boolean(opts.clicks), clicks: opts.clicks, cursor: () => ({ x: 105, y: 105 }), watcher: { grab: async () => new Uint8Array(64), waitForChange: async () => ({ changed: false, settled: true, ms: 1, frames: 1 }) },
  });
  return { g, sent, asked, set: (a) => { app = Object.assign({}, app, a); }, target: () => sent.filter(([c]) => c === 'guide:target').map(([, p]) => p).pop() };
}

test('a cell is pointed at where the sheet says it is, and the AI reads the sheet', async () => {
  const h = harness(['Click cell B10. [POINT:0.5,0.5,0.1,0.02:B10] [CONF:0.9]'], { place: async (ref) => (ref === 'B10' ? { x: 210, y: 340, w: 65, h: 16 } : null) });
  await h.g.start('sum column B', 'typed');
  assert.deepEqual(h.target().bbox, { x: 210, y: 340, w: 65, h: 16 });
  assert.match(h.asked[0], /SHEET empty/); assert.match(h.asked[0], /EXCEL RULES/);
  h.g.dismiss('test');
  const far = harness(['Click cell B10. [POINT:0.5,0.5,0.1,0.02:B10] [CONF:0.9]'], { place: async () => ({ x: 5000, y: 340, w: 65, h: 16 }) });
  await far.g.start('sum column B', 'typed');
  assert.equal(far.target().bbox.x, 500, 'a place outside the window is not believed'); assert.match(far.target().kicker, /best guess/);
  far.g.dismiss('test');
});

test('a formula typed in moves the walk on with no click, and the last step is checked', async () => {
  const h = harness(['Type =SUM(B2:B9), then press Return. [POINT:0.5,0.5,0.1,0.02:B10] [CONF:0.9] [DONE]', 'That shows an error. Press Command+Z. [POINT:0.5,0.5,0.1,0.02:B10] [CONF:0.9]']);
  h.set({ selection: 'B10' });
  await h.g.start('sum column B', 'typed');
  h.g.onArrived();
  for (let i = 0; i < 20; i++) await tick();
  assert.equal(h.asked.length, 1, 'the cell was already selected: nothing has been done yet');
  h.set({ content: 'B10: =SUM(B2:B9) shows #NAME?', selection: 'B11' });
  assert.ok(await until(() => h.asked.length === 2));
  assert.match(h.asked[1], /press Return\. \(done\)/); assert.match(h.asked[1], /#NAME\?/);
  h.g.dismiss('test');
});

test('a click that was counted but did nothing goes back to the AI, not "try once more"', async () => {
  let n = 0;
  const h = harness(['Click Insert. [POINT:0.1,0.1,0.02,0.02:Insert] [CONF:0.9]', 'Open the Insert menu. [POINT:0.3,0,0.05,0.02:Insert menu] [CONF:0.9]'], { noApp: true, clicks: async () => (++n > 2 && n < 6 ? 1 : 0) });
  await h.g.start('insert a chart', 'typed');
  h.g.onArrived();
  assert.ok(await until(() => h.asked.length === 2));
  assert.match(h.asked[1], /clicked, but nothing on the screen changed/);
  h.g.dismiss('test');
});

test('"I can\'t find it" keeps the goal and asks for another way; Stop ends the watching', async () => {
  const h = harness(['Click Insert. [POINT:0.1,0.1,0.02,0.02:Insert] [CONF:0.9]', 'Open the Insert menu. [POINT:0.3,0,0.05,0.02:Insert menu] [CONF:0.9]']);
  await h.g.start('insert a chart', 'typed');
  assert.equal(h.g.stuck('x'), false, 'not before the step is up');
  h.g.onArrived();
  assert.equal(h.g.stuck("I can't find it"), true);
  assert.ok(await until(() => h.asked.length === 2));
  assert.match(h.asked[1], /Goal: insert a chart/); assert.match(h.asked[1], /did not work, they said: "I can't find it"/);
  await until(() => h.g.status().state === 'unwinding'); h.g.onArrived();
  h.g.dismiss('stop');
  h.set({ content: 'changed' });
  for (let i = 0; i < 20; i++) await tick();
  assert.equal(h.asked.length, 2); assert.equal(h.g.status().state, 'idle');
});

test('Hands is told what Excel says, and a change only Excel can see counts before "done" is doubted', async () => {
  assert.match(userTurn({ goal: 'g', elements: [], app: { text: 'SHEET x', rules: 'RULES' } }), /SHEET x[\s\S]*RULES/);
  const asked = [];
  const run = async (keyNow) => {
    const out = [];
    const replies = ['Making it bold. [DO:press {"keys": "cmd+b"}] Done, A1 is bold. [DONE]', 'Done, it is bold. [DONE]'];
    asked.length = 0;
    const a = new HandsAgent({
      read: async () => ({ fg: { title: 'Book1', process: 'Microsoft Excel', bundleId: 'com.microsoft.Excel' }, cap: CAP, elements: [], originPhys: { x: 0, y: 0 }, picture: true, controls: false, app: { text: 'SHEET', rules: '', key: 'k1' } }),
      appKey: async () => keyNow, fingerprint: () => 'same',
      llm: () => ({ ready: true, provider: 'x', complete: async (p) => { asked.push(p.turns[0].text); return replies.shift() || '[DONE]'; } }),
      actions: { run: async () => ({ ok: true, report: 'pressed', settle: 10 }) },
      consent: { preview: () => null, pending: { cancel() {} } },
      watcher: { waitForChange: async () => ({ changed: false, settled: true, ms: 1, frames: 1 }) },
      send: (c, p) => out.push([c, p]), sleep: async () => {},
    });
    await a.run('make A1 bold', 'typed');
    return asked.length;
  };
  assert.equal(await run('k2'), 1); assert.equal(await run('k1'), 2);
});
