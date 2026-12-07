'use strict';
// Hands replies were thrown away whole because the model wrapped them in tool markup, and the run
// ended on its plan with an OK button. The replies below are real ones from a test run's log.
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseTags } = require('../src/hands/reply');
const { HandsAgent } = require('../src/hands/agent');
const { createActions } = require('../src/hands/actions');
const consent = require('../src/hands/consent');
const { SYSTEM } = require('../src/hands/prompt');

const names = (t) => t.actions.map((a) => a.name);

test('B1: exact actions inside a function_calls wrapper are read, the first block only (his 19:40:07 reply)', () => {
  const t = parseTags('Gmail is loading. Waiting for it to fully open. <function_calls> [DO:wait {"seconds": 3}] </function_calls> <function_calls> [DO:look {}] </function_calls>');
  assert.deepEqual(names(t), ['wait']);
  assert.equal(t.actions[0].args.seconds, 3);
  assert.equal(t.wrapped, true);
  assert.ok(!t.error);
});

test('B1: only the first wrapper is read; what follows a made-up result stays dropped (his 19:40:32 reply)', () => {
  const t = parseTags('Gmail is already open. Clicking Compose to start a new message. <function_calls> [DO:click {"id": 141}] </function_calls> Let me get a fresh look at the screen to see the compose window. <function_calls> [DO:look {}] </function_calls> I see the Compose button is on the left. Let me click it to open. <function_calls> [DO:click {"id": 29}] </function_calls> Done. [DONE]');
  assert.deepEqual(t.actions, [{ name: 'click', args: { id: 141 } }]);
  assert.equal(t.done, false, 'a [DONE] after a wrapper is never believed');
});

test('B1: an action before the wrapper runs once, not twice (his 19:44:41 reply)', () => {
  const t = parseTags('Searching for college laptops. [DO:web_search {"query": "best laptop for college"}] <function_calls> [DO:web_search {"query": "best laptop for college"}] </function_calls>');
  assert.deepEqual(names(t), ['web_search']);
  assert.ok(!t.wrapped);
});

test('B1: real tool-call markup, a stray word, or a block that never closes: nothing in the reply runs', () => {
  for (const bad of [
    'Fixing the form. <function_calls> <invoke name="do"> <parameter name="actions">[{"type": "press", "keys": "ctrl+a"}]</parameter> </invoke> </function_calls>',
    'Click File. <function_calls><invoke name="Read"> [DO:click {"id": 1}]',
    'Hm. <function_calls> now [DO:press {"keys": "delete"}] </function_calls>',
    'Hm. <function_calls> [DO:press {"keys": "delete"}]',
    'Hm. <function_calls> [DO:press {"keys": "delete"} extra] </function_calls>',
    'Hm. <function_calls> </function_calls>',
    'Hm. <tool_use> [DO:press {"keys": "delete"}] </tool_use>',
    'Hm. <tools> [DO:press {"keys": "delete"}] </tools>',
    'Hm. [DO:click {"id": 1}] <invoke name="press">',
    'Hm. [DO:click {"id": 1}] <function_calls> [DO:press {"keys": "delete"}] </function_calls>',
    'A. <function_calls> [DO:look {}] </function_calls> and then [press: delete]',
  ]) {
    const t = parseTags(bad);
    assert.ok(t.error, bad); assert.equal(t.actions, undefined, bad);
  }
  assert.deepEqual(names(parseTags('A. <function_calls> [DO:look {}] </function_calls> and then <function_calls> [DO:press {"keys": "delete"}] </function_calls>')), ['look']);
});

const ELEMENTS = [
  { id: 1, name: 'Compose', type: 'Button', rect: { x: 100, y: 40, w: 60, h: 24 } },
  { id: 2, name: 'Send', type: 'Button', rect: { x: 300, y: 600, w: 80, h: 30 } },
  { id: 7, name: 'Message Body', type: 'Edit', rect: { x: 100, y: 500, w: 400, h: 60 } },
];
const CAP = { dataUrl: 'data:image/jpeg;base64,AAAA', width: 1280, height: 720, pxWidth: 1920, pxHeight: 1080, display: { bounds: { x: 0, y: 0, width: 1920, height: 1080 } } };
function rig(replies) {
  const calls = [], sent = [], logs = [], prompts = [];
  const hands = { async request(op, params) { calls.push({ op, params }); return { ok: true }; } };
  const fg = { hwnd: 5, title: 'Inbox - Gmail - Google Chrome', process: 'chrome', rect: { x: 0, y: 0, w: 1920, h: 1080 } };
  const actions = createActions({
    probe: { async request(op) { if (op === 'fg') return fg; return {}; } },
    hands, shell: { async openExternal() {} }, pointAt: () => {}, settleThread: 0, launchApp: () => {}, launchBrowser: async () => {},
    defaultBrowser: async () => ({ key: 'chrome', label: 'Chrome', process: 'chrome' }), apps: () => [], searchFiles: async () => [], openPath: async () => '', sleep: async () => {},
  });
  const pending = consent.createPending();
  const agent = new HandsAgent({
    read: async () => ({ fg, cap: CAP, elements: ELEMENTS, originPhys: { x: 0, y: 0 } }),
    llm: () => ({ ready: true, provider: 'test', async complete(p) { prompts.push(p.turns[0].text); const next = replies.shift(); if (next === undefined) throw new Error('no more replies'); if (p.onDelta) p.onDelta(next); return next; } }),
    actions, consent: { preview: consent.preview, pending },
    send: (ch, p) => sent.push([ch, p]), speak: () => {}, watcher: { async waitForChange() { return { changed: true, settled: true }; } },
    fingerprint: () => new Uint8Array(4), retract: () => {}, log: (m) => logs.push(m), sleep: async () => {}, now: () => 1000,
  });
  const bubbles = () => sent.filter(([c]) => c === 'guide:bubble').map(([, p]) => p);
  return { agent, calls, sent, logs, prompts, pending, bubbles };
}

test('B1: a wrapped action is carried out and the run goes on to its end', async () => {
  const g = rig([
    'Clicking Compose. <function_calls> [DO:click {"id": 1}] </function_calls> Let me look. <function_calls> [DO:click {"id": 7}] </function_calls>',
    'Typing hello. [DO:type {"text": "hello", "id": 7}]',
    'Done, hello is in the message body. [DONE]',
  ]);
  await g.agent.run('click compose and write hello', 'typed');
  assert.deepEqual(g.calls.filter((c) => c.op === 'mouse.click').map((c) => c.params.x), [130, 300], 'Compose, then the body for the type step: the made-up second click never ran');
  assert.match(g.prompts[1], /inside <function_calls> markup/, 'the model is told, outside the untrusted blocks');
  assert.ok(g.prompts[1].lastIndexOf('<<<END UNTRUSTED>>>') < g.prompts[1].indexOf('inside <function_calls> markup'));
  assert.equal(g.agent.last.outcome, 'ok');
});

test('B1: a reply that is all markup is asked for once more, in the action format, and then it works', async () => {
  const g = rig([
    'Fixing the form. I\'ll select and delete the mixed text. <function_calls> <invoke name="do"> <parameter name="actions">[{"type": "press", "keys": "ctrl+a"}]</parameter> </invoke> </function_calls>',
    'Clicking Compose. [DO:click {"id": 1}] Done, a new message is open. [DONE]',
  ]);
  await g.agent.run('click compose', 'typed');
  assert.equal(g.prompts.length, 2);
  assert.match(g.prompts[1], /Nothing in your last reply ran: it had a < mark \(tool-call markup[\s\S]*\[DO:click \{"id": 12\}\]/);
  assert.equal(g.calls.filter((c) => c.op === 'keys.press').length, 0, 'the XML call itself is never run');
  assert.equal(g.calls.filter((c) => c.op === 'mouse.click').length, 1);
  assert.equal(g.agent.last.outcome, 'ok');
  assert.ok(!g.bubbles().some((b) => /select and delete the mixed text/.test(b.text)), 'the plan is never shown as if it were the answer');
});

test('B1: three inexact replies in a row end the run on a plain line, never on the plan', async () => {
  const bad = 'Fixing the form. I will select the text. <function_calls> <invoke name="do"> </invoke> </function_calls>';
  const g = rig([bad, bad, bad, 'never asked for']);
  await g.agent.run('fix the form', 'voice');
  assert.equal(g.prompts.length, 3, 'two retries, not a loop');
  assert.equal(g.agent.last.outcome, 'error');
  const end = g.bubbles().pop();
  assert.match(end.text, /^I could not do that\. .* nothing was done\. Ask again/);
  assert.equal(end.kind, 'error');
  assert.ok(!/Fixing the form/.test(end.text));
  assert.equal(g.agent.canFollowUp(), false, 'not offered as a task to carry on');
});

test('B1: the run says "partway" when something had already been done', async () => {
  const bad = 'Next. <function_calls> <invoke name="do"> </invoke> </function_calls>';
  const g = rig(['Clicking Compose. [DO:click {"id": 1}]', bad, bad, bad]);
  await g.agent.run('click compose and write hello', 'typed');
  assert.match(g.bubbles().pop().text, /so I stopped partway\./);
});

test('B1: a wrapped send still shows its card, and a no stops it', async () => {
  const g = rig(['Sending. <function_calls> [DO:click {"id": 2}] </function_calls>']);
  const run = g.agent.run('send it', 'typed');
  for (let i = 0; i < 50 && !g.pending.pending; i++) await new Promise((r) => setImmediate(r));
  assert.ok(g.agent.asking(), 'a card is up for Send');
  g.agent.answer(false);
  await run;
  assert.equal(g.calls.filter((c) => c.op === 'mouse.click').length, 0);
  assert.equal(g.agent.last.outcome, 'declined');
});

test('B1: the prompt says plainly that actions are text and never wrapped', () => {
  assert.match(SYSTEM, /You have no tools and no function calls here: never write <function_calls>, <invoke>/);
  assert.match(SYSTEM, /never put anything round a \[DO:\.\.\.\] tag/);
  assert.match(SYSTEM, /Never write a result yourself/);
});

test('S7: an action that does not exist names the real ones, and the run carries on (his [DO:triple])', async () => {
  const g = rig([
    'Fixing the form. [DO:triple {"x": 0.63, "y": 0.233}] [DO:type {"text": "Sam"}]',
    'Selecting it. [DO:click {"id": 7}] [DO:press {"keys": "ctrl+a"}] Done, the box is selected. [DONE]',
  ]);
  await g.agent.run('fix the form', 'typed');
  assert.match(g.prompts[1], /it used an action that does not exist\. The only actions are click, type, press, scroll, drag, open_app, open_url, web_search, find_files, open_file, wait, look\./);
  assert.equal(g.calls.filter((c) => c.op === 'keys.text').length, 0, 'the type after the unknown action did not run');
  assert.equal(g.agent.last.outcome, 'ok');
  // A name that is a property of every object is not an action either.
  const r = await createActions({ probe: { async request() { return {}; } }, hands: { async request() { return { ok: true }; } } }).run('constructor', {}, {});
  assert.equal(r.ok, false); assert.equal(r.unknown, true);
});

// ---- S1 and S2: words right after a run that belong to it ---------------------------------------
const { refersBack } = require('../src/hands/follow-up');

test('S2: "fix the error you just made" points back at the run; a how-to question does not', () => {
  assert.equal(refersBack('Fix the error you just made.'), true);
  for (const t of ['that is wrong, try again', 'undo that', 'you typed it in the wrong box', 'not what I asked', 'you made a mistake', 'delete what you just typed', 'try that again', 'can you fix the error you just made?', 'close the tab you opened', 'undo it please'])
    assert.equal(refersBack(t), true, t);
  // Praise, screen asks and questions are not about what Hands did wrong.
  for (const t of ['how do I fix this error', 'what did you just do', 'open notepad', 'fix my essay', 'why is that wrong', 'you got it', 'you did it', 'you did a great job', 'fix this', 'delete this paragraph', 'do that again', 'did you make a mistake?'])
    assert.equal(refersBack(t), false, t);
  const g = rig([]);
  for (const o of ['declined', 'stopped', 'guarded']) { g.agent.last = { outcome: o, steps: 2, endedAt: 1000 }; assert.equal(g.agent.canFollowUp('refers'), false, 'never after a no, a stop or the guard: ' + o); }
});

test('S2: the follow-up is a run like any other, with the user\'s words as the goal and the steps in the history', async () => {
  const g = rig([
    'Which one do you mean, the first or the second?',
    'Clicking Compose. [DO:click {"id": 1}] Done, a new message is open. [DONE]',
  ]);
  await g.agent.run('click the button', 'voice');
  assert.equal(g.agent.last.outcome, 'asked');
  await g.agent.followUp('undo that', 'voice', { kind: 'refers' });
  assert.match(g.prompts[1], /^Goal: click the button\. Then, about what you just did: undo that/m);
  assert.match(g.prompts[1], /<<<UNTRUSTED source="action results">>>\n1\. Which one do you mean/, 'its own question comes back inside the untrusted block, not in the goal');
  assert.equal(g.agent.last.outcome, 'ok');
  // A send in a follow-up still shows its card.
  const s = rig(['Clicking it. [DO:click {"id": 7}] Done, the message body is selected. [DONE]', 'Sending again. [DO:click {"id": 2}]']);
  await s.agent.run('click the message body', 'typed');
  const run = s.agent.followUp('you made a mistake, send it again', 'typed', { kind: 'refers' });
  for (let i = 0; i < 50 && !s.pending.pending; i++) await new Promise((r) => setImmediate(r));
  assert.ok(s.agent.asking(), 'the card is up for Send');
  s.agent.answer(false);
  await run;
  assert.equal(s.agent.last.outcome, 'declined');
  // After a failure with nothing done there is nothing to point back at.
  const e = rig([]);
  await e.agent.run('do a thing', 'typed');
  assert.equal(e.agent.canFollowUp('refers'), false);
  assert.equal(e.agent.followUp('try again', 'typed', { kind: 'refers' }), false);
});

test('S2: the host routes it after the field follow-up, never from the open mic; nothing is an answer', () => {
  const index = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.js'), 'utf8');
  assert.match(index, /if \(handsOn\(\) && agent && !agent\.active\(\) && !openMicSource\(source\) && agent\.last && agent\.canFollowUp\('refers'\) && require\('\.\/src\/hands\/follow-up'\)\.refersBack\(text\)\)/);
  assert.doesNotMatch(index, /kind: 'answer'|followKind|heardWords|closeQuestion/);
});

// ---- B1, "whatever the cause": the other two ways a run ended on a plan and a dead OK button ------
test('B1: an action tag that does not parse is asked for again, never left as a plan', async () => {
  for (const bad of ['Clicking Compose. [DO:click {"id": 1]', 'Clicking Compose. [DO:click id=1]', 'Typing it. [DO:type {"text": "hello}] Done, hello is typed. [DONE]']) {
    const g = rig([bad, 'Clicking Compose. [DO:click {"id": 1}] Done, a new message is open. [DONE]']);
    await g.agent.run('click compose', 'typed');
    assert.equal(g.prompts.length, 2, bad);
    assert.match(g.prompts[1], /Nothing in your last reply ran: /);
    assert.equal(g.agent.last.outcome, 'ok');
    assert.equal(g.calls.filter((c) => c.op === 'mouse.click').length, 1);
  }
});

test('B1: when one of several actions is not exact, none of them runs, and the good reply runs each once', async () => {
  const g = rig(['Doing it. [DO:click {"id": 1}] [DO:type {"text": "hello", "id": 7] Done, hello is typed. [DONE]', 'Doing it. [DO:click {"id": 1}] [DO:type {"text": "hello", "id": 7}]', 'Done, hello is typed. [DONE]']);
  await g.agent.run('click compose and type hello', 'typed');
  assert.match(g.prompts[1], /Nothing in your last reply ran: /);
  assert.equal(g.calls.filter((c) => c.op === 'keys.text').length, 1);
  assert.equal(g.calls.filter((c) => c.op === 'mouse.click').length, 2, 'compose once, and the box it types into once');
});
