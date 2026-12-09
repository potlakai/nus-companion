// The speaking coach's stats rows and the maker's off-only switch (Companion 0.1.43).
//   stats.js    coach_setup, coach_offer, coach_session: fixed lists only, through the durable queue
//               (so the stats switch is obeyed), and a row the server refuses never holds back a row
//               it knows.
//   channel.js  "off" in the signed file: two names, off only.
//   supabase    the server's lists say the same as the client's (when the server files are here).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const S = require('../src/stats');
const { createStats, COACH, COACH_REQUIRED, COACH_ROWS, COACH_NEW_KEYS, COACH_NEW_STATES, coachProps, EVENTS, PROP_KEYS, HOOKS, DAY_CAPS } = S;
const { createChannel, channelConfig, parseManifest, signEnvelope, OFF_NAMES } = require('../src/channel');

function rig(t, opts = {}) {
  const dir = opts.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'nus-coach-stats-'));
  if (!opts.dir) t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const calls = [];
  const server = { knowsCoach: true, knowsRound2: true, up: true };
  let settings = { sendStats: true, ...(opts.settings || {}) };
  const fetch = async (url, init) => {
    if (!server.up) throw new Error('net::ERR_INTERNET_DISCONNECTED');
    const body = JSON.parse(init.body);
    // A server from before round 2 refuses a whole coach row that carries a label it does not list.
    const round2 = body.name === 'coach_session' && ['kind', 'shape', 'turns'].some((k) => k in body.props);
    const status = (!server.knowsCoach && body.name.startsWith('coach_')) || (!server.knowsRound2 && round2) ? 400 : 204;
    calls.push({ ...body, status });
    return { status };
  };
  const clock = { t: Date.parse('2026-12-07T15:00:00Z') };
  const stats = createStats({ userData: dir, settings: { get: () => settings, set: (p) => { settings = { ...settings, ...p }; } },
    appVersion: '0.1.43', platform: 'win32', packaged: true, env: {}, fetch, now: () => clock.t,
    setInterval: () => ({ unref() {} }), clearInterval() {}, setTimeout: () => ({ unref() {} }), clearTimeout() {} });
  const named = (name) => calls.filter((c) => c.name === name);
  return { dir, stats, calls, server, clock, named, setSettings: (p) => { settings = { ...settings, ...p }; } };
}

test('the three rows exist, with their keys, and every value comes from a fixed list', () => {
  for (const name of ['coach_setup', 'coach_offer', 'coach_session']) { assert.ok(EVENTS.has(name)); assert.ok(COACH_ROWS.has(name)); assert.ok(DAY_CAPS[name] > 0); }
  for (const lists of Object.values(COACH)) for (const [key, list] of Object.entries(lists)) {
    assert.ok(PROP_KEYS.has(key), key + ' is a known key');
    for (const v of list) assert.match(v, /^[a-z0-9_]{1,20}$/, key + ' ' + v);   // round 2: 'objective_removed', 'public_speaking' are over round 1's 12
  }
  assert.ok(HOOKS.includes('coach_invite'));
  assert.deepEqual(COACH_REQUIRED, { coach_setup: ['from', 'state'], coach_offer: ['cue', 'answer'], coach_session: ['phase'] });
  // Nothing free: a value outside its list is dropped, a number or an object too, an unknown key too.
  assert.deepEqual(coachProps('coach_session', { phase: 'end', end: 'done', why: 'they said heliotrope zamboni', credit: 'full', goal: 'my goal', plan: 3, nth: { a: 1 } }), { phase: 'end', end: 'done', credit: 'full' });
  assert.equal(coachProps('coach_session', { end: 'done' }), null, 'no phase, no row');
  assert.equal(coachProps('coach_offer', { cue: 'work' }), null);
  assert.equal(coachProps('coach_offer', { cue: 'work', answer: 'maybe' }), null);
  assert.equal(coachProps('coach_setup', { from: 'mynus', state: 'on', topic: 'x' }).topic, undefined);
  assert.equal(coachProps('ask', { phase: 'end' }), null);
});

test('round 2: what was practised, its shape and its turns are fixed words; an older server still gets the start and the end', async (t) => {
  // Section 9: kind (nine), shape (two), turns (a band) on coach_session; two new states on coach_setup. Nothing else.
  assert.deepEqual(COACH.coach_session.kind, ['pitching', 'storytelling', 'public_speaking', 'interviews', 'conversation', 'ideas', 'professional', 'on_your_feet', 'custom']);
  assert.deepEqual(COACH.coach_session.shape, ['conversation', 'solo']);
  assert.deepEqual(COACH.coach_session.turns, ['0', '1', '2to4', '5plus']);
  assert.deepEqual(COACH.coach_setup.state.slice(-2), ['objective_added', 'objective_removed']);
  assert.deepEqual(COACH_NEW_KEYS, ['kind', 'shape', 'turns']);
  // A custom objective's own words can never be the kind: only the word 'custom' is on the list.
  assert.deepEqual(coachProps('coach_session', { phase: 'end', kind: 'robotics demo day', shape: 'conversation', turns: '2to4' }), { phase: 'end', shape: 'conversation', turns: '2to4' });
  assert.deepEqual(coachProps('coach_session', { phase: 'end', kind: 'custom', shape: 'duet', turns: 4 }), { phase: 'end', kind: 'custom' });
  assert.deepEqual(coachProps('coach_setup', { from: 'voice', state: 'objective_added', label: 'Robotics' }), { from: 'voice', state: 'objective_added' });
  const r = rig(t);
  await r.stats.coach('session', { phase: 'start', start: 'manual', plan: '3', nth: '2to4', kind: 'pitching', shape: 'conversation' });
  await r.stats.coach('session', { phase: 'end', start: 'manual', plan: '3', spoke: '90to180', end: 'done', fail: 'none', fb: 'ai', nth: '2to4', cost: 'low', credit: 'full', kind: 'pitching', shape: 'conversation', turns: '2to4' });
  const taken = r.named('coach_session').filter((c) => c.status === 204);
  assert.equal(taken.length, 2);
  assert.deepEqual([taken[1].props.kind, taken[1].props.shape, taken[1].props.turns], ['pitching', 'conversation', '2to4']);
  // The server before round 2: the row is refused whole, the three labels come off and it goes again at once.
  const old = rig(t);
  old.server.knowsRound2 = false;
  await old.stats.coach('session', { phase: 'start', start: 'manual', plan: '3', nth: '1', kind: 'pitching', shape: 'solo' });
  await old.stats.coach('session', { phase: 'end', start: 'manual', plan: '3', spoke: '30to90', end: 'done', fail: 'none', fb: 'local', nth: '1', cost: 'none', credit: 'full', kind: 'pitching', shape: 'solo', turns: '1' });
  const got = old.named('coach_session').filter((c) => c.status === 204);
  assert.deepEqual(got.map((c) => c.props.phase), ['start', 'end'], 'both rows arrive');
  for (const c of got) for (const k of COACH_NEW_KEYS) assert.equal(k in c.props, false, k + ' came off');
  assert.equal(got[1].props.credit, 'full');
  assert.equal(old.named('coach_session').filter((c) => c.status === 400).length, 2, 'each was refused once with the labels on');
});

test('a session is sent at its start and at its end, with credit; the row carries nothing else', async (t) => {
  const r = rig(t);
  await r.stats.coach('session', { phase: 'start', start: 'nudge', cue: 'drift', plan: '3', nth: '1' });
  await r.stats.coach('session', { phase: 'end', start: 'nudge', cue: 'drift', plan: '3', spoke: '30to90', end: 'done', fail: 'none', fb: 'ai', nth: '1', cost: 'low', credit: 'full' });
  await r.stats.coach('session', { phase: 'useful', useful: 'no', why: 'generic' });
  await r.stats.coach('offer', { cue: 'drift', answer: 'start', mins: '3' });
  await r.stats.coach('setup', { from: 'mynus', state: 'on' });
  assert.deepEqual(r.named('coach_session').map((c) => c.props), [
    { phase: 'start', start: 'nudge', cue: 'drift', plan: '3', nth: '1' },
    { phase: 'end', start: 'nudge', cue: 'drift', plan: '3', spoke: '30to90', end: 'done', fail: 'none', fb: 'ai', nth: '1', cost: 'low', credit: 'full' },
    { phase: 'useful', useful: 'no', why: 'generic' },
  ]);
  assert.deepEqual(r.named('coach_offer')[0].props, { cue: 'drift', answer: 'start', mins: '3' });
  assert.deepEqual(r.named('coach_setup')[0].props, { from: 'mynus', state: 'on' });
  // A row with a missing label, or of a kind that does not exist, is not sent.
  const before = r.calls.length;
  await r.stats.coach('session', { end: 'done' });
  await r.stats.coach('offer', { cue: 'work', answer: 'whatever' });
  await r.stats.coach('words', { phase: 'start' });
  assert.equal(r.calls.length, before);
});

test('the stats switch is obeyed: off, no coach row is sent and none is kept for later', async (t) => {
  const r = rig(t, { settings: { sendStats: false } });
  await r.stats.coach('session', { phase: 'start', start: 'manual', plan: '3', nth: '1' });
  await r.stats.coach('setup', { from: 'mynus', state: 'on' });
  await r.stats.hookShown('coach_invite');
  assert.equal(r.calls.length, 0);
  r.setSettings({ sendStats: true });
  await r.stats.hookShown('contact_card');
  assert.deepEqual(r.calls.map((c) => c.name + ':' + (c.props.hook || '')), ['hook_shown:contact_card'], 'nothing from the off time comes out later');
});

test('a coach row the server refuses does not hold back an ordinary row, and goes out once the server knows it', async (t) => {
  const r = rig(t);
  r.server.knowsCoach = false;                                   // the client shipped before the server change
  await r.stats.coach('session', { phase: 'start', start: 'manual', plan: '3', nth: '1' });
  assert.equal(r.named('coach_session').length, 1);
  assert.equal(r.named('coach_session')[0].status, 400);
  // Ordinary durable rows after it: each goes out at once, though the coach row is older in the queue.
  await r.stats.hookShown('contact_card');
  await r.stats.hookUsed('contact_card');
  assert.deepEqual(r.calls.filter((c) => c.status === 204).map((c) => c.name), ['hook_shown', 'hook_used']);
  assert.equal(r.named('coach_session').length, 1, 'and the refused row is not tried again in this run');
  // More coach rows pile up behind it; an ordinary row still goes first.
  await r.stats.coach('session', { phase: 'end', start: 'manual', plan: '3', end: 'done', credit: 'full' });
  await r.stats.coach('offer', { cue: 'work', answer: 'later' });
  const n = r.calls.length;
  await r.stats.hookShown('hands_offer');
  assert.equal(r.calls[n].name, 'hook_shown', 'the known row is the first thing sent');
  assert.equal(r.calls[n].status, 204);
  // The next run, with a server that knows the rows: they arrive, oldest first, nothing lost.
  const next = rig(t, { dir: r.dir });
  await next.stats.hookShown('contact_declined');
  assert.equal(next.calls[0].name, 'hook_shown', 'known rows first here too');
  assert.deepEqual(next.calls.filter((c) => c.name.startsWith('coach_')).map((c) => c.name + ':' + (c.props.phase || c.props.answer)), ['coach_session:start', 'coach_session:end', 'coach_offer:later']);
  assert.ok(next.calls.every((c) => c.status === 204));
});

test('the invite goes out on the hook rows that already exist, kept if the network is down', async (t) => {
  const r = rig(t);
  r.server.up = false;
  await r.stats.hookShown('coach_invite');
  assert.equal(r.calls.length, 0);
  r.server.up = true;
  await r.stats.hookUsed('coach_invite');
  assert.deepEqual(r.calls.map((c) => c.name + ':' + c.props.hook), ['hook_shown:coach_invite', 'hook_used:coach_invite']);
});

test('at most a fixed number of each coach row a day', async (t) => {
  const r = rig(t);
  for (let i = 0; i < DAY_CAPS.coach_offer + 5; i++) await r.stats.coach('offer', { cue: 'work', answer: 'later' });
  assert.equal(r.named('coach_offer').length, DAY_CAPS.coach_offer);
  r.clock.t += 24 * 3600 * 1000;
  await r.stats.coach('offer', { cue: 'work', answer: 'later' });
  assert.equal(r.named('coach_offer').length, DAY_CAPS.coach_offer + 1, 'a new day, a new count');
});

test('by phase: a day of starts never uses up the room for their ends', async (t) => {
  const r = rig(t);
  const { start, end, useful } = S.COACH_PHASE_CAPS;
  assert.ok(start + end + useful <= DAY_CAPS.coach_session, 'the phases fit inside the row\'s own cap');
  assert.ok(end >= start, 'every start that went out has room for its end');
  for (let i = 0; i < start + 6; i++) await r.stats.coach('session', { phase: 'start', start: 'manual', plan: '3', nth: '1' });
  const phase = (p) => r.named('coach_session').filter((c) => c.props.phase === p).length;
  assert.equal(phase('start'), start);
  for (let i = 0; i < end + 3; i++) await r.stats.coach('session', { phase: 'end', start: 'manual', plan: '3', end: 'done', credit: 'full' });
  assert.equal(phase('end'), end, 'the ends still go out after the starts ran out');
  for (let i = 0; i < useful + 3; i++) await r.stats.coach('session', { phase: 'useful', useful: 'yes' });
  assert.equal(phase('useful'), useful);
  r.clock.t += 24 * 3600 * 1000;
  await r.stats.coach('session', { phase: 'start', start: 'manual', plan: '3', nth: '1' });
  assert.equal(phase('start'), start + 1, 'a new day, a new count');
});

test('coach rows waiting for a server that does not know them are few, and never push another row out', async (t) => {
  const r = rig(t);
  const waiting = () => r.stats.queued();
  const coach = () => waiting().filter((i) => COACH_ROWS.has(i.name)).length;
  r.server.up = false;
  for (let i = 0; i < 12; i++) await r.stats.coach('offer', { cue: 'work', answer: 'later' });
  assert.equal(coach(), S.COACH_QUEUE_MAX, 'the oldest go first');
  // Ordinary rows fill the queue: every one of them is kept, and the coach rows make the room.
  for (let i = 0; i < 26; i++) await r.stats.hookShown('contact_card');
  assert.equal(waiting().filter((i) => i.name === 'hook_shown').length, 26);
  assert.equal(coach(), 4);
  assert.equal(waiting().length, 30);
  for (let i = 0; i < 4; i++) await r.stats.hookShown('contact_card');
  assert.equal(coach(), 0);
  assert.equal(waiting().filter((i) => i.name === 'hook_shown').length, 30, 'not one ordinary row was lost to a coach row');
  // A coach row made now still waits its turn, and is the first to go when another row needs the place.
  await r.stats.coach('offer', { cue: 'work', answer: 'later' });
  assert.equal(waiting().length, 30);
  assert.equal(waiting().filter((i) => i.name === 'hook_shown').length, 30);
});

// ---- the off-only switch ----
const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
const KEYS = { k1: publicKey.export({ format: 'der', type: 'spki' }).toString('base64') };
const cfg = channelConfig({ nusBuild: { channelUrl: 'https://x.test/c.json', channelKeys: KEYS } });
const body = (over = {}) => ({ schema: 1, issued_at: '2026-12-07T00:00:00Z', latest: '0.1.43', min_supported: '0.1.5',
  release_url: 'https://github.com/potlakai/nus-desktop/releases/tag/companion-v0.1.43', messages: [], ...over });

test('the off list has two names; anything else in the file is ignored', () => {
  assert.deepEqual([...OFF_NAMES], ['coach_offers', 'coach']);
  assert.ok(Object.isFrozen(OFF_NAMES));
  assert.deepEqual(parseManifest(body(), cfg).off, []);
  assert.deepEqual(parseManifest(body({ off: ['coach', 'hands', 'stats', 7, null, 'coach_offers', 'everything', '__proto__'] }), cfg).off, ['coach_offers', 'coach']);
  assert.deepEqual(parseManifest(body({ off: ['COACH', ' coach', 'coach '] }), cfg).off, [], 'the name, exactly');
  for (const bad of ['coach', { coach: true }, true, 1, null]) assert.deepEqual(parseManifest(body({ off: bad }), cfg).off, [], JSON.stringify(bad));
  // There is no way to say "on": a file can only add a name to the off list or leave it out.
  assert.deepEqual(parseManifest(body({ on: ['coach'], off: [], coach: true, enable: ['coach_offers'] }), cfg).off, []);
});

test('the switch holds while the name is in the newest file, and removing it gives the setting back', async () => {
  const prefs = {};
  let t = Date.parse('2026-12-07T12:00:00Z');
  const serve = { text: signEnvelope(body(), 'k1', privateKey) };
  const c = createChannel({ current: '0.1.43', store: { get: (k) => prefs[k], set: (k, v) => { prefs[k] = v; } }, cfg,
    fetchImpl: async () => ({ ok: true, status: 200, text: async () => serve.text }), now: () => t, log: () => {} });
  assert.deepEqual(c.off(), { coach_offers: false, coach: false }, 'no file read yet: nothing is off');
  await c.check(true);
  assert.deepEqual(c.off(), { coach_offers: false, coach: false });
  serve.text = signEnvelope(body({ issued_at: '2026-12-08T00:00:00Z', off: ['coach_offers'] }), 'k1', privateKey);
  t += 25 * 3600 * 1000;
  await c.check(true);
  assert.deepEqual(c.off(), { coach_offers: true, coach: false });
  serve.text = signEnvelope(body({ issued_at: '2026-12-09T00:00:00Z', off: ['coach'] }), 'k1', privateKey);
  t += 25 * 3600 * 1000;
  await c.check(true);
  assert.deepEqual(c.off(), { coach_offers: false, coach: true });
  // A file that is not signed by us changes nothing.
  const other = crypto.generateKeyPairSync('ed25519').privateKey;
  serve.text = signEnvelope(body({ issued_at: '2026-12-10T00:00:00Z', off: [] }), 'k1', other);
  t += 25 * 3600 * 1000;
  await c.check(true);
  assert.deepEqual(c.off(), { coach_offers: false, coach: true }, 'a forged file cannot lift the switch');
  serve.text = signEnvelope(body({ issued_at: '2026-12-11T00:00:00Z' }), 'k1', privateKey);
  t += 25 * 3600 * 1000;
  await c.check(true);
  assert.deepEqual(c.off(), { coach_offers: false, coach: false }, 'the name is gone: the person\'s own setting is back');
});

// ---- the server's lists (supabase/ is a local folder; skipped where it is not there) ----
const root = path.join(__dirname, '..', '..');
const trackFile = path.join(root, 'supabase', 'functions', 'track', 'index.ts');
const schemaFile = path.join(root, 'supabase', 'schema.sql');

test('the server takes the same three rows with the same lists', { skip: !fs.existsSync(trackFile) && 'no supabase folder here' }, () => {
  const ts = fs.readFileSync(trackFile, 'utf8').replace(/\r\n/g, '\n');
  const names = /const NAMES = new Set\(\[([\s\S]*?)\]\);/.exec(ts)[1];
  for (const name of COACH_ROWS) assert.ok(names.includes("'" + name + "'"), name + ' in NAMES');
  assert.match(/const HOOKS = new Set\(\[([\s\S]*?)\]\);/.exec(ts)[1], /'coach_invite'/);
  const block = /const COACH: [^=]+= \{\n([\s\S]*?)\n\};/.exec(ts)[1];
  const server = {};
  let row = null;
  for (const line of block.split('\n')) {
    const head = /^  (coach_[a-z]+): \{/.exec(line);
    if (head) { row = server[head[1]] = {}; }
    for (const m of line.matchAll(/([a-z]+): new Set\(\[([^\]]*)\]\)/g)) row[m[1]] = m[2].split(',').map((x) => x.trim().replace(/'/g, '')).filter(Boolean);
  }
  // Round 2 (INTERFACES-V2 section 9): the server's lists get kind, shape, turns and the two new
  // set-up states before the public release. Until then the client is ahead by
  // exactly those, by name; once the server has them this compares the full lists again.
  const serverHasRound2 = !!(server.coach_session && server.coach_session.kind);
  const client = JSON.parse(JSON.stringify(COACH));
  if (!serverHasRound2) {
    for (const k of COACH_NEW_KEYS) delete client.coach_session[k];
    client.coach_setup.state = client.coach_setup.state.filter((v) => !COACH_NEW_STATES.includes(v));
  }
  assert.deepEqual(server, client, 'client and server lists, name for name and value for value');
  const required = {};
  for (const m of /const COACH_REQUIRED[^=]+= \{([\s\S]*?)\};/.exec(ts)[1].matchAll(/(coach_[a-z]+): \[([^\]]*)\]/g)) required[m[1]] = m[2].split(',').map((x) => x.trim().replace(/'/g, ''));
  assert.deepEqual(required, COACH_REQUIRED);
  const serverKeys = /const PROP_KEYS = new Set\(\[([\s\S]*?)\]\);/.exec(ts)[1];
  for (const lists of Object.values(client)) for (const key of Object.keys(lists)) assert.ok(serverKeys.includes("'" + key + "'"), key + ' in the server PROP_KEYS');
  // A coach row is checked on its own, before the ordinary checks, and its keys are refused on other rows.
  assert.match(ts, /if \(COACH\[name\]\) return value && typeof value === 'object' && !Array\.isArray\(value\) \? coachProps\(/);
  assert.match(ts, /if \(COACH_ONLY_KEYS\.has\(key\)\) return null;/);
  if (fs.existsSync(schemaFile)) {
    const sql = fs.readFileSync(schemaFile, 'utf8');
    for (const name of COACH_ROWS) assert.equal(sql.split("'" + name + "'").length - 1, 2, name + ' in both name lists of schema.sql');
  }
});
