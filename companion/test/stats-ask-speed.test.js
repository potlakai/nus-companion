// 0.1.40 (tenth edition on the server): "fast the first day, very slow after I restarted", and
// the ask rows carried no time. One ask_speed {feature, speed, gap} per answered ask: how long it
// took, in coarse bands, and how long since the ask before it in this run (which says what had
// gone cold). At most 20 a day; nothing about what was asked or answered.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createStats, EVENTS, PROP_KEYS, SPEEDS, GAPS, ASK_SPEED_PER_DAY, speedOf, gapOf } = require('../src/stats');
const { askFromLedger, SPEED_FEATURE } = require('../src/ask-speed');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8').replace(/\r\n/g, '\n');
function rig(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-stats-speed-'));
  const calls = [];
  let settings = { sendStats: opts.off ? false : true };
  const fetch = async (url, init) => { calls.push(JSON.parse(init.body)); return { status: 204 }; };
  const clock = { t: Date.parse('2026-11-24T10:00:00Z') };
  const stats = createStats({ userData: dir, settings: { get: () => settings, set: (p) => { settings = { ...settings, ...p }; } },
    appVersion: '0.1.40', platform: 'win32', packaged: true, env: {}, fetch, now: () => clock.t, setInterval: () => ({ unref() {} }), clearInterval() {} });
  return { stats, calls, clock, rows: () => calls.filter((c) => c.name === 'ask_speed') };
}

test('the bands: seconds to the answer, minutes since the ask before', () => {
  assert.deepEqual(SPEEDS, ['under2', '2to4', '4to8', '8to15', 'over15']);
  assert.deepEqual(GAPS, ['first', 'under5', '5to30', 'over30']);
  assert.deepEqual([0, 1999, 2000, 3999, 4000, 7999, 8000, 14999, 15000, 600000].map(speedOf), ['under2', 'under2', '2to4', '2to4', '4to8', '4to8', '8to15', '8to15', 'over15', 'over15']);
  assert.deepEqual([null, undefined, 0, 299999, 300000, 1799999, 1800000, 86400000].map(gapOf), ['first', 'first', 'under5', 'under5', '5to30', '5to30', 'over30', 'over30']);
  assert.ok(EVENTS.has('ask_speed') && PROP_KEYS.has('speed') && PROP_KEYS.has('gap'));
});

test('an answered ask sends its feature and two bands, nothing else; an unknown feature sends nothing', async () => {
  const r = rig();
  await r.stats.askSpeed('guide', 6200, null);
  await r.stats.askSpeed('chat', 1500, 45 * 60000);
  await r.stats.askSpeed('what the user typed', 1000, null);
  await r.stats.askSpeed('guide', NaN, null);
  assert.deepEqual(r.rows().map((c) => c.props), [{ feature: 'guide', speed: '4to8', gap: 'first' }, { feature: 'chat', speed: 'under2', gap: 'over30' }]);
  assert.deepEqual(Object.keys(r.rows()[0]).sort(), ['app_version', 'install_id', 'name', 'platform', 'product', 'props']);
});

test('at most twenty a day, counted again the next day; stats off sends none', async () => {
  const r = rig();
  for (let i = 0; i < ASK_SPEED_PER_DAY + 5; i++) await r.stats.askSpeed('reflex', 300, 1000);
  assert.equal(ASK_SPEED_PER_DAY, 20);
  assert.equal(r.rows().length, 20);
  r.clock.t += 24 * 3600 * 1000;
  await r.stats.askSpeed('reflex', 300, 1000);
  assert.equal(r.rows().length, 21);
  const off = rig({ off: true });
  await off.stats.askSpeed('guide', 3000, null);
  assert.equal(off.rows().length, 0);
});

// Which ledger rows count, tested by what it does. The first cut was checked only by reading the
// host's source, and it counted no Hands task at all, counted an ask that failed at once as a fast
// answer, and counted a quick pick twice (security review 2026-11-24).
test('which ledger rows are an answered ask: once each, a walkthrough or a Hands task at its first step', () => {
  const now = 1000000;
  assert.deepEqual(askFromLedger({ feature: 'hands', step: 1, outcome: 'ok', ms: 5000 }, null, now), { feature: 'hands', ms: 5000, gapMs: null, startedAt: now - 5000 });
  assert.equal(askFromLedger({ feature: 'hands', step: 2, outcome: 'ok', ms: 5000 }, null, now), null, 'a later step is the same task');
  assert.equal(askFromLedger({ feature: 'guide', step: 3, outcome: 'ok', ms: 900 }, null, now), null);
  // An ask that failed at once is not a fast answer.
  for (const outcome of ['error', 'step-failed', 'skipped', 'none']) assert.equal(askFromLedger({ feature: 'answer', outcome, ms: 40 }, null, now), null, outcome);
  assert.equal(askFromLedger({ feature: 'guide', step: 1, outcome: 'explain', ms: 3000 }, null, now).feature, 'guide', 'an answer read off the screen is an answer');
  assert.equal(askFromLedger({ feature: 'answer', outcome: 'ok', ms: 2000 }, null, now).feature, 'chat');
  assert.deepEqual(Object.keys(SPEED_FEATURE), ['reflex', 'guide', 'answer', 'recall', 'page', 'rewrite', 'hands']);
  // Not asks: a solve noticed by itself, a drawing, a background task. And never a name made up elsewhere.
  for (const feature of ['solve', 'draw', 'task', 'what the user typed']) assert.equal(askFromLedger({ feature, outcome: 'ok', ms: 1000 }, null, now), null, feature);
  for (const ms of [NaN, -1, 11 * 60000]) assert.equal(askFromLedger({ feature: 'answer', outcome: 'ok', ms }, null, now), null, String(ms));
  // The time since the ask before, from when each began.
  assert.equal(askFromLedger({ feature: 'reflex', outcome: 'ok', ms: 1000 }, { feature: 'chat', startedAt: now - 600000 }, now).gapMs, 599000);
  // A quick pick, then the model's own pick for the same step: one ask, written down twice.
  const quick = askFromLedger({ feature: 'guide', step: 1, outcome: 'ok', ms: 800 }, null, now);
  assert.equal(askFromLedger({ feature: 'guide', step: 1, outcome: 'ok', ms: 2800 }, quick, now + 2000), null);
  assert.ok(askFromLedger({ feature: 'guide', step: 1, outcome: 'ok', ms: 900 }, quick, now + 60000), 'the next walkthrough counts');
});

test('the host hands every ledger row to it, and Hands writes its first step down as step 1', () => {
  const main = read('companion/index.js');
  assert.match(main, /try \{ noteAskSpeed\(rec\); \} catch \(_\) \{ \/\* stats never break an answer \*\/ \}/, 'every ledger row goes past it');
  assert.match(main, /const ask = askFromLedger\(rec, lastSpeedAsk, Date\.now\(\)\);\n  if \(!ask\) return;\n  lastSpeedAsk = \{ feature: ask\.feature, startedAt: ask\.startedAt \};/);
  assert.match(main, /getLedger\(\)\.record\(\{ feature: 'guide', step: rec\.step,/, 'the walkthrough says which step it was');
  assert.match(read('companion/src/hands/agent.js'), /T\.steps\+\+;\n      T\.spoke = said > 0;\n      if \(this\.d\.ledger\) \{ try \{ this\.d\.ledger\.record\(\{ feature: 'hands', step: T\.steps,/, 'after the count went up, so the first step is 1');
  assert.match(read('src/main-companion.js'), /onAskSpeed: \(\{ feature, ms, gapMs \}\) => stats\.askSpeed\(feature, ms, gapMs\),/);
});

// Second pass of that review: an ask the guide could not answer (no AI set up, the answer failed,
// the screen could not be read) was written down as "explain", the same as an answer, so it
// counted as a fast one. It is written down as a failure now, in the ledger too.
test('a guide ask that got no answer is written down as a failure, not as an answer', async () => {
  const { GuideSession } = require('../src/guide/session');
  const CAP = { dataUrl: 'data:image/jpeg;base64,AAAA', width: 1280, height: 720, pxWidth: 1920, pxHeight: 1080, display: { bounds: { x: 0, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 } };
  const session = (llm) => {
    const timings = [];
    const g = new GuideSession({
      capture: async () => CAP,
      probe: { available: true, async request(op) { if (op === 'fg') return { hwnd: 7, title: 'Notes - Firefox', process: 'firefox', pid: 5 }; if (op === 'uia.list') return { elements: [] }; return {}; }, async watch() { return { ok: true }; }, async unwatch() { return { ok: true }; }, status() { return { watching: null }; } },
      llm: () => llm,
      send: () => {}, screenToDip: (p) => p, dipToScreen: (p) => p, winBounds: () => ({ x: 0, y: 0, width: 1920, height: 1040 }),
      hashCapture: () => null, drawOn: () => false, readWords: async () => null,
      onTiming: (rec) => timings.push(rec), selfPid: 999, log: () => {}, sleep: async () => {}, now: () => 1000,
    });
    return { g, timings };
  };
  const flush = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
  const none = session({ ready: false });
  await none.g.start('what is this', 'typed', { answer: 'explain' });
  await flush();
  assert.deepEqual(none.timings.map((t) => [t.end, t.failed]), [['explain', true]], 'no AI set up');
  none.g.dismiss('test');
  const broke = session({ ready: true, provider: 'publik', async complete() { throw new Error('HTTP 500'); } });
  await broke.g.start('what is this', 'typed', { answer: 'explain' });
  await flush();
  assert.deepEqual(broke.timings.map((t) => [t.end, t.failed]), [['explain', true]], 'the answer failed');
  broke.g.dismiss('test');
  const fine = session({ ready: true, provider: 'publik', async complete() { return 'It is a page of notes.'; } });
  await fine.g.start('what is this', 'typed', { answer: 'explain' });
  await flush();
  assert.equal(fine.timings.length >= 1 && fine.timings.every((t) => t.failed === false), true, 'an answer is an answer');
  fine.g.dismiss('test');
  assert.match(read('companion/index.js'), /outcome: rec\.failed \? 'error' : rec\.end === 'explain' \? 'explain' : 'ok',/, 'the ledger writes a failure down as one');
  assert.equal(askFromLedger({ feature: 'guide', step: 1, outcome: 'error', ms: 30 }, null, 1000000), null);
});
