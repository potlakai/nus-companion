// Round 2 (INTERFACES-V2 section 11, coach-core): several objectives, each on
// its own ladder; the conversation machine; recommend from stored facts; the
// words of a conversation never stored beyond the one checked quote; the v1
// file carried through the engine.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createGrowthStore, freshState } = require('../src/growth/store');
const { createEngine } = require('../src/growth/engine');
const scenarios = require('../src/growth/skills/scenarios');

const MIN = 60000;
const DAY = 24 * 60 * MIN;
const WORDS = 'so we help small shops price faster and that is the whole idea';
const REPLY = { well: 'You led with the point.', evidence: 'we help small shops price faster', try: 'Stop after one example.', met: 'partly', applied: null, tag: null };
const LINE = { react: 'Purple elephants agree with that.', ask: 'What does the giraffe pay for it?' };
const M = (speakSec) => ({ speakSec, pauses: 2, pauseSec: 2, longestPause: 1, quality: 'ok' });

function rig(t, { at = Date.UTC(2026, 11, 7, 9), file: given = null, setup = true, ...rest } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-r2-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = given ? given(dir) : path.join(dir, 'growth.json');
  const clock = { t: at };
  const store = createGrowthStore({ file, now: () => clock.t });
  let n = 0;
  const make = (extra = {}) => createEngine({ store, now: () => clock.t, tz: 0, caps: { canHoldFeeds: true }, newId: () => 'id' + (++n), ...rest, ...extra });
  const engine = make();
  if (setup) engine.setup({ goal: 'Pitch my startup to investors' });
  return { file, clock, store, engine, make };
}
const both = (store) => fs.readFileSync(store.file, 'utf8') + fs.readFileSync(store.lastGood, 'utf8');
function practise(e, clock, { minutes = 1, speak = 45, reply = REPLY, line = LINE, objective = null, words = WORDS, context = null } = {}) {
  const s = e.session.start({ minutes, objective, context });
  assert.ok(s.ok, 'start ' + JSON.stringify(s));
  e.session.reply(s.request ? line : null);
  for (let i = 0; i < 20; i++) {
    clock.t += speak * 1000;
    const r = e.session.turnDone({ measures: M(speak), words: typeof words === 'function' ? words(i) : words });
    clock.t += 2000;
    if (r.next === 'feedback') return e.session.feedback(r.request ? reply : null);
    e.session.reply(r.request ? line : null);
  }
  throw Error('never reached feedback');
}

test('objectives: add up to 8, one primary, pause, resume, remove; each change line names its objective', (t) => {
  const { engine: e, store } = rig(t);
  const [pitch] = e.objectives.list();
  assert.deepEqual([pitch.kind, pitch.label, pitch.primary, pitch.focus, pitch.level], ['pitching', 'Pitching', true, 'point', 1]);
  assert.deepEqual(e.objectives.add({ kind: 'pitching' }), { ok: false, reason: 'exists', id: pitch.id });
  assert.deepEqual(e.objectives.add({ kind: 'custom' }), { ok: false, reason: 'kind' });
  assert.deepEqual(e.objectives.add({ kind: 'juggling' }), { ok: false, reason: 'kind' });
  const story = e.objectives.add({ kind: 'storytelling' });
  assert.equal(story.ok, true);
  const ids = [story.id];
  for (const kind of ['public_speaking', 'interviews', 'conversation', 'ideas', 'professional']) ids.push(e.objectives.add({ kind }).id);
  ids.push(e.objectives.add({ kind: 'custom', text: 'Speak up in class' }).id);
  assert.deepEqual(e.objectives.add({ kind: 'on_your_feet' }), { ok: false, reason: 'limit' });
  assert.equal(e.objectives.list().filter((o) => o.primary).length, 1);
  assert.equal(e.objectives.list().find((o) => o.kind === 'custom').label, 'Speak up in class');
  // Primary moves; pause with an end day; resume; remove hands primary on.
  assert.equal(e.objectives.setPrimary(story.id), true);
  assert.equal(e.objectives.setPrimary(story.id), false);
  assert.equal(e.objectives.pause(pitch.id, '2026-12-10'), true);
  assert.deepEqual(e.objectives.list().find((o) => o.id === pitch.id).pausedUntil, '2026-12-10');
  assert.equal(e.objectives.resume(pitch.id), true);
  assert.equal(e.objectives.remove(story.id), true);
  const after = e.objectives.list();
  assert.equal(after.at(-1).id, story.id, 'removed ones last');
  assert.equal(after.at(-1).status, 'removed');
  assert.equal(after.filter((o) => o.primary).length, 1);
  assert.notEqual(after.find((o) => o.primary).id, story.id);
  assert.equal(e.objectives.add({ kind: 'on_your_feet' }).ok, true, 'a removed one frees a place');
  assert.equal(e.objectives.edit(ids.at(-1), { text: 'Speak up in seminars' }), true);
  const lines = store.read().changes.filter((l) => /^objective_/.test(l.kind));
  assert.ok(lines.every((l) => l.objective && l.label), 'every line names its objective');
  assert.deepEqual([...new Set(lines.map((l) => l.kind))].sort(), ['objective_added', 'objective_edited', 'objective_paused', 'objective_primary', 'objective_removed', 'objective_resumed']);
  const view = e.view.growth('2026-12').changes;
  assert.equal(view.find((l) => l.kind === 'objective_edited').major, false);
  assert.equal(view.find((l) => l.kind === 'objective_added').major, true);
  assert.ok(view.some((l) => l.text === 'Added: Storytelling'));
  assert.ok(!JSON.stringify(view).includes('—'));
});

test('each objective moves its own ladder, notes and plan', (t) => {
  const { engine: e, clock, store } = rig(t);
  const pitch = e.objectives.list()[0].id;
  const story = e.objectives.add({ kind: 'storytelling' }).id;
  practise(e, clock, { objective: pitch });                       // baselines, no tag
  practise(e, clock, { objective: story });
  practise(e, clock, { objective: pitch, reply: { ...REPLY, met: 'yes' } });
  practise(e, clock, { objective: story, reply: { ...REPLY, met: 'no', tag: 'too_long' } });
  practise(e, clock, { objective: pitch, reply: { ...REPLY, met: 'yes' } });
  const st = store.read();
  const o = (id) => st.skills.speaking.objectives.find((x) => x.id === id);
  assert.equal(o(pitch).level.point, 2, 'pitching moved up');
  assert.equal(o(story).level.point, 1, 'storytelling did not');
  const met = st.changes.find((l) => l.kind === 'objective_met');
  assert.deepEqual([met.objective, met.area, met.from, met.to], [pitch, 'point', 1, 2]);
  assert.deepEqual(st.notes.map((n) => n.objective), [story]);
  assert.equal(st.plan[story].revisit.length, 1);
  assert.equal(st.plan[pitch].revisit.length, 0);
  assert.ok(st.sessions.every((s) => s.objective === pitch || s.objective === story));
  assert.equal(st.skills.speaking.level.point, 2, 'the v1 copy follows the primary (pitching)');
  // The view rows per objective.
  const rows = e.view.growth('2026-12').objectives;
  assert.deepEqual(rows.map((r) => [r.label, r.primary, r.sessions, r.level]), [['Pitching', true, 3, 2], ['Storytelling', false, 2, 1]]);
  assert.ok(rows.every((r) => typeof r.next === 'string' && r.next.length));
});

test('no scenario repeats within 3 sessions of an objective', (t) => {
  const { engine: e, clock, store } = rig(t);
  const story = e.objectives.add({ kind: 'storytelling' }).id;
  for (let i = 0; i < 9; i++) {
    practise(e, clock, { objective: i % 3 === 2 ? story : null, reply: { ...REPLY, met: 'partly' } });
    clock.t += 30 * MIN;
  }
  const st = store.read();
  for (const oid of new Set(st.sessions.map((s) => s.objective))) {
    const seq = st.sessions.filter((s) => s.objective === oid).map((s) => s.scenario);
    for (let i = 1; i < seq.length; i++) assert.ok(!seq.slice(Math.max(0, i - 3), i).includes(seq[i]), oid + ': ' + seq.join(','));
    assert.ok(seq.every((id) => scenarios.byId(id)), 'every scenario id is in the table');
  }
});

test('recommend is explainable from stored facts', (t) => {
  const { engine: e, clock } = rig(t);
  const pitch = e.objectives.list()[0].id;
  const story = e.objectives.add({ kind: 'storytelling' }).id;
  let r = e.recommend();
  assert.deepEqual([r.objective, r.why], [pitch, 'Your first session sets your starting point.']);
  assert.equal(r.scenario.id, 'pitching_baseline');
  assert.equal(r.line, 'Pitching: your starting point, 60 seconds');
  practise(e, clock, { objective: pitch });
  r = e.recommend();
  assert.equal(r.objective, story, 'the main one is done today, so the one waiting longest');
  practise(e, clock, { objective: story });
  clock.t += DAY;                                                    // Tuesday
  r = e.recommend();
  assert.deepEqual([r.objective, r.why], [pitch, 'Last time the thing to try was: stop after one example.']);
  assert.equal(r.line, 'Pitching, with ' + scenarios.byId(r.scenario.id).role);
  practise(e, clock, { objective: pitch });
  assert.deepEqual([e.recommend().objective, e.recommend().why], [story, 'You last did Storytelling yesterday.']);
  clock.t += 3 * DAY;                                                // Friday; pitching first again
  practise(e, clock, { objective: pitch });
  assert.equal(e.recommend().why, 'You have not done Storytelling since Monday.');
  // Coaching off, or nothing active: no recommendation.
  e.objectives.pause(story, null);
  e.objectives.pause(pitch, null);
  assert.equal(e.recommend(), null);
  assert.deepEqual(e.session.start({}), { ok: false, reason: 'no_objective' });
  assert.deepEqual(e.session.start({ objective: story }), { ok: false, reason: 'paused' });
  assert.equal(e.view.growth('2026-12').recommend, null);
});

test('a conversation of N turns stores no words beyond the one evidence quote, and no line Nūs said in role', (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock);                                                // baseline
  const said = (i) => 'we help small shops price faster then zulumarker' + i + ' quebecmarker' + i + ' and more words after it';
  const out = practise(e, clock, { minutes: 10, words: said, reply: { ...REPLY, evidence: 'we help small shops price faster' } });
  assert.equal(out.ended.credit, 'full');
  const s = store.read().sessions.at(-1);
  assert.equal(s.shape, 'conversation');
  assert.equal(s.turns, 8, 'ten minutes is eight exchanges');
  const text = both(store);
  for (let i = 0; i < 8; i++) assert.ok(!text.includes('zulumarker' + i) && !text.includes('quebecmarker' + i), 'turn ' + i + ' words kept');
  assert.ok(!text.includes('Purple elephants') && !text.includes('giraffe'), 'a line the model wrote in role was kept');
  assert.equal(s.rounds.at(-1).feedback.evidence, 'we help small shops price faster');
  // Each step stores the scene's set question, never the model's wording.
  const scene = scenarios.byId(s.scenario);
  const subj = scenarios.subject(store.read().skills.speaking.objectives[0]);
  const allowed = new Set([scenarios.fill(scene.opener, subj), ...scene.followups.map((q) => scenarios.fill(q, subj))]);
  for (const r of s.rounds) assert.ok(allowed.has(r.prompt), 'stored prompt ' + r.prompt);
  assert.equal(e.session.state(), null, 'the session and its words are gone');
});

test('the turn flow: opener, reply, set question as fallback, nothing heard, wrap up, and the last turn by time', (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock);
  const s = e.session.start({ minutes: 3 });
  assert.equal(s.phase, 'intro');
  assert.equal(s.shape, 'conversation');
  assert.equal(s.request.kind, 'opener');
  assert.deepEqual(Object.keys(s.turnRules), ['minSpeechSec', 'quietSec', 'capSec', 'hintSec', 'nothingSec']);
  assert.equal(s.turnRules.quietSec, 2.2, 'a back-and-forth turn ends on a short pause');
  assert.deepEqual(Object.keys(s.turnRules), ['minSpeechSec', 'quietSec', 'capSec', 'hintSec', 'nothingSec']);
  // The opener call failed: the set opener, and the card says so once.
  const scene = scenarios.byId(s.scenario.id);
  const subj = scenarios.subject(store.read().skills.speaking.objectives[0]);
  const open = e.session.reply(null);
  assert.deepEqual([open.say, open.fallback, open.firstFallback, open.phase, open.turn, open.of], [[scenarios.fill(scene.opener, subj)], true, true, 'listening', 1, 3]);
  assert.equal(e.session.state().noAi, true);
  // Nothing said: the turn does not count.
  clock.t += 40000;
  assert.deepEqual(e.session.turnDone({ measures: M(0.4), words: '' }), { next: 'nothing', request: null });
  assert.equal(e.session.retryTurn().phase, 'listening');
  assert.equal(store.read().sessions.at(-1).rounds.length, 0);
  clock.t += 30000;
  const r1 = e.session.turnDone({ measures: M(30), words: WORDS });
  assert.equal(r1.next, 'reply');
  assert.equal(e.session.state().phase, 'thinking');
  assert.match(r1.request.user, /They said: so we help small shops/);
  // A reply that echoes their words is refused: the set question, no second notice.
  const echo = e.session.reply({ react: 'Ok.', ask: 'So we help small shops price faster and that is the whole idea?' });
  assert.deepEqual([echo.say, echo.fallback, echo.firstFallback], [[scenarios.setQuestion(scene, 1, subj)], true, false]);
  // Done mid-conversation: the feedback comes now.
  clock.t += 20000;
  e.session.turnDone({ measures: M(20), words: WORDS });
  const w = e.session.wrapUp();
  assert.equal(w.next, 'feedback');
  assert.equal(w.request.timeoutMs, 8000);
  assert.equal(e.session.reply(LINE), null, 'a late reply after wrap-up is dropped');
  assert.equal(e.session.state().waitingFeedback, true);
  const fb = e.session.feedback(REPLY);
  assert.equal(fb.ended.credit, 'full');
  assert.deepEqual(fb.lines, ['You led with the point.', 'Measured: 26 words.', 'Try: Stop after one example.']);
  // Long turns: under 35 s left, the next step is the feedback even before the planned exchanges.
  const s2 = e.session.start({ minutes: 3 });
  e.session.reply(s2.request ? LINE : null);
  clock.t += 75000;
  assert.equal(e.session.turnDone({ measures: M(75), words: WORDS }).next, 'reply');
  e.session.reply(LINE);
  clock.t += 75000;
  assert.equal(e.session.turnDone({ measures: M(75), words: WORDS }).next, 'feedback');
  e.session.feedback(null);
  assert.equal(store.read().sessions.at(-1).turns, 2);
});

test('solo shape: one long turn, then one reaction and one question, then the answer and the feedback', (t) => {
  const { engine: e, clock } = rig(t);
  practise(e, clock);
  const s = e.session.start({ minutes: 3, context: { topic: 'my investor update', text: null } });
  assert.deepEqual([s.shape, s.of, s.seconds, s.request], ['solo', 2, 90, null]);
  assert.equal(e.session.reply(null).fallback, false, 'a solo opener is the set task, not a failed call');
  clock.t += 80000;
  const r = e.session.turnDone({ measures: M(80), words: WORDS });
  assert.equal(r.next, 'reply');
  assert.match(r.request.system, /React briefly to what they just said, then ask one follow-up question/);
  const back = e.session.reply({ react: 'That landed well.', ask: 'What would you cut?' });
  assert.deepEqual(back.say, ['That landed well.', 'What would you cut?']);
  clock.t += 20000;
  assert.equal(e.session.turnDone({ measures: M(20), words: WORDS }).next, 'feedback');
  assert.equal(e.session.feedback(REPLY).ended.credit, 'full');
});

test('Cancel during the feedback wait keeps the feedback: saved, shown, end cancel, credit as if done', (t) => {
  const { engine: e, clock, store } = rig(t);
  e.session.start({ minutes: 1 });
  e.session.reply(null);
  clock.t += 50000;
  const r = e.session.turnDone({ measures: M(50), words: WORDS });
  assert.equal(r.next, 'feedback');
  const out = e.session.feedback({ ...REPLY, tag: 'too_long' }, { how: 'cancel', ms: 2500 });
  assert.deepEqual([out.ended.end, out.ended.credit, out.ended.saved], ['cancel', 'full', true]);
  assert.equal(out.lines[0], 'You led with the point.');
  const st = store.read();
  const s = st.sessions[0];
  assert.deepEqual([s.end, s.credit, s.rounds[0].feedback.source, s.diag.fb, s.diag.fbMs], ['cancel', 'full', 'ai', 'ai', 2500]);
  assert.equal(st.notes.length, 1, 'its note is written too');
  assert.equal(st.skills.speaking.objectives[0].baseline, s.id);
  // Nothing came in time: end('cancel') as round 1 (partial at 30 s or more).
  e.session.start({ minutes: 1 });
  e.session.reply(LINE);
  clock.t += 40000;
  e.session.turnDone({ measures: M(40), words: WORDS });
  assert.equal(e.session.end('cancel').credit, 'partial');
});

test('diag numbers ride on the session and view.growth().last reads them', (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock);
  const s = e.session.start({ minutes: 3 });
  e.session.reply(LINE, { ms: 900 });
  clock.t += 30000;
  e.session.turnDone({ measures: M(30), words: WORDS, pieces: 4, audioSec: 31.2 });
  e.session.reply(LINE, { ms: 1800 });
  clock.t += 40000;
  e.session.turnDone({ measures: M(40), words: WORDS, pieces: 6, audioSec: 41.9 });
  e.session.wrapUp();
  e.session.feedback(REPLY, { ms: 2000 });
  const row = store.read().sessions.find((x) => x.id === s.id);
  assert.deepEqual(row.diag, { pieces: 10, audioSec: 73.1, replies: 2, replyMsMax: 1800, fb: 'ai', fbMs: 2000 });
  assert.deepEqual(e.view.growth('2026-12').last, { day: '2026-12-07', audioSec: 73.1, pieces: 10, turns: 2, fb: 'ai', fbMs: 2000, fail: null });
  const day = e.view.day('2026-12-07').sessions.find((x) => x.id === s.id);
  assert.deepEqual([day.objectiveLabel, day.scenario, day.turns], ['Pitching', scenarios.byId(row.scenario).role, 2]);
});

test('one budget across objectives; the offer names the recommended one and the active ones', (t) => {
  const { engine: e, clock } = rig(t);
  const story = e.objectives.add({ kind: 'storytelling' }).id;
  const ivw = e.objectives.add({ kind: 'interviews' }).id;
  e.objectives.pause(ivw, '2026-12-20');
  const a = e.offer.consider('morning', { personHere: true });
  assert.equal(a.offer.objective.label, 'Pitching');
  assert.deepEqual(a.offer.objectives.map((o) => o.id), [e.objectives.list()[0].id, story]);
  e.offer.shown(a.offer.id);
  e.offer.answer(a.offer.id, 'later', { upMs: 5000 });
  clock.t += 50 * MIN;
  const b = e.offer.consider('work', { activeMin: 130, personHere: true });
  e.offer.shown(b.offer.id);
  e.offer.answer(b.offer.id, 'later', { upMs: 5000 });
  clock.t += 50 * MIN;
  assert.equal(e.offer.consider('work', { activeMin: 130, personHere: true }).why, 'budget');
});

test('a paused objective comes back on its day; the calendar filters by objective', (t) => {
  const { engine: e, clock, store } = rig(t);
  const pitch = e.objectives.list()[0].id;
  const story = e.objectives.add({ kind: 'storytelling' }).id;
  practise(e, clock, { objective: pitch });
  practise(e, clock, { objective: story });
  practise(e, clock, { objective: story });
  e.objectives.pause(story, '2026-12-09');
  const all = e.view.growth({ month: '2026-12' });
  const d7 = all.month.days.find((d) => d.day === '2026-12-07');
  assert.deepEqual([d7.practice, d7.byObjective], [3, { [pitch]: 1, [story]: 2 }]);
  const only = e.view.growth({ month: '2026-12', objective: story });
  assert.equal(only.month.days.find((d) => d.day === '2026-12-07').practice, 2);
  assert.equal(only.totals.sessions, 3, 'totals stay for everything');
  assert.equal(all.month.days.find((d) => d.day === '2026-12-09').upcoming, true, 'its return day is marked');
  clock.t = Date.UTC(2026, 11, 9, 9);
  e.offer.consider('morning', { personHere: true });                // any tick ends a pause that has come
  const o = store.read().skills.speaking.objectives.find((x) => x.id === story);
  assert.deepEqual([o.status, o.pausedUntil], ['active', null]);
  assert.ok(store.read().changes.some((l) => l.kind === 'objective_resumed' && l.by === 'expiry' && l.objective === story));
});

test('set-up card: kinds and own words make objectives, the first the primary; remember lists each', (t) => {
  const { engine: e } = rig(t, { setup: false });
  const out = e.setup({ minutes: 5, kinds: ['interviews', 'storytelling', 'nope'], text: 'Speak up in class' });
  assert.equal(out.objectives.length, 3);
  const list = e.objectives.list();
  assert.deepEqual(list.map((o) => [o.kind, o.primary]), [['interviews', true], ['storytelling', false], ['custom', false]]);
  const lines = e.view.remember();
  assert.ok(lines[0].startsWith('Your main objective: Interviews.'));
  assert.ok(lines.some((l) => l.startsWith('Also: "Speak up in class".')));
  // deleteNote('goal', id) blanks that objective's own words only.
  assert.equal(e.memory.deleteNote('goal', list[2].id), true);
  assert.ok(!JSON.stringify(e.objectives.list()).includes('Speak up in class'));
});

test('v1 file through the engine: his objective, his sessions, and practice goes on where it was', (t) => {
  const v1 = freshState();
  const st = JSON.parse(JSON.stringify(v1));
  st.v = 1;
  const sp = st.skills.speaking;
  delete sp.objectives; delete sp.prefs.voice; delete sp.prefs.caption;
  Object.assign(sp, { on: true, since: Date.UTC(2026, 11, 6, 9), goal: { text: 'Pitching', at: Date.UTC(2026, 11, 6, 9) }, baseline: 's1' });
  const m = { speakSec: 58, pauses: 3, pauseSec: 2.5, longestPause: 1.2, words: 130, pace: 120, fillers: 0, quality: 'ok' };
  const fb = { source: 'ai', well: 'Good.', evidence: null, try: 'Stop after one example.', met: 'partly', applied: null, tag: null };
  const row = (id, day, at, kind) => ({ id, skill: 'speaking', day, at, tz: 0, start: 'manual', plan: 3, rounds: [{ exercise: 'explain', kind, focus: 'point', level: 1, prompt: 'In about 60 seconds, explain it.', context: false, heard: 'all', measures: m, feedback: fb }], end: 'done', fail: 'none', credit: 'full', useful: null, why: null, cost: 'low', sec: 70 });
  st.sessions = [row('s1', '2026-12-06', Date.UTC(2026, 11, 6, 9, 5), 'baseline'), row('s2', '2026-12-06', Date.UTC(2026, 11, 6, 15), 'one_point')];
  st.plan = { speaking: { next: null, revisit: [], reassessDue: '2026-12-13' } };
  const { engine: e, clock, store } = rig(t, { setup: false, file: (dir) => { const f = path.join(dir, 'growth.json'); fs.writeFileSync(f, JSON.stringify(st)); return f; } });
  const [o] = e.objectives.list();
  assert.deepEqual([o.id, o.label, o.primary], ['o1', 'Pitching', true]);
  assert.deepEqual(e.view.day('2026-12-06').sessions.map((x) => [x.id, x.objectiveLabel, x.turns]), [['s1', 'Pitching', 1], ['s2', 'Pitching', 1]]);
  assert.equal(e.view.growth('2026-12').totals.sessions, 2);
  const s = e.session.start({ minutes: 1 });
  assert.equal(s.kind, 'scenario', 'his baseline is kept, so no second one');
  assert.equal(scenarios.byId(s.scenario.id).kind, 'pitching');
  e.session.end('cancel');
  practise(e, clock);
  assert.ok(store.read().sessions.every((x) => x.objective === 'o1'));
  assert.equal(e.recommend().objective, 'o1');
});

test('one longer turn of speaking waits 4 s on a pause; a turn of a back-and-forth keeps 2.2 s', (t) => {
  const { engine: e, clock } = rig(t);
  const first = e.session.start({ minutes: 3 });
  assert.equal(first.shape, 'solo', 'the first practice of an objective is one solo turn');
  e.session.reply(null);
  assert.equal(e.session.state().turnRules.quietSec, 4);
  assert.equal(e.session.state().turnRules.minSpeechSec, 1.5, 'the rest of the rules are the same');
  e.session.wrapUp && e.session.cancel ? e.session.cancel() : null;
});

test('a back-and-forth with every turn answered counts in full, however short the answers; a solo turn still needs 30 s', (t) => {
  // A speech model is on this computer, so an answer needs words written down.
  const { engine: e, clock, store } = rig(t, { caps: { canHoldFeeds: true, hasSpeech: true } });
  practise(e, clock, { speak: 8 });                                  // the solo starting point, 8 s spoken
  assert.equal(store.read().sessions.at(-1).credit, 'none', 'a short solo turn is not a practice yet');
  practise(e, clock);                                                // the starting point, done properly
  assert.equal(store.read().sessions.at(-1).credit, 'full');
  clock.t += 24 * 3600 * 1000;
  practise(e, clock, { minutes: 3, speak: 8 });                      // three answers of 8 s each
  const s = store.read().sessions.at(-1);
  assert.equal(s.rounds.length >= 2, true, 'a back-and-forth of several turns');
  assert.equal(s.credit, 'full', '24 s spoken over every planned turn is a finished practice');
  // Three turns of 6 s of sound with nothing written down (a hum, music) are not answers.
  clock.t += 24 * 3600 * 1000;
  practise(e, clock, { minutes: 3, speak: 6, words: '' });
  const hum = store.read().sessions.at(-1);
  assert.equal(hum.rounds.length, 3);
  assert.equal(hum.credit, 'none', '18 s of sound with no words is not a finished practice');
});

// ---- deleting leaves nothing behind -----------------------------------------------

const P = require('../src/growth/prefs');
const filesIn = (store) => { const dir = path.dirname(store.file); return fs.readdirSync(dir).map((name) => [name, fs.readFileSync(path.join(dir, name), 'utf8')]); };

test('removing an objective in the person\'s own words leaves none of them in any growth file, renamed or not', (t) => {
  const { engine: e, clock, store } = rig(t);
  const id = e.objectives.add({ kind: 'custom', text: 'Talk to Kestrelwood about the quarry' }).id;
  practise(e, clock, { objective: id });
  // A spoken pause writes copies of the objective; an earlier build wrote plain names.
  store.update((d) => { P.apply(d, { kind: 'change', setting: 'objective_pause', value: { id } }, { now: clock.t, tz: 0 }); });
  store.update((d) => { d.changes.push({ id: 'old1', at: clock.t, day: '2026-12-07', kind: 'objective_added', from: null, to: 'Talk to Kestrelwood about the quarry', by: 'you', temp: false, until: null, active: true, major: true, objective: id, label: 'Talk to Kestrelwood about the quarry' }); });
  assert.equal(e.objectives.edit(id, { text: 'Call Brannigan about the quarry' }), true);
  assert.match(both(store), /Kestrelwood/);
  assert.match(both(store), /Brannigan/);
  assert.equal(e.objectives.remove(id), true);
  for (const [name, text] of filesIn(store)) for (const w of ['Kestrelwood', 'Brannigan', 'quarry']) assert.ok(!text.includes(w), name + ' still has ' + w);
  const o = store.read().skills.speaking.objectives.find((x) => x.id === id);
  assert.deepEqual([o.status, o.text], ['removed', 'Your own objective']);
  const rows = e.view.growth('2026-12').changes.filter((l) => /^objective_/.test(l.kind));
  assert.ok(rows.some((l) => l.text === 'Removed: an objective'));
  assert.ok(!JSON.stringify(rows).includes('[object Object]'));
  // A kind's own label is not personal: removing Pitching keeps its name in the history.
  e.objectives.add({ kind: 'storytelling' });
  e.objectives.remove(e.objectives.list().find((x) => x.kind === 'pitching').id);
  assert.ok(e.view.growth('2026-12').changes.some((l) => l.text === 'Removed: Pitching'));
  assert.doesNotMatch(both(store), /Pitch my startup/, 'its own words go, the label stays');
});

// A version 1 file with words in it, as a round 1 build wrote it.
function v1Marked(dir) {
  const st = JSON.parse(JSON.stringify(freshState()));
  st.v = 1;
  const sp = st.skills.speaking;
  delete sp.objectives; delete sp.prefs.voice; delete sp.prefs.caption;
  Object.assign(sp, { on: true, since: Date.UTC(2026, 11, 6, 9), goal: { text: 'Pitch Kestrel Robotics to Sequoia', at: Date.UTC(2026, 11, 6, 9) }, topic: 'the arm demo', baseline: 's1' });
  const m = { speakSec: 58, pauses: 3, pauseSec: 2.5, longestPause: 1.2, words: 130, pace: 120, fillers: 0, quality: 'ok' };
  const fb = { source: 'ai', well: 'Good.', evidence: null, try: 'Stop after one example.', met: 'partly', applied: null, tag: 'too_long' };
  const row = (id, at, kind) => ({ id, skill: 'speaking', day: '2026-12-06', at, tz: 0, start: 'manual', plan: 3, rounds: [{ exercise: 'explain', kind, focus: 'point', level: 1, prompt: 'In about 60 seconds, explain Kestrel Robotics.', context: false, heard: 'all', measures: m, feedback: fb }], end: 'done', fail: 'none', credit: 'full', useful: null, why: null, cost: 'low', sec: 70 });
  st.sessions = [row('s1', Date.UTC(2026, 11, 6, 9, 5), 'baseline'), row('s2', Date.UTC(2026, 11, 6, 15), 'one_point')];
  st.notes = [{ id: 'n1', kind: 'difficulty', tag: 'too_long', text: 'Answers run longer than they need to.', source: 'nus', evidence: ['s1'], seen: 1, first: 1, last: 1, status: 'active' }];
  st.plan = { speaking: { next: null, revisit: [], reassessDue: null } };
  st.changes = [{ id: 'c1', at: Date.UTC(2026, 11, 6, 9), day: '2026-12-06', kind: 'goal', from: null, to: 'Pitch Kestrel Robotics to Sequoia', by: 'you', temp: false, until: null, active: true, major: true }];
  const file = path.join(dir, 'growth.json');
  fs.writeFileSync(file, JSON.stringify(st));
  return file;
}

test('the kept version 1 file goes with the first deletion of any kind, and stays through ordinary changes', (t) => {
  const cases = {
    goal: (e) => e.memory.deleteNote('goal'),
    topic: (e) => e.memory.deleteNote('topic'),
    reset: (e) => e.memory.reset(),
    session: (e) => e.memory.deleteSession('s2'),
    note: (e) => e.memory.correctNote('n1'),
    objective: (e) => e.objectives.remove('o1'),
  };
  for (const [name, act] of Object.entries(cases)) {
    const { engine: e, store } = rig(t, { setup: false, file: v1Marked });
    store.read();
    const kept = store.upgradeCopy;
    assert.ok(fs.existsSync(kept), name + ': kept after the upgrade');
    e.memory.setOn(false); e.memory.setOn(true);
    e.objectives.add({ kind: 'storytelling' });
    assert.ok(fs.existsSync(kept), name + ': an ordinary change keeps it');
    assert.ok(act(e), name + ' did something');
    assert.equal(fs.existsSync(kept), false, name + ': the copy went in the same step');
    if (name === 'goal') for (const [file, text] of filesIn(store)) assert.ok(!text.includes('Kestrel'), file + ' still names the goal');
  }
});

test('forgetting the main objective\'s own words blanks the copies in every line about it, page and voice alike', (t) => {
  const { engine: e, clock, store } = rig(t, { setup: false });
  e.setup({ kinds: ['interviews'], text: 'Speak up at Thornfield seminars' });
  const [ivw, own] = e.objectives.list();
  store.update((d) => { P.apply(d, { kind: 'change', setting: 'objective_primary', value: { id: own.id } }, { now: clock.t, tz: 0 }); });
  clock.t += 1000;
  store.update((d) => { P.apply(d, { kind: 'change', setting: 'objective_primary', value: { id: ivw.id } }, { now: clock.t, tz: 0 }); });
  clock.t += 1000;
  assert.equal(e.objectives.setPrimary(own.id), true);
  assert.match(both(store), /Thornfield/);
  assert.equal(e.memory.deleteNote('goal'), true);
  assert.doesNotMatch(both(store), /Thornfield/);
  assert.equal(e.objectives.list().find((o) => o.id === own.id).label, 'Your own objective');
});

test('one history: Change back works on changes made on the page, and spoken changes are named', (t) => {
  const { engine: e, clock, store } = rig(t);
  const story = e.objectives.add({ kind: 'storytelling' }).id;
  clock.t += 5 * MIN;
  assert.equal(e.objectives.pause(story, null), true);
  clock.t += 5 * MIN;                                                // past the one-minute undo: a new line
  const pause = store.read().changes.find((l) => l.kind === 'objective_paused');
  const back = store.update((d) => P.undo(d, pause.id, clock.t, { tz: 0 }));
  assert.match(back.say, /^Changed back. Storytelling is as it was./);
  assert.equal(e.objectives.list().find((o) => o.id === story).status, 'active');
  // Undo of an add made on the page, within the minute: it goes.
  const conv = e.objectives.add({ kind: 'conversation' }).id;
  const added = store.read().changes.find((l) => l.kind === 'objective_added' && l.objective === conv);
  assert.equal(store.update((d) => P.undo(d, added.id, clock.t + 1000, { tz: 0 })).say, 'Undone.');
  assert.ok(!e.objectives.list().some((o) => o.id === conv));
  // Spoken changes read with their names, never as an object.
  store.update((d) => { P.apply(d, { kind: 'change', setting: 'objective_add', value: { id: null, kind: 'interviews', label: 'Interviews' } }, { now: clock.t, tz: 0 }); });
  const mine = e.objectives.add({ kind: 'custom', text: 'Lead the robotics team' }).id;
  store.update((d) => { P.apply(d, { kind: 'change', setting: 'objective_edit', value: { id: mine }, text: 'Lead the chess club' }, { now: clock.t, tz: 0 }); });
  const rows = e.view.growth('2026-12').changes;
  assert.ok(rows.some((l) => l.text === 'Added: Interviews'));
  assert.ok(rows.some((l) => l.text === 'Edited to: Lead the chess club'));
  assert.ok(!JSON.stringify(rows).includes('[object Object]'));
  // A spoken resume settles the page's pause line.
  e.objectives.pause(story, null);
  store.update((d) => { P.apply(d, { kind: 'change', setting: 'objective_resume', value: { id: story } }, { now: clock.t, tz: 0 }); });
  const lines = store.read().changes.filter((l) => l.kind === 'objective_paused' && l.objective === story);
  assert.ok(lines.length && lines.every((l) => !l.active), 'the page\'s pause lines are no longer current');
});
