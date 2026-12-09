'use strict';
// The one Hands offer, pressed for real: the real functions from index.js run over stand-ins, so a
// planted fault in a button, in the mark that keeps it to once, or in what a switch tells the stats is
// seen (release review of 0.1.42: "Not now" could turn Hands on and no test noticed).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createRetention } = require('../src/retention');
const S = require('../src/stats');

const root = path.join(__dirname, '..', '..');
const index = fs.readFileSync(path.join(root, 'companion', 'index.js'), 'utf8').replace(/\r\n/g, '\n');
const fn = (name) => { const m = new RegExp('\\n(?:async )?function ' + name + '\\([\\s\\S]*?\\n\\}\\n').exec(index); assert.ok(m, name); return m[0]; };
const line = (name) => { const m = new RegExp('\\nconst ' + name + ' = [^\\n]+\\n').exec(index); assert.ok(m, name); return m[0]; };

// Anything a lifted function names that the test did not give: callable, harmless.
const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : stub()), apply: () => stub() });
function lift(names, env, extra = '') {
  const scope = new Proxy(env, { has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)), get: (t, k) => (k === Symbol.unscopables ? undefined : k in t ? t[k] : stub()) });
  return new Function('env', 'with (env) {\n' + extra + names.map(fn).join('') + '\nreturn { ' + names.join(', ') + ' };\n}')(scope);
}

// The offer on a real retention record, with the real show, end, press and close.
function rig({ settings = {}, had = false, wins = 1, focus = false, at = '2026-12-04T10:00:00', dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-offer-')) } = {}) {
  const s = Object.assign({ hands: false }, settings);
  const R = createRetention({ file: path.join(dir, 'retention.json'), now: () => Date.parse(at) });
  const sent = [], switched = [], rows = [], ends = [];
  const env = {
    IS_MAC: false, // the public send() has a Mac-only line; this runs it as Windows
    rtShowing: null, handsOfferUp: false, tour: null, selection: null, harness: { active: false, step: 0 }, fileContext: null, dymPending: null, agent: null, activeNudge: null,
    coachHost: null, // 0.1.43: rtFree asks whether a speaking practice is running; none is here
    win: { isDestroyed: () => false, isVisible: () => true, webContents: { send: (c, d) => sent.push([c, d]) } }, speakMuteUntil: 0, companionVoiceEnabled: true, listener: null, ptt: {}, hooks: {},
    focusGuard: { active: () => focus }, setupActive: () => false, probeReady: () => true, knotBusyWithSomething: () => false, disarmEsc: () => {}, routeLog: () => {}, flash: () => {},
    WHATS_NEW_MS: 1, RT_IGNORE_MS: 1, setTimeout: (f) => ({ f }), clearTimeout: () => {},
    getRetention: () => R, noteHook: (k, h) => rows.push([k, h]),
    store: { getSettings: () => s, setSettings: (p) => Object.assign(s, p) },
    applySettingsPatch: (p, from) => { switched.push([p, from]); Object.assign(s, p); },
  };
  const H = lift(['send', 'rtFree', 'rtShow', 'rtEnd', 'rtTryHandsOffer', 'retentionAction', 'guideDismiss'], env, line('HANDS_OFFER_TEXT'));
  const end = R.outcome; R.outcome = (hook, how) => { ends.push([hook, how]); return end(hook, how); };
  if (had) { R.noteEngaged(); }
  const rec = R.record(); R.record = () => ({ ...rec, winsTotal: wins });
  const card = () => { const b = sent.filter(([c, d]) => c === 'guide:bubble' && (d.actions || []).some((a) => a.id === 'rt-hands-on')); return b.length ? b[b.length - 1][1] : null; };
  return { H, R, env, s, sent, switched, rows, ends, dir, card };
}

test('the buttons: "Turn on Hands" is first and turns it on, "Not now" never does, and each press works once', () => {
  const yes = rig();
  assert.equal(yes.H.rtTryHandsOffer(), true);
  assert.deepEqual(yes.card().actions.map((a) => [a.id, a.label, !!a.primary]), [['rt-hands-on', 'Turn on Hands', true], ['rt-hands-no', 'Not now', false]]);
  yes.H.retentionAction('rt-hands-on');
  assert.deepEqual(yes.switched, [[{ hands: true }, 'offer']]);
  assert.deepEqual(yes.ends, [['hands_offer', 'used']], 'a yes is not counted as a no');
  yes.H.retentionAction('rt-hands-on');
  assert.equal(yes.switched.length, 1, 'a second press does nothing');

  const no = rig();
  no.H.rtTryHandsOffer();
  no.H.retentionAction('rt-hands-no');
  assert.deepEqual(no.switched, []);
  assert.deepEqual(no.ends, [['hands_offer', 'dismissed']]);
  no.H.retentionAction('rt-hands-on');
  assert.deepEqual(no.switched, [], 'nor does a press after "Not now"');
  assert.equal(no.s.hands, false);
});

test('a press with no offer on screen does nothing: never shown, timed out, closed, or covered by another bubble', () => {
  const never = rig();
  never.H.retentionAction('rt-hands-on');
  assert.deepEqual(never.switched, []);
  for (const gone of [
    (r) => r.H.rtEnd('ignored'),
    (r) => r.H.guideDismiss('esc'),
    (r) => r.H.send('guide:bubble', { text: 'an answer', actions: [] }),
    (r) => { r.H.guideDismiss('x'); r.env.rtShowing = { hook: 'knot_report' }; },
  ]) {
    const r = rig();
    assert.equal(r.H.rtTryHandsOffer(), true);
    gone(r);
    r.H.retentionAction('rt-hands-on');
    assert.deepEqual(r.switched, [], String(gone));
    assert.equal(r.s.hands, false);
  }
});

test('a quick command made while the offer is up ends its count, not its button: the card is still there', () => {
  const r = rig();
  r.H.rtTryHandsOffer();
  r.H.rtEnd('dismissed');                       // what any use of Nus does (noteEngaged)
  r.H.send('guide:hint', { text: 'Opened Notepad' });
  r.H.retentionAction('rt-hands-on');
  assert.deepEqual(r.switched, [[{ hands: true }, 'offer']], 'no dead button');
  assert.equal(r.ends.length, 1, 'and it is not counted a second time');
});

test('not while the focus guard runs, and it comes once the focus time is over', () => {
  const r = rig({ focus: true });
  assert.equal(r.H.rtTryHandsOffer(), false);
  assert.equal(r.card(), null);
  r.env.focusGuard = { active: () => false };
  assert.equal(r.H.rtTryHandsOffer(), true);
});

test('once, ever: the mark is also in the retention record, so a lost settings file does not bring it back', () => {
  const r = rig();
  assert.equal(r.H.rtTryHandsOffer(), true);
  r.H.retentionAction('rt-hands-no');
  const later = '2026-12-20T10:00:00';          // well past the day's and the week's pop-up budget
  const again = rig({ dir: r.dir, at: later });  // the next start, the settings file lost
  assert.equal(again.R.canPop('hands_offer'), true, 'only the mark stops it');
  assert.equal(again.s.handsOffered, undefined);
  assert.equal(again.H.rtTryHandsOffer(), false);
  const kept = rig({ settings: { handsOffered: true } });
  assert.equal(kept.H.rtTryHandsOffer(), false, 'and the settings mark alone is enough');
});

test('who had Nus before is decided by the record: an earlier day, not a new install', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-had-'));
  let t = Date.parse('2026-12-01T10:00:00');
  const R = createRetention({ file: path.join(dir, 'retention.json'), now: () => t });
  R.whatsNewLook('k1');
  R.noteEngaged();
  assert.equal(R.hadBefore(), false, 'a new install');
  t += 3 * 24 * 60 * 60 * 1000;
  R.whatsNewLook('k2');
  assert.equal(R.hadBefore(), true, 'used on an earlier day');
  const r = rig({ wins: 0 });
  assert.equal(r.H.rtTryHandsOffer(), false, 'a new install with nothing that worked yet gets no offer');
});

test('the quiet moment: no offer with "speak first" off or nobody at the computer', () => {
  for (const [settings, here] of [[{ proactive: false }, true], [{}, false]]) {
    let offered = 0;
    const H = lift(['rtTryQuietMoment'], { rtTryGreeting: () => false, rtPersonHere: () => here, store: { getSettings: () => settings }, rtTryWhatsNew: () => false, rtTryHandsOffer: () => { offered++; return true; }, getRetention: () => ({}) });
    assert.equal(H.rtTryQuietMoment(), false);
    assert.equal(offered, 0);
  }
});

// The switch itself, through the real applySettingsPatch.
function switchRig(start) {
  const s = Object.assign({}, start), rows = [];
  const env = { sttDisabled: false, noteHook: (k, h) => rows.push([k, h]), store: { getSettings: () => ({ ...s }), setSettings: (p) => { Object.assign(s, p); return s; } }, noteSettingsSave: () => {} };
  const H = lift(['noteHandsOn', 'applySettingsPatch'], env, line('HANDS_FROM'));
  return { H, s, rows };
}
test('Hands going on is told to the stats through the real switch, once, with where it came from', () => {
  for (const [from, label] of [['offer', 'hands_offer'], ['voice', 'hands_voice'], [undefined, 'hands_settings']]) {
    const r = switchRig({ hands: false });
    r.H.applySettingsPatch({ hands: true }, from);
    assert.deepEqual(r.rows, [['used', label]]);
    r.H.applySettingsPatch({ hands: true }, from);
    assert.equal(r.rows.length, 1, 'on already: not told again');
    assert.equal(r.s.handsFrom, label.slice(6));
  }
  const other = switchRig({ hands: false });
  other.H.applySettingsPatch({ hands: false, sounds: true });
  assert.deepEqual(other.rows, []);
  assert.equal(other.s.handsOffered, undefined, 'saving another switch says nothing about Hands');
});

test('someone who has used the switch knows it: no "New" offer after turning Hands off again', () => {
  const r = switchRig({ hands: false });
  r.H.applySettingsPatch({ hands: true }, 'voice');
  r.H.applySettingsPatch({ hands: false });
  assert.equal(r.s.handsOffered, true);
  const had = switchRig({ hands: true });        // had it on before this release
  had.H.applySettingsPatch({ hands: false });
  assert.equal(had.s.handsOffered, true);
  assert.equal(rig({ settings: had.s }).H.rtTryHandsOffer(), false);
});

test('the Hands rows wait for the server like every new row: a refused one is kept and sent again', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-hands-rows-'));
  const stats = S.createStats({ userData: dir, settings: { get: () => ({}), set() {} }, appVersion: '0.1.42', platform: 'win32', packaged: true, env: {},
    fetch: async () => ({ status: 400 }), setInterval: () => ({ unref() {} }), clearInterval() {} });
  await stats.hookShown('hands_offer');
  await stats.hookUsed('hands_voice');
  assert.deepEqual(stats.queued().map((i) => [i.name, i.props.hook]), [['hook_shown', 'hands_offer'], ['hook_used', 'hands_voice']]);
});

test('a new ask over "Keep going?" holds what waits behind it, so the new ask is next', () => {
  const order = [];
  const env = { getTasks: () => ({ answer: (id, yes, how) => order.push(['answer', id, yes, how]), submit: (t) => { order.push(['submit', t.request]); return 'n1'; }, supervisor: { holdQueued: () => { order.push(['hold']); return 1; } } }),
    tasks: { running: () => ({ id: 'p1', executor: 'hands', question: { kind: 'keep_going' } }) } };
  const H = lift(['parkedHandsTask', 'submitHandsTask'], env);
  H.submitHandsTask('open paint', 'typed');
  assert.deepEqual(order, [['hold'], ['answer', 'p1', false, 'new-ask'], ['submit', 'open paint']]);
  order.length = 0;
  env.tasks = { running: () => ({ id: 'r1', executor: 'hands', question: null }) };
  H.submitHandsTask('open paint', 'typed');
  assert.deepEqual(order, [['submit', 'open paint']], 'a task that is working is not touched: this one queues behind it');
});
