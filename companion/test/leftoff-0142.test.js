'use strict';
// Where people leave off (stats eleventh edition). Every ask row said ok, reactions and
// uninstall notes carried no install id, and an exit said only its reason. These tests hold the
// rows that close those gaps to what they promise: fixed labels from closed lists, banded counts,
// never a word, and old rows that never break on a server that does not know the new keys yet.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('../src/leftoff');
const S = require('../src/stats');
const { createAutostart, ENTRY } = require('../../src/autostart');

const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');

function rig(opts = {}) {
  const dir = opts.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'nus-stats-k-'));
  const calls = [];
  let settings = { sendStats: opts.off ? false : true };
  const fetch = async (url, init) => { const body = JSON.parse(init.body); calls.push({ url, body }); return (opts.responder || (() => ({ status: 204 })))(body, calls.length); };
  const clock = { t: Date.parse('2026-12-02T15:00:00Z') };
  const stats = S.createStats({ userData: dir, settings: { get: () => settings, set: p => { settings = { ...settings, ...p }; } },
    appVersion: '0.1.42', platform: 'win32', packaged: true, env: {}, fetch, now: () => clock.t, localHour: opts.localHour,
    setInterval: () => ({ unref() {} }), clearInterval() {}, setTimeout: () => ({ unref() {} }), clearTimeout() {} });
  const named = name => calls.filter(c => c.body.name === name);
  const state = () => JSON.parse(fs.readFileSync(path.join(dir, 'stats-state.json'), 'utf8'));
  return { dir, calls, stats, clock, named, state, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
// A fake clock for src/leftoff.js, with timers the test fires by hand.
function leftRig() {
  const clock = { t: 1_000_000 };
  const timers = [];
  const ends = [], repeats = [];
  const lo = L.createLeftOff({ now: () => clock.t, onEnd: (r) => ends.push(r), onRepeat: (k) => repeats.push(k),
    setTimeout: (fn, ms) => { const h = { fn, at: clock.t + ms, live: true }; timers.push(h); return h; }, clearTimeout: (h) => { if (h) h.live = false; } });
  const advance = (ms) => { clock.t += ms; for (const h of timers) if (h.live && h.at <= clock.t) { h.live = false; h.fn(); } };
  return { lo, clock, ends, repeats, advance };
}

// ---------- the lists ----------

test('the eleventh edition lists are closed, and each new key is named once', () => {
  assert.deepEqual(S.ASK_ENDS, ['acted', 'pointed', 'answered', 'refused', 'error', 'none']);
  assert.deepEqual(L.ENDS, S.ASK_ENDS, 'the module and the stats agree');
  assert.deepEqual(S.WANTS, ['do', 'know', 'other']);
  assert.deepEqual(L.WANTS, S.WANTS);
  assert.deepEqual(S.REPEATS, ['same', 'empty', 'one_word']);
  assert.deepEqual(L.REPEATS, S.REPEATS);
  assert.deepEqual(S.REACTIONS, ['useful', 'misheard', 'wrong', 'slow', 'other']);
  assert.deepEqual(S.WALL_CLOSES, ['own_key', 'dismissed', 'next_ask', 'exit']);
  assert.deepEqual(S.SINCE_BANDS, ['none', 'under5', '5to30', '30to120', '2to24h', 'over24h']);
  assert.deepEqual(S.ASK_BANDS, ['0', '1to2', '3to9', '10plus']);
  assert.deepEqual(S.LAST_SURFACES, ['signin', 'tour', 'hands', 'guide', 'answer', 'wall', 'bubble', 'home', 'hidden', 'idle']);
  assert.deepEqual(S.DAYPARTS, ['morning', 'afternoon', 'evening', 'night']);
  assert.deepEqual(S.AUTOSTARTS, ['on', 'off']);
  for (const n of ['ask_end', 'ask_repeat', 'reaction', 'wall_shown', 'wall_topup', 'wall_closed']) assert.ok(S.EVENTS.has(n), n);
  for (const k of ['end', 'want', 'repeat', 'pick', 'how', 'since', 'asks', 'last', 'daypart', 'autostart']) assert.ok(S.PROP_KEYS.has(k), k);
  // The reaction labels are the bubble's own reasons (index.js feedbackAction), plus Yes as useful.
  const index = read('companion/index.js');
  assert.match(index, /'fb-why-wrong': 'wrong', 'fb-why-slow': 'slow', 'fb-why-misheard': 'misheard', 'fb-why-other': 'other'/);
});

test('bands: minutes since the last ask, asks in a run, the part of the day', () => {
  const m = 60000;
  assert.deepEqual([null, -1, 0, 4.9 * m, 5 * m, 29 * m, 30 * m, 119 * m, 120 * m, 1439 * m, 1440 * m].map(S.sinceOf),
    ['none', 'none', 'under5', 'under5', '5to30', '5to30', '30to120', '30to120', '2to24h', '2to24h', 'over24h']);
  assert.deepEqual([0, 1, 2, 3, 9, 10, 400, undefined].map(S.asksBand), ['0', '1to2', '1to2', '3to9', '3to9', '10plus', '10plus', '0']);
  assert.deepEqual([0, 4, 5, 11, 12, 16, 17, 21, 22, 23].map(S.daypartOf),
    ['night', 'night', 'morning', 'morning', 'afternoon', 'afternoon', 'evening', 'evening', 'night', 'night']);
});

// ---------- what the words asked for, read on this computer ----------

test('want: an action word is do, a question is know, the rest other; fillers first are skipped', () => {
  for (const t of ['open Chrome', 'Close this tab', 'click the blue button', 'play the next song', 'hey nus, open spotify',
    'can you please open my email', 'Could you send this to Lee?', 'I want you to delete that file', 'ok so turn on dark mode', 'go to youtube'])
    assert.equal(L.wantOf(t), 'do', t);
  for (const t of ['what is a pivot table', 'how do I open a new tab', 'Where is the settings button?', 'why is this red',
    'show me how to make a chart', 'is this right', 'explain this error', 'can you tell me what this means'])
    assert.equal(L.wantOf(t), 'know', t);
  for (const t of ['the late policy', 'show me the late policy', 'find the total', 'my homework', '', '   '])
    assert.equal(L.wantOf(t), 'other', t);
});

test('the same ask: the same words or nearly; one word that is not a whole ask on its own', () => {
  assert.equal(L.sameAsk('open Chrome', 'Open chrome.'), true);
  assert.equal(L.sameAsk('open google chrome now', 'open google chrome'), true);
  assert.equal(L.sameAsk('hey, open chrome', 'open chrome'), true, 'fillers do not count');
  assert.equal(L.sameAsk('open chrome', 'close chrome'), false);
  assert.equal(L.sameAsk('what is a pivot table', 'make a pivot table'), false);
  assert.equal(L.oneWord('Chrome'), true);
  assert.equal(L.oneWord('chrome.'), true);
  for (const w of ['yes', 'No.', 'stop', 'thanks', 'next', 'hello']) assert.equal(L.oneWord(w), false, w);
  assert.equal(L.oneWord('open chrome'), false);
});

// ---------- how an ask ended ----------

test('ends from the ledger: a walkthrough at its first step, an answer, a rewrite, a quick command', () => {
  assert.equal(L.endFromLedger({ feature: 'guide', step: 1, outcome: 'ok' }), 'pointed');
  assert.equal(L.endFromLedger({ feature: 'guide', step: 1, outcome: 'explain' }), 'answered');
  assert.equal(L.endFromLedger({ feature: 'guide', step: 1, outcome: 'error' }), 'error');
  assert.equal(L.endFromLedger({ feature: 'guide', step: 2, outcome: 'ok' }), null, 'a later step is the same ask');
  assert.equal(L.endFromLedger({ feature: 'answer', outcome: 'ok' }), 'answered');
  assert.equal(L.endFromLedger({ feature: 'page', outcome: 'ok' }), 'answered');
  assert.equal(L.endFromLedger({ feature: 'recall', outcome: 'error' }), 'error');
  assert.equal(L.endFromLedger({ feature: 'rewrite', outcome: 'ok' }), 'acted');
  assert.equal(L.endFromLedger({ feature: 'reflex', outcome: 'ok' }), 'acted');
  for (const f of ['hands', 'solve', 'draw', 'task']) assert.equal(L.endFromLedger({ feature: f, outcome: 'ok' }), null, f);
  assert.equal(L.endFromLedger({ feature: 'answer', outcome: 'stopped' }), 'none', 'the person stopped it: not an error');
  assert.equal(L.endFromLedger({ feature: 'guide', step: 1, outcome: 'cancelled' }), 'none');
  assert.equal(L.handsEnd('ok', 3), 'acted');
  assert.equal(L.handsEnd('guarded', 1), 'refused');
  assert.equal(L.handsEnd('error', 0), 'error');
  assert.equal(L.handsEnd('budget', 4), 'acted');
  assert.equal(L.handsEnd('asked', 0), 'error');
  assert.equal(L.handsEnd('stopped', 2), 'none');
  assert.equal(L.handsEnd('declined', 0), 'none');
});

test('an action ask the guide answered: want do, end pointed, and no word in the row', () => {
  const r = leftRig();
  r.lo.heard('open my spotify', 'voice');
  r.lo.asked('guide', 'ok');
  r.lo.ledger({ feature: 'guide', step: 1, outcome: 'ok' });
  r.lo.ledger({ feature: 'guide', step: 2, outcome: 'ok' });
  assert.deepEqual(r.ends, [{ feature: 'guide', end: 'pointed', want: 'do' }]);
  for (const row of r.ends) for (const k of Object.keys(row)) assert.ok(['feature', 'end', 'want'].includes(k), k);
  assert.ok(!JSON.stringify(r.ends).includes('spotify'));
});

test('a quick command that fired is acted; a win and its ledger row end it once', () => {
  const r = leftRig();
  r.lo.heard('open notepad', 'typed');
  r.lo.asked('reflex', 'ok');
  r.lo.win('reflex');
  r.lo.ledger({ feature: 'reflex', outcome: 'ok' });
  assert.deepEqual(r.ends, [{ feature: 'reflex', end: 'acted', want: 'do' }]);
});

test('a quick command and a find write their row before the ask is counted: it ends its own ask, not an older one', () => {
  const r = leftRig();
  r.lo.heard('what is a pivot table', 'voice');
  r.lo.asked('chat', 'ok');                          // still streaming its answer
  r.clock.t += 20000;
  r.lo.heard('open notepad', 'voice');
  r.lo.ledger({ feature: 'reflex', outcome: 'ok', ms: 300 });   // inside the reflex layer
  r.lo.asked('reflex', 'ok');                        // noteAsk after it fired
  r.lo.win('reflex');
  r.clock.t += 1000;
  r.lo.heard('where is the total', 'voice');
  r.lo.ledger({ feature: 'guide', step: 1, outcome: 'ok', ms: 200 });  // the find rang it first
  r.lo.asked('guide', 'ok');
  r.lo.win('guide');
  assert.deepEqual(r.ends, [{ feature: 'reflex', end: 'acted', want: 'do' }, { feature: 'guide', end: 'pointed', want: 'know' }]);
  r.lo.ledger({ feature: 'answer', outcome: 'ok', ms: 21500 });
  assert.deepEqual(r.ends[2], { feature: 'chat', end: 'answered', want: 'know' }, 'the answer still ends its own ask');
});

test('a win after its ask was ended by the ledger row is held for no one (the next ask keeps its own end)', () => {
  const r = leftRig();
  r.lo.ledger({ feature: 'guide', step: 1, outcome: 'ok', ms: 100 });
  r.lo.asked('guide', 'ok');
  r.lo.win('guide');
  r.clock.t += 1500;
  r.lo.asked('guide', 'ok');
  r.lo.ledger({ feature: 'guide', step: 1, outcome: 'error', ms: 900 });
  assert.deepEqual(r.ends.map((e) => e.end), ['pointed', 'error']);
});

test('no AI on an answer: the ask is an error once; the late error row ends no older ask', () => {
  const r = leftRig();
  r.lo.asked('plan', 'ok');                          // an older ask still waiting
  r.clock.t += 30000;
  r.lo.asked('chat', 'no_provider');
  r.lo.ledger({ feature: 'answer', outcome: 'error', ms: 40 });
  r.lo.asked('chat', 'ok');                          // the next ask is not touched either
  assert.deepEqual(r.ends, [{ feature: 'chat', end: 'error' }]);
  assert.equal(r.lo.open(), 2);
});

test('a stopped answer is none; an end of another kind never lands on an ask', () => {
  const r = leftRig();
  r.lo.asked('chat', 'ok');
  r.lo.win('reminder');
  r.lo.ledger({ feature: 'guide', step: 1, outcome: 'ok', ms: 100 });
  assert.equal(r.ends.length, 0);
  r.lo.ledger({ feature: 'answer', outcome: 'stopped', ms: 900 });
  assert.deepEqual(r.ends, [{ feature: 'chat', end: 'none' }]);
});

test('no AI, a failed call: error at once; a hello is answered; nothing in two minutes is none', () => {
  const r = leftRig();
  r.lo.asked('chat', 'no_provider');
  r.lo.asked('greeting', 'ok');
  r.lo.heard('what is this', 'voice');
  r.lo.asked('plan', 'ok');
  r.advance(L.END_MS - 1);
  assert.equal(r.ends.length, 2);
  r.advance(1);
  assert.deepEqual(r.ends, [{ feature: 'chat', end: 'error' }, { feature: 'greeting', end: 'answered' }, { feature: 'plan', end: 'none', want: 'know' }]);
});

test('Hands: settled when it finishes, follow-ups with it; its long run is not cut at two minutes', () => {
  const r = leftRig();
  r.lo.heard('email Lee the notes', 'voice');
  r.lo.asked('hands', 'ok');
  r.advance(L.END_MS + 1000);
  assert.equal(r.ends.length, 0, 'still running');
  r.lo.asked('hands', 'ok');               // "and attach the PDF", the same run
  r.lo.ledger({ feature: 'hands', step: 1, outcome: 'ok' });
  r.lo.win('hands');
  assert.equal(r.ends.length, 0, 'a step is not the end');
  r.lo.handsDone('ok', 4);
  assert.deepEqual(r.ends, [{ feature: 'hands', end: 'acted', want: 'do' }, { feature: 'hands', end: 'acted' }]);
});

test('the focus guard: a refusal before any ask is the words just heard; a Hands task it refused ends refused', () => {
  const r = leftRig();
  r.lo.heard('open instagram', 'voice');
  r.lo.refused();
  assert.deepEqual(r.ends, [{ feature: 'focus_guard', end: 'refused', want: 'do' }]);
  r.lo.refused();
  assert.equal(r.ends.length, 1, 'nothing heard, nothing to refuse');
  r.lo.heard('post this on reddit', 'voice');
  r.lo.asked('hands', 'ok');
  r.lo.refused();
  assert.deepEqual(r.ends[1], { feature: 'hands', end: 'refused', want: 'do' });
});

test('an ask counted long after the words carries no want; a hearing binds once', () => {
  const r = leftRig();
  r.lo.heard('open chrome', 'voice');
  r.advance(L.BIND_MS + 1);
  r.lo.asked('reflex', 'ok');
  r.lo.ended('acted');
  r.lo.heard('open chrome', 'voice');
  r.lo.asked('reflex', 'ok');
  r.lo.ended('acted');
  r.lo.asked('reflex', 'ok');
  r.lo.ended('acted');
  assert.deepEqual(r.ends.map((e) => e.want || null), [null, 'do', null]);
});

test('repeats: the same ask within 60 s, a one-word hearing, a hold with nothing heard', () => {
  const r = leftRig();
  r.lo.heard('open chrome', 'voice');
  r.advance(20000);
  r.lo.heard('Open Chrome!', 'voice');
  r.advance(L.REPEAT_MS + 1);
  r.lo.heard('open chrome', 'voice');
  r.lo.heard('chrome', 'voice');
  r.lo.heard('chrome', 'typed');
  r.lo.heard('yes', 'voice');
  r.lo.heardNothing();
  assert.deepEqual(r.repeats, ['same', 'one_word', 'same', 'empty']);
});

test('a throwing hook never breaks an ask', () => {
  const lo = L.createLeftOff({ onEnd: () => { throw new Error('x'); }, onRepeat: () => { throw new Error('y'); }, setTimeout: () => null, clearTimeout() {} });
  lo.heard('open chrome', 'voice'); lo.heard('open chrome', 'voice');
  lo.asked('chat', 'failed'); lo.heardNothing();
});

// ---------- the stats rows ----------

test('ask_end, ask_repeat, reaction: fixed labels only, through the waiting list, junk dropped', async () => {
  const r = rig();
  await r.stats.askEnd('guide', 'pointed', 'do');
  await r.stats.askEnd('what the user said', 'answered', 'please');
  await r.stats.askEnd('guide', 'it opened Spotify', 'do');
  await r.stats.askRepeat('same');
  await r.stats.askRepeat('open chrome');
  await r.stats.reaction('misheard');
  await r.stats.reaction('I hate it');
  assert.deepEqual(r.named('ask_end').map(c => c.body.props), [{ end: 'pointed', feature: 'guide', want: 'do' }, { end: 'answered' }]);
  assert.deepEqual(r.named('ask_repeat').map(c => c.body.props), [{ repeat: 'same' }]);
  assert.deepEqual(r.named('reaction').map(c => c.body.props), [{ pick: 'misheard' }]);
  assert.deepEqual(r.stats.queued(), [], 'taken rows leave the list');
  r.done();
});

test('rows made before the server knows the names wait on this computer, and arrive after the deploy', async () => {
  let deployed = false;
  const r = rig({ responder: (b) => ({ status: !deployed && S.ELEVENTH.has(b.name) ? 400 : 204 }) });
  await r.stats.askEnd('chat', 'answered', 'know');
  await r.stats.reaction('useful');
  assert.equal(r.stats.queued().length, 2);
  deployed = true;
  const next = rig({ dir: r.dir, responder: () => ({ status: 204 }) });
  await next.stats.flush();
  assert.deepEqual(next.named('ask_end').map(c => c.body.props), [{ end: 'answered', feature: 'chat', want: 'know' }]);
  assert.equal(next.named('reaction').length, 1);
  assert.equal(next.stats.queued().length, 0);
  assert.equal(next.state().keysTaken, true, 'a taken new row says the server knows the new keys');
  r.done();
});

test('a full waiting list drops the per-ask rows first, never the sign-in or exit rows', async () => {
  const r = rig({ responder: () => { throw new Error('offline'); } });
  await r.stats.exit('quit');
  for (let i = 0; i < 40; i++) { r.clock.t += 1000; await r.stats.askEnd('chat', 'answered'); }
  const q = r.stats.queued();
  assert.equal(q.length, S.QUEUE_MAX);
  assert.equal(q.filter(x => x.name === 'app_exit').length, 1, 'the exit row stays');
  r.done();
});

test('the uninstaller\'s run: its exit row goes ahead of a backlog the server still refuses', async () => {
  const r = rig({ responder: (b) => ({ status: S.ELEVENTH.has(b.name) ? 400 : 204 }) });
  for (let i = 0; i < 35; i++) { r.clock.t += 1000; await r.stats.askEnd('chat', 'answered'); }
  const u = rig({ dir: r.dir, responder: (b) => ({ status: S.ELEVENTH.has(b.name) ? 400 : 204 }) });
  const p = u.stats.exit('uninstall');
  await new Promise(res => setImmediate(res));
  await p;
  assert.equal(u.calls[0].body.name, 'app_exit', 'the first request of the run');
  r.done();
});

test('a known row refused with the new keys on it goes again without them, and they stay off', async () => {
  const r = rig({ responder: (b) => ({ status: b.props && (b.props.since || b.props.asks || b.props.last) ? 400 : 204 }) });
  await r.stats.reaction('useful');                   // taken: the server seemed to know the keys
  assert.equal(r.state().keysTaken, true);
  await r.stats.exit('quit');
  const exits = r.named('app_exit');
  assert.equal(exits.length, 2);
  assert.ok(exits[0].body.props.since, 'tried with them');
  assert.deepEqual(exits[1].body.props, { reason: 'quit' });
  assert.equal(r.stats.queued().length, 0, 'taken, not lost');
  assert.equal(r.state().keysTaken, false);
  r.done();
});

test('daily caps: the first ones of each UTC day', async () => {
  const r = rig();
  for (let i = 0; i < S.DAY_CAPS.ask_end + 5; i++) await r.stats.askEnd('chat', 'answered');
  for (let i = 0; i < S.DAY_CAPS.reaction + 5; i++) await r.stats.reaction('useful');
  assert.equal(r.named('ask_end').length, S.DAY_CAPS.ask_end);
  assert.equal(r.named('reaction').length, S.DAY_CAPS.reaction);
  r.clock.t += 24 * 3600 * 1000;
  await r.stats.askEnd('chat', 'answered');
  assert.equal(r.named('ask_end').length, S.DAY_CAPS.ask_end + 1);
  r.done();
});

test('stats off: none of the new rows leave, and nothing waits', async () => {
  const r = rig({ off: true });
  await r.stats.askEnd('guide', 'pointed', 'do'); await r.stats.askRepeat('empty'); await r.stats.reaction('slow');
  await r.stats.wallShown(); await r.stats.wallTopup(); await r.stats.wallClosed('dismissed');
  assert.equal(r.calls.length, 0);
  assert.deepEqual(r.stats.queued(), []);
  r.done();
});

test('the paywall: shown once while up, Top up once, then closed one way; an ask closes it', async () => {
  const r = rig();
  await r.stats.wallShown(); await r.stats.wallShown();
  assert.equal(r.stats.surfaceNow(), 'wall');
  await r.stats.wallTopup(); await r.stats.wallTopup();
  await r.stats.wallClosed('to the moon');
  await r.stats.wallClosed('dismissed'); await r.stats.wallClosed('dismissed');
  await r.stats.wallTopup();
  await r.stats.wallShown();
  await r.stats.ask('text', 'chat', 'ok');
  assert.deepEqual(r.calls.filter(c => c.body.name.startsWith('wall_')).map(c => [c.body.name, c.body.props]),
    [['wall_shown', {}], ['wall_topup', {}], ['wall_closed', { how: 'dismissed' }], ['wall_shown', {}], ['wall_closed', { how: 'next_ask' }]]);
  r.done();
});

test('a quit with the paywall up: the exit row says wall, then the wall closes as exit', async () => {
  const r = rig();
  await r.stats.boot({});
  await r.stats.wallShown();
  await r.stats.stop('quit');
  assert.equal(r.named('app_exit')[0].body.props.last, 'wall');
  assert.deepEqual(r.named('wall_closed').map(c => c.body.props), [{ how: 'exit' }]);
  r.done();
});

// ---------- new keys on old rows ----------

test('engaged carries the part of the day on this computer\'s clock', async () => {
  const r = rig({ localHour: () => 20 });
  await r.stats.engaged();
  assert.deepEqual(r.named('engaged')[0].body.props, { daypart: 'evening' });
  r.done();
});

test('a server that does not know the new keys never loses engaged or app_open: sent again without them', async () => {
  const r = rig({ localHour: () => 9, responder: (b) => ({ status: b.props && (b.props.daypart || b.props.autostart) ? 400 : 204 }) });
  await r.stats.boot({ via: 'login', autostart: 'on' });
  await r.stats.engaged();
  const opens = r.named('app_open');
  assert.equal(opens.length, 2, 'once with the key, refused, once without');
  assert.equal(opens[0].body.props.autostart, 'on');
  assert.equal(opens[1].body.props.autostart, undefined);
  assert.equal(opens[1].body.props.via, 'login');
  assert.deepEqual(r.named('engaged').map(c => c.body.props), [{}], 'no second try with keys in the same run');
  assert.equal(r.state().engagedDay, '2026-12-02', 'the day counts');
  r.done();
});

test('locale: Windows\' first language as two letters from a closed list, on the launch\'s app_open only', async () => {
  assert.deepEqual(['en-US', 'es-419', 'pt-BR', 'fil-PH', 'zh-Hans-CN', 'hi', 'sq-AL', 'x', '', null].map(S.localeOf),
    ['en', 'es', 'pt', 'tl', 'zh', 'hi', 'other', 'other', null, null]);
  for (const l of S.LOCALES) assert.match(l, /^[a-z]{2}$|^other$/);
  const r = rig();
  await r.stats.boot({ via: 'manual', locale: 'en-GB' });
  r.clock.t += 24 * 3600 * 1000;
  await r.stats.tick();
  assert.deepEqual(r.named('app_open').map(c => c.body.props.locale), ['en', undefined]);
  r.done();
});

test('app_open at launch says how start with Windows stands; the day check does not', async () => {
  const r = rig();
  await r.stats.boot({ via: 'manual', autostart: 'off' });
  await r.stats.boot({ via: 'manual', autostart: 'maybe' });
  r.clock.t += 24 * 3600 * 1000;
  await r.stats.tick();
  assert.deepEqual(r.named('app_open').map(c => c.body.props.autostart), ['off', undefined, undefined]);
  r.done();
});

test('app_exit: since the last ask, asks this run and what was on screen, once the server took the keys', async () => {
  const r = rig();
  r.stats.surfaceFrom(() => 'guide');
  await r.stats.exit('quit');
  assert.deepEqual(r.named('app_exit')[0].body.props, { reason: 'quit' }, 'no keys before the server took one');
  const b = rig({ dir: r.dir });
  b.clock.t = r.clock.t;
  await b.stats.boot({ autostart: 'on' });           // taken: the server knows the keys
  b.stats.surfaceFrom(() => 'guide');
  for (let i = 0; i < 4; i++) await b.stats.ask('voice', 'guide', 'ok');
  b.clock.t += 12 * 60000;
  await b.stats.exit('quit');
  assert.deepEqual(b.named('app_exit')[0].body.props, { reason: 'quit', since: '5to30', asks: '3to9', last: 'guide' });
  r.done();
});

test('the uninstall run never booted: it says where the last run left off', async () => {
  const r = rig();
  await r.stats.boot({ autostart: 'off' });
  r.stats.surfaceFrom(() => 'hands');
  for (let i = 0; i < 12; i++) await r.stats.ask('voice', 'hands', 'ok');
  r.stats.minute();                                   // the minute look keeps the screen
  const u = rig({ dir: r.dir });                      // the uninstaller's one run, an hour later
  u.clock.t = r.clock.t + 60 * 60000;
  u.stats.surfaceFrom(() => 'idle');
  await u.stats.exit('uninstall');
  assert.deepEqual(u.named('app_exit')[0].body.props, { reason: 'uninstall', since: '30to120', asks: '10plus', last: 'hands' });
  r.done();
});

test('a new run starts its ask count again; the sign-in door is a screen of its own', async () => {
  const r = rig();
  await r.stats.boot({ autostart: 'on' });
  await r.stats.ask('text', 'chat', 'ok');
  const b = rig({ dir: r.dir });
  await b.stats.boot({ autostart: 'on' });
  assert.equal(b.state().runAsks, 0);
  b.stats.gateScreen('sign_in');
  b.stats.surfaceFrom(() => 'idle');
  assert.equal(b.stats.surfaceNow(), 'signin');
  b.stats.surfaceFrom(() => 'what is on the screen');
  b.stats.gatePassed('publik');
  assert.equal(b.stats.surfaceNow(), 'idle', 'a name outside the list is idle');
  r.done();
});

// ---------- start with Windows, as Windows has it ----------

test('autostart state: our item enabled or not, else whether this exe starts, null in a dev run', () => {
  const app = (s) => ({ isPackaged: true, getName: () => 'Nus Companion', setLoginItemSettings() {}, getLoginItemSettings: () => s });
  const mk = (s, over = {}) => createAutostart({ app: { ...app(s), ...over }, platform: 'win32', execPath: 'C:\\x\\Nus Companion.exe' });
  assert.equal(mk({ launchItems: [{ name: ENTRY, enabled: true }] }).state(), 'on');
  assert.equal(mk({ launchItems: [{ name: ENTRY, enabled: false }], openAtLogin: true }).state(), 'off', 'turned off in Task Manager');
  assert.equal(mk({ launchItems: [], executableWillLaunchAtLogin: false, openAtLogin: true }).state(), 'off');
  assert.equal(mk({ openAtLogin: true }).state(), 'on');
  assert.equal(mk({}).state(), 'off');
  assert.equal(mk({}, { isPackaged: false }).state(), null);
  assert.equal(mk(null, { getLoginItemSettings: () => { throw new Error('x'); } }).state(), null);
  assert.equal(createAutostart({ app: app({ openAtLogin: true }), platform: 'darwin' }).state(), null);
});

// ---------- the wiring ----------

test('the host wires the new rows, and the Knot hands over labels only', () => {
  const main = read('src/main-companion.js');
  assert.match(main, /onAskEnd: \(\{ feature, end, want \}\) => stats\.askEnd\(feature, end, want\),/);
  assert.match(main, /onAskRepeat: kind => stats\.askRepeat\(kind\),/);
  assert.match(main, /onReaction: pick => stats\.reaction\(pick\),/);
  assert.match(main, /onWall: \(kind, how\) => \(kind === 'shown' \? stats\.wallShown\(\) : kind === 'topup' \? stats\.wallTopup\(\) : stats\.wallClosed\(how\)\),/);
  assert.match(main, /stats\.surfaceFrom\(\(\) => \(home && !home\.isDestroyed\(\) && home\.isFocused\(\) \? 'home' : companion \? companion\.surfaceNow\(\) : 'idle'\)\);/);
  const index = read('companion/index.js');
  assert.match(index, /if \(!\(agent && agent\.asking\(\)\)\) leftOffSay\(\(L\) => L\.heard\(text, source === 'typed' \? 'typed' : 'voice'\)\);/);
  assert.match(index, /getLeftOff\(\)\.asked\(feature \|\| 'chat', outcome \|\| 'ok'\);/);
  assert.match(index, /leftOffSay\(\(L\) => L\.ledger\(rec\)\);\n      if \(rec && rec\.outcome === 'ok'\) noteWin\(rec\.feature, true\);/);
  assert.match(index, /if \(!fromLedger\) leftOffSay\(\(L\) => L\.win\(f\)\);/);
  assert.match(index, /function sayGuardLine\(line, source, heardAt\) \{\n  \/\/ [^\n]*\n  leftOffSay\(\(L\) => L\.refused\(\)\);/);
  assert.equal((index.match(/L\.heardNothing\(\)/g) || []).length, 3, 'the three ways a hold hears nothing');
  assert.match(index, /statReaction\('useful'\)/);
  assert.match(index, /statReaction\(why\)/);
  assert.match(index, /if \(!wallUp\) \{ wallUp = true; wallNote\('shown'\); \}/);
  assert.match(index, /if \(p && p\.action === 'publik-topup'\) \{ if \(wallUp\) wallNote\('topup'\);/);
  assert.match(index, /    surfaceNow,\n/);
  // The hooks carry labels: the ask-end row is { feature, end, want }, never words.
  assert.match(index, /onEnd: \(row\) => \{ if \(typeof hooks\.onAskEnd === 'function'\) hooks\.onAskEnd\(row\); \}/);
  assert.doesNotMatch(read('companion/src/leftoff.js'), /require\(/, 'the module loads nothing and sends nothing');
});

test('the uninstall question: the id rides after #, only with stats on; code 7 tells the uninstaller', () => {
  const main = read('src/main-companion.js');
  assert.match(main, /const UNINSTALL_PAGE = 'https:\/\/potlakai\.github\.io\/nus\/feedback\.html\?why=uninstall';/);
  assert.match(main, /if \(!stats\.enabled\(\)\) return UNINSTALL_PAGE;\n  return UNINSTALL_PAGE \+ '#i=' \+ encodeURIComponent\(stats\.installId\(\)\) \+ '&v=' \+ encodeURIComponent\(companionVersion\(\)\) \+ \(stats\.dev\(\) \? '&d=1' : ''\);/);
  const nsh = read('companion/installer/uninstall.nsh');
  assert.match(nsh, /\$\$null = \$\$p\.Handle; if \(-not \$\$p\.WaitForExit\(8000\)\) \{ Stop-Process -Id \$\$p\.Id -Force; exit 1 \}; exit \$\$p\.ExitCode"`/);
  assert.match(nsh, /Pop \$R9\n      \$\{if\} \$R9 != "7"\n        ExecShell "open" "https:\/\/potlakai\.github\.io\/nus\/feedback\.html\?why=uninstall"\n      \$\{endIf\}/);
});

test('no em dashes in what this work added', () => {
  for (const f of ['companion/src/leftoff.js', 'companion/src/stats.js', 'companion/installer/uninstall.nsh', 'src/autostart.js', 'companion/test/leftoff-0142.test.js'])
    assert.doesNotMatch(read(f), /\u2014/, f);
});
