// The speaking coach against everything else that can take the Knot (review B: "the missing
// behaviour table"). The real coach host over the real growth engine and the real pop-up budget
// (src/retention.js), with the functions that decide who may show lifted out of companion/index.js
// as they stand: rtFree, rtShow, rtEnd, coachGateFree, coachBusy, coachCue, rtTryCoach,
// rtTryCoachGreeting, coachAct, noteEngaged, maybeAskFeedback, fireReminder, dictStart, setCapturing
// and the plan nudge's "quiet" line. Nothing of Electron runs: the window, the clock, the timers
// and the idle reading are fakes.
//
//   other thing            while it is up       while a coach offer is up     20 min after an offer    over a practice
//   retention card         no coach offer       does not show, offer stays    waits                    does not show
//   greeting, left off     no coach line        does not show, offer stays    waits                    does not show
//   what is new            no coach offer       does not show, offer stays    shows (exempt)           does not show
//   plan nudge             no coach offer       quiet                         quiet                    quiet
//   feedback pop-up        (its own bubble)     not asked                     not asked                not asked
//   reminder               (their own)          shows, offer displaced        shows                    shows, practice goes on
//   tour                   no offer, no start   .                             .                        .
//   Hands                  no offer, no start   an ask displaces the offer    .                        ends it between rounds
//   dictation              no offer, no start   starts, offer displaced       .                        refused while recording
//   meeting                no offer, no start   .                             .                        refused while recording
//
// And the other way round: after any pop-up that is not the coach's, a coach offer waits 20 minutes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createGrowthStore } = require('../src/growth/store');
const { createEngine, OTHER_GAP_MS } = require('../src/growth/engine');
const prefs = require('../src/growth/prefs');
const changes = require('../src/growth/changes');
const discovery = require('../src/discovery');
const { createRetention, EXEMPT, DAILY } = require('../src/retention');
const { createCoachHost, COPY } = require('../src/coach/host');
const { createTrade } = require('../src/coach/trade');
const { FRAME_BYTES, FRAME_MS } = require('../src/coach/pieces');

const MIN = 60000;
const index = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8').replace(/\r\n/g, '\n');
function fn(name) {
  const m = new RegExp('\\n(?:async )?function ' + name + '\\([\\s\\S]*?\\n\\}\\n').exec(index);
  assert.ok(m, 'function ' + name + ' is in index.js');
  return m[0];
}
// Anything the lifted code names that the test does not give: a thing that can be called, read and
// awaited without effect. It is truthy, so every value a decision reads is given for real below.
const stub = () => new Proxy(function () {}, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : k === 'then' ? undefined : stub()), apply: () => stub() });
const NAMES = ['noteHook', 'rtFree', 'rtPersonHere', 'rtShow', 'rtEnd', 'coachBusy', 'coachGateFree', 'coachBlocksUntil', 'coachSpeaking', 'coachCue',
  'rtTryCoachGreeting', 'rtTryCoach', 'coachAct', 'noteEngaged', 'knotBusyWithSomething', 'maybeAskFeedback', 'fireReminder', 'dictStart', 'setCapturing'];
// The plan nudge's own "is the Knot quiet" line, word for word, as a function.
const QUIET_LINE = /\n    (const quiet = !win\.isVisible\(\)[^\n]+;)\n/.exec(index);
assert.ok(QUIET_LINE, 'the plan nudge still has its quiet line');
function lift(env) {
  const scope = new Proxy(env, { has: (t, k) => typeof k === 'string' && (k in t || !(k in globalThis)), get: (t, k) => (k === Symbol.unscopables ? undefined : k in t ? t[k] : stub()) });
  return new Function('env', 'with (env) {\n' + NAMES.map(fn).join('') + '\nfunction planQuiet() { ' + QUIET_LINE[1] + ' return quiet; }\nreturn { ' + NAMES.join(', ') + ', planQuiet };\n}')(scope);
}
function sound(ms, loud) {
  const buf = Buffer.alloc((ms / FRAME_MS) * FRAME_BYTES);
  if (loud) for (let i = 0; i < buf.length; i += 2) buf.writeInt16LE((i / 2) % 2 ? 3000 : -3000, i);
  return buf;
}
const settle = async (n = 40) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const REPLY = JSON.stringify({ well: 'You led with the point.', evidence: 'none', try: 'Stop after one example.', met: 'yes', applied: null, tag: 'too_long' });

function world(t, o = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-coach-table-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = { t: Date.UTC(2026, 11, 8, 15) };
  const now = () => clock.t;
  const growth = createGrowthStore({ file: path.join(dir, 'companion', 'growth.json'), now });
  const caps = { canSeeFront: true, canHoldFeeds: true, hasMic: true, hasSpeech: true, platform: 'win32' };
  const engine = createEngine({ store: growth, now, tz: 0, caps: () => caps, prefs, changes, discovery, flags: { trend: false } });
  const R = createRetention({ file: path.join(dir, 'retention.json'), now });
  const sent = [], rows = [], hookRows = [], hostTimers = [], appTimers = [], flashes = [], dismissed = [], logs = [];
  const settings = { proactive: true, coachInvited: true, morningGreeting: true, ...(o.settings || {}) };
  const idle = { sec: 0, state: 'active' };
  const fb = { due: 0 };
  class Clock extends Date { constructor(...a) { if (a.length) super(...a); else super(clock.t); } static now() { return clock.t; } }
  const send = (channel, payload) => sent.push({ channel, payload: JSON.parse(JSON.stringify(payload === undefined ? null : payload)) });
  const env = {
    Date: Clock, console: { log() {} },
    setTimeout: (f, ms) => { const tm = { fn: f, ms, unref() {} }; appTimers.push(tm); return tm; },
    clearTimeout: (tm) => { const i = appTimers.indexOf(tm); if (i >= 0) appTimers.splice(i, 1); },
    require: (p) => (p === './src/retention' ? require('../src/retention') : p === 'electron' ? { powerMonitor: { getSystemIdleTime: () => idle.sec, getSystemIdleState: () => idle.state } } : stub()),
    // The coach's own state in index.js.
    coachHost: null, coachOtherNudgeAt: 0, coachMorningDay: '', coachRect: null,
    // Everything else that can hold the Knot, the mic or the person. All free to begin with.
    rtShowing: null, rtAutostartPending: false, rtMilestonePending: 0, tour: null, selection: null, activeNudge: null, assignment: null, guide: null, agent: null,
    harness: { active: false }, focusGuard: null, tray: null, listener: null, lastAskAt: 0, speakMuteUntil: 0, companionVoiceEnabled: true,
    state: { capturing: false, busy: false }, ptt: { held: false, dictating: false }, dict: { held: false, busy: false, n: 0 },
    win: { isDestroyed: () => false, isVisible: () => true },
    store: { getSettings: () => settings, setSettings: (p) => Object.assign(settings, p) },
    hooks: { feedback: { due: () => { fb.due++; return null; }, shown() {} }, onHookShown: (h) => hookRows.push(['shown', h]), onHookUsed: (h) => hookRows.push(['used', h]) },
    getRetention: () => R, send, flash: (text) => flashes.push(text), guideDismiss: (why) => dismissed.push(why),
    dictationOn: () => true, probeReady: () => false, Dictate: { MAX_MS: 60000 }, reminderToast() {}, updateTrayMenu() {},
  };
  const L = lift(env);
  const setTimer = (f, ms) => { const tm = { fn: f, ms }; hostTimers.push(tm); return tm; };
  const clearTimer = (tm) => { const i = hostTimers.indexOf(tm); if (i >= 0) hostTimers.splice(i, 1); };
  const guard = { on: false };
  const model = { reply: null };                    // a test may hold a reply of the model back
  const guardApi = { active: () => guard.on, status: () => ({ active: guard.on, until: 0, feeds: [] }), start: () => { guard.on = true; return { ok: true }; }, back: () => { guard.on = false; }, stop: () => { guard.on = false; } };
  // The host, with the same lines getCoach() passes it in index.js (pinned in the last test here).
  const host = createCoachHost({
    store: growth, engine, prefs, discovery, now, tz: () => 0, setTimer, clearTimer, send,
    caps: () => caps, switches: () => ({ coach: true, coach_offers: true }), featureFlags: () => ({}),
    llm: () => ({ ready: true, provider: 'fake', complete: async () => (model.reply ? model.reply() : REPLY) }),
    transcribe: async () => ({ text: 'so we help small shops price faster and that is the whole idea' }),
    trade: createTrade({ guard: guardApi, now, setTimer, clearTimer }),
    busy: L.coachBusy,
    cardUp: () => !!env.coachRect,
    inviteOver: () => { if (env.rtShowing && env.rtShowing.hook === 'coach_invite') L.rtEnd('dismissed'); },
    gate: { free: L.coachGateFree, up: (id) => { env.rtShowing = { hook: 'coach_offer', coach: id, timer: null }; }, down: () => { if (env.rtShowing && env.rtShowing.hook === 'coach_offer') env.rtShowing = null; }, personHere: L.rtPersonHere },
    stats: { setup: (p) => rows.push(['setup', p]), offer: (p) => rows.push(['offer', p]), session: (p) => rows.push(['session', p]) },
    hook: (kind, h) => L.noteHook(kind, h), engaged: () => L.noteEngaged(),
    ledger: () => {}, changed: () => {}, log: (m) => logs.push(m), finishWaitMs: 2000,
    // The voice is off here: a line of Nūs is shown and the turn opens at once (coach:say has its own tests).
    voice: () => false,
  });
  env.coachHost = host;
  if (o.setUp !== false) host.page.setup({ goal: 'Explain my startup clearly in investor meetings' });
  const last = (channel) => { for (let i = sent.length - 1; i >= 0; i--) if (sent[i].channel === channel) return sent[i].payload; return null; };
  const count = (channel) => sent.filter((s) => s.channel === channel).length;
  const offerRows = () => rows.filter((r) => r[0] === 'offer').map((r) => r[1]);
  const w = { env, L, host, R, engine, clock, model, sent, rows, hookRows, hostTimers, appTimers, flashes, dismissed, settings, idle, fb, last, count, offerRows };
  // A coach offer for a feed in front. shown: the Knot reported it on screen.
  w.cue = () => L.coachCue('drift', ['Instagram']);
  w.offer = (shown = true) => { assert.equal(w.cue(), true, 'a coach offer goes up'); const of = last('coach:offer'); if (shown) host.act({ id: of.id, action: 'shown' }); return of; };
  // An offer that came and went a moment ago ("Later"): the 20 minutes after it are running.
  w.offerJustOver = () => { const of = w.offer(); host.act({ id: of.id, action: 'later' }); assert.equal(host.offerUp(), false); assert.equal(env.rtShowing, null); return of; };
  // A practice with the mic open.
  w.practice = () => { assert.equal(host.page.start(3).ok, true); assert.equal(host.active(), true); assert.equal(host.recording(), true); };
  w.card = (hook) => L.rtShow(hook, 'kicker', 'A line of the app\'s own.', [{ id: 'rt-ok', label: 'OK' }]);
  return w;
}

test('the ground: with nothing else going on, an offer goes up, takes the one slot, and blocks other pop-ups for 20 minutes', (t) => {
  const w = world(t);
  assert.equal(w.L.rtFree(), true);
  assert.equal(w.L.coachBusy(), null);
  assert.equal(w.L.planQuiet(), false);
  const of = w.offer();
  assert.deepEqual(w.env.rtShowing, { hook: 'coach_offer', coach: of.id, timer: null });
  assert.equal(w.L.rtFree(), false);
  assert.equal(w.cue(), false, 'one offer at a time');
  assert.equal(w.L.coachBlocksUntil(), w.clock.t + OTHER_GAP_MS);
  w.host.act({ id: of.id, action: 'later' });
  assert.equal(w.env.rtShowing, null, 'its slot is free the moment it is answered');
  assert.deepEqual(w.offerRows(), [{ cue: 'drift', answer: 'later' }]);
  assert.ok(w.L.coachBlocksUntil() > w.clock.t + 19 * MIN);
  // "Speak first" off, or the person away: no offer at all.
  const off = world(t, { settings: { proactive: false } });
  assert.equal(off.cue(), false);
  const away = world(t);
  away.idle.sec = 300;
  assert.equal(away.cue(), false);
  const locked = world(t);
  locked.idle.state = 'locked';
  assert.equal(locked.cue(), false);
});

test('a retention card: neither shows over the other, and each waits 20 minutes after the other', (t) => {
  assert.equal(EXEMPT.has('knot_report'), false);
  // The card is up: no coach offer. After it, the coach waits its 20 minutes.
  const a = world(t);
  assert.equal(a.card('knot_report'), true);
  assert.equal(a.cue(), false);
  assert.equal(a.count('coach:offer'), 0);
  a.L.rtEnd('used');
  assert.equal(a.cue(), false, 'the card just went');
  a.clock.t += 19 * MIN;
  assert.equal(a.cue(), false);
  a.clock.t += 2 * MIN;
  assert.equal(a.cue(), true, '20 minutes after another nudge, the coach may offer');

  // The offer is up: the card does not show, and the offer is untouched.
  const b = world(t);
  const of = b.offer();
  assert.equal(b.card('knot_report'), false);
  assert.equal(b.count('guide:bubble'), 0);
  assert.equal(b.host.offerUp(), true);
  assert.equal(b.count('coach:clear'), 0);
  // Answered: the card still waits 20 minutes, then shows. The offer did not use the pop-up budget.
  b.host.act({ id: of.id, action: 'later' });
  assert.equal(b.card('knot_report'), false);
  b.clock.t += 19 * MIN;
  assert.equal(b.card('knot_report'), false);
  b.clock.t += 2 * MIN;
  assert.equal(b.card('knot_report'), true);
  assert.equal(b.last('guide:bubble').kicker, 'kicker');

  // Over a practice: nothing of the app's own, whatever it is.
  const c = world(t);
  c.practice();
  for (const hook of ['knot_report', 'whats_new', 'milestone', 'morning_greeting', 'autostart_offer']) assert.equal(c.card(hook), false, hook);
  assert.equal(c.count('guide:bubble'), 0);
  assert.equal(c.host.recording(), true);
});

test('the greeting and its left-off line: the coach adds nothing to a morning that has one, and says its own line once', (t) => {
  assert.equal(DAILY.has('morning_greeting'), true);
  // In index.js the coach's morning line is only ever tried when the greeting has nothing to say.
  assert.match(fn('rtTryGreeting'), /if \(!g\) return greetOn \? rtTryCoachGreeting\(\) : false;/);
  // The greeting (a "where you left off" one is the same card with another line) is up: no coach line.
  const a = world(t);
  a.R.seen();
  assert.equal(a.R.dayStarted(), true);
  assert.equal(a.card('morning_greeting'), true);
  assert.equal(a.L.rtTryCoachGreeting(), false);
  assert.equal(a.count('coach:offer'), 0);
  assert.equal(a.env.coachMorningDay, '', 'not used up: nothing was said');

  // No greeting today: the coach's one line, at the start of the day only, once.
  const b = world(t);
  assert.equal(b.L.rtTryCoachGreeting(), false, 'the day has not started: never at four in the afternoon');
  assert.equal(b.count('coach:offer'), 0);
  b.R.seen();
  assert.equal(b.L.rtTryCoachGreeting(), true);
  assert.equal(b.last('coach:offer').cue, 'morning');
  const of = b.last('coach:offer');
  b.host.act({ id: of.id, action: 'shown' });
  b.host.act({ id: of.id, action: 'later' });
  assert.equal(b.L.rtTryCoachGreeting(), false, 'once that day');
  assert.equal(b.count('coach:offer'), 1);
  // And the greeting waits its 20 minutes after it.
  assert.equal(b.card('morning_greeting'), false);
  b.clock.t += 21 * MIN;
  assert.equal(b.card('morning_greeting'), true);

  // An offer is up when the greeting's moment comes: the greeting does not show over it.
  const c = world(t);
  c.offer();
  assert.equal(c.card('morning_greeting'), false);
  assert.equal(c.host.offerUp(), true);
});

test('what is new: not over an offer or a practice, but it does not wait the 20 minutes (the person just took an update)', (t) => {
  assert.equal(EXEMPT.has('whats_new'), true);
  const a = world(t);
  a.offer();
  assert.equal(a.card('whats_new'), false, 'never over the offer');
  assert.equal(a.host.offerUp(), true);
  const b = world(t);
  b.offerJustOver();
  assert.equal(b.card('whats_new'), true, 'right after it: shown');
  // While it is up, and for 20 minutes after, no coach offer.
  assert.equal(b.cue(), false);
  b.L.rtEnd('used');
  b.clock.t += 19 * MIN;
  assert.equal(b.cue(), false);
});

test('a plan nudge: quiet while an offer is up, for 20 minutes after, and over a practice; and no offer over a nudge', (t) => {
  const a = world(t);
  const of = a.offer();
  assert.equal(a.L.planQuiet(), true, 'an offer is up');
  a.host.act({ id: of.id, action: 'later' });
  assert.equal(a.L.planQuiet(), true, 'the 20 minutes after it');
  a.clock.t += 21 * MIN;
  assert.equal(a.L.planQuiet(), false);
  a.practice();
  assert.equal(a.L.planQuiet(), true, 'a practice is running');
  // A nudge is on the Knot: no coach offer, and the nudge counts as "another nudge" for the coach's gap.
  const b = world(t);
  b.env.activeNudge = { kind: 'plan', key: 'k' };
  assert.equal(b.L.knotBusyWithSomething(), true);
  assert.equal(b.cue(), false);
  assert.match(index, /\n    activeNudge = trig;\n    coachOtherNudgeAt = Date\.now\(\);\n/);
  b.env.activeNudge = null;
  b.env.coachOtherNudgeAt = b.clock.t;
  assert.equal(b.cue(), false);
  b.clock.t += 21 * MIN;
  assert.equal(b.cue(), true);
});

test('the feedback pop-up: not asked over an offer, in the 20 minutes after one, or over a practice', (t) => {
  const ask = (w) => { w.env.lastAskAt = w.clock.t; const n = w.appTimers.length; w.L.maybeAskFeedback('dismiss'); assert.equal(w.appTimers.length, n + 1); w.appTimers.pop().fn(); return w.fb.due; };
  const free = world(t);
  assert.equal(ask(free), 1, 'with nothing else going on it may ask');
  const a = world(t);
  a.offer();
  assert.equal(ask(a), 0);
  const b = world(t);
  b.offerJustOver();
  assert.equal(ask(b), 0);
  b.clock.t += 21 * MIN;
  assert.equal(ask(b), 1);
  const c = world(t);
  c.practice();
  assert.equal(ask(c), 0);
  c.host.act({ action: 'cancel' });
  assert.equal(c.host.active(), false);
  assert.equal(ask(c), 1, 'a practice that was cancelled by hand blocks nothing after it');
});

test('a reminder the person set: always shown; an offer makes way for it and is never counted as a no', (t) => {
  const item = { kind: 'reminder', what: 'call the bank', at: 0 };
  // The offer is on screen: it is displaced, the reminder shows.
  const a = world(t);
  const of = a.offer();
  a.L.fireReminder(item, 0);
  assert.equal(a.last('guide:bubble').text, 'Reminder: call the bank');
  assert.equal(a.host.offerUp(), false);
  assert.deepEqual(a.last('coach:clear'), { id: of.id });
  assert.equal(a.env.rtShowing, null);
  assert.deepEqual(a.offerRows(), [{ cue: 'drift', answer: 'displaced' }]);
  // Sent, but the Knot had not shown it yet: gone without a row at all.
  const b = world(t);
  b.offer(false);
  b.L.fireReminder(item, 0);
  assert.equal(b.host.offerUp(), false);
  assert.deepEqual(b.offerRows(), []);
  // In the 20 minutes after an offer: still shown.
  const c = world(t);
  c.offerJustOver();
  c.L.fireReminder(item, 0);
  assert.equal(c.count('guide:bubble'), 1);
  // Over a practice: shown and said, the practice goes on, and what the mic hears of that line is not the person.
  const d = world(t);
  d.practice();
  d.L.fireReminder(item, 0);
  assert.equal(d.count('guide:bubble'), 1);
  assert.equal(d.last('guide:say').text, 'Reminder: call the bank');
  assert.equal(d.host.active(), true);
});

test('the tour, Hands, a walkthrough: no offer, no invite, and a practice does not start over them', (t) => {
  const holders = {
    tour: (e) => { e.tour = { step: 1 }; },
    'Hands working': (e) => { e.agent = { active: () => true, asking: () => false }; },
    'Hands asking': (e) => { e.agent = { active: () => false, asking: () => true }; },
    walkthrough: (e) => { e.guide = { active: () => true }; },
    assignment: (e) => { e.assignment = { showing: () => true }; },
  };
  const why = { tour: 'guide', 'Hands working': 'hands', 'Hands asking': 'hands', walkthrough: 'guide', assignment: 'guide' };
  for (const [name, hold] of Object.entries(holders)) {
    const w = world(t);
    hold(w.env);
    assert.equal(w.L.coachBusy(), why[name], name);
    assert.equal(w.cue(), false, name + ': no offer');
    assert.equal(w.count('coach:offer'), 0, name);
    const r = w.host.page.start(3);
    assert.deepEqual(r, { ok: false, reason: 'busy' }, name);
    assert.equal(w.host.active(), false, name);
    assert.equal(w.last('coach:card').text, COPY.busy[why[name]], name);
    // The invite neither.
    const v = world(t, { setUp: false, settings: { coachInvited: false } });
    hold(v.env);
    assert.equal(v.L.rtTryCoach(), false, name + ': no invite');
    assert.equal(v.count('coach:card'), 0, name);
    assert.equal(v.settings.coachInvited, false, name + ': and it is still owed');
  }
  // An ask while an offer is up (the talk key, the ask line, Hands taking a task): the offer makes way.
  const a = world(t);
  const of = a.offer();
  a.L.noteEngaged();
  assert.equal(a.host.offerUp(), false);
  assert.deepEqual(a.last('coach:clear'), { id: of.id });
  assert.deepEqual(a.offerRows(), [{ cue: 'drift', answer: 'displaced' }]);
});

test('the invite: once, through the pop-up budget, ended by an ask with its own card cleared by id', (t) => {
  const w = world(t, { setUp: false, settings: { coachInvited: false } });
  assert.equal(w.L.rtTryCoach(), true);
  const card = w.last('coach:card');
  assert.equal(card.kind, 'invite');
  assert.equal(w.env.rtShowing.hook, 'coach_invite');
  assert.equal(w.env.rtShowing.coachCard, card.id);
  assert.equal(w.settings.coachInvited, true);
  assert.deepEqual(w.hookRows, [['shown', 'coach_invite']]);
  assert.equal(w.R.canPop('knot_report'), false, 'it used today\'s one pop-up');
  assert.equal(w.card('knot_report'), false);
  // The person asks something else: the invite's slot ends and its card comes down by its id.
  w.L.noteEngaged();
  assert.equal(w.env.rtShowing, null);
  assert.deepEqual(w.last('coach:clear'), { id: card.id });
  assert.equal(w.L.rtTryCoach(), false, 'never a second invite');
  // Its own button, pressed on the Knot: used, and no clear is sent after the card closed itself.
  const v = world(t, { setUp: false, settings: { coachInvited: false } });
  assert.equal(v.L.rtTryCoach(), true);
  const c2 = v.last('coach:card');
  v.L.coachAct({ id: c2.id, action: 'open_growth' });
  assert.equal(v.env.rtShowing, null);
  assert.deepEqual(v.hookRows, [['shown', 'coach_invite'], ['used', 'coach_invite']]);
  assert.equal(v.count('coach:clear'), 0);
  // Another pop-up already used today's budget: the invite waits for another day.
  const u = world(t, { setUp: false, settings: { coachInvited: false } });
  assert.equal(u.card('knot_report'), true);
  u.L.rtEnd('used');
  u.clock.t += 30 * MIN;
  assert.equal(u.L.rtTryCoach(), false);
  assert.equal(u.settings.coachInvited, false);
});

test('dictation: none while a round is recording; otherwise it starts, an offer makes way, and nothing of the coach opens over it', (t) => {
  const a = world(t);
  a.practice();
  a.L.dictStart(null);
  assert.equal(a.env.dict.held, false, 'the mic is the practice\'s');
  assert.deepEqual(a.flashes, ['A speaking practice is listening. Press Done or Cancel first.']);
  assert.equal(a.host.recording(), true);

  const b = world(t);
  const of = b.offer();
  b.L.dictStart(null);
  assert.equal(b.env.dict.held, true);
  assert.equal(b.host.offerUp(), false);
  assert.deepEqual(b.last('coach:clear'), { id: of.id });
  assert.deepEqual(b.offerRows(), [{ cue: 'drift', answer: 'displaced' }]);
  // While the keys are down, and while the words are being typed in: no offer, no practice.
  for (const hold of [{ held: true, busy: false }, { held: false, busy: true }]) {
    const w = world(t);
    Object.assign(w.env.dict, hold);
    assert.equal(w.L.coachBusy(), 'dictation');
    assert.equal(w.L.coachGateFree(), false);
    assert.equal(w.cue(), false);
    assert.deepEqual(w.host.page.start(3), { ok: false, reason: 'busy' });
    assert.equal(w.last('coach:card').text, COPY.busy.dictation);
  }
});

test('a meeting: listening is refused while a round is recording; while one is being listened to, no offer and no practice', (t) => {
  const a = world(t);
  a.practice();
  assert.equal(a.L.setCapturing(true), false);
  assert.equal(a.env.state.capturing, false);
  assert.deepEqual(a.last('status'), { message: 'Finish or cancel the speaking practice first.' });
  assert.equal(a.host.recording(), true);

  const b = world(t);
  b.env.state.capturing = true;
  assert.equal(b.L.coachBusy(), 'meeting');
  assert.equal(b.L.coachGateFree(), false);
  assert.equal(b.cue(), false);
  assert.deepEqual(b.host.page.start(3), { ok: false, reason: 'busy' });
  assert.equal(b.last('coach:card').text, COPY.busy.meeting);
  assert.equal(b.L.planQuiet(), true);

  // An offer is up when listening starts: it makes way, uncounted.
  const c = world(t);
  const of = c.offer();
  c.L.setCapturing(true);
  assert.equal(c.env.state.capturing, true);
  assert.equal(c.host.offerUp(), false);
  assert.deepEqual(c.last('coach:clear'), { id: of.id });
});

test('a practice between two turns gives way to a meeting, Hands or a walkthrough, and waits out a dictation', async (t) => {
  // The one-turn baseline first, then a conversation with its first turn spoken. held: the model's
  // reply to that turn is kept back, so the practice sits between two turns (round 2; this was the
  // read pause between two rounds).
  const between = async (held) => {
    const w = world(t);
    const speak = async () => { for (let i = 0; i < 7; i++) { w.host.pcm(sound(5000, true)); w.host.pcm(sound(800, false)); await settle(6); } w.clock.t += 45000; w.host.act({ action: 'done' }); await settle(); };
    w.practice();
    await speak();
    assert.equal(w.host.active(), false);
    w.clock.t += 60 * MIN;
    assert.equal(w.host.page.start(3).ok, true);
    await settle();                                 // the opener
    assert.equal(w.engine.session.state().of, 3);
    assert.equal(w.host.recording(), true);
    w.host.pcm(sound(6000, true));
    w.clock.t += 8000;
    if (held) {
      w.model.reply = () => new Promise((res) => { w.go = () => res(REPLY); });
      w.host.act({ action: 'turn_done' });
      await settle();
      assert.equal(w.host.state().session.phase, 'thinking');
      assert.equal(w.host.recording(), false);
    }
    return w;
  };
  const fire = (w, ms) => { const i = w.hostTimers.findIndex((x) => x.ms === ms); assert.ok(i >= 0, 'a timer of ' + ms + ' (have ' + w.hostTimers.map((x) => x.ms).join(',') + ')'); w.hostTimers.splice(i, 1)[0].fn(); };
  // A meeting starts between two turns: the practice ends for it, and listening goes ahead.
  const a = await between(true);
  a.L.setCapturing(true);
  assert.equal(a.env.state.capturing, true);
  assert.equal(a.host.active(), false);
  assert.deepEqual(a.last('coach:session').lines, [COPY.interrupted]);
  // Hands takes the computer before the next turn: that turn does not open the mic over it.
  const b = await between(false);
  b.env.agent = { active: () => true, asking: () => false };
  b.host.act({ action: 'turn_done' });
  await settle();
  assert.equal(b.host.active(), false);
  assert.deepEqual(b.last('coach:session').lines, [COPY.interrupted]);
  // A dictation between two turns: the next turn waits for the keys to come up.
  const c = await between(true);
  c.L.dictStart(null);
  assert.equal(c.env.dict.held, true, 'between turns a dictation may start');
  c.go();
  await settle();
  assert.equal(c.host.recording(), false);
  assert.equal(c.host.active(), true);
  c.env.dict.held = false;
  fire(c, 1000);
  assert.equal(c.host.recording(), true);
});

test('the host is given these same functions in index.js', () => {
  const body = fn('getCoach');
  for (const line of [
    'busy: coachBusy,',
    "gate: { free: coachGateFree, up: (id) => { rtShowing = { hook: 'coach_offer', coach: id, timer: null }; }, down: () => { if (rtShowing && rtShowing.hook === 'coach_offer') rtShowing = null; }, personHere: rtPersonHere },",
    'cardUp: () => !!coachRect,',
    "inviteOver: () => { if (rtShowing && rtShowing.hook === 'coach_invite') rtEnd('dismissed'); },",
    'hook: (kind, h) => noteHook(kind, h),',
    'engaged: () => noteEngaged(),',
  ]) assert.ok(body.includes(line), line);
  // And the quiet tick never tries the coach over a practice or an offer.
  assert.match(fn('channelTick'), /if \(coachHost && \(coachHost\.active\(\) \|\| coachHost\.offerUp\(\)\)\) return;\n  if \(rtTryQuietMoment\(\)\) return;/);
});
