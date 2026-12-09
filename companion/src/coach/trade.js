'use strict';
// The trade (Companion 0.1.43, decision 7): a practice started from a feed keeps the feeds the
// person accepted closed while it runs, through the focus guard that already ships.
//
// The rules this file holds:
//   - only the feeds the person accepted, for the planned minutes plus two;
//   - a guard the person started themselves is never touched: no trade is made over it, and one
//     of theirs that replaces ours is theirs from then on;
//   - release() frees the feeds through the guard directly, and only when the guard is ours;
//   - its own timer frees them whatever the session is doing;
//   - nothing is kept on disk here (the engine's open.trade is the mark that survives a crash,
//     and session.recover() clears it at start-up; the guard itself does not outlive the app).
//
// "Ours" is told without changing the focus guard: its status().until at the moment we started it
// is the token. A guard started again by the person has another end time.

function createTrade({ guard, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout, onFreed = () => {} } = {}) {
  let token = null;      // the guard's `until` when we started it
  let timer = null;
  let feeds = [];

  const g = () => { try { return typeof guard === 'function' ? guard() : guard; } catch (_) { return null; } };
  function mine() {
    if (token == null) return false;
    const fg = g();
    let st = null;
    try { st = fg && fg.status(); } catch (_) { st = null; }
    return !!(st && st.active && st.until === token);
  }
  function forget() { token = null; feeds = []; if (timer) { clearTimer(timer); timer = null; } }

  // -> { ok: true, until, feeds } | { ok: false, reason: 'own_guard' | 'unavailable' | 'no_feeds' }
  function start({ feeds: wanted, minutes } = {}) {
    const fg = g();
    const list = (Array.isArray(wanted) ? wanted : []).map((f) => String(f || '').slice(0, 40)).filter(Boolean);
    if (!fg || typeof fg.start !== 'function') return { ok: false, reason: 'unavailable' };
    if (!list.length) return { ok: false, reason: 'no_feeds' };
    if (mine()) return { ok: true, until: token, feeds: feeds.slice() };
    try { if (fg.active()) return { ok: false, reason: 'own_guard' }; } catch (_) { return { ok: false, reason: 'unavailable' }; }
    const mins = Math.max(1, Math.round(Number(minutes) || 0) + 2);
    let r = null;
    try { r = fg.start({ kind: 'start', feeds: list, minutes: mins, untilApp: null }); } catch (_) { r = null; }
    if (!r || !r.ok) return { ok: false, reason: 'unavailable' };
    let st = null;
    try { st = fg.status(); } catch (_) { st = null; }
    if (!st || !st.active) return { ok: false, reason: 'unavailable' };
    token = st.until;
    feeds = Array.isArray(st.feeds) ? st.feeds.slice() : list;
    // Its own timer, apart from the guard's and from the session's: the feeds come back.
    timer = setTimer(() => { timer = null; release('timer'); }, mins * 60000);
    return { ok: true, until: token, feeds: feeds.slice() };
  }

  // Free the feeds now. True when a guard of ours was ended. A guard that is not ours is left alone.
  function release(why) {
    const was = mine();
    const fg = g();
    forget();
    if (!was) return false;
    try { fg.back(); } catch (_) { try { fg.stop('coach'); } catch (__) { /* nothing more to try */ } }
    try { onFreed(String(why || '')); } catch (_) { /* the host's own business */ }
    return true;
  }

  // The person's own focus command took the guard over, or ended it: the mark goes, the guard stays theirs.
  function taken() { const had = token != null; forget(); return had; }

  return { start, release, taken, mine, feeds: () => feeds.slice(), on: () => mine() };
}

module.exports = { createTrade };
