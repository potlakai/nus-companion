// The scene table and its pick rules (round 2): every kind has its scenes,
// picked by rule, never repeated within three sessions; the model's lines in
// role are checked before use.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const sc = require('../src/growth/skills/scenarios');
const { OBJECTIVE_KINDS, makeObjective } = require('../src/growth/store');

const obj = (kind, extra = {}) => ({ ...makeObjective({ id: 'o1', kind, text: kind === 'custom' ? 'Speak up in class' : null, at: 1, primary: true }), ...extra });
const ended = (id, scenario, at, rounds = [{ kind: 'scenario', prompt: 'p' }]) => ({ id, scenario, at, day: '2026-12-07', rounds, end: 'done', credit: 'full' });

test('every one of the nine kinds has six or more scenes over three levels, each with five follow-ups', () => {
  assert.deepEqual([...sc.KINDS].sort(), [...OBJECTIVE_KINDS].sort());
  const ids = new Set();
  for (const kind of OBJECTIVE_KINDS) {
    const mine = sc.TABLE.filter((s) => s.kind === kind);
    assert.ok(mine.length >= 6, kind + ' has ' + mine.length);
    assert.deepEqual([...new Set(mine.map((s) => s.level))].sort(), [1, 2, 3], kind + ' levels');
    for (const s of mine) {
      assert.ok(!ids.has(s.id), 'unique id ' + s.id); ids.add(s.id);
      assert.ok(['conversation', 'solo'].includes(s.shape));
      assert.ok(s.followups.length >= 5, s.id + ' follow-ups');
      assert.ok(s.role && s.setting && s.opener, s.id + ' words');
      if (s.shape === 'solo') assert.ok(s.solo && s.solo.seconds >= 30, s.id + ' solo seconds');
    }
    const b = sc.baseline(kind);
    assert.deepEqual([b.id, b.shape, b.solo.seconds], [kind + '_baseline', 'solo', 60]);
    assert.equal(sc.byId(b.id).opener, b.opener);
  }
  const all = JSON.stringify(sc.TABLE) + JSON.stringify(OBJECTIVE_KINDS.map(sc.baseline));
  assert.ok(!all.includes('—'), 'no em dashes');
});

test('turns by shape and length: baseline and check-in one, solo two (one at a minute), conversation 1/3/5/8', () => {
  const conv = sc.TABLE.find((s) => s.shape === 'conversation');
  const solo = sc.TABLE.find((s) => s.shape === 'solo');
  assert.deepEqual([1, 3, 5, 10].map((m) => sc.turnsFor(conv, m, 'scenario')), [1, 3, 5, 8]);
  assert.deepEqual([1, 3, 5, 10].map((m) => sc.turnsFor(solo, m, 'scenario')), [1, 2, 2, 2]);
  assert.equal(sc.turnsFor(sc.baseline('pitching'), 10, 'baseline'), 1);
  assert.equal(sc.turnsFor(sc.baseline('pitching'), 10, 'reassess'), 1);
});

test('pick: the baseline first, then a scene at the objective level, with the subject in the person\'s words', () => {
  const o = obj('pitching', { text: 'Pitch my bakery to investors' });
  const first = sc.pick({ objective: o, sessions: [], today: '2026-12-07' });
  assert.equal(first.kind, 'baseline');
  assert.equal(first.scene.id, 'pitching_baseline');
  assert.match(first.opener, /your bakery/);
  const withBase = { ...o, baseline: 'b', level: { ...o.level, point: 2 } };
  const p = sc.pick({ objective: withBase, sessions: [ended('b', 'pitching_baseline', 1, [{ kind: 'baseline', prompt: first.opener }])], today: '2026-12-08' });
  assert.equal(p.kind, 'scenario');
  assert.equal(p.scene.kind, 'pitching');
  assert.equal(p.scene.level, 2);
});

test('pick: no scene repeats within three sessions; levels below are used before levels above', () => {
  const o = obj('interviews', { baseline: 'b' });
  const sessions = [ended('b', 'interviews_baseline', 1, [{ kind: 'baseline', prompt: 'x' }])];
  const seen = [];
  for (let i = 0; i < 4; i++) {
    const p = sc.pick({ objective: o, sessions, today: '2026-12-08' });
    seen.push(p.scene.id);
    sessions.push(ended('s' + i, p.scene.id, 10 + i));
  }
  for (let i = 1; i < seen.length; i++) assert.ok(!seen.slice(Math.max(0, i - 3), i).includes(seen[i]), seen.join(','));
  // Level 1 has two scenes: the third pick comes from the next level up, not a repeat.
  assert.deepEqual(seen.slice(0, 2).map((id) => sc.byId(id).level), [1, 1]);
  assert.equal(sc.byId(seen[2]).level, 2);
});

test('pick: a check-in after seven days or five sessions repeats the baseline opener word for word', () => {
  const o = obj('storytelling', { baseline: 'b' });
  const base = ended('b', 'storytelling_baseline', 1, [{ kind: 'baseline', prompt: 'The exact words of the first prompt.' }]);
  const byDays = sc.pick({ objective: o, sessions: [base], plan: { reassessDue: '2026-12-14', revisit: [] }, today: '2026-12-14' });
  assert.deepEqual([byDays.kind, byDays.opener], ['reassess', 'The exact words of the first prompt.']);
  const five = [base, ...[0, 1, 2, 3, 4].map((i) => ended('s' + i, 'story_happened', 10 + i))];
  assert.equal(sc.pick({ objective: o, sessions: five, today: '2026-12-08' }).kind, 'reassess');
  assert.equal(sc.pick({ objective: o, sessions: five.slice(0, 5), today: '2026-12-08' }).kind, 'scenario');
});

test('pick: a revisit when one is due, on a live note only; pasted material makes a context scene', () => {
  const o = obj('pitching', { baseline: 'b' });
  const sessions = [ended('b', 'pitching_baseline', 1, [{ kind: 'baseline', prompt: 'x' }])];
  const plan = { revisit: [{ exercise: 'pitch_customer', noteId: 'n1', due: '2026-12-08', step: 0, session: 'b' }], reassessDue: null };
  assert.equal(sc.pick({ objective: o, sessions, plan, notes: [{ id: 'n1', status: 'active' }], today: '2026-12-08' }).kind, 'revisit');
  assert.equal(sc.pick({ objective: o, sessions, plan, notes: [{ id: 'n1', status: 'corrected' }], today: '2026-12-08' }).kind, 'scenario');
  assert.equal(sc.pick({ objective: o, sessions, plan, notes: [{ id: 'n1', status: 'active' }], today: '2026-12-07' }).kind, 'scenario');
  const c = sc.pick({ objective: o, sessions, context: { topic: 'practice my investor update', text: 'Some figures.' }, today: '2026-12-08' });
  assert.deepEqual([c.kind, c.scene.id, c.opener, c.material], ['context', 'context', 'Practice your investor update, using what you pasted.', 'Some figures.']);
});

test('the set question cycles through the scene\'s follow-ups; the reply prompt asks for react and ask in role', () => {
  const s = sc.byId('pitch_customer');
  assert.equal(sc.setQuestion(s, 1, 'your bakery'), sc.fill(s.followups[0], 'your bakery'));
  assert.equal(sc.setQuestion(s, 6, 'x'), sc.fill(s.followups[0], 'x'));
  const req = sc.replyPrompt({ scene: s, objective: { label: 'Pitching', text: 'Pitching' }, subject: 'your bakery', tone: 'plain', notes: [], turns: [{ who: 'nus', text: 'Hi.' }, { who: 'you', text: 'We bake bread.' }] });
  assert.deepEqual(Object.keys(req.form), ['react', 'ask']);
  assert.match(req.system, /Stay in role: a customer who does not see the need yet/);
  assert.match(req.user, /They said: We bake bread\./);
  assert.ok(req.maxTokens <= 200);
  assert.match(sc.replyPrompt({ scene: s, opening: true, turns: [] }).system, /"react" is null/);
});

test('readReply: JSON or text with JSON, clipped to two sentences; an echo of their words or no question is refused', () => {
  assert.deepEqual(sc.readReply('{"react":"Fair.","ask":"Who pays?"}'), { react: 'Fair.', ask: 'Who pays?' });
  assert.deepEqual(sc.readReply('Sure: {"react": null, "ask": "Why now?"}'), { react: null, ask: 'Why now?' });
  assert.equal(sc.readReply({ react: 'Hi.', ask: '' }), null);
  assert.equal(sc.readReply('not json'), null);
  assert.equal(sc.readReply({ react: 'One. Two. Three.', ask: 'Why?' }).react, 'One. Two.');
  assert.equal(sc.readReply({ react: 'Hello.', ask: 'Go on?' }, { opening: true }).react, null);
  const words = 'we help small shops price their goods faster every single morning';
  assert.equal(sc.readReply({ react: 'So we help small shops price their goods faster every single morning, right.', ask: 'Who pays?' }, { words }).react, null);
  assert.equal(sc.readReply({ react: 'Ok.', ask: 'You help small shops price their goods faster every single morning?' }, { words: 'you help small shops price their goods faster every single morning' }), null);
});
