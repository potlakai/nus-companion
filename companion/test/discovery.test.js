'use strict';
// Helping people find what they can change, without nagging (0.1.43, coach-prefs): one tip a day,
// twice at most, never after used or dismissed, none after "Not today", none while paused, none in a
// session, none with tips off, and nothing listed that this version and platform cannot do.
const test = require('node:test');
const assert = require('node:assert/strict');
const D = require('../src/discovery');
const P = require('../src/growth/prefs');
const { FEATURES } = require('../src/self-manual');

const NOW = Date.UTC(2026, 11, 7, 20, 0); // Mon Dec 7 2026, 3 pm New York
const TZ = -300;
const DAY = 86400000;
const WIN = { platform: 'win32', canHoldFeeds: true, hasMic: true, hasSpeech: true, canSeeFront: true };
const MAC = { platform: 'darwin', canHoldFeeds: false, hasMic: true, hasSpeech: true, canSeeFront: false };
const fresh = () => ({ skills: { speaking: { on: true, prefs: { pauseUntil: null } } }, sessions: [], offers: [], discovery: { tipsOff: false, caps: {} }, open: { session: null, trade: null } });
const pick = (s, moment, o = {}) => D.pick(s, moment, { caps: WIN, flags: {}, now: NOW, tz: TZ, ...o });

test('one tip a day, each at most twice, never again once used or dismissed', () => {
  const s = fresh();
  const t1 = pick(s, 'after_session');
  assert.equal(t1.capId, 'coach_length');
  assert.ok(t1.line && t1.examples.length >= 1);
  // pick never marks; the host marks once the card is really on screen.
  assert.deepEqual(s.discovery.caps, {});
  D.mark(s, t1.capId, 'shown', NOW);
  assert.equal(pick(s, 'after_session'), null, 'second tip the same day');
  assert.equal(pick(s, 'after_feedback'), null, 'any moment, same day');
  // Next day: the same tip may come a second time.
  assert.equal(pick(s, 'after_session', { now: NOW + DAY }).capId, 'coach_length');
  D.mark(s, 'coach_length', 'shown', NOW + DAY);
  // Third day: it has been shown twice, so the next one comes instead.
  assert.equal(pick(s, 'after_session', { now: NOW + 2 * DAY }).capId, 'coach_frequency');
  D.mark(s, 'coach_frequency', 'dismissed', NOW + 2 * DAY);
  assert.equal(pick(s, 'after_session', { now: NOW + 3 * DAY }).capId, 'coach_focus');
  // Using a capability by talking stops its tip for good.
  const d = fresh();
  P.apply(d, P.parse('make my practice 5 minutes', { now: NOW, tz: TZ }), { now: NOW, tz: TZ });
  assert.equal(d.discovery.caps.coach_length.usedAt, NOW);
  assert.equal(pick(d, 'after_session').capId, 'coach_frequency');
  D.mark(d, 'coach_focus', 'used', NOW);
  D.mark(d, 'coach_topic', 'off', NOW);
  D.mark(d, 'coach_frequency', 'dismissed', NOW);
  assert.equal(pick(d, 'after_session').capId, 'coach_objectives', 'round 2: more than one objective comes next');
  D.mark(d, 'coach_objectives', 'dismissed', NOW);
  D.mark(d, 'coach_recommend', 'dismissed', NOW);
  assert.equal(pick(d, 'after_session'), null, 'nothing left for this moment');
});

test('the day is local: a tip at 11 pm and one at 1 am are two days', () => {
  const s = fresh();
  const elevenPm = Date.UTC(2026, 11, 8, 4, 0); // Mon 11 pm New York
  D.mark(s, 'coach_length', 'shown', elevenPm);
  assert.equal(pick(s, 'after_session', { now: elevenPm + 30 * 60000 }), null);
  assert.ok(pick(s, 'after_session', { now: elevenPm + 2 * 3600000 }));
});

test('no tip after "Not today", while paused, in a session, in a busy moment, or with tips off', () => {
  assert.equal(pick(fresh(), 'after_session', { declinedToday: true }), null);
  const said = fresh(); said.offers.push({ id: 'o1', at: NOW - 3600000, hour: 14, cue: 'work', minutes: 3, answer: 'not_today', upMs: 4000 });
  assert.equal(pick(said, 'after_session'), null, 'read from the offers too');
  assert.ok(pick(said, 'after_session', { now: NOW + DAY }), 'the next day is fine');
  const yesterday = fresh(); yesterday.offers.push({ id: 'o1', at: NOW - DAY, answer: 'not_today' });
  assert.ok(pick(yesterday, 'after_session'));
  assert.equal(pick(fresh(), 'after_session', { paused: true }), null);
  const paused = fresh(); paused.skills.speaking.prefs.pauseUntil = '2026-12-11';
  assert.equal(pick(paused, 'after_session'), null, 'read from the prefs too');
  assert.ok(pick(paused, 'after_session', { now: Date.UTC(2026, 11, 11, 15, 0) }), 'back on the day offers are back');
  assert.equal(pick(fresh(), 'after_feedback', { inSession: true }), null);
  const open = fresh(); open.open.session = 's1';
  assert.equal(pick(open, 'after_feedback'), null);
  assert.equal(pick(fresh(), 'after_session', { busy: true }), null);
  const off = fresh(); off.discovery.tipsOff = true;
  assert.equal(pick(off, 'after_session'), null);
  // Saying "turn off practice tips" switches them all off.
  const d = fresh();
  P.apply(d, P.parse('turn off practice tips', { now: NOW, tz: TZ }), { now: NOW, tz: TZ });
  assert.equal(pick(d, 'after_session'), null);
  assert.equal(pick(fresh(), 'not_a_moment'), null);
});

test('the bad-time tip rides on an offer card only after three "Not today" in a week', () => {
  const s = fresh();
  assert.equal(pick(s, 'on_offer').capId, 'coach_length', 'no refusals yet: not the bad-time tip');
  for (let i = 1; i <= 3; i++) s.offers.push({ id: 'o' + i, at: NOW - i * DAY, answer: 'not_today' });
  const t = pick(s, 'on_offer');
  assert.equal(t.capId, 'coach_window');
  assert.match(t.line, /bad time/);
  // Refusals older than a week do not count.
  const old = fresh();
  for (let i = 8; i <= 10; i++) old.offers.push({ id: 'o' + i, at: NOW - i * DAY, answer: 'not_today' });
  assert.notEqual(pick(old, 'on_offer').capId, 'coach_window');
});

test('"see everything in My growth" waits for five sessions with credit', () => {
  const s = fresh();
  s.sessions = [1, 2, 3, 4].map((i) => ({ id: 's' + i, credit: 'full' })).concat([{ id: 's5', credit: 'none' }]);
  assert.equal(pick(s, 'after_sessions_5'), null);
  s.sessions.push({ id: 's6', credit: 'partial' });
  assert.equal(pick(s, 'after_sessions_5').capId, 'coach_progress');
});

test('offer tips are not shown when offers are switched off, and nothing coach when coaching is off', () => {
  assert.equal(pick(fresh(), 'on_offer', { flags: { coach_offers: false } }), null);
  assert.equal(pick(fresh(), 'after_session', { flags: { coach: false } }), null);
  const s = fresh();
  assert.equal(pick(s, 'after_criticism', { flags: { coach_offers: false } }).capId, 'coach_tone');
});

test('list: only what this version and this platform really do', () => {
  const win = D.list({ caps: WIN, flags: { hands: true } }).map((e) => e.id);
  assert.ok(win.includes('hands') && win.includes('dictation') && win.includes('focus_guard'));
  const mac = D.list({ caps: MAC, flags: { hands: true } }).map((e) => e.id);
  for (const id of ['hands', 'dictation', 'focus_guard']) assert.ok(!mac.includes(id), 'mac lists ' + id);
  assert.ok(!D.list({ caps: WIN, flags: { hands: false } }).some((e) => e.id === 'hands'), 'Hands switched off');
  assert.ok(!D.list({ caps: {}, flags: {} }).some((e) => e.id === 'dictation'), 'unknown platform');
  assert.ok(!D.list({ caps: WIN, flags: { diary: false } }).some((e) => e.id === 'recall'));
  // Coaching off: no coach entries; offers off: no offer settings.
  assert.ok(!D.list({ caps: WIN, flags: { coach: false } }).some((e) => e.area === 'coach'));
  const noOffers = D.list({ caps: WIN, flags: { coach_offers: false }, area: 'coach' }).map((e) => e.id);
  for (const id of ['coach_pause', 'coach_window', 'coach_frequency', 'coach_cues']) assert.ok(!noOffers.includes(id), id);
  assert.ok(noOffers.includes('coach_length'));
  // No mic: practice cannot start, so it is not offered.
  assert.ok(!D.list({ caps: { ...WIN, hasMic: false }, area: 'coach' }).some((e) => e.id === 'coach_start'));
  // "What can I change?" is the coach area only; each entry has words to say.
  const change = D.list({ caps: WIN, area: 'coach' });
  assert.ok(change.length >= 10 && change.every((e) => e.area === 'coach' && e.title));
  // An entry whose check throws is treated as unsupported, not listed.
  assert.ok(D.list({ caps: null, flags: null }).length > 0);
});

test('every general entry is a feature the app ships (self-manual FEATURES)', () => {
  const shipped = new Set(FEATURES.map((f) => f.id));
  for (const e of D.registry.filter((x) => x.area === 'general')) assert.ok(shipped.has(e.id), e.id + ' is not in self-manual.js');
});

test('every coach example phrase works: it passes the gate with no card up and parses to the right thing', () => {
  const want = {
    coach_start: ['session'], coach_length: ['change:minutes'], coach_pause: ['change:pause'], coach_window: ['change:window'],
    coach_frequency: ['change:frequency'], coach_cues: ['change:cues'], coach_focus: ['change:focus'], coach_topic: ['change:topic', 'session'],
    coach_tone: ['change:tone'], coach_memory: ['question', 'forget'], coach_why: ['question'], coach_progress: ['question'],
    coach_objectives: ['change:objective_add', 'change:objective_primary'], coach_recommend: ['question'], coach_voice: ['change:voice', 'change:caption'],
  };
  for (const e of D.registry.filter((x) => x.area === 'coach')) {
    assert.ok(want[e.id], 'no expectation for ' + e.id);
    for (const ex of e.examples) {
      assert.equal(P.gate(ex, { now: NOW, tz: TZ }), true, 'gate: ' + ex);
      const r = P.parse(ex, { now: NOW, tz: TZ });
      const got = r.kind === 'change' ? 'change:' + r.setting : r.kind;
      assert.ok(want[e.id].includes(got), ex + ' -> ' + got);
    }
  }
});

test('mark: records shown, used, dismissed, interested, off; ignores unknown ids', () => {
  const d = {};
  assert.equal(D.mark(d, 'coach_tone', 'shown', NOW), true);
  assert.equal(D.mark(d, 'coach_tone', 'interested', NOW), true);
  assert.equal(D.mark(d, 'coach_tone', 'used', NOW + 5), true);
  assert.equal(D.mark(d, 'coach_tone', 'used', NOW + 9), true);
  assert.equal(D.mark(d, 'coach_tone', 'dismissed', NOW + 7), true);
  assert.deepEqual(d.discovery.caps.coach_tone, { shown: [NOW], usedAt: NOW + 5, dismissedAt: NOW + 7, interested: true, off: false });
  assert.equal(D.mark(d, 'made_up', 'shown', NOW), false);
  assert.equal(D.mark(d, 'coach_tone', 'loved', NOW), false);
  assert.equal(D.mark(null, 'coach_tone', 'shown', NOW), false);
  for (let i = 0; i < 20; i++) D.mark(d, 'coach_tone', 'shown', NOW + i);
  assert.equal(d.discovery.caps.coach_tone.shown.length, 10, 'kept short');
});

test('copy: plain and short, no em dashes, no game words, no praise', () => {
  for (const e of D.registry) {
    for (const s of [e.title, e.line, ...e.examples]) {
      assert.ok(!/[—–]/.test(s), s);
      assert.ok(!/\b(?:xp|streak|level up|points|badge|unlock|awesome|amazing)\b/i.test(s), s);
      assert.ok(s.length <= 90, s);
    }
    assert.ok(e.examples.length <= 3);
  }
  const ids = D.registry.map((e) => e.id);
  assert.equal(new Set(ids).size, ids.length, 'ids are unique');
  for (const order of Object.values(D.MOMENTS)) for (const id of order) assert.ok(ids.includes(id), id);
});
