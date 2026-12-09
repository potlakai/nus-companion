// The speaking skill: a fixed ladder moved by rule, no repeat within three
// sessions, the baseline and its reassessment on the same prompt, the check
// carried into the next prompt, and a context exercise that keeps only a line.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const sp = require('../src/growth/skills/speaking');
const { freshSkill } = require('../src/growth/store');

function skill(over = {}) { return { ...freshSkill(), on: true, goal: { text: 'Explain my startup clearly in investor meetings', at: 1 }, ...over }; }
function session(id, exercise, extra = {}) {
  return { id, day: extra.day || '2026-12-07', credit: extra.credit || 'full', rounds: [{ exercise, kind: extra.kind || 'x', prompt: extra.prompt || 'p' }] };
}

test('four focus areas, each with a fixed ladder of three levels', () => {
  assert.deepEqual(sp.focusAreas.map((f) => f.id), ['point', 'shorter', 'steady', 'story']);
  for (const f of sp.focusAreas) {
    assert.equal(f.objectives.length, 3);
    assert.equal(sp.LADDER[f.id].length, 3);
    for (const [i, rung] of sp.LADDER[f.id].entries()) {
      assert.ok(rung.length >= 2);
      for (const id of rung) { assert.equal(sp.exercises[id].focus, f.id); assert.equal(sp.exercises[id].level, i + 1); }
    }
  }
  assert.equal(sp.TAG_IDS.length, 8);
  for (const t of sp.TAG_IDS) assert.ok(sp.FOCUS_IDS.includes(sp.TAGS[t].focus));
});

test('copy has no em dashes and no game words', () => {
  const all = JSON.stringify([sp.exercises, sp.focusAreas, sp.TAGS]) + sp.feedbackPrompt({ words: 'x' }).system;
  assert.ok(!all.includes('—'));
  assert.ok(!/\b(xp|streak|level up|points earned)\b/i.test(all));
});

test('the topic comes from the topic, else the goal, else a plain fallback', () => {
  assert.equal(sp.topicPhrase(skill()), 'your startup');
  assert.equal(sp.topicPhrase(skill({ topic: 'my actual business' })), 'your actual business');
  assert.equal(sp.topicPhrase(skill({ goal: { text: 'explain my ideas and pitch my company', at: 1 } })), 'your ideas');
  assert.equal(sp.topicPhrase(skill({ goal: { text: 'get better at interviews', at: 1 } })), 'something you work on');
  assert.equal(sp.topicPhrase(skill({ goal: null })), 'something you work on');
});

test('no baseline yet: the baseline is explain it, the goal topic, 60 seconds, no help', () => {
  const r = sp.pick({ skill: skill(), sessions: [], plan: {}, today: '2026-12-07' });
  assert.equal(r.exercise, 'explain');
  assert.equal(r.kind, 'baseline');
  assert.equal(r.seconds, 60);
  assert.equal(r.help, false);
  assert.equal(r.prompt, 'Explain your startup to someone who has never heard of it.');
});

test('reassessment repeats the exact baseline prompt, even after the topic changed', () => {
  const base = session('b', 'explain', { kind: 'baseline', prompt: 'Explain your startup to someone who has never heard of it.' });
  const s = skill({ baseline: 'b', topic: 'my pricing' });
  const byDate = sp.pick({ skill: s, sessions: [base], plan: { reassessDue: '2026-12-14' }, today: '2026-12-14' });
  assert.equal(byDate.kind, 'reassess');
  assert.equal(byDate.prompt, base.rounds[0].prompt);
  const many = [base, ...[1, 2, 3, 4, 5].map((i) => session('s' + i, 'pitch60'))];
  const byCount = sp.pick({ skill: s, sessions: many, plan: { reassessDue: '2026-12-30' }, today: '2026-12-10' });
  assert.equal(byCount.kind, 'reassess');
  assert.equal(byCount.prompt, base.rounds[0].prompt);
  // Four sessions since: not yet.
  const notYet = sp.pick({ skill: s, sessions: many.slice(0, 5), plan: { reassessDue: '2026-12-30' }, today: '2026-12-10' });
  assert.notEqual(notYet.kind, 'reassess');
});

test('the ladder picks by focus and level, and never repeats within three sessions', () => {
  const base = session('b', 'explain', { kind: 'baseline' });
  const s = skill({ baseline: 'b', focus: 'shorter', level: { point: 1, shorter: 2, steady: 1, story: 1 } });
  const sessions = [base];
  const picked = [];
  for (let i = 0; i < 4; i++) {
    const r = sp.pick({ skill: s, sessions, plan: {}, today: '2026-12-08' });
    assert.equal(r.focus, 'shorter');
    picked.push(r.exercise);
    sessions.push(session('s' + i, r.exercise));
    // Keep away from the five-session reassessment for this check.
    sessions.splice(1, 0, session('e' + i, 'explain'));
  }
  assert.equal(picked[0], 'pitch60');
  assert.equal(picked[1], 'point_example');
  for (let i = 1; i < picked.length; i++) {
    const window = picked.slice(Math.max(0, i - 3), i);
    assert.ok(!window.includes(picked[i]), picked.join(','));
  }
  assert.equal(sp.pick({ skill: s, sessions: [base], plan: {}, today: '2026-12-08' }).objective, 'Say your main point in one sentence, then give one example.');
});

test('a planned revisit may return within three sessions; a stale note does not steer', () => {
  const base = session('b', 'explain', { kind: 'baseline' });
  const s = skill({ baseline: 'b' });
  const sessions = [base, session('s1', 'point_first')];
  const plan = { revisit: [{ exercise: 'point_first', noteId: 'n1', due: '2026-12-08' }] };
  const r = sp.pick({ skill: s, sessions, plan, notes: [{ id: 'n1', status: 'active' }], today: '2026-12-08' });
  assert.equal(r.exercise, 'point_first');
  assert.equal(r.kind, 'revisit');
  assert.equal(r.revisitNoteId, 'n1');
  const stale = sp.pick({ skill: s, sessions, plan, notes: [{ id: 'n1', status: 'stale' }], today: '2026-12-08' });
  assert.notEqual(stale.kind, 'revisit');
  const early = sp.pick({ skill: s, sessions, plan, notes: [{ id: 'n1', status: 'active' }], today: '2026-12-07' });
  assert.notEqual(early.kind, 'revisit');
});

test('up a level after 2 of the last 3 met; no move after a miss; never down; never past 3', () => {
  const R = (met, level = 1, focus = 'point') => ({ focus, level, met });
  assert.equal(sp.nextLevel([R('yes')], 'point', 1), 1);
  assert.equal(sp.nextLevel([R('yes'), R('yes')], 'point', 1), 2);
  assert.equal(sp.nextLevel([R('yes'), R('no'), R('yes')], 'point', 1), 2);
  assert.equal(sp.nextLevel([R('yes'), R('yes'), R('no')], 'point', 1), 1);
  assert.equal(sp.nextLevel([R('partly'), R('yes'), R('partly')], 'point', 1), 1);
  assert.equal(sp.nextLevel([R('yes'), R('yes'), R('partly'), R('partly'), R('no')], 'point', 1), 1);
  // Rounds at another level or focus do not count.
  assert.equal(sp.nextLevel([R('yes', 2), R('yes', 1, 'story'), R('yes')], 'point', 1), 1);
  assert.equal(sp.nextLevel([R('yes', 3), R('yes', 3)], 'point', 3), 3);
});

test('context exercise: a named topic becomes a short line; pasted text is returned once as material', () => {
  const base = session('b', 'explain');
  const named = sp.pick({ skill: skill({ baseline: 'b' }), sessions: [base], context: { topic: 'Practice my intro for Thursday' } });
  assert.equal(named.exercise, 'context');
  assert.equal(named.context, true);
  assert.equal(named.prompt, 'Practice your intro for Thursday, as you would for real.');
  assert.equal(named.material, undefined);
  const long = 'Q3 revenue grew because of the new pricing page. '.repeat(60);
  const pasted = sp.pick({ skill: skill({ baseline: 'b' }), sessions: [base], context: { text: long } });
  assert.equal(pasted.material.length, sp.PASTE_MAX);
  assert.ok(pasted.prompt.length <= 120);
  assert.ok(!pasted.prompt.includes('revenue'));
  // Context works even before a baseline.
  assert.equal(sp.pick({ skill: skill(), sessions: [], context: { topic: 'my pitch' } }).exercise, 'context');
});

test('the feedback prompt asks for the fixed form, carries the check, the tone and part-heard', () => {
  const p = sp.feedbackPrompt({ goal: 'Explain my startup', focus: 'point', objective: 'Say your main point first.',
    exercise: { prompt: 'Explain your startup.' }, notes: ['a', 'b', 'c'], words: 'we help shops price faster',
    measures: { speakSec: 40, pauses: 2, pace: 120 }, heard: 'part', check: 'Start with the point.', tone: 'gentle' });
  for (const k of ['well', 'evidence', 'try', 'met', 'applied', 'tag']) assert.ok(k in p.form);
  assert.match(p.system, /Never judge confidence, emotion, intelligence or accent/);
  assert.match(p.system, /misheard/);
  assert.match(p.system, /warm and gentle/);
  assert.match(p.user, /Check \(the last thing to try\): Start with the point\./);
  assert.match(p.user, /Part of this round was not heard/);
  assert.equal((p.user.match(/Noticed before/g) || []).length, 2);
  const direct = sp.feedbackPrompt({ words: 'x', tone: 'direct' });
  assert.match(direct.system, /direct/);
  assert.match(direct.system, /"applied": null/);
});

test('readFeedback keeps the fixed form, drops a quote not in the words, and praise with it', () => {
  const words = 'So we help small shops price faster, that is the whole idea.';
  const good = sp.readFeedback('Sure! {"well":"You led with the point.","evidence":"we help small shops price faster","try":"Stop after one example.","met":"yes","applied":"partly","tag":"too_long","extra":1}', { words, check: 'Lead with the point.' });
  assert.deepEqual(good, { source: 'ai', well: 'You led with the point.', evidence: 'we help small shops price faster', try: 'Stop after one example.', met: 'yes', applied: 'partly', tag: 'too_long' });
  const invented = sp.readFeedback({ well: 'Great energy.', evidence: 'we are the best', try: 'Slow down.', met: 'partly', applied: 'yes', tag: 'nonsense' }, { words });
  assert.equal(invented.evidence, null);
  assert.equal(invented.well, null);
  assert.equal(invented.applied, null);
  assert.equal(invented.tag, null);
  assert.equal(sp.readFeedback('not json', { words }), null);
  assert.equal(sp.readFeedback({ well: 'x', evidence: 'none', try: 'y' }, { words }), null);
  assert.equal(sp.readFeedback({ evidence: 'none', try: 'y', met: 'no' }, { words }).evidence, null);
});

test('measure gives a word COUNT, pace and rough fillers, and never keeps text', () => {
  const m = sp.measure({ measures: { speakSec: 30, pauses: 2, pauseSec: 2, longestPause: 1.2, quality: 'ok' }, words: 'um so we uh help shops, um, price faster' });
  assert.equal(m.words, 9);
  assert.equal(m.pace, 18);
  assert.equal(m.fillers, 3);
  assert.equal(typeof m.words, 'number');
  assert.ok(!JSON.stringify(m).includes('shops'));
  // 0.1.43 shows the word count only; speaking time and pauses are stored and hidden.
  assert.equal(sp.measuredLine(m), 'Measured: 9 words.');
  assert.equal(sp.measuredLine({ ...m, quality: 'noisy' }), 'Measured: 9 words.');
  assert.equal(sp.measuredLine({ ...m, words: null }), 'Not measured this time.');
  assert.equal(sp.measuredLine(m, { speech: true }), 'Measured: 30 seconds spoken, 2 pauses, 18 words a minute.');
  assert.equal(sp.measuredLine({ ...m, quality: 'noisy' }, { speech: true }), 'Not measured, noisy room.');
});

test('round two carries the last thing to try; ten minutes adds a follow-up question', () => {
  const first = sp.pick({ skill: skill({ baseline: 'b' }), sessions: [session('b', 'explain')], today: '2026-12-08' });
  const two = sp.followUp(first, 2, { lastTry: 'Stop after one example.', skill: skill() });
  assert.equal(two.exercise, first.exercise);
  assert.equal(two.kind, 'again');
  assert.equal(two.prompt, 'Once more, and this time: stop after one example.');
  const three = sp.followUp(first, 3, { skill: skill() });
  assert.equal(three.kind, 'follow_up');
  assert.match(three.prompt, /your startup/);
  assert.deepEqual(sp.ROUNDS[10].length, 3);
  assert.deepEqual(sp.ROUNDS[3], [60, 40]);
});

test('readFeedback keeps no line that repeats what the person said: praise is dropped, a thing to try ends the AI feedback', () => {
  const words = 'so the quixotic marmoset idea is that we help small shops price faster than anyone else in town';
  const material = 'Our seed round closes on the ninth and the lead investor wants a board seat';
  const base = { evidence: 'we help small shops price faster', met: 'yes', tag: 'too_long' };
  const echoWell = sp.readFeedback({ ...base, well: 'You said the quixotic marmoset idea is that we help small shops.', try: 'Stop after one example.' }, { words });
  assert.equal(echoWell.well, null);
  assert.equal(echoWell.try, 'Stop after one example.');
  assert.equal(echoWell.evidence, 'we help small shops price faster');
  assert.equal(sp.readFeedback({ ...base, well: 'Clear opening.', try: 'Next time skip "the quixotic marmoset idea is that we" and start at the point.' }, { words }), null);
  assert.equal(sp.readFeedback({ ...base, well: 'Clear opening.', try: 'Open with: the lead investor wants a board seat and say why.' }, { words, material }), null);
  const fine = sp.readFeedback({ ...base, well: 'You led with small shops and price.', try: 'Give one number for how much faster.' }, { words, material });
  assert.equal(fine.well, 'You led with small shops and price.');
  assert.equal(fine.try, 'Give one number for how much faster.');
});
