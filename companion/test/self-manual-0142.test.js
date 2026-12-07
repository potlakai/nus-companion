'use strict';
// Nūs knows itself (0.1.42, phase 2 C). The house rule: every Settings control on the dashboard,
// every global key and every feature the stats name must be in the manual (src/self-manual.js), so
// the manual cannot go stale. And asks about Nūs, as people word them, get a correct local
// answer from this install's real state.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const M = require('../src/self-manual');
const { FEATURES: STAT_FEATURES } = require('../src/stats');

const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

test('house rule: every Settings switch and choice on the dashboard is in the manual', () => {
  const html = read('companion/home/index.html');
  const ids = new Set();
  for (const m of html.matchAll(/<input id="([a-z0-9-]+)"[^>]*type="checkbox"|<input type="checkbox" id="([a-z0-9-]+)"/g)) ids.add(m[1] || m[2]);
  for (const m of html.matchAll(/<select id="([a-z0-9-]+)"/g)) ids.add(m[1]);
  // Every input, choice and text box in the Settings view, whatever its type (key fields, the talk key, feeds ...).
  const view = html.slice(html.indexOf('id="view-settings"'), html.indexOf('</section>', html.indexOf('id="view-settings"')));
  for (const m of view.matchAll(/<(?:input|select|textarea)[^>]*\bid="([a-z0-9-]+)"/g)) ids.add(m[1]);
  assert.ok(ids.size >= 25, 'found the controls (' + ids.size + ')');
  const known = new Set(M.SETTINGS.map((s) => s.id));
  for (const id of ids) assert.ok(known.has(id), 'Settings control #' + id + ' is missing from src/self-manual.js SETTINGS');
});

test('house rule: every global key the Companion registers is in the manual', () => {
  const index = read('companion/index.js');
  const fn = /function registerShortcuts\(\) \{[\s\S]*?\n\}\n/.exec(index)[0];
  const accels = [...fn.matchAll(/if \(STANDALONE\) chord\('([^']+)'|^  chord\('([^']+)'/gm)].map((m) => m[1] || m[2]);
  assert.ok(accels.length >= 3);
  const known = new Set(M.KEYS.map((k) => k.accel));
  for (const a of accels) assert.ok(known.has(a), 'key ' + a + ' is missing from src/self-manual.js KEYS');
  assert.ok(known.has('ptt'), 'the talk key');
  assert.match(index, /const DEFAULT_PTT_SHORTCUT = 'Control\+Alt';/, 'the default talk key the manual falls back to');
});

test('house rule: every feature the stats name is in the manual', () => {
  const known = new Set(M.FEATURES.map((f) => f.id));
  for (const f of STAT_FEATURES) assert.ok(known.has(f), 'feature ' + f + ' is missing from src/self-manual.js FEATURES');
});

test('asks about Nūs as people word them are taken; screen asks and commands are not', () => {
  const about = {
    'what can it do': 'capabilities', 'i dint undertand how to use': 'howto', 'why the ctrl+alt to talk is not working': 'talk_trouble',
    'the key option is not there': 'setting', 'why cant i hear you speak or you hear me speak': 'hear_trouble',
    'what version is this': 'version', 'is hands on': 'hands_status', 'which ai are you': 'brain', 'how many asks do i have left': 'brain',
    'where is the hands setting': 'setting', 'what keys do i press': 'keys', 'whats my day': 'day',
  };
  for (const [t, topic] of Object.entries(about)) assert.equal((M.aboutAsk(t) || {}).topic, topic, t);
  assert.equal(M.aboutAsk('the key option is not there').setting.id, 'use-own-key');
  for (const t of ['where is the save button', 'open spotify', 'summarize this page', 'what is a pivot table', 'what can you do on this page', 'how do i use excel', 'click the blue button',
    // The independent review's cases (2026-12-01): screen, app and general questions, and a switch to flip.
    'i cant find the save button', 'i cant find the start menu', 'where are the display settings', 'where is the microphone setting in zoom',
    'how does this work', 'how do i use this formula', 'what is this app', 'what can this do', 'what version of python do i have',
    'which model should i buy', 'how much is left on my loan', 'what is the balance on this account', 'keyboard shortcuts for excel',
    'why does control z not work in word', 'turn on the hands setting'])
    assert.equal(M.aboutAsk(t), null, t);
  assert.equal(M.aboutAsk('how do i change your talk key').setting.id, 'ptt-input');
});

test('answers come from this install: the rebound talk key, Hands, who answers, the balance as asks', () => {
  const st = { version: '0.1.42', talkKey: 'Control+Shift+M', hands: false, openMic: false, settings: { speakReplies: false }, mic: 'USB Mic', brain: 'publik', asksLeft: 'about 300 asks' };
  assert.match(M.answer({ topic: 'talk_trouble' }, st).text, /Ctrl\+Shift\+M/);
  assert.doesNotMatch(M.answer({ topic: 'talk_trouble' }, st).text, /Ctrl\+Alt\b/, 'not the default when rebound');
  assert.match(M.answer({ topic: 'hands_status' }, st).text, /^Hands is off/);
  assert.match(M.answer({ topic: 'hands_status' }, { ...st, hands: true }).text, /^Hands is on/);
  assert.match(M.answer({ topic: 'hear_trouble' }, st).text, /Speak replies is off/);
  assert.match(M.answer({ topic: 'hear_trouble' }, st).text, /USB Mic/);
  assert.match(M.answer({ topic: 'brain' }, st).text, /publik account.*about 300 asks left/);
  assert.match(M.answer({ topic: 'brain' }, { ...st, asksLeft: undefined }).text, /could not read the balance/);
  assert.match(M.answer({ topic: 'version' }, st).text, /0\.1\.42/);
  assert.match(M.answer({ topic: 'capabilities' }, st).text, /once you turn it on/, 'Hands off: offered, not promised');
  const set = M.answer(M.aboutAsk('where is the hands setting'), { ...st, settings: { hands: true } });
  assert.match(set.text, /Settings, Voice/); assert.match(set.text, /it is on/); assert.equal(set.section, 'voice');
  const day = M.answer({ topic: 'day' }, { listCount: 2, nextReminder: 'today at 4:00 PM, call mom', morning: true, watches: 1, leftOff: 'You were in the lab report.' });
  assert.match(day.text, /2 things on your list/); assert.match(day.text, /call mom/); assert.match(day.text, /lab report/);
});

test('the host routes asks about Nūs before the guide and Hands, with no model call, and the model gets the manual too', () => {
  const index = read('companion/index.js');
  const route = index.indexOf('async function routeUtterance(');
  const self = index.indexOf('await selfAskRoute(text, source, heardAt)', route);
  assert.ok(self > route, 'routed in routeUtterance');
  assert.ok(self < index.indexOf('await findOnScreen(text, source, heardAt)', route), 'before find on screen');
  assert.ok(self < index.indexOf('if (handsClaims(text)) { routeUtteranceSlow', route), 'before Hands');
  const fn = /async function selfAskRoute\(text, source, heardAt\) \{[\s\S]*?\n\}\n/.exec(index)[0];
  assert.doesNotMatch(fn, /createLLM|complete\(|guideLlm/, 'no model call');
  assert.match(index, /manual = require\('\.\/src\/self-manual'\)\.manualText\(selfStateNow\(\)\)/);
  assert.match(index, /system \+= '\\n\\n' \+ appGuide\(true\);/, 'the answer path gets the manual');
  assert.match(index, /function guideSystemPrompt\(base\) \{ return \(STANDALONE \? base \+ '\\n\\n' \+ appGuide\(\) :/, 'the pointing prompt stays short');
});

test('no em dashes in the manual', () => {
  assert.doesNotMatch(read('companion/src/self-manual.js'), /—/);
});
