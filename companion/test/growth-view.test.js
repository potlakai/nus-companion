// My growth: view.growth matches the page's fixture shape, days are the
// person's own days (across midnight, across a time-zone change, several in a
// day), deletion cascades, and the trend shows only on three clean sessions.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createGrowthStore } = require('../src/growth/store');
const { createEngine } = require('../src/growth/engine');

const MIN = 60000;
const fixture = (name) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', name), 'utf8'));
const FULL = fixture('growth-view.json');
const EMPTY = fixture('growth-view-empty.json');
const DAYS = fixture('growth-day.json');
const WORDS = 'so we help small shops price faster and that is the whole idea';
// Round 2: the set-up goal becomes objective 'o' + the first id; crafted rows belong to it.
const OID = 'oid1';
const REPLY = { well: 'You led with the point.', evidence: 'we help small shops price faster', try: 'Stop after one example.', met: 'partly', applied: null, tag: null };

function rig(t, { at = Date.UTC(2026, 11, 7, 9), tz = 0, ...rest } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-view-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'growth.json');
  const clock = { t: at, tz };
  const store = createGrowthStore({ file, now: () => clock.t });
  let n = 0;
  const engine = createEngine({ store, now: () => clock.t, tz: () => clock.tz, caps: { canHoldFeeds: true }, newId: () => 'id' + (++n), ...rest });
  engine.setup({ goal: 'Explain my startup clearly in investor meetings' });
  assert.equal(store.read().skills.speaking.objectives[0].id, OID);
  return { file, clock, store, engine };
}
// A crafted ended session row.
function srow(id, day, o = {}) {
  const at = o.at || Date.parse(day + 'T10:00:00Z');
  const m = { speakSec: o.speakSec ?? 70, pauses: o.pauses ?? 6, pauseSec: 5, longestPause: 1.5, words: o.words ?? 150, pace: 130, fillers: 0, quality: o.quality || 'ok' };
  const feedback = o.fb || { source: 'ai', well: 'You named your point first.', evidence: 'we help', try: 'Stop after one example.', met: 'yes', applied: null, tag: null };
  return { id, skill: 'speaking', day, at, tz: o.tz ?? 0, start: o.start || 'work', plan: 3, objective: o.objective === undefined ? OID : o.objective,
    rounds: [{ exercise: o.exercise || 'point_first', kind: o.kind || 'one_point', focus: 'point', level: 1, prompt: 'p', context: false, heard: 'all', measures: m, feedback }],
    end: o.end || 'done', fail: 'none', credit: o.credit || 'full', useful: null, why: null, cost: 'low', sec: o.sec ?? 180 };
}
// Same keys in the same order all the way down (arrays by their first element).
function sameShape(a, b, where = 'view') {
  if (Array.isArray(b)) { assert.ok(Array.isArray(a), where + ' should be an array'); if (a.length && b.length) sameShape(a[0], b[0], where + '[0]'); return; }
  if (b && typeof b === 'object') {
    if (a === null) return; // a nullable object (baseline.latest, window)
    assert.ok(a && typeof a === 'object', where + ' should be an object');
    assert.deepEqual(Object.keys(a), Object.keys(b), where + ' keys, in order');
    for (const k of Object.keys(b)) sameShape(a[k], b[k], where + '.' + k);
  }
}
// Round 2 flow: start, reply, turnDone until feedback, then feedback.
function practise(e, clock, { minutes = 1, speak = 45, reply = REPLY } = {}) {
  const st = e.session.start({ minutes });
  e.session.reply(st.request ? { react: null, ask: 'Who pays for it?' } : null);
  for (let i = 0; i < 20; i++) {
    clock.t += speak * 1000;
    const r = e.session.turnDone({ measures: { speakSec: speak, pauses: 3, pauseSec: 2, longestPause: 1, quality: 'ok' }, words: WORDS });
    clock.t += 2000;
    if (r.next === 'feedback') return e.session.feedback(r.request ? reply : null).ended;
    e.session.reply(r.request ? { react: 'Fair.', ask: 'And then?' } : null);
  }
  throw Error('practise: never reached feedback');
}

test('a fresh set-up matches the empty fixture', (t) => {
  const { engine } = rig(t);
  const v = engine.view.growth('2026-12');
  sameShape(v, EMPTY);
  for (const k of ['on', 'status', 'goal', 'focus', 'topic', 'prefs', 'totals', 'month', 'objective', 'noticed', 'milestones', 'baseline', 'trend', 'discovery']) {
    assert.deepEqual(v[k], EMPTY[k], k);
  }
  assert.deepEqual(v.changes.map((c) => c.kind), ['coach_on', 'goal']);
  assert.deepEqual(v.canAsk, []);
});

test('a lived-in view has the full fixture\'s shape and its calendar markers', (t) => {
  const discovery = { list: () => FULL.canAsk.map((c) => ({ ...c, area: 'coach', supported: () => true })) };
  const { engine, store, clock } = rig(t, { at: Date.UTC(2026, 11, 1, 9), discovery });
  store.update((d) => {
    d.skills.speaking.topic = 'my actual business';
    d.skills.speaking.baseline = 'b';
    d.sessions.push(srow('b', '2026-12-01', { exercise: 'explain', kind: 'baseline', start: 'manual' }));
    for (const [id, day] of [['s2', '2026-12-02'], ['s3', '2026-12-03'], ['s4', '2026-12-03'], ['s5', '2026-12-04']]) d.sessions.push(srow(id, day));
    d.sessions.push(srow('r', '2026-12-07', { exercise: 'explain', kind: 'reassess', words: 118 }));
    d.notes.push({ id: 'n1', kind: 'difficulty', tag: 'too_long', text: 'Answers run longer than they need to.', source: 'nus', evidence: ['s3', 's5', 'r'], seen: 3, first: 1, last: Date.UTC(2026, 11, 7), status: 'active' });
    d.changes.push({ id: 'c2', at: Date.UTC(2026, 11, 3, 12), day: '2026-12-03', kind: 'minutes', from: 3, to: 5, by: 'you', temp: false, until: null, active: true, major: false });
    d.changes.push({ id: 'c4', at: Date.UTC(2026, 11, 8, 12), day: '2026-12-08', kind: 'pause', from: null, to: '2026-12-12', by: 'you', temp: true, until: '2026-12-12', active: false, major: true });
    d.changes.push({ id: 'c5', at: Date.UTC(2026, 11, 12, 0), day: '2026-12-12', kind: 'resume', from: '2026-12-12', to: null, by: 'expiry', temp: false, until: null, active: true, major: true });
    d.plan[OID].reassessDue = '2026-12-19';
  });
  clock.t = Date.UTC(2026, 11, 16, 15);
  const v = engine.view.growth('2026-12');
  sameShape(v, FULL);
  assert.deepEqual(v.month.days.map((d) => d.day), FULL.month.days.map((d) => d.day));
  const at = (day) => v.month.days.find((d) => d.day === day);
  assert.equal(at('2026-12-03').practice, 2);
  assert.equal(at('2026-12-03').minorChange, true);
  assert.equal(at('2026-12-03').change, false);
  for (const day of ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11']) assert.equal(at(day).paused, true, day);
  assert.equal(at('2026-12-12').paused, false);
  assert.equal(at('2026-12-12').change, true);
  assert.equal(at('2026-12-16').today, true);
  assert.equal(at('2026-12-19').upcoming, true);
  assert.equal(v.month.days.filter((d) => d.upcoming).length, 1);
  assert.deepEqual(v.totals, { minutes: 18, sessions: 6, days: 5 });
  assert.deepEqual(v.baseline.first.day, '2026-12-01');
  assert.deepEqual(v.baseline.latest, { day: '2026-12-07', words: 118, lines: ['You named your point first.', 'Stop after one example.'] });
  assert.deepEqual(v.milestones.map((m) => m.text), ['First session', 'First session you started yourself', 'Fifth session']);
  const n1 = v.noticed.find((n) => n.id === 'n1');
  assert.deepEqual([n1.evidence, n1.recurring, n1.source], [3, true, 'nus']);
  assert.ok(v.noticed.some((n) => n.id === 'topic' && n.source === 'you' && n.text === 'You want exercises about your actual business.'));
  assert.equal(v.canAsk.length, FULL.canAsk.length);
  assert.ok(!JSON.stringify(v).includes('—'));
});

test('the day view matches the day fixture, sessions then changes then upcoming', (t) => {
  const { engine, store, clock } = rig(t);
  store.update((d) => {
    d.sessions.push(srow('s3', '2026-12-03', { at: Date.UTC(2026, 11, 3, 10, 12) }));
    d.sessions.push(srow('s4', '2026-12-03', { at: Date.UTC(2026, 11, 3, 15, 40), credit: 'partial', end: 'early', quality: 'noisy', sec: 100,
      fb: { source: 'local', well: null, evidence: null, try: null, met: null, applied: null, tag: null } }));
    d.sessions.push(srow('x', '2026-12-03', { credit: 'none', end: 'cancel' }));
    d.plan[OID].reassessDue = '2026-12-19';
  });
  clock.t = Date.UTC(2026, 11, 16, 15);
  const v = engine.view.day('2026-12-03');
  sameShape(v, { ...DAYS['2026-12-03'], paused: false });
  // Every ended session is listed (Fix round 1, S7); the no-credit one shows as not counted.
  assert.deepEqual(v.sessions.map((s) => s.id).sort(), ['s3', 's4', 'x']);
  assert.equal(v.sessions.find((s) => s.id === 'x').credit, 'none');
  v.sessions = v.sessions.filter((s) => s.id !== 'x');
  assert.equal(v.sessions[0].at, '2026-12-03T10:12:00');
  assert.equal(v.sessions[0].exercise, 'Point first');
  assert.equal(v.sessions[1].measures.quality, 'noisy');
  assert.equal(v.sessions[1].minutes, 2);
  const due = engine.view.day('2026-12-19');
  assert.deepEqual(due.upcoming, DAYS['2026-12-19'].upcoming);
  // Planned is never drawn as done: a check-in day in the past is not upcoming.
  clock.t = Date.UTC(2026, 11, 20, 15);
  assert.deepEqual(engine.view.day('2026-12-19').upcoming, []);
});

test('a session across midnight belongs to the day it started', (t) => {
  const { engine, clock } = rig(t, { at: Date.UTC(2026, 11, 7, 23, 58) });
  practise(engine, clock, { minutes: 3, speak: 150 });
  assert.ok(clock.t > Date.UTC(2026, 11, 8, 0, 0));
  const v = engine.view.growth('2026-12');
  assert.equal(v.month.days.find((d) => d.day === '2026-12-07').practice, 1);
  assert.equal(v.month.days.find((d) => d.day === '2026-12-08').practice, 0);
  assert.equal(v.month.days.find((d) => d.day === '2026-12-08').today, true);
  assert.equal(engine.view.day('2026-12-07').sessions.length, 1);
});

test('a time-zone change: each session keeps its own local day and time; today follows the new zone', (t) => {
  // 22:00 in New York on Dec 7.
  const { engine, clock } = rig(t, { at: Date.UTC(2026, 11, 8, 3), tz: -300 });
  practise(engine, clock);
  // Flew to India: 01:30 on Dec 9 there.
  clock.tz = 330;
  clock.t = Date.UTC(2026, 11, 8, 20);
  practise(engine, clock);
  const v = engine.view.growth('2026-12');
  const at = (day) => v.month.days.find((d) => d.day === day);
  assert.deepEqual([at('2026-12-07').practice, at('2026-12-08').practice, at('2026-12-09').practice], [1, 0, 1]);
  assert.equal(at('2026-12-09').today, true);
  assert.equal(engine.view.day('2026-12-07').sessions[0].at, '2026-12-07T22:00:00');
  assert.equal(engine.view.day('2026-12-09').sessions[0].at, '2026-12-09T01:30:00');
});

test('several sessions in a day count each, in order', (t) => {
  const { engine, clock } = rig(t);
  for (let i = 0; i < 3; i++) { practise(engine, clock); clock.t += 60 * MIN; }
  const v = engine.view.growth('2026-12');
  assert.equal(v.month.days.find((d) => d.day === '2026-12-07').practice, 3);
  assert.deepEqual([v.totals.sessions, v.totals.days], [3, 1]);
  const day = engine.view.day('2026-12-07');
  assert.equal(day.sessions.length, 3);
  assert.ok(day.sessions[0].at < day.sessions[1].at && day.sessions[1].at < day.sessions[2].at);
});

test('deleting a session re-picks the baseline and removes its notes, plan items and change lines', (t) => {
  const { engine, clock, store } = rig(t);
  // Baseline with a tag: a note, a revisit, and a focus change by Nūs.
  practise(engine, clock, { reply: { ...REPLY, tag: 'too_long', met: 'yes' } });
  let st = store.read();
  const base = st.sessions[0].id;
  assert.equal(st.skills.speaking.focus, 'shorter');
  // Two met rounds at level 1 move the level up.
  practise(engine, clock, { reply: { ...REPLY, met: 'yes' } });
  practise(engine, clock, { reply: { ...REPLY, met: 'yes', tag: 'too_long' } });
  st = store.read();
  const [, s2, s3] = st.sessions.map((s) => s.id);
  assert.equal(st.skills.speaking.level.shorter, 2);
  assert.equal(st.notes[0].evidence.length, 2);

  engine.memory.deleteSession(base);
  st = store.read();
  assert.equal(st.skills.speaking.baseline, null);
  assert.equal(st.skills.speaking.focus, 'point', 'the focus the baseline set goes back');
  assert.ok(!st.changes.some((l) => l.session === base));
  assert.deepEqual(st.notes[0].evidence, [s3]);
  assert.ok(!st.plan[OID].revisit.some((r) => r.session === base));
  assert.equal(st.plan[OID].reassessDue, null);

  engine.memory.deleteSession(s3);
  st = store.read();
  assert.equal(st.notes.length, 0, 'a note left with no evidence goes');
  assert.equal(st.skills.speaking.level.shorter, 1, 'the level that session moved goes back');
  assert.ok(!st.changes.some((l) => l.kind === 'objective_met'));
  // The last-good copy agrees, so a restore cannot bring it back.
  const good = JSON.parse(fs.readFileSync(store.lastGood, 'utf8'));
  assert.deepEqual(good.sessions.map((s) => s.id), [s2]);
  assert.equal(good.notes.length, 0);
  // Next session is a new baseline.
  assert.equal(engine.session.start({}).kind, 'baseline');
});

test('deleting the baseline hands it to the next explain-it session', (t) => {
  const { engine, store } = rig(t);
  store.update((d) => {
    d.skills.speaking.baseline = 'b';
    d.sessions.push(srow('b', '2026-12-01', { exercise: 'explain', kind: 'baseline' }));
    d.sessions.push(srow('s', '2026-12-02'));
    d.sessions.push(srow('r', '2026-12-06', { exercise: 'explain', kind: 'reassess' }));
  });
  engine.memory.deleteSession('b');
  assert.equal(store.read().skills.speaking.baseline, 'r');
  assert.equal(store.read().plan[OID].reassessDue, '2026-12-13');
});

test('the trend shows only with three comparable sessions of quality ok', (t) => {
  const { engine, store } = rig(t);
  store.update((d) => {
    d.sessions.push(srow('a', '2026-12-01', { exercise: 'explain', speakSec: 60, pauses: 6 }));
    d.sessions.push(srow('b', '2026-12-03', { exercise: 'explain', speakSec: 90, pauses: 6 }));
    d.sessions.push(srow('c', '2026-12-05', { exercise: 'explain', speakSec: 90, pauses: 3, quality: 'noisy' }));
    d.sessions.push(srow('d', '2026-12-06', { exercise: 'explain', speakSec: 40, pauses: 1 }));
  });
  let tr = engine.view.growth('2026-12').trend;
  assert.deepEqual([tr.show, tr.why, tr.caption], [false, 'few', 'Your trend shows after three sessions.']);
  store.update((d) => { d.sessions.push(srow('e', '2026-12-07', { exercise: 'explain', speakSec: 120, pauses: 8 })); });
  tr = engine.view.growth('2026-12').trend;
  assert.equal(tr.show, true);
  assert.deepEqual(tr.points, [{ day: '2026-12-01', value: 6 }, { day: '2026-12-03', value: 4 }, { day: '2026-12-07', value: 4 }]);
  assert.equal(tr.caption, 'Pauses per minute in your explain-it rounds. A rough guide, not a score.');
  // A bench that fails the pause measure hides it.
  const hidden = createEngine({ store, now: () => Date.UTC(2026, 11, 8), tz: 0, flags: { trend: false } });
  assert.deepEqual([hidden.view.growth('2026-12').trend.show, hidden.view.growth('2026-12').trend.why], [false, 'hidden']);
});

test('deleting the goal or the topic blanks it in old change lines', (t) => {
  const { engine, store } = rig(t);
  store.update((d) => {
    d.skills.speaking.topic = 'my secret project';
    d.changes.push({ id: 'ct', at: 5, day: '2026-12-07', kind: 'topic', from: null, to: 'my secret project', by: 'you', temp: false, until: null, active: true, major: false });
  });
  engine.memory.deleteNote('goal');
  engine.memory.deleteNote('topic');
  const st = store.read();
  assert.equal(st.skills.speaking.goal, null);
  assert.equal(st.skills.speaking.topic, null);
  const text = JSON.stringify(st) + fs.readFileSync(store.lastGood, 'utf8');
  assert.ok(!text.includes('investor meetings'));
  assert.ok(!text.includes('secret project'));
  assert.equal(st.changes.find((l) => l.kind === 'goal').to, 'removed');
});

test('remember and why answer in plain sentences from the person\'s own data', (t) => {
  const { engine, clock } = rig(t);
  practise(engine, clock, { reply: { ...REPLY, tag: 'rushed' } });
  const lines = engine.view.remember();
  // Round 2: one line per objective, the main one first, with the person's words.
  assert.equal(lines[0], 'Your main objective: Pitching. In your words: "Explain my startup clearly in investor meetings". Working on steady delivery: Leave short pauses between ideas, not inside them.');
  assert.ok(lines.some((l) => l.startsWith('Nūs\'s read, from 1 session: The pace speeds up')));
  assert.ok(lines.some((l) => l === 'You have practised 1 time on 1 day.'));
  const why = engine.view.why();
  assert.match(why, /^You set up speaking practice on Monday, December 7\./);
  assert.match(why, /because your first session pointed there\./);
  for (const l of [...lines, why]) assert.ok(!l.includes('—'));
});

test('reset starts over but keeps preferences; coaching off keeps the history', (t) => {
  const { engine, clock, store } = rig(t);
  store.update((d) => { d.skills.speaking.prefs.minutes = 5; });
  practise(engine, clock);
  engine.memory.setOn(false);
  assert.equal(engine.view.growth('2026-12').totals.sessions, 1);
  assert.equal(engine.view.growth('2026-12').on, false);
  engine.memory.reset();
  const st = store.read();
  assert.deepEqual([st.sessions.length, st.notes.length, st.changes.length], [0, 0, 0]);
  assert.equal(st.skills.speaking.on, false);
  assert.equal(st.skills.speaking.prefs.minutes, 5);
});
