// The speaking coach's three small modules (Companion 0.1.43, companion/src/coach):
//   pieces.js  the practice mic's sink: sound cut at pauses into pieces under 25 seconds, at most
//              three waiting, the oldest dropped (round part-heard), sound dropped once written down;
//   trade.js   the feeds held during a practice: never a guard the person started, freed by its own timer;
//   model.js   the coach's own model call: its own time limit, codes only.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createPieces, onceOnly, FRAME_BYTES, FRAME_MS } = require('../src/coach/pieces');
const { createTrade } = require('../src/coach/trade');
const { callModel, costBand } = require('../src/coach/model');

// ms of 16 kHz Int16 sound: loud (speech) or quiet (a pause).
function sound(ms, loud) {
  const buf = Buffer.alloc((ms / FRAME_MS) * FRAME_BYTES);
  if (loud) for (let i = 0; i < buf.length; i += 2) buf.writeInt16LE((i / 2) % 2 ? 3000 : -3000, i);
  return buf;
}
const msOf = (pcm) => (pcm.length / FRAME_BYTES) * FRAME_MS;

test('pieces: a pause cuts the sound, each piece is written down, the words come back once', async () => {
  const seen = [];
  const p = createPieces({ transcribe: async (pcm) => { seen.push(msOf(pcm)); return { text: 'piece ' + seen.length }; } });
  p.push(sound(3000, true)); p.push(sound(800, false)); p.push(sound(3000, true));
  const got = await p.finish();
  assert.equal(seen.length, 2, 'two pieces');
  assert.ok(seen.every((ms) => ms < 25000));
  assert.equal(got.words, 'piece 1 piece 2');
  assert.equal(got.heard, 'all');
  assert.equal(got.heardFraction, 1);
  assert.equal(got.error, null);
  assert.equal(got.frameMs, 20);
  assert.equal(got.frames.length, 6800 / 20, 'one loudness number per 20 ms');
  const again = await p.finish();
  assert.equal(again.words, '', 'the words are handed back once and then gone');
  assert.equal(again.frames.length, 0);
});

test('pieces: a minute without a pause is still cut into pieces under 25 seconds', async () => {
  const seen = [];
  const p = createPieces({ transcribe: async (pcm) => { seen.push(msOf(pcm)); return { text: 'x' }; } });
  for (let i = 0; i < 60; i++) p.push(sound(1000, true));
  await p.finish();
  assert.ok(seen.length >= 3);
  assert.ok(Math.max(...seen) <= 24000, 'no piece reaches 25 s (longest ' + Math.max(...seen) + ' ms)');
});

test('pieces: frames that arrive split across buffers are put back together', async () => {
  const p = createPieces({ transcribe: async () => ({ text: 'ok' }) });
  const all = sound(2400, true);
  p.push(all.subarray(0, 333)); p.push(all.subarray(333, 20001)); p.push(all.subarray(20001));
  const got = await p.finish();
  assert.equal(got.frames.length, 2400 / 20);
  assert.equal(got.words, 'ok');
});

test('pieces: silence is never written down', async () => {
  let calls = 0;
  const p = createPieces({ transcribe: async () => { calls++; return { text: 'never' }; } });
  p.push(sound(30000, false));
  const got = await p.finish();
  assert.equal(calls, 0);
  assert.equal(got.heard, 'none');
  assert.equal(got.words, '');
  assert.equal(got.frames.length, 1500, 'the loudness numbers are kept all the same');
});

test('pieces: at most three wait; a fourth drops the oldest and the round is part-heard', async () => {
  const gates = [];
  const order = [];
  const p = createPieces({ transcribe: (pcm) => new Promise((res) => { gates.push(() => { order.push(msOf(pcm)); res({ text: 't' + order.length }); }); }) });
  // Six pieces of different lengths so the dropped one can be told: 2.0 s, 2.2 s, ... each then a pause.
  for (let i = 0; i < 6; i++) { p.push(sound(2000 + i * 200, true)); p.push(sound(700, false)); }
  assert.equal(p.waiting, 3, 'three wait while the first is being written down');
  const done = p.finish();
  for (let i = 0; i < 10; i++) { await new Promise((r) => setImmediate(r)); const g = gates.shift(); if (g) g(); }
  const got = await done;
  assert.equal(order.length, 4, 'the first (already running) and the newest three');
  assert.equal(got.heard, 'part');
  assert.ok(got.heardFraction > 0.5 && got.heardFraction < 1);
  assert.equal(got.words.split(' ').length, 4);
});

test('pieces: no speech model, a timeout and a throw are codes, never words', async () => {
  const run = async (transcribe) => { const p = createPieces({ transcribe }); p.push(sound(2500, true)); return p.finish(); };
  assert.equal((await run(async () => ({ error: 'stt_not_installed' }))).error, 'no_model');
  assert.equal((await run(async () => ({ error: 'whisper_timeout' }))).error, 'speech_timeout');
  assert.equal((await run(async () => { throw new Error('the marker phrase heliotrope'); })).error, 'speech_failed');
  const none = await run(null);
  assert.equal(none.error, 'no_model');
  assert.equal(none.heard, 'none');
  assert.equal(none.words, '');
});

test('pieces: finish gives up after its limit, and a late result is thrown away', async () => {
  let release = null;
  const p = createPieces({ transcribe: () => new Promise((res) => { release = () => res({ text: 'late words' }); }) });
  p.push(sound(2500, true));
  const got = await p.finish({ waitMs: 5, sleep: () => Promise.resolve() });
  assert.equal(got.words, '');
  assert.equal(got.heard, 'none');
  release();
  await new Promise((r) => setImmediate(r));
  const after = await p.finish();
  assert.equal(after.words, '', 'nothing arrives after the round was handed back');
});

test('pieces: stop drops every piece of sound and every word; pause ignores sound', async () => {
  let calls = 0;
  const hang = () => { calls++; return new Promise(() => {}); };
  const p = createPieces({ transcribe: hang });
  for (let i = 0; i < 3; i++) { p.push(sound(2200, true)); p.push(sound(700, false)); }
  assert.equal(calls, 1);
  const cut = p.stop();
  assert.deepEqual(Object.keys(cut).sort(), ['frameMs', 'frames'], 'only loudness numbers come back from a cancel');
  assert.equal(p.waiting, 0);
  p.push(sound(3000, true));
  assert.equal(calls, 1, 'nothing more is written down after a stop');

  const q = createPieces({ transcribe: async () => ({ text: 'x' }) });
  q.pause(); q.push(sound(3000, true)); q.resume();
  const got = await q.finish();
  assert.equal(got.frames.length, 0, 'sound while the talk key is held is not the round\'s');
});

// ---- the trade ----
function fakeGuard() {
  const g = { on: false, until: 0, feeds: [], calls: [], t: 1000 };
  g.api = {
    active: () => g.on,
    status: () => ({ active: g.on, until: g.until, feeds: g.feeds.slice() }),
    start: (o) => { g.calls.push(['start', o]); g.on = true; g.until = (g.t += 1) + o.minutes * 60000; g.feeds = o.feeds.slice(); return { ok: true }; },
    back: () => { g.calls.push(['back']); g.on = false; },
    stop: (why) => { g.calls.push(['stop', why]); g.on = false; },
  };
  return g;
}
function timers() {
  const list = [];
  return { list, setTimer: (fn, ms) => { const t = { fn, ms }; list.push(t); return t; }, clearTimer: (t) => { const i = list.indexOf(t); if (i >= 0) list.splice(i, 1); } };
}

test('trade: holds only the feeds accepted, for the minutes plus two, and frees them once', () => {
  const g = fakeGuard(), tm = timers(), freed = [];
  const trade = createTrade({ guard: g.api, ...tm, onFreed: (why) => freed.push(why) });
  const r = trade.start({ feeds: ['Reels', 'Shorts'], minutes: 3 });
  assert.equal(r.ok, true);
  assert.deepEqual(g.calls[0], ['start', { kind: 'start', feeds: ['Reels', 'Shorts'], minutes: 5, untilApp: null }]);
  assert.equal(tm.list.length, 1);
  assert.equal(tm.list[0].ms, 5 * 60000, 'its own timer, apart from the guard and the session');
  assert.equal(trade.on(), true);
  assert.equal(trade.release('end'), true);
  assert.deepEqual(g.calls[1], ['back']);
  assert.equal(tm.list.length, 0, 'the timer is gone with the trade');
  assert.equal(trade.release('again'), false);
  assert.equal(g.calls.length, 2, 'the guard is ended once');
  assert.deepEqual(freed, ['end']);
});

test('trade: a guard the person started is never touched', () => {
  const g = fakeGuard(), tm = timers();
  g.on = true; g.until = 777; g.feeds = ['TikTok'];
  const trade = createTrade({ guard: g.api, ...tm });
  assert.deepEqual(trade.start({ feeds: ['Reels'], minutes: 3 }), { ok: false, reason: 'own_guard' });
  assert.equal(trade.release('end'), false);
  assert.equal(g.calls.length, 0, 'no start, no back, no stop');
  assert.equal(g.on, true);
});

test('trade: a guard the person starts over ours is theirs from then on', () => {
  const g = fakeGuard(), tm = timers();
  const trade = createTrade({ guard: g.api, ...tm });
  trade.start({ feeds: ['Reels'], minutes: 1 });
  g.until = 999999;                     // "keep me off Reels for an hour", said during the practice
  assert.equal(trade.mine(), false);
  assert.equal(trade.release('end'), false);
  assert.deepEqual(g.calls.map((c) => c[0]), ['start'], 'their guard is left running');
  assert.equal(g.on, true);
});

test('trade: its own timer frees the feeds whatever the session is doing; taken() only forgets', () => {
  const g = fakeGuard(), tm = timers(), freed = [];
  const trade = createTrade({ guard: g.api, ...tm, onFreed: (w) => freed.push(w) });
  trade.start({ feeds: ['Reels'], minutes: 3 });
  tm.list[0].fn();
  assert.equal(g.on, false);
  assert.deepEqual(freed, ['timer']);

  const g2 = fakeGuard(), tm2 = timers();
  const t2 = createTrade({ guard: g2.api, ...tm2 });
  t2.start({ feeds: ['Reels'], minutes: 3 });
  assert.equal(t2.taken(), true);
  assert.equal(t2.release('end'), false);
  assert.deepEqual(g2.calls.map((c) => c[0]), ['start'], 'the guard is the person\'s now');
  assert.equal(tm2.list.length, 0);
});

test('pieces: a sentence the speech model wrote over and over is kept once; a thing said twice is left alone', async () => {
  const A = 'Our plan is to visit three schools this month.';
  assert.equal(onceOnly(Array(20).fill(A).join(' ') + ' Our plan is to visit three scho'), A);
  assert.equal(onceOnly(Array(3).fill(A).join(' ')), A);
  assert.equal(onceOnly('First we listen. ' + Array(5).fill(A).join(' ') + ' Our plan is'), 'First we listen. ' + A);
  assert.equal(onceOnly('No. No. I mean it.'), 'No. No. I mean it.');
  assert.equal(onceOnly(A + ' ' + A), A + ' ' + A);
  assert.equal(onceOnly('One point. Another point. Our plan'), 'One point. Another point. Our plan');
  assert.equal(onceOnly(''), '');
  // Through the cutter: the round's words hold each sentence once.
  let n = 0;
  const p = createPieces({ transcribe: async () => (++n === 1 ? { text: Array(18).fill(A).join(' ') + ' Our plan is to vis' } : { text: 'Then we ask one teacher.' }) });
  p.push(sound(4000, true)); p.push(sound(800, false)); p.push(sound(3000, true));
  const got = await p.finish();
  assert.equal(got.words, A + ' Then we ask one teacher.');
  assert.equal(got.heard, 'all');
});

test('trade: no guard, no feeds, a guard that refuses: no trade and no throw', () => {
  assert.equal(createTrade({ guard: null }).start({ feeds: ['Reels'], minutes: 3 }).reason, 'unavailable');
  const g = fakeGuard();
  assert.equal(createTrade({ guard: g.api }).start({ feeds: [], minutes: 3 }).reason, 'no_feeds');
  g.api.start = () => ({ ok: false });
  assert.equal(createTrade({ guard: () => g.api }).start({ feeds: ['Reels'], minutes: 3 }).reason, 'unavailable');
  assert.equal(createTrade({ guard: () => { throw new Error('x'); } }).release('end'), false);
});

// ---- the model call ----
test('model: straight to complete() with its own limit; the reply and a code come back', async () => {
  let got = null;
  const llm = { ready: true, complete: async (p) => { got = p; return '{"well":"clear"}'; } };
  const r = await callModel(() => llm, { system: 'SYS', user: 'USER', form: 'json', maxTokens: 120, timeoutMs: 8000 });
  assert.equal(r.code, 'ok');
  assert.equal(r.text, '{"well":"clear"}');
  assert.equal(got.system, 'SYS');
  assert.deepEqual(got.turns, [{ role: 'user', text: 'USER' }]);
  assert.equal(got.noFolders, true, 'no folders, no memory, no screen are added');
  assert.equal(got.json, true);
  assert.equal(got.maxTokens, 120);
  assert.ok(got.signal, 'the call can be cut');
  assert.equal(r.chars, 3 + 4 + r.text.length);
});

test('model: no AI, a failure and a timeout are codes; nothing is thrown', async () => {
  assert.equal((await callModel(() => ({ ready: false }), { system: 's', user: 'u' })).code, 'no_ai');
  assert.equal((await callModel(() => ({ ready: false }), { system: 'sssss', user: 'uuuuu' })).chars, 0, 'nothing sent, nothing counted');
  assert.equal((await callModel(() => { throw new Error('heliotrope'); }, { system: 's', user: 'u' })).code, 'no_ai');
  assert.equal((await callModel(() => ({ ready: true, complete: async () => { throw new Error('heliotrope'); } }), { system: 's', user: 'u' })).code, 'failed');
  assert.equal((await callModel(() => ({ ready: true, complete: async () => '   ' }), { system: 's', user: 'u' })).code, 'failed');
  let aborted = false;
  const slow = { ready: true, complete: (p) => new Promise(() => { p.signal.addEventListener('abort', () => { aborted = true; }); }) };
  const r = await callModel(() => slow, { system: 's', user: 'u', timeoutMs: 8000 }, { setTimer: (fn) => { setImmediate(fn); return 1; }, clearTimer: () => {} });
  assert.equal(r.code, 'timeout');
  assert.equal(r.text, null);
  assert.equal(aborted, true, 'the request is cut, not left running');
});

test('model: the cost band is an estimate from lengths', () => {
  assert.equal(costBand(0), 'none');
  assert.equal(costBand(3999), 'low');
  assert.equal(costBand(4000), 'mid');
  assert.equal(costBand(12000), 'high');
});
