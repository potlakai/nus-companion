// What a computer cannot do is switched off, not broken (Companion 0.1.43, the capability table).
// A Mac has no front-window probe and no focus guard, may refuse the
// microphone, and never runs the Windows update check. These pin the three fixes from that check:
// the microphone as the computer allows it, no drift switch where drift cannot happen, and the
// coach's own wiring (sleep, lock, the maker's off-only switch) outside the Windows-only block.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createCapabilities, capsReader, FLAGS } = require('../src/growth/capabilities');
const { createGrowthStore } = require('../src/growth/store');
const { createEngine } = require('../src/growth/engine');
const prefs = require('../src/growth/prefs');
const changes = require('../src/growth/changes');
const discovery = require('../src/discovery');
const { createCoachHost, COPY } = require('../src/coach/host');
const { createTrade } = require('../src/coach/trade');
const G = require('../home/growth');

const MAC = { canSeeFront: false, canHoldFeeds: false, hasMic: true, hasSpeech: true, platform: 'darwin' };

function rig(t, o = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-coach-mac-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const clock = { t: Date.UTC(2026, 11, 7, 15) };
  const now = () => clock.t;
  const store = createGrowthStore({ file: path.join(dir, 'companion', 'growth.json'), now });
  const caps = { ...MAC, ...(o.caps || {}) };
  const engine = createEngine({ store, now, tz: 0, caps: () => caps, prefs, changes, discovery, flags: { trend: true } });
  const sent = [], guardCalls = [], timers = [];
  const guard = { active: () => false, status: () => ({ active: false }), start: (g) => { guardCalls.push(['start', g]); return { ok: true }; }, back: () => guardCalls.push(['back']), stop: () => guardCalls.push(['stop']) };
  const setTimer = (fn, ms) => { const tm = { fn, ms }; timers.push(tm); return tm; };
  const clearTimer = (tm) => { const i = timers.indexOf(tm); if (i >= 0) timers.splice(i, 1); };
  const mic = { answer: o.micReady || 'ok', asked: 0 };
  const host = createCoachHost({
    store, engine, prefs, discovery, now, tz: () => 0, setTimer, clearTimer,
    send: (channel, payload) => sent.push({ channel, payload: JSON.parse(JSON.stringify(payload === undefined ? null : payload)) }),
    caps: () => caps, switches: () => ({ coach: true, coach_offers: true }), featureFlags: () => ({ diary: true, focusGuard: true, hands: false }),
    micReady: () => { mic.asked++; return mic.answer; },
    llm: () => ({ ready: true, provider: 'fake', complete: async () => '{}' }),
    transcribe: async () => ({ text: '' }),
    trade: createTrade({ guard, now, setTimer, clearTimer }),
    busy: () => null,
    gate: { free: () => true, up: () => {}, down: () => {}, personHere: () => true },
    log: () => {},
  });
  host.page.setup({ goal: 'Explain my startup clearly in investor meetings' });
  const last = (channel) => { for (let i = sent.length - 1; i >= 0; i--) if (sent[i].channel === channel) return sent[i].payload; return null; };
  return { host, engine, store, caps, sent, guardCalls, mic, clock, last };
}

test('capabilities: only true counts, other keys are dropped, platform defaults to unknown, a reader re-reads', () => {
  const c = createCapabilities({ canSeeFront: 1, canHoldFeeds: 'yes', hasMic: true, hasSpeech: false, extra: true });
  assert.deepEqual(c, { canSeeFront: false, canHoldFeeds: false, hasMic: true, hasSpeech: false, platform: 'unknown' });
  assert.ok(Object.isFrozen(c));
  assert.deepEqual(FLAGS, ['canSeeFront', 'canHoldFeeds', 'hasMic', 'hasSpeech']);
  let mic = true;
  const read = capsReader(() => ({ hasMic: mic, platform: 'darwin' }));
  assert.equal(read().hasMic, true);
  mic = false;   // unplugged, or refused in the privacy settings
  assert.equal(read().hasMic, false, 'a function is asked again on every read');
  assert.equal(read().platform, 'darwin');
  assert.equal(capsReader(null)().platform, 'unknown');
});

test('Mac caps through the engine: work and morning may be offered, drift never, and no offer or session carries a trade', (t) => {
  const r = rig(t);
  assert.equal(r.engine.offer.consider('drift', { feedInFront: true, feeds: ['Instagram'], personHere: true }).why, 'no_trade');
  const work = r.engine.offer.consider('work', { activeMin: 600, personHere: true });
  assert.equal(work.show, true);
  assert.equal(work.offer.trade, null);
  const s = r.engine.session.start({ start: 'drift', feeds: ['Instagram'] });
  assert.equal(s.trade, null);
});

test('host on a Mac: the drift cue sends no offer and never touches the guard, even with feeds', (t) => {
  const r = rig(t);
  assert.equal(r.host.cue('drift', { feedInFront: true, feeds: ['Instagram'], personHere: true }), false);
  assert.equal(r.last('coach:offer'), null);
  r.host.act({ action: 'start', value: 1 });
  assert.equal(r.host.active(), true);
  r.host.act({ action: 'cancel' });
  assert.equal(r.host.active(), false);
  assert.deepEqual(r.guardCalls, [], 'no trade made and none released');
});

test('no microphone: no offer goes up, and a start is refused with noMic and the mic never opens', (t) => {
  const r = rig(t, { caps: { hasMic: false } });
  assert.equal(r.host.cue('work', { personHere: true }), false);
  assert.equal(r.host.cue('morning', { personHere: true }), false);
  assert.equal(r.last('coach:offer'), null);
  r.host.act({ action: 'start', value: 1 });
  assert.equal(r.host.active(), false);
  assert.equal(r.last('coach:card').text, COPY.noMic);
  assert.equal(r.last('coach:mic'), null);
  assert.equal(r.host.page.start(1).reason, 'mic');
});

test('the computer refuses the microphone: a plain sentence, no session, no mic', (t) => {
  const r = rig(t, { micReady: 'denied' });
  r.host.act({ action: 'start', value: 1 });
  assert.equal(r.host.active(), false);
  assert.equal(r.last('coach:card').text, COPY.micBlocked);
  assert.equal(r.last('coach:mic'), null);
});

test("the computer is asking: that start does not listen, the next one does", (t) => {
  const r = rig(t, { micReady: 'asking' });
  assert.equal(r.host.page.start(1).reason, 'mic_ask');
  assert.equal(r.host.active(), false);
  assert.equal(r.last('coach:card').text, COPY.micAsk);
  assert.equal(r.last('coach:mic'), null);
  r.mic.answer = 'ok';   // allowed
  assert.equal(r.host.page.start(1).ok, true);
  assert.equal(r.host.active(), true);
  assert.equal(r.mic.asked, 2);
});

test('My growth: the drift switch and its words show only where drift can happen', (t) => {
  assert.equal(rig(t).host.page.view().canDrift, false);
  assert.equal(rig(t, { caps: { canHoldFeeds: true, platform: 'win32' } }).host.page.view().canDrift, true);
  const prefsView = (canDrift) => ({ prefs: { cues: { work: true, drift: true, morning: true } }, ...(canDrift === undefined ? {} : { canDrift }) });
  assert.doesNotMatch(G.renderPrefs(prefsView(false)), /data-cue="drift"/);
  assert.match(G.renderPrefs(prefsView(false)), /data-cue="work"[\s\S]*data-cue="morning"/);
  assert.match(G.renderPrefs(prefsView(true)), /data-cue="drift"/);
  assert.match(G.renderPrefs(prefsView()), /data-cue="drift"/, 'an older view without the flag keeps all three');
  assert.doesNotMatch(G.renderSetup({ canDrift: false }), /drift to a feed/);
  assert.match(G.renderSetup({ canDrift: false }), /after a long stretch at the computer or in the morning\./);
  assert.match(G.renderSetup({ canDrift: true }), /when you drift to a feed, or in the morning\./);
});

// ---- the wiring, read from the source (the app is not started) ----
const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const between = (text, from, to) => { const a = text.indexOf(from); assert.ok(a >= 0, 'found: ' + from); const b = text.indexOf(to, a + from.length); assert.ok(b >= 0, 'found: ' + to); return text.slice(a, b); };

test('coachCaps: the trade only on Windows with the probe, the mic as macOS allows it, and a mic check before each start', () => {
  const index = read('companion/index.js');
  const caps = between(index, 'function coachCaps() {', '\n}\n');
  assert.match(caps, /canHoldFeeds: process\.platform === 'win32' && probeReady\(\) && s\.focusGuard !== false/);
  assert.match(caps, /hasMic: access !== 'denied' && access !== 'restricted'/);
  const access = between(index, 'function coachMicAccess() {', '\n}\n');
  assert.match(access, /if \(process\.platform !== 'darwin'\) return 'granted';/);
  assert.match(access, /getMediaAccessStatus\('microphone'\)/);
  const ready = between(index, 'function coachMicReady() {', '\n}\n');
  assert.match(ready, /askForMediaAccess\('microphone'\)/);
  assert.match(ready, /return 'asking';/);
  assert.match(index, /caps: coachCaps, switches: coachSwitches, micReady: coachMicReady,/);
});

test("sleep, lock and the maker's off-only switch are wired outside the update block a Mac build leaves out", () => {
  const main = read('src/main-companion.js');
  const update = between(main, "  if (!process.argv.includes('--smoke')", '\n  }\n');
  assert.doesNotMatch(update, /coachCut|coachOffCheck/, 'nothing of the coach in the Windows-only block');
  const coach = between(main, '  // 0.1.43, the speaking coach, on every platform', '\n  }\n  setSaveStateListener');
  assert.match(coach, /if \(!SMOKE\) \{/);
  assert.match(coach, /powerMonitor\.on\('suspend', \(\) => coachCut\('sleep'\)\); powerMonitor\.on\('lock-screen', \(\) => coachCut\('lock'\)\);/);
  assert.match(coach, /if \(!CHANNEL_FULL\) \{\n\s+setTimeout\(\(\) => coachOffCheck\(\)/);
  assert.match(main, /const CHANNEL_FULL = process\.platform === 'win32';/);
  // Read for its off switch alone: no notice or update from the file is offered where it is not full.
  assert.match(between(main, 'async function coachOffCheck() {', '\n}\n'), /await getChannel\(\)\.check\(\)[\s\S]*coachSwitchCheck\(\);/);
  assert.doesNotMatch(between(main, 'async function coachOffCheck() {', '\n}\n'), /adopt|updateState|home:update/);
  assert.match(main, /next: enabled => \(!CHANNEL_FULL \|\| tourMod\.shouldShow/);
});

test("offers, the invite and the morning line reach a build without the Knot's quiet tick, and never run twice", () => {
  const index = read('companion/index.js');
  // The full tick marks itself first thing, before any early return.
  assert.match(between(index, 'async function channelTick() {', '\n}\n'), /^async function channelTick\(\) \{\n  coachFullTickAt = Date\.now\(\);/);
  const tick = between(index, 'async function coachQuietTick() {', '\n}\n');
  assert.match(tick, /if \(!coachHost \|\| Date\.now\(\) - coachFullTickAt < COACH_TICK_DEFER_MS\) return false;/, 'stands down where the full tick runs');
  assert.match(tick, /window\.__knotSlotFree/, 'never over a composer or an answer');
  assert.match(tick, /coachHost\.active\(\) \|\| coachHost\.offerUp\(\) \|\| rtShowing/);
  assert.match(tick, /s\.proactive === false \|\| !rtPersonHere\(\)/);
  // The same order as Windows: the morning line where the greeting would be, then the invite or the long stretch.
  const order = [tick.indexOf('rtTryCoachGreeting()'), tick.indexOf('return rtTryCoach();')];
  assert.ok(order[0] > 0 && order[1] > order[0]);
  assert.match(tick, /s\.morningGreeting !== false && rtTryCoachGreeting\(\)/);
  assert.doesNotMatch(tick, /rtTryQuietMoment|hooks\.channel|guide:bubble|rtTryGreeting\(\)/, 'coach cards only');
  assert.match(index, /\n    channelTick,\n    coachQuietTick,\n/);
  const main = read('src/main-companion.js');
  const update = between(main, "  if (!process.argv.includes('--smoke')", '\n  }\n');
  assert.doesNotMatch(update, /coachQuietTick/);
  const coach = between(main, '  // 0.1.43, the speaking coach, on every platform', '\n  }\n  setSaveStateListener');
  assert.match(coach, /companion\.coachQuietTick\(\)\.catch\(\(\) => \{\}\); tick\(\); setInterval\(tick, 5 \* 60000\)\.unref\(\); \}, 150000\)\.unref\(\);/);
});
