'use strict';
// Stop, at any point. Each test begins some work, says stop while it is waiting for
// something, lets that something come back, and checks that nothing happens after it.
// The functions are the real ones: from their modules, or cut out of index.js.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const { rewriteInPlace } = require('../src/rewrite');
const { createReflex } = require('../src/reflex');
const { createReflexHands } = require('../src/hands/mac');
const { createReminders } = require('../src/reminders');
const { saysStop } = require('../src/guide/voice');
const { GuideSession } = require('../src/guide/session');
const { HandsAgent } = require('../src/hands/agent');
const { Assignment } = require('../src/guide/assignment');

const main = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
const cut = (from, to) => { const a = main.indexOf(from), b = main.indexOf(to, a); assert.ok(a > 0 && b > a, from); return main.slice(a, b); };
const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms));
function later() { let resolve; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; }

const STOP_RULE = cut('let stopSeq = 0;', 'function stopEverything(why)');
// What stopEverything does to work that is waiting.
const STOP = ';function stop() { stopSeq++; busyTurn++; state.busy = false; speechStoppedAt = Date.now(); }';

function host(body, extra = {}) {
  const sent = [], asked = [];
  const ctx = Object.assign({
    sent, asked, console: { log() {} }, setTimeout, clearTimeout, Date, Promise, process: { pid: 1, platform: 'darwin' }, on: true,
    state: { busy: false }, speechStoppedAt: 0, ptt: { held: false }, win: null, IS_MAC: true, NO_AI_COPY: '', ANSWER_SYSTEM: '',
    require: (m) => require(path.join(__dirname, '..', m)),
    isOn: () => ctx.on, send: (c, p) => sent.push([c, p]), routeLog() {}, noteAsk() {}, restoreKnotState() {}, probeReady: () => true,
    answerSystem: (s) => s, plainAskError: String, wasStopped: () => false, getLedger: () => ({ record() {} }), sleep: () => tick(1),
    guideLlm: () => ({ ready: true, complete: async (o) => { asked.push(o); return 'An answer.'; } }),
    preparePage: (t) => (t ? { text: t, chars: t.length } : null), buildPageAsk: () => ({ system: '', user: 'page' }),
    getGuide: () => ({ foreground: async () => ({ hwnd: 5, title: 'T', process: 'p' }) }),
  }, extra);
  vm.runInNewContext(STOP_RULE + STOP + body, ctx);
  return ctx;
}
const PAGE = cut('let answerSeq = 0;', '// -------- rewrite the selection in place') + cut('async function answerPage(', "// The chord's final key");

test('page reading: a stop during the window read asks nothing, shows nothing, and does not fall back to the screen', async () => {
  for (const words of ['the page words', '']) {
    const read = later();
    const h = host(PAGE, { probe: { request: () => read.promise } });
    const run = h.answerPage({ mode: 'read' }, 'read this page', 'voice', Date.now());
    await tick();
    assert.equal(h.state.busy, true);
    h.stop();
    assert.equal(h.state.busy, false, 'the next ask is not told to wait');
    const before = h.sent.length;
    read.resolve({ text: words });
    assert.equal(await run, true, 'true: the caller does not go on to capture the screen');
    assert.equal(h.asked.length, 0);
    assert.equal(h.sent.length, before);
  }
  // Without a stop it is answered as before.
  const h = host(PAGE, { probe: { request: async () => ({ text: 'words' }) } });
  assert.equal(await h.answerPage({ mode: 'read' }, 'read this page', 'voice', Date.now()), true);
  assert.equal(h.asked.length, 1);
  assert.ok(h.sent.some(([c]) => c === 'guide:bubble'));
  assert.equal(h.state.busy, false);
});

test('page reading: Off and Pause count as a stop', async () => {
  const read = later();
  const h = host(PAGE, { probe: { request: () => read.promise } });
  const run = h.answerPage({ mode: 'read' }, 'read this page', 'voice', Date.now());
  await tick(); h.on = false; read.resolve({ text: '' });
  assert.equal(await run, true);
  assert.equal(h.asked.length, 0);
});

test('a stopped ask that comes back late does not free the turn of the ask after it', () => {
  const h = host('');
  const first = h.takeBusy();
  h.stop();
  const second = h.takeBusy();
  first();
  assert.equal(h.state.busy, true);
  second();
  assert.equal(h.state.busy, false);
});

test('rewrite: a stop at any wait asks no model and pastes nothing', async () => {
  for (const at of ['read', 'complete', 'still']) {
    let stopped = false; const did = [];
    const step = (name, value) => async () => { did.push(name); if (name === at) stopped = true; return value; };
    const r = await rewriteInPlace({ ask: { style: 'friendly', words: 'x' }, stopped: () => stopped,
      read: step('read', { text: 'old words', source: 'uia' }), complete: step('complete', 'new words'), still: step('still', true), paste: step('paste', { ok: true }) });
    assert.equal(r.outcome, 'stopped', at);
    assert.equal(did[did.length - 1], at, 'nothing after ' + at);
  }
});

test('the careful second listen: a stop while it runs sends nothing on', async () => {
  const whole = later(), routed = [];
  const h = host(cut('const MID_PHRASE_MS = 1500;', 'function flash(text, ms)'), {
    ptt: { held: false, press: 7, heldText: { text: 'type hello world', heardAt: 1, seg: 1, press: 7 } },
    wholePressWanted: () => true, endsMidPhrase: () => false, getListener: () => ({ whole: () => whole.promise }), routeUtterance: (t) => routed.push(t) });
  const run = h.hearWholePress(Buffer.from('x'), 7);
  h.stop(); whole.resolve('type hello world');
  await run; h.routeHeldOnRelease();
  assert.deepEqual(routed, []);
});

function reflexRig({ gate, offer, intent = 'type_text' } = {}) {
  const ops = [], offers = [], fired = [];
  const jevClient = { ready: () => true, systemOne: async () => { if (gate) await gate.promise; return { answers: { intent: { choice: intent, confidence: 1 } }, ms: 1, model: 'fake' }; } };
  const probe = { request: async (op) => { ops.push(op); return op === 'fg' ? { hwnd: 1 } : op === 'apps.list' ? { apps: [] } : { ok: true }; } };
  const r = createReflex({ probe, hands: probe, shell: { openExternal: async () => { ops.push('open'); } }, jevClient, onFire: (f) => fired.push(f), offerDelayMs: 20,
    ...(offer ? { routinesFile: path.join(os.tmpdir(), 'jc-stop-routines-none.json'), onOffer: (s) => offers.push(s) } : {}) });
  return { r, ops, offers, fired };
}

test('quick commands: a stop while the words are being decided presses no keys and passes nothing on', async () => {
  for (const intent of ['volume_up', 'ask']) {
    const gate = later();
    const { r, ops, fired } = reflexRig({ gate, intent });
    const run = r.handle(intent === 'ask' ? 'what is a pivot table' : 'turn it up', { final: true, keyed: true });
    await tick(); r.stop(); gate.resolve();
    const out = await run;
    assert.equal(out.stopped, true);
    assert.equal(out.brainText, null, 'no answer starts from it');
    assert.equal(out.down, false);
    assert.ok(!ops.some((o) => /^keys/.test(o)), ops.join());
    assert.equal(fired.length, 0);
  }
});

test('quick commands: the next sentence works, and does not wait for the stopped one', async () => {
  const gate = later();
  let n = 0; const ops = [];
  const probe = { request: async (op) => { ops.push(op); return op === 'fg' ? { hwnd: 1 } : { ok: true }; } };
  const r = createReflex({ probe, hands: probe, shell: {}, jevClient: { ready: () => true, systemOne: async () => { if (n++ === 0) await gate.promise; return { answers: { intent: { choice: 'mute', confidence: 1 } }, ms: 1 }; } } });
  const first = r.handle('turn it up please', { final: true, keyed: true, uttId: 1 });
  await tick(); r.stop();
  const out = await r.handle('mute', { final: true, keyed: true, uttId: 2 });
  assert.equal(out.fired, 1);
  assert.ok(ops.includes('keys.chord'));
  gate.resolve();
  assert.equal((await first).stopped, true);
});

test('quick commands: the offer to save a routine does not come up after a stop', async () => {
  for (const stop of [false, true]) {
    const { r, offers } = reflexRig({ offer: true, intent: 'type_text' });
    for (const [i, w] of ['type one', 'type two', 'type three'].entries()) await r.handle(w, { final: true, keyed: true, uttId: i });
    if (stop) r.stop();
    await tick(60);
    assert.equal(offers.length, stop ? 0 : 1);
  }
});

test('on a Mac, keys waiting for the person to let go of the keyboard are not pressed after a stop', async () => {
  let stops = 0; const ops = [];
  const hands = { request: async (op) => { ops.push(op); if (op === 'fg') return { ok: true, pid: 9 }; throw new Error('you were using the keyboard'); } };
  const h = createReflexHands({ hands, stopCount: () => stops, sleep: async () => { stops++; } });
  const r = await h.request('keys.text', { text: 'hello' }, 100);
  assert.equal(r.error, 'stopped');
  assert.deepEqual(ops, ['fg', 'keys.text'], 'tried once, not again');
});

test('winding a guide back ends its model call', async () => {
  let signal = null;
  const g = new GuideSession({
    capture: async () => ({ dataUrl: 'data:image/png;base64,AA', width: 100, height: 100, pxWidth: 100, pxHeight: 100, display: { bounds: { x: 0, y: 0, width: 100, height: 100 }, scaleFactor: 1 } }),
    probe: null, front: async () => ({ hwnd: 1, title: 'T', process: 'p', pid: 5 }),
    llm: () => ({ ready: true, provider: 'x', complete: (o) => { signal = o.signal; return new Promise((_, no) => o.signal.addEventListener('abort', () => no(new Error('aborted')))); } }),
    send() {}, screenToDip: (p) => p, dipToScreen: (p) => p, winBounds: () => ({ x: 0, y: 0, width: 100, height: 100 }), hashCapture: () => ({ whole: new Uint8Array(32), crop: new Uint8Array(32) }), selfPid: 2,
  });
  const run = g.start('how do I turn on night light', 'typed');
  for (let i = 0; i < 50 && !signal; i++) await tick();
  assert.ok(signal && !signal.aborted);
  g.dismiss('knot');
  assert.equal(signal.aborted, true);
  await run;
  assert.equal(g.active(), false);
});

test('Stop is silent: Hands and assignment mode say nothing when it ends them', () => {
  const sent = [];
  const agent = new HandsAgent({ send: (c, p) => sent.push([c, p]), log() {}, retract() {}, onActive() {}, now: Date.now });
  for (const why of ['button', 'menu', 'dashboard', 'hide now', 'esc', 'voice']) {
    agent.state = 'running'; agent.task = { goal: 'g', request: 'r', source: 'voice', history: [] };
    agent.stop(why);
    assert.equal(agent.active(), false, why);
  }
  assert.ok(!sent.some(([c]) => c === 'guide:bubble'));
  const a = new Assignment({ send: (c, p) => sent.push([c, p]) });
  a.on = true; a.stop({ quiet: true });
  const hint = sent.find(([c]) => c === 'guide:hint')[1];
  assert.equal(hint.text, 'Assignment mode off.'); assert.equal(hint.speak, undefined);
});

test('a plain "stop" is a stop in assignment mode too; "got it" and "thanks" stay the card\'s', () => {
  for (const t of ['stop', 'Stop.', 'please stop', 'okay, stop', 'stop talking', 'cancel', 'never mind', 'be quiet', 'enough']) assert.equal(saysStop(t), true, t);
  for (const t of ['got it', 'thanks', "I'm good", 'stop the music', 'how do I stop this', 'next']) assert.equal(saysStop(t), false, t);
});

test('a reminder that was waiting its turn is kept through Off and Pause', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'jc-stop-')), 'reminders.json');
  let now = 1000000; const fired = [];
  const make = () => createReminders({ file, now: () => now, setTimer: () => 1, clearTimer() {}, onFire: (r) => fired.push(r) });
  const r = make();
  r.add({ kind: 'reminder', at: now, what: 'hand in lab 3' });
  r.tick();
  assert.equal(fired.length, 1); assert.equal(r.list().length, 0);
  r.stop(); r.hold(fired[0]); r.hold(fired[0]);
  now += 600000;
  const again = make();   // even through a restart
  again.start(); again.tick();
  assert.equal(fired.length, 2, 'once, not twice');
  assert.equal(fired[1].what, 'hand in lab 3');
});

test('no plan process is started for a talk-key press that was stopped, and the next press warms as usual', async () => {
  const Module = require('node:module'), load = Module._load, started = [], find = later();
  Module._load = function (name, ...rest) {
    if (name === 'electron') return { app: { getPath: () => os.tmpdir(), getVersion: () => '0' } };
    if (name === './plans/find') return { createFinder: () => ({ path: () => find.promise, forget() {} }), toolEnv: () => ({}) };
    if (name === './plans/claude') return { createClaudePlan: () => ({ id: 'claude', warm: async () => { started.push('claude'); return true; }, close() {} }) };
    return load.call(this, name, ...rest);
  };
  const file = require.resolve('../../src/ai');
  delete require.cache[file];
  try {
    const ai = require(file);
    const warming = ai.warm({});
    ai.stopAll(); find.resolve('/x/claude');
    assert.equal(await warming, false);
    assert.deepEqual(started, []);
    assert.equal(await ai.warm({}), true);
    assert.deepEqual(started, ['claude']);
  } finally { Module._load = load; delete require.cache[file]; }
});

// The rule itself: in the paths an ask takes, a wait is followed by the question "stopped?"
// before anything else is started.
test('every wait on the way to an answer is followed by a stop check', () => {
  const route = cut('async function routeUtterance(', '// The line for an ask that went nowhere.').split('\n').filter((l) => !/^\s*\/\//.test(l));
  route.forEach((line, i) => {
    if (!/\bawait\b/.test(line)) return;
    const last = line.lastIndexOf('await'), rest = line.slice(last) + '\n' + route.slice(i + 1, i + 3).join('\n');
    assert.match(rest, /stopped\(\)/, line.trim().slice(0, 120));
  });
  for (const [from, to] of [['async function answerRecall(', '// "Forget what I said'], ['async function assignmentRoute(', '// -------- the tutor'], ['async function checkWatches(', '// Between asks'], ['async function fileDropped(', 'async function answerFile(']]) assert.match(cut(from, to), /stopped\(\)/, from);
  assert.match(cut('function guideDismiss(', '// -------- select and ask'), /selectionGeneration\+\+/, 'a look at the thing under the cursor opens nothing after a stop');
  assert.match(cut('async function dictStop(', '// Reflex first.'), /if \(dict\.n !== n\) return;\n    text = Dictate/);
});
