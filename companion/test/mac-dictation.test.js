'use strict';
// Dictation on a Mac: the real block out of companion/index.js, run with a stand-in for the
// shortcut, the microphone, the speech model and the helper that types.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Dictate = require('../src/dictate');
const MacHands = require('../src/hands/mac');
const TalkKey = require('../renderer/talk-key');
const { macChordMods } = require('../src/voice/mac-release');
const src = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
const block = src.slice(src.indexOf('const dict = { held: false'), src.indexOf('// Reflex first. What it acts on'));

const BOX = { ok: true, element: { role: 'AXTextArea', pid: 900, isPassword: false }, secureInput: false };
function rig({ settings = { dictation: true }, helper = true, trusted = true, taken = [], focus = BOX, talk = 'Alt+Shift+Space', heard = 'Hello there.', type } = {}) {
  const keys = new Map(), sent = [], flashes = [], typed = [], watches = [];
  const noop = () => {};
  const g = {
    console: { log: noop }, process: { platform: 'darwin', pid: 100, env: {} }, setTimeout, clearTimeout, Buffer, Date, Promise, Math, Number, String, fs, path,
    require: (m) => (m === './src/reflex/listen' ? { clean: (t) => t } : { warm: noop, status: () => ({ available: false }) }),
    Dictate, MacHands, TalkKey, macChordMods, IS_MAC: true, STANDALONE: true, MAC_TAP_MS: 450, PTT_MIN_BYTES: 100, RMS_GATE: 1, MOD_VKS: [],
    app: { isPackaged: true, getPath: () => '/nowhere' }, store: { getSettings: () => settings }, state: {}, win: { isDestroyed: () => false }, hooks: {}, tour: null, probe: null, stopSeq: 0, speakMuteUntil: 0, lastRewrite: '', macMicAsking: false,
    ptt: { held: false, accelerator: talk }, isOn: () => true, probeReady: () => false, keyRecording: () => false, tourKeyProblem: noop,
    macHelperPath: () => (helper ? '/helper' : null), macTrusted: () => trusted, macAskAccess: () => { if (!trusted) g.send('guide:bubble', MacHands.accessCard('needs-access', { dictation: true })); return !trusted; }, macSpeechReady: () => true, macMicAllowed: async () => true,
    globalShortcut: { register: (a, fn) => { if (taken.includes(a)) return false; keys.set(a, fn); return true; }, unregister: (a) => keys.delete(a) },
    watchChordRelease: (o) => { const w = { ...o, stopped: false, stop() { w.stopped = true; } }; watches.push(w); return w; },
    getHands: () => ({ request: async (op, p) => {
      if (op === 'ax.focused') return focus;
      if (op === 'fg') return { ok: true, hwnd: 7, pid: 900, process: 'TextEdit' };
      typed.push(p); return type ? type(typed.length) : { ok: true, how: 'type', chars: p.text.length };
    } }),
    getParakeet: () => ({ warm: noop, wanted: () => false }), getListener: () => ({ whole: async () => heard }), getRetention: () => ({ dictationKnown: noop }),
    send: (c, d) => sent.push([c, d]), flash: (t) => flashes.push(t), routeLog: noop, noteEngaged: noop, restoreKnotState: noop, rms16: () => 500, pcmToWav: noop, tourDictated: noop,
  };
  g.stopCheck = () => { const born = g.stopSeq; return () => born !== g.stopSeq || !g.isOn(); };
  const api = vm.runInNewContext(block + '\n;({ dict, registerMacDictation, macDictationSwitched, dictStop, dictationCan, dictationOn, dictKeyWords })', g);
  const speak = () => { api.dict.chunks.push(Buffer.alloc(32000)); };
  return { ...api, g, keys, sent, flashes, typed, watches, speak, settings };
}
const settle = async (until) => { for (let i = 0; i < 300 && !until(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(until(), 'it finished'); };

test('the keys are taken only while dictation is on, skip a key another app holds, and never the talk key', () => {
  const r = rig(); r.registerMacDictation();
  assert.deepEqual([...r.keys.keys()], ['Alt+Shift+D']);
  assert.equal(r.dictKeyWords(), 'Option, Shift and D');
  r.settings.dictation = false; r.macDictationSwitched();
  assert.equal(r.keys.size, 0, 'off gives the keys back');
  const unset = rig({ settings: {} }); unset.registerMacDictation();
  assert.equal(unset.keys.size, 0, 'off until the person turns it on');
  for (const o of [{ taken: ['Alt+Shift+D'] }, { talk: 'Alt+Shift+D' }]) { const f = rig(o); f.registerMacDictation(); assert.equal(f.dictKeyWords(), 'Control, Shift and D'); }
  const none = rig({ helper: false });
  assert.deepEqual([none.dictationCan(), none.dictationOn()], [false, false], 'a build without the helper has no dictation');
  for (const k of Dictate.MAC_DICTATE_KEYS) assert.equal(TalkKey.check(k, true).ok, true, k + ' is not one of macOS\'s own');
});

test('hold, speak, let go: the words go to the app that was in front', async () => {
  const r = rig(); r.registerMacDictation();
  await r.keys.get('Alt+Shift+D')();
  assert.equal(r.dict.held, true);
  assert.deepEqual([...r.watches[0].mods], ['alt', 'shift']);
  assert.ok(r.watches[0].maxS * 1000 > Dictate.MAX_MS, 'the release is watched for as long as a dictation may last');
  await new Promise((d) => setTimeout(d, 5));   // the front app's name comes back
  r.watches[0].onChange(true); r.speak();
  r.dict.startedAt -= 2000;
  r.watches[0].onChange(false);
  await settle(() => !r.dict.held && !r.dict.busy);
  assert.equal(r.typed.length, 1);
  assert.deepEqual([r.typed[0].text, r.typed[0].pid], ['Hello there.', 900]);
  assert.equal(r.watches[0].stopped, true);
  assert.equal(r.sent.at(-1)[1].text, 'Typed.');
});

test('a quick tap keeps listening, and the next press finishes', async () => {
  const r = rig(); r.registerMacDictation();
  const press = r.keys.get('Alt+Shift+D');
  await press(); r.watches[0].onChange(false);
  assert.equal(r.dict.held, true);
  assert.match(r.sent.at(-1)[1].text, /Press Option, Shift and D again/);
  r.speak(); r.dict.startedAt -= 2000;
  await press();
  await settle(() => !r.dict.busy);
  assert.equal(r.typed.length, 1);
});

test('a key still down is waited out; a stop meanwhile types nothing more', async () => {
  const busyThenOk = (n) => (n < 3 ? { ok: false, stopped: 'person' } : { ok: true, how: 'type', chars: 12 });
  const r = rig({ type: busyThenOk }); r.registerMacDictation();
  await r.keys.get('Alt+Shift+D')(); r.speak(); r.dict.startedAt -= 2000;
  await r.dictStop('release');
  assert.equal(r.typed.length, 3);
  assert.equal(r.sent.at(-1)[1].text, 'Typed.');
  const s = rig({ type: () => { s.dict.n++; return { ok: false, stopped: 'person' }; } }); s.registerMacDictation();
  await s.keys.get('Alt+Shift+D')(); s.speak(); s.dict.startedAt -= 2000;
  await s.dictStop('release');
  assert.equal(s.typed.length, 1);
  assert.ok(!s.sent.some(([, d]) => d && d.text === 'Typed.'));
  let asked = 0;
  await Dictate.pasteWhenLetGo(async () => { asked++; return { ok: false, stopped: 'person', chars: 4 }; });
  assert.equal(asked, 1, 'words already begun are never typed twice');
});

test('it never listens without permission, in a password box, on a button, or in Just Click itself', async () => {
  const at = (element, secureInput = false) => ({ focus: { ok: true, element, secureInput } });
  for (const [o, said] of [
    [{ trusted: false }, null], [at({ role: 'AXTextField', pid: 900, isPassword: true }), /password/], [at(null, true), /password/],
    [at({ role: 'AXButton', pid: 900 }), /Click into a text box first/], [at({ role: 'AXTextField', pid: 100 }), /another app/],
  ]) {
    const r = rig(o); r.registerMacDictation();
    await r.keys.get('Alt+Shift+D')();
    assert.equal(r.dict.held, false);
    if (said) assert.match(r.flashes.at(-1), said); else assert.match(r.sent.at(-1)[1].text, /Typing what you say needs one more permission/);
  }
  const vague = rig(at({ role: 'AXGroup', pid: 900 })); vague.registerMacDictation();
  await vague.keys.get('Alt+Shift+D')();
  assert.equal(vague.dict.held, true, 'an app that describes its box loosely still gets dictation');
  vague.dictStop('cancel');
});

test('Stop while it is getting ready, or the talk key held, means it does not start', async () => {
  const r = rig(); r.registerMacDictation();
  const p = r.keys.get('Alt+Shift+D')(); r.g.stopSeq++; await p;
  assert.equal(r.dict.held, false);
  r.g.ptt.held = true; await r.keys.get('Alt+Shift+D')();
  assert.equal(r.dict.held, false);
  assert.match(src, /if \(dict\.held \|\| dict\.gate\) return;   \/\/ one microphone/);
});
