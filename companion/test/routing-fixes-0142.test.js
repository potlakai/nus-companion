'use strict';
// B2, B6 and S3 from a test run on 2026-12-02, in the words its log holds.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { settingByVoice } = require('../src/voice-settings');
const Manual = require('../src/self-manual');
const router = require('../src/reflex/router');

const index = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');

// ---- B2: `voice: "His hands on?"` then `-> setting hands true` -------------------------------
test('B2: a question, or a mishearing of one, never changes a setting', () => {
  for (const t of ['His hands on?', 'his hands on', 'Is hands on?', 'is hands on', 'hands on?', 'Hands on.', 'hands on', 'Are hands on?', 'was hands on',
    'the hands dryer on', 'my hands on', 'hands free on', 'why is hands on', 'should i turn on hands', 'did you turn on hands', 'do i turn hands on',
    'is island mode on?', 'focus guard on?', 'island mode off?', 'what does turn on hands do', 'he said turn hands on', 'turn on the hands dryer', 'turn on hands free mode']) {
    assert.equal(settingByVoice(t), null, t);
  }
});

test('B2: plain command words still switch it, on and off', () => {
  const on = { key: 'hands', on: true, label: 'Hands' };
  for (const t of ['turn on hands', 'Turn on Hands.', 'turn hands on', 'switch on hands', 'enable hands', 'can you turn on hands?', 'please turn on the hands setting', 'hey nus, turn hands on please'])
    assert.deepEqual(settingByVoice(t), on, t);
  for (const t of ['turn off hands', 'turn hands off', 'disable hands', 'Turn hands off.'])
    assert.deepEqual(settingByVoice(t), { key: 'hands', on: false, label: 'Hands' }, t);
  assert.deepEqual(settingByVoice('island mode off'), { key: 'knotIsland', on: false, label: 'Island mode' });
  assert.deepEqual(settingByVoice('sound cues on'), { key: 'sounds', on: true, label: 'Sound cues' });
  assert.deepEqual(settingByVoice('turn on the focus guard'), { key: 'focusGuard', on: true, label: 'Focus guard' });
  assert.equal(settingByVoice('turn on the lights'), null);
  assert.equal(settingByVoice('turn the volume off'), null);
});

test('B2: "is hands on" and its near hearings are answered, with where Hands stands', () => {
  for (const t of ['is hands on?', 'His hands on?', 'his hands on', 'Is hands on', 'hands on?', 'Hands on.', 'is the hands setting on', 'are hands on', 'is hand on?', 'is hands turned on', 'is hands working', 'hands off'])
    assert.equal((Manual.aboutAsk(t) || {}).topic, 'hands_status', t);
  assert.match(Manual.answer(Manual.aboutAsk('His hands on?'), { hands: false }).text, /^Hands is off\. Turn it on in Settings, Voice, Hands, or say "turn on Hands"\./);
  assert.match(Manual.answer(Manual.aboutAsk('His hands on?'), { hands: true }).text, /^Hands is on/);
  const isl = Manual.aboutAsk('is island mode on?');
  assert.equal(isl.topic, 'setting'); assert.equal(isl.setting.id, 'knot-island');
  assert.equal(Manual.aboutAsk('is the focus guard on').setting.id, 'focus-guard');
  // Not about a switch of ours.
  for (const t of ['is the oven on?', 'is it on', 'is youtube on?', 'are my hands on the keyboard', 'is the light on', 'is my mic on?', 'put your hands on your head'])
    assert.equal(Manual.aboutAsk(t), null, t);
});

test('B2: the route asks the manual before it reads a setting command, and uses the module', () => {
  assert.match(index, /const \{ settingByVoice \} = require\('\.\/src\/voice-settings'\);/);
  const self = index.indexOf('await selfAskRoute(text, source, heardAt)) return;');
  const set = index.indexOf('const sv = settingByVoice(text);');
  assert.ok(self > 0 && set > self, 'the answer comes first');
  assert.doesNotMatch(index, /function settingByVoice\(/, 'no second copy left in index.js');
});

// ---- S3: "find me a cheaper option" was answered with the key setting --------------------------
test('S3: an ask is about a setting only when it names the setting', () => {
  for (const t of ['What\'s a', 'What\'s a cheaper option?', 'find me a cheaper option', 'Find me a cheaper option.', 'what option should I pick', 'which option is cheaper',
    'is there a better option', 'where is the switch', 'how do i change the key in this song', 'where do i find a cheaper one', 'what are my options', 'can\'t find it', 'toggle it'])
    assert.equal(Manual.aboutAsk(t), null, t);
  assert.equal(Manual.aboutAsk('the key option is not there').setting.id, 'use-own-key');
  assert.equal(Manual.aboutAsk('where is the hands setting').setting.id, 'hands');
  assert.equal(Manual.aboutAsk('how do i change the talk key').setting.id, 'ptt-input');
  assert.equal(Manual.aboutAsk('how do i change your talk key').setting.id, 'ptt-input');
  assert.equal(Manual.aboutAsk('where is the island mode switch').setting.id, 'knot-island');
});

// ---- B6: "Open my downloads folder." was `reflex: fired 0`, three times ------------------------
// With a TypeSafe key the answers came from the remote classifier, which names an
// intent and is never asked which folder. This stand-in answers the way it can: no folder, ever.
const classifier = (choice) => ({ async systemOne() { return { answers: { intent: { choice, confidence: 0.9 }, addressed: { noul: 1 }, complete: { noul: 1 } }, ms: 5, model: 'remote' }; } });
const decideWith = (jev, clause, keyed = true) => router.route(clause, { final: true, apps: [], context: {}, jev, log: () => {}, keyed });

test('B6: the exact words open Downloads whatever the classifier says, with no classifier call', async () => {
  for (const guess of ['open_folder', 'open_app', 'guide', 'none']) {
    const d = await decideWith(classifier(guess), 'Open my downloads folder.');
    assert.equal(d.fire, true, 'classifier said ' + guess);
    assert.equal(d.intent, 'open_folder'); assert.equal(d.folder, 'downloads'); assert.equal(d.model, 'code');
  }
});

test('B6: all six standard folders, with "my", "the", neither, and a full stop', async () => {
  const jev = classifier('guide');
  const six = { downloads: 'downloads', documents: 'documents', desktop: 'desktop', pictures: 'pictures', music: 'music', videos: 'videos' };
  for (const [said, folder] of Object.entries(six)) {
    for (const t of ['Open my ' + said + ' folder.', 'open the ' + said + ' folder', 'Open ' + said + ' folder.', 'can you open my ' + said + ' folder?', 'show me my ' + said + ' folder', 'Pull up the ' + said + ' folder please.']) {
      const d = await decideWith(jev, t);
      assert.equal(d.fire && d.folder, folder, t);
    }
  }
  assert.equal((await decideWith(jev, 'Open my downloads.')).folder, 'downloads');
  assert.equal((await decideWith(jev, 'open the documents')).folder, 'documents');
  assert.equal((await decideWith(jev, 'open my photos folder')).folder, 'pictures');
  // The classifier naming the intent is enough too, now that code reads the folder.
  assert.equal((await decideWith(classifier('open_folder'), 'take me to that videos folder of mine')).folder, 'videos');
});

test('B6: more than a folder ask is not read as one', async () => {
  const jev = classifier('guide');
  for (const t of ['open music', 'open photos', 'Open my desktop.', 'open my downloads folder and delete everything', 'open the lab 3 folder', 'open documents on google drive',
    'how do i open my downloads folder', 'open the downloads folder in chrome', 'delete my downloads folder', 'where is my downloads folder',
    'go to downloads', 'bring up documents', "don't open my downloads folder"]) {
    const d = await decideWith(jev, t);
    assert.notEqual(d.model, 'code', t);
    assert.ok(!(d.fire && d.intent === 'open_folder'), t);
  }
});

test('B6: from the open mic the classifier still decides whether the words were meant for the Knot', async () => {
  // Someone in the room, or a video, says it: the classifier heard a conversation.
  const room = { async systemOne() { return { answers: { intent: { choice: 'open_folder', confidence: 0.9 }, addressed: { noul: 0.1 }, complete: { noul: 1 } }, ms: 5, model: 'remote' }; } };
  const d = await decideWith(room, 'Open my downloads folder.', false);
  assert.equal(d.fire, false, 'not fired from the room');
  assert.equal(d.model, 'remote', 'and the classifier was asked');
  // Meant for the Knot, by the classifier's word: code reads which folder.
  const meant = await decideWith(classifier('open_folder'), 'Open my downloads folder.', false);
  assert.equal(meant.fire && meant.folder, 'downloads');
});

test('B6: the two folder tables agree', () => {
  const rules = fs.readFileSync(path.join(__dirname, '..', 'src', 'reflex', 'rules.js'), 'utf8');
  const m = /const FOLDER_OF = (\{[\s\S]*?\});/.exec(rules);
  assert.deepEqual(new Function('return ' + m[1])(), router.FOLDER_OF);
});
