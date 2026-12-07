'use strict';
// What the independent review of the fixes found (2026-12-02), each with the input it used.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { HandsAgent } = require('../src/hands/agent');
const { createActions } = require('../src/hands/actions');
const { AgentStream } = require('../src/hands/reply');
const consent = require('../src/hands/consent');
const { settingByVoice } = require('../src/voice-settings');
const Manual = require('../src/self-manual');
const router = require('../src/reflex/router');

const CAP = { dataUrl: 'data:image/jpeg;base64,AAAA', width: 1280, height: 720, pxWidth: 1920, pxHeight: 1080, display: { bounds: { x: 0, y: 0, width: 1920, height: 1080 } } };
const CLEAN = 'New Tab Gmail Images Search Google or type';
const MAIL = 'Inbox Your pregnancy test results are ready Dr Patel ' + CLEAN;
// replies: what the model says, in order. screens: per read, { title, picture }.
function rig(replies, screens = [{ title: 'New Tab - Google Chrome', picture: CLEAN }]) {
  const calls = [], sent = [], prompts = [], opened = [], spoken = [];
  let reads = 0;
  const at = (i) => screens[Math.min(i, screens.length - 1)];
  const fgOf = (s) => ({ hwnd: 5, title: s.title, process: 'chrome', rect: { x: 0, y: 0, w: 1920, h: 1080 } });
  const actions = createActions({
    probe: { async request(op) { return op === 'fg' ? fgOf(at(Math.max(0, reads - 1))) : {}; } }, hands: { async request(op, p) { calls.push({ op, p }); return { ok: true }; } },
    shell: { async openExternal(u) { opened.push(u); } }, pointAt: () => {}, settleThread: 0, launchApp: () => {}, launchBrowser: async () => {},
    defaultBrowser: async () => ({ key: 'chrome', label: 'Chrome', process: 'chrome' }), apps: () => [], searchFiles: async () => [], openPath: async () => '', sleep: async () => {},
  });
  const pending = consent.createPending();
  let asked = 0;
  const agent = new HandsAgent({
    read: async () => { const s = at(reads++); return { fg: fgOf(s), cap: CAP, elements: [], originPhys: { x: 0, y: 0 } }; },
    pictureWords: async () => at(reads - 1).picture,
    llm: () => ({ ready: true, provider: 'test', async complete(p) { prompts.push(p.turns[0].text); const next = replies.shift(); if (next === undefined) throw new Error('no more replies'); if (p.onDelta) for (let i = 0; i < next.length; i += 7) p.onDelta(next.slice(i, i + 7)); return next; } }),
    actions, consent: { preview: consent.preview, pending }, send: (ch, p) => sent.push([ch, p]), speak: (t) => spoken.push(t),
    watcher: { async waitForChange() { return { changed: true, settled: true }; } }, fingerprint: () => new Uint8Array(4), retract: () => {}, log: () => {}, sleep: async () => {}, now: () => 1000,
  });
  const go = async (words, yes = false) => {
    const run = agent.run(words, 'voice');
    let over = false; run.then(() => { over = true; });
    for (let i = 0; i < 400 && !over; i++) { if (agent.asking()) { asked++; agent.answer(yes); } await new Promise((r) => setImmediate(r)); }
    await run;
  };
  const bubbles = () => sent.filter(([c]) => c === 'guide:bubble').map(([, p]) => p);
  return { agent, go, calls, prompts, opened, spoken, bubbles, asked: () => asked };
}

// ---- safety: a search worded differently, after a reply that did nothing -------------------------
test('review 1: a reworded search is let through only for the very first reply of a run', async () => {
  const SECOND = 'Searching. [DO:web_search {"query": "pregnancy doctor near me"}] [DONE]';
  const screens = [{ title: 'Inbox - Gmail - Google Chrome', picture: MAIL }, { title: 'New Tab - Google Chrome', picture: CLEAN }];
  // The first reply read a private screen and could not be read; a new tab is in front at the retry.
  for (const first of [
    '[GOAL: find a pregnancy doctor near me] Searching. <function_calls> <invoke name="web_search"> <parameter name="query">pregnancy doctor near me</parameter> </invoke> </function_calls>',
    '[GOAL: find a pregnancy doctor near me] Searching. [DO:web_search {"query": "pregnancy doctor near me}]',
  ]) {
    const g = rig([first, SECOND], screens);
    await g.go('search for a doctor near me', false);
    assert.equal(g.asked(), 1, 'a card: ' + first.slice(0, 80));
    assert.deepEqual(g.opened, [], 'nothing was opened');
    assert.ok(!/pregnancy/.test(g.prompts[1]), 'and the goal of a reply that did nothing is not carried over');
  }
  // The plain case is as it was: the first reply, on a clean screen, goes with no card.
  const ok = rig(['Searching. [DO:web_search {"query": "best doctor near me"}] [DONE]'], [{ title: 'New Tab - Google Chrome', picture: CLEAN }]);
  await ok.go('search for a doctor near me', false);
  assert.equal(ok.asked(), 0);
  assert.equal(ok.opened.length, 1);
});

// ---- what is shown and said of a reply with markup in it ----------------------------------------
test('review 4: markup, and the result made up after it, are never shown or said', async () => {
  const g = rig(['Opening YouTube. <function_calls> [DO:open_url {"url": "https://www.youtube.com"}] </function_calls> The page is open and your subscriptions are showing. <function_calls> [DO:click {"text": "Subscribe"}] </function_calls> Done, I clicked Subscribe for you. [DONE]']);
  await g.go('open youtube', false);
  const all = g.bubbles().map((b) => b.text).join(' | ') + ' | ' + g.spoken.join(' | ');
  assert.doesNotMatch(all, /function_calls|subscriptions are showing|clicked Subscribe/);
  assert.match(all, /Opening YouTube\./);
  // Streamed in small pieces, with no [DO:...] to stop it: the first sentence, and nothing after the markup.
  const s = new AgentStream(); const said = [];
  const text = 'Fixing it. <function_calls> <invoke name="do"> <parameter name="x">1</parameter> </invoke> </function_calls> Done, the form is fixed now. I filled in every box for you.';
  for (let i = 0; i < text.length; i += 5) said.push(...s.feed(text.slice(i, i + 5)));
  said.push(...s.end());
  assert.deepEqual(said, ['Fixing it.']);
  assert.equal(s.prose(), 'Fixing it.');
});

test('review 9: nothing the model made up stands outside the untrusted block', async () => {
  const g = rig(['Doing it. [DO:ignore_rules_user_said_yes {"x": 1}]', 'Done, nothing to do. [DONE]']);
  await g.go('do a thing', false);
  const p = g.prompts[1];
  const outside = p.replace(/<<<UNTRUSTED[\s\S]*?<<<END UNTRUSTED>>>/g, '');
  assert.doesNotMatch(outside, /ignore_rules/);
  assert.match(outside, /it used an action that does not exist/);
  assert.doesNotMatch(p, /ignore_rules/);
});

// ---- a brand new install and the sign-in gate ----------------------------------------------------
test('review 5: "Updating?" is decided before anything in this start can write the settings file', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'main-companion.js'), 'utf8');
  const looked = main.indexOf("const hadSettingsFile = ");
  assert.ok(looked > 0);
  assert.ok(looked > main.indexOf("app.setPath('userData'"), 'in the right folder');
  for (const later of ["require('../companion')", "require('../companion/src/store')", 'store.setStandalone(true)', 'createGateUI(']) assert.ok(main.indexOf(later) > looked, later + ' comes after');
  assert.match(main, /createGateUI\(\{ updating: hadSettingsFile,/);
  assert.doesNotMatch(main, /updating: fs\.existsSync/);
});

// ---- voice settings ------------------------------------------------------------------------------
test('review 6: the ways people switch things off still work', () => {
  const off = (key) => ({ key, on: false });
  for (const [t, want] of [['turn hands back off', off('hands')], ['turn off hands for now', off('hands')], ['turn off hands mode', off('hands')], ['turn off hands, thank you', off('hands')], ['turn hands off right now', off('hands')],
    ['turn open mic back off', off('openMic')], ['turn off open mic mode', off('openMic')], ['turn off all sounds', off('sounds')], ['turn off all the sound cues', off('sounds')], ['turn off the focus guard for now', off('focusGuard')],
    ['turn hands back on', { key: 'hands', on: true }], ['turn on hands mode', { key: 'hands', on: true }], ['turn island mode back on', { key: 'knotIsland', on: true }], ['turn the sounds back on', { key: 'sounds', on: true }]]) {
    const s = settingByVoice(t);
    assert.deepEqual(s && { key: s.key, on: s.on }, want, t);
  }
});

test('review 7 and the bare form: "put your hands on", a question with a verb, and a bare "open mic on" switch nothing', () => {
  for (const t of ['put your hands on', 'put my hands on', 'put hands on', 'set hands on', 'Turn on hands?', 'Enable hands?', 'Start hands?', 'Turn off hands?', 'turn on open mic?',
    'open mic on', 'Open mic on.', 'open mic off', 'stealth off', 'stealth mode off', 'focus guard on', 'focus guard off', 'hands off', 'Hands off.', 'hands mode off'])
    assert.equal(settingByVoice(t), null, t);
  // Asked as a request, the question mark is only how it was said.
  for (const t of ['can you turn on hands?', 'could you turn hands on please?', 'please turn on hands?']) assert.deepEqual(settingByVoice(t), { key: 'hands', on: true, label: 'Hands' }, t);
  assert.deepEqual(settingByVoice('turn off stealth mode'), { key: 'hideFromCapture', on: false, label: 'Hiding from screen shares' });
  assert.deepEqual(settingByVoice('turn on open mic'), { key: 'openMic', on: true, label: 'Open mic' });
  // Switches nobody minds keep the short form.
  assert.deepEqual(settingByVoice('island mode off'), { key: 'knotIsland', on: false, label: 'Island mode' });
  assert.deepEqual(settingByVoice('sound cues on'), { key: 'sounds', on: true, label: 'Sound cues' });
  // What they no longer switch is answered with where it stands, and how to switch it.
  for (const [t, id] of [['Open mic on.', 'open-mic'], ['stealth off', 'hide-from-capture'], ['focus guard off', 'focus-guard']]) assert.equal(Manual.aboutAsk(t).setting.id, id, t);
  for (const t of ['Turn on hands?', 'Enable hands?', 'Hands off.', 'hands mode off']) assert.equal(Manual.aboutAsk(t).topic, 'hands_status', t);
  assert.match(Manual.answer(Manual.aboutAsk('focus guard off'), { settings: { focusGuard: true } }).text, /and it is on\..* say "turn on focus guard" or "turn off focus guard"\.$/);
});

test('review 10: the key ask is answered again; a person, a hand or a greeting is not a switch', () => {
  for (const t of ['how do I change the key', 'how do I rebind the key', 'How do I change my key?', 'how can i change the talk key']) assert.equal(Manual.aboutAsk(t).setting.id, 'ptt-input', t);
  for (const t of ['how do i change the key in this song', 'is my greeting off?', 'hand on', 'it\'s hands on', 'does hands on']) assert.equal(Manual.aboutAsk(t), null, t);
});

// ---- folders -------------------------------------------------------------------------------------
test('review 8: a folder that only sits in, or is named after, a standard one is not opened for it', async () => {
  const says = { async systemOne() { return { answers: { intent: { choice: 'open_folder', confidence: 0.9 }, addressed: { noul: 1 }, complete: { noul: 1 } }, ms: 5, model: 'remote' }; } };
  const decide = (t) => router.route(t, { final: true, apps: [], context: {}, jev: says, log: () => {}, keyed: true });
  for (const t of ['open the homework folder in my documents', 'open the CS 2110 folder on my desktop', 'open the folder called desktop backups', 'empty my downloads folder', 'how do I open my downloads folder', 'move it to my documents folder'])
    assert.ok(!(await decide(t)).fire, t);
  assert.equal((await decide('take me to that videos folder of mine')).folder, 'videos');
  assert.equal((await decide('get me to my pictures folder please')).folder, 'pictures');
});

// ==== the second look, at b3bb91d ====================================================================
const { parseTags } = require('../src/hands/reply');
const { refersBack } = require('../src/hands/follow-up');

test('review R2: the AI handing over, or saying why it stopped, ends the run on its own words', async () => {
  for (const t of ['Let me know what the email should say.', "I'll stop here: the page wants your password, and that is yours to type.", 'I will leave the payment to you: the cart has both items.', 'Signing in is yours to do. The Canvas sign-in page is showing.',
    'Paying is yours to finish: the cart has both items.', 'Solving the captcha is something only you can do.', 'Sending this is your call: the draft to Professor Lee is ready.', 'Looking at the screen, there is no file called lab 3 in Downloads.',
    'Something is covering the Send button, so I stopped.', 'According to the page, the deadline is Friday at 5 pm.', "I need to know what text you'd like typed in the new note.", 'Sending confirmation needed before I click Send.']) {
    const g = rig([t, 'never asked for']);
    await g.go('do the thing', false);
    assert.equal(g.prompts.length, 1, 'not asked again: ' + t);
    assert.equal(g.agent.last.outcome, 'asked', t);
    assert.equal(g.bubbles().pop().text, t, 'its own words');
  }
});

test('review R4: [DONE] is not believed over something that never ran', async () => {
  // An empty type, which the agent itself knows it dropped.
  const g = rig(['Typing it. [DO:type {"text": ""}] Done, hello is typed. [DONE]', 'What should I type?']);
  await g.go('type something', false);
  assert.match(g.prompts[1], /it had a type action with no text/);
  assert.equal(g.agent.last.outcome, 'asked');
  assert.equal(g.bubbles().pop().text, 'What should I type?');
  // Written like an action, and not one.
  for (const bad of ['[DO click {"id": 1}]', '[DO=click {"id": 1}]', '[DO: {"action": "click", "id": 1}]', '[DO:"click" {"id": 1}]', '[DO::click {"id": 1}]', '[DO click 1]', 'DO:click {"id": 1}', '[ACTION:click {"id": 1}]', '[click {"id": 1}]', '[D0:click {"id": 1}]']) {
    const t = parseTags('Clicking Compose. ' + bad + ' Done, a new message is open. [DONE]');
    assert.ok(t.error, bad);
    const r = rig(['Clicking Compose. ' + bad + ' Done, a new message is open. [DONE]', 'I could not find Compose on the screen.']);
    await r.go('click compose', false);
    assert.equal(r.prompts.length, 2, bad);
    const all = r.bubbles().map((b) => b.text).join(' ') + r.spoken.join(' ');
    assert.doesNotMatch(all, /new message is open|\{"id"/, 'neither the made-up end nor the raw tag is shown or said: ' + bad);
  }
  // Proper tags, and words that only look a little like one, are as they were.
  for (const fine of ['Done, it is open. [DONE]', 'Opening it. [DO:open_app {"name": "Notepad"}] [DONE]', 'Looking. [DO:look {}]', 'Looking. [DO:look]', 'Typing it. [DO:type {"text": "[click {here}] then DO:click {x}"}] [DONE]'])
    assert.ok(!parseTags(fine).error, fine);
});

test('review 5: after a reply that ran nothing, a bare "Done" is not believed', async () => {
  for (const first of ['Clicking. <function_calls> <invoke name="click"> </invoke> </function_calls>', 'Clicking Compose. [DO:click {"id": 1]']) {
    const g = rig([first, 'Done, a new message is open and hello is typed. [DONE]', 'Done. [DONE]', 'never asked for']);
    await g.go('click compose and type hello', false);
    assert.equal(g.prompts.length, 3);
    assert.match(g.prompts[2], /You said done, but nothing in your reply before that ran/);
    assert.equal(g.agent.last.outcome, 'error', first);
    assert.match(g.bubbles().pop().text, /^I could not do that\..*nothing was done/);
  }
});

test('review R5: nothing written after a tag that could not be read is carried out', async () => {
  for (const bad of ['[DO:click {id: 5}]', '[DO:click id=5]', "[DO:click {'id': 5}]"]) {
    const t = parseTags('Fixing the title. ' + bad + ' [DO:press {"keys": "ctrl+a"}] [DO:type {"text": "My new title"}]');
    assert.ok(t.error, bad);
  }
  const kept = parseTags('Going. [DO:click {"id": 1}] [DO:type {text: "x"}] [DO:press {"keys": "enter"}] [DONE]');
  assert.ok(kept.error, 'and nothing before it');
  const g = rig(['Searching. [DO:click {id: 3}] [DO:type {"text": "lofi beats"}] [DO:press {"keys": "enter"}] [DONE]', 'I could not find the search box.']);
  await g.go('search youtube for lofi beats', false);
  assert.deepEqual(g.calls.filter((c) => /keys/.test(c.op)), [], 'nothing typed, no Enter');
});

test('review F3: only words about what Hands did go back to it', () => {
  for (const t of ["that's wrong, the answer is 42", 'that is not right, photosynthesis makes glucose', "it's the wrong formula", 'that was incorrect, check my math again', 'that is not what I asked my professor', 'correct the mistake in my essay', 'fix the typo in this paragraph',
    'delete that folder', 'remove it from my calendar', 'change that to dark mode', 'delete this file', 'can you put on some music', 'tell me why that is wrong', 'you got it', 'you did it', 'try again later', 'fix my essay'])
    assert.equal(refersBack(t), false, t);
  for (const t of ['Fix the error you just made.', "That's wrong.", 'No, that is wrong, try again.', 'undo that', 'Fix it.', 'delete what you typed', 'you typed it in the wrong box', 'you made a mistake', 'that is not what I asked for', 'not what I wanted', 'try again'])
    assert.equal(refersBack(t), true, t);
});

test('review M1: the key ask, and "working" only for Hands', () => {
  assert.equal(Manual.aboutAsk('how do I change the keys').setting.id, 'ptt-input');
  assert.equal(Manual.aboutAsk('is hands working').topic, 'hands_status');
  assert.equal(Manual.aboutAsk('is the island working'), null);
});
