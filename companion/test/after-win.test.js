'use strict';
// What Pip says after something worked ("That is 10 things I have done for you") waits for the answer
// to be closed. On a Mac, 2026-12-25, it replaced a looked-up answer after six seconds.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const src = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');

function harness(slot) {
  const from = src.indexOf('let rtWinTimer = null;'), to = src.indexOf('function rtTryAutostart()');
  assert.ok(from > 0 && to > from);
  const shown = [], timers = [];
  const make = new Function('slot', 'shown', 'timers', `
    let rtAutostartPending = false, rtMilestonePending = 10;
    const slotFree = async () => slot.free, rtFree = () => true, rtTryAutostart = () => false;
    const rtShow = (hook, kicker, text) => { shown.push(text); return true; };
    const getRetention = () => ({ milestoneShown() {} });
    const setTimeout = (fn, ms) => { timers.push({ fn, ms }); return timers.length; }, clearTimeout = () => {};
    ${src.slice(from, to)}
    return rtTryAfterWin;`);
  return { run: make(slot, shown, timers), shown, timers };
}

test('the milestone waits while an answer is up, and comes once it is gone', async () => {
  const slot = { free: false };
  const h = harness(slot);
  await h.run();
  assert.deepEqual(h.shown, []);
  assert.equal(h.timers.length, 1, 'it looks again');
  slot.free = true;
  await h.timers[0].fn();
  assert.deepEqual(h.shown, ['That is 10 things I have done for you.']);
  await h.run();
  assert.equal(h.shown.length, 1, 'said once');
});

test('typed words during a walkthrough do what said ones do, and Stop takes the lookup note away (Mac test 2026-12-26)', () => {
  const ask = src.slice(src.indexOf("companionIpc.on('companion:guide:ask'"), src.indexOf("const wasActive = !!(guide && guide.active());"));
  assert.match(ask, /guidePointing\(\) && stuckWords\(p\.text\) && guide\.stuck\(p\.text\)/);
  assert.match(ask, /howTo\(p\.text\)[^\n]+guide\.dismiss\('new ask'\)/);
  const stop = src.slice(src.indexOf('function stopEverything('), src.indexOf('function pttCancel('));
  assert.match(stop, /send\('guide:hint', \{ clear: lookupLine \}\)/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'renderer', 'renderer.js'), 'utf8'), /p\.clear\) \{ if \(isShown\(knotHint\) && knotHint\.textContent === p\.clear\) hideHint\(\)/);
});
