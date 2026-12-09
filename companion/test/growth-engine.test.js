// The growth engine: one daily offer budget across all cues and every rule
// around it, the session from start to its one final write, credit, recovery,
// and the speaking rules as they land in the file.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createGrowthStore } = require('../src/growth/store');
const { createEngine } = require('../src/growth/engine');

const MIN = 60000;
const WORDS = 'so we help small shops price faster and that is the whole idea';
const REPLY = { well: 'You led with the point.', evidence: 'we help small shops price faster', try: 'Stop after one example.', met: 'yes', applied: 'yes', tag: 'too_long' };
const M = (speakSec, extra = {}) => ({ speakSec, pauses: 2, pauseSec: 2, longestPause: 1, quality: 'ok', ...extra });
const WORK = { activeMin: 130, personHere: true };
const DRIFT = { feedInFront: true, personHere: true, feeds: ['Instagram'] };

function rig(t, { tz = 0, caps = { canHoldFeeds: true, hasMic: true, hasSpeech: true }, on = true, at = Date.UTC(2026, 11, 7, 9), ...rest } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-engine-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'growth.json');
  const clock = { t: at };
  const now = () => clock.t;
  const store = createGrowthStore({ file, now });
  let n = 0;
  const make = (extra = {}) => createEngine({ store, now, tz, caps, newId: () => 'id' + (++n), ...rest, ...extra });
  const engine = make();
  if (on) engine.setup({ goal: 'Explain my startup clearly in investor meetings' });
  return { dir, file, clock, store, engine, make };
}
// Show an offer and answer it.
function offerAnd(e, cue, ctx, said, opts = {}) {
  const r = e.offer.consider(cue, ctx);
  if (!r.show) return r;
  e.offer.shown(r.offer.id);
  if (said) e.offer.answer(r.offer.id, said, { upMs: 5000, ...opts });
  return r;
}
// The model's line in role, as the reply call returns it.
const LINE = { react: 'That is a bold claim.', ask: 'Who pays for it today?' };
// A whole session in the v2 flow (start, reply, turnDone..., feedback);
// returns the feedback() result. Round 1 called roundDone and feedback per
// round; the turns now go through turnDone and reply, one feedback at the end.
function practise(e, clock, { minutes = 3, speak = 45, reply = REPLY, line = LINE, start = 'manual', words = WORDS, context = null, objective = null } = {}) {
  const s = e.session.start({ start, minutes, context, objective });
  assert.ok(s.ok, 'start ' + JSON.stringify(s));
  e.session.reply(s.request ? line : null);
  for (let i = 0; i < 20; i++) {
    clock.t += speak * 1000;
    const r = e.session.turnDone({ measures: M(speak), words });
    assert.ok(r && r.next !== 'nothing', 'turn ' + JSON.stringify(r));
    clock.t += 2000;
    if (r.next === 'feedback') return e.session.feedback(r.request ? (typeof reply === 'function' ? reply(r.request) : reply) : null);
    e.session.reply(r.request ? line : null);
  }
  throw Error('practise: never reached feedback');
}
// Start, and hear the opener (the model's line when a request came back).
function begin(e, opts = {}) { const s = e.session.start(opts); if (s.ok) e.session.reply(s.request ? LINE : null); return s; }
// One turn of `speak` seconds.
function talk(e, clock, speak, extra = {}) { clock.t += speak * 1000; return e.session.turnDone({ measures: M(speak), words: WORDS, ...extra }); }

// ---- offers ---------------------------------------------------------------------

test('one budget of two shown offers across all three cues; the morning line counts', (t) => {
  const { engine: e, clock } = rig(t);
  assert.ok(offerAnd(e, 'morning', { personHere: true }, 'later').show);
  clock.t += 50 * MIN;
  assert.ok(offerAnd(e, 'work', WORK, 'later').show);
  clock.t += 50 * MIN;
  assert.deepEqual(e.offer.consider('drift', DRIFT), { show: false, why: 'budget' });
  assert.deepEqual(e.offer.consider('work', WORK), { show: false, why: 'budget' });
});

test('Later on the first offer: one retry of that cue after 45 minutes; on the second, Later ends the day', (t) => {
  const { engine: e, clock } = rig(t);
  offerAnd(e, 'work', WORK, 'later');
  clock.t += 30 * MIN;
  assert.equal(e.offer.consider('work', WORK).why, 'gap');
  clock.t += 16 * MIN;
  const retry = offerAnd(e, 'work', WORK, 'later');
  assert.ok(retry.show, 'retry allowed');
  clock.t += 60 * MIN;
  assert.equal(e.offer.consider('work', WORK).why, 'budget');
  assert.equal(e.offer.consider('morning', { personHere: true }).why, 'budget');
});

test('each cue at most once a day unless the first was Later', (t) => {
  const { engine: e, clock } = rig(t);
  offerAnd(e, 'work', WORK, 'start');
  e.session.end('cancel');
  clock.t += 50 * MIN;
  assert.equal(e.offer.consider('work', WORK).why, 'cue_used');
});

test('Not today: no more offers today from any cue; back the next day', (t) => {
  const { engine: e, clock } = rig(t);
  offerAnd(e, 'drift', DRIFT, 'not_today');
  clock.t += 2 * 60 * MIN;
  assert.equal(e.offer.consider('work', WORK).why, 'not_today');
  assert.equal(e.offer.consider('morning', { personHere: true }).why, 'not_today');
  clock.t += 24 * 60 * MIN;
  assert.equal(e.offer.consider('work', WORK).show, true);
});

test('after a practice with credit: no offers today unless more than one a day; the morning line never', (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock);
  clock.t += 60 * MIN;
  assert.equal(e.offer.consider('work', WORK).why, 'practised');
  store.update((d) => { d.skills.speaking.prefs.moreThanOne = true; });
  assert.equal(e.offer.consider('work', WORK).show, true);
  assert.equal(e.offer.consider('morning', { personHere: true }).why, 'practised');
});

test('the two gaps: 45 minutes between coach offers, 20 from any other nudge; others wait 20 too', (t) => {
  const { engine: e, clock } = rig(t);
  const r = offerAnd(e, 'morning', { personHere: true }, null);
  const shownAt = clock.t;
  assert.equal(e.offer.blocksOthersUntil(), shownAt + 20 * MIN);
  e.offer.answer(r.offer.id, 'later', { upMs: 4000 });
  assert.equal(e.offer.blocksOthersUntil(), shownAt + 20 * MIN);
  clock.t += 44 * MIN;
  assert.equal(e.offer.consider('work', WORK).why, 'gap');
  clock.t += 2 * MIN;
  assert.equal(e.offer.consider('work', { ...WORK, lastOtherNudgeAt: clock.t - 19 * MIN }).why, 'other_nudge');
  assert.equal(e.offer.consider('work', { ...WORK, lastOtherNudgeAt: clock.t - 21 * MIN }).show, true);
});

test('displaced under 10 seconds costs nothing; 10 seconds or more costs budget; never a no', (t) => {
  const { engine: e, clock, store } = rig(t);
  const a = offerAnd(e, 'work', WORK, 'displaced', { upMs: 4000 });
  assert.ok(a.show);
  // Cheap: no gap, same cue again, budget untouched.
  assert.equal(e.offer.consider('work', WORK).show, true);
  offerAnd(e, 'work', WORK, 'displaced', { upMs: 12000 });
  clock.t += 46 * MIN;
  offerAnd(e, 'morning', { personHere: true }, 'later');
  clock.t += 46 * MIN;
  assert.equal(e.offer.consider('drift', DRIFT).why, 'budget');
  const answers = store.read().offers.map((o) => o.answer);
  assert.deepEqual(answers, ['displaced', 'displaced', 'later']);
  assert.ok(!answers.includes('ignored'));
});

test('ignored needs the full 45 seconds with the person there; timeout means the same', (t) => {
  const { engine: e, clock, store } = rig(t);
  const a = offerAnd(e, 'work', WORK, null);
  assert.deepEqual(e.offer.answer(a.offer.id, 'timeout', { upMs: 45000 }), { answer: 'ignored' });
  clock.t += 24 * 60 * MIN;
  const b = offerAnd(e, 'work', WORK, null);
  assert.deepEqual(e.offer.answer(b.offer.id, 'ignored', { upMs: 30000 }), { answer: 'displaced' });
  clock.t += 24 * 60 * MIN;
  const c = offerAnd(e, 'work', WORK, null);
  assert.deepEqual(e.offer.answer(c.offer.id, 'ignored', { upMs: 50000, personHere: false }), { answer: 'displaced' });
  assert.deepEqual(store.read().offers.map((o) => o.answer), ['ignored', 'displaced', 'displaced']);
  // A second answer to the same offer changes nothing.
  assert.equal(e.offer.answer(c.offer.id, 'start').already, true);
});

test('back-off: two ignored in a row is quiet for the day', (t) => {
  const { engine: e, clock } = rig(t);
  offerAnd(e, 'work', WORK, 'ignored', { upMs: 45000 });
  clock.t += 46 * MIN;
  offerAnd(e, 'morning', { personHere: true }, 'ignored', { upMs: 45000 });
  clock.t += 46 * MIN;
  assert.equal(e.offer.consider('drift', DRIFT).why, 'quiet');
});

test('an hour of day with 3 refusals and no starts is skipped', (t) => {
  const { engine: e, clock } = rig(t, { at: Date.UTC(2026, 11, 1, 10, 5) });
  for (let i = 0; i < 3; i++) { offerAnd(e, 'work', WORK, i % 2 ? 'not_today' : 'ignored', { upMs: 45000 }); clock.t += 24 * 60 * MIN; }
  assert.equal(e.offer.consider('work', WORK).why, 'hour');
  clock.t += 60 * MIN;
  assert.equal(e.offer.consider('work', WORK).show, true);
});

test('a start in that hour keeps it open', (t) => {
  const { engine: e, clock } = rig(t, { at: Date.UTC(2026, 11, 1, 10, 5) });
  offerAnd(e, 'work', WORK, 'start'); e.session.end('cancel');
  clock.t += 24 * 60 * MIN;
  for (let i = 0; i < 3; i++) { offerAnd(e, 'work', WORK, 'not_today'); clock.t += 24 * 60 * MIN; }
  assert.equal(e.offer.consider('work', WORK).show, true);
});

test('pause: no offer until the day it ends; expiry runs first when injected; starting by hand works', (t) => {
  const calls = [];
  // Like prefs.expire: idempotent, ends the pause only on its day.
  const prefs = { expire(d, now) {
    const p = d.skills.speaking.prefs;
    if (p.pauseUntil && new Date(now).toISOString().slice(0, 10) >= p.pauseUntil) { calls.push(now); p.pauseUntil = null; }
  } };
  const { engine: e, clock, store } = rig(t, { prefs });
  store.update((d) => { d.skills.speaking.prefs.pauseUntil = '2026-12-09'; });
  const bytes = fs.readFileSync(store.file, 'utf8');
  assert.equal(e.offer.consider('work', WORK).why, 'paused');
  assert.equal(calls.length, 0);
  assert.equal(fs.readFileSync(store.file, 'utf8'), bytes, 'nothing ended, nothing written');
  assert.ok(e.session.start({ minutes: 1 }).ok);
  e.session.end('cancel');
  clock.t += 2 * 24 * 60 * MIN;
  assert.equal(e.offer.consider('work', WORK).show, true);
  assert.ok(calls.length >= 1, 'expiry ran (once on a trial copy, once for real)');
  assert.equal(store.read().skills.speaking.prefs.pauseUntil, null);
});

test('window: only after, only before, and across midnight; in the person\'s own time zone', (t) => {
  const { engine: e, clock, store } = rig(t, { tz: -300, at: Date.UTC(2026, 11, 7, 15) }); // 10:00 in New York
  store.update((d) => { d.skills.speaking.prefs.window = { from: '16:00', to: null }; });
  assert.equal(e.offer.consider('work', WORK).why, 'window');
  clock.t = Date.UTC(2026, 11, 7, 22); // 17:00 local
  assert.equal(e.offer.consider('work', WORK).show, true);
  store.update((d) => { d.skills.speaking.prefs.window = { from: null, to: '12:00' }; });
  assert.equal(e.offer.consider('work', WORK).why, 'window');
  store.update((d) => { d.skills.speaking.prefs.window = { from: '22:00', to: '02:00' }; });
  clock.t = Date.UTC(2026, 11, 8, 4); // 23:00 local
  assert.equal(e.offer.consider('work', WORK).show, true);
});

test('each cue has its own switch; coaching off means no offer; manual start needs coaching on', (t) => {
  const { engine: e, store } = rig(t);
  for (const cue of ['work', 'drift', 'morning']) {
    store.update((d) => { d.skills.speaking.prefs.cues = { work: true, drift: true, morning: true, [cue]: false }; });
    const ctx = cue === 'work' ? WORK : cue === 'drift' ? DRIFT : { personHere: true };
    assert.equal(e.offer.consider(cue, ctx).why, 'cue_off', cue);
  }
  store.update((d) => { d.skills.speaking.prefs.cues = { work: false, drift: false, morning: false }; });
  assert.ok(e.session.start({}).ok, 'only when I ask: starting by hand still works');
  e.session.end('cancel');
  e.memory.setOn(false);
  store.update((d) => { d.skills.speaking.prefs.cues = { work: true, drift: true, morning: true }; });
  assert.equal(e.offer.consider('work', WORK).why, 'off');
  assert.deepEqual(e.session.start({}), { ok: false, reason: 'off' });
});

test('drift: never with the person\'s own guard, never without canHoldFeeds; the offer names the trade', (t) => {
  const { engine: e } = rig(t);
  assert.equal(e.offer.consider('drift', { ...DRIFT, ownGuard: true }).why, 'own_guard');
  const r = e.offer.consider('drift', DRIFT);
  assert.deepEqual(r.offer.trade, { feeds: ['Instagram'], minutes: 5, closesTab: true });
  assert.equal(r.offer.line, 'Three minutes of practice before Instagram?');
  const { engine: noGuard } = rig(t, { caps: { canHoldFeeds: false } });
  assert.equal(noGuard.offer.consider('drift', DRIFT).why, 'no_trade');
});

test('long stretch needs two hours of active time; busy, away and a running session block', (t) => {
  const { engine: e } = rig(t);
  assert.equal(e.offer.consider('work', { activeMin: 90, personHere: true }).why, 'not_long');
  assert.equal(e.offer.consider('work', { ...WORK, busy: true }).why, 'busy');
  assert.equal(e.offer.consider('work', { ...WORK, personHere: false }).why, 'away');
  e.session.start({});
  assert.equal(e.offer.consider('work', WORK).why, 'session');
  const r = rig(t).engine.offer.consider('work', WORK);
  assert.equal(r.offer.line, 'You have been at it for a while. Three minutes of speaking practice?');
  assert.deepEqual(r.offer.lengths, [1, 3, 5, 10]);
});

// ---- the session ------------------------------------------------------------------

test('the planned turns by length; the baseline is one 60 second turn', (t) => {
  const { engine: e, clock } = rig(t);
  const first = e.session.start({ minutes: 3 });
  assert.equal(first.kind, 'baseline');
  assert.equal(first.of, 1);
  assert.equal(first.seconds, 60);
  assert.equal(first.request, null, 'a solo opener needs no model call');
  e.session.end('cancel');
  const { engine: e2, clock: c2 } = rig(t);
  practise(e2, c2, { minutes: 3 });
  // Round 2: a conversation has 1, 3, 5 or 8 exchanges by length; a solo scene 2 (1 at one minute).
  const EXCH = { 1: 1, 3: 3, 5: 5, 10: 8 };
  for (const min of [1, 3, 5, 10]) {
    const s = e2.session.start({ minutes: min });
    assert.equal(s.of, s.shape === 'solo' ? (min <= 1 ? 1 : 2) : EXCH[min], 'minutes ' + min + ' ' + s.shape);
    assert.equal(s.endsAt, c2.t + min * MIN);
    e2.session.end('cancel');
  }
  void clock;
});

test('credit: full when the planned turns finish', (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock); // baseline
  const out = practise(e, clock, { minutes: 3 });
  assert.equal(out.ended.credit, 'full');
  assert.equal(out.ended.end, 'done');
  const s = store.read().sessions.at(-1);
  // Round 2: three exchanges in three minutes (round 1 had two rounds, the second 'again').
  assert.equal(s.rounds.length, 3);
  assert.equal(s.turns, 3);
  assert.equal(s.rounds[1].kind, 'turn');
  assert.equal(s.shape, 'conversation');
  assert.equal(store.read().open.session, null);
});

test('every end path and its credit', (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock); // baseline out of the way
  // Round 2: "after the first feedback" is now "after the first exchange" (one feedback comes at the end).
  const one = (how, speak, opts = {}, exchange = false) => {
    begin(e, { minutes: 5 });
    if (speak) { talk(e, clock, speak); if (exchange) e.session.reply(LINE); }
    return e.session.end(how, opts);
  };
  assert.equal(one('done', 40, {}, true).credit, 'full', 'Done after an exchange');
  assert.equal(one('done', 40).credit, 'partial', 'Done before any exchange, 30 s spoken');
  assert.equal(one('early', 20).credit, 'none');
  assert.equal(one('cancel', 35).credit, 'partial');
  assert.equal(one('cancel', 0).credit, 'none');
  const cut = one('interrupted', 10, { fail: 'mic', partial: { measures: M(25) } });
  assert.equal(cut.credit, 'partial');
  assert.equal(cut.fail, 'mic');
  const failed = one('fail', 5, { fail: 'speech' });
  assert.equal(failed.credit, 'none');
  const rows = store.read().sessions.slice(1);
  assert.deepEqual(rows.map((s) => s.end), ['done', 'done', 'early', 'cancel', 'cancel', 'interrupted', 'fail']);
  assert.equal(rows[5].rounds.at(-1).cut, true);
  assert.equal(store.read().open.session, null);
});

test('one id, one final write: a second end writes nothing', (t) => {
  const { engine: e, clock, file } = rig(t);
  begin(e, { minutes: 3 });
  talk(e, clock, 40);
  const first = e.session.end('cancel');
  const bytes = fs.readFileSync(file, 'utf8');
  clock.t += 5000;
  const again = e.session.end('done');
  assert.equal(again.already, true);
  assert.equal(again.credit, first.credit);
  assert.equal(fs.readFileSync(file, 'utf8'), bytes);
  assert.equal(e.session.recover().crashed.length, 0);
  assert.equal(fs.readFileSync(file, 'utf8'), bytes);
});

test('recovery: an open session closes as crash, an open trade is cleared, a card left up is displaced', (t) => {
  const { engine: e, clock, store, make } = rig(t);
  practise(e, clock);
  clock.t += 24 * 60 * MIN;
  const r = e.offer.consider('drift', DRIFT);
  e.offer.shown(r.offer.id);
  e.offer.answer(r.offer.id, 'start');
  const s = begin(e, { start: 'drift', minutes: 3, feeds: ['Instagram'] });
  assert.deepEqual(s.trade.feeds, ['Instagram']);
  assert.equal(s.trade.minutes, 5);
  assert.ok(store.read().open.trade.until > clock.t);
  talk(e, clock, 40);
  // The app dies here. Next launch:
  const next = make();
  const out = next.session.recover();
  assert.deepEqual(out.crashed, [{ id: s.id, credit: 'partial' }]);
  assert.equal(out.tradeCleared, true);
  const st = store.read();
  assert.equal(st.open.session, null);
  assert.equal(st.open.trade, null);
  assert.equal(st.sessions.find((x) => x.id === s.id).end, 'crash');
  // A card that was up when it died.
  const { engine: e3, make: make3, store: store3 } = rig(t);
  const o = e3.offer.consider('work', WORK);
  e3.offer.shown(o.offer.id);
  assert.equal(make3().session.recover().offers, 1);
  assert.equal(store3.read().offers[0].answer, 'displaced');
});

test('a crash with under 30 seconds spoken is no credit', (t) => {
  const { engine: e, clock, make } = rig(t);
  begin(e, {});
  talk(e, clock, 10);
  assert.equal(make().session.recover().crashed[0].credit, 'none');
});

test('Give it back frees the feeds at once; the session goes on; the end frees them too', (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock);
  const s = e.session.start({ start: 'drift', minutes: 3 });
  assert.ok(s.trade);
  assert.equal(e.session.state().tradeOn, true);
  assert.equal(e.session.giveBack(), true);
  assert.equal(store.read().open.trade, null);
  assert.equal(e.session.state().tradeOn, false);
  assert.equal(e.session.end('cancel').freed, false);
  e.session.start({ start: 'drift', minutes: 3 });
  assert.equal(e.session.end('cancel').freed, true);
  // No trade without canHoldFeeds.
  const { engine: noGuard, clock: c2 } = rig(t, { caps: { canHoldFeeds: false } });
  practise(noGuard, c2);
  assert.equal(noGuard.session.start({ start: 'drift' }).trade, null);
});

test('pause and resume leave the gap out of the clock and the session length', (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock);
  const s = begin(e, { minutes: 3 });
  const ends = s.endsAt;
  clock.t += 20000;
  assert.equal(e.session.pause(), true);
  assert.equal(e.session.state().paused, true);
  clock.t += 30000;
  assert.equal(e.session.state().endsAt, ends + 30000);
  e.session.resume();
  clock.t += 25000;
  assert.equal(e.session.state().endsAt, ends + 30000);
  e.session.turnDone({ measures: M(40), words: WORDS });
  e.session.end('cancel');
  assert.equal(store.read().sessions.at(-1).sec, 45);
});

test('part heard: under half means no AI feedback and nothing the model says counts', (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock);
  const notes = store.read().notes.length;
  begin(e, { minutes: 1 });
  assert.deepEqual(talk(e, clock, 40, { heard: 'part', heardFraction: 0.4 }), { next: 'feedback', request: null });
  const out = e.session.feedback({ ...REPLY, tag: 'rushed' });
  assert.equal(out.lines[0], 'Only part of that was heard, so no AI feedback this time.');
  const s = store.read().sessions.at(-1);
  assert.equal(s.rounds[0].heard, 'part');
  assert.equal(s.rounds[0].feedback.source, 'local');
  assert.equal(store.read().notes.length, notes);
  // More than half: the prompt is told part was not heard.
  begin(e, { minutes: 1 });
  const r = talk(e, clock, 40, { heard: 'part', heardFraction: 0.7 });
  assert.match(r.request.user, /Part of this round was not heard/);
  e.session.end('cancel');
});

test('failed or missing AI feedback writes no note, no tag, no level change, and still counts', (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock);
  const before = store.read();
  const out = practise(e, clock, { minutes: 3, reply: null });
  assert.equal(out.ended.credit, 'full');
  // Round 2: the count is the whole conversation (three turns of 13 words).
  assert.deepEqual(out.lines, ['Measured: 39 words.', 'No AI feedback this time.']);
  const after = store.read();
  assert.equal(after.notes.length, before.notes.length);
  assert.deepEqual(after.skills.speaking.level, before.skills.speaking.level);
  const rounds = after.sessions.at(-1).rounds;
  assert.equal(rounds.at(-1).feedback.source, 'local');
  assert.ok(rounds.every((r) => r.feedback.source !== 'ai' && r.feedback.tag === null));
  // An unparseable reply is the same as none.
  const junk = practise(e, clock, { minutes: 1, reply: 'I think it was great!' });
  assert.equal(store.read().sessions.at(-1).rounds[0].feedback.source, 'local');
  assert.equal(junk.ended.credit, 'full');
});

test('the words are used once and never kept; only the checked quote stays', (t) => {
  const { engine: e, clock, file } = rig(t);
  const marker = 'zebra canary marker phrase';
  practise(e, clock, { words: 'we help small shops price faster ' + marker + ' at the end' });
  const text = fs.readFileSync(file, 'utf8');
  assert.ok(!text.includes(marker));
  assert.ok(text.includes('we help small shops price faster'));
  assert.equal(typeof JSON.parse(text).sessions[0].rounds[0].measures.words, 'number');
});

test('"Was that useful?" on the first three sessions, then one in five', (t) => {
  const { engine: e, clock } = rig(t);
  const asks = [];
  for (let i = 1; i <= 11; i++) { asks.push(practise(e, clock, { minutes: 1 }).ask); clock.t += 60 * MIN; }
  assert.deepEqual(asks.map((a, i) => (a ? i + 1 : null)).filter(Boolean), [1, 2, 3, 5, 10]);
  assert.equal(e.session.useful('no-such-session', 'no', 'generic'), false);
});

test('useful and its chip are stored on the session, as fixed words', (t) => {
  const { engine: e, clock, store } = rig(t);
  const out = practise(e, clock);
  assert.equal(e.session.useful(out.ended.id, 'no', 'misheard'), true);
  const s = store.read().sessions.at(-1);
  assert.equal(s.useful, 'no');
  assert.equal(s.why, 'misheard');
  e.session.useful(out.ended.id, 'no', 'some free text');
  assert.equal(store.read().sessions.at(-1).why, null);
});

// ---- speaking through the engine ------------------------------------------------------

test('the baseline sets skill.baseline and points the focus by its tag', (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock, { reply: { ...REPLY, tag: 'no_example' } });
  const st = store.read();
  const o = st.skills.speaking.objectives[0];
  assert.equal(o.baseline, st.sessions[0].id);
  assert.equal(st.skills.speaking.baseline, st.sessions[0].id, 'the v1 copy follows the primary');
  assert.equal(o.focus, 'story');
  assert.equal(st.skills.speaking.focus, 'story');
  assert.ok(st.changes.some((l) => l.kind === 'focus' && l.by === 'nus' && l.session === st.sessions[0].id && l.objective === o.id));
  // Round 2: the plan is per objective.
  assert.equal(st.plan[o.id].reassessDue, '2026-12-14');
});

test('a cancelled baseline with nothing said is not the baseline', (t) => {
  const { engine: e, store } = rig(t);
  e.session.start({});
  e.session.end('cancel');
  assert.equal(store.read().skills.speaking.baseline, null);
  assert.equal(e.session.start({}).kind, 'baseline');
});

test('the ladder moves up after 2 of the last 3 met, with an objective_met change', (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock, { reply: { ...REPLY, tag: null } }); // baseline, focus stays 'point'
  practise(e, clock, { minutes: 1, reply: { ...REPLY, met: 'yes' } });
  assert.equal(store.read().skills.speaking.level.point, 1);
  practise(e, clock, { minutes: 1, reply: { ...REPLY, met: 'no' } });
  assert.equal(store.read().skills.speaking.level.point, 1);
  practise(e, clock, { minutes: 1, reply: { ...REPLY, met: 'yes' } });
  const st = store.read();
  assert.equal(st.skills.speaking.level.point, 2);
  const line = st.changes.find((l) => l.kind === 'objective_met');
  assert.deepEqual([line.from, line.to, line.by, line.area], [1, 2, 'nus', 'point']);
});

test("the last thing to try is the next round's check, and applied is stored", (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock, { reply: { ...REPLY, try: 'Start with the point.' } });
  begin(e, { minutes: 1 });
  assert.equal(e.session.state().check, 'Start with the point.');
  const r = talk(e, clock, 40);
  assert.match(r.request.user, /Check \(the last thing to try\): Start with the point\./);
  const out = e.session.feedback({ ...REPLY, well: null, applied: 'yes' });
  // No praise line from the model: the record of applying the check stands in, and only because it is there.
  assert.equal(out.lines[0], 'You did what we tried last time.');
  assert.equal(store.read().sessions.at(-1).rounds[0].feedback.applied, 'yes');
});

test('no exercise repeats within three sessions', (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock, { reply: { ...REPLY, tag: null, met: 'partly' } });
  for (let i = 0; i < 4; i++) { practise(e, clock, { minutes: 1, reply: { ...REPLY, tag: null, met: 'partly' } }); clock.t += 30 * MIN; }
  const ex = store.read().sessions.slice(1).map((s) => s.rounds[0].exercise);
  for (let i = 1; i < ex.length; i++) assert.ok(!ex.slice(Math.max(0, i - 3), i).includes(ex[i]), ex.join(','));
});

test('reassessment after five sessions repeats the baseline prompt word for word', (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock);
  for (let i = 0; i < 5; i++) practise(e, clock, { minutes: 1, reply: { ...REPLY, tag: null, met: 'partly' } });
  const s = e.session.start({});
  assert.equal(s.kind, 'reassess');
  assert.equal(s.prompt, store.read().sessions[0].rounds[0].prompt);
});

test('a tag becomes a note, seen again it gains evidence, and a revisit is planned for the next day', (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock, { reply: { ...REPLY, tag: 'too_long' } });
  let st = store.read();
  const oid = st.skills.speaking.objectives[0].id;
  assert.equal(st.notes.length, 1);
  assert.equal(st.notes[0].text, 'Answers run longer than they need to.');
  assert.equal(st.notes[0].objective, oid);
  assert.equal(st.plan[oid].revisit[0].due, '2026-12-08');
  practise(e, clock, { minutes: 1, reply: { ...REPLY, tag: 'too_long' } });
  st = store.read();
  assert.equal(st.notes[0].evidence.length, 2);
  clock.t += 24 * 60 * MIN;
  const s = e.session.start({ minutes: 1 });
  assert.equal(s.kind, 'revisit');
  e.session.end('cancel');
});

test('a note goes stale after three sessions without it; a corrected note is never used again', (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock, { reply: { ...REPLY, tag: 'rushed' } });
  for (let i = 0; i < 3; i++) practise(e, clock, { minutes: 1, reply: { ...REPLY, tag: null, met: 'partly' } });
  assert.equal(store.read().notes[0].status, 'stale');
  practise(e, clock, { minutes: 1, reply: { ...REPLY, tag: 'rushed' } });
  assert.equal(store.read().notes[0].status, 'active');
  e.memory.correctNote(store.read().notes[0].id);
  practise(e, clock, { minutes: 1, reply: { ...REPLY, tag: 'rushed' } });
  const n = store.read().notes[0];
  assert.equal(n.status, 'corrected');
  begin(e, { minutes: 1 });
  const r = talk(e, clock, 40);
  assert.ok(!r.request.user.includes(n.text));
  e.session.end('cancel');
});

test('context exercise: pasted text goes into the feedback request once and is never stored', (t) => {
  const { engine: e, clock, file, store } = rig(t);
  practise(e, clock);
  const pasted = 'CONFIDENTIAL quarterly figures: revenue grew 40 percent on the new pricing page.';
  const s = begin(e, { minutes: 3, context: { topic: 'practice my investor update', text: pasted } });
  assert.equal(s.prompt, 'Practice your investor update, using what you pasted.');
  assert.equal(s.shape, 'solo');
  // Round 2: one feedback at the end, so the material rides on that request (not the reply in between).
  const r1 = talk(e, clock, 45);
  assert.equal(r1.next, 'reply');
  assert.ok(!r1.request.user.includes('CONFIDENTIAL'));
  e.session.reply(LINE);
  const r2 = talk(e, clock, 40);
  assert.equal(r2.next, 'feedback');
  assert.ok(r2.request.user.includes('CONFIDENTIAL quarterly figures'));
  e.session.feedback(REPLY);
  const text = fs.readFileSync(file, 'utf8') + fs.readFileSync(store.lastGood, 'utf8');
  assert.ok(!text.includes('CONFIDENTIAL'));
  assert.ok(!text.includes('quarterly'));
  assert.equal(store.read().sessions.at(-1).rounds[0].context, true);
});

test('an injected tip rides on the session result and the offer, and is marked shown', (t) => {
  const marks = [];
  const seenTz = [];
  const discovery = {
    // Like the real pick: nothing while a session is open in the state it is given.
    pick: (state, moment, opts) => (seenTz.push(opts.tz), state.open.session ? null : moment === 'after_session' || moment === 'on_offer' ? { capId: 'coach.length', line: 'You can change the length.', examples: ['Make sessions 3 minutes'] } : null),
    mark: (d, capId, what, at) => { marks.push([capId, what, typeof at]); d.discovery.caps[capId] = { shown: [at] }; },
    list: () => [{ id: 'coach.length', title: 'How long a session is', examples: ['Make sessions 3 minutes'], supported: () => true }],
  };
  const { engine: e, clock } = rig(t, { discovery });
  const out = practise(e, clock);
  assert.equal(out.tip.capId, 'coach.length');
  clock.t += 24 * 60 * MIN;
  const r = e.offer.consider('work', WORK);
  assert.equal(r.offer.tip.capId, 'coach.length');
  e.offer.shown(r.offer.id);
  assert.deepEqual(marks, [['coach.length', 'shown', 'number'], ['coach.length', 'shown', 'number']]);
  assert.ok(seenTz.length && seenTz.every((z) => z === 0), 'pick gets the engine zone');
});

// ---- Fix round 1 ------------------------------------------------------------------

const readBoth = (store) => fs.readFileSync(store.file, 'utf8') + (fs.existsSync(store.lastGood) ? fs.readFileSync(store.lastGood, 'utf8') : '');

test('B1: a silent session gets no credit, and Done after a silent round is not full', (t) => {
  const { engine: e, clock } = rig(t);
  const s = begin(e, { minutes: 1 });
  // Round 2: a turn with no speech does not count; the host offers Try again or End.
  assert.deepEqual(talk(e, clock, 0, { words: '' }), { next: 'nothing', request: null });
  assert.equal(e.session.retryTurn().phase, 'listening');
  const out = e.session.end('early');
  assert.equal(out.credit, 'none');
  assert.equal(e.view.growth().totals.sessions, 0);
  assert.equal(e.view.day('2026-12-07').sessions[0].id, s.id, 'kept and listed, not counted');
  // After a real baseline: a 3-minute session with 2 s said and no words, an exchange, then Done.
  practise(e, clock, { speak: 50 });
  clock.t += 24 * 60 * MIN;
  begin(e, { minutes: 3 });
  const r = talk(e, clock, 2, { words: '' });
  assert.deepEqual(r, { next: 'reply', request: null }, 'nothing usable to send');
  assert.equal(e.session.reply(null).fallback, false, 'no call was made, so no fallback notice');
  assert.equal(e.session.end('done').credit, 'none');
});

test('B1: a real session still gets full credit', (t) => {
  const { engine: e, clock } = rig(t);
  assert.equal(practise(e, clock, { minutes: 1, speak: 40 }).ended.credit, 'full');
});

test('B2 + S9: editing the goal keeps the old value; deleting it blanks every goal line and the prompts, in both files', (t) => {
  const { engine: e, clock, store } = rig(t);
  practise(e, clock, { speak: 50 });  // the baseline prompt names "your startup"
  assert.match(readBoth(store), /your startup/);
  e.setup({ goal: 'Pitch my bakery to investors' });
  const edit = store.read().changes.filter((l) => l.kind === 'goal');
  assert.equal(edit[1].from, 'Explain my startup clearly in investor meetings', 'an edit keeps the old goal');
  assert.equal(e.memory.deleteNote('goal'), true);
  const after = store.read();
  for (const l of after.changes.filter((x) => x.kind === 'goal')) {
    for (const f of ['from', 'to']) assert.ok(l[f] === null || l[f] === 'removed', f + ' ' + l[f]);
  }
  const text = readBoth(store);
  assert.doesNotMatch(text, /startup|bakery/i);
  const prompt = after.sessions[0].rounds[0].prompt;
  assert.match(prompt, /something you work on/);
});

test('B2: deleting the goal calls changes.scrubKind when injected', (t) => {
  const calls = [];
  const changes = { scrubKind: (d, kinds) => { calls.push(kinds); for (const l of d.changes) if (kinds.includes(l.kind)) { l.from = l.from === null ? null : 'removed'; l.to = 'removed'; } } };
  const { engine: e, store } = rig(t, { changes });
  e.memory.deleteNote('goal');
  assert.deepEqual(calls, [['goal']]);
  assert.doesNotMatch(readBoth(store), /startup/);
});

test('S3: two offers considered before either is shown: the second shown() is refused', (t) => {
  const { engine: e, clock, store } = rig(t);
  offerAnd(e, 'work', WORK, 'later');
  clock.t += 46 * MIN;
  const a = e.offer.consider('morning', { personHere: true });
  const b = e.offer.consider('work', WORK);
  assert.ok(a.show && b.show);
  assert.equal(e.offer.shown(a.offer.id), true);
  assert.equal(e.offer.shown(b.offer.id), false);
  assert.equal(store.read().offers.length, 2);
});

test('S4: an offer row unanswered for over 2 minutes counts as displaced and blocks nothing', (t) => {
  const { engine: e, clock, store } = rig(t);
  const r = e.offer.consider('morning', { personHere: true });
  e.offer.shown(r.offer.id);
  clock.t += 60000;
  assert.equal(e.offer.consider('work', WORK).why, 'showing');
  clock.t += 3 * 60 * MIN;
  assert.equal(e.offer.consider('work', WORK).show, true);
  const row = store.read().offers.find((o) => o.id === r.offer.id);
  assert.equal(row.answer, 'displaced');
  assert.ok(row.upMs >= 2 * MIN);
});

test('S6: a session can always end; a failed final write says saved: false', (t) => {
  const { store, clock } = rig(t, { on: false });
  let fail = false;
  const shaky = { read: () => store.read(), status: () => store.status(), update: (fn) => { if (fail) { const x = Error('disk full'); x.code = 'ENOSPC'; throw x; } return store.update(fn); } };
  let n = 0;
  const e = createEngine({ store: shaky, now: () => clock.t, tz: 0, caps: { canHoldFeeds: true }, newId: () => 'x' + (++n) });
  e.setup({ goal: 'Explain my startup' });
  e.session.start({ start: 'drift', minutes: 3 });
  clock.t += 30000;
  fail = true;
  assert.equal(e.session.giveBack(), true);
  const out = e.session.end('cancel');
  assert.equal(out.saved, false);
  assert.equal(e.session.state(), null);
  fail = false;
  assert.ok(e.session.start({ minutes: 3 }).ok, 'a new session starts after the failed end');
});

test('S7: view.day lists every ended session, credit none included; totals count only credit', (t) => {
  const { engine: e, clock } = rig(t);
  practise(e, clock, { speak: 50 });
  clock.t += 60 * MIN;
  const s = begin(e, { minutes: 3 });
  talk(e, clock, 20);
  e.session.reply(LINE);
  e.session.end('cancel');
  const day = e.view.day('2026-12-07');
  const row = day.sessions.find((x) => x.id === s.id);
  assert.ok(row, 'listed');
  assert.equal(row.credit, 'none');
  assert.equal(e.view.growth().totals.sessions, 1);
  assert.equal(e.view.growth().month.days.find((d) => d.day === '2026-12-07').practice, 1);
});

test('M2: recovery charges a card left up for the time it was up', (t) => {
  const { engine: e, clock, store, make } = rig(t);
  const r = e.offer.consider('morning', { personHere: true });
  e.offer.shown(r.offer.id);
  clock.t += 40 * MIN;
  make().session.recover();
  const row = store.read().offers[0];
  assert.equal(row.answer, 'displaced');
  assert.equal(row.upMs, 40 * MIN);
});

test('M3: a clock that goes back mid-session stores no negative length', (t) => {
  const { engine: e, clock, store } = rig(t);
  e.session.start({ minutes: 3 });
  clock.t -= 3600 * 1000;
  e.session.end('cancel');
  assert.ok(store.read().sessions[0].sec >= 0);
});

test('M4: memory.deleteAll clears the running session, then the files', (t) => {
  const { engine: e, clock, store } = rig(t);
  begin(e, { minutes: 3 });
  clock.t += 30000;
  assert.equal(e.memory.deleteAll(), true);
  assert.equal(e.session.state(), null);
  assert.equal(e.session.turnDone({ measures: M(20), words: WORDS }), null);
  assert.equal(e.session.end('cancel'), null);
  assert.equal(fs.existsSync(store.file), false, 'end does not recreate the file');
  assert.equal(e.offer.consider('morning', { personHere: true }).why, 'off');
});

test('M5: consider says unrecognised when the file is not this format', (t) => {
  const { engine: e, store } = rig(t);
  fs.writeFileSync(store.file, 'garbage');
  assert.deepEqual(e.offer.consider('morning', { personHere: true }), { show: false, why: 'unrecognised' });
});

test('Whisper repeat: a sentence repeated back to back counts once; too many words a second is a failed transcript', (t) => {
  const { engine: e, clock, store } = rig(t);
  begin(e, { minutes: 1 });
  clock.t += 40000;
  const r = e.session.turnDone({ measures: M(30), words: 'We help small shops price faster. We help small shops price faster. We help small shops price faster.' });
  assert.ok(r.request && !/faster\.\s+We help/.test(r.request.user), 'the prompt gets the sentence once');
  assert.equal(store.read().sessions[0].rounds[0].measures.words, 6);
  e.session.feedback(null);

  practise(e, clock, { speak: 50 });
  clock.t += 24 * 60 * MIN;
  begin(e, { minutes: 3 });
  clock.t += 60000;
  const flood = Array.from({ length: 60 }, (_, i) => 'word' + i).join(' ');  // 60 words in 10 s
  assert.equal(e.session.turnDone({ measures: M(10), words: flood }).request, null, 'nothing from it is sent');
  const round = store.read().sessions.slice(-1)[0].rounds[0];
  assert.equal(round.heard, 'part');
  assert.equal(round.measures.words, null);
  assert.equal(round.measures.pace, null);
  assert.equal(e.session.wrapUp().request, null, 'no AI feedback on it');
  const out = e.session.feedback(REPLY);
  assert.equal(store.read().sessions.slice(-1)[0].rounds[0].feedback.evidence, null, 'no quote taken from it');
  assert.ok(out);
});

test('unpunctuated repeats collapse too, ordinary repeated words do not', () => {
  const { collapseRepeats } = require('../src/growth/engine');
  assert.equal(collapseRepeats('we help shops we help shops we help shops'), 'we help shops');
  assert.equal(collapseRepeats('Hello there. hello there! And then more.'), 'Hello there. And then more.');
  assert.equal(collapseRepeats('it is very very good'), 'it is very very good');
});
