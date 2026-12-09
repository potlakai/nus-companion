// Fix round 1 for the speaking coach's host (companion/src/coach/host.js), over the real growth
// store, engine, prefs and discovery with a fake Knot, mic, speech model, AI and hand-fired timers.
// Each test is one finding from the privacy review or review B, as a sequence that failed before.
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
const { createPieces, FRAME_BYTES, FRAME_MS } = require('../src/coach/pieces');

const MIN = 60000;
const MARK = 'quixotic marmoset';
const REPLY = JSON.stringify({ well: 'You led with the point.', evidence: 'none', try: 'Stop after one example.', met: 'yes', applied: null, tag: 'too_long' });
function sound(ms, loud) {
  const buf = Buffer.alloc((ms / FRAME_MS) * FRAME_BYTES);
  if (loud) for (let i = 0; i < buf.length; i += 2) buf.writeInt16LE((i / 2) % 2 ? 3000 : -3000, i);
  return buf;
}
const settle = async (n = 40) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

function rig(t, o = {}) {
  const dir = o.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'nus-coach-round1-'));
  if (!o.dir) t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'companion', 'growth.json');
  const clock = o.clock || { t: Date.UTC(2026, 11, 8, 15) };
  const now = () => clock.t;
  const store = createGrowthStore({ file, now });
  const caps = { canSeeFront: true, canHoldFeeds: true, hasMic: true, hasSpeech: true, platform: 'win32' };
  const real = createEngine({ store, now, tz: 0, caps: () => caps, prefs, changes, discovery, flags: { trend: false } });
  const flags = { busy: null, free: true, llmReady: true, reply: REPLY, cardUp: false, inviteOver: 0, shownFalse: false, notSaved: false, deleted: 0, down: [], opened: [] };
  // The real engine, with two answers a test can force: shown() false, and a final write that did not land.
  const engine = { ...real,
    offer: { ...real.offer, shown: (id) => (flags.shownFalse ? false : real.offer.shown(id)) },
    session: { ...real.session, end: (...a) => { const r = real.session.end(...a); return flags.notSaved && r ? { ...r, saved: false, ask: null, tip: null } : r; } },
    memory: { ...real.memory, deleteAll: () => { flags.deleted++; return real.memory.deleteAll(); } } };
  const sent = [], logs = [], stats = [], hooks = [], timers = [], model = [];
  const setTimer = (fn, ms) => { const tm = { fn, ms }; timers.push(tm); return tm; };
  const clearTimer = (tm) => { const i = timers.indexOf(tm); if (i >= 0) timers.splice(i, 1); };
  const sw = { coach: true, coach_offers: true };
  const guard = { on: false, until: 0, feeds: [] };
  const guardApi = { active: () => guard.on, status: () => ({ active: guard.on, until: guard.until, feeds: guard.feeds.slice() }),
    start: (g) => { guard.on = true; guard.until = clock.t + g.minutes * MIN; guard.feeds = g.feeds.slice(); return { ok: true }; }, back: () => { guard.on = false; }, stop: () => { guard.on = false; } };
  const host = createCoachHost({
    store, engine, prefs, discovery, now, tz: () => 0, setTimer, clearTimer,
    send: (channel, payload) => sent.push({ channel, payload: JSON.parse(JSON.stringify(payload === undefined ? null : payload)) }),
    caps: () => caps, switches: () => sw, featureFlags: () => ({}),
    llm: () => ({ ready: flags.llmReady, provider: 'fake', complete: async (p) => { model.push(p); return typeof flags.reply === 'function' ? flags.reply(p) : flags.reply; } }),
    transcribe: async () => ({ text: 'so we help small shops price faster and that is the whole idea' }),
    trade: createTrade({ guard: guardApi, now, setTimer, clearTimer }),
    busy: () => flags.busy,
    cardUp: () => flags.cardUp, inviteOver: () => { flags.inviteOver++; },
    gate: { free: () => flags.free, up: () => {}, down: (how) => flags.down.push(how), personHere: () => true },
    stats: { setup: (p) => stats.push(['setup', p]), offer: (p) => stats.push(['offer', p]), session: (p) => stats.push(['session', p]) },
    hook: (kind, h) => hooks.push([kind, h]),
    engaged: () => {}, ledger: () => {}, changed: () => {}, log: (m) => logs.push(m),
    openGrowth: () => flags.opened.push('growth'), openTell: () => flags.opened.push('tell'),
    // The voice is off here: a line of Nūs is shown and the turn opens at once (coach:say has its own tests).
    voice: () => false, finishWaitMs: 2000,
  });
  const fire = (ms) => { const i = timers.findIndex((x) => x.ms === ms); assert.ok(i >= 0, 'a timer of ' + ms + ' ms (have ' + timers.map((x) => x.ms).join(',') + ')'); const [tm] = timers.splice(i, 1); tm.fn(); };
  const last = (channel) => { for (let i = sent.length - 1; i >= 0; i--) if (sent[i].channel === channel) return sent[i].payload; return null; };
  const rows = (kind, phase) => stats.filter((s) => s[0] === kind && (!phase || s[1].phase === phase)).map((s) => s[1]);
  const cards = () => sent.filter((s) => s.channel === 'coach:card').map((s) => s.payload);
  return { dir, file, clock, store, engine, host, sent, logs, stats, hooks, timers, model, sw, flags, fire, last, rows, cards };
}
function setUp(r) { r.host.page.setup({ goal: 'Explain my startup clearly in investor meetings' }); }
// 35 seconds of speech, written down a piece at a time, then Done.
async function speakAndDone(r) {
  for (let i = 0; i < 7; i++) { r.host.pcm(sound(5000, true)); r.host.pcm(sound(800, false)); await settle(6); }
  r.clock.t += 45000;
  r.host.act({ action: 'done' });
  await settle();
}
// The first practice is the one-turn baseline; this gets it out of the way.
async function baseline(r) {
  r.host.page.start(3);
  await speakAndDone(r);
  assert.equal(r.host.active(), false, 'the baseline is one turn');
  r.clock.t += 60 * MIN;
}
// Round 2: a conversation of three turns with its first turn spoken and still open. What happens
// when the next turn opens (the old "read pause" between two rounds) is the test's own.
async function inFirstTurn(t) {
  const r = rig(t);
  setUp(r);
  await baseline(r);
  r.host.page.start(3);
  await settle();                                  // the opener
  assert.equal(r.engine.session.state().of, 3);
  assert.equal(r.host.recording(), true);
  r.host.pcm(sound(6000, true));
  r.clock.t += 8000;
  return r;
}
// Done talking: the turn is written down, Nūs answers (the set question here) and the next turn opens.
const endTurn = async (r) => { r.host.act({ action: 'turn_done' }); await settle(); };
const quiet = (r) => JSON.stringify({ logs: r.logs, stats: r.stats, hooks: r.hooks });

test('P-B1: a sentence the gate took leaves the coach only when the model read it and said "none"', async (t) => {
  const r = rig(t);
  setUp(r);
  const s = (n) => 'please make my practice feel like a ' + MARK + ' ' + n;
  assert.equal(r.host.gates(s(1)), true, 'the gate takes it, and only the model can read it');
  // The model reads it and says it is not about the coach at all: an ordinary ask, said once.
  r.flags.reply = '{"setting":"none"}';
  assert.equal(await r.host.takes(s(1), 'voice'), false);
  assert.equal(r.cards().length, 0, 'the coach says nothing about a sentence that is not its own');
  assert.equal(r.host.gates(s(1)), false, 'and the same words are not asked about twice');
  // No AI, a failure, a time-out or an answer off the form are not that answer: the sentence stays.
  const stays = [['no AI', () => { r.flags.llmReady = false; }], ['a failure', () => { r.flags.llmReady = true; r.flags.reply = () => { throw new Error(MARK); }; }],
    ['off the form', () => { r.flags.reply = 'sure, I can do that'; }], ['a setting it cannot name', () => { r.flags.reply = '{"setting":"volume","value":3}'; }], ['unsupported', () => { r.flags.reply = '{"setting":"unsupported"}'; }]];
  let n = 2;
  for (const [name, set] of stays) {
    set();
    assert.equal(await r.host.takes(s(n++), 'voice'), true, name);
    const card = r.last('coach:card');
    assert.equal(card.text, prefs.CANT, name);
    assert.deepEqual(card.buttons.map((b) => b.label), ['What can I change?'], name);
  }
  // The button opens the list, which says how to be heard.
  r.host.act({ id: r.last('coach:card').id, action: 'pick', value: 0 });
  assert.equal(r.last('coach:card').kind, 'list');
  assert.equal(r.last('coach:card').text, 'Say practice or coach in the sentence, so I know it is for me.');
  // The model says it is a complaint: the criticism card, nothing changed until a tap.
  r.flags.reply = '{"setting":"criticism"}';
  const before = JSON.stringify(r.store.read().skills.speaking.prefs);
  assert.equal(await r.host.takes(s(n++), 'voice'), true);
  assert.equal(r.last('coach:card').text, 'Thanks for telling me. What should change?');
  assert.equal(r.last('coach:card').buttons[r.last('coach:card').buttons.length - 1].label, 'Tell the maker');
  assert.equal(JSON.stringify(r.store.read().skills.speaking.prefs), before);
  r.host.act({ id: r.last('coach:card').id, action: 'pick', value: r.last('coach:card').buttons.length - 1 });
  assert.deepEqual(r.flags.opened, ['tell']);
  // Nothing of the sentence in a log, a stats row, a card or a file.
  assert.equal(quiet(r).includes('marmoset'), false);
  assert.equal(JSON.stringify(r.sent).includes('marmoset'), false);
  assert.equal(fs.readFileSync(r.file, 'utf8').includes('marmoset'), false);
  assert.ok(r.logs.every((l) => /^\[coach\] [a-z_ ]+$/.test(l)), r.logs.join('|'));
});

test('P-B2: a coach card still on screen counts for a criticism, however old, and for nothing else', async (t) => {
  const r = rig(t);
  setUp(r);
  r.host.page.start(1);
  await speakAndDone(r);
  assert.equal(r.host.active(), false);
  r.clock.t += 5 * MIN;                            // the last card has been up for five minutes
  for (const s of ['your feedback is too harsh', 'you misheard me', 'that feedback was useless ' + MARK]) assert.equal(r.host.gates(s), false, 'no card on screen: ' + s);
  r.flags.cardUp = true;
  for (const s of ['your feedback is too harsh', 'you misheard me', 'that feedback was useless ' + MARK]) assert.equal(r.host.gates(s), true, 'the card is up: ' + s);
  for (const s of ['cancel', 'never mind', 'not today', "don't remind me until friday", 'make it 5 minutes', 'open notepad', 'this spreadsheet is useless'])
    assert.equal(r.host.gates(s), false, 'still an ordinary sentence: ' + s);
  const before = r.cards().length;
  assert.equal(await r.host.takes('your feedback is too harsh', 'voice'), true);
  assert.equal(r.cards().length, before + 1);
  assert.equal(r.last('coach:card').kind, 'criticism');
  assert.equal(r.model.filter((p) => /harsh/.test(p.turns[0].text)).length, 0, 'a clear criticism needs no model');
  assert.equal(r.store.read().skills.speaking.pauseUntil || null, null, 'and nothing was paused');
});

test('P-S2: "practise this:" typed at the Knot is the paste-in exercise, never an ordinary ask', async (t) => {
  const r = rig(t);
  setUp(r);
  const text = 'We cut quoting time for small print shops from two days to ten minutes, and ' + MARK + ' is how.';
  assert.equal(await r.host.takes('practise this: ' + text, 'typed'), true);
  assert.equal(r.host.active(), true, 'the same session the page starts');
  assert.equal(r.model.length, 0, 'the one-sentence model call never sees pasted material');
  r.host.act({ action: 'cancel' });
  // Too long: taken, and pointed at the page's box. The limit is 1,500 characters.
  const long = 'x'.repeat(1501);
  for (const head of ['practise this: ', 'rehearse this: ', 'Practice with this - ']) {
    assert.equal(await r.host.takes(head + long, 'typed'), true, head);
    assert.equal(r.host.active(), false);
    assert.equal(r.last('coach:card').text, COPY.pasteLong);
  }
  r.host.act({ id: r.last('coach:card').id, action: 'pick', value: 0 });
  assert.deepEqual(r.flags.opened, ['growth']);
  assert.equal(await r.host.takes('practise this: ' + 'y'.repeat(1500), 'typed'), true);
  assert.equal(r.host.active(), true, '1,500 is inside the limit');
  r.host.act({ action: 'cancel' });
  // The page's own box holds the same limit, and says so without a model call.
  assert.equal((await r.host.page.say('practise this: ' + long)).say, COPY.pasteLong);
  assert.equal((await r.host.page.say('practise this: hi')).say, COPY.pasteShort);
  assert.equal(r.model.length, 0);
  // The maker's switch off: still taken (never an ordinary ask), and nothing starts.
  r.sw.coach = false;
  assert.equal(await r.host.takes('practise this: ' + text, 'typed'), true);
  assert.equal(r.host.active(), false);
  assert.equal(r.last('coach:card').text, COPY.off);
  assert.equal(quiet(r).includes('marmoset'), false);
  assert.equal(fs.readFileSync(r.file, 'utf8').includes('marmoset'), false, 'pasted material is never on disk');
});

test('S1: a shown offer ends by a timer of its own; an offer the engine refuses at "shown" is dropped unseen', async (t) => {
  const r = rig(t);
  setUp(r);
  assert.equal(r.host.cue('drift', { feedInFront: true, feeds: ['Instagram'] }), true);
  const offer = r.last('coach:offer');
  assert.deepEqual(r.timers.map((x) => x.ms), [120000], 'until it is shown, the two-minute safety');
  r.host.act({ id: offer.id, action: 'shown' });
  assert.deepEqual(r.timers.map((x) => x.ms), [60000], 'once shown, one minute of its own');
  // The Knot page reloads and never says "timeout". A minute later the slot is free again.
  r.clock.t += 60000;
  r.fire(60000);
  assert.equal(r.host.offerUp(), false);
  assert.deepEqual(r.flags.down, ['ignored']);
  assert.deepEqual(r.rows('offer'), [{ cue: 'drift', answer: 'ignored' }]);
  assert.equal(r.timers.length, 0);

  const r2 = rig(t);
  setUp(r2);
  r2.host.cue('drift', { feedInFront: true, feeds: ['Instagram'] });
  const o2 = r2.last('coach:offer');
  r2.flags.shownFalse = true;                      // another card went up since it was sent
  r2.host.act({ id: o2.id, action: 'shown' });
  assert.equal(r2.host.offerUp(), false, 'the card is dropped');
  assert.deepEqual(r2.last('coach:clear'), { id: o2.id });
  assert.deepEqual(r2.flags.down, ['displaced']);
  assert.equal(r2.rows('offer').length, 0, 'and nothing is reported');
  assert.equal(r2.timers.length, 0);
});

test('S4: the next turn asks who has the mic; dictation is waited for, Hands or a meeting ends the practice', async (t) => {
  const r = await inFirstTurn(t);
  r.flags.busy = 'dictation';
  await endTurn(r);                                // the first turn is over and Nūs has answered
  assert.equal(r.engine.session.state().turn, 2);
  assert.equal(r.host.recording(), false, 'the mic stays closed under a dictation');
  assert.notDeepEqual(r.last('coach:mic'), { on: true });
  assert.equal(typeof r.last('coach:session').says, 'string', 'the line of Nūs is on the card while the turn waits');
  r.fire(1000);
  assert.equal(r.host.recording(), false, 'still dictating');
  r.flags.busy = null;
  r.fire(1000);
  assert.equal(r.host.recording(), true, 'the turn opens once the mic is free');
  assert.deepEqual(r.last('coach:mic'), { on: true });
  r.host.act({ action: 'cancel' });

  for (const why of ['hands', 'meeting', 'guide']) {
    const x = await inFirstTurn(t);
    x.flags.busy = why;
    await endTurn(x);
    assert.equal(x.host.active(), false, why + ' ends the practice');
    assert.deepEqual(x.last('coach:session').lines, [COPY.interrupted]);
    assert.equal(x.rows('session', 'end').pop().end, 'interrupted');
    assert.deepEqual(x.last('coach:mic'), { on: false });
  }
});

test('M1: a line Nus speaks between two turns is over before the next turn opens the mic', async (t) => {
  const r = await inFirstTurn(t);
  let go = null;
  r.flags.reply = () => new Promise((res) => { go = res; });   // the reply is still on its way
  await endTurn(r);
  assert.equal(r.host.state().session.phase, 'thinking');
  r.host.speaking(3000);                           // a reminder is read out
  go(REPLY);
  await settle();
  assert.equal(r.host.recording(), false, 'the turn waits for the tail');
  assert.notDeepEqual(r.last('coach:mic'), { on: true });
  r.clock.t += 3000;
  r.fire(3000);
  assert.equal(r.host.recording(), true);
  r.host.act({ action: 'cancel' });
});

test('S7: the invite keeps its card id; its slot ends with any other coach card, and its clear names it', async (t) => {
  const r = rig(t);
  const id = r.host.invite();
  assert.equal(r.last('coach:card').id, id);
  // "What can I change?" on the invite puts the list up: the invite's slot is over, and nothing clears the list.
  r.host.act({ id, action: 'customize' });
  assert.equal(r.flags.inviteOver, 1);
  assert.equal(r.last('coach:card').kind, 'list');
  assert.equal(r.host.inviteGone(), false, 'nothing left to take down');
  assert.equal(r.sent.some((s) => s.channel === 'coach:clear'), false);

  // Its minute passes with the invite still up: cleared by its own id.
  const r2 = rig(t);
  const id2 = r2.host.invite();
  assert.equal(r2.host.inviteGone(), true);
  assert.deepEqual(r2.last('coach:clear'), { id: id2 });
  assert.equal(r2.host.inviteGone(), false);
  assert.equal(r2.flags.inviteOver, 0);

  // Its own buttons close it on the card's side: no clear is sent after.
  const r3 = rig(t);
  const id3 = r3.host.invite();
  r3.host.act({ id: id3, action: 'open_growth' });
  assert.deepEqual(r3.hooks, [['used', 'coach_invite']]);
  assert.equal(r3.host.inviteGone(), false);
  assert.equal(r3.sent.some((s) => s.channel === 'coach:clear'), false);
});

test('M3: "Was that useful?" answered twice, or again after a restart, is one row', async (t) => {
  const r = rig(t);
  setUp(r);
  r.host.page.start(1);
  await speakAndDone(r);
  const id = r.last('coach:session').id;
  r.host.act({ id, action: 'useful_yes' });
  assert.equal(r.host.page.useful(id, 'no', 'generic').ok, true, 'the answer on the page is still kept');
  assert.deepEqual(r.rows('session', 'useful'), [{ phase: 'useful', useful: 'yes' }]);
  assert.equal(r.store.read().sessions.find((s) => s.id === id).useful, 'no');
  // A new run of the app over the same file.
  const again = rig(t, { dir: r.dir, clock: r.clock });
  assert.equal(again.host.page.useful(id, 'yes', null).ok, true);
  assert.equal(again.rows('session', 'useful').length, 0);
  assert.equal(again.host.page.useful('no-such-session', 'yes', null).ok, false);
  assert.equal(again.rows('session', 'useful').length, 0, 'an answer for a session that is not there is no row');
});

test('M4: a final write that fails is said plainly and sends no end row; every end says the mic is off', async (t) => {
  const r = rig(t);
  setUp(r);
  r.host.page.start(1);
  r.flags.notSaved = true;
  r.host.act({ action: 'cancel' });
  assert.equal(r.host.active(), false);
  const card = r.last('coach:session');
  assert.equal(card.phase, 'ended');
  assert.equal(card.lines[0], COPY.notSaved);
  assert.equal(card.ask, null);
  assert.equal(r.rows('session', 'end').length, 0, 'the one end row comes from the next start, which closes the row');
  assert.ok(r.logs.includes('[coach] end_not_saved'));
  assert.deepEqual(r.last('coach:mic'), { on: false });

  // An end between two turns, when this side already believed the mic closed: it is said again.
  const x = await inFirstTurn(t);
  let held = false;
  x.flags.reply = () => (held ? REPLY : new Promise(() => { held = true; }));   // the turn's reply never comes
  await endTurn(x);
  assert.equal(x.host.state().session.phase, 'thinking');
  assert.equal(x.host.recording(), false);
  const offs = () => x.sent.filter((s) => s.channel === 'coach:mic' && s.payload.on === false).length;
  const n = offs();
  x.host.act({ action: 'done' });
  await settle();
  assert.equal(x.host.active(), false);
  assert.equal(offs(), n + 1);
  assert.equal(x.last('coach:session').phase, 'ended');
});

test('M6 and M9: the page\'s patch changes nothing unless every key is good; the maker\'s switch is not got round', async (t) => {
  const r = rig(t);
  setUp(r);
  const was = r.store.read().skills.speaking.prefs.minutes;
  const other = was === 10 ? 5 : 10;
  assert.throws(() => r.host.page.prefsSet({ minutes: other, secret: true }), /cannot be changed here/);
  assert.throws(() => r.host.page.prefsSet({ minutes: other, tone: 'not a tone' }), /tone/);
  assert.throws(() => r.host.page.prefsSet({ minutes: other, pauseUntil: 'friday' }), /day/);
  assert.equal(r.store.read().skills.speaking.prefs.minutes, was, 'the good key before a bad one was not saved');
  assert.equal(r.host.page.prefsSet({ minutes: other, tone: prefs.TONES[0] }).ok, true);
  assert.equal(r.store.read().skills.speaking.prefs.minutes, other);

  r.host.page.setOn(false);
  r.sw.coach = false;
  assert.throws(() => r.host.page.prefsSet({ on: true }), new RegExp(COPY.off));
  assert.equal(r.store.read().skills.speaking.on, false);
  assert.equal(r.host.page.prefsSet({ on: false }).ok, true, 'off is always allowed');
});

test('forgetting the goal blanks every line that held its words; delete all is the engine\'s own', async (t) => {
  const r = rig(t);
  setUp(r);
  // Round 2: a new goal is a new objective in the person's own words, and the main one.
  r.host.page.prefsSet({ goal: 'Pitch the zebrafish study to my lab' });
  assert.ok(fs.readFileSync(r.file, 'utf8').includes('zebrafish'));
  assert.ok(r.store.read().changes.some((l) => l.to && typeof l.to === 'object' && /zebrafish/.test(JSON.stringify(l.to))), 'the lines that added it hold a copy of its words');
  // Asked first, on the page and on the Knot, in words that say what goes.
  const out = await r.host.page.say('forget my speaking goal');
  assert.equal(out.say, COPY.forgetGoal);
  assert.deepEqual(out.confirm, { patch: { forget: 'goal' } });
  assert.ok(fs.readFileSync(r.file, 'utf8').includes('zebrafish'), 'nothing goes before Yes');
  assert.equal(await r.host.takes('forget my speaking goal', 'voice'), true);
  assert.equal(r.last('coach:card').kind, 'confirm');
  assert.equal(r.last('coach:card').text, COPY.forgetGoal);
  r.host.act({ id: r.last('coach:card').id, action: 'confirm_no' });
  assert.ok(fs.readFileSync(r.file, 'utf8').includes('zebrafish'));
  assert.throws(() => r.host.page.prefsSet({ forget: 'everything' }), /could not be read/);
  assert.deepEqual(r.host.page.prefsSet(out.confirm.patch).changes, [{ key: 'forget', changed: true, undoId: null }]);
  // The goal is the main objective's own words: they go from the objective, from its goal lines and
  // from the lines that added it and made it the main one, in every file.
  for (const f of fs.readdirSync(path.dirname(r.file))) {
    const text = fs.readFileSync(path.join(path.dirname(r.file), f), 'utf8');
    assert.equal(/zebrafish/.test(text), false, 'the forgotten goal is still in ' + f);
  }
  const objs = r.store.read().skills.speaking.objectives;
  assert.equal(objs.length, 2, 'both objectives stay on the list');
  assert.ok(objs.some((o) => o.kind === 'pitching' && /investor meetings/.test(o.text)), 'the other objective, which was not asked about, keeps its words');
  assert.equal(r.store.read().changes.some((l) => l.kind === 'goal' && /investor/.test(String(l.to))), false, 'but no goal line of the history holds words');
  // Delete all: a card that was up comes down, the engine clears its memory, no file is left.
  r.host.act({ action: 'ask_list' });
  const cardId = r.last('coach:card').id;
  assert.equal(r.host.page.deleteAll().ok, true);
  assert.equal(r.flags.deleted, 1, 'engine.memory.deleteAll, not the store alone');
  assert.deepEqual(r.last('coach:clear'), { id: cardId });
  assert.deepEqual(fs.readdirSync(path.dirname(r.file)).filter((f) => /^growth/.test(f)), []);
  assert.deepEqual(r.rows('setup').pop(), { from: 'mynus', state: 'deleted' });
});

test('a change to confirm is a question with Yes and No; an offer on screen makes "5 minutes" an answer', async (t) => {
  const r = rig(t);
  setUp(r);
  assert.equal(await r.host.takes('only offer practice after 8', 'voice'), true);
  const card = r.last('coach:card');
  assert.equal(card.kind, 'confirm');
  assert.match(card.text, /\?$/);
  assert.equal(r.store.read().skills.speaking.prefs.window == null || r.store.read().skills.speaking.prefs.window.from == null, true, 'nothing changed before Yes');
  r.host.act({ id: card.id, action: 'confirm_yes' });
  assert.equal(r.last('coach:card').kind, 'changed');
  assert.notEqual(r.store.read().skills.speaking.prefs.window, null);
});

test('the manual says nothing of speaking practice while the maker\'s switch is off', () => {
  const M = require('../src/self-manual');
  const on = M.manualText({}), off = M.manualText({ coachOff: true });
  assert.match(on, /Speaking practice/);
  assert.match(on, /My growth/);
  assert.doesNotMatch(off, /[Ss]peaking practice|My growth|coach/);
  assert.ok(off.length > 1000, 'the rest of the manual is still there');
  // And index.js tells the manual: the switch off in the signed file is coachOff.
  const index = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  assert.match(index, /coachOff = !!\(sw && sw\.coach === false\);/);
  const setting = M.SETTINGS.find((s) => s.section === 'My growth');
  assert.notEqual(M.answer({ topic: 'setting', setting }, {}).text, 'Speaking practice is switched off for now.');
  const a = M.answer({ topic: 'setting', setting }, { coachOff: true });
  assert.equal(a.text, 'Speaking practice is switched off for now.');
});

test('S6: a piece with speech in it that comes back with no words is not counted as heard', async () => {
  let n = 0;
  const p = createPieces({ transcribe: async () => (++n === 2 ? { text: '' } : { text: 'some words here' }) });
  for (let i = 0; i < 3; i++) { p.push(sound(5000, true)); p.push(sound(800, false)); await settle(6); }
  const got = await p.finish({ waitMs: 2000 });
  assert.equal(got.heard, 'part');
  assert.ok(got.heardFraction > 0.6 && got.heardFraction < 0.7, String(got.heardFraction));
  assert.equal(got.error, null, 'not an error: the round goes on with what was heard');
  // A short blip with no words is not "lost speech".
  const q = createPieces({ transcribe: async () => ({ text: '' }), minPieceMs: 400 });
  q.push(sound(400, true)); q.push(sound(800, false));
  const blip = await q.finish({ waitMs: 2000 });
  assert.notEqual(blip.heard, 'part');
});

// Found in the live run, 2026-12-07.
test('live: turning practice on by talking, the first time, asks what to get better at', async (t) => {
  const r = rig(t);
  assert.equal(await r.host.takes('coach me on speaking', 'voice'), true);
  assert.equal(r.last('coach:card').kind, 'setup', 'the set-up card, not a silent switch-on');
  assert.equal(r.store.read().skills.speaking.on, false, 'nothing is on until Save');
  r.host.act({ action: 'setup_goal', value: 'Pitching' });
  assert.equal(r.store.read().skills.speaking.on, true);
  // Round 2: "Pitching" is one of the nine kinds, so it is the pitching objective and the main one.
  assert.deepEqual(r.store.read().skills.speaking.objectives.map((o) => [o.kind, o.primary, o.status]), [['pitching', true, 'active']]);
});

test('live: a practice cancelled before anything was said still says how it ended', async (t) => {
  const r = rig(t);
  setUp(r);
  r.host.act({ action: 'start', value: 3 });
  r.host.act({ action: 'cancel' });
  assert.deepEqual(r.last('coach:session').lines, [COPY.endedNone]);
  assert.equal(r.rows('session', 'end')[0].credit, 'none');
});
