'use strict';
// Noticing a routine: the things the person has the Knot open at the start of
// their day, on three days or more. When today is one of those days, it is
// offered once ("You open Excel and Gmail most mornings. Want me to do that
// for you?"). A yes makes it their morning routine; a no is remembered
// (routines.js decline) and that pattern is never offered again.
//
// It learns only from the diary (src/diary.js): what the person did through
// Nus. It never watches which windows are open and never reads the screen.
//
// Pure: the diary's entries and the clock are passed in.
const { localDay } = require('../retention');
const { stepKey, signature } = require('./routines');

const DAY_MS = 86400000;
const MIN_DAYS = 3;                 // the third time is when it is offered
const LOOKBACK_DAYS = 10;
const START_WINDOW_MS = 45 * 60000; // "the start of the day": from the first thing they did
const LAUNCHES = new Set(['open_app', 'open_site']);
const MAX_STEPS = 5;

// day -> the launches in the first 45 minutes of that day's use, in order, once each.
function openers(entries, { windowMs = START_WINDOW_MS } = {}) {
  const byDay = new Map();
  for (const e of (entries || []).slice().sort((a, b) => a.at - b.at)) {
    const day = localDay(e.at);
    if (!byDay.has(day)) byDay.set(day, { firstAt: e.at, steps: [], keys: new Set() });
    const d = byDay.get(day);
    const s = e.kind === 'action' ? e.step : null;
    if (!s || !LAUNCHES.has(s.intent) || e.at - d.firstAt > windowMs) continue;
    const k = stepKey(s);
    if (!k || d.keys.has(k)) continue;
    d.keys.add(k);
    d.steps.push(s);
  }
  return byDay;
}

// -> { steps, days, signature } or null.
//   known: routines already saved (their steps are not offered again)
//   declined: signatures the person said no to
function candidate(entries, { now = Date.now(), minDays = MIN_DAYS, lookbackDays = LOOKBACK_DAYS, known = [], declined = [] } = {}) {
  const today = localDay(now);
  const recent = (entries || []).filter((e) => now - e.at <= lookbackDays * DAY_MS);
  const byDay = openers(recent);
  const todays = byDay.get(today);
  if (!todays || !todays.steps.length) return null;
  // How many days each of today's launches opened the day, and where in the order.
  const picked = [];
  for (const s of todays.steps) {
    const k = stepKey(s);
    let days = 0, place = 0;
    for (const d of byDay.values()) { const i = d.steps.findIndex((x) => stepKey(x) === k); if (i >= 0) { days++; place += i; } }
    if (days >= minDays) picked.push({ step: s, days, place: place / days });
  }
  if (!picked.length) return null;
  picked.sort((a, b) => a.place - b.place);
  const steps = picked.slice(0, MAX_STEPS).map((p) => p.step);
  const sig = signature(steps);
  if (declined.includes(sig)) return null;
  const keys = steps.map(stepKey);
  // A no covers the pattern, not just the exact list: after "no" to Excel and
  // Gmail, Excel alone (one dropped) or Excel, Gmail and Spotify (one added)
  // is the same offer again.
  for (const d of declined) {
    const no = new Set(String(d || '').split('|').filter(Boolean));
    if (!no.size) continue;
    if (keys.every((k) => no.has(k)) || Array.from(no).every((k) => keys.includes(k))) return null;
  }
  // Already theirs: a saved routine that opens all of these.
  for (const r of known) { const have = new Set((r.steps || []).map(stepKey)); if (keys.every((k) => have.has(k))) return null; }
  return { steps, days: Math.min(...picked.slice(0, MAX_STEPS).map((p) => p.days)), signature: sig };
}

module.exports = { candidate, openers, MIN_DAYS, LOOKBACK_DAYS, START_WINDOW_MS };
