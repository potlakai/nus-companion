// The speaking coach's host (Companion 0.1.43, companion/src/coach/host.js) over the real growth
// store, engine, prefs and discovery, with a fake Knot, mic, speech model, AI and focus guard.
// The first test is the canary: a marker phrase goes through a whole
// session and may end up in one place only, the evidence quote in growth.json.
//
// Round 2 (INTERFACES-V2): a practice is a conversation of turns. The helpers below speak a turn
// and stop (the quiet ends it), and answer the Knot's `said` for each line Nūs says. The voice is
// off in this file's rig unless a test turns it on, so a turn opens as soon as its line is shown.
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
const MARKER = 'heliotrope zamboni';
const MARKER2 = 'quixotic marmoset';
const WORDS = 'so we help small shops price faster ' + MARKER + ' and that is the whole idea';
const REPLY = JSON.stringify({ well: 'You led with the point.', evidence: 'price faster ' + MARKER, try: 'Stop after one example.', met: 'yes', applied: 'yes', tag: 'too_long' });
// What the model says in role, turn by turn: its words may be shown and spoken, and kept nowhere.
const SAID_MARK = 'saffron umbrella';
const LINE = JSON.stringify({ react: 'That is a start.', ask: 'What would a ' + SAID_MARK + ' cost me each week?' });

function sound(ms, loud) {
  const buf = Buffer.alloc((ms / FRAME_MS) * FRAME_BYTES);
  if (loud) for (let i = 0; i < buf.length; i += 2) buf.writeInt16LE((i / 2) % 2 ? 3000 : -3000, i);
  return buf;
}
const settle = async (n = 30) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };

function rig(t, o = {}) {
  const dir = o.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'nus-coach-host-'));
  if (!o.dir) t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'companion', 'growth.json');
  const clock = o.clock || { t: Date.UTC(2026, 11, 7, 15) };
  const now = () => clock.t;
  const store = createGrowthStore({ file, now });
  const caps = { canSeeFront: true, canHoldFeeds: true, hasMic: true, hasSpeech: true, platform: 'win32', ...(o.caps || {}) };
  const engine = createEngine({ store, now, tz: 0, caps: () => caps, prefs, changes, discovery, flags: { trend: false } });
  const sent = [], logs = [], ledger = [], stats = [], hooks = [], events = [], timers = [], model = [];
  const guard = { on: false, until: 0, feeds: [], calls: [] };
  const guardApi = {
    active: () => guard.on,
    status: () => ({ active: guard.on, until: guard.until, feeds: guard.feeds.slice() }),
    start: (g) => { guard.calls.push(['start', g]); events.push('guard:start'); guard.on = true; guard.until = clock.t + g.minutes * MIN; guard.feeds = g.feeds.slice(); return { ok: true }; },
    back: () => { guard.calls.push(['back']); events.push('guard:back'); guard.on = false; },
    stop: () => { guard.calls.push(['stop']); guard.on = false; },
  };
  const setTimer = (fn, ms) => { const tm = { fn, ms }; timers.push(tm); return tm; };
  const clearTimer = (tm) => { const i = timers.indexOf(tm); if (i >= 0) timers.splice(i, 1); };
  const sw = { coach: true, coach_offers: true };
  const flags = { busy: null, free: true, llmReady: true, reply: REPLY, line: LINE, words: WORDS, speechError: null, engaged: 0, up: null, down: [], opened: [], cardUp: false, inviteOver: 0, voice: false };
  const host = createCoachHost({
    store, engine, prefs, discovery, now, tz: () => 0, setTimer, clearTimer,
    send: (channel, payload) => sent.push({ channel, payload: JSON.parse(JSON.stringify(payload === undefined ? null : payload)) }),
    caps: () => caps, switches: () => sw, featureFlags: () => ({ diary: true, focusGuard: true, hands: false }),
    // A turn's reply (the form with react and ask) gets flags.line; the feedback and a preference sentence get flags.reply.
    llm: () => ({ ready: flags.llmReady, provider: 'fake', complete: async (p) => { model.push(p); events.push('model'); const v = /exactly these keys: react, ask/.test(p.system) ? flags.line : flags.reply; return typeof v === 'function' ? v(p) : v; } }),
    voice: () => flags.voice, micLabel: () => 'Headset (Test)', sayTailMs: 350,
    transcribe: async () => { events.push('transcribe'); return flags.speechError ? { error: flags.speechError } : { text: flags.words }; },
    trade: createTrade({ guard: guardApi, now, setTimer, clearTimer }),
    busy: () => flags.busy,
    cardUp: () => flags.cardUp, inviteOver: () => { flags.inviteOver++; },
    gate: { free: () => flags.free, up: (id) => { flags.up = id; }, down: (how) => { flags.up = null; flags.down.push(how); }, personHere: () => true },
    stats: { setup: (p) => stats.push(['setup', p]), offer: (p) => stats.push(['offer', p]), session: (p) => stats.push(['session', p]) },
    hook: (kind, h) => hooks.push([kind, h]),
    engaged: () => { flags.engaged++; },
    ledger: (rec) => ledger.push(rec),
    openGrowth: () => flags.opened.push('growth'), openTell: () => flags.opened.push('tell'), openVoiceSettings: () => flags.opened.push('voice'),
    changed: () => events.push('changed'),
    log: (m) => logs.push(m),
    finishWaitMs: 2000,
  });
  const fire = (ms) => { const i = timers.findIndex((x) => x.ms === ms); assert.ok(i >= 0, 'a timer of ' + ms + ' ms is set (have ' + timers.map((x) => x.ms).join(',') + ')'); const [tm] = timers.splice(i, 1); tm.fn(); };
  const last = (channel) => { for (let i = sent.length - 1; i >= 0; i--) if (sent[i].channel === channel) return sent[i].payload; return null; };
  const rows = (kind, phase) => stats.filter((s) => s[0] === kind && (!phase || s[1].phase === phase)).map((s) => s[1]);
  // The Knot's side of a line of Nūs: it says it and answers `said` once; after the short tail the turn opens.
  const answered = new Set();
  const waitingSay = () => { for (let i = sent.length - 1; i >= 0; i--) if (sent[i].channel === 'coach:say') return answered.has(sent[i].payload.id) ? null : sent[i].payload; return null; };
  const sayDone = (value = 'ok') => { const y = waitingSay(); assert.ok(y, 'a line is waiting to be said'); answered.add(y.id); host.act({ id: y.id, action: 'said', value }); if (value === 'ok' || value === 'cut') fire(350); };
  // The person speaks for about 38 s (seven pieces and a last one); speakS moves the session's clock.
  const speak = async (speakS = 45) => {
    for (let i = 0; i < 7; i++) { host.pcm(sound(5000, true)); host.pcm(sound(800, false)); await settle(6); }
    host.pcm(sound(3000, true));
    clock.t += speakS * 1000;
  };
  // One turn: speak, then stop. The quiet ends the turn by itself; wait for what comes next.
  const turn = async (speakS = 45) => { await speak(speakS); host.pcm(sound(4200, false)); await settle(); };
  // Turns until the session is over. -> how many turns were spoken.
  const practise = async (max = 12) => {
    let n = 0;
    for (let spins = 0; host.active() && n < max && spins < 80; spins++) {
      if (waitingSay()) sayDone();
      else if (host.recording()) { await turn(); n++; }
      await settle();
    }
    return n;
  };
  return { dir, file, clock, store, engine, host, sent, logs, ledger, stats, hooks, events, timers, model, guard, caps, sw, flags, fire, last, rows, speak, turn, sayDone, waitingSay, practise };
}
function setUp(r) { r.host.page.setup({ goal: 'Explain my startup clearly in investor meetings' }); }
// Every string under a value, with its path.
function strings(v, at = '', out = []) {
  if (typeof v === 'string') out.push([at, v]);
  else if (Array.isArray(v)) v.forEach((x, i) => strings(x, at + '.' + i, out));
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) strings(x, at ? at + '.' + k : k, out);
  return out;
}
function filesUnder(dir) { const out = []; for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const p = path.join(dir, e.name); if (e.isDirectory()) out.push(...filesUnder(p)); else out.push(p); } return out; }

test('the canary: practice words end up in one place only, the evidence quote in growth.json', async (t) => {
  const r = rig(t);
  setUp(r);
  // An offer from a feed, accepted with its trade, so every part of the session runs.
  assert.equal(r.host.cue('drift', { feedInFront: true, feeds: ['Instagram'], personHere: true }), true);
  const offer = r.last('coach:offer');
  r.host.act({ id: offer.id, action: 'shown' });
  r.clock.t += 4000;
  r.flags.voice = true;                           // Nūs says its lines aloud in this test
  r.host.act({ id: offer.id, action: 'start', value: 3 });
  assert.equal(r.host.active(), true);
  // The first practice is the starting point: one turn, then the feedback.
  assert.equal(await r.practise(), 1);
  assert.equal(r.host.active(), false, 'the session ended by itself');
  assert.equal(r.last('coach:session').phase, 'ended');
  // The next day, a conversation of several turns: Nūs asks in role (the model's own words, shown
  // and spoken), the person answers with the marker in every turn, Nūs reacts and asks again.
  r.clock.t += 24 * 60 * MIN;
  r.host.act({ action: 'start', value: 3 });
  await settle();
  assert.equal(r.engine.session.state().shape, 'conversation');
  assert.equal(r.host.state().session.phase, 'replying');
  assert.ok(r.last('coach:say').text.includes(SAID_MARK), 'the opener is the model\'s line, spoken');
  assert.ok(r.last('coach:session').says.includes(SAID_MARK), 'and shown on the card');
  const rounds = await r.practise();
  assert.equal(rounds, 3, 'three turns in a three-minute conversation');
  assert.equal(r.host.active(), false, 'the session ended by itself');
  const says = r.sent.filter((s) => s.channel === 'coach:say');
  assert.equal(says.filter((s) => s.payload.text.includes(SAID_MARK)).length, 3, 'the opener and a reply after each of the first two turns');
  // Proof of hearing reached the card: a count, and the last few words (the marker among them).
  const heard = r.sent.filter((s) => s.channel === 'coach:session' && s.payload.heard && s.payload.heard.words > 0);
  assert.ok(heard.length >= 3 && heard.some((s) => /zamboni/.test(s.payload.heard.tail)), 'the card showed what was heard');
  const ended = r.last('coach:session');
  assert.equal(ended.phase, 'ended');
  assert.equal(ended.says, null, 'the last card carries no line of the conversation');
  r.host.act({ id: ended.id, action: 'useful_yes' });
  // A criticism and a typed sentence with a second marker: these may be kept nowhere at all.
  // The practice's last card is still on screen, long after its two minutes: the criticism is the coach's.
  r.clock.t += 5 * MIN;
  r.flags.cardUp = true;
  assert.equal(await r.host.takes('that feedback was useless ' + MARKER2, 'voice'), true, 'a criticism is taken, never handed on as an ordinary ask');
  assert.equal(r.last('coach:card').kind, 'criticism');
  assert.equal(r.last('coach:card').buttons.some((b) => b.label === 'Tell the maker'), true);
  // The same when the model has to read the sentence and is slow, absent or unsure (privacy review B1).
  for (const reply of ['absent', 'throws', '{"setting":"criticism"}', '{"setting":"unsupported"}', 'not json at all']) {
    r.flags.llmReady = reply !== 'absent';
    r.flags.reply = reply === 'throws' ? () => { throw new Error('boom ' + MARKER2); } : reply;
    assert.equal(await r.host.takes('please make my practice feel like a ' + MARKER2 + ' ' + reply.length, 'voice'), true, 'kept by the coach when the model says: ' + reply);
    assert.equal(r.last('coach:card').kind, 'criticism');
    assert.equal(r.last('coach:card').text, reply === '{"setting":"criticism"}' ? 'Thanks for telling me. What should change?' : prefs.CANT);
  }
  r.flags.llmReady = true; r.flags.reply = REPLY;
  await r.host.page.say('your feedback is too generic ' + MARKER2).catch(() => {});
  await settle();
  assert.equal(JSON.stringify(r.sent).includes('marmoset'), false, 'and the Knot is never sent the sentence back');

  // 1. Everything written to disk.
  const files = filesUnder(r.dir);
  assert.ok(files.some((f) => f.endsWith('growth.json')));
  let quotes = 0;
  for (const f of files) {
    const text = fs.readFileSync(f, 'utf8');
    assert.equal(text.includes(MARKER2), false, 'the criticism is in ' + path.basename(f));
    // No line the model wrote in role is on disk: not its question, not its reaction.
    assert.equal(/saffron|umbrella|That is a start/.test(text), false, 'a line Nūs said is in ' + path.basename(f));
    if (!text.includes(MARKER)) continue;
    assert.match(path.basename(f), /^growth(\.last-good)?\.json|growth\.json/, 'only the growth file may hold the phrase, not ' + path.basename(f));
    for (const [at, s] of strings(JSON.parse(text))) {
      if (!s.includes(MARKER)) continue;
      assert.match(at, /^sessions\.\d+\.rounds\.\d+\.feedback\.evidence$/, 'the phrase is at ' + at);
      quotes++;
    }
  }
  assert.ok(quotes >= 1, 'the evidence quote is the one place');
  // The conversation's turns are stored as counts and the scene's set question only.
  const conv = JSON.parse(fs.readFileSync(r.file, 'utf8')).sessions[1];
  assert.equal(conv.shape, 'conversation');
  assert.equal(conv.turns, 3);
  assert.equal(conv.rounds.length, 3);
  // 2. Logs, the ledger, the stats rows and the hook rows: codes and fixed labels only.
  const quiet = JSON.stringify({ logs: r.logs, ledger: r.ledger, stats: r.stats, hooks: r.hooks });
  assert.equal(quiet.includes('heliotrope'), false, 'no log, ledger or stats line carries the words');
  assert.equal(quiet.includes('zamboni'), false);
  assert.equal(quiet.includes('marmoset'), false);
  assert.equal(/small shops|price faster|useless|generic/.test(quiet), false, 'nor any other word that was said');
  assert.equal(/saffron|umbrella|a start/.test(quiet), false, 'nor any word Nūs said');
  // The log lines are codes and numbers (INTERFACES-V2 section 10), and they are all there.
  for (const l of r.logs) assert.match(l, /^\[coach\] [a-z0-9_ =.]+$/);
  for (const want of ['turn 1 open', 'turn 1 quiet', 'turn 3 quiet', 'reply ok 0ms', 'say 0ms', 'feedback ok 0ms', 'end done credit=full']) assert.ok(r.logs.includes('[coach] ' + want), want + ' in ' + r.logs.join('|'));
  assert.ok(r.logs.some((l) => /^\[coach\] turn 2 heard pieces=\d+ audio=\d+s words=\d+$/.test(l)));
  // 3. What reached the Knot went on the coach's own channels and nowhere else; what Nūs said and
  // what was heard only on the card's own two (coach:session, and coach:say for the voice).
  for (const s of r.sent) assert.match(s.channel, /^coach:(offer|session|card|mic|clear|say)$/);
  for (const s of r.sent) if (s.channel !== 'coach:session' && s.channel !== 'coach:say') assert.equal(/saffron|heliotrope|zamboni/.test(JSON.stringify(s.payload)), false, s.channel + ' carries no word of the conversation');
  for (const s of r.sent) if (s.channel === 'coach:say') assert.equal(/heliotrope|zamboni/.test(s.payload.text), false, 'Nūs never says the person\'s words back');
  // 4. The only remote calls are the coach's own: straight to complete(), nothing added. One for
  // the opener, one after each turn but the last, one feedback a session, and the preference sentences.
  assert.ok(r.model.length >= 5 && r.model.length <= 5 + 6, 'model calls: ' + r.model.length);
  for (const p of r.model) { assert.equal(p.noFolders, true); assert.equal(p.turns.length, 1); assert.deepEqual(Object.keys(p).sort().filter((k) => !['json', 'signal', 'temperature'].includes(k)), ['maxTokens', 'noFolders', 'system', 'turns']); }
  assert.ok(r.model.some((p) => p.turns[0].text.includes(MARKER)), 'the feedback call is where the words go');
  // 5. Stats: a start row, an end row with credit, the useful row; every value a short fixed label.
  assert.equal(r.rows('session', 'start').length, 2);
  assert.deepEqual(r.rows('session', 'start')[0], { phase: 'start', start: 'nudge', cue: 'drift', plan: '3', nth: '1', kind: 'pitching', shape: 'solo' });
  assert.deepEqual(r.rows('session', 'start')[1], { phase: 'start', start: 'manual', plan: '3', nth: '2to4', kind: 'pitching', shape: 'conversation' });
  assert.equal(r.rows('session', 'end')[0].turns, '1');
  const end = r.rows('session', 'end')[1];
  assert.deepEqual([end.kind, end.shape, end.turns], ['pitching', 'conversation', '2to4']);
  assert.equal(end.credit, 'full');
  assert.equal(end.fb, 'ai');
  assert.equal(end.end, 'done');
  assert.equal(end.fail, 'none');
  assert.deepEqual(r.rows('session', 'useful'), [{ phase: 'useful', useful: 'yes' }]);
  assert.deepEqual(r.rows('offer'), [{ cue: 'drift', answer: 'start', mins: '3' }]);
  for (const [, row] of r.stats) for (const v of Object.values(row)) assert.match(String(v), /^[a-z0-9_]{1,20}$/);
  assert.equal(r.flags.engaged, 2, 'a session with credit counts as an engaged day');
});

test('the trade: feeds are freed before the last turn is written down, and at every other end', async (t) => {
  const r = rig(t);
  setUp(r);
  r.host.cue('drift', { feedInFront: true, feeds: ['Instagram', 'Reels'], personHere: true });
  const offer = r.last('coach:offer');
  assert.deepEqual(offer.trade.feeds, ['Instagram', 'Reels']);
  r.host.act({ id: offer.id, action: 'shown' });
  r.host.act({ id: offer.id, action: 'start', value: 1 });
  assert.deepEqual(r.guard.calls[0], ['start', { kind: 'start', feeds: ['Instagram', 'Reels'], minutes: 3, untilApp: null }]);
  assert.equal(r.last('coach:session').tradeOn, true);
  // The last turn ends on Done talking, mid-sentence: what is left of it is written down after the
  // feeds are back (pieces cut earlier in the turn were written down as the person spoke).
  await r.speak();
  assert.equal(r.guard.on, true, 'held while the person speaks');
  r.host.act({ id: r.last('coach:session').id, action: 'turn_done' });
  await settle();
  assert.equal(r.host.active(), false);
  assert.equal(r.guard.on, false);
  const back = r.events.indexOf('guard:back');
  const lastTranscribe = r.events.lastIndexOf('transcribe'), lastModel = r.events.lastIndexOf('model');
  assert.ok(back >= 0 && back < lastTranscribe && back < lastModel, 'feeds first: ' + r.events.filter((e) => e !== 'changed').join(' '));
  assert.equal(r.guard.calls.filter((c) => c[0] === 'back').length, 1, 'freed once');
  assert.equal(r.store.read().open.trade, null, 'the mark is cleared');

  // Give it back, mid-session: the guard is ended at once and the practice goes on.
  const r2 = rig(t);
  setUp(r2);
  r2.host.cue('drift', { feedInFront: true, feeds: ['Instagram'], personHere: true });
  const o2 = r2.last('coach:offer');
  r2.host.act({ id: o2.id, action: 'shown' });
  r2.host.act({ id: o2.id, action: 'start', value: 3 });
  r2.host.act({ action: 'give_back' });
  assert.equal(r2.guard.on, false);
  assert.equal(r2.host.active(), true);
  assert.equal(r2.last('coach:session').tradeOn, false);
  r2.host.act({ action: 'cancel' });
  assert.equal(r2.guard.calls.filter((c) => c[0] === 'back').length, 1);
});

test('the trade never touches a guard the person started', async (t) => {
  const r = rig(t);
  setUp(r);
  r.guard.on = true; r.guard.until = 12345; r.guard.feeds = ['TikTok'];
  r.host.cue('drift', { feedInFront: true, feeds: ['Instagram'], personHere: true });
  const offer = r.last('coach:offer');
  if (offer) {
    r.host.act({ id: offer.id, action: 'shown' });
    r.host.act({ id: offer.id, action: 'start', value: 1 });
  } else r.host.act({ action: 'start', value: 1 });
  assert.equal(r.host.active(), true);
  r.host.act({ action: 'give_back' });
  r.host.act({ action: 'cancel' });
  assert.deepEqual(r.guard.calls, [], 'no start, no back');
  assert.equal(r.guard.on, true);
  assert.equal(r.store.read().open.trade, null);
});

test('offers go through the one gate; a cut offer is displaced and cleared; an unseen one is not counted', async (t) => {
  const r = rig(t);
  setUp(r);
  r.flags.free = false;
  assert.equal(r.host.cue('drift', { feedInFront: true, feeds: ['Instagram'] }), false, 'the gate says no');
  r.flags.free = true;
  r.sw.coach_offers = false;
  assert.equal(r.host.cue('drift', { feedInFront: true, feeds: ['Instagram'] }), false, "the maker's switch says no");
  r.sw.coach_offers = true;
  assert.equal(r.sent.length, 0);

  assert.equal(r.host.cue('drift', { feedInFront: true, feeds: ['Instagram'] }), true);
  const offer = r.last('coach:offer');
  assert.equal(r.flags.up, offer.id, 'the gate holds it');
  assert.equal(r.host.cue('work', {}), false, 'one at a time');
  // Never reported shown, then a reminder takes the screen: cleared, and no stats row.
  r.host.displaced();
  assert.deepEqual(r.last('coach:clear'), { id: offer.id });
  assert.deepEqual(r.flags.down, ['displaced']);
  assert.equal(r.rows('offer').length, 0, 'an offer nobody saw is not a row');
  assert.equal(r.host.offerUp(), false);
});

test('a shown offer that is cut is "displaced"; Not today and a timeout are counted as themselves', async (t) => {
  const r = rig(t);
  setUp(r);
  r.host.cue('drift', { feedInFront: true, feeds: ['Instagram'] });
  let offer = r.last('coach:offer');
  r.host.act({ id: offer.id, action: 'shown' });
  r.host.talkKey(true);                         // the person starts an ordinary ask
  r.host.talkKey(false);
  assert.deepEqual(r.rows('offer'), [{ cue: 'drift', answer: 'displaced' }]);
  assert.deepEqual(r.last('coach:clear'), { id: offer.id });

  const r2 = rig(t);
  setUp(r2);
  r2.host.cue('drift', { feedInFront: true, feeds: ['Instagram'] });
  offer = r2.last('coach:offer');
  r2.host.act({ id: offer.id, action: 'shown' });
  r2.host.act({ id: 'someone-else', action: 'not_today' });
  assert.equal(r2.host.offerUp(), true, 'an answer for another card is ignored');
  r2.host.act({ id: offer.id, action: 'not_today' });
  assert.deepEqual(r2.rows('offer'), [{ cue: 'drift', answer: 'not_today' }]);
  assert.equal(r2.host.cue('drift', { feedInFront: true, feeds: ['Instagram'] }), false, 'not today means not today');

  const r3 = rig(t);
  setUp(r3);
  r3.host.cue('drift', { feedInFront: true, feeds: ['Instagram'] });
  offer = r3.last('coach:offer');
  r3.host.act({ id: offer.id, action: 'shown' });
  r3.clock.t += 60000;                          // up for its whole minute, unanswered
  r3.host.act({ id: offer.id, action: 'timeout' });
  assert.deepEqual(r3.rows('offer'), [{ cue: 'drift', answer: 'ignored' }]);
});

test('the microphone: no round over a meeting, dictation or the talk key; the talk key pauses a round', async (t) => {
  const r = rig(t);
  setUp(r);
  for (const why of ['meeting', 'dictation', 'talk', 'hands', 'guide']) {
    r.flags.busy = why;
    r.host.act({ action: 'start', value: 1 });
    assert.equal(r.host.active(), false, why);
    assert.equal(r.last('coach:card').text, COPY.busy[why]);
  }
  assert.equal(r.sent.some((s) => s.channel === 'coach:mic'), false, 'the mic was never opened');
  assert.equal(r.rows('session').length, 0);
  r.flags.busy = null;

  r.host.act({ action: 'start', value: 3 });
  assert.equal(r.host.recording(), true);
  assert.deepEqual(r.last('coach:mic'), { on: true });
  const left = r.engine.session.state().timeLeftMs;
  r.host.talkKey(true);
  assert.deepEqual(r.last('coach:mic'), { on: false }, 'the practice mic closes for the press');
  assert.equal(r.host.recording(), false);
  assert.equal(r.engine.session.state().paused, true, 'and the clock stops');
  r.host.pcm(sound(3000, true));                 // the ask's own sound is not the turn's
  r.clock.t += 30000;
  r.host.talkKey(false);
  assert.equal(r.host.recording(), true);
  assert.equal(r.engine.session.state().paused, false);
  assert.ok(Math.abs(r.engine.session.state().timeLeftMs - left) < 1000, 'the 30 s of the ask were not taken from the practice');
  r.events.length = 0;
  r.host.act({ action: 'done' });
  await settle();
  assert.equal(r.events.includes('transcribe'), false, 'nothing said during the press was written down');
  r.host.act({ action: 'cancel' });
});

test('the practice mic is closed while Nus speaks, and opens again after', async (t) => {
  const r = rig(t);
  setUp(r);
  r.host.act({ action: 'start', value: 3 });
  r.host.speaking(2000);
  assert.deepEqual(r.last('coach:mic'), { on: false });
  assert.equal(r.host.recording(), false);
  r.fire(2000);
  assert.deepEqual(r.last('coach:mic'), { on: true });
  assert.equal(r.host.recording(), true);
  r.host.act({ action: 'cancel' });
});

test('hard stop at the planned time; sleep, a lost mic and Cancel all end cleanly with codes', async (t) => {
  const r = rig(t);
  setUp(r);
  r.host.act({ action: 'start', value: 1 });
  r.host.pcm(sound(5000, true));
  r.clock.t += 61000;
  r.fire(60000);                                  // the session's own clock
  await settle();
  assert.equal(r.host.active(), false, 'the planned time ends it');
  assert.equal(r.last('coach:session').phase, 'ended');
  assert.deepEqual(r.last('coach:mic'), { on: false });
  assert.equal(r.rows('session', 'end').length, 1);

  const r2 = rig(t);
  setUp(r2);
  r2.host.act({ action: 'start', value: 3 });
  r2.host.pcm(sound(4000, true));
  assert.equal(r2.host.interrupted('sleep'), true);
  assert.equal(r2.host.active(), false);
  assert.equal(r2.rows('session', 'end')[0].end, 'interrupted');
  assert.deepEqual(r2.last('coach:session').lines, [COPY.interrupted]);
  assert.equal(r2.events.includes('transcribe'), false, 'a cut round is not written down');
  assert.deepEqual(r2.logs, ['[coach] reply set', '[coach] turn 1 open', '[coach] interrupted sleep', '[coach] end interrupted credit=none']);

  const r3 = rig(t);
  setUp(r3);
  r3.host.act({ action: 'start', value: 3 });
  // Round 2: a microphone that stops is a problem the person can try again, not the end at once.
  r3.host.act({ action: 'mic_error' });
  assert.equal(r3.host.active(), true);
  assert.deepEqual(r3.last('coach:mic'), { on: false });
  assert.deepEqual(r3.last('coach:session').error, { code: 'mic', line: COPY.micStopped });
  assert.equal(r3.last('coach:session').phase, 'error');
  r3.host.act({ id: r3.last('coach:session').id, action: 'retry_turn' });
  assert.equal(r3.host.recording(), true, 'Try again opens the mic again');
  r3.host.act({ action: 'mic_error' });
  r3.host.act({ id: r3.last('coach:session').id, action: 'done' });   // End on the problem card
  assert.equal(r3.host.active(), false);
  const end = r3.rows('session', 'end')[0];
  assert.equal(end.end, 'interrupted');
  assert.equal(end.fail, 'mic');
  assert.equal(end.credit, 'none');
  assert.deepEqual(r3.last('coach:session').lines, [COPY.micLost]);

  const r4 = rig(t);
  setUp(r4);
  r4.host.act({ action: 'start', value: 3 });
  assert.equal(r4.host.esc(), true, 'Esc is Cancel');
  assert.equal(r4.rows('session', 'end')[0].end, 'cancel');
  assert.equal(r4.timers.length, 0, 'no timer is left behind');
  assert.equal(r4.host.esc(), false);
});

test('no speech model: the session is timing only and says so; a speech failure is a code', async (t) => {
  const r = rig(t, { caps: { hasSpeech: false } });
  setUp(r);
  r.host.act({ action: 'start', value: 1 });
  assert.deepEqual(r.last('coach:session').lines, [COPY.noSpeech]);
  await r.practise();
  assert.equal(r.events.includes('transcribe'), false);
  assert.equal(r.model.length, 0, 'no words, so no feedback call');
  const end = r.rows('session', 'end')[0];
  assert.equal(end.fail, 'speech');
  assert.notEqual(end.fb, 'ai');

  const r2 = rig(t);
  setUp(r2);
  r2.flags.speechError = 'whisper_timeout';
  r2.host.act({ action: 'start', value: 1 });
  await r2.turn();
  // Round 2: not a word was written down, so the person is told and can say it again; the turn does not count.
  assert.equal(r2.host.active(), true);
  assert.deepEqual(r2.last('coach:session').error, { code: 'stt', line: COPY.notWritten });
  assert.equal(r2.store.read().sessions[0].rounds.length, 0);
  r2.host.act({ id: r2.last('coach:session').id, action: 'done' });   // End
  assert.equal(r2.host.active(), false);
  assert.equal(r2.rows('session', 'end')[0].fail, 'speech');
  assert.ok(r2.logs.includes('[coach] speech speech_timeout'));
});

test('no AI, or a slow one: the session still ends, with what was measured', async (t) => {
  const r = rig(t);
  setUp(r);
  r.flags.llmReady = false;
  r.host.act({ action: 'start', value: 1 });
  await r.practise();
  assert.equal(r.host.active(), false);
  const end = r.rows('session', 'end')[0];
  assert.equal(end.fb, 'local');
  assert.equal(end.cost, 'none', 'nothing was sent, so nothing was spent');
  assert.deepEqual(r.ledger.map((l) => l.note), r.ledger.map(() => 'no_ai'));
  assert.ok(r.logs.every((l) => /^\[coach\] [a-z0-9_ =.]+$/.test(l)), r.logs.join('|'));
  assert.ok(r.logs.includes('[coach] feedback no_ai'));
});

test("the maker's switch: coach off ends a running session, frees the feeds, and keeps the data in reach", async (t) => {
  const r = rig(t);
  setUp(r);
  r.host.act({ action: 'start', value: 1 });
  await r.practise();                             // one finished session to keep
  r.clock.t += 24 * 60 * MIN;                     // the next day
  r.host.cue('drift', { feedInFront: true, feeds: ['Instagram'] });
  const offer = r.last('coach:offer');
  r.host.act({ id: offer.id, action: 'shown' });
  r.host.act({ id: offer.id, action: 'start', value: 3 });
  assert.equal(r.guard.on, true);
  r.sw.coach = false;
  r.host.switched();
  assert.equal(r.host.active(), false);
  assert.equal(r.guard.on, false, 'the feeds are back');
  assert.equal(r.rows('session', 'end').pop().end, 'interrupted');
  // Nothing starts, by button, by voice or from the page.
  r.host.act({ action: 'start', value: 1 });
  assert.equal(r.host.active(), false);
  assert.equal(r.last('coach:card').text, COPY.off);
  assert.equal(r.host.cue('work', {}), false);
  assert.throws(() => r.host.page.setOn(true), new RegExp(COPY.off));
  assert.equal(r.host.inviteDue(), false);
  // The data stays readable, exportable and deletable.
  const view = r.host.page.view();
  assert.equal(view.status, 'off');
  assert.equal(r.host.page.exportAll().data.sessions.length, 2);
  assert.equal(r.host.page.sessionDelete(r.store.read().sessions[0].id).ok, true);
  assert.equal(r.host.page.deleteAll().ok, true);
  assert.equal(fs.existsSync(r.file), false);
  // The name removed from the file: the person's own setting is back.
  r.sw.coach = true;
  r.host.switched();
  assert.equal(r.host.page.view().status, 'ok');
});

test('start-up: a session a crash left open is closed, its trade mark cleared, and counted once', async (t) => {
  const r = rig(t);
  setUp(r);
  r.host.cue('drift', { feedInFront: true, feeds: ['Instagram'] });
  const offer = r.last('coach:offer');
  r.host.act({ id: offer.id, action: 'shown' });
  r.host.act({ id: offer.id, action: 'start', value: 3 });
  assert.notEqual(r.store.read().open.trade, null);
  // The app dies here. A new run over the same file:
  r.clock.t += 5 * MIN;
  const again = rig(t, { dir: r.dir, clock: r.clock });
  again.host.boot();
  assert.equal(again.store.read().open.trade, null, 'the leftover mark is cleared');
  assert.equal(again.store.read().open.session, null);
  const rows = again.rows('session', 'end');
  assert.equal(rows.length, 1);
  assert.equal(rows[0].end, 'crash');
  assert.deepEqual(again.guard.calls, [], 'no guard outlives the app, so none is touched');
  again.host.boot();
  assert.equal(again.rows('session', 'end').length, 1, 'once');
});

test('coaching off: nothing starts, and Start shows the set-up card instead', async (t) => {
  const r = rig(t);
  assert.equal(r.host.cue('work', {}), false);
  assert.equal(r.host.inviteDue(), true);
  r.host.act({ action: 'start', value: 1 });
  assert.equal(r.host.active(), false);
  assert.equal(r.last('coach:card').kind, 'setup');
  const inviteId = r.host.invite();
  assert.equal(typeof inviteId, 'string', 'the invite hands back its card id');
  assert.equal(r.last('coach:card').kind, 'invite');
  assert.equal(r.last('coach:card').id, inviteId);
  r.host.act({ action: 'open_growth' });
  assert.deepEqual(r.hooks, [['used', 'coach_invite']]);
  assert.deepEqual(r.flags.opened, ['growth']);
  r.host.act({ action: 'setup_done' });
  assert.deepEqual(r.rows('setup'), [{ from: 'knot', state: 'on' }]);
  assert.equal(r.host.inviteDue(), false, 'the invite is for people who never set it up');
});

test('a spoken change: gated before anything else, applied, shown with Undo, and undone', async (t) => {
  const r = rig(t);
  setUp(r);
  assert.equal(r.host.gates('open notepad'), false, 'an ordinary ask is not the coach\'s');
  assert.equal(await r.host.takes('open notepad', 'voice'), false);
  assert.equal(r.sent.filter((s) => s.channel === 'coach:card').length, 0);
  const before = r.store.read().skills.speaking.prefs.minutes;
  const sentence = before === 5 ? 'make my practice sessions 10 minutes' : 'make my practice sessions 5 minutes';
  assert.equal(r.host.gates(sentence), true);
  assert.equal(await r.host.takes(sentence, 'voice'), true);
  const card = r.last('coach:card');
  assert.equal(card.kind, 'changed');
  assert.ok(card.undoId, 'Undo is on the card');
  assert.notEqual(r.store.read().skills.speaking.prefs.minutes, before);
  r.host.act({ action: 'undo', value: card.undoId });
  assert.equal(r.store.read().skills.speaking.prefs.minutes, before, 'Undo puts it back');
  assert.equal(JSON.stringify(r.logs).includes('minutes'), false, 'the sentence is not logged');
  assert.equal(r.model.length, 0, 'a clear sentence needs no model');
});

test('"What can I ask you?" and the page: the list, the typed box, a refused patch', async (t) => {
  const r = rig(t);
  setUp(r);
  r.host.act({ action: 'ask_list' });
  const card = r.last('coach:card');
  assert.equal(card.kind, 'list');
  assert.ok(card.examples.length >= 3 && card.examples.every((row) => row.title && Array.isArray(row.examples)));
  const list = r.host.page.askList();
  assert.ok(Array.isArray(list) && list.every((row) => row.id && row.title && Array.isArray(row.examples)));
  // The typed box on the page takes the same sentences.
  const out = await r.host.page.say('pause coaching until Friday');
  assert.equal(typeof out.say, 'string');
  assert.deepEqual(Object.keys(out).sort(), ['changed', 'confirm', 'say', 'undoId']);
  // Pasted material starts a session on it.
  const paste = await r.host.page.say('practise this: ' + 'We cut quoting time for small print shops from two days to ten minutes.');
  assert.equal(r.host.active(), true, paste.say);
  r.host.act({ action: 'cancel' });
  // The page's patch is checked key by key, with plain sentences.
  assert.throws(() => r.host.page.prefsSet({ minutes: 7 }), /1, 3, 5 or 10/);
  assert.throws(() => r.host.page.prefsSet({ secret: true }), /cannot be changed here/);
  assert.throws(() => r.host.page.start(2), /1, 3, 5 or 10/);
  assert.equal(r.host.page.prefsSet({ minutes: 10, tone: prefs.TONES[0] }).ok, true);
  assert.equal(r.store.read().skills.speaking.prefs.minutes, 10);
  assert.equal(r.host.page.tips(false).ok, true);
  assert.equal(r.store.read().discovery.tipsOff, true);
});

test('"Was that useful?": one stats row per session; Not really waits for its reason', async (t) => {
  const r = rig(t);
  setUp(r);
  r.host.act({ action: 'start', value: 1 });
  await r.practise();
  const id = r.last('coach:session').id;
  r.host.act({ id, action: 'useful_no' });
  assert.equal(r.rows('session', 'useful').length, 0, 'waits for a chip');
  r.host.act({ id, action: 'chip', value: 'generic' });
  r.host.act({ id, action: 'chip', value: 'timing' });
  r.host.act({ id, action: 'useful_yes' });
  assert.deepEqual(r.rows('session', 'useful'), [{ phase: 'useful', useful: 'no', why: 'generic' }]);
  const row = r.store.read().sessions.find((s) => s.id === id);
  assert.ok(['yes', 'no'].includes(row.useful));
});
