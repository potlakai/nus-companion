'use strict';
// Where people leave off (stats eleventh edition, contract amendment k2): how each ask ended,
// whether the person wanted something done, and when an ask was heard again. The host feeds
// this the moments it already knows (words heard, an ask counted, a ledger row, a win, Hands
// finishing, a refusal) and it hands the stats hook fixed labels only. The words themselves are
// read here, on this computer, and never leave it: nothing below returns any of them, and only
// the last hearing is held in memory (for the 60 second repeat check) until the next one.
//
// It is a module of its own so it can be tested by what it does, like ask-speed.js.

// How an ask ended. acted: Nūs did it (a quick command fired, Hands acted, a reminder was set,
// text was rewritten in place). pointed: the guide showed where. answered: it was answered in
// words (an answer, a read page, an explanation off the screen, the list). refused: Nūs would not
// (the focus guard, a private field Hands will not touch). error: it failed (no AI, a failed
// model call, a paywall). none: nothing came of it in time, or the person stopped it.
const ENDS = ['acted', 'pointed', 'answered', 'refused', 'error', 'none'];
// What the words asked for: do (they start with an action word: open, close, click, play ...),
// know (they start with a question word), other.
const WANTS = ['do', 'know', 'other'];
// ask_repeat: same (the same ask again within 60 s), empty (the talk key held and nothing heard),
// one_word (one spoken word that is not a whole ask on its own, like "yes" or "stop").
const REPEATS = ['same', 'empty', 'one_word'];

const REPEAT_MS = 60 * 1000;
// A hearing is tied to the ask the host counts within this long after it.
const BIND_MS = 30 * 1000;
// An ask with no end seen in this long ended as none. Hands runs longer.
const END_MS = 2 * 60 * 1000;
const HANDS_END_MS = 15 * 60 * 1000;
const MAX_OPEN = 6;
// A refusal this soon after an ask was counted belongs to that ask.
const REFUSE_MS = 5 * 1000;
// An end seen before its ask was counted waits this long for it.
const EARLY_MS = 3 * 1000;
// A ledger row's ask began ms before it was written; it may have been counted a little earlier.
const LEDGER_SLACK_MS = 3 * 1000;

const FILLER = /^(?:(?:hey|hi|ok|okay|so|please|pls|nus|nūs|noos|um+|uh+|er+|hmm+|well|and|now|just|yo|alright|right)\b[\s,.!]*|(?:can|could|would|will) (?:you|u)\b[\s,]*(?:please\b[\s,]*)?|i (?:want|need|would like|'d like|d like) (?:you )?to\b\s*|go ahead and\b\s*|help me\b\s*(?:to\b\s*)?)+/i;
const ACTION_WORDS = new Set(['open', 'close', 'click', 'play', 'pause', 'resume', 'launch', 'start', 'run', 'type', 'write', 'send',
  'reply', 'email', 'message', 'text', 'delete', 'remove', 'move', 'copy', 'paste', 'save', 'mute', 'unmute', 'turn', 'switch',
  'scroll', 'go', 'navigate', 'search', 'google', 'book', 'order', 'download', 'install', 'uninstall', 'sign', 'log', 'fill',
  'create', 'make', 'add', 'set', 'change', 'put', 'minimize', 'maximize', 'resize', 'rename', 'upload', 'share', 'submit',
  'select', 'highlight', 'press', 'hit', 'skip', 'refresh', 'reload', 'restart', 'shut', 'lock', 'record', 'screenshot', 'zoom',
  'increase', 'decrease', 'raise', 'lower', 'enable', 'disable', 'schedule', 'remind', 'join', 'call', 'fix', 'edit', 'draft',
  'rewrite', 'translate', 'summarize', 'clear', 'empty', 'organize', 'sort', 'pin', 'unpin', 'bookmark', 'print', 'export',
  'import', 'convert', 'attach', 'forward', 'accept', 'decline', 'cancel', 'quit', 'exit', 'kill', 'end', 'post', 'publish',
  'tweet', 'like', 'follow', 'subscribe', 'unsubscribe', 'comment', 'drag', 'drop', 'buy', 'pay', 'sell', 'pick', 'choose']);
// "show me how to", "show me where" ask to be shown. ("show" and "find" on their own are left as
// other: "show me the late policy" wants to see a thing, not have it done.)
const SHOW_HOW = /^show (?:me )?(?:how|where|what|which|why|when)\b/i;
const QUESTION_WORDS = new Set(['what', 'whats', "what's", 'how', 'hows', "how's", 'where', 'wheres', "where's", 'why', 'who', 'whos', "who's",
  'when', 'which', 'is', 'are', 'was', 'were', 'does', 'do', 'did', 'can', 'could', 'should', 'would', 'will', 'am', 'explain',
  'tell', 'define', 'whats', 'wat', 'meaning']);
// One spoken word that is a whole ask on its own: never counted as a one-word hearing.
const WHOLE_WORDS = new Set(['yes', 'yeah', 'yep', 'yup', 'no', 'nope', 'nah', 'ok', 'okay', 'stop', 'next', 'back', 'thanks', 'thank',
  'hello', 'hi', 'hey', 'cancel', 'done', 'continue', 'wait', 'pause', 'play', 'mute', 'unmute', 'sure', 'right', 'left', 'up',
  'down', 'again', 'skip', 'enter', 'undo', 'redo', 'louder', 'quieter', 'bye', 'goodbye', 'nevermind']);

function words(text) { return String(text || '').toLowerCase().replace(/[^\p{L}\p{N}'\s]/gu, ' ').split(/\s+/).filter(Boolean); }
function stripFiller(text) { let t = String(text || '').trim(); for (let i = 0; i < 4; i++) { const n = t.replace(FILLER, '').trim(); if (n === t) break; t = n; } return t; }

// do / know / other, from the first word after the fillers.
function wantOf(text) {
  const t = stripFiller(text);
  if (SHOW_HOW.test(t)) return 'know';
  const first = words(t)[0] || '';
  if (!first) return 'other';
  if (ACTION_WORDS.has(first)) return 'do';
  if (QUESTION_WORDS.has(first)) return 'know';
  return 'other';
}

// The same ask again: the same words, or nearly (token overlap of three quarters or more).
function sameAsk(a, b) {
  const x = words(stripFiller(a)), y = words(stripFiller(b));
  if (!x.length || !y.length) return false;
  if (x.join(' ') === y.join(' ')) return true;
  const sx = new Set(x), sy = new Set(y);
  let both = 0;
  for (const w of sx) if (sy.has(w)) both++;
  return both / (sx.size + sy.size - both) >= 0.75;
}

function oneWord(text) { const w = words(text); return w.length === 1 && !WHOLE_WORDS.has(w[0]); }

// A ledger row (src/usage-ledger.js) -> an end, or null when the row says nothing about an ask's end.
// Hands is settled when it finishes (handsEnd), not by its per-step rows. A walkthrough counts at its
// first step. A solve noticed by itself, a drawing and a task row are not asks.
function endFromLedger(rec) {
  if (!rec) return null;
  const f = rec.feature;
  // The person stopped it (Esc, "stop"): nothing came of it, it did not fail.
  if (rec.outcome === 'stopped' || rec.outcome === 'cancelled') return LEDGER_FAMILY[f] && !(Number(rec.step) > 1) ? 'none' : null;
  const failed = rec.outcome && rec.outcome !== 'ok' && rec.outcome !== 'explain';
  if (f === 'guide') { if (Number(rec.step) > 1) return null; return failed ? 'error' : rec.outcome === 'explain' ? 'answered' : 'pointed'; }
  if (f === 'answer' || f === 'recall' || f === 'page') return failed ? 'error' : 'answered';
  if (f === 'rewrite' || f === 'reflex') return failed ? 'error' : 'acted';
  return null;
}
// Which asks (by the feature the host counted them under) a signal can end. A ledger row or a win
// ends only an ask of its own kind, so a row written before its ask was counted (a quick command
// fires inside the reflex layer, a find rings its target, both before noteAsk) never ends an older
// ask that is still waiting: it is held a moment for its own ask instead (EARLY_MS).
const LEDGER_FAMILY = { guide: ['guide'], answer: ['chat', 'memory', 'plan', 'recall', 'project', 'greeting'], recall: ['recall', 'memory', 'chat'],
  page: ['page_read', 'chat', 'guide'], rewrite: ['rewrite', 'chat'], reflex: ['reflex'] };
const WIN_FAMILY = { guide: ['guide'], reflex: ['reflex'], rewrite: ['rewrite', 'chat'], reminder: ['reminder'], focus_guard: ['focus_guard'],
  memory: ['memory', 'recall'], chat: ['chat', 'memory', 'plan', 'project'], recall: ['recall', 'memory'], page_read: ['page_read', 'chat', 'guide'],
  project: ['project', 'chat'] };
// A win (index.js WIN_FEATURES, already mapped to the stats name) -> an end.
const WIN_END = { guide: 'pointed', hands: 'acted', reflex: 'acted', rewrite: 'acted', reminder: 'acted', focus_guard: 'acted', memory: 'acted',
  chat: 'answered', recall: 'answered', page_read: 'answered', project: 'answered' };
function endFromWin(feature) { return WIN_END[feature] || null; }
// Hands finished (src/hands/agent.js finish): its outcome and how many steps it took.
function handsEnd(outcome, steps) {
  if (outcome === 'ok') return 'acted';
  if (outcome === 'guarded') return 'refused';
  if (outcome === 'error') return 'error';
  if (outcome === 'budget' || outcome === 'stuck' || outcome === 'asked' || outcome === 'away') return Number(steps) > 0 ? 'acted' : 'error';
  return 'none';   // stopped, declined (the person said no), anything else
}

/**
 * @param {object} o
 * @param {(row: {feature: string, end: string, want?: string}) => void} o.onEnd
 * @param {(kind: string) => void} o.onRepeat
 * @param {() => number} [o.now]
 * @param {Function} [o.setTimeout]
 * @param {Function} [o.clearTimeout]
 */
function createLeftOff(o) {
  const now = o.now || Date.now;
  const later = o.setTimeout || setTimeout;
  const cancel = o.clearTimeout || clearTimeout;
  let last = null;      // { text, at } of the last hearing, for the repeat check (60 s at most)
  let hearing = null;   // { want, at } waiting for the ask the host counts next
  const open = [];      // asks counted and not yet ended: { feature, want, timer }

  function say(fn, arg) { try { fn(arg); } catch (_) { /* stats never break an ask */ } }
  function settle(a, end) {
    const i = open.indexOf(a);
    if (i < 0) return;
    open.splice(i, 1);
    cancel(a.timer);
    say(o.onEnd, { feature: a.feature, end, ...(a.want ? { want: a.want } : {}) });
  }

  // Words were heard (spoken) or typed and are about to be routed.
  function heard(text, source) {
    const t = now();
    const s = String(text || '').trim();
    if (!s) return;
    let rep = null;
    if (source === 'voice' && oneWord(s)) rep = 'one_word';
    else if (last && t - last.at < REPEAT_MS && sameAsk(s, last.text)) rep = 'same';
    last = { text: s, at: t };
    hearing = { want: wantOf(s), at: t };
    if (rep) say(o.onRepeat, rep);
  }
  // The talk key was held and nothing was heard.
  function heardNothing() { last = null; hearing = null; say(o.onRepeat, 'empty'); }
  // The host counted an ask (noteAsk). An outcome other than ok ended it at once.
  function asked(feature, outcome) {
    const t = now();
    const want = hearing && t - hearing.at < BIND_MS ? hearing.want : null;
    hearing = null;
    const a = { feature: String(feature || 'chat'), want, at: t, timer: null };
    open.push(a);
    // Too many waiting: the oldest that is not a running Hands task ends as none.
    while (open.length > MAX_OPEN) settle(open.find((x) => x.feature !== 'hands' && x !== a) || open[0], 'none');
    if (!open.includes(a)) return;
    if (outcome && outcome !== 'ok') { settle(a, outcome === 'cancelled' ? 'none' : 'error'); return; }
    if (a.feature === 'greeting') { settle(a, 'answered'); return; }
    // An end that came just before this ask was counted, of this ask's kind, is its end.
    if (early && t - early.at < EARLY_MS && (!early.family || early.family.includes(a.feature))) { const e = early.end; early = null; settle(a, e); return; }
    a.timer = later(() => settle(a, 'none'), a.feature === 'hands' ? HANDS_END_MS : END_MS);
    if (a.timer && typeof a.timer.unref === 'function') a.timer.unref();
  }
  // The newest open ask, not a Hands task, of one of these kinds (any kind when family is null),
  // counted no earlier than since, ended this way. None: with hold (a ledger row, which can be
  // written before its ask is counted), held a moment for its own ask (asked); otherwise dropped.
  let early = null;
  function ended(end, family, since, hold) {
    if (!ENDS.includes(end)) return;
    for (let i = open.length - 1; i >= 0; i--) {
      const a = open[i];
      if (a.feature === 'hands' || (family && !family.includes(a.feature)) || (since != null && a.at < since)) continue;
      settle(a, end);
      return;
    }
    // Only a success comes ahead of its ask; a stray error or stop is not held for the next one.
    if (hold && end !== 'error' && end !== 'none') early = { end, family: family || null, at: now() };
  }
  // Hands finished: every open Hands ask ends with it (a follow-up belongs to the same run).
  function handsDone(outcome, steps) {
    const end = handsEnd(outcome, steps);
    for (const a of open.slice()) if (a.feature === 'hands') settle(a, end);
  }
  // The focus guard said no. Most of the time that is before any ask was counted ("open Instagram"
  // with the guard on is refused at once, and nothing opens): then the words just heard are the ask,
  // ended as refused under the guard's own feature name. A Hands task the guard refused was counted
  // a moment before: that ask ends as refused.
  function refused() {
    const t = now();
    const newest = open[open.length - 1];
    if (newest && t - newest.at < REFUSE_MS) { settle(newest, 'refused'); return; }
    if (hearing && t - hearing.at < BIND_MS) { const want = hearing.want; hearing = null; say(o.onEnd, { feature: 'focus_guard', end: 'refused', want }); }
  }
  // A ledger row knows how long its ask took (ms): it ends only an ask counted since then (with a
  // little slack), never an older one still waiting.
  function ledger(rec) {
    const e = endFromLedger(rec);
    if (!e) return;
    const ms = Number(rec.ms);
    ended(e, LEDGER_FAMILY[rec.feature], Number.isFinite(ms) && ms >= 0 ? now() - ms - LEDGER_SLACK_MS : null, true);
  }
  function win(feature) { const e = endFromWin(feature); if (e && feature !== 'hands') ended(e, WIN_FAMILY[feature] || [feature]); }
  return { heard, heardNothing, asked, ended, handsDone, refused, ledger, win, open: () => open.length };
}

module.exports = { createLeftOff, wantOf, sameAsk, oneWord, endFromLedger, endFromWin, handsEnd, stripFiller,
  ENDS, WANTS, REPEATS, REPEAT_MS, BIND_MS, END_MS, HANDS_END_MS, EARLY_MS, LEDGER_FAMILY, WIN_FAMILY };
