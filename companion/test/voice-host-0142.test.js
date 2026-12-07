'use strict';
// Real words from a test run on 2026-12-02 through the REAL router (routeUtterance in companion/index.js), cut out
// and run with the real helpers it imports. Anything it needs from Electron or the screen is a
// stand-in that does nothing. What each sentence ended up as is read from what the router did.
// (VOICE_HOST_ROOT points it at another copy of companion/, to show it fails on the old code.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = process.env.VOICE_HOST_ROOT || path.join(__dirname, '..');
const index = fs.readFileSync(path.join(ROOT, 'index.js'), 'utf8').replace(/\r\n/g, '\n');
const fnText = (head) => { const a = index.indexOf('\n' + head); assert.ok(a >= 0, head); const b = index.indexOf('\n}\n', a); return index.slice(a + 1, b + 2); };

// The helpers index.js imports at the top: the real ones, when they load without Electron.
const imports = {};
for (const m of index.matchAll(/^const \{([^}]+)\} = require\('(\.\/src\/[^']+)'\);/gm)) {
  let mod = null; try { mod = require(path.join(ROOT, m[2])); } catch (_) { continue; }
  for (const part of m[1].split(',')) { const [k, as] = part.split(':').map((x) => x.trim()); if (k && mod[k] !== undefined) imports[as || k] = mod[k]; }
}

// One-line pattern constants the router uses (const CIRCLE_IT = /.../i;).
for (const m of index.matchAll(/^const ([A-Z][A-Z0-9_]+) = (\/.+\/[a-z]*);/gm)) { try { imports[m[1]] = new Function('return ' + m[2])(); } catch (_) { /* not a plain pattern */ } }

function host({ hands = true, last = null, now = Date.parse('2026-12-02T19:41:48Z'), openMic = false } = {}) {
  const did = [];
  const settings = { hands, shortcuts: {} };
  const { HandsAgent } = require(path.join(ROOT, 'src', 'hands', 'agent'));
  const agent = new HandsAgent({ now: () => now, send() {}, retract() {} });
  agent.run = async (text, source, opts) => { did.push(['hands', text, opts || {}]); return true; };
  if (last) agent.last = Object.assign({ goal: 'open gmail', plan: '', said: 'open gmail', typed: '', request: 'open gmail', source: 'voice', steps: 1, question: 'That does not make sense. What would you like me to do? Should I open Gmail?', history: [], endedAt: now - 20000 }, last);
  const explicit = {
    ...imports,
    require: (p) => (p.startsWith('./') ? require(path.join(ROOT, p)) : require(p)),
    agent, guide: null, tour: null, assignment: null, activeNudge: null, harness: { active: false }, dymPending: null, win: null, hooks: {}, STANDALONE: false, OPEN_MIC: openMic, reflexTurn: null, aboutSection: null,
    probe: { available: true }, studyNextPending: null, studyOfferUp: 0,
    store: { getSettings: () => settings, setSettings: (p) => Object.assign(settings, p) },
    handsOn: () => settings.hands === true, openMicSource: () => openMic, heardBack: () => false, knotBusyWithSomething: () => false, askModeFor: () => 'voice',
    applySettingsPatch: (p) => { did.push(['setting', p]); Object.assign(settings, p); },
    sayShort: (line, s, h, what) => did.push(['said', what, line]), notCaught: (t) => did.push(['not caught', t]), routeLog: (m) => did.push(['log', m]),
    send: (ch, p) => did.push(['send', ch, p]), hushSpeech: () => did.push(['hush']),
    routeUtteranceSlow: (t) => did.push(['slow', t]), selfState: async () => ({ hands: settings.hands, settings }), handsAppNames: () => ['Notepad'], handsAppList: () => [],
    getReflex: () => ({ enabled: () => true, handle: async (t) => { did.push(['reflex', t]); return { fired: 0, handled: true }; } }),
    recentAsks: [], Date: class extends Date { static now() { return now; } },
  };
  const scope = new Proxy(explicit, { has: (t, k) => typeof k === 'string', get: (t, k) => { if (k === Symbol.unscopables) return undefined; if (k in t) return t[k]; if (k in globalThis) return globalThis[k]; return () => undefined; }, set: (t, k, v) => { t[k] = v; return true; } });
  const code = fnText('async function routeUtterance(') + '\n' + fnText('async function selfAskRoute(') + '\n' + (/\nfunction handsFollowUp\(text\) \{[^\n]*\n/.exec(index) || [''])[0]
    + (/\nfunction settingByVoice\(/.test(index) ? (/\nconst VOICE_SETTINGS = \[[\s\S]*?\n\];\n/.exec(index) || [''])[0] + fnText('function settingByVoice(') : '');
  const route = new Function('scope', 'with (scope) { ' + code + '\n return routeUtterance; }')(scope);
  return { did, settings, agent, say: async (t) => { did.length = 0; await route(t, 'voice', now); return outcome(did); } };
}
// Where the words ended up, in one word or two.
function outcome(did) {
  const h = did.find((d) => d[0] === 'hands'); if (h) return 'hands' + (h[2].kind ? ' (' + h[2].kind + ')' : h[2].goal ? ' (same task)' : '');
  const s = did.find((d) => d[0] === 'setting'); if (s) return 'setting ' + JSON.stringify(s[1]);
  const a = did.find((d) => d[0] === 'log' && /^-> about N/.test(d[1])); if (a) return 'about ' + /\(([^)]+)\)/.exec(a[1])[1];
  if (did.some((d) => d[0] === 'said' && d[1] === 'hands')) return 'hands: no';
  if (did.some((d) => d[0] === 'log' && /^-> stop/.test(d[1]))) return 'stop';
  if (did.some((d) => d[0] === 'not caught')) return 'not caught';
  if (did.some((d) => d[0] === 'slow')) return 'routed on';
  return 'other: ' + JSON.stringify(did.map((d) => d.slice(0, 2))).slice(0, 160);
}

test('B2: "His hands on?" never switches anything, and says where Hands stands', async () => {
  const h = host({ hands: false });
  assert.equal(await h.say('His hands on?'), 'about hands_status');
  assert.equal(await h.say('Is hands on?'), 'about hands_status');
  assert.equal(h.settings.hands, false, 'Hands was not switched on');
  assert.equal(await h.say('Turn on Hands.'), 'setting {"hands":true}', 'a plain command still does');
});

test('S1: "Yes." with no card up never starts Hands, whatever it last said', async () => {
  for (const last of [{ outcome: 'asked' }, { outcome: 'ok' }, { outcome: 'budget' }, null])
    for (const t of ['Yes.', 'yeah', 'ok', 'do it', 'go ahead', 'send it', 'the second one', 'no', 'not now', 'cancel'])
      assert.doesNotMatch(await host({ last }).say(t), /^hands \(|^hands$/, t);
});

test('S1: the open mic never answers for the person', async () => {
  const h = host({ last: { outcome: 'asked' }, openMic: true });
  const r = await h.say('Yes.');
  assert.doesNotMatch(r, /^hands/);
});

test('S1: "never mind" or "no" closes the question: the next words are not its answer', async () => {
  for (const no of ['Never mind.', 'No.', 'Cancel.', 'Stop.']) {
    const h = host({ last: { outcome: 'asked' } });
    const r = await h.say(no);
    assert.doesNotMatch(r, /^hands \(/, no + ' does not start Hands');
    assert.doesNotMatch(await h.say('the second one'), /^hands \(/, 'after "' + no + '" a few words are a new ask');
  }
});

test('S2: "Fix the error you just made." goes back to Hands', async () => {
  for (const o of ['ok', 'asked', 'stuck', 'error']) assert.equal(await host({ last: { outcome: o } }).say('Fix the error you just made.'), 'hands (refers)', o);
  assert.doesNotMatch(await host({ last: { outcome: 'stopped' } }).say('Fix the error you just made.'), /^hands/);
});

test('S3: a cut-off "What\'s a" and a follow-up about something else are not about Nūs', async () => {
  for (const t of ['What\'s a', 'find me a cheaper option', 'What\'s a cheaper option?']) assert.doesNotMatch(await host().say(t), /^about/, t);
});

test('S1: an ordinary new ask said while Hands\' question is open is a new ask', async () => {
  const misses = [];
  for (const t of ['open notepad', 'lock the pc', 'next tab', 'new tab', 'scroll down', 'type hello', 'click the blue button', 'write an email to my professor', 'go to canvas', 'switch to chrome', 'take a screenshot', 'minimize this window',
    'zoom in', 'undo', 'volume up', 'define entropy', 'translate this', 'help me with this page', 'walk me through this', 'point to the save button', 'proofread my essay', 'solve problem three', 'quit spotify', 'move this window left', 'close chrome',
    'make a note', 'draw a circle around the answer', 'summarize this', 'keep me off reels for 20 minutes', 'email professor lee', 'download the pdf', 'is it going to rain', 'should i bring an umbrella', 'will it rain tomorrow', 'give me a summary'])
    if (/^hands \(/.test(await host({ last: { outcome: 'asked' } }).say(t))) misses.push(t);
  assert.deepEqual(misses, []);
});
