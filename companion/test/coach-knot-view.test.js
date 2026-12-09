'use strict';
// Speaking practice on the Knot, the pure part (renderer/coach.js): time left as
// words, the offer's buttons and length row (and the fallback), the trade
// sentence, the timeout rule, the session card's buttons by phase, feedback with
// "Was that useful?" and the chips, and every other card kind.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../renderer/coach');

const acts = (list) => list.map((b) => [b.action, b.label, b.value === undefined ? null : b.value]);

test('1. time left is words, never a clock', () => {
  const at = 1000000;
  assert.equal(C.leftWords(at + 180000, at), '3 minutes left');
  assert.equal(C.leftWords(at + 125000, at), '2 minutes left');
  assert.equal(C.leftWords(at + 89000, at), '1 minute left');
  assert.equal(C.leftWords(at + 60000, at), '1 minute left');
  assert.equal(C.leftWords(at + 59000, at), '50 seconds left');
  assert.equal(C.leftWords(at + 40000, at), '40 seconds left');
  assert.equal(C.leftWords(at + 12000, at), '10 seconds left');
  assert.equal(C.leftWords(at + 4000, at), 'A few seconds left');
  assert.equal(C.leftWords(at, at), 'Time is up');
  assert.equal(C.leftWords(at - 5000, at), 'Time is up');
  assert.equal(C.leftWords(at + 100000, at, true), 'Paused');
  assert.equal(C.leftWords(undefined, at), '');
  for (let s = 0; s < 700; s += 7) assert.doesNotMatch(C.leftWords(at + s * 1000, at), /\d+:\d\d/, 'no m:ss at ' + s);
  assert.equal(C.practisingWords('2 minutes left'), 'Practising, 2 minutes left');
  assert.equal(C.practisingWords('A few seconds left'), 'Practising, a few seconds left');
  assert.equal(C.practisingWords(''), 'Practising');
  assert.equal(C.lengthLine(3), '3 minutes, start to finish');
  assert.equal(C.lengthLine(1), '1 minute, start to finish');
  assert.equal(C.lengthLine(7), '', 'only the four lengths');
});

test('2. the offer: the line, 1 / 3 / 5 / 10 with the usual one picked, Start, Later, Not today, and the change link always', () => {
  const v = C.offerView({ id: 'o1', cue: 'work', line: 'You have been at it for a while. Three minutes of speaking practice?', minutes: 5, lengths: [1, 3, 5, 10], trade: null, tip: null });
  assert.equal(v.id, 'o1');
  assert.equal(v.line, 'You have been at it for a while. Three minutes of speaking practice?');
  assert.deepEqual(v.lengths.map((l) => [l.label, l.picked]), [['1', false], ['3', false], ['5', true], ['10', false]]);
  assert.deepEqual(acts(v.buttons), [['start', 'Start', 5], ['later', 'Later', null], ['not_today', 'Not today', null]]);
  assert.equal(v.buttons[0].primary, true);
  assert.equal(v.trade, null);
  assert.equal(v.tip, null);
  assert.deepEqual(v.customize, { action: 'customize', label: 'What can I change?' });
  // The person picks another length: Start carries it.
  const w = C.offerView({ id: 'o1', minutes: 5 }, { picked: 10 });
  assert.equal(w.buttons[0].value, 10);
  assert.deepEqual(w.lengths.map((l) => l.picked), [false, false, false, true]);
  // No usual length given: 3. A bad one: 3. Missing lengths: all four.
  assert.equal(C.offerView({ id: 'x' }).picked, 3);
  assert.equal(C.offerView({ id: 'x', minutes: 7 }).picked, 3);
  assert.deepEqual(C.offerView({ id: 'x', lengths: 'nope' }).lengths.map((l) => l.minutes), [1, 3, 5, 10]);
  assert.deepEqual(C.offerView({ id: 'x', lengths: [10, 1, 1, 99] }).lengths.map((l) => l.minutes), [1, 10], 'only the four, once each, in order');
  // With a tip the change link is still there.
  const t = C.offerView({ id: 'x', tip: { capId: 'coach.length', line: 'You can change the length by saying it.', examples: ['make it five minutes', 'one minute today'] } });
  assert.deepEqual(t.tip, { capId: 'coach.length', line: 'You can change the length by saying it.', examples: ['make it five minutes', 'one minute today'] });
  assert.equal(t.customize.label, 'What can I change?');
});

test('3. the fallback when the row will not fit: Start 3 min, 1 min, Later, Not today', () => {
  const v = C.offerView({ id: 'o', minutes: 3 }, { fits: false });
  assert.equal(v.fallback, true);
  assert.deepEqual(v.lengths, []);
  assert.deepEqual(acts(v.buttons), [['start', 'Start 3 min', 3], ['start', '1 min', 1], ['later', 'Later', null], ['not_today', 'Not today', null]]);
  const one = C.offerView({ id: 'o', minutes: 1 }, { fits: false });
  assert.deepEqual(acts(one.buttons).slice(0, 2), [['start', 'Start 1 min', 1], ['start', '3 min', 3]], 'never two buttons for the same length');
  assert.equal(C.offerView({ id: 'o', minutes: 3 }, { fits: false }).customize.label, 'What can I change?');
});

test('4. the trade names the feeds, the minutes and the tab, in one plain sentence', () => {
  const line = C.tradeLine({ feeds: ['Instagram', 'Reels'], minutes: 5, closesTab: true });
  assert.equal(line, "Start keeps Instagram and Reels closed for 5 minutes: this tab will close; I'll open the site's home page after.");
  assert.equal(C.tradeLine({ feeds: ['Instagram', 'TikTok', 'X'], minutes: 3, closesTab: true }), "Start keeps Instagram, TikTok and X closed for 3 minutes: this tab will close; I'll open the site's home page after.");
  assert.equal(C.tradeLine({ feeds: 'TikTok', minutes: 1 }), "Start keeps TikTok closed for 1 minute: this tab will close; I'll open the site's home page after.");
  assert.equal(C.tradeLine({ feeds: ['YouTube'], minutes: 5, closesTab: false }), 'Start keeps YouTube closed for 5 minutes.');
  assert.equal(C.tradeLine(null), null);
  assert.match(C.offerView({ id: 'o', trade: { feeds: ['Instagram'], minutes: 5, closesTab: true } }).trade, /this tab will close; I'll open the site's home page after\.$/);
});

test('5. the timeout rule: 45 seconds untouched from when it was really shown', () => {
  assert.equal(C.OFFER_TIMEOUT_MS, 45000);
  assert.equal(C.offerTimedOut(NaN, NaN, 999999), false, 'never shown: never timed out');
  assert.equal(C.offerTimedOut(1000, NaN, 45999), false);
  assert.equal(C.offerTimedOut(1000, NaN, 46000), true);
  assert.equal(C.offerTimedOut(1000, 30000, 46000), false, 'a touch starts the 45 seconds again');
  assert.equal(C.offerTimedOut(1000, 30000, 75000), true);
  assert.equal(C.offerTimedOut(1000, 500, 46000), true, 'a touch before it showed does not count');
});

test('6. the session card: prompt, the length line, time left, Done and Cancel, Give it back only while the trade is on', () => {
  const at = 5000000;
  const msg = { id: 's1', phase: 'listening', round: 1, of: 2, prompt: 'Explain what Nūs does to someone who has never heard of it.', endsAt: at + 150000, paused: false, lines: [], tradeOn: false, ask: null, chips: null, tip: null };
  const v = C.sessionView(msg, at, { minutes: 3 });
  assert.equal(v.kicker, 'Speaking practice, round 1 of 2');
  assert.equal(v.prompt, msg.prompt);
  assert.equal(v.length, '3 minutes, start to finish');
  assert.equal(v.left, '3 minutes left');
  assert.equal(v.word, 'Your turn', 'a version 1 message gets the version 2 words');
  assert.equal(v.v2, false);
  assert.deepEqual(acts(v.buttons), [['done', 'Done', null], ['cancel', 'Cancel', null]], 'no Done talking without a version 2 message');
  assert.equal(v.escCancels, true);
  assert.equal(v.ask, null);
  assert.equal(v.chips, null);
  assert.equal(v.tellMaker, null, 'no "Tell the maker" mid-round');
  assert.deepEqual(v.askList, { action: 'ask_list', label: 'What can I ask you?' });
  const trade = C.sessionView(Object.assign({}, msg, { tradeOn: true }), at, { minutes: 3 });
  assert.deepEqual(acts(trade.buttons), [['done', 'Done', null], ['cancel', 'Cancel', null], ['give_back', 'Give it back', null]]);
  assert.equal(C.sessionView(Object.assign({}, msg, { paused: true }), at, {}).left, 'Paused');
  assert.equal(C.sessionView(Object.assign({}, msg, { minutes: 5 }), at, { minutes: 3 }).length, '5 minutes, start to finish', 'the message wins');
  assert.equal(C.sessionView(Object.assign({}, msg, { of: 1 }), at, {}).kicker, 'Speaking practice');
  assert.equal(C.sessionView(Object.assign({}, msg, { phase: 'weird' }), at, {}).phase, 'prompt');
  const ended = C.sessionView(Object.assign({}, msg, { phase: 'ended', lines: ['That is your fifth session.'] }), at, {});
  assert.deepEqual(acts(ended.buttons), [['open_growth', 'See my growth', null], ['close', 'Close', null]]);
  assert.equal(ended.left, '');
  assert.equal(ended.escCancels, false);
});

test('7. feedback: three lines, "Was that useful?" only when asked, chips only after "Not really", Tell the maker on its own', () => {
  const msg = { id: 's1', phase: 'feedback', round: 1, of: 1, prompt: 'p', endsAt: 0, lines: ['You kept to one point.', 'Measured: 52 seconds spoken, 4 pauses.', 'Try: start with the answer.', 'a fourth line'], ask: null, chips: ['generic', 'timing', 'relevance', 'misheard', 'technical', 'other'] };
  const plain = C.sessionView(msg, 0, {});
  assert.deepEqual(plain.lines, ['You kept to one point.', 'Measured: 52 seconds spoken, 4 pauses.', 'Try: start with the answer.']);
  assert.equal(plain.ask, null, 'not asked: no question');
  assert.equal(plain.chips, null);
  assert.deepEqual(plain.tellMaker, { action: 'tell_maker', label: 'Tell the maker' });
  const asked = C.sessionView(Object.assign({}, msg, { ask: 'useful' }), 0, {});
  assert.equal(asked.ask.question, 'Was that useful?');
  assert.deepEqual(acts(asked.ask.buttons), [['useful_yes', 'Yes', null], ['useful_no', 'Not really', null]]);
  assert.equal(asked.chips, null, 'no chips before "Not really"');
  const no = C.sessionView(Object.assign({}, msg, { ask: 'useful' }), 0, { useful: 'no' });
  assert.equal(no.ask, null);
  assert.deepEqual(acts(no.chips), [['chip', 'Too generic', 'generic'], ['chip', 'Bad timing', 'timing'], ['chip', 'Not relevant', 'relevance'], ['chip', 'Misheard me', 'misheard'], ['chip', 'Technical problem', 'technical'], ['chip', 'Something else', 'other']]);
  assert.ok(!no.chips.some((c) => c.action === 'tell_maker'), 'Tell the maker is never a chip');
  const yes = C.sessionView(Object.assign({}, msg, { ask: 'useful' }), 0, { useful: 'yes' });
  assert.equal(yes.ask, null); assert.equal(yes.chips, null); assert.equal(yes.thanks, 'Noted.');
  const some = C.sessionView(Object.assign({}, msg, { ask: 'useful', chips: ['misheard', 'nonsense'] }), 0, { useful: 'no' });
  assert.deepEqual(some.chips.map((c) => c.value), ['misheard'], 'only the fixed words');
  assert.deepEqual(C.CHIPS.map((c) => c.id), ['generic', 'timing', 'relevance', 'misheard', 'technical', 'other']);
  assert.equal(C.sessionView(Object.assign({}, msg, { phase: 'listening', ask: 'useful' }), 0, {}).ask, null, 'never mid-round');
});

test('8. set-up: the kinds to pick (one or more), own words, the defaults, the data text word for word, the change link', () => {
  const v = C.cardView({ kind: 'setup', text: '', buttons: [], examples: [] });
  assert.equal(v.text, 'What do you want to get better at?');
  assert.deepEqual(v.setup.kinds.map((k) => k.label), ['Pitching', 'Storytelling', 'Public speaking', 'Interviews', 'Everyday conversation', 'Explaining ideas', 'Work conversations', 'Thinking on your feet'], 'custom is the box, not a chip');
  assert.equal(v.setup.main, '');
  const two = C.cardView({ kind: 'setup' }, { kinds: ['storytelling', 'pitching', 'nonsense'] });
  assert.deepEqual(two.setup.chosen, ['storytelling', 'pitching'], 'in the order picked, known kinds only');
  assert.equal(two.setup.main, 'Main focus: Storytelling', 'the first picked is the main one');
  assert.deepEqual(two.setup.kinds.filter((k) => k.picked).map((k) => [k.kind, k.main]), [['pitching', false], ['storytelling', true]]);
  assert.deepEqual(C.cardView({ kind: 'setup', kinds: ['interviews', 'ideas'] }).setup.kinds.map((k) => k.kind), ['interviews', 'ideas'], 'main may offer fewer');
  assert.ok(v.setup.defaults.length >= 2);
  assert.match(v.setup.defaults[0], /3 minutes/);
  assert.equal(v.setup.data, 'Your voice is turned into text on this computer and the sound is not saved. The text of each round, with what you said you want to work on, goes to the AI service your Nūs uses (the built-in one, or your own key) for feedback; what they keep follows their rules, not ours. Nūs keeps your numbers, the feedback and one short quote from you, on this computer only. You can see and delete all of it in My Nūs.');
  assert.deepEqual(v.customize, { action: 'customize', label: 'What can I change?' });
  assert.deepEqual(acts(v.buttons), [['setup_goals', 'Save', null], ['later', 'Later', null]]);
  assert.equal(v.buttons[0].needsText, true, 'Save carries the picked kinds and the typed words');
  const given = C.cardView({ kind: 'setup', text: 'What should we work on?', defaults: ['5 minutes a practice'], buttons: [{ id: 'setup_goal', label: 'Next' }, { id: 'setup_done', label: 'Use the defaults' }] });
  assert.equal(given.text, 'What should we work on?');
  assert.deepEqual(given.setup.defaults, ['5 minutes a practice']);
  assert.deepEqual(given.buttons.map((b) => [b.action, b.needsText]), [['setup_goal', true], ['setup_done', false]]);
  assert.equal(given.setup.data, C.SETUP_DATA_TEXT, 'the data text is always there, whatever main sends');
});

test('9. invite, confirm, changed (Undo and View), criticism (tappable offers), list and say', () => {
  const invite = C.cardView({ kind: 'invite', text: 'Nūs can coach your speaking, three minutes at a time. Want to try?' });
  assert.deepEqual(acts(invite.buttons), [['open_growth', 'Set it up', null], ['later', 'Not now', null]]);
  assert.equal(invite.customize.label, 'What can I change?');
  assert.ok(!invite.buttons.some((b) => b.action === 'notnow'), 'never the bare notnow id');
  const confirm = C.cardView({ kind: 'confirm', text: 'Only offer when you ask?' });
  assert.deepEqual(acts(confirm.buttons), [['confirm_yes', 'Yes', null], ['confirm_no', 'No', null]]);
  const changed = C.cardView({ kind: 'changed', text: 'Three-minute sessions from now on.', undoId: 'c9' });
  assert.deepEqual(acts(changed.buttons), [['undo', 'Undo', 'c9'], ['open_growth', 'View', null]]);
  assert.equal(changed.autoHideMs, 60000, 'Undo for a minute');
  assert.deepEqual(acts(C.cardView({ kind: 'changed', text: 't' }).buttons), [['open_growth', 'View', null]], 'no Undo without an id');
  const crit = C.cardView({ kind: 'criticism', text: 'Sorry it felt generic. Want one of these?', buttons: [{ id: 'a', label: 'Use my real work' }, { id: 'b', label: 'Pick a topic each time' }] });
  assert.deepEqual(acts(crit.buttons), [['pick', 'Use my real work', 0], ['pick', 'Pick a topic each time', 1]]);
  assert.equal(crit.close, true, 'closing it changes nothing');
  const list = C.cardView({ kind: 'list', text: 'Here is what you can ask.', examples: [{ title: 'Change the length', examples: ['make it five minutes'] }, 'Pause practice until Friday'] });
  assert.equal(list.kicker, 'What can I ask you?');
  assert.deepEqual(list.rows, [{ title: 'Change the length', examples: ['make it five minutes'] }, { title: 'Pause practice until Friday', examples: [] }]);
  const say = C.cardView({ kind: 'say', text: "I can't change that yet." });
  assert.equal(say.close, true);
  assert.ok(say.autoHideMs > 0);
  assert.equal(C.cardView({ kind: 'bogus', text: 'x' }).kind, 'say');
  assert.ok(C.cardView({ kind: 'say', text: 'x'.repeat(5000) }).text.length <= 600);
});

test('10. the menu rows and every label are plain words: no em dashes, no game words', () => {
  assert.deepEqual(C.MENU.map((r) => [r.label, r.action]), [['What can I ask you?', 'ask_list'], ['Speaking practice', 'start']]);
  const all = JSON.stringify([C.SETUP_DATA_TEXT, C.SETUP_DEFAULTS, C.KIND_LABELS, C.PHASE_WORDS, C.NO_AI_LINE, C.noSoundLine('Headset'), C.noSoundLine(null), C.CHIPS, C.MENU, C.offerView({ id: 'o', trade: { feeds: ['X'], minutes: 3 } }), C.offerView({ id: 'o' }, { fits: false }), C.sessionView({ phase: 'feedback', ask: 'useful' }, 0, { useful: 'no' }), C.KINDS.map((k) => C.cardView({ kind: k }))]);
  assert.doesNotMatch(all, /—/);
  assert.doesNotMatch(all, /\b(XP|streak|level up|coins?)\b/i);
});

// ---- round 2 (INTERFACES-V2 section 6) ----

const V2 = { id: 's2', shape: 'conversation', objective: { id: 'o1', kind: 'pitching', label: 'Pitching' }, scenario: { role: 'a skeptical investor', setting: 'A ten minute slot at the end of a long day.' }, turn: 2, of: 3, says: 'Why would anyone pay for that?', heard: null, hint: null, mic: null, error: null, noAi: false, endsAt: 5000000 + 150000, paused: false, lines: [], tradeOn: false, ask: null, chips: null, tip: null, minutes: 3 };

test('11. every state has its own word; "Hearing you" comes from the page, not the message', () => {
  const at = 5000000;
  const word = (phase, local) => C.sessionView(Object.assign({}, V2, { phase }), at, local || {}).word;
  assert.equal(word('intro'), 'Setting the scene');
  assert.equal(word('listening'), 'Your turn');
  assert.equal(word('listening', { hearing: true }), 'Hearing you');
  assert.equal(word('processing'), 'Writing down what you said');
  assert.equal(word('thinking'), 'Thinking');
  assert.equal(word('thinking', { hearing: true }), 'Thinking', 'hearing only changes the person\'s turn');
  assert.equal(word('replying'), 'Nūs is speaking');
  assert.equal(word('feedback'), 'Feedback');
  assert.equal(word('error'), 'Something went wrong');
  const words = C.PHASES.filter((p) => p !== 'ended' && p !== 'prompt').map((p) => word(p)).concat([word('listening', { hearing: true })]);
  assert.equal(new Set(words).size, words.length, 'no two states share a word');
  // The Knot's body per state: bodies it already has, none new.
  assert.equal(C.knotBody('listening', false, true), 'listening');
  assert.equal(C.knotBody('processing', false, false), 'working');
  assert.equal(C.knotBody('thinking', false, false), 'thinking');
  assert.equal(C.knotBody('replying', false, false), 'speaking');
  assert.equal(C.knotBody('intro', true, false), 'speaking', 'the scene being said');
  assert.equal(C.knotBody('intro', false, false), 'ready');
  assert.equal(C.knotBody('error', true, true), 'error');
  assert.equal(C.knotBody(null, false, true), 'listening', 'a version 1 practice mic');
  const spec = require('../renderer/knot-spec.js');
  const bodies = Object.keys((spec.SPEC || spec).states);
  for (const p of C.PHASES) for (const say of [true, false]) for (const mic of [true, false]) assert.ok(bodies.includes(C.knotBody(p, say, mic)), p + ' wears a body the Knot has');
});

test('12. the scene and role on top, what Nūs said, the turn, and the buttons by state', () => {
  const at = 5000000;
  const v = C.sessionView(Object.assign({}, V2, { phase: 'listening' }), at, { mic: true });
  assert.equal(v.kicker, 'Pitching, with a skeptical investor');
  assert.equal(v.says, 'Why would anyone pay for that?');
  assert.equal(v.turn, 'Turn 2 of 3');
  assert.equal(v.meter, true, 'the meter while the mic is on');
  assert.deepEqual(acts(v.buttons), [['turn_done', 'Done talking', null], ['repeat', 'Say that again', null], ['done', 'Done', null], ['cancel', 'Cancel', null]]);
  assert.equal(v.buttons[0].primary, true);
  assert.equal(C.sessionView(Object.assign({}, V2, { phase: 'listening' }), at, {}).meter, false, 'no meter with the mic off');
  assert.deepEqual(acts(C.sessionView(Object.assign({}, V2, { phase: 'listening', says: null }), at, {}).buttons).map((b) => b[0]), ['turn_done', 'done', 'cancel'], 'nothing to say again');
  assert.deepEqual(acts(C.sessionView(Object.assign({}, V2, { phase: 'listening', tradeOn: true }), at, {}).buttons).map((b) => b[0]), ['turn_done', 'repeat', 'done', 'cancel', 'give_back']);
  for (const phase of ['intro', 'processing', 'thinking', 'replying']) assert.deepEqual(acts(C.sessionView(Object.assign({}, V2, { phase }), at, {}).buttons).map((b) => b[0]), ['done', 'cancel'], phase + ': Done and Cancel, no Done talking');
  const intro = C.sessionView(Object.assign({}, V2, { phase: 'intro', turn: 0 }), at, {});
  assert.equal(intro.setting, 'A ten minute slot at the end of a long day.', 'the setting while the scene is set');
  assert.equal(intro.turn, '');
  assert.equal(C.sessionView(Object.assign({}, V2, { phase: 'listening' }), at, {}).setting, '');
  assert.equal(C.sceneLine({ label: 'Storytelling' }, null), 'Storytelling');
  assert.equal(C.sceneLine(null, { role: 'a friend' }), 'With a friend');
  assert.equal(C.sessionView(Object.assign({}, V2, { objective: null, scenario: null, phase: 'listening' }), at, {}).kicker, 'Speaking practice');
  assert.equal(C.sessionView(Object.assign({}, V2, { of: 0 }), at, {}).turn, 'Turn 2');
  const ended = C.sessionView(Object.assign({}, V2, { phase: 'ended', heard: { words: 5, tail: 'x' } }), at, { mic: true });
  assert.equal(ended.says, ''); assert.equal(ended.meter, false); assert.equal(ended.turn, ''); assert.equal(ended.tail, '');
});

test('13. proof of hearing: N words so far and the last words, hidden when captions are off; no sound names the mic; a problem has one way on', () => {
  const at = 5000000;
  const heard = Object.assign({}, V2, { phase: 'listening', heard: { words: 41, tail: 'and that is why it saves an hour' } });
  const v = C.sessionView(heard, at, {});
  assert.equal(v.words, '41 words so far');
  assert.equal(v.tail, 'and that is why it saves an hour');
  assert.equal(C.wordsSoFar(1), '1 word so far');
  assert.equal(C.wordsSoFar(0), '', 'nothing before a word');
  assert.equal(C.sessionView(Object.assign({}, heard, { caption: false }), at, {}).tail, '', 'captions off: no words shown');
  assert.equal(C.sessionView(Object.assign({}, heard, { caption: false }), at, {}).words, '41 words so far', 'the count stays');
  assert.equal(C.sessionView(Object.assign({}, heard, { phase: 'thinking' }), at, {}).tail, '', 'only during the person\'s turn');
  assert.ok(C.sessionView(Object.assign({}, heard, { heard: { words: 3, tail: 'y'.repeat(900) } }), at, {}).tail.length <= 160);
  const quiet = C.sessionView(Object.assign({}, V2, { phase: 'listening', hint: 'no_sound', mic: 'Headset (Jabra Evolve 65)' }), at, {});
  assert.equal(quiet.hint, "I can't hear anything yet from Headset (Jabra Evolve 65). Is that the microphone you are speaking into?");
  assert.equal(C.sessionView(Object.assign({}, V2, { phase: 'listening', hint: 'no_sound' }), at, {}).hint, "I can't hear anything yet. Check that your microphone is on.");
  assert.equal(C.sessionView(Object.assign({}, V2, { phase: 'thinking', hint: 'no_sound' }), at, {}).hint, '');
  assert.equal(C.sessionView(Object.assign({}, V2, { phase: 'thinking', noAi: true }), at, {}).noAi, 'No AI reply that time');
  const quietErr = C.sessionView(Object.assign({}, V2, { phase: 'error', error: { code: 'quiet', line: 'I heard nothing for 40 seconds.' } }), at, {});
  assert.equal(quietErr.error, 'I heard nothing for 40 seconds.');
  assert.deepEqual(acts(quietErr.buttons), [['retry_turn', 'Try again', null], ['done', 'End', null]]);
  const hard = C.sessionView(Object.assign({}, V2, { phase: 'error', error: { code: 'store' } }), at, {});
  assert.equal(hard.error, 'Something went wrong with this practice.');
  assert.deepEqual(acts(hard.buttons), [['done', 'End', null]], 'nothing a new turn fixes: End only');
  assert.equal(hard.buttons[0].primary, true);
});

test('14. the offer names the objective, with a Switch when there are others; Start carries the one picked', () => {
  const msg = { id: 'o2', line: 'Three minutes?', minutes: 3, objective: { id: 'a', label: 'Pitching' }, objectives: [{ id: 'a', label: 'Pitching' }, { id: 'b', label: 'Storytelling' }, { id: 'b', label: 'dup' }] };
  const v = C.offerView(msg);
  assert.equal(v.objective.line, 'Working on: Pitching');
  assert.deepEqual(v.objective.choices.map((c) => [c.id, c.picked]), [['a', true], ['b', false]], 'each once');
  assert.equal(v.buttons[0].objective, 'a');
  const sw = C.offerView(msg, { objective: 'b' });
  assert.equal(sw.objective.line, 'Working on: Storytelling');
  assert.equal(sw.buttons[0].objective, 'b');
  assert.equal(C.offerView(msg, { objective: 'zzz' }).objective.id, 'a', 'an unknown pick is ignored');
  assert.deepEqual(C.offerView({ id: 'o', objective: { id: 'a', label: 'Pitching' } }).objective.choices, [], 'one objective: no Switch');
  assert.equal(C.offerView({ id: 'o' }).objective, null, 'a version 1 offer has no line');
  assert.equal(C.offerView({ id: 'o', objectives: Array.from({ length: 12 }, (_, i) => ({ id: 'x' + i, label: 'L' + i })) }).objective.choices.length, 8, 'at most eight');
  assert.equal(C.offerView(msg, { fits: false }).buttons[1].objective, 'a', 'the fallback Starts carry it too');
});

test('15. the pick card: objectives as chips with the recommended one picked, its reason, the length row, Start', () => {
  const msg = { id: 'p1', kind: 'pick', objectives: [{ id: 'a', label: 'Pitching' }, { id: 'b', label: 'Storytelling' }, { id: 'c', label: 'Explain my thesis' }], objective: 'b', why: 'You have not done Storytelling since Thursday.', minutes: 5 };
  const v = C.cardView(msg);
  assert.equal(v.kind, 'pick');
  assert.equal(v.text, 'What do you want to practise?');
  assert.deepEqual(v.pick.objectives.map((o) => [o.label, o.picked]), [['Pitching', false], ['Storytelling', true], ['Explain my thesis', false]]);
  assert.equal(v.pick.why, 'You have not done Storytelling since Thursday.');
  assert.deepEqual(v.pick.lengths.map((l) => [l.minutes, l.picked]), [[1, false], [3, false], [5, true], [10, false]]);
  assert.deepEqual(acts(v.buttons), [['start', 'Start', 5], ['later', 'Later', null]]);
  assert.equal(v.buttons[0].objective, 'b');
  const mine = C.cardView(msg, { objective: 'c', minutes: 1 });
  assert.equal(mine.buttons[0].objective, 'c');
  assert.equal(mine.buttons[0].value, 1);
  assert.equal(C.cardView(Object.assign({}, msg, { objective: { id: 'a', label: 'Pitching' } })).pick.objective, 'a', 'an object names it too');
  assert.equal(C.cardView(Object.assign({}, msg, { objective: null })).pick.objective, 'a', 'none named: the first');
});
