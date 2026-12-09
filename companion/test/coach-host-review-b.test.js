// Review B's two blockers in the coach host (companion/src/coach/host.js), over the real growth store,
// engine and prefs with a fake Knot, mic, speech model, AI and hand-fired timers.
//   B1: Done pressed while Nūs is speaking left the session clock paused for good: no mic, no round
//       timer and no hard stop in any later round. (Round 2: the same for a turn ended with Done
//       talking while Nūs speaks another line; the next turn must record, with its clocks.)
//   B2: for two minutes after ANY coach card (the invite every install sees, a practice's last card)
//       bare replies meant for something else ("cancel", "never mind", "not today") were taken.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createGrowthStore } = require('../src/growth/store');
const { createEngine } = require('../src/growth/engine');
const prefs = require('../src/growth/prefs');
const changes = require('../src/growth/changes');
const discovery = require('../src/discovery');
const { createCoachHost, COPY } = require('../src/coach/host');
const { createTrade } = require('../src/coach/trade');
const { FRAME_BYTES, FRAME_MS } = require('../src/coach/pieces');

const MIN = 60000;
const REPLY = JSON.stringify({ well: 'You led with the point.', evidence: 'none', try: 'Stop after one example.', met: 'yes', applied: null, tag: 'too_long' });
function sound(ms, loud) {
  const buf = Buffer.alloc((ms / FRAME_MS) * FRAME_BYTES);
  if (loud) for (let i = 0; i < buf.length; i += 2) buf.writeInt16LE((i / 2) % 2 ? 3000 : -3000, i);
  return buf;
}
const settle = async (n = 40) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

function rig(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-coach-review-b-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = { t: Date.UTC(2026, 11, 8, 15) };
  const now = () => clock.t;
  const store = createGrowthStore({ file: path.join(dir, 'companion', 'growth.json'), now });
  const caps = { canSeeFront: true, canHoldFeeds: true, hasMic: true, hasSpeech: true, platform: 'win32' };
  const engine = createEngine({ store, now, tz: 0, caps: () => caps, prefs, changes, discovery, flags: { trend: false } });
  const sent = [], timers = [];
  const setTimer = (fn, ms) => { const tm = { fn, ms }; timers.push(tm); return tm; };
  const clearTimer = (tm) => { const i = timers.indexOf(tm); if (i >= 0) timers.splice(i, 1); };
  const guard = { on: false, until: 0, feeds: [] };
  const guardApi = { active: () => guard.on, status: () => ({ active: guard.on, until: guard.until, feeds: guard.feeds.slice() }),
    start: (g) => { guard.on = true; guard.until = clock.t + g.minutes * MIN; guard.feeds = g.feeds.slice(); return { ok: true }; }, back: () => { guard.on = false; }, stop: () => { guard.on = false; } };
  const host = createCoachHost({
    store, engine, prefs, discovery, now, tz: () => 0, setTimer, clearTimer,
    send: (channel, payload) => sent.push({ channel, payload: JSON.parse(JSON.stringify(payload === undefined ? null : payload)) }),
    caps: () => caps, switches: () => ({ coach: true, coach_offers: true }), featureFlags: () => ({}),
    llm: () => ({ ready: true, provider: 'fake', complete: async () => REPLY }),
    transcribe: async () => ({ text: 'so we help small shops price faster and that is the whole idea' }),
    trade: createTrade({ guard: guardApi, now, setTimer, clearTimer }),
    busy: () => null,
    gate: { free: () => true, up: () => {}, down: () => {}, personHere: () => true },
    stats: { setup: () => {}, offer: () => {}, session: () => {} },
    engaged: () => {}, ledger: () => {}, changed: () => {}, log: () => {},
    // The voice is off here: a line of Nūs is shown and the turn opens at once (coach:say has its own tests).
    voice: () => false, finishWaitMs: 2000,
  });
  const fire = (ms) => { const i = timers.findIndex((x) => x.ms === ms); assert.ok(i >= 0, 'a timer of ' + ms + ' ms (have ' + timers.map((x) => x.ms).join(',') + ')'); const [tm] = timers.splice(i, 1); tm.fn(); };
  const cards = () => sent.filter((s) => s.channel === 'coach:card');
  return { clock, store, engine, host, sent, timers, fire, cards };
}
function setUp(r) { r.host.page.setup({ goal: 'Explain my startup clearly in investor meetings' }); }
// The first practice is the one-turn baseline; this gets it out of the way (35 s spoken, so it counts).
async function baseline(r) {
  r.host.page.start(3);
  assert.equal(r.host.recording(), true, 'the baseline turn is open');
  for (let i = 0; i < 7; i++) { r.host.pcm(sound(5000, true)); r.host.pcm(sound(800, false)); }
  r.clock.t += 40000;
  r.host.act({ action: 'done' });
  await settle();
  assert.equal(r.host.active(), false, 'the baseline is one turn');
  r.clock.t += 3600000;
}
// A conversation of three turns, the first turn recording (round 2: was "a two-round practice").
async function twoRounds(r) {
  setUp(r);
  await baseline(r);
  r.host.page.start(3);
  await settle();                                 // the opener's model call
  assert.equal(r.engine.session.state().of, 3);
  assert.equal(r.host.recording(), true);
  r.host.pcm(sound(6000, true));
  r.clock.t += 10000;
}
// The hard stop is the one session timer that is not a turn's own (cap 90 s, hint 12 s, nothing 40 s) or the trade's.
const hardStop = (r) => r.timers.some((x) => x.ms > 20000 && ![90000, 40000, 300000, 120000].includes(x.ms));

test('B1: Done talking while Nūs is speaking: the next turn records, with its own clocks and the hard stop', async (t) => {
  const r = rig(t);
  await twoRounds(r);
  r.host.speaking(4000);                          // an answer to a talk-key ask is being said
  assert.equal(r.host.recording(), false, 'the mic is closed while Nūs speaks');
  assert.equal(r.engine.session.state().paused, true);
  r.host.act({ action: 'turn_done' });            // Done talking, pressed before the answer finished
  await settle();
  assert.equal(r.engine.session.state().paused, false, 'the clock runs again once the turn is over');
  assert.equal(r.host.state().session.phase, 'listening');
  assert.equal(r.engine.session.state().turn, 2, 'the second turn');
  assert.equal(r.host.recording(), true, 'the next turn opens the mic');
  assert.deepEqual(r.sent.filter((s) => s.channel === 'coach:mic').pop().payload, { on: true });
  assert.ok(hardStop(r), 'and the hard stop is there');
  assert.ok(r.timers.some((x) => x.ms === r.engine.session.state().turnRules.capSec * 1000), 'and the turn has its own cap');
  // The planned time still ends it.
  r.clock.t += 3 * MIN;
  const hard = r.timers.filter((x) => x.ms > 20000 && ![90000, 40000, 300000, 120000].includes(x.ms)).sort((a, b) => b.ms - a.ms)[0];
  hard.fn();
  await settle();
  assert.equal(r.host.active(), false, 'the session ends at its planned time');
});

test('B1: a pause left behind is ended by the next turn even if the turn ended another way', async (t) => {
  const r = rig(t);
  await twoRounds(r);
  r.host.speaking(4000);
  // The turn's own clocks were stopped by the pause, so Done talking is the way in; here the engine
  // pause is also left behind by something that took the speak tail with it.
  r.engine.session.pause();
  r.host.act({ action: 'turn_done' });
  await settle();
  assert.equal(r.host.state().session.phase, 'listening');
  assert.equal(r.engine.session.state().paused, false);
  assert.equal(r.host.recording(), true);
});

test('B1: the talk key still holds the next turn until it is let go', async (t) => {
  const r = rig(t);
  await twoRounds(r);
  r.host.talkKey(true);                           // an ordinary ask during practice
  r.host.speaking(3000);                          // and Nūs answers while the key is still down
  r.host.act({ action: 'turn_done' });
  await settle();
  assert.equal(r.host.state().session.phase, 'listening');
  assert.equal(r.engine.session.state().turn, 2);
  assert.equal(r.host.recording(), false, 'the key is down: the turn waits');
  assert.equal(r.engine.session.state().paused, true);
  r.host.talkKey(false);
  assert.equal(r.host.recording(), true, 'let go: the turn records');
  assert.ok(r.timers.some((x) => x.ms === 90000), 'with its cap');
  assert.equal(r.engine.session.state().paused, false);
  assert.ok(hardStop(r));
});

test('B1: Nūs speaking without Done talking still pauses and resumes the same turn', async (t) => {
  const r = rig(t);
  await twoRounds(r);
  r.host.speaking(2000);
  assert.equal(r.host.recording(), false);
  r.fire(2000);
  assert.equal(r.host.recording(), true);
  assert.equal(r.engine.session.state().paused, false);
  assert.equal(r.engine.session.state().turn, 1, 'the same turn');
});

test('B2: after the invite, bare replies meant for something else are handed back', async (t) => {
  const r = rig(t);                               // coaching never set up
  assert.equal(typeof r.host.invite(), 'string', 'the invite hands back its card id');
  const before = r.cards().length;
  r.clock.t += 30000;
  for (const s of ['never mind', 'cancel', "that's it", 'done', 'not today', 'less often'])
    assert.equal(await r.host.takes(s, 'voice'), false, JSON.stringify(s) + ' is not the coach\'s');
  assert.equal(r.cards().length, before, 'and the coach said nothing');
  assert.equal(r.host.cardAt(), 0, 'the invite opens no reply window');
});

test('B2: after a practice ends, "cancel" and "not today" go on to whatever else is on screen', async (t) => {
  const r = rig(t);
  setUp(r);
  await baseline(r);
  r.host.page.start(1);
  r.host.pcm(sound(6000, true));
  r.clock.t += 30000;
  r.host.act({ action: 'done' });
  await settle();
  assert.equal(r.host.active(), false);
  const before = r.cards().length;
  r.clock.t += 20000;
  for (const s of ['cancel', 'never mind', 'not today', "don't remind me until friday", 'make it 5 minutes'])
    assert.equal(await r.host.takes(s, 'voice'), false, JSON.stringify(s));
  assert.equal(r.cards().length, before, 'no "No practice is running" card');
  assert.equal(r.store.read().skills.speaking.prefs.pauseUntil, null, 'and no pause was set');
});

test('B2: "done" or "cancel" with no practice running is handed back even right after an offer', async (t) => {
  const r = rig(t);
  setUp(r);
  r.clock.t += 3600000;
  assert.equal(r.host.cue('drift', { feedInFront: true, feeds: ['Instagram'], personHere: true }), true);
  for (const s of ['cancel', 'never mind', "I'm done"]) assert.equal(await r.host.takes(s, 'voice'), false, JSON.stringify(s));
  assert.equal(r.cards().some((c) => c.payload.text === COPY.none), false);
});

test('B2: the coach still answers where it asked: an offer, a confirm, a changed card, a running practice', async (t) => {
  const r = rig(t);
  setUp(r);
  r.clock.t += 3600000;
  // An offer is up: "not today" answers it.
  assert.equal(r.host.cue('drift', { feedInFront: true, feeds: ['Instagram'], personHere: true }), true);
  r.clock.t += 5000;
  assert.equal(await r.host.takes('not today', 'voice'), true);
  // A changed card (with Undo) is up: a bare follow-up still counts.
  r.clock.t += 60000;
  assert.equal(await r.host.takes('make my practice sessions 5 minutes', 'voice'), true);
  assert.equal(r.cards().pop().payload.kind, 'changed');
  r.clock.t += 10000;
  assert.equal(await r.host.takes('make it 10 minutes', 'voice'), true, 'a bare change right after the changed card');
  assert.equal(r.cards().pop().payload.kind, 'confirm', 'a loose change asks before it changes anything');
  assert.equal(r.store.read().skills.speaking.prefs.minutes, 5);
  // Saying no to the confirm closes the window again.
  r.host.act({ action: 'confirm_no' });
  r.clock.t += 5000;
  assert.equal(await r.host.takes('make it 3 minutes', 'voice'), false, 'nothing asked: a bare sentence is not the coach\'s');
  // During a practice, "I'm done" is Done: what was said is written down and the feedback comes.
  r.clock.t += 24 * 3600000;
  await baseline(r);
  r.host.page.start(3);
  await settle();
  r.host.pcm(sound(6000, true));
  r.clock.t += 40000;
  assert.equal(await r.host.takes("I'm done", 'voice'), true);
  await settle();
  assert.equal(r.host.active(), false, 'the practice is over');
  assert.equal(r.sent.filter((s) => s.channel === 'coach:session').pop().payload.phase, 'ended');
  assert.equal(r.store.read().sessions.slice(-1)[0].rounds.length, 1, 'and the turn that was being said counts');
});
