'use strict';
// Which rows of the usage ledger are an answered ask, and how one is counted
// for the anonymous ask_speed stat (contract amendment j). The host's
// noteAskSpeed (index.js) calls this for every ledger row and hands what it
// returns to the stats hook; nothing here sends anything, and nothing here
// sees what was asked or answered.
//
// It is a module of its own so it can be tested by what it does. The first cut
// sat in index.js, checked only by reading its source, and it counted no Hands
// task at all (its first step was written down as step 2), counted an ask that
// failed at once as a fast answer, and counted a quick pick twice (security
// review 2026-11-24).

// Ledger feature -> the stat's feature name. A solve noticed by itself, a
// drawing and a background task are not asks, so they are not here.
const SPEED_FEATURE = { reflex: 'reflex', guide: 'guide', answer: 'chat', recall: 'recall', page: 'page_read', rewrite: 'rewrite', hands: 'hands' };
// Two rows that began this close together are the same ask written down twice.
const SAME_ASK_MS = 400;

// rec: the ledger row. prev: { feature, startedAt } of the ask counted before,
// or null. now: the time the row was written. -> { feature, ms, gapMs, startedAt } or null.
function askFromLedger(rec, prev, now) {
  const feature = rec && SPEED_FEATURE[rec.feature];
  if (!feature) return null;
  // A walkthrough and a Hands task count once, at their first step.
  if ((rec.feature === 'hands' || rec.feature === 'guide') && Number(rec.step) > 1) return null;
  // Only an ask that was answered ("explain" is an answer read off the screen).
  if (rec.outcome && rec.outcome !== 'ok' && rec.outcome !== 'explain') return null;
  const ms = Number(rec.ms);
  if (!Number.isFinite(ms) || ms < 0 || ms > 10 * 60 * 1000) return null;
  const startedAt = Number(now) - ms;
  // A quick pick, then the model's own pick for that step: one ask.
  if (prev && prev.feature === feature && Math.abs(startedAt - prev.startedAt) < SAME_ASK_MS) return null;
  return { feature, ms, gapMs: prev ? Math.max(0, startedAt - prev.startedAt) : null, startedAt };
}

module.exports = { askFromLedger, SPEED_FEATURE, SAME_ASK_MS };
