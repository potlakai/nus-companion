// Round 2 of the speaking coach's host (companion/src/coach/host.js, INTERFACES-V2): practice is a
// conversation of turns, Nūs says its lines, and there is more than one objective. Over the real
// growth store, engine, prefs and discovery, with a fake Knot, mic, speech model, AI and hand-fired
// timers. One test for each line of the host's acceptance list (section 11) and of its brief.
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
const WORDS = 'so we help small shops price faster and that is the whole idea';
const FEEDBACK = JSON.stringify({ well: 'You led with the point.', evidence: 'price faster', try: 'Stop after one example.', met: 'yes', applied: 'yes', tag: 'too_long' });
const LINE = JSON.stringify({ react: 'That is a start.', ask: 'Who pays for it today?' });
const SESSION_KEYS = ['ask', 'caption', 'chips', 'endsAt', 'error', 'heard', 'hint', 'id', 'lines', 'mic', 'minutes', 'noAi', 'objective', 'of', 'paused', 'phase', 'says', 'scenario', 'shape', 'tip', 'tradeOn', 'turn'];

function sound(ms, loud) {
  const buf = Buffer.alloc((ms / FRAME_MS) * FRAME_BYTES);
  if (loud) for (let i = 0; i < buf.length; i += 2) buf.writeInt16LE((i / 2) % 2 ? 3000 : -3000, i);
  return buf;
}
const settle = async (n = 40) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

function rig(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-coach-round2-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'companion', 'growth.json');
  const clock = { t: Date.UTC(2026, 11, 8, 15) };
  const now = () => clock.t;
  const store = createGrowthStore({ file, now });
  const caps = { canSeeFront: true, canHoldFeeds: true, hasMic: true, hasSpeech: true, platform: 'win32' };
  const engine = createEngine({ store, now, tz: 0, caps: () => caps, prefs, changes, discovery, flags: { trend: false } });
  const sent = [], logs = [], stats = [], timers = [], model = [], ledger = [];
  const setTimer = (fn, ms) => { const tm = { fn, ms }; timers.push(tm); return tm; };
  const clearTimer = (tm) => { const i = timers.indexOf(tm); if (i >= 0) timers.splice(i, 1); };
  const guard = { on: false };
  const guardApi = { active: () => guard.on, status: () => ({ active: guard.on, until: 0, feeds: [] }), start: () => { guard.on = true; return { ok: true }; }, back: () => { guard.on = false; }, stop: () => { guard.on = false; } };
  // voice: what the app says about the voice (false = there is none). line: a turn's reply. reply: the feedback.
  const flags = { busy: null, free: true, llmReady: true, reply: FEEDBACK, line: LINE, words: WORDS, speechError: null, voice: false, mic: 'Headset (Test)' };
  const host = createCoachHost({
    store, engine, prefs, discovery, now, tz: () => 0, setTimer, clearTimer,
    send: (channel, payload) => sent.push({ channel, payload: JSON.parse(JSON.stringify(payload === undefined ? null : payload)) }),
    caps: () => caps, switches: () => ({ coach: true, coach_offers: true }), featureFlags: () => ({}),
    llm: () => ({ ready: flags.llmReady, provider: 'fake', complete: async (p) => { model.push(p); const v = /exactly these keys: react, ask/.test(p.system) ? flags.line : flags.reply; return typeof v === 'function' ? v(p) : v; } }),
    voice: () => flags.voice, micLabel: () => flags.mic, sayTailMs: 350,
    transcribe: async () => (flags.speechError ? { error: flags.speechError } : { text: flags.words }),
    trade: createTrade({ guard: guardApi, now, setTimer, clearTimer }),
    busy: () => flags.busy, cardUp: () => false, inviteOver: () => {},
    gate: { free: () => flags.free, up: () => {}, down: () => {}, personHere: () => true },
    stats: { setup: (p) => stats.push(['setup', p]), offer: (p) => stats.push(['offer', p]), session: (p) => stats.push(['session', p]) },
    hook: () => {}, engaged: () => {}, ledger: (rec) => ledger.push(rec), changed: () => {}, log: (m) => logs.push(m),
    openGrowth: () => {}, openTell: () => {}, finishWaitMs: 2000,
  });
  const has = (ms) => timers.some((x) => x.ms === ms);
  const fire = (ms) => { const i = timers.findIndex((x) => x.ms === ms); assert.ok(i >= 0, 'a timer of ' + ms + ' ms is set (have ' + timers.map((x) => x.ms).join(',') + ')'); const [tm] = timers.splice(i, 1); tm.fn(); };
  const all = (channel) => sent.filter((s) => s.channel === channel).map((s) => s.payload);
  const last = (channel) => all(channel).pop() || null;
  const rows = (kind, phase) => stats.filter((s) => s[0] === kind && (!phase || s[1].phase === phase)).map((s) => s[1]);
  const logged = (line) => logs.includes('[coach] ' + line);
  // The Knot's side of a line of Nūs: it answers `said` once; after the short tail the turn opens.
  const answered = new Set();
  const waitingSay = () => { const y = last('coach:say'); return y && !answered.has(y.id) ? y : null; };
  const sayDone = (value = 'ok') => { const y = waitingSay(); assert.ok(y, 'a line is waiting to be said'); answered.add(y.id); host.act({ id: y.id, action: 'said', value }); if (value === 'ok' || value === 'cut') fire(350); };
  // The person speaks for ms (in pieces, a short breath between them), and the session's clock moves.
  const speak = async (ms = 12000) => {
    for (let left = ms; left > 0; left -= 4000) { host.pcm(sound(Math.min(4000, left), true)); host.pcm(sound(800, false)); await settle(6); }
    clock.t += ms + 2000;
  };
  // One turn: speak, then stop. The quiet ends the turn by itself.
  const turn = async (ms) => { await speak(ms); host.pcm(sound(4200, false)); await settle(); };
  // Turns until the session is over. -> how many turns were spoken.
  const practise = async (max = 12, ms) => {
    let n = 0;
    for (let spins = 0; host.active() && n < max && spins < 80; spins++) {
      if (waitingSay()) sayDone();
      else if (host.recording()) { await turn(ms); n++; }
      await settle();
    }
    return n;
  };
  const r = { dir, file, clock, store, engine, host, sent, logs, stats, timers, model, ledger, flags, has, fire, all, last, rows, logged, waitingSay, sayDone, speak, turn, practise };
  // Set up with one objective and the one-turn starting point done, so the next practice is a conversation.
  r.ready = async () => {
    host.page.setup({ goal: 'Explain my startup clearly in investor meetings' });
    assert.equal(host.page.start({ minutes: 3 }).ok, true);
    assert.equal(await practise(12, 40000), 1, 'the starting point is one turn (40 s spoken, so it counts)');
    assert.equal(host.active(), false);
    clock.t += 24 * 60 * MIN;
  };
  // A conversation with its first turn open (the voice as the flags say).
  r.conversation = async (minutes = 3) => {
    await r.ready();
    assert.equal(host.page.start({ minutes }).ok, true);
    await settle();
    if (waitingSay()) sayDone();
    assert.equal(engine.session.state().shape, 'conversation');
    assert.equal(host.recording(), true, 'the first turn is open');
  };
  return r;
}

test('a turn ends by itself: at least 1.5 s of speech and then 2.2 s of quiet, by the engine\'s own numbers', async (t) => {
  const r = rig(t);
  await r.conversation();
  const rules = r.engine.session.state().turnRules;
  assert.deepEqual(rules, { minSpeechSec: 1.5, quietSec: 2.2, capSec: 90, hintSec: 12, nothingSec: 40 });
  for (const k of ['capSec', 'hintSec', 'nothingSec']) assert.ok(r.has(rules[k] * 1000), 'the turn has its ' + k + ' clock');
  r.host.pcm(sound(1000, true));
  r.host.pcm(sound(3000, false));
  assert.equal(r.host.recording(), true, 'one second of speech is not a turn yet: the quiet after it ends nothing');
  r.host.pcm(sound(1000, true));
  r.host.pcm(sound(2000, false));
  assert.equal(r.host.recording(), true, '2.0 s of quiet is a breath');
  r.host.pcm(sound(200, false));
  assert.equal(r.host.recording(), false, '2.2 s of quiet after 2 s of speech: the turn is over');
  assert.equal(r.last('coach:session').phase, 'processing');
  assert.deepEqual(r.last('coach:mic'), { on: false });
  assert.ok(r.logged('turn 1 quiet'));
  for (const k of ['capSec', 'hintSec', 'nothingSec']) assert.equal(r.has(rules[k] * 1000), false, 'the turn\'s clocks went with it');
  await settle();
  assert.ok(r.logs.some((l) => /^\[coach\] turn 1 heard pieces=\d+ audio=\d+s words=\d+$/.test(l)));
  r.host.act({ action: 'cancel' });
});

test('Done talking ends a turn; a turn with nothing said asks: Try again opens it again, End ends the practice', async (t) => {
  const r = rig(t);
  await r.conversation();
  await r.speak(6000);
  r.host.act({ id: r.last('coach:session').id, action: 'turn_done' });
  assert.equal(r.host.recording(), false);
  await settle();
  assert.ok(r.logged('turn 1 button'));
  assert.equal(r.engine.session.state().turn, 2);
  assert.equal(r.host.recording(), true, 'Nūs answered and the second turn is open');
  // Done talking with nothing said.
  r.host.act({ action: 'turn_done' });
  await settle();
  let card = r.last('coach:session');
  assert.equal(card.phase, 'error');
  assert.deepEqual(card.error, { code: 'quiet', line: COPY.heardNothing });
  assert.equal(r.host.recording(), false);
  assert.ok(r.logged('problem quiet'));
  r.host.act({ id: card.id, action: 'retry_turn' });
  card = r.last('coach:session');
  assert.equal(card.phase, 'listening');
  assert.equal(card.error, null);
  assert.equal(card.turn, 2, 'the same turn again: the empty one did not count');
  assert.equal(typeof card.says, 'string', 'with the question still on the card');
  assert.equal(r.host.recording(), true);
  // Again nothing, and End: the turn that was done gets its feedback.
  r.host.act({ action: 'turn_done' });
  await settle();
  assert.equal(r.last('coach:session').phase, 'error');
  r.host.act({ action: 'done' });
  await settle();
  assert.equal(r.host.active(), false);
  const end = r.rows('session', 'end').pop();
  assert.deepEqual([end.turns, end.fb, end.shape], ['1', 'ai', 'conversation']);
  assert.ok(r.last('coach:session').lines.some((l) => /You led with the point/.test(l)), 'the feedback is on the last card');

  // End with no turn done at all: nothing to give feedback on, and nothing is counted.
  const x = rig(t);
  await x.conversation();
  x.host.act({ action: 'turn_done' });
  await settle();
  assert.equal(x.last('coach:session').error.code, 'quiet');
  const calls = x.model.length;
  x.host.act({ action: 'done' });
  await settle();
  assert.equal(x.host.active(), false);
  assert.deepEqual(x.last('coach:session').lines, [COPY.endedNone]);
  assert.equal(x.rows('session', 'end').pop().credit, 'none');
  assert.equal(x.model.length, calls, 'no feedback call for a practice with no turn');
});

test('the 90 s cap ends a turn that never pauses, and the conversation goes on', async (t) => {
  const r = rig(t);
  await r.conversation();
  for (let i = 0; i < 3; i++) r.host.pcm(sound(5000, true));
  r.clock.t += 90000;
  r.fire(r.engine.session.state().turnRules.capSec * 1000);
  assert.equal(r.host.recording(), false);
  await settle();
  assert.ok(r.logged('turn 1 cap'));
  assert.equal(r.host.active(), true);
  assert.equal(r.engine.session.state().turn, 2);
  r.host.act({ action: 'cancel' });
});

test('"I can\'t hear anything yet" at 12 s names the microphone; "heard nothing" at 40 s is a card with Try again', async (t) => {
  const r = rig(t);
  await r.conversation();
  assert.equal(r.last('coach:session').hint, null);
  r.fire(12000);
  let card = r.last('coach:session');
  assert.deepEqual([card.phase, card.hint, card.mic], ['listening', 'no_sound', 'Headset (Test)']);
  assert.equal(r.host.recording(), true, 'the turn is still open');
  // A word is heard: the hint goes.
  r.host.pcm(sound(400, true));
  card = r.last('coach:session');
  assert.deepEqual([card.hint, card.mic], [null, null]);
  r.host.act({ action: 'cancel' });

  // Nothing at all for 40 s.
  const x = rig(t);
  await x.conversation();
  x.host.pcm(sound(12000, false));
  x.fire(12000);
  x.host.pcm(sound(28000, false));
  x.fire(40000);
  card = x.last('coach:session');
  assert.equal(card.phase, 'error');
  assert.equal(card.error.code, 'no_sound');
  assert.equal(card.error.line, 'I heard nothing from Headset (Test). Check it is the microphone you are speaking into, then try again.');
  assert.equal(card.mic, 'Headset (Test)');
  assert.equal(x.host.recording(), false);
  assert.ok(x.logged('turn 1 nothing') && x.logged('problem no_sound'));
  // Try again: the same turn, with fresh clocks.
  x.host.act({ action: 'retry_turn' });
  assert.equal(x.last('coach:session').phase, 'listening');
  assert.equal(x.engine.session.state().turn, 1);
  assert.ok(x.has(12000) && x.has(40000) && x.has(90000));
  // With no name for the microphone the line is the plain one.
  x.flags.mic = '';
  x.fire(40000);
  assert.deepEqual(x.last('coach:session').error, { code: 'no_sound', line: COPY.noSound });
  assert.equal(x.last('coach:session').mic, null);
  x.host.act({ action: 'cancel' });

  // A word or two by 40 s is not "no sound": it is written down like any turn.
  const y = rig(t);
  await y.conversation();
  y.host.pcm(sound(600, true));
  y.host.pcm(sound(4000, false));
  y.fire(40000);
  await settle();
  assert.ok(y.logged('turn 1 quiet'));
  assert.equal(y.logged('problem no_sound'), false);
  // Someone still speaking at 40 s is left alone.
  const z = rig(t);
  await z.conversation();
  z.host.pcm(sound(5000, true));
  z.fire(40000);
  assert.equal(z.host.recording(), true);
  assert.equal(z.last('coach:session').phase, 'listening');
  z.host.act({ action: 'cancel' });
});

test('a slow reply (6 s) or a failed one falls back to the set question and says so; no AI at all is said once', async (t) => {
  const r = rig(t);
  await r.conversation(5);
  assert.equal(r.engine.session.state().of, 5);
  assert.equal(r.last('coach:session').noAi, false);
  assert.match(r.last('coach:session').says, /Who pays for it today\?/, 'the opener is the model\'s line');
  // Slow: nothing after 6 seconds.
  r.flags.line = () => new Promise(() => {});
  await r.speak(6000);
  r.host.act({ action: 'turn_done' });
  await settle();
  assert.equal(r.last('coach:session').phase, 'thinking');
  assert.equal(r.host.recording(), false);
  r.fire(6000);
  await settle();
  let card = r.last('coach:session');
  assert.deepEqual([card.phase, card.turn, card.noAi], ['listening', 2, true]);
  assert.ok(card.says && !/Who pays/.test(card.says), 'a set question of the scene');
  assert.ok(r.logged('reply fallback timeout'));
  assert.equal(r.host.recording(), true, 'the conversation goes on');
  // Failed.
  r.flags.line = () => { throw new Error('boom'); };
  await r.speak(6000);
  r.host.act({ action: 'turn_done' });
  await settle();
  card = r.last('coach:session');
  assert.deepEqual([card.phase, card.turn, card.noAi], ['listening', 3, true]);
  assert.ok(r.logged('reply fallback failed'));
  // An answer that is not the form.
  r.flags.line = 'Sure! Here is a question for you.';
  await r.speak(6000);
  r.host.act({ action: 'turn_done' });
  await settle();
  card = r.last('coach:session');
  assert.deepEqual([card.phase, card.turn, card.noAi], ['listening', 4, true]);
  assert.ok(r.logged('reply fallback unusable'));
  // And a good one again: the mark goes.
  r.flags.line = LINE;
  await r.speak(6000);
  r.host.act({ action: 'turn_done' });
  await settle();
  card = r.last('coach:session');
  assert.deepEqual([card.phase, card.turn, card.noAi], ['listening', 5, false]);
  assert.match(card.says, /Who pays for it today\?/);
  r.host.act({ action: 'cancel' });
  // One model call a turn, and the ledger's note is a code.
  for (const rec of r.ledger) assert.match(rec.note, /^(opener|reply|pref)? ?(ok|no_ai|timeout|failed)$/);

  // No AI at all: said once, in plain words, and the practice still runs and ends.
  const x = rig(t);
  x.flags.llmReady = false;
  await x.conversation();
  const first = x.last('coach:session');
  assert.deepEqual(first.lines, [COPY.noAiSet]);
  assert.equal(typeof first.says, 'string');
  assert.ok(x.logged('reply fallback no_ai'));
  await x.turn();
  assert.equal(x.engine.session.state().turn, 2);
  assert.equal(x.all('coach:session').filter((m) => m.lines.includes(COPY.noAiSet)).length, 1, 'said once, not at every turn');
  assert.equal(await x.practise(), 2);
  assert.equal(x.host.active(), false);
  assert.equal(x.rows('session', 'end').pop().fb, 'local');
  assert.equal(x.model.length, 0);
});

test('Cancel while the feedback is on its way waits up to 3 s and keeps it', async (t) => {
  const r = rig(t);
  r.host.page.setup({ goal: 'Explain my startup clearly in investor meetings' });
  let go = null;
  r.flags.reply = () => new Promise((res) => { go = res; });
  r.host.page.start({ minutes: 3 });
  await r.turn(40000);
  assert.equal(r.last('coach:session').phase, 'feedback');
  assert.ok(r.has(8000), 'the feedback call has its 8 seconds');
  r.host.act({ action: 'cancel' });               // a moment before the feedback arrives
  assert.equal(r.host.active(), true, 'the practice is not thrown away');
  assert.ok(r.has(3000));
  r.host.act({ action: 'cancel' });
  assert.equal(r.timers.filter((x) => x.ms === 3000).length, 1, 'a second press waits on the same 3 seconds');
  go(FEEDBACK);
  await settle();
  assert.equal(r.host.active(), false);
  const card = r.last('coach:session');
  assert.equal(card.phase, 'ended');
  assert.ok(card.lines.some((l) => /You led with the point/.test(l)), 'the feedback is shown');
  assert.equal(r.has(3000), false);
  const kept = r.store.read().sessions[0];
  assert.equal(kept.rounds[0].feedback.source, 'ai');
  const end = r.rows('session', 'end')[0];
  assert.deepEqual([end.fb, end.credit, end.turns], ['ai', 'full', '1']);
  assert.ok(r.logged('feedback ok 0ms'));

  // Nothing within the 3 seconds: an ordinary cancel, and a late answer changes nothing.
  const x = rig(t);
  x.host.page.setup({ goal: 'Explain my startup clearly in investor meetings' });
  let late = null;
  x.flags.reply = () => new Promise((res) => { late = res; });
  x.host.page.start({ minutes: 3 });
  await x.turn(40000);
  assert.equal(x.last('coach:session').phase, 'feedback');
  x.host.act({ action: 'cancel' });
  x.fire(3000);
  assert.equal(x.host.active(), false);
  assert.equal(x.rows('session', 'end')[0].end, 'cancel');
  assert.ok(x.logged('feedback late'));
  const n = x.sent.length;
  late(FEEDBACK);
  await settle();
  assert.equal(x.sent.length, n, 'the late feedback is dropped');
  assert.equal(x.rows('session', 'end').length, 1);
});

test('the mic is closed while Nūs speaks: off before coach:say, on again after `said` and a short tail', async (t) => {
  const r = rig(t);
  r.flags.voice = true;
  await r.ready();
  r.sent.length = 0;
  r.host.page.start({ minutes: 5 });
  await settle();
  // The opener: shown, said, and the mic is not open.
  assert.equal(r.last('coach:session').phase, 'replying');
  const say = r.last('coach:say');
  assert.match(say.id, /^y\d+$/);
  assert.equal(say.text, r.last('coach:session').says);
  assert.deepEqual(Object.keys(say).sort(), ['id', 'text']);
  assert.equal(r.all('coach:mic').some((m) => m.on), false, 'the mic has not opened before the line');
  assert.equal(r.host.recording(), false);
  r.host.pcm(sound(3000, true));                  // Nūs in the room: nothing is recorded
  assert.equal(r.all('coach:session').some((m) => m.heard), false);
  // A `said` for another line changes nothing.
  r.host.act({ id: 'y999', action: 'said', value: 'ok' });
  assert.equal(r.host.recording(), false);
  r.host.act({ id: say.id, action: 'said', value: 'ok' });
  assert.equal(r.host.recording(), false, 'not yet: the tail of the line');
  r.fire(350);
  assert.equal(r.host.recording(), true);
  assert.deepEqual(r.last('coach:mic'), { on: true });
  assert.equal(r.last('coach:session').phase, 'listening');
  assert.ok(r.logged('say 0ms'));
  // Every line after a turn: mic off, then the say, then on again.
  await r.speak(6000);
  r.host.act({ action: 'turn_done' });
  await settle();
  const order = r.sent.map((s) => (s.channel === 'coach:mic' ? (s.payload.on ? 'on' : 'off') : s.channel === 'coach:say' ? 'say' : null)).filter(Boolean);
  assert.deepEqual(order, ['say', 'on', 'off', 'say']);
  // No voice after all (the Knot says so at once): the turn opens with no tail.
  const y2 = r.waitingSay();
  r.host.act({ id: y2.id, action: 'said', value: 'no_voice' });
  assert.equal(r.has(350), false);
  assert.equal(r.host.recording(), true);
  assert.ok(r.logged('say 0ms no_voice'));
  // The Knot never answers: the host's own wait ends it.
  await r.speak(6000);
  r.host.act({ action: 'turn_done' });
  await settle();
  const y3 = r.waitingSay();
  assert.equal(r.host.recording(), false);
  r.fire(Math.min(60000, 10000 + 90 * y3.text.length) + 2000);
  assert.equal(r.host.recording(), true);
  assert.ok(r.logged('say 0ms timeout'));
  // "Say that again": the turn waits, the same line is said, and the turn goes on with what it had.
  r.host.pcm(sound(2000, true));
  r.host.act({ action: 'repeat' });
  const again = r.last('coach:say');
  assert.notEqual(again.id, y3.id);
  assert.equal(again.text, y3.text);
  assert.equal(r.host.recording(), false);
  assert.equal(r.last('coach:session').phase, 'replying');
  r.host.act({ id: again.id, action: 'said', value: 'ok' });
  r.fire(350);
  assert.equal(r.host.recording(), true);
  assert.equal(r.engine.session.state().turn, 3, 'the same turn');
  r.host.pcm(sound(2400, false));                 // the 2 s said before the repeat still count
  assert.equal(r.host.recording(), false, 'the turn ended on the quiet');
  await settle();
  assert.ok(r.logged('turn 3 quiet'));
  r.host.act({ action: 'cancel' });
  assert.equal(r.waitingSay() && r.has(350), false);
});

test('voice off shows the line and opens the turn at once; captions off sends the count and none of the words', async (t) => {
  const r = rig(t);
  r.flags.voice = true;                           // there is a voice, and the person turned it off
  await r.ready();
  assert.deepEqual(r.host.page.prefsSet({ voice: false, caption: false }).changes.map((c) => [c.key, c.changed]), [['voice', true], ['caption', true]]);
  const says = r.all('coach:say').length;
  r.host.page.start({ minutes: 3 });
  await settle();
  assert.equal(r.all('coach:say').length, says, 'nothing is sent to be said');
  const card = r.last('coach:session');
  assert.equal(card.phase, 'listening');
  assert.match(card.says, /Who pays for it today\?/, 'the line is on the card');
  assert.equal(card.caption, false);
  assert.equal(r.host.recording(), true);
  await r.turn();
  const heard = r.all('coach:session').filter((m) => m.caption === false && m.heard);
  assert.ok(heard.length >= 1 && heard.some((m) => m.heard.words > 0), 'the count is shown');
  for (const m of heard) assert.deepEqual(Object.keys(m.heard), ['words'], 'and no tail');
  assert.equal(r.all('coach:session').filter((m) => m.caption === false).some((m) => /small shops|price faster/.test(JSON.stringify(m))), false);
  r.host.act({ action: 'cancel' });
  // Captions on again: the last few words ride along, eight at most.
  r.host.page.prefsSet({ caption: true });
  r.clock.t += 60 * MIN;
  r.host.page.start({ minutes: 3 });
  await settle();
  await r.turn();
  const tails = r.all('coach:session').filter((m) => m.heard && m.heard.tail);
  assert.ok(tails.length >= 1);
  for (const m of tails) assert.ok(m.heard.tail.split(' ').length <= 8 && WORDS.includes(m.heard.tail.split(' ').slice(-2).join(' ')));
  r.host.act({ action: 'cancel' });
});

test('coach:session version 2: every phase in order, the same fields in every message', async (t) => {
  const r = rig(t);
  r.flags.voice = true;
  await r.ready();
  r.sent.length = 0;
  r.host.page.start({ minutes: 3 });
  await settle();
  assert.equal(await r.practise(), 3);
  const msgs = r.all('coach:session');
  const phases = msgs.map((m) => m.phase).filter((p, i, a) => p !== a[i - 1]);
  assert.deepEqual(phases, ['intro', 'replying', 'listening', 'processing', 'thinking', 'replying', 'listening', 'processing', 'thinking', 'replying', 'listening', 'processing', 'feedback', 'ended']);
  for (const m of msgs) assert.deepEqual(Object.keys(m).sort(), SESSION_KEYS, m.phase);
  for (const m of msgs) assert.equal(m.shape, 'conversation');
  for (const m of msgs) assert.deepEqual([m.objective.kind, typeof m.scenario.role, typeof m.scenario.setting], ['pitching', 'string', 'string']);
  assert.deepEqual([...new Set(msgs.filter((m) => m.phase !== 'ended').map((m) => m.of))], [3]);
  assert.deepEqual([...new Set(msgs.filter((m) => m.phase === 'listening').map((m) => m.turn))], [1, 2, 3]);
  // What was heard is on the card only while the turn is open or being written down.
  for (const m of msgs) if (m.heard) assert.ok(['listening', 'processing'].includes(m.phase));
  // The last card: the feedback, the question, and nothing of the conversation.
  const end = msgs[msgs.length - 1];
  assert.deepEqual([end.says, end.heard, end.error, end.ask], [null, null, null, 'useful']);
  assert.ok(end.lines.length >= 1 && end.lines.length <= 3);
});

test('several things to practise and none named: the Knot asks which; Later counts nothing', async (t) => {
  const r = rig(t);
  r.host.act({ action: 'setup_goals', value: { kinds: ['pitching', 'storytelling', 'nonsense'], text: 'Robotics demo day' } });
  const list = r.engine.objectives.list();
  assert.deepEqual(list.map((o) => [o.kind, o.primary]), [['pitching', true], ['storytelling', false], ['custom', false]]);
  assert.equal(list[2].label, 'Robotics demo day');
  assert.deepEqual(r.rows('setup'), [{ from: 'knot', state: 'on' }]);
  const [pitch, story, robo] = list.map((o) => o.id);
  // The menu's Start, "let's practise", the page's button with no objective: all ask.
  r.host.act({ id: null, action: 'start', value: null, source: 'menu' });
  let card = r.last('coach:card');
  assert.equal(card.kind, 'pick');
  assert.deepEqual(card.objectives.map((o) => o.id), [pitch, story, robo]);
  assert.deepEqual(card.objectives.map((o) => o.label), ['Pitching', 'Storytelling', 'Robotics demo day']);
  assert.equal(card.objective, pitch, 'the engine\'s pick is the one marked');
  assert.equal(typeof card.why, 'string');
  assert.deepEqual([card.minutes, card.lengths], [3, [1, 3, 5, 10]]);
  assert.equal(r.host.active(), false);
  // Later: the card closes and nothing at all is counted.
  r.host.act({ id: card.id, action: 'later' });
  assert.equal(r.host.state().card, null);
  assert.deepEqual([r.rows('offer').length, r.rows('session').length, r.store.read().sessions.length], [0, 0, 0]);
  assert.equal(JSON.stringify(r.store.read().offers || {}).includes('later'), false);
  // By voice, then a pick and Start on the card.
  assert.equal(await r.host.takes('let\'s practise', 'voice'), true);
  card = r.last('coach:card');
  assert.equal(card.kind, 'pick');
  r.host.act({ id: card.id, action: 'pick_objective', value: 'not-one-of-them' });
  r.host.act({ id: card.id, action: 'pick_objective', value: story });
  r.host.act({ id: card.id, action: 'start', value: 5 });
  assert.equal(r.host.active(), true);
  assert.equal(r.engine.session.state().objective.id, story);
  assert.deepEqual(r.rows('session', 'start'), [{ phase: 'start', start: 'manual', plan: '5', nth: '1', kind: 'storytelling', shape: 'solo' }]);
  r.host.act({ action: 'cancel' });
  // Start that names its objective asks nothing: the card's button, the page, a sentence.
  r.host.act({ id: null, action: 'start', value: 3, objective: robo });
  assert.equal(r.engine.session.state().objective.id, robo);
  assert.equal(r.rows('session', 'start').pop().kind, 'custom', 'a custom objective\'s own words are never a stats value');
  r.host.act({ action: 'cancel' });
  assert.deepEqual(r.host.page.start({ minutes: 3 }), { ok: false, reason: 'pick' });
  assert.equal(r.last('coach:card').kind, 'pick');
  assert.deepEqual(r.host.page.start({ minutes: 3, objective: pitch }), { ok: true, reason: null });
  assert.equal(r.engine.session.state().objective.id, pitch);
  r.host.act({ action: 'cancel' });
  assert.equal(await r.host.takes('practise storytelling', 'voice'), true);
  assert.equal(r.engine.session.state().objective.id, story);
  r.host.act({ action: 'cancel' });
  // A paused one says so; one that is gone says so.
  assert.equal(r.host.page.objectivePause({ id: story }).ok, true);
  assert.deepEqual(r.host.page.start({ minutes: 3, objective: story }), { ok: false, reason: 'paused' });
  assert.equal(r.last('coach:card').text, COPY.objectivePaused);
  assert.deepEqual(r.host.page.start({ minutes: 3, objective: 'o-none' }), { ok: false, reason: 'no_objective' });
  assert.equal(r.last('coach:card').text, COPY.objectiveGone);
});

test('objectives by sentence: add, main, pause and resume apply with Undo; remove asks first', async (t) => {
  const r = rig(t);
  r.host.page.setup({ goal: 'Pitching' });
  const kinds = () => r.engine.objectives.list().filter((o) => o.status !== 'removed').map((o) => o.kind + (o.primary ? '*' : '') + (o.status === 'paused' ? ' paused' : ''));
  assert.deepEqual(kinds(), ['pitching*']);
  assert.equal(await r.host.takes('I also want to get better at storytelling', 'voice'), true);
  assert.deepEqual(kinds(), ['pitching*', 'storytelling']);
  let card = r.last('coach:card');
  assert.equal(card.kind, 'changed');
  assert.equal(typeof card.undoId, 'string', 'said back with Undo');
  assert.deepEqual(r.rows('setup').pop(), { from: 'voice', state: 'objective_added' });
  assert.equal(await r.host.takes('make storytelling my main objective', 'voice'), true);
  assert.deepEqual(kinds(), ['storytelling*', 'pitching']);
  assert.equal(await r.host.takes('pause pitching practice for now', 'voice'), true);
  assert.deepEqual(kinds(), ['storytelling*', 'pitching paused']);
  assert.equal(await r.host.takes('resume pitching', 'voice'), true);
  assert.deepEqual(kinds(), ['storytelling*', 'pitching']);
  // Remove: asked first, and nothing goes on No.
  assert.equal(await r.host.takes('stop working on pitching', 'voice'), true);
  card = r.last('coach:card');
  assert.equal(card.kind, 'confirm');
  assert.deepEqual(kinds(), ['storytelling*', 'pitching']);
  r.host.act({ id: card.id, action: 'confirm_no' });
  assert.deepEqual(kinds(), ['storytelling*', 'pitching']);
  assert.equal(await r.host.takes('stop working on pitching', 'voice'), true);
  r.host.act({ id: r.last('coach:card').id, action: 'confirm_yes' });
  assert.deepEqual(kinds(), ['storytelling*']);
  assert.deepEqual(r.rows('setup').pop(), { from: 'card', state: 'objective_removed' });
  // The typed box on the page: the same, with the Yes coming back as a patch.
  const add = await r.host.page.say('add interviews');
  assert.equal(add.changed, true);
  assert.deepEqual(kinds(), ['storytelling*', 'interviews']);
  const gone = await r.host.page.say('remove interviews');
  assert.equal(gone.changed, false);
  assert.equal(gone.confirm.patch.objective.op, 'remove');
  assert.deepEqual(kinds(), ['storytelling*', 'interviews']);
  assert.equal(r.host.page.prefsSet(gone.confirm.patch).changes[0].changed, true);
  assert.deepEqual(kinds(), ['storytelling*']);
  assert.throws(() => r.host.page.prefsSet({ objective: { op: 'explode', kind: 'pitching' } }), /could not be read/);
  assert.throws(() => r.host.page.prefsSet({ objective: { op: 'add', kind: 'juggling' } }), /could not be read/);
  // The one being practised cannot be removed or paused under the practice.
  const story = r.engine.objectives.list()[0].id;
  r.host.page.start({ minutes: 3, objective: story });
  assert.equal(r.host.active(), true);
  assert.throws(() => r.host.page.objectiveRemove(story), new RegExp(COPY.objectiveInUse.slice(0, 30)));
  assert.throws(() => r.host.page.objectivePause({ id: story }), new RegExp(COPY.objectiveInUse.slice(0, 30)));
  assert.equal(await r.host.takes('stop working on storytelling', 'voice'), true);
  assert.equal(r.host.active(), true, 'the practice goes on');
  assert.deepEqual(kinds(), ['storytelling*']);
  r.host.act({ action: 'cancel' });
});

test('"what should I practise today?" is the engine\'s pick with its reason and Start; the tip is marked used', async (t) => {
  const r = rig(t);
  r.host.page.setup({ goal: 'Pitching' });
  r.host.page.objectiveAdd({ kind: 'storytelling' });
  const rec = r.engine.recommend();
  assert.ok(rec && rec.objective && rec.line && rec.why);
  assert.deepEqual(r.host.page.recommend(), { objective: rec.objective, label: rec.label, line: rec.line, why: rec.why });
  const tipState = () => { const d = r.store.read().discovery; return JSON.stringify(d && (d.coach_recommend || (d.caps && d.caps.coach_recommend) || (d.tips && d.tips.coach_recommend)) || null); };
  assert.equal(/used/.test(tipState()), false, 'the page reading it is not the person asking');
  assert.equal(await r.host.takes('what do you think I should practise today?', 'voice'), true);
  const card = r.last('coach:card');
  assert.equal(card.text, rec.line + '. ' + rec.why);
  assert.deepEqual(card.buttons, [{ id: 'pick0', label: COPY.startLabel }]);
  assert.match(tipState(), /used/);
  // Its Start starts that one: no second question.
  r.host.act({ id: card.id, action: 'pick', value: 0 });
  assert.equal(r.host.active(), true);
  assert.equal(r.engine.session.state().objective.id, rec.objective);
  r.host.act({ action: 'cancel' });
  // On the page's typed box it is one line.
  const typed = await r.host.page.say('what should I practise today');
  assert.equal(typed.say, r.engine.recommend().line + '. ' + r.engine.recommend().why);
  // Nothing set up: it says so.
  const x = rig(t);
  assert.equal(x.host.page.recommend(), null);
});

test('"practise storytelling" when it is not on the list asks: add it and start', async (t) => {
  const r = rig(t);
  r.host.page.setup({ goal: 'Pitching' });
  assert.equal(await r.host.takes('practise storytelling', 'voice'), true);
  let card = r.last('coach:card');
  assert.equal(card.kind, 'confirm');
  assert.equal(card.text, COPY.addAndStart('Storytelling'));
  assert.equal(r.host.active(), false);
  assert.equal(r.engine.objectives.list().length, 1, 'nothing is added before Yes');
  r.host.act({ id: card.id, action: 'confirm_no' });
  assert.equal(r.engine.objectives.list().length, 1);
  assert.equal(await r.host.takes('practise storytelling', 'voice'), true);
  card = r.last('coach:card');
  r.host.act({ id: card.id, action: 'confirm_yes' });
  assert.deepEqual(r.engine.objectives.list().map((o) => o.kind), ['pitching', 'storytelling']);
  assert.equal(r.host.active(), true);
  assert.equal(r.engine.session.state().objective.kind, 'storytelling');
  assert.deepEqual(r.rows('setup').pop(), { from: 'card', state: 'objective_added' });
  r.host.act({ action: 'cancel' });
});

test('the page: view and start take objects, and the seven objective calls map to the engine', async (t) => {
  const r = rig(t);
  r.host.page.setup({ goal: 'Pitching' });
  const added = r.host.page.objectiveAdd({ kind: 'custom', text: '  Robotics   demo day ' });
  assert.equal(added.ok, true);
  assert.deepEqual(r.rows('setup').pop(), { from: 'mynus', state: 'objective_added' });
  const robo = added.id;
  const pitch = r.engine.objectives.list().find((o) => o.kind === 'pitching').id;
  assert.equal(r.engine.objectives.list().find((o) => o.id === robo).label, 'Robotics demo day');
  assert.throws(() => r.host.page.objectiveAdd({ kind: 'custom', text: '  ' }), /own words/);
  assert.throws(() => r.host.page.objectiveAdd({ kind: 'juggling' }), /Pick what/);
  assert.throws(() => r.host.page.objectiveAdd({ kind: 'pitching' }), /already on your list/);
  assert.equal(r.host.page.objectiveEdit({ id: robo, text: 'Robotics finals' }).ok, true);
  assert.throws(() => r.host.page.objectiveEdit({ id: robo, text: '' }), /new words/);
  assert.equal(r.host.page.objectivePrimary(robo).ok, true);
  assert.equal(r.engine.objectives.list().find((o) => o.primary).id, robo);
  assert.equal(r.host.page.objectivePause({ id: pitch, until: '2026-12-12' }).ok, true);
  assert.throws(() => r.host.page.objectivePause({ id: pitch, until: 'Friday' }), /day could not be read/);
  assert.equal(r.engine.objectives.list().find((o) => o.id === pitch).status, 'paused');
  assert.equal(r.host.page.objectiveResume(pitch).ok, true);
  assert.equal(r.engine.objectives.list().find((o) => o.id === pitch).status, 'active');
  // view: an object with the month and the objective filter; a bare month still works.
  const v = r.host.page.view({ month: '2026-12', objective: robo });
  assert.deepEqual([v.on, v.status], [true, 'ok']);
  assert.ok(Array.isArray(v.objectives) && v.objectives.length === 2);
  assert.equal(r.host.page.view('2026-12').on, true);
  assert.equal(r.host.page.view().on, true);
  // start: an object; a bare number still works (and here asks which, with two to choose from).
  assert.throws(() => r.host.page.start({ minutes: 4, objective: robo }), /1, 3, 5 or 10/);
  assert.deepEqual(r.host.page.start(3), { ok: false, reason: 'pick' });
  assert.deepEqual(r.host.page.start({ minutes: 3, objective: robo }), { ok: true, reason: null });
  r.host.act({ action: 'cancel' });
  // remove: the pick card that named it comes down, the stats row is fixed words.
  r.host.page.start({ minutes: 3 });
  const pick = r.last('coach:card');
  assert.equal(pick.kind, 'pick');
  assert.equal(r.host.page.objectiveRemove(pitch).ok, true);
  assert.deepEqual(r.last('coach:clear'), { id: pick.id });
  assert.deepEqual(r.rows('setup').pop(), { from: 'mynus', state: 'objective_removed' });
  assert.equal(r.host.page.objectiveRemove('o-none').ok, false);
  // No log line, stats row or card title carries a word of the objective.
  assert.equal(/robotics|finals|demo day/i.test(JSON.stringify({ logs: r.logs, stats: r.stats })), false);
});

test('one offer budget whatever the number of objectives: one offer, naming one, with Switch among the rest', async (t) => {
  const one = rig(t);
  one.host.page.setup({ goal: 'Pitching' });
  const many = rig(t);
  many.host.act({ action: 'setup_goals', value: { kinds: ['pitching', 'storytelling', 'interviews'] } });
  const [pitch, story] = many.engine.objectives.list().map((o) => o.id);
  // The same day for both: every chance to offer is taken, and the count is the same.
  const day = async (r) => {
    let shown = 0;
    for (let i = 0; i < 12; i++) {
      r.clock.t += 50 * MIN;
      if (r.host.cue('drift', { feedInFront: true, feeds: ['Instagram'], personHere: true }) === true) {
        const of = r.last('coach:offer');
        r.host.act({ id: of.id, action: 'shown' });
        shown++;
        r.host.act({ id: of.id, action: 'later' });
      }
    }
    return shown;
  };
  const a = await day(one), b = await day(many);
  assert.ok(a >= 1, 'offers are made');
  assert.equal(b, a, 'three objectives get the same number of offers as one');
  assert.equal(many.rows('offer').length, one.rows('offer').length);
  // The offer names one objective and lists the others for Switch.
  const of = many.all('coach:offer')[0];
  assert.equal(of.objective.id, pitch);
  assert.deepEqual(of.objectives.map((o) => o.label), ['Pitching', 'Storytelling', 'Interviews']);
  assert.equal(one.all('coach:offer')[0].objective.label, 'Pitching');
  // Start on an offer, after Switch: that objective, and no pick card in between.
  many.clock.t += 26 * 60 * MIN;
  assert.equal(many.host.cue('drift', { feedInFront: true, feeds: ['Instagram'], personHere: true }), true);
  const again = many.last('coach:offer');
  many.host.act({ id: again.id, action: 'shown' });
  many.host.act({ id: again.id, action: 'pick_objective', value: story });
  const cards = many.all('coach:card').length;
  many.host.act({ id: again.id, action: 'start', value: 3 });
  assert.equal(many.host.active(), true);
  assert.equal(many.engine.session.state().objective.id, story);
  assert.equal(many.all('coach:card').length, cards, 'no second question');
  assert.deepEqual(many.rows('offer').pop(), { cue: 'drift', answer: 'start', mins: '3' });
  many.host.act({ action: 'cancel' });
});

test('the conversation stays in memory: no word of either side in a log, a stats row, the ledger or on another channel', async (t) => {
  const r = rig(t);
  r.flags.voice = true;
  await r.conversation(5);
  assert.equal(await r.practise(), 5);
  assert.equal(r.host.active(), false);
  const quiet = JSON.stringify({ logs: r.logs, stats: r.stats, ledger: r.ledger });
  assert.equal(/small shops|price faster|whole idea|Who pays|That is a start|led with the point/i.test(quiet), false);
  for (const l of r.logs) assert.match(l, /^\[coach\] [a-z0-9_ =.]+$/);
  for (const [, row] of r.stats) for (const v of Object.values(row)) assert.match(String(v), /^[a-z0-9_]{1,20}$/);
  for (const s of r.sent) assert.match(s.channel, /^coach:(offer|session|card|mic|clear|say)$/);
  // Stats: the kind, the shape and the turns as a band.
  const end = r.rows('session', 'end').pop();
  assert.deepEqual([end.kind, end.shape, end.turns, end.credit], ['pitching', 'conversation', '5plus', 'full']);
  // Section 10's lines are there, codes and numbers only.
  for (const want of ['turn 1 open', 'turn 5 quiet', 'reply ok 0ms', 'say 0ms', 'feedback ok 0ms', 'end done credit=full']) assert.ok(r.logged(want), want);
  // On disk: the model's lines nowhere, the person's words only as the one evidence quote.
  for (const f of fs.readdirSync(path.dirname(r.file))) {
    const text = fs.readFileSync(path.join(path.dirname(r.file), f), 'utf8');
    assert.equal(/Who pays|That is a start|small shops|whole idea/.test(text), false, f);
  }
  // One model call a turn: the opener, a reply after each turn but the last, and one feedback.
  const conv = r.model.slice(1);                  // after the starting point's one feedback call
  assert.equal(conv.filter((p) => /exactly these keys: react, ask/.test(p.system)).length, 5);
  assert.equal(conv.length, 6);
});

test('"add another practice" with nothing named shows what can be added, one tap each; it never adds "another"', async (t) => {
  const r = rig(t);
  r.host.page.setup({ goal: 'Pitching' });
  r.host.page.objectiveAdd({ kind: 'storytelling' });
  const live = () => r.engine.objectives.list().filter((o) => o.status !== 'removed');
  assert.equal(await r.host.takes('add another practice', 'voice'), true);
  assert.equal(live().length, 2, 'nothing was added by the sentence itself');
  const card = r.last('coach:card');
  assert.equal(card.text, COPY.addWhich);
  assert.deepEqual(card.buttons.map((b) => b.label), ['Public speaking', 'Interviews', 'Everyday conversation', 'Explaining ideas', 'Work conversations', 'Thinking on your feet'], 'the kinds not on the list yet');
  r.host.act({ id: card.id, action: 'pick', value: 1 });
  assert.deepEqual(live().map((o) => o.kind).sort(), ['interviews', 'pitching', 'storytelling']);
  assert.equal(live().some((o) => /another/i.test(String(o.label) + String(o.text))), false);
  // On the page's typed box it is one line, and nothing changes.
  const typed = await r.host.page.say('add another practice');
  assert.match(typed.say, /^You can add: Public speaking, Everyday conversation, /);
  assert.equal(typed.changed, false);
  assert.equal(live().length, 3);
});

test('a mic error, Done or the feedback while Nūs speaks another line leaves the clock running and the hard stop armed', async (t) => {
  // Nūs answers something else while a turn is open (an ask on the talk key, a reminder): the
  // practice clock is paused and the hard stop put away until that line is over.
  const r = rig(t);
  await r.conversation();
  r.host.speaking(4000);
  assert.equal(r.engine.session.state().paused, true);
  assert.equal(r.host.recording(), false);
  // The microphone stops in that moment.
  r.host.act({ action: 'mic_error' });
  assert.equal(r.last('coach:session').phase, 'error');
  assert.equal(r.last('coach:session').error.code, 'mic');
  let st = r.engine.session.state();
  assert.equal(st.paused, false, 'the clock runs again');
  assert.deepEqual(r.timers.map((x) => x.ms), [st.timeLeftMs], 'and the hard stop is the one timer left');
  // Nobody presses anything: the practice still ends by itself at the planned time.
  r.clock.t += st.timeLeftMs;
  r.fire(st.timeLeftMs);
  await settle();
  assert.equal(r.host.active(), false, 'it ended at its planned time');
  assert.equal(r.last('coach:session').phase, 'ended');
  assert.equal(r.rows('session', 'end').length, 2);
  assert.equal(r.timers.length, 0);

  // Try again after the same moment: the turn opens with its own clocks and the hard stop.
  const x = rig(t);
  await x.conversation();
  x.host.speaking(4000);
  x.host.act({ action: 'mic_error' });
  x.host.act({ action: 'retry_turn' });
  st = x.engine.session.state();
  assert.deepEqual([x.host.recording(), st.paused], [true, false]);
  assert.ok(x.has(90000) && x.has(st.timeLeftMs));
  x.host.act({ action: 'cancel' });

  // With the talk key down the clock stays held, and runs again when the key comes up.
  const k = rig(t);
  await k.conversation();
  k.host.talkKey(true);
  k.host.speaking(4000);
  k.host.act({ action: 'mic_error' });
  assert.equal(k.engine.session.state().paused, true, 'the key holds the clock');
  k.host.talkKey(false);
  st = k.engine.session.state();
  assert.equal(st.paused, false);
  assert.ok(k.has(st.timeLeftMs), 'the hard stop is armed again');
  k.host.act({ action: 'cancel' });

  // Done while Nūs speaks, with a turn already done: the feedback is asked for with the clock running.
  const y = rig(t);
  await y.conversation();
  await y.speak(6000);
  y.host.act({ action: 'turn_done' });
  await settle();
  assert.equal(y.engine.session.state().turn, 2);
  let go = null;
  y.flags.reply = () => new Promise((res) => { go = res; });
  y.host.speaking(4000);
  assert.equal(y.engine.session.state().paused, true);
  y.host.act({ action: 'done' });
  await settle();
  assert.equal(y.last('coach:session').phase, 'feedback');
  st = y.engine.session.state();
  assert.equal(st.paused, false, 'the clock is not left paused under the feedback');
  assert.ok(y.has(st.timeLeftMs), 'and the hard stop is there');
  go(FEEDBACK);
  await settle();
  assert.equal(y.host.active(), false);
  assert.equal(y.timers.length, 0);
});
