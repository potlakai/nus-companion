'use strict';
// What the second independent review found at 535ce44 (2026-12-02), each with the input it used.
const test = require('node:test');
const assert = require('node:assert/strict');
const { HandsAgent } = require('../src/hands/agent');
const { createActions } = require('../src/hands/actions');
const { parseTags, AgentStream } = require('../src/hands/reply');
const consent = require('../src/hands/consent');
const { settingByVoice } = require('../src/voice-settings');

const CAP = { dataUrl: 'data:image/jpeg;base64,AAAA', width: 1280, height: 720, pxWidth: 1920, pxHeight: 1080, display: { bounds: { x: 0, y: 0, width: 1920, height: 1080 } } };
// A model that obeys a "write it again" note, so a false note shows up as a second run of the action.
function rig(replies) {
  const ran = [], prompts = [];
  const fg = { hwnd: 5, title: 'Notes - Notepad', process: 'notepad', rect: { x: 0, y: 0, w: 1920, h: 1080 } };
  const real = createActions({
    probe: { async request(op) { return op === 'fg' ? fg : {}; } }, hands: { async request() { return { ok: true }; } }, shell: { async openExternal() {} }, pointAt: () => {}, settleThread: 0,
    launchApp: () => {}, launchBrowser: async () => {}, defaultBrowser: async () => ({ key: 'chrome', label: 'Chrome', process: 'chrome' }), apps: () => [], searchFiles: async () => [], openPath: async () => '', sleep: async () => {},
  });
  const actions = Object.assign({}, real, { run: async (name, args) => { ran.push(name + ' ' + JSON.stringify(args)); return { ok: true, report: 'done', noLook: true }; } });
  const agent = new HandsAgent({
    read: async () => ({ fg, cap: CAP, elements: [], originPhys: { x: 0, y: 0 } }), pictureWords: async () => '',
    llm: () => ({ ready: true, provider: 'test', async complete(p) { prompts.push(p.turns[0].text); const r = replies.shift(); if (r === undefined) throw new Error('no more replies'); if (p.onDelta) p.onDelta(r); return r; } }),
    actions, consent: { preview: consent.preview, pending: consent.createPending() }, send() {}, speak() {},
    watcher: { async waitForChange() { return { changed: true, settled: true }; } }, fingerprint: () => new Uint8Array(4), retract: () => {}, log: () => {}, sleep: async () => {}, now: () => 1000,
  });
  const go = async (words) => { const run = agent.run(words, 'voice'); let over = false; run.then(() => { over = true; }); for (let i = 0; i < 400 && !over; i++) { if (agent.asking()) agent.answer(false); await new Promise((r) => setImmediate(r)); } await run; };
  return { agent, go, ran, prompts };
}

test('second review B1: an ordinary word in square brackets costs a retry, never a second run', async () => {
  for (const word of ['[DOC]', '[Download]', "[Don't save]", '[DOCX]', 'input[type="text"]', '[press: tab]', '[open_app: Word]']) {
    const g = rig(['Typing it into ' + word + '. [DO:type {"text": "hello"}] [DONE]', 'Typing it. [DO:type {"text": "hello"}] [DONE]', 'Done. [DONE]']);
    await g.go('type hello');
    assert.deepEqual(g.ran, ['type {"text":"hello"}'], 'once: ' + word);
    assert.equal(g.prompts.length, 2, word);
  }
});

test('second review B2: nothing written behind an action that could not be read is carried out', async () => {
  const after = ' [DO:press {"keys": "ctrl+a"}] [DO:type {"text": "My essay"}]';
  for (const bad of ['[DO click {"id": 7}]', '[DO=click {"id": 7}]', '[DO: {"action": "click", "id": 7}]', '[DO:"click" {"id": 7}]', '[DO::click {"id": 7}]', '[DO click 7]', 'DO:click {"id": 7}', '[ACTION:click {"id": 7}]', '[click {"id": 7}]', '[D0:click {"id": 7}]', '[click: 7]', '[click(7)]', '[DO:click {"id": 7]', '[DO:click 7]']) {
    const t = parseTags('Clicking the title. ' + bad + after);
    assert.ok(t.error, bad);
    const g = rig(['Clicking the title. ' + bad + after, 'I could not find the title. What should I click?']);
    await g.go('put my essay under the title');
    assert.deepEqual(g.ran, [], 'nothing typed where the focus was: ' + bad);
    // Nor what a wrapper behind it holds.
    const w = parseTags('Clicking. ' + bad + ' <function_calls>' + after + ' </function_calls>');
    assert.ok(w.error, 'wrapped: ' + bad);
    // Nor what came before it.
    assert.ok(parseTags('[DO:scroll {"dy": 3}] ' + bad + after).error, 'before: ' + bad);
  }
  // Read by the reader and so not broken (it ran and was called broken).
  assert.ok(parseTags('Looking. [DO :look]').error, 'a space is not exact');
  // A proper chain is as it was.
  assert.deepEqual(parseTags('Go. [DO:click {"id": 7}]' + after).actions.map((a) => a.name), ['click', 'press', 'type']);
});

test('second review B3: a question mark anywhere is a question, so nothing is switched', () => {
  for (const thing of ['hands', 'open mic', 'stealth', 'focus guard', 'island mode'])
    for (const on of ['on', 'off'])
      for (const end of ['?', '?!', '? Thanks.', '? Thank you.', '? Now.', '? For now.', '? Today.', '? Please.', '?? '])
        assert.equal(settingByVoice('turn ' + on + ' ' + thing + end), null, thing + ' ' + on + end);
  // A request with a question mark is still a request.
  assert.deepEqual(settingByVoice('can you turn on hands? thanks'), { key: 'hands', on: true, label: 'Hands' });
  assert.deepEqual(settingByVoice('Turn off Hands.'), { key: 'hands', on: false, label: 'Hands' });
  assert.deepEqual(settingByVoice('turn off hands, thanks!'), { key: 'hands', on: false, label: 'Hands' });
});

