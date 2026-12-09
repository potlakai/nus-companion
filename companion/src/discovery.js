'use strict';
// Helping people find what they can change, without nagging (0.1.43). Generic: any feature can
// register capabilities here; 0.1.43 registers the coach's and a short fixed list of features that
// already ship, for "What can I ask you?". Pure: no disk, no Date.now().
//
// A tip is never its own pop-up. It is one extra line on a card that is already up. At most one a
// day, each at most twice, never again once used or dismissed, none with tips off, none on a day the
// person said "Not today", none while paused, none during a session or a busy moment.
//
// State (in the growth file): discovery: { tipsOff, caps: { [id]: { shown: [at], usedAt, dismissedAt,
// interested, off } } }

const { localDay, nowMs } = require('./growth/changes');

const isWin = (caps) => !!caps && (caps.platform === 'win32' || caps.platform === 'windows' || caps.platform === 'win');
const coachOn = (flags) => !flags || flags.coach !== false;
const offersOn = (flags) => coachOn(flags) && (!flags || flags.coach_offers !== false);

// Every example phrase here is something the app really does on this version. The coach examples
// pass prefs.gate with no card up and parse to the right change (test: discovery.test.js); the
// general ones come from self-manual.js FEATURES (test: their ids are FEATURES ids).
const registry = [
  // ---- the coach (tips and "What can I change?") ----
  { id: 'coach_start', area: 'coach', title: 'Speaking practice', line: 'You can start practice any time, without waiting for me to offer.', examples: ["Let's practise", 'Start a 3 minute speaking practice'], supported: (caps, flags) => coachOn(flags) && (!caps || caps.hasMic !== false) },
  { id: 'coach_length', area: 'coach', title: 'Session length', line: 'Want shorter or longer sessions? Just say so.', examples: ['Make my practice 1 minute', 'Make my practice 5 minutes'], supported: (caps, flags) => coachOn(flags) },
  { id: 'coach_pause', area: 'coach', title: 'Pause offers', line: 'Busy week? You can pause offers and still practise when you like.', examples: ['Pause practice until Friday', 'No practice this week'], supported: (caps, flags) => offersOn(flags) },
  { id: 'coach_window', area: 'coach', title: 'Times', line: 'Is this usually a bad time? You can pick when I offer.', examples: ['Only offer practice after 4 pm', 'No practice offers in the mornings'], supported: (caps, flags) => offersOn(flags) },
  { id: 'coach_frequency', area: 'coach', title: 'How often', line: 'You decide how often I offer.', examples: ['Offer practice less often', 'Only coach me when I ask'], supported: (caps, flags) => offersOn(flags) },
  { id: 'coach_cues', area: 'coach', title: 'Moments', line: 'Each moment I offer practice has its own switch.', examples: ['Turn off the morning practice line', 'No practice offers after long stretches'], supported: (caps, flags) => offersOn(flags) },
  { id: 'coach_focus', area: 'coach', title: 'Focus', line: 'You can choose what we work on.', examples: ['Focus my practice on storytelling', 'Focus my practice on being concise'], supported: (caps, flags) => coachOn(flags) },
  { id: 'coach_topic', area: 'coach', title: 'Your own material', line: 'Practice can be about your real work.', examples: ['Make my practice about my business', 'Practise my pitch for Thursday'], supported: (caps, flags) => coachOn(flags) },
  { id: 'coach_tone', area: 'coach', title: 'Feedback tone', line: 'You can make the feedback gentler or more direct.', examples: ['Make my practice feedback gentler', 'Give me more direct feedback on my speaking'], supported: (caps, flags) => coachOn(flags) },
  { id: 'coach_memory', area: 'coach', title: 'What Nūs remembers', line: 'You can ask what I remember about your practice, and change it.', examples: ['What do you remember about my speaking?', 'Forget my practice topic'], supported: (caps, flags) => coachOn(flags) },
  { id: 'coach_why', area: 'coach', title: 'Why this skill', line: 'You can always ask why we are working on something.', examples: ['Why am I practising this?'], supported: (caps, flags) => coachOn(flags) },
  { id: 'coach_objectives', area: 'coach', title: 'More than one thing', line: 'You can work on more than one thing at a time.', examples: ['I also want to get better at storytelling', 'Switch my main focus to public speaking'], supported: (caps, flags) => coachOn(flags) },
  { id: 'coach_recommend', area: 'coach', title: 'What to practise', line: 'Not sure what to work on today? Ask me.', examples: ['What should I practise today?'], supported: (caps, flags) => coachOn(flags) },
  { id: 'coach_voice', area: 'coach', title: 'Spoken or shown', line: 'Practice can be said out loud or only shown on the card.', examples: ['Speak to me in practice', "Don't speak in practice", 'Hide what you heard in practice'], supported: (caps, flags) => coachOn(flags) },
  { id: 'coach_progress', area: 'coach', title: 'Your progress', line: 'Everything you have done is in My growth.', examples: ['What have I practised so far?', 'Open my growth'], supported: (caps, flags) => coachOn(flags) },
  // ---- features that already ship (self-manual.js FEATURES), for "What can I ask you?" ----
  { id: 'guide', area: 'general', title: 'Show me where', line: 'I point at things on your screen, step by step.', examples: ['Where is the save button?'], supported: () => true },
  { id: 'page_read', area: 'general', title: 'Read and explain the screen', line: 'I read what is on your screen and explain it.', examples: ['Summarize this page', 'Explain this error'], supported: () => true },
  { id: 'reflex', area: 'general', title: 'Quick commands', line: 'Done at once, on this computer.', examples: ['Open Spotify', 'Volume up'], supported: () => true },
  { id: 'reminder', area: 'general', title: 'Reminders and timers', line: 'I keep your reminders and timers.', examples: ['Remind me at 4 to call mom', 'Set a timer for 10 minutes'], supported: () => true },
  { id: 'list', area: 'general', title: 'Your list', line: 'A list on this computer.', examples: ['Add call the bank to my list', 'Show my list'], supported: () => true },
  { id: 'memory', area: 'general', title: 'What Nūs remembers', line: 'Tell me things to remember. Change or forget them any time.', examples: ['Remember my dorm is Clark Hall'], supported: () => true },
  { id: 'recall', area: 'general', title: 'Where you left off', line: 'I can tell you where you left off.', examples: ['Where did I leave off?'], supported: (caps, flags) => !flags || flags.diary !== false },
  { id: 'dictation', area: 'general', title: 'Dictation', line: 'Hold Ctrl and Win in any text box and speak: I type for you.', examples: [], supported: (caps, flags) => isWin(caps) && (!flags || flags.dictation !== false) },
  { id: 'focus_guard', area: 'general', title: 'Focus guard', line: 'Feed tabs close until the time is up.', examples: ['Keep me off Reels for 20 minutes'], supported: (caps, flags) => !!caps && caps.canHoldFeeds === true && (!flags || flags.focusGuard !== false) },
  { id: 'hands', area: 'general', title: 'Hands', line: 'I click and type for you. Esc stops me.', examples: ['Open Notepad and write my list'], supported: (caps, flags) => isWin(caps) && !!flags && flags.hands === true },
];
const byId = new Map(registry.map((e) => [e.id, e]));

// Which tips may ride on which card, in order of preference.
const MOMENTS = {
  after_session: ['coach_length', 'coach_frequency', 'coach_focus', 'coach_topic', 'coach_objectives', 'coach_recommend'],
  after_feedback: ['coach_tone', 'coach_topic', 'coach_focus', 'coach_voice'],
  after_criticism: ['coach_frequency', 'coach_window', 'coach_tone'],
  on_offer: ['coach_window', 'coach_length', 'coach_pause'],
  after_sessions_5: ['coach_progress', 'coach_memory', 'coach_recommend', 'coach_objectives'],
};
const MAX_SHOWN = 2;

const capState = (state, id) => (state && state.discovery && state.discovery.caps && state.discovery.caps[id]) || {};
const ok = (e, caps, flags) => { try { return !!e.supported(caps || {}, flags || {}); } catch { return false; } };
function shownToday(state, today, tz) {
  const all = (state && state.discovery && state.discovery.caps) || {};
  return Object.values(all).some((c) => Array.isArray(c && c.shown) && c.shown.some((at) => localDay(at, tz) === today));
}
function declinedOn(state, today, tz) {
  return ((state && state.offers) || []).some((o) => o && o.answer === 'not_today' && localDay(o.at, tz) === today);
}
function pausedOn(state, today) {
  const p = state && state.skills && state.skills.speaking && state.skills.speaking.prefs;
  return !!(p && typeof p.pauseUntil === 'string' && p.pauseUntil > today);
}

// -> { capId, line, examples } or null. Never marks anything: the host calls mark(..., 'shown') once
// the card carrying it is really on screen.
// opts: { caps, flags, now, tz, declinedToday, paused, inSession, busy }
function pick(state, moment, opts = {}) {
  const order = MOMENTS[moment];
  if (!order) return null;
  const { caps, flags, tz } = opts;
  const now = opts.now != null ? opts.now : 0;
  const today = localDay(now, tz);
  if (state && state.discovery && state.discovery.tipsOff) return null;
  if (opts.declinedToday || declinedOn(state, today, tz)) return null;
  if (opts.paused || pausedOn(state, today)) return null;
  if (opts.inSession || opts.busy || (state && state.open && state.open.session)) return null;
  if (shownToday(state, today, tz)) return null;
  if (moment === 'on_offer' && !offersOn(flags)) return null; // with offers off there is no offer card to ride on
  if (moment === 'after_sessions_5' && ((state && state.sessions) || []).filter((s) => s && (s.credit === 'full' || s.credit === 'partial')).length < 5) return null;
  for (const id of order) {
    const e = byId.get(id);
    if (!e || !ok(e, caps, flags)) continue;
    const c = capState(state, id);
    if (c.off || c.usedAt || c.dismissedAt) continue;
    if (Array.isArray(c.shown) && c.shown.length >= MAX_SHOWN) continue;
    // The bad-time tip only after several refusals, and never on the card right after one (that
    // card is the next offer, on another day, since "Not today" ends today's offers).
    if (id === 'coach_window' && moment === 'on_offer' && refusals(state, now, tz) < 3) continue;
    return { capId: id, line: e.line, examples: e.examples.slice(0, 3) };
  }
  return null;
}
// "Not today" answers in the last seven days.
function refusals(state, now, tz) {
  const weekAgo = nowMs(now) - 7 * 24 * 3600 * 1000;
  return ((state && state.offers) || []).filter((o) => o && o.answer === 'not_today' && Number(o.at) >= weekAgo).length;
}

// what: 'shown' | 'used' | 'dismissed' | 'interested' | 'off'. Using a capability (a spoken change
// of length marks coach_length used) stops its tip for good. -> true when recorded.
function mark(draft, capId, what, now = 0) {
  if (!draft || !byId.has(capId)) return false;
  if (!draft.discovery || typeof draft.discovery !== 'object') draft.discovery = { tipsOff: false, caps: {} };
  if (!draft.discovery.caps || typeof draft.discovery.caps !== 'object') draft.discovery.caps = {};
  const c = draft.discovery.caps[capId] || (draft.discovery.caps[capId] = { shown: [], usedAt: null, dismissedAt: null, interested: false, off: false });
  if (!Array.isArray(c.shown)) c.shown = [];
  const at = nowMs(now);
  switch (what) {
    case 'shown': c.shown.push(at); if (c.shown.length > 10) c.shown = c.shown.slice(-10); return true;
    case 'used': if (!c.usedAt) c.usedAt = at; return true;
    case 'dismissed': if (!c.dismissedAt) c.dismissedAt = at; return true;
    case 'interested': c.interested = true; return true;
    case 'off': c.off = true; return true;
    default: return false;
  }
}

// For "What can I ask you?" (every area) and "What can I change?" (area: 'coach'). Only what this
// version and this platform really do.
function list({ caps, flags, area } = {}) {
  return registry.filter((e) => (!area || e.area === area) && ok(e, caps, flags))
    .map((e) => ({ id: e.id, area: e.area, title: e.title, line: e.line, examples: e.examples.slice() }));
}

module.exports = { registry, MOMENTS, MAX_SHOWN, pick, mark, list };
