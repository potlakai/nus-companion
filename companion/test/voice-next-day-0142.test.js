'use strict';
// 0.1.42, from a try of the release candidate: the next day the morning routine
// ran and its card came up, but the line was said in the Windows voice, not the
// Knot's own. The morning greeting is said 4 s after a start
// (and 4 s after an unlock, when the engine has been unloaded for its quiet
// time). The engine takes 3 s or more to load, longer at a sign-in, and a line
// that came while it was still loading went to the Windows voice. Card lines
// were never logged, so route.log said nothing about it.
//
// Now: a line that is due while Fable is installed but still loading waits for
// it (the voice module caps the wait), and every line said in the Windows voice
// writes one route.log line with the reason.
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const voiceMod = require('../src/voice');
const { createVoice, VOICES, MODELS } = voiceMod;

const root = path.join(__dirname, '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');
const ui = read('renderer', 'renderer.js');
const main = read('index.js');
const tick = () => new Promise((r) => setImmediate(r));
const settle = async () => { for (let i = 0; i < 5; i++) await tick(); };

// The renderer's own speech code (say, sayNext, speakSystem, playPcm), run as it
// is with a fake bridge to main, a fake Windows voice and a fake audio output.
function knot() {
  const body = ui.slice(ui.indexOf('  let companionVoiceEnabled ='), ui.indexOf('  async function runMode('));
  const windows = [], fable = [], logs = [], asked = [], handlers = {};
  let answer = () => ({ sampleRate: 24000, pcm: new Int16Array([1, 2, 3, 4]).buffer, ms: 5, secs: 0.1 });
  function AudioContext() {
    this.state = 'running'; this.destination = {};
    this.createBuffer = (_c, n, rate) => ({ duration: n / rate, getChannelData: () => new Float32Array(n) });
    this.createBufferSource = () => { const s = { connect() {}, start() { fable.push(s); }, stop() {} }; return s; };
    this.resume = () => Promise.resolve();
  }
  const ctx = { settings: { speakReplies: false }, pttHeld: false, voice: null, plainify: (t) => t, Date,
    SpeechSynthesisUtterance: function (t) { this.text = t; }, speechSynthesis: { cancel() {}, speak: (u) => windows.push(u) }, AudioContext,
    nus: { on: (name, fn) => { handlers[name] = fn; }, log: (m) => logs.push(String(m)), voiceStop() {},
      voiceSay: (line) => { asked.push(line); return Promise.resolve().then(() => answer(line)); } },
    syncKnotUi() {}, setTimeout, clearTimeout };
  vm.runInNewContext(body, ctx);
  return { ctx, windows, fable, logs, asked, state: (s) => handlers['voice:state'](s), answers: (fn) => { answer = fn; }, say: (code) => vm.runInNewContext(code, ctx) };
}
const LOADING = { voice: 'fable', label: 'Fable', installed: true, ready: false };
const GREETING = 'Good morning. Run your morning routine?';

test('the greeting, due while Fable is still loading, waits for Fable and is not handed to the Windows voice', async () => {
  const k = knot();
  k.state(LOADING);
  // The greeting's card: guide:bubble with speak, which the renderer says with no options.
  k.say('say(' + JSON.stringify(GREETING) + ');');
  await settle();
  assert.deepEqual(k.windows.map((u) => u.text), [], 'the Windows voice did not speak');
  assert.deepEqual(k.asked, [GREETING], 'main was asked to make the line in Fable (it waits for the engine there)');
  assert.equal(k.fable.length, 1, 'and it played in Fable');
  const said = k.logs.filter((l) => /^voice: said in Fable: "Good morning\./.test(l));
  assert.equal(said.length, 1, 'route.log says how the card line was said: ' + JSON.stringify(k.logs));
  assert.match(said[0], /after it was due \(the engine was loading\)/, 'and that it had to wait for the engine');
});

test('the same after the quiet-time unload: the engine is gone, the next line still comes in Fable', async () => {
  const k = knot();
  k.state({ voice: 'fable', label: 'Fable', installed: true, ready: true });
  k.state(LOADING);                       // what main sends when the idle worker exits
  k.say('say("Welcome back.", { restart: true });');
  await settle();
  assert.equal(k.windows.length, 0);
  assert.equal(k.fable.length, 1);
});

test('Fable not up within the wait: the Windows voice speaks, and one log line says why', async () => {
  const k = knot();
  k.state(LOADING);
  k.answers(() => ({ error: 'Fable not ready after 8 s' }));
  k.say('say(' + JSON.stringify(GREETING) + ');');
  await settle();
  assert.deepEqual(k.windows.map((u) => u.text), [GREETING]);
  assert.equal(k.fable.length, 0);
  const fell = k.logs.filter((l) => /^voice: said in the Windows voice/.test(l));
  assert.equal(fell.length, 1, JSON.stringify(k.logs));
  assert.match(fell[0], /^voice: said in the Windows voice \(Fable failed: Fable not ready after 8 s\): "Good morning\./);
  // A later sentence of the same reply (not its head) that falls is logged too.
  k.windows[0].onend();
  k.say('say("And one more thing.", { restart: false });');
  await settle();
  assert.equal(k.logs.filter((l) => /^voice: said in the Windows voice/.test(l)).length, 2, 'every fall is in the log');
});

test('a card line in the Windows voice by choice is logged with that reason', async () => {
  const k = knot();
  k.state({ voice: 'system', label: 'System voice', installed: false, ready: false });
  k.say('say(' + JSON.stringify(GREETING) + ');');
  await settle();
  assert.deepEqual(k.windows.map((u) => u.text), [GREETING]);
  assert.deepEqual(k.asked, [], 'Fable is not asked for');
  const fell = k.logs.filter((l) => /^voice: said in the Windows voice/.test(l));
  assert.equal(fell.length, 1, JSON.stringify(k.logs));
  assert.match(fell[0], /\(the voice in use is the Windows one\)/);
  // Fable chosen but its files are gone: said so.
  const gone = knot();
  gone.state({ voice: 'fable', label: 'Fable', installed: false, ready: false });
  gone.say('say("Hello.");');
  await settle();
  assert.match(gone.logs.join('\n'), /voice: said in the Windows voice \(Fable not installed\): "Hello\."/);
});

// ---- the voice module: the wait is capped, and the load carries on ----------
function slowWorker() {
  const w = new EventEmitter();
  w.sent = [];
  w.send = (m) => { w.sent.push(m); if (m.type === 'say') setImmediate(() => w.emit('message', { type: 'audio', id: m.id, sampleRate: 24000, pcm: Buffer.from([1, 0, 2, 0]), ms: 7, secs: 0.1 })); };
  w.kill = () => { w.emit('exit', 0); };
  w.finishLoading = () => w.emit('message', { type: 'ready', sampleRate: 24000, speakers: 54, model: 'model.onnx', ms: 5 });
  setImmediate(() => w.emit('message', { type: 'hello' }));
  return w;
}
function rig(extra) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-voice-day-'));
  const dir = path.join(userData, 'voice', MODELS[VOICES.fable.model].folder);
  fs.mkdirSync(dir, { recursive: true });
  for (const f of ['voices.bin', 'model.onnx', 'tokens.txt']) fs.writeFileSync(path.join(dir, f), 'x');
  const spawned = [];
  const v = createVoice(Object.assign({ userData, settings: { get: () => ({}) }, spawnFn: () => { const w = slowWorker(); spawned.push(w); return w; }, executable: 'electron', log: () => {}, bundled: [] }, extra || {}));
  return { v, spawned };
}

test('a line asked for while the engine loads waits for it and comes back in Fable', async () => {
  const r = rig();
  let got = null;
  r.v.synth(GREETING).then((a) => { got = a; });
  await settle();
  assert.equal(got, null, 'still waiting: the model is loading');
  assert.equal(r.v.status().ready, false);
  r.spawned[0].finishLoading();
  await settle();
  assert.ok(got && got.pcm.length, 'made once the engine was up');
  assert.equal(r.spawned.length, 1);
});

test('the wait for the engine is capped: the line is given up with a reason, the load carries on', async (t) => {
  assert.equal(voiceMod.LOAD_WAIT_MS, 8000, 'eight seconds, as the hello line waits');
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const r = rig();
  let failed = null, got = null;
  r.v.synth(GREETING).then((a) => { got = a; }, (e) => { failed = e; });
  await settle();
  t.mock.timers.tick(7900);
  await settle();
  assert.equal(failed, null, 'still inside the wait');
  t.mock.timers.tick(200);
  await settle();
  assert.ok(failed, 'given up after the wait');
  assert.match(failed.message, /^Fable not ready after 8 s$/);
  assert.equal(got, null);
  // The engine was not thrown away: once it is up, the next line is Fable, same worker.
  r.spawned[0].finishLoading();
  await settle();
  const a = await r.v.synth('Next line.');
  assert.ok(a.pcm.length);
  assert.equal(r.spawned.length, 1);
  // The lines made ahead in the background wait as long as it takes.
  const bg = rig();
  let made = null, gaveUp = null;
  bg.v.synth('On it.', { loadWaitMs: 0 }).then((x) => { made = x; }, (e) => { gaveUp = e; });
  await settle();
  t.mock.timers.tick(60000);
  await settle();
  assert.equal(gaveUp, null, 'no cap for a line nobody is waiting to hear');
  bg.spawned[0].finishLoading();
  await settle();
  assert.ok(made && made.pcm.length);
  r.v.close(); bg.v.close();
});

test('main hands the reason to the Knot, and the pre-made lines are not capped', () => {
  const say = main.slice(main.indexOf("companionIpc.handle('companion:voice:say'"), main.indexOf("companionIpc.on('companion:voice:stop'"));
  assert.match(say, /catch \(e\) \{ return \{ error: String\(\(e && e\.message\) \|\| e\)\.slice\(0, 120\) \}; \}/, 'the reason, not a bare null');
  assert.match(main, /synth: \(line\) => getVoice\(\)\.synth\(line, \{ loadWaitMs: 0 \}\)/);
  // The lines reach route.log: the filter lets "voice: said ..." through.
  assert.match(main, /voice: \(said\|not said\)\)\/\.test\(String\(msg \|\| ''\)\)\) routeLog/);
});
