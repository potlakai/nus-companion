'use strict';
// The speaking coach's host controller (Companion 0.1.43, coach-0143 INTERFACES sections 6 and 7).
//
// It sits between the growth engine (what to offer, what a session is, what is remembered) and
// the app: the Knot's coach:* messages, the practice mic, the trade with the focus guard, the
// spoken and typed changes, the dashboard's calls and the three stats rows. Electron-free: every
// outside thing is passed in, so node --test runs a whole session through it.
//
// Round 2 (INTERFACES-V2): a practice is a conversation. The engine holds its turns; this file
// opens and ends each turn (quiet, Done talking, the cap), shows every state, has the Knot say
// what Nūs says (coach:say) with the practice mic closed, and wires several objectives.
//
// Privacy rules held here (INTERFACES section 8):
//   - coach text goes out on coach:* channels only (send() below refuses anything else);
//   - practice words pass through here once, to the engine, and are then dropped; what Nūs says
//     and the last few words heard are held for the card only, for the length of the session;
//   - a preference sentence, a criticism and pasted material are never passed to log(), stats,
//     the ledger or any hook: those get fixed codes and numbers only;
//   - the model calls (one a turn, the feedback, the one-sentence preference fallback) go through
//     callModel (createLLM(...).complete with its own time limit) and nothing else.
const { createPieces } = require('./pieces');
const { callModel, costBand } = require('./model');

const LENGTHS = [1, 3, 5, 10];
const CHIPS = ['generic', 'timing', 'relevance', 'misheard', 'technical', 'other'];
const CUES = ['work', 'drift', 'morning'];
const PATCH_KEYS = ['minutes', 'focus', 'tone', 'maxPerDay', 'moreThanOne', 'topic', 'window', 'pauseUntil', 'cues', 'goal', 'voice', 'caption', 'objective'];
const OBJECTIVE_OPS = ['add', 'primary', 'pause', 'resume', 'remove'];
const SETUP_FROM = ['mynus', 'knot', 'settings', 'voice', 'card'];
// The turn rules (how long a voice, how long a quiet, the cap, the hint, "heard nothing") are the
// engine's: state().turnRules. These are the host's own.
const VOICE_MS = 300;           // this much voice in a turn means the microphone hears the person
const TAIL_WORDS = 8;           // the last few words heard, for the card
const SAY_TAIL_MS = 350;        // after a line was said aloud, the mic stays closed this long
const SAY_SLACK_MS = 2000;      // on top of the Knot's own limit for a line, before the turn opens anyway
const SAID = ['ok', 'off', 'talk_key', 'empty', 'no_voice', 'failed', 'cut', 'timeout'];
const KINDS = ['pitching', 'storytelling', 'public_speaking', 'interviews', 'conversation', 'ideas', 'professional', 'on_your_feet', 'custom'];
// Under this much time left, a turn's end is the session's last (the engine's own number), and
// how long Cancel waits for a feedback that is on its way.
const { LAST_TURN_MS = 35000, CANCEL_WAIT_MS = 3000 } = require('../growth/engine');
const OFFER_SAFETY_MS = 120000; // an offer the Knot never reported shown is let go
const OFFER_UP_MS = 60000;      // a shown offer whose end the Knot never reported (45 s on the card, plus slack)
const USEFUL_WAIT_MS = 20000;   // "Not really" waits this long for a chip before its row goes
const MODEL_PREF_MS = 6000;
const BUSY_RETRY_MS = 1000;     // the next turn waits this long, and asks again, while the mic is someone else's
const BUSY_RETRIES = 30;
const PASTE_MIN = 20, PASTE_MAX = 1500;
const PASTE_HEAD = /^\s*(?:practi[sc]e|rehearse)\s+(?:with\s+)?this\s*[:\-]\s*/i;

const COPY = {
  off: 'Speaking practice is switched off for now.',
  running: 'A practice is already running.',
  none: 'No practice is running.',
  endedNone: 'Practice ended. Nothing was counted.',
  endedCounted: 'Practice ended early. It still counts.',
  noMic: "I can't find a microphone, so practice can't start. Check Settings, Voice.",
  micBlocked: "Nūs isn't allowed to use the microphone, so practice can't start. Allow it in your computer's privacy settings, then try again.",
  micAsk: 'Your computer is asking whether Nūs may use the microphone. Allow it, then start the practice again.',
  noSpeech: 'The speech model is not installed, so this practice is timing only. Settings, Voice has it.',
  heardNothing: 'I did not hear anything that time. Try again, or end the practice.',
  noSound: 'I heard nothing. Check that your microphone is on, then try again.',
  micStopped: 'The microphone stopped. Try again, or end the practice.',
  notWritten: 'I could not write down what you said that time. Say it again, or end the practice.',
  noAiSet: 'No AI right now, so these are set questions.',
  objectivePaused: 'That one is paused. Say "resume" and its name, or use Resume on My growth.',
  objectiveGone: 'That is not on your list any more. My growth shows what you are working on.',
  allPaused: 'Everything you are working on is paused. Resume one on My growth, or add something new.',
  objectiveInUse: 'That is the one you are practising right now. End the practice first.',
  addAndStart: (label) => label + ' is not on your list yet. Add it and start a practice?',
  noRecommend: 'There is nothing to practise yet. Tell me what you want to get better at.',
  addWhich: 'Which one do you want to add? You can also say it in your own words, for example "I also want to get better at negotiating".',
  addOwn: 'You have every kind I know. Say one in your own words, for example "I also want to get better at negotiating".',
  addFull: 'You have 8 objectives, the most I keep. Remove one first.',
  startLabel: 'Start',
  busy: {
    meeting: "I can't start practice while a meeting is being captured.",
    dictation: "I can't start practice while you are dictating.",
    talk: "I can't start practice while the talk key is held.",
    hands: "I can't start practice while Hands is working.",
    guide: "I can't start practice in the middle of a walkthrough.",
    other: "I can't start practice right now. Try again in a moment.",
  },
  micLost: 'The microphone stopped, so the practice ended.',
  interrupted: 'The practice ended early.',
  forgetAll: 'Forget everything about your speaking practice? Sessions, notes and settings are removed. This cannot be undone.',
  forgetSession: 'Delete your last practice session?',
  forgetGoal: 'Forget your speaking goal? Its words are removed from your history too.',
  forgetTopic: 'Forget the practice topic? Its words are removed from your history too.',
  forgotten: 'Done. That is forgotten.',
  nothingToForget: 'There is nothing to change back.',
  invite: 'New: short speaking practice, when you want it. A few minutes, one thing that went well and one thing to try. Off until you set it up.',
  setupDone: 'Speaking practice is on. Say "let\'s practise" any time.',
  feedbackLate: 'No AI feedback this time.',
  notSaved: 'This practice could not be saved on this computer, so it is not counted.',
  sayCoach: 'Say practice or coach in the sentence, so I know it is for me.',
  pasteLong: 'That text is too long for one practice. Paste a shorter part, up to 1,500 characters, in the box on My growth.',
  pasteShort: 'Give me a few lines to practise with: 20 characters or more after "practise this:".',
  pasteStarted: 'Starting. The Knot has your exercise.',
  pasteNotStarted: 'That could not start. Look at the Knot.',
  listLabel: 'What can I change?',
  tellLabel: 'Tell the maker',
  growthLabel: 'Open My growth',
};

function createCoachHost(d) {
  const { store, engine, prefs, discovery } = d;
  const now = d.now || (() => Date.now());
  const tz = d.tz || (() => -new Date().getTimezoneOffset());
  const setTimer = d.setTimer || setTimeout;
  const clearTimer = d.clearTimer || clearTimeout;
  const caps = () => { try { return (typeof d.caps === 'function' ? d.caps() : d.caps) || {}; } catch (_) { return {}; } };
  const switches = () => { let s = null; try { s = d.switches ? d.switches() : null; } catch (_) { s = null; } return { coach: !s || s.coach !== false, coach_offers: !s || (s.coach !== false && s.coach_offers !== false) }; };
  const log = (code) => { try { if (d.log) d.log('[coach] ' + String(code).replace(/[^a-z0-9_ :.=-]/gi, '').slice(0, 80)); } catch (_) { /* never breaks the coach */ } };
  const stat = (name, props) => { try { if (d.stats && d.stats[name]) d.stats[name](props); } catch (_) { /* stats never break the coach */ } };
  const changed = () => { try { if (d.changed) d.changed(); } catch (_) { /* the page asks again anyway */ } };
  const trade = d.trade || { start: () => ({ ok: false, reason: 'unavailable' }), release: () => false, taken: () => false, mine: () => false };

  let seq = 0;
  let lastCardAt = 0;       // the last coach card of any kind
  // The gate's two-minute window for bare sentences ("make it 5 minutes", "I'm done") opens only on a
  // card that asks for an answer (an offer, set-up, a confirm, a change with Undo, a list of what can
  // change, offers after a criticism, a question) or while a practice runs. A plain line, the invite
  // and a practice's last card ask nothing: "cancel" or "never mind" said then belongs to whatever
  // else is on screen (review B, B2).
  let askAt = 0;
  const ASKING = ['setup', 'confirm', 'changed', 'list', 'pick'];
  const windowAt = () => (sess ? now() : askAt);
  let card = null;          // { id, kind, intent, offers, expecting, at }
  let offer = null;         // { id, cue, minutes, trade, sentAt, shownAt, timer }
  let sess = null;          // the running session, see startSession
  let declined = null;      // { text, at }: a sentence the gate passed and the coach handed back
  let inviteId = null;      // the invite card while it holds a place in the app's pop-up budget
  let activeMs = 0, lastTickAt = 0;
  const usefulWait = new Map();   // session id -> { timer, sent }
  // A coach card is painted on the Knot right now (the host app knows; the card closes on its own
  // side). While one is, a criticism counts as the coach's however old the card is (privacy review B2).
  const cardUp = () => { try { return d.cardUp ? d.cardUp() === true : false; } catch (_) { return false; } };

  // ---- out: the Knot ----------------------------------------------------------------
  function send(channel, payload) {
    if (!/^coach:(?:offer|session|card|mic|clear|say)$/.test(channel)) return;
    if (channel === 'coach:offer' || channel === 'coach:session' || channel === 'coach:card') lastCardAt = now();
    if (channel === 'coach:offer') askAt = now();
    // Any other coach card takes the invite's place on the Knot: its slot in the pop-up budget ends
    // now, so nothing later clears a card that is not the invite (review B, S7).
    if (inviteId && (channel === 'coach:offer' || channel === 'coach:session' || (channel === 'coach:card' && (!payload || payload.id !== inviteId)))) {
      inviteId = null;
      try { if (d.inviteOver) d.inviteOver(); } catch (_) { /* the host's */ }
    }
    try { d.send(channel, payload); } catch (_) { /* the overlay is gone */ }
  }
  function showCard(kind, text, extra = {}) {
    const id = 'c' + (++seq);
    if (kind === 'invite') inviteId = id;
    card = { id, kind, at: now(), intent: extra.intent || null, offers: extra.offers || null, expecting: extra.expecting || null };
    // The card on screen is now this one: it opens the window if it asks something, and closes it if not.
    // (A button that only opens the list, the page or the note line is not a question.)
    askAt = ASKING.includes(kind) || (extra.offers || []).some((o) => o && o.intent) || extra.expecting ? now() : 0;
    send('coach:card', { id, kind, text: String(text || ''), buttons: extra.buttons || [], examples: extra.examples || [], undoId: extra.undoId == null ? null : extra.undoId, ...(extra.more || {}) });
    return id;
  }
  const say = (text) => showCard('say', text);
  // A line that should stay until it is closed (an answer, a "can't"): the card with Close and no timer.
  const note = (text, rows, extra) => showCard('criticism', text, { examples: rows || [], ...(extra || {}) });
  // Buttons on a card that stays: each is one of card.offers, pressed as `pick` with its place in the
  // list. An offer holds an intent, or one of three fixed things: list, tell (the maker), growth.
  const picks = (offers) => ({ offers, buttons: offers.map((o, i) => ({ id: 'pick' + i, label: o.label })) });
  const LIST_OFFER = { label: COPY.listLabel, list: true };
  const TELL_OFFER = { label: COPY.tellLabel, tell: true };
  // "I can't change that yet", with the way to what can be changed. Also what a sentence the gate
  // took gets when the model was slow, absent or unsure: it stays with the coach, and is not passed on.
  const cantCard = (text) => note(text || prefs.CANT, [], picks([LIST_OFFER]));
  // What can still be added: the built-in kinds that are not on the list (paused ones are on it).
  const addChoices = () => {
    let have = []; try { have = engine.objectives.list().filter((o) => o.status !== 'removed'); } catch (_) { have = []; }
    if (have.length >= (prefs.MAX_OBJECTIVES || 8)) return { full: true, kinds: [] };
    const taken = new Set(have.map((o) => o.kind));
    return { full: false, kinds: KINDS.filter((k) => k !== 'custom' && !taken.has(k)).map((k) => ({ kind: k, label: (prefs.KIND_LABEL && prefs.KIND_LABEL[k]) || k })) };
  };
  // "Add another practice", nothing named: each kind a button that adds it. Nothing changes until a tap.
  const addList = () => {
    const c = addChoices();
    if (c.full) { note(COPY.addFull, [], picks([{ label: COPY.growthLabel, growth: true }])); return; }
    if (!c.kinds.length) { note(COPY.addOwn); return; }
    note(COPY.addWhich, [], picks(c.kinds.map((k) => ({ label: k.label, intent: { kind: 'change', setting: 'objective_add', value: { id: null, kind: k.kind, label: k.label }, temp: false, until: null, confirm: false } }))));
  };

  // ---- small reads ----------------------------------------------------------------------
  const speaking = () => { const st = store.read(); return st.skills.speaking; };
  const isOn = () => { try { return speaking().on === true; } catch (_) { return false; } };
  const tipsOff = () => { try { return !!store.read().discovery.tipsOff; } catch (_) { return false; } };
  const flagsFor = () => { const s = switches(); let f = {}; try { f = d.featureFlags ? d.featureFlags() : {}; } catch (_) { f = {}; } return { ...f, coach: s.coach, coach_offers: s.coach_offers }; };
  const nthBand = (n) => (n <= 1 ? '1' : n <= 4 ? '2to4' : n <= 9 ? '5to9' : '10plus');
  const spokeBand = (ms) => { const s = (Number(ms) || 0) / 1000; return s <= 0 ? 'none' : s < 30 ? 'under30' : s < 90 ? '30to90' : s < 180 ? '90to180' : 'over180'; };
  const credited = () => { try { return store.read().sessions.filter((s) => s.end && (s.credit === 'full' || s.credit === 'partial')).length; } catch (_) { return 0; } };

  // ---- start-up, ticks -----------------------------------------------------------------
  function boot() {
    let r = null;
    try { r = engine.session.recover(); } catch (e) { log('recover_failed ' + ((e && e.code) || 'error')); return { crashed: [] }; }
    for (const c of (r && r.crashed) || []) stat('session', { phase: 'end', end: 'crash', credit: ['full', 'partial', 'none'].includes(c.credit) ? c.credit : 'none' });
    if (r && (r.crashed || []).length) changed();
    expire();
    return r || { crashed: [] };
  }
  // Pauses and temporary changes end on their day. Checked on a copy first, so a quiet tick writes nothing.
  function expire() {
    try {
      const st = store.read();
      const copy = JSON.parse(JSON.stringify(st));
      const lines = prefs.expire(copy, now(), { tz: tz() });
      if (lines && lines.length) { store.update((dr) => { prefs.expire(dr, now(), { tz: tz() }); }); changed(); }
    } catch (e) { log('expire_failed ' + ((e && e.code) || 'error')); }
  }
  // Every 15 seconds from the app's own tick: minutes at the computer (not on a feed), for the long-stretch cue.
  function presence({ idleSec = 0, feedInFront = false } = {}) {
    const t = now();
    const step = lastTickAt ? Math.min(60000, Math.max(0, t - lastTickAt)) : 0;
    lastTickAt = t;
    if (idleSec >= 300) { activeMs = 0; return; }
    if (idleSec < 60 && !feedInFront) activeMs += step;
  }

  // ---- offers --------------------------------------------------------------------------
  // gate: { free(): may a coach offer go up now, up(id), down(how), personHere() }. The retention
  // gate in index.js; the engine holds the coach's own budget, gaps and switches.
  function cue(which, ctx = {}) {
    if (!CUES.includes(which) || sess || offer) return false;
    const sw = switches();
    if (!sw.coach || !sw.coach_offers || !isOn()) return false;
    // No microphone, or the computer does not allow one: a practice could not start, so none is offered.
    if (caps().hasMic === false) return false;
    if (!d.gate || !d.gate.free()) return false;
    let r = null;
    try {
      r = engine.offer.consider(which, { activeMin: Math.floor(activeMs / 60000), feedInFront: !!ctx.feedInFront, ownGuard: !!ctx.ownGuard, busy: !!ctx.busy,
        personHere: ctx.personHere !== false, lastOtherNudgeAt: Number(ctx.lastOtherNudgeAt) || 0, feeds: Array.isArray(ctx.feeds) ? ctx.feeds.slice(0, 6) : [] });
    } catch (e) { log('consider_failed ' + ((e && e.code) || 'error')); return false; }
    if (!r || !r.show || !r.offer) return false;
    const o = r.offer;
    // One offer, whatever the number of objectives: it names the one the engine picked, and the
    // card's Switch chooses among the rest (pick_objective).
    const rowOf = (x) => (x && x.id ? { id: String(x.id), label: String(x.label || '') } : null);
    const named = rowOf(o.objective);
    const all = (Array.isArray(o.objectives) ? o.objectives : []).map(rowOf).filter(Boolean).slice(0, 8);
    offer = { id: o.id, cue: which, minutes: o.minutes, trade: o.trade || null, sentAt: now(), shownAt: 0, timer: null, objective: named, objectives: all, picked: null };
    d.gate.up(o.id);
    send('coach:offer', { id: o.id, cue: which, line: o.line, minutes: o.minutes, lengths: o.lengths || LENGTHS,
      trade: o.trade ? { feeds: o.trade.feeds || [], minutes: o.trade.minutes, closesTab: o.trade.closesTab !== false } : null, tip: o.tip || null, objective: named, objectives: all });
    offer.timer = setTimer(() => { if (offer && offer.id === o.id && !offer.shownAt) offerOver('displaced'); }, OFFER_SAFETY_MS);
    if (which === 'work') activeMs = 0;
    return true;
  }
  // The one place an offer ends. said: start | later | not_today | timeout | displaced.
  function offerOver(said, value) {
    const o = offer;
    if (!o) return null;
    offer = null;
    askAt = 0;                                       // the offer was answered or went: it asks nothing now
    if (o.timer) clearTimer(o.timer);
    if (o.upTimer) clearTimer(o.upTimer);
    const upMs = o.shownAt ? now() - o.shownAt : 0;
    let a = null;
    try { a = engine.offer.answer(o.id, said, { upMs, minutes: LENGTHS.includes(value) ? value : undefined, personHere: d.gate && d.gate.personHere ? d.gate.personHere() : true }); } catch (_) { a = null; }
    const answer = a && a.answer ? (a.answer === 'timeout' ? 'ignored' : a.answer) : said === 'timeout' ? 'ignored' : said;
    if (o.shownAt) stat('offer', { cue: o.cue, answer, ...(answer === 'start' && LENGTHS.includes(value) ? { mins: String(value) } : {}) });
    if (said === 'displaced') send('coach:clear', { id: o.id });
    try { if (d.gate) d.gate.down(said === 'start' ? 'used' : said === 'timeout' ? 'ignored' : said === 'displaced' ? 'displaced' : 'dismissed'); } catch (_) { /* the gate is the host's */ }
    changed();
    return o;
  }
  // Something else took the screen, the mic or the person: a reminder, the talk key, a lock, a meeting.
  function displaced() { if (offer) offerOver('displaced'); }
  // The Knot reports the offer is really on screen. The engine checks its limits once more: false
  // means the card is dropped and nothing is counted or reported (it never was an offer).
  function offerShown() {
    const o = offer;
    if (!o || o.shownAt) return;
    let ok = false;
    try { ok = engine.offer.shown(o.id) !== false; } catch (e) { log('shown_failed ' + ((e && e.code) || 'error')); ok = false; }
    if (!ok) {
      offer = null; askAt = 0;
      if (o.timer) clearTimer(o.timer);
      send('coach:clear', { id: o.id });
      try { if (d.gate) d.gate.down('displaced'); } catch (_) { /* the gate is the host's */ }
      log('offer_dropped');
      return;
    }
    o.shownAt = now();
    if (o.timer) { clearTimer(o.timer); o.timer = null; }
    // The card ends itself after 45 seconds and says so. If that never arrives (the overlay
    // reloaded, or crashed), this ends it here, so the pop-up slot is not held (review B, S1).
    o.upTimer = setTimer(() => { if (offer && offer.id === o.id) { o.upTimer = null; offerOver('timeout'); } }, OFFER_UP_MS);
    changed();
  }

  // ---- the session (round 2: a conversation, turn by turn) ------------------------------------
  // The engine holds the conversation (intro, listening, thinking) and every word of it, in memory
  // only. The host adds what only it can know: 'processing' while a turn is written down,
  // 'replying' while a line of Nūs is up (and spoken, when the voice is on), 'feedback' while the
  // feedback call is out, and 'error' with a line and Try again or End.
  //
  // What Nūs says (sess.says) and the last few words heard (sess.turnNow.tail) are held here for
  // the card and for nothing else: they go out on coach:session and coach:say, and never to
  // log(), stats, the ledger or any other channel.
  const prefsNow = () => { try { return speaking().prefs || {}; } catch (_) { return {}; } };
  const captionOn = () => prefsNow().caption !== false;
  const voiceOn = () => { if (prefsNow().voice === false) return false; try { return d.voice ? d.voice() !== false : true; } catch (_) { return true; } };
  const micName = () => { try { return d.micLabel ? String(d.micLabel() || '').replace(/\s+/g, ' ').trim().slice(0, 80) || null : null; } catch (_) { return null; } };
  const wordsIn = (text) => String(text || '').trim().split(/\s+/).filter(Boolean);
  const msOf = (sec) => (Number.isFinite(Number(sec)) && Number(sec) > 0 ? Number(sec) * 1000 : null);
  const stateNow = () => { try { return engine.session.state(); } catch (_) { return null; } };
  const turnsBand = (n) => { const k = Number(n) || 0; return k <= 0 ? '0' : k === 1 ? '1' : k <= 4 ? '2to4' : '5plus'; };
  function problemLine(code) {
    const mic = micName();
    if (code === 'no_sound') return mic ? 'I heard nothing from ' + mic + '. Check it is the microphone you are speaking into, then try again.' : COPY.noSound;
    if (code === 'mic') return COPY.micStopped;
    if (code === 'stt') return COPY.notWritten;
    return COPY.heardNothing;
  }

  function sessionMsg(extra = {}) {
    const st = stateNow();
    const s = sess || {};
    const m = s.meta || {};
    const cap = captionOn();
    const t = s.turnNow && (s.phase === 'listening' || s.phase === 'processing') ? s.turnNow : null;
    const named = s.hint || s.err === 'no_sound' || s.err === 'mic';
    return { id: s.id || (st && st.id) || null, shape: (st && st.shape) || m.shape || 'conversation', objective: (st && st.objective) || m.objective || null,
      scenario: st && st.scenario ? { role: st.scenario.role, setting: st.scenario.setting } : m.scenario || null,
      phase: s.phase || 'intro', turn: st ? st.turn : s.turn || 1, of: st ? st.of : s.of || 1, says: s.says || null,
      // The count always; the last few words only while captions are on.
      heard: t ? (cap ? { words: t.words, tail: t.tail } : { words: t.words }) : null, caption: cap,
      hint: s.hint || null, mic: named ? micName() : null, error: s.err ? { code: s.err, line: problemLine(s.err) } : null, noAi: !!s.noAi,
      minutes: s.minutes || (st && st.minutes) || null, endsAt: st ? st.endsAt : null, paused: !!(st && st.paused), lines: [], tradeOn: trade.mine(), ask: null, chips: null, tip: null, ...extra };
  }
  const pushSession = (extra) => send('coach:session', sessionMsg(extra));
  function micOn(on) { if (!sess || sess.mic === !!on) return; sess.mic = !!on; send('coach:mic', { on: !!on }); }
  function armHard() {
    if (!sess) return;
    if (sess.hard) clearTimer(sess.hard);
    const st = stateNow();
    if (!st || st.paused) { sess.hard = null; return; }
    sess.hard = setTimer(() => { if (sess) { sess.hard = null; timeUp(); } }, Math.max(0, st.timeLeftMs));
  }
  const TURN_TIMERS = ['capT', 'hintT', 'nothingT', 'waitT', 'speakTimer', 'tailT'];
  function clearTurnTimers() { if (!sess) return; for (const k of TURN_TIMERS) if (sess[k]) { clearTimer(sess[k]); sess[k] = null; } }
  // A line that was being said is no longer waited for (its late `said` answer is ignored).
  function dropSay(s = sess) { if (!s) return; if (s.sayNow) { if (s.sayNow.timer) clearTimer(s.sayNow.timer); s.sayNow = null; } if (s.tailT) { clearTimer(s.tailT); s.tailT = null; } }
  function dropTurn(s = sess) {
    if (!s) return;
    if (s.pieces) { try { s.pieces.stop(); } catch (_) { /* gone */ } s.pieces = null; }
    s.writing = null; s.turnNow = null;
  }
  // The session clock runs again and the hard stop is armed for the time that is left.
  function resumeClock() { try { engine.session.resume(); } catch (_) { /* not paused */ } armHard(); }
  // A turn's timers go because the turn stops some other way than by its own end: a problem, Done,
  // the feedback. One of them may be the tail of a line Nūs was speaking for something else (an
  // answer, a reminder), which had paused the clock and taken the hard stop with it. The clock runs
  // again here, unless the talk key is holding it, so the practice still ends at its planned time.
  function endTurnTimers() {
    const s = sess;
    if (!s) return;
    const wasSpeaking = !!s.speakTimer;
    clearTurnTimers();
    if (wasSpeaking && !s.heldByKey) resumeClock();
  }

  // why the mic or the Knot is taken, or null. A turn never opens over any of them.
  function taken() { try { return d.busy ? d.busy() : null; } catch (_) { return null; } }
  const activeObjectives = () => { try { return engine.objectives.list().filter((o) => o.status === 'active'); } catch (_) { return []; } };

  // Several things to practise and none named: the card that asks which. Later closes it and
  // counts nothing. A topic said with the start rides on the card (memory only) to the session.
  function pickCard(opts, list) {
    let rec = null;
    try { rec = engine.recommend(); } catch (_) { rec = null; }
    const mine = LENGTHS.includes(prefsNow().minutes) ? prefsNow().minutes : 3;
    const minutes = LENGTHS.includes(opts.minutes) ? opts.minutes : mine;
    const rows = list.slice(0, 8).map((o) => ({ id: o.id, label: o.label }));
    const pickId = rec && rows.some((o) => o.id === rec.objective) ? rec.objective : rows[0].id;
    showCard('pick', '', { more: { objectives: rows, objective: pickId, why: rec && rec.objective === pickId ? rec.why : null, minutes, lengths: LENGTHS.slice() } });
    card.objectives = rows; card.objective = pickId; card.minutes = minutes; card.context = opts.context || null;
  }

  // opts: { start: 'manual'|'work'|'drift'|'morning', minutes, objective, context, feeds, offerId, noPick }
  function startSession(opts = {}) {
    if (!switches().coach) { say(COPY.off); return { ok: false, reason: 'switched_off' }; }
    if (sess) { say(COPY.running); return { ok: false, reason: 'running' }; }
    if (!isOn()) { setupCard(); return { ok: false, reason: 'off' }; }
    const why = taken();
    if (why) { say(COPY.busy[why] || COPY.busy.other); return { ok: false, reason: 'busy' }; }
    if (caps().hasMic === false) { say(COPY.noMic); log('no_mic'); return { ok: false, reason: 'mic' }; }
    // The computer's own say on the microphone (a Mac asks once per app): 'ok' | 'denied' | 'asking'.
    // A practice never opens over a question the person is still reading; the next start does.
    let access = 'ok';
    try { access = d.micReady ? d.micReady() : 'ok'; } catch (_) { access = 'ok'; }
    if (access === 'denied') { say(COPY.micBlocked); log('mic_blocked'); return { ok: false, reason: 'mic' }; }
    if (access === 'asking') { say(COPY.micAsk); log('mic_ask'); return { ok: false, reason: 'mic_ask' }; }
    if (offer) offerOver('displaced');
    const oid = typeof opts.objective === 'string' && opts.objective ? opts.objective.slice(0, 80) : null;
    if (!oid && !opts.noPick) { const list = activeObjectives(); if (list.length > 1) { pickCard(opts, list); return { ok: false, reason: 'pick' }; } }
    const how = CUES.includes(opts.start) ? opts.start : 'manual';
    let r = null;
    try { r = engine.session.start({ start: how, minutes: LENGTHS.includes(opts.minutes) ? opts.minutes : null, objective: oid, context: opts.context || null, feeds: opts.feeds || null, offerId: opts.offerId || null }); }
    catch (e) { log('start_failed ' + ((e && e.code) || 'error')); say(COPY.busy.other); return { ok: false, reason: 'error' }; }
    if (!r || !r.ok) {
      const reason = (r && r.reason) || 'error';
      if (reason === 'off') setupCard();
      else if (reason === 'paused') say(COPY.objectivePaused);
      else if (reason === 'no_objective') { let any = []; try { any = engine.objectives.list().filter((o) => o.status !== 'removed'); } catch (_) { any = []; } if (oid) say(COPY.objectiveGone); else if (any.length) say(COPY.allPaused); else setupCard(); }
      else say(COPY.running);
      return { ok: false, reason };
    }
    // The trade: only the feeds the person accepted, never over a guard of their own.
    if (r.trade) {
      const t = trade.start({ feeds: r.trade.feeds, minutes: r.minutes });
      if (!t.ok) { try { engine.session.giveBack(); } catch (_) { /* no trade to clear */ } log('trade_not_made ' + t.reason); }
    }
    const speech = caps().hasSpeech !== false;
    const meta = { shape: r.shape === 'solo' ? 'solo' : 'conversation', kind: r.objective ? r.objective.kind : null, objective: r.objective || null, scenario: r.scenario ? { role: r.scenario.role, setting: r.scenario.setting } : null };
    sess = { id: r.id, start: how, minutes: r.minutes, of: r.of, turn: 1, phase: 'intro', gen: 0, meta, pieces: null, writing: null, turnNow: null, mic: false,
      hard: null, capT: null, hintT: null, nothingT: null, waitT: null, speakTimer: null, tailT: null, cancelT: null, sayNow: null,
      says: null, hint: null, err: null, noAi: false, aiGone: false, fbWait: false, cancelAt: 0, wantWrap: false, timeIsUp: false,
      speech, spokeMs: 0, fb: 'none', chars: 0, calls: 0, failCode: speech ? 'none' : 'speech', busyTurn: false, heldByKey: false, quietUntil: 0 };
    card = null;
    stat('session', { phase: 'start', start: how === 'manual' ? 'manual' : 'nudge', ...(how === 'manual' ? {} : { cue: how }), plan: String(r.minutes), nth: nthBand(credited() + 1),
      ...(meta.kind ? { kind: meta.kind } : {}), shape: meta.shape });
    try { if (d.onActive) d.onActive(true); } catch (_) { /* the host's */ }
    changed();
    // A line for the start (no speech model: timing only) stays up on the first turn's card too.
    sess.firstLines = speech ? [] : [COPY.noSpeech];
    pushSession({ lines: sess.firstLines.slice() });            // "Setting the scene"
    armHard();
    nextLine(r.request || null, 'opener');
    return { ok: true, id: r.id };
  }

  // What Nūs says next: the opener, or a reaction and a question. One model call at most (the
  // engine built it and gives it 6 seconds); without a usable answer the scene's set question is
  // used and the card says so.
  async function nextLine(req, kind) {
    const s = sess;
    if (!s) return;
    const g = s.gen;
    let text = null, ms = null, code = null;
    if (req) {
      const r = await callModel(d.llm, req, { timeoutMs: req.timeoutMs || 6000, now, setTimer, clearTimer });
      text = r.text; ms = r.ms; code = r.code;
      s.calls += 1; s.chars += r.chars;
      try { if (d.ledger) d.ledger({ feature: 'coach', outcome: r.code === 'ok' ? 'ok' : 'error', ms: r.ms, note: kind + ' ' + r.code }); } catch (_) { /* the ledger is the host's */ }
      if (sess !== s || s.gen !== g) return;          // ended, cancelled or wrapped up while the call was out
    }
    req = null;
    let rep = null;
    try { rep = engine.session.reply(text, ms == null ? {} : { ms }); } catch (e) { log('reply_failed ' + ((e && e.code) || 'error')); }
    text = null;
    if (!rep) { endSession('fail', { fail: s.failCode }); return; }
    log(code == null ? 'reply set' : rep.fallback ? 'reply fallback ' + (code === 'ok' ? 'unusable' : code) : 'reply ok ' + ms + 'ms');
    const lines = (s.firstLines || []).splice(0);
    // No AI at all is said once, plainly; a single reply that did not come is said that time.
    if (rep.fallback && code === 'no_ai') { if (!s.aiGone) { s.aiGone = true; lines.push(COPY.noAiSet); } s.noAi = false; }
    else s.noAi = !!rep.fallback;
    speakLine((rep.say || []).join(' '), lines);
  }

  // A line of Nūs: always on the card, and said aloud when the voice is on. The practice mic is
  // closed before it and opens again when the Knot says the line is over (`said`), plus a short tail.
  function speakLine(text, lines) {
    const s = sess;
    if (!s) return;
    clearTurnTimers(); dropSay(s);
    s.says = String(text || '').slice(0, 1200);
    s.hint = null; s.err = null;
    micOn(false);
    if (!s.says || !voiceOn()) { openTurn(lines); return; }
    s.phase = 'replying';
    pushSession({ lines: lines || [] });
    sayOut(() => openTurn(lines));
  }
  function sayOut(after) {
    const s = sess;
    const id = 'y' + (++seq);
    s.sayNow = { id, at: now(), after, timer: null };
    // The Knot answers every line once (it gives up by itself after 10 s and 90 ms a character, a
    // minute at most). If even that never comes, the turn opens anyway.
    s.sayNow.timer = setTimer(() => { if (sess === s && s.sayNow && s.sayNow.id === id) said(id, 'timeout'); }, Math.min(60000, 10000 + 90 * s.says.length) + SAY_SLACK_MS);
    send('coach:say', { id, text: s.says });
  }
  // Any answer means the line is over; only 'ok' (or a cut) means sound was in the room.
  function said(id, value) {
    const s = sess;
    if (!s || !s.sayNow || s.sayNow.id !== id) return;
    const y = s.sayNow;
    s.sayNow = null;
    if (y.timer) clearTimer(y.timer);
    const v = SAID.includes(value) ? value : 'failed';
    log('say ' + Math.max(0, now() - y.at) + 'ms' + (v === 'ok' ? '' : ' ' + v));
    if (v !== 'ok' && v !== 'cut') { y.after(); return; }
    s.tailT = setTimer(() => { if (sess === s) { s.tailT = null; y.after(); } }, d.sayTailMs == null ? SAY_TAIL_MS : d.sayTailMs);
  }
  // "Say that again": the turn waits (its sound so far is kept), the line is said, the turn goes on.
  function repeat() {
    const s = sess;
    if (!s || s.phase !== 'listening' || s.busyTurn || !s.says || !s.turnNow || s.sayNow) return false;
    if (!voiceOn()) { pushSession(); return true; }
    holdTurn();
    if (s.pieces) s.pieces.pause();
    micOn(false);
    s.phase = 'replying';
    pushSession();
    sayOut(() => {
      if (sess !== s || s.phase !== 'replying') return;
      s.phase = 'listening';
      if (!s.heldByKey && !s.speakTimer) { if (s.pieces) s.pieces.resume(); micOn(true); armTurn(); }
      pushSession();
    });
    return true;
  }

  // A turn opens: the line is up, the mic opens, this sink is the only owner.
  function openTurn(lines, tries = 0) {
    const s = sess;
    if (!s) return;
    clearTurnTimers();
    // The mic or the Knot may have been taken since the last turn (review B, S4). A meeting, Hands
    // or a walkthrough ends the practice; dictation or anything short is waited for, a second at a time.
    const why = taken();
    if (why === 'meeting' || why === 'hands' || why === 'guide') { log('interrupted ' + why); endSession('interrupted', { lines: [COPY.interrupted] }); return; }
    // A line Nūs is still speaking for something else (a reminder) is not recorded as practice: wait for its tail.
    const tail = Math.max(0, (s.quietUntil || 0) - now());
    if ((why && why !== 'talk') || tail > 0) {
      if (why && tries >= BUSY_RETRIES) { log('interrupted ' + why); endSession('interrupted', { lines: [COPY.interrupted] }); return; }
      // The line is on the card while the turn waits (with the voice off it was not shown yet).
      if (tries === 0 && s.phase !== 'replying') { s.phase = 'replying'; pushSession({ lines: lines || [] }); lines = []; }
      s.waitT = setTimer(() => { if (sess === s) { s.waitT = null; openTurn(lines, why ? tries + 1 : tries); } }, why ? BUSY_RETRY_MS : Math.min(60000, tail));
      return;
    }
    let st = stateNow();
    if (!st) return;
    // Only the talk key may keep a turn waiting. A pause left from Nūs speaking (its tail timer went
    // with the last turn) ends here, and the hard stop is armed again (review B, B1).
    if (st.paused && !s.heldByKey) { resumeClock(); st = stateNow() || st; }
    const rules = st.turnRules || {};
    s.turn = st.turn; s.phase = 'listening'; s.busyTurn = false; s.hint = null; s.err = null; s.wantWrap = false;
    const p = createPieces({ transcribe: s.speech ? d.transcribe : null, onPiece: (text) => heardPiece(s, p, text), ...(d.pieceOptions || {}) });
    s.pieces = p; s.writing = null;
    // The turn's own clocks, from the engine's rules: the cap, the "can't hear anything yet" hint
    // and "heard nothing". What is left of each is kept here, so a pause (the talk key) stops them.
    s.turnNow = { n: st.turn, rules, words: 0, tail: '', spoke: false, capLeft: msOf(rules.capSec), hintLeft: msOf(rules.hintSec), nothingLeft: msOf(rules.nothingSec), armedAt: 0 };
    log('turn ' + st.turn + ' open');
    pushSession({ lines: lines || [] });
    if (s.heldByKey) return;                         // the talk key is down: the turn waits for it
    micOn(true);
    armTurn();
  }
  function armTurn() {
    const s = sess;
    if (!s || s.phase !== 'listening' || !s.turnNow) return;
    const t = s.turnNow;
    for (const k of ['capT', 'hintT', 'nothingT']) if (s[k]) { clearTimer(s[k]); s[k] = null; }
    t.armedAt = now();
    if (t.capLeft != null) s.capT = setTimer(() => { if (sess === s && s.turnNow === t) { s.capT = null; t.capLeft = 0; turnOver('cap'); } }, Math.max(0, t.capLeft));
    if (!t.spoke && t.hintLeft) s.hintT = setTimer(() => { if (sess === s && s.turnNow === t) { s.hintT = null; t.hintLeft = 0; if (!t.spoke && s.phase === 'listening') { s.hint = 'no_sound'; pushSession(); } } }, t.hintLeft);
    if (t.nothingLeft) s.nothingT = setTimer(() => { if (sess === s && s.turnNow === t) { s.nothingT = null; t.nothingLeft = 0; nothingYet(); } }, t.nothingLeft);
  }
  // The turn's clocks stop where they are (the talk key, a line of Nūs).
  function holdTurn() {
    const s = sess;
    if (!s || !s.turnNow) return;
    const t = s.turnNow;
    const gone = t.armedAt ? Math.max(0, now() - t.armedAt) : 0;
    t.armedAt = 0;
    for (const k of ['capLeft', 'hintLeft', 'nothingLeft']) if (t[k] != null) t[k] = Math.max(k === 'capLeft' ? 1000 : 0, t[k] - gone);
    for (const k of ['capT', 'hintT', 'nothingT']) if (s[k]) { clearTimer(s[k]); s[k] = null; }
  }
  // The "heard nothing" moment of a turn (40 seconds in).
  function nothingYet() {
    const s = sess;
    if (!s || s.phase !== 'listening' || s.busyTurn || !s.pieces || !s.turnNow) return;
    const min = msOf(s.turnNow.rules.minSpeechSec);
    if (min != null && s.pieces.spokenMs >= min) return;          // they are speaking: quiet or the cap ends the turn
    if (s.pieces.spokenMs >= VOICE_MS) { turnOver('quiet'); return; }   // a word or two: written down, and the engine says if it counts
    log('turn ' + s.turnNow.n + ' nothing');
    problem('no_sound');
  }
  // A piece of this turn was written down: the running count and the last few words, for the card.
  function heardPiece(s, p, text) {
    if (sess !== s || (s.pieces !== p && s.writing !== p) || !s.turnNow) return;
    const w = wordsIn(text);
    if (!w.length) return;
    const t = s.turnNow;
    t.words += w.length;
    t.tail = (t.tail ? t.tail.split(' ') : []).concat(w).slice(-TAIL_WORDS).join(' ');
    if (s.phase === 'listening' || s.phase === 'processing') pushSession();
  }

  // The turn is over. why: quiet (spoke, then stopped) | button (Done talking) | cap | time (the
  // session's time is used up) | done (Done pressed while speaking).
  async function turnOver(why) {
    const s = sess;
    if (!s || s.phase !== 'listening' || s.busyTurn || !s.pieces) return;
    s.busyTurn = true;
    const g = s.gen;
    // A turn ended while Nūs was still speaking another line: the pause it made goes with its tail
    // timer, so the clock runs again (and the hard stop is armed) unless the talk key holds it.
    const wasSpeaking = !!s.speakTimer;
    clearTurnTimers();
    if (wasSpeaking && !s.heldByKey) resumeClock();
    micOn(false);
    const t = s.turnNow;
    const n = t ? t.n : s.turn;
    log('turn ' + n + ' ' + why);
    // The last recording of the session: the feeds come back first, before any writing-down or feedback.
    const st = stateNow();
    if (!st || st.turn >= st.of || st.timeLeftMs < LAST_TURN_MS || s.wantWrap || s.timeIsUp) freeFeeds('end');
    s.phase = 'processing'; s.hint = null;
    const p = s.pieces; s.pieces = null; s.writing = p;
    pushSession();
    let got = { words: '', frames: [], frameMs: 20, heard: 'none', heardFraction: 0, error: null, pieces: 0, audioMs: 0 };
    try { got = await p.finish({ waitMs: d.finishWaitMs || 12000 }); } catch (_) { /* codes only */ }
    if (sess !== s || s.gen !== g) return;           // cancelled or interrupted while writing down
    s.writing = null; s.turnNow = null;
    if (got.error) { s.failCode = 'speech'; log('speech ' + got.error); }
    const spoke = got.frames.length ? speechMsOf(got.frames, got.frameMs) : 0;
    log('turn ' + n + ' heard pieces=' + (Number(got.pieces) || 0) + ' audio=' + Math.round((Number(got.audioMs) || 0) / 1000) + 's words=' + wordsIn(got.words).length);
    const closing = s.wantWrap || s.timeIsUp;
    // The speech program failed and not a word of the turn was written down: the person is told
    // and says it again, or ends. The turn does not count. (At the end of the session there is no
    // second go: the turn counts by its time.)
    if (s.speech && got.error && got.heard === 'none' && spoke >= VOICE_MS && !closing) { got.words = ''; problem('stt'); return; }
    s.spokeMs += spoke;
    let r = null;
    try {
      r = engine.session.turnDone({ frames: got.frames, frameMs: got.frameMs, words: s.speech && got.words ? got.words : null, heard: got.heard === 'none' && !s.speech ? 'all' : got.heard,
        heardFraction: got.heardFraction, pieces: Number(got.pieces) || 0, audioSec: (Number(got.audioMs) || 0) / 1000 });
    } catch (e) { log('turn_failed ' + ((e && e.code) || 'error')); }
    got.words = '';                                  // the words are with the engine, in memory, and nowhere else now
    if (!r) { endSession('fail', { fail: s.failCode }); return; }
    changed();
    if (r.next === 'feedback') { feedbackFlow(r.request || null); return; }
    if (closing) { wrap(); return; }                 // Done, or the time is up: the feedback comes now
    if (r.next === 'nothing') { log('turn ' + n + ' nothing'); problem('quiet'); return; }
    s.phase = 'thinking';
    pushSession();
    nextLine(r.request || null, 'reply');
  }
  function speechMsOf(frames, frameMs) { let n = 0; for (const f of frames) if (f >= 300) n++; return n * (frameMs || 20); }
  function lastFeedbackSource(id) {
    try { const row = store.read().sessions.find((x) => x.id === id); const r = row && row.rounds[row.rounds.length - 1]; return r && r.feedback ? r.feedback.source : 'none'; } catch (_) { return 'none'; }
  }

  // Something went wrong in a turn and the person chooses: Try again (quiet, no_sound, mic, stt)
  // or End. The turn in hand is dropped and does not count.
  function problem(code) {
    const s = sess;
    if (!s) return;
    s.gen++;
    endTurnTimers(); dropSay(s); dropTurn(s);
    micOn(false);
    s.phase = 'error'; s.err = code; s.hint = null; s.busyTurn = false;
    if (code === 'mic') s.failCode = 'mic';
    log('problem ' + code);
    pushSession();
  }
  function retryTurn() {
    const s = sess;
    if (!s || s.phase !== 'error') return false;
    let st = null;
    try { st = engine.session.retryTurn(); } catch (e) { log('retry_failed ' + ((e && e.code) || 'error')); }
    if (!st) { endSession('fail', { fail: s.failCode }); return true; }
    if (s.err === 'mic' && s.failCode === 'mic') s.failCode = s.speech ? 'none' : 'speech';
    s.err = null;
    openTurn();
    return true;
  }

  // The feedback comes now: Done, the time, or End on a problem. With no turn done there is
  // nothing to give feedback on, and the session just ends.
  function wrap(endHow = 'done') {
    const s = sess;
    if (!s) return;
    s.gen++;
    endTurnTimers(); dropSay(s);
    let w = null;
    try { w = engine.session.wrapUp(); } catch (e) { log('wrap_failed ' + ((e && e.code) || 'error')); }
    if (!w) { endSession(endHow, s.failCode === 'mic' ? { lines: [COPY.micLost] } : {}); return; }
    dropTurn(s);
    feedbackFlow(w.request || null);
  }
  // The feedback call (8 seconds), then the end. Cancel while it is out waits for it up to 3
  // seconds and keeps it (pressCancel below).
  async function feedbackFlow(req) {
    const s = sess;
    if (!s) return;
    const g = ++s.gen;
    endTurnTimers(); dropSay(s);
    micOn(false);
    freeFeeds('end');
    s.phase = 'feedback'; s.fbWait = true; s.hint = null; s.err = null; s.turnNow = null; s.noAi = false;
    pushSession();
    let text = null, ms = null;
    if (req) {
      const r = await callModel(d.llm, req, { timeoutMs: req.timeoutMs || 8000, now, setTimer, clearTimer });
      text = r.text; ms = r.ms;
      s.calls += 1; s.chars += r.chars;
      try { if (d.ledger) d.ledger({ feature: 'coach', outcome: r.code === 'ok' ? 'ok' : 'error', ms: r.ms, note: r.code }); } catch (_) { /* the ledger is the host's */ }
      log('feedback ' + (r.code === 'ok' ? 'ok ' + r.ms + 'ms' : r.code));
    } else log('feedback none');
    req = null;
    if (sess !== s || s.gen !== g) return;           // it ended meanwhile (Cancel's 3 seconds passed, an interruption)
    if (s.cancelT) { clearTimer(s.cancelT); s.cancelT = null; }
    const cancelled = !!s.cancelAt;
    s.fbWait = false;
    if (cancelled && !text) { endSession('cancel'); return; }     // nothing came: an ordinary cancel
    let fb = null;
    try { fb = engine.session.feedback(text, { ...(ms == null ? {} : { ms }), how: cancelled ? 'cancel' : 'done' }); } catch (e) { log('feedback_failed ' + ((e && e.code) || 'error')); }
    text = null;
    if (!fb) { endSession('fail', { fail: s.failCode }); return; }
    const src = lastFeedbackSource(s.id);
    if (src === 'ai') s.fb = 'ai'; else if (src === 'local') s.fb = 'local';
    changed();
    ended(fb.ended, (fb.lines || []).slice(0, 3));
  }

  // Free the feeds through the guard, and clear the engine's mark. Before anything else at an end.
  function freeFeeds(why) {
    const was = trade.release(why);
    try { engine.session.giveBack(); } catch (_) { /* no trade */ }
    return was;
  }

  // The engine has written the session's end (result r). Tell the Knot, the stats and the dashboard.
  function ended(r, lines) {
    const s = sess;
    sess = null;
    askAt = 0;                                       // the last card of a practice asks for no spoken answer
    if (s) {
      for (const k of ['hard', 'cancelT'].concat(TURN_TIMERS)) if (s[k]) { clearTimer(s[k]); s[k] = null; }
      dropSay(s); dropTurn(s);
      s.says = null; s.gen++;                        // what Nūs said goes with the session
    }
    freeFeeds('end');
    // Every end says the mic is off, whatever this side believed: the Knot never keeps it open.
    if (s) { s.mic = false; send('coach:mic', { on: false }); }
    try { if (s && d.onActive) d.onActive(false); } catch (_) { /* the host's */ }
    // The final write did not land (the engine says saved: false): the practice is over on screen and
    // not on disk. The person is told. No end row goes now; the next start closes the row and sends
    // the one end row this session gets (review B, M4).
    const saved = !(r && r.saved === false);
    const credit = saved && ['full', 'partial', 'none'].includes(r && r.credit) ? r.credit : 'none';
    const end = ['done', 'early', 'cancel', 'interrupted', 'fail'].includes(r && r.end) ? r.end : 'early';
    const fail = s && s.failCode !== 'none' ? s.failCode : ['mic', 'speech'].includes(r && r.fail) ? r.fail : 'none';
    const m = (s && s.meta) || {};
    if (saved) {
      stat('session', { phase: 'end', start: s && s.start !== 'manual' ? 'nudge' : 'manual', ...(s && s.start !== 'manual' ? { cue: s.start } : {}), plan: String((s && s.minutes) || ''),
        spoke: spokeBand(s ? s.spokeMs : 0), end, fail, fb: s ? s.fb : 'none', nth: nthBand((r && r.sessions) || credited()), cost: costBand(s ? s.chars : 0), credit,
        ...(m.kind ? { kind: m.kind } : {}), ...(m.shape ? { shape: m.shape } : {}), turns: turnsBand(r && r.turns) });
      log('end ' + end + ' credit=' + credit);
    } else log('end_not_saved');
    if (credit !== 'none') { try { if (d.engaged) d.engaged(); } catch (_) { /* the host's */ } }
    const ask = saved && r && r.ask === 'useful' ? 'useful' : null;
    let shown = saved ? (lines || []).slice(0, 3) : [COPY.notSaved].concat((lines || []).slice(0, 2));
    // A practice that ended with nothing to say about it still says how it ended.
    if (!shown.length) shown = [credit === 'none' ? COPY.endedNone : COPY.endedCounted];
    send('coach:session', { id: (r && r.id) || (s && s.id) || null, shape: m.shape || 'conversation', objective: m.objective || null, scenario: m.scenario || null, phase: 'ended',
      turn: s ? s.turn : 1, of: s ? s.of : 1, says: null, heard: null, caption: captionOn(), hint: null, mic: null, error: null, noAi: false, minutes: s ? s.minutes : null, endsAt: null, paused: false,
      lines: shown, tradeOn: false, ask, chips: ask ? CHIPS.slice() : null, tip: saved ? (r && r.tip) || null : null });
    changed();
  }

  // how: done | early | cancel | interrupted | fail. The feeds are freed first, always.
  function endSession(how, opts = {}) {
    const s = sess;
    if (!s) return null;
    s.gen++;
    freeFeeds(how);
    let partial = null;
    if (s.pieces) { try { const cut = s.pieces.stop(); s.spokeMs += speechMsOf(cut.frames, cut.frameMs); if (cut.frames.length) partial = { measures: measuresOf(cut.frames, cut.frameMs) }; } catch (_) { /* nothing to measure */ } s.pieces = null; }
    if (opts.fail && opts.fail !== 'none') s.failCode = opts.fail;
    let r = null;
    try { r = engine.session.end(how, { fail: s.failCode, partial, cost: undefined }); } catch (e) { log('end_failed ' + ((e && e.code) || 'error')); }
    ended(r || { id: s.id, end: how, credit: 'none', fail: s.failCode }, opts.lines || []);
    return r;
  }
  function measuresOf(frames, frameMs) {
    try { return require('../growth/measure').measure(frames, { frameMs: frameMs || 20 }); } catch (_) { return { speakSec: Math.round(speechMsOf(frames, frameMs) / 1000) }; }
  }
  // The planned time is used up: what is being said is written down, and the feedback comes.
  function timeUp() {
    const s = sess;
    if (!s || s.fbWait) return;                      // the feedback call has its own 8 seconds
    s.timeIsUp = true;
    if (s.phase === 'processing') return;            // this turn's end gives the feedback
    if (s.phase === 'listening' && s.pieces && !s.busyTurn) { turnOver('time'); return; }
    wrap('done');
  }

  // Done: the feedback comes now. A turn being spoken is written down first, so its words count.
  function pressDone() {
    const s = sess;
    if (!s) return false;
    if (s.fbWait) return true;                       // already on its way
    if (s.phase === 'processing') { s.wantWrap = true; return true; }
    if (s.phase === 'listening' && s.pieces && !s.busyTurn && s.pieces.spokenMs >= VOICE_MS) { s.wantWrap = true; turnOver('done'); return true; }
    wrap(s.phase === 'error' ? (s.failCode === 'mic' ? 'interrupted' : 'early') : 'done');
    return true;
  }
  // Cancel: the practice ends. While the feedback is on its way it is waited for, up to 3
  // seconds, and kept: the practice is not thrown away for a press that came a moment early.
  function pressCancel() {
    const s = sess;
    if (!s) return false;
    if (s.fbWait) {
      if (!s.cancelAt) {
        s.cancelAt = now();
        s.cancelT = setTimer(() => { if (sess === s && s.fbWait) { s.cancelT = null; log('feedback late'); endSession('cancel'); } }, CANCEL_WAIT_MS);
      }
      return true;
    }
    endSession('cancel');
    return true;
  }

  // The talk key: an ordinary ask. The practice mic and the clock stop for the press.
  function talkKey(down) {
    if (offer && down) offerOver('displaced');
    if (!sess) return;
    if (down) {
      if (sess.heldByKey) return;
      sess.heldByKey = true;
      hold();
    } else if (sess.heldByKey) {
      sess.heldByKey = false;
      release();
    }
  }
  const turnOpen = (s) => !!(s && s.phase === 'listening' && s.turnNow && !s.busyTurn);
  function hold() {
    const s = sess;
    if (!s) return;
    if (turnOpen(s)) { holdTurn(); if (s.pieces) s.pieces.pause(); micOn(false); }
    try { engine.session.pause(); } catch (_) { /* not running */ }
    if (s.hard) { clearTimer(s.hard); s.hard = null; }
    pushSessionNow();
  }
  function release() {
    const s = sess;
    if (!s || s.heldByKey || s.speakTimer) return;
    try { engine.session.resume(); } catch (_) { /* not paused */ }
    armHard();
    if (turnOpen(s)) { if (s.pieces) s.pieces.resume(); micOn(true); armTurn(); }
    pushSessionNow();
  }
  function pushSessionNow() { if (sess && !sess.fbWait) pushSession(); }
  // Nūs is about to speak another line (an answer, a reminder) for about ms: the practice mic is
  // closed until its tail is over. The coach's own lines are not counted here: the Knot's `said`
  // answer ends those.
  function speaking_(ms) {
    if (!sess || sess.sayNow) return;
    const tail = Math.max(500, Math.min(60000, Number(ms) || 0));
    // Between turns: the next turn does not open the mic until the line is over, or the practice
    // would record Nūs (review B, M1).
    if (!turnOpen(sess)) { sess.quietUntil = Math.max(sess.quietUntil || 0, now() + tail); return; }
    if (sess.speakTimer) clearTimer(sess.speakTimer); else hold();
    sess.speakTimer = setTimer(() => { if (!sess) return; sess.speakTimer = null; release(); }, tail);
  }

  // Sleep, lock, a meeting starting, the maker's switch: the session ends cleanly, the feeds are freed.
  function interrupted(why) {
    displaced();
    if (!sess) return false;
    log('interrupted ' + String(why || ''));
    endSession('interrupted', { lines: [COPY.interrupted] });
    return true;
  }
  // The microphone stopped while a turn was open: the person tries again, or ends. Outside a turn
  // the mic is not open, so a late report changes nothing (the next turn opens it afresh).
  function micError() {
    const s = sess;
    if (!s) return;
    log('mic_error');
    if (s.phase === 'listening' && !s.busyTurn) problem('mic');
  }

  // ---- the practice mic's frames ------------------------------------------------------------
  // Each buffer goes to the turn's sink, and the turn ends by itself once the person has spoken
  // for long enough and then been quiet for long enough (both from the engine's turn rules).
  function pcm(buf) {
    const s = sess;
    if (!s || s.phase !== 'listening' || !s.mic || !s.pieces || s.busyTurn) return;
    const p = s.pieces, t = s.turnNow;
    p.push(buf);
    if (!t) return;
    if (!t.spoke && p.spokenMs >= VOICE_MS) {
      t.spoke = true; t.hintLeft = 0;
      if (s.hintT) { clearTimer(s.hintT); s.hintT = null; }
      if (s.hint) { s.hint = null; pushSession(); }
    }
    const min = msOf(t.rules.minSpeechSec), quiet = msOf(t.rules.quietSec);
    if (min != null && quiet != null && p.spokenMs >= min && p.quietMs >= quiet) turnOver('quiet');
  }

  // ---- set-up, the invite ---------------------------------------------------------------
  function setupCard() { showCard('setup', '', { expecting: 'goal' }); }
  function neverSetUp() { try { const k = speaking(); return !k.on && !k.since; } catch (_) { return false; } }
  // goal: the person's words (one objective). picked: the set-up card's { kinds, text }: each kind
  // an objective, the first the main one, the text one in their own words.
  function setup(goal, from, picked) {
    const was = isOn();
    if (picked) engine.memory.setup({ kinds: picked.kinds, text: picked.text });
    else engine.memory.setup({ goal: typeof goal === 'string' ? goal : null });
    if (!was) stat('setup', { from: SETUP_FROM.includes(from) ? from : 'knot', state: 'on' });
    changed();
    return { ok: true };
  }
  // The one invite. Returns its card id (the host app keeps it with the invite's place in the pop-up
  // budget, and clears that card by id only), or false.
  function invite() { if (isOn() || sess || offer) return false; return showCard('invite', COPY.invite); }
  // The invite's place in the budget ended on the app's side (its minute passed, the person went on
  // to something else): the card comes down, by id, and only if it is still the invite.
  function inviteGone() {
    const id = inviteId;
    if (!id) return false;
    inviteId = null;
    if (card && card.id === id) card = null;
    send('coach:clear', { id });
    return true;
  }

  // ---- changes: said, typed, tapped ---------------------------------------------------------
  function applyIntent(it, from) {
    let res = null;
    const wasOn = isOn();
    const before = speaking().prefs;
    try { res = store.update((dr) => prefs.apply(dr, it, { now: now(), by: 'you', tz: tz() })); }
    catch (e) { log('apply_failed ' + ((e && e.code) || 'error')); return { say: prefs.CANT, changed: false, undoId: null }; }
    if (res && res.change) {
      const k = res.change.kind;
      const src = SETUP_FROM.includes(from) ? from : 'voice';
      if (k === 'coach_on' && !wasOn) stat('setup', { from: src, state: 'on' });
      if (k === 'coach_off') { stat('setup', { from: src, state: 'off' }); if (sess) endSession('early'); displaced(); }
      if (k === 'pause') { stat('setup', { from: src, state: 'paused' }); displaced(); }
      if (k === 'cues' && before && Object.values(before.cues || {}).some(Boolean) && !Object.values(speaking().prefs.cues || {}).some(Boolean)) stat('setup', { from: src, state: 'offers_off' });
      if (k === 'objective_added') stat('setup', { from: src, state: 'objective_added' });
      // An offer on screen may name the one that just went or was paused: it comes down.
      if (k === 'objective_removed') { stat('setup', { from: src, state: 'objective_removed' }); displaced(); }
      if (k === 'objective_paused') displaced();
    }
    changed();
    return { say: (res && res.say) || '', changed: !!(res && res.change), undoId: res && res.change ? res.undoId : null };
  }
  function undo(id, quiet) {
    let r = null;
    try { r = store.update((dr) => prefs.undo(dr, String(id).slice(0, 80), now(), { tz: tz() })); } catch (e) { log('undo_failed ' + ((e && e.code) || 'error')); }
    changed();
    if (!quiet) say(r && r.say ? r.say : COPY.nothingToForget);
    return r;
  }
  function forget(target) {
    try {
      if (target === 'last_change') { const l = prefs.lastChange(store.read()); if (!l) return COPY.nothingToForget; const r = undo(l.id, true); return (r && r.say) || COPY.nothingToForget; }
      if (target === 'topic' || target === 'goal') {
        // The note goes (and the stored exercise lines that named it), then the value and every line
        // of the change history that held its words (prefs fix round 1, B2).
        // Round 2: the goal is the main objective's own words. The engine takes them out of the
        // objective and its goal and rename lines; the lines that added it or made it the main one
        // hold a copy of the objective (label and text), which is blanked here in the same write.
        const main = target === 'goal' ? objectivesNow().find((o) => o && o.primary) : null;
        try { engine.memory.deleteNote(target); } catch (e) { log('forget_note ' + ((e && e.code) || 'error')); }
        const r = store.update((dr) => {
          const out = prefs.forgetValue(dr, target, { now: now(), tz: tz() });
          if (main) for (const l of dr.changes || []) for (const f of ['from', 'to']) {
            const v = l[f];
            if (!v || typeof v !== 'object' || v.id !== main.id) continue;
            if (main.kind === 'custom') { v.text = 'removed'; v.label = 'removed'; }
            else if (v.text && v.text !== v.label) v.text = 'removed';
          }
          return out;
        });
        changed();
        return (r && r.say) || COPY.forgotten;
      }
      if (target === 'last_session') { const s = store.read().sessions.filter((x) => x.end).sort((a, b) => b.at - a.at)[0]; if (!s) return COPY.nothingToForget; engine.memory.deleteSession(s.id); changed(); return COPY.forgotten; }
      if (target === 'all') { engine.memory.reset(); stat('setup', { from: 'voice', state: 'reset' }); changed(); return COPY.forgotten; }
    } catch (e) { log('forget_failed ' + ((e && e.code) || 'error')); }
    return prefs.CANT;
  }
  // The question a forget is confirmed with says what goes.
  const forgetAsk = (target) => (target === 'all' ? COPY.forgetAll : target === 'goal' ? COPY.forgetGoal : target === 'topic' ? COPY.forgetTopic : COPY.forgetSession);
  function askList(area) {
    let rows = [];
    try { rows = discovery.list({ caps: caps(), flags: flagsFor(), ...(area ? { area } : {}) }); } catch (_) { rows = []; }
    return rows.map((r) => ({ id: r.id, title: r.title, examples: r.examples }));
  }
  // The list says how to be heard: with no coach word and no coach card up, a sentence cannot be
  // told from an ordinary ask, so it is treated as one.
  function listCard(area) { showCard('list', COPY.sayCoach, { examples: askList(area).map((r) => ({ title: r.title, examples: r.examples })) }); }
  function totalsLine() {
    try { const v = engine.view.growth(); const t = v.totals || {}; return t.sessions ? 'You have done ' + t.sessions + (t.sessions === 1 ? ' practice' : ' practices') + ' on ' + t.days + (t.days === 1 ? ' day, ' : ' days, ') + t.minutes + (t.minutes === 1 ? ' minute' : ' minutes') + ' in all.' : 'No practice yet.'; } catch (_) { return 'No practice yet.'; }
  }

  // One understood intent, from the Knot's side (speech, the ask line, a tap). Shows its own card.
  function handle(it, from) {
    if (!it) return;
    if (it.kind === 'change') {
      // A change to confirm: its line is a question with Yes and No, and a spoken answer that names
      // the same setting ("after 4 pm" to "Offers only after 8 pm?") is taken as the answer.
      // Turning practice on for the first time is the set-up: the card that asks what to get better at.
      if (it.setting === 'coach_on' && neverSetUp()) { setupCard(); return; }
      // The objective being practised right now is not removed or paused under the practice.
      if (sess && (it.setting === 'objective_remove' || it.setting === 'objective_pause') && it.value && it.value.id && sess.meta.objective && sess.meta.objective.id === it.value.id) { say(COPY.objectiveInUse); return; }
      if (it.confirm) { showCard('confirm', it.say, { intent: it, expecting: typeof it.setting === 'string' ? it.setting : null }); return; }
      const r = applyIntent(it, from);
      if (r.changed) showCard('changed', r.say, { undoId: r.undoId }); else say(r.say);
      return;
    }
    if (it.kind === 'session') {
      if (it.action === 'start') {
        const ref = it.objective && typeof it.objective === 'object' ? it.objective : null;
        // A kind they named and do not have yet ("practise storytelling"): asked first, then added and started.
        if (ref && !ref.id && KINDS.includes(ref.kind) && ref.kind !== 'custom' && isOn() && !sess) {
          showCard('confirm', COPY.addAndStart(String(ref.label || 'That')), { intent: { kind: 'add_start', ref: { kind: ref.kind, label: String(ref.label || '') }, minutes: it.minutes } });
          return;
        }
        startSession({ start: 'manual', minutes: it.minutes, objective: ref && ref.id ? String(ref.id) : null, context: it.topic ? { topic: it.topic, text: null } : null });
        return;
      }
      if (!sess) { say(COPY.none); return; }
      if (it.action === 'done') pressDone(); else pressCancel();
      return;
    }
    if (it.kind === 'question') {
      if (it.which === 'what_can_i_ask') { listCard(it.area === 'general' ? undefined : 'coach'); return; }
      if (it.which === 'remember') { let rows = []; try { rows = engine.view.remember(); } catch (_) { rows = []; } note(rows.length ? 'What I remember about your speaking:' : 'Nothing yet. I only keep what practice shows.', rows.slice(0, 12)); return; }
      if (it.which === 'why') { let w = ''; try { w = engine.view.why(); } catch (_) { w = ''; } note(w || 'We start with one clear point. It is the base for the rest.'); return; }
      if (it.which === 'add_list') { if (!isOn()) setupCard(); else addList(); return; }
      // "What should I practise today?": the engine's pick and its reason, from stored facts, with Start.
      if (it.which === 'recommend') {
        const rec = recommendNow(true);
        if (!rec) { note(COPY.noRecommend, [], picks([LIST_OFFER])); return; }
        note(rec.line + '. ' + rec.why, [], picks([{ label: COPY.startLabel, intent: { kind: 'session', action: 'start', minutes: null, topic: null, objective: { id: rec.objective, kind: null, label: rec.label } } }]));
        return;
      }
      note(totalsLine(), [], { buttons: [] });
      try { if (d.openGrowth) d.openGrowth(); } catch (_) { /* the host's */ }
      return;
    }
    if (it.kind === 'forget') {
      if (it.confirm) { showCard('confirm', forgetAsk(it.target), { intent: it }); return; }
      say(forget(it.target));
      return;
    }
    if (it.kind === 'criticism') {
      const offers = Array.isArray(it.offers) ? it.offers.slice(0, 4) : [];
      let tip = null;
      try { tip = discovery.pick(store.read(), 'after_criticism', { caps: caps(), flags: flagsFor(), now: now(), tz: tz(), inSession: !!sess }); } catch (_) { tip = null; }
      const rows = (it.steps || []).slice(0, 4).concat(tip ? [{ title: tip.line, examples: tip.examples }] : []);
      // Its offers, then the way to say it to the person who makes Nūs. Nothing changes until a tap.
      showCard('criticism', it.say, { ...picks(offers.concat([TELL_OFFER])), examples: rows });
      if (tip) { try { store.update((dr) => { discovery.mark(dr, tip.capId, 'shown', now()); }); } catch (_) { /* the tip is only a line */ } }
      return;
    }
    // Yes on "X is not on your list yet. Add it and start a practice?"
    if (it.kind === 'add_start') {
      let got = null;
      try { got = engine.objectives.add({ kind: it.ref.kind, text: null }); } catch (e) { log('add_failed ' + ((e && e.code) || 'error')); }
      const oid = got && (got.ok || got.reason === 'exists') ? got.id : null;
      if (!oid) { say(got && got.reason === 'limit' ? 'You have 8 objectives, the most I keep. Remove one first.' : prefs.CANT); return; }
      if (got.ok) stat('setup', { from: SETUP_FROM.includes(from) ? from : 'voice', state: 'objective_added' });
      changed();
      startSession({ start: 'manual', minutes: it.minutes, objective: oid });
      return;
    }
    if (it.kind === 'unsupported' || it.kind === 'cant' || it.kind === 'stay') { cantCard(it.say); return; }
    if (it.kind === 'prompt') { note(it.say, [], { expecting: it.ask }); return; }
    if (it.kind === 'open') { try { if (d.openVoiceSettings) d.openVoiceSettings(); } catch (_) { /* the host's */ } return; }
    cantCard();
  }

  // The person's objectives as stored, so a sentence that names one ("pause robotics") is read with its id.
  const objectivesNow = () => { try { const o = speaking().objectives; return Array.isArray(o) ? o : []; } catch (_) { return []; } };
  // The engine's pick for today, or null. asked: someone asked for it, so its tip is not shown again.
  function recommendNow(asked) {
    let rec = null;
    try { rec = engine.recommend(); } catch (e) { log('recommend_failed ' + ((e && e.code) || 'error')); rec = null; }
    if (asked) { try { store.update((dr) => { discovery.mark(dr, 'coach_recommend', 'used', now()); }); } catch (_) { /* only a mark */ } }
    return rec && rec.objective ? rec : null;
  }
  // Would the coach take these words? Checked before anything else may read them.
  function gates(text) {
    const t = String(text || '').trim();
    if (!t || t.length > 600) return false;
    if (declined && declined.text === t && now() - declined.at < 8000) return false;
    // cardUp: a coach card is painted now, however long ago it was sent. With the two-minute window
    // closed it lets one thing through, a criticism of the coach (prefs fix round 2).
    try { return prefs.gate(t, { recentCoachCardAt: windowAt() || undefined, cardUp: cardUp(), now: now(), tz: tz(), objectives: objectivesNow() }) === true; } catch (_) { return false; }
  }
  // "practise this: ..." typed at the Knot's ask line: the same paste-in exercise as the page's box.
  // The text is the person's own material: it goes into one exercise prompt and nowhere else, so it
  // is taken here, before the gate, at any length. -> true when it was ours.
  function pasted(t) {
    if (!PASTE_HEAD.test(t)) return false;
    const body = t.replace(PASTE_HEAD, '').trim();
    if (body.length < PASTE_MIN) return false;       // "practise this: hi" is an ordinary start, or nothing
    if (!switches().coach) { say(COPY.off); return true; }
    if (body.length > PASTE_MAX) { note(COPY.pasteLong, [], picks([{ label: COPY.growthLabel, growth: true }])); return true; }
    startSession({ start: 'manual', context: { topic: 'your own material', text: body } });
    return true;
  }
  // Spoken (the talk key) or typed (the ask line). True: the coach took it and nobody else may read it.
  async function takes(text, source) {
    const t = String(text || '').trim();
    if (source === 'typed' && pasted(t)) return true;
    if (!gates(t)) return false;
    if (!switches().coach) { say(COPY.off); return true; }
    const it = await understand(t);
    // Handed back as an ordinary ask only when the model read it and said it is not about the coach
    // at all. A slow, failed or missing model is not that answer: understand() keeps the sentence.
    if (!it) { declined = { text: t, at: now() }; return false; }
    // "Done", "cancel", "never mind" with no practice running were said to something else (a Hands
    // card, the morning set-up, a reminder): handed back, never answered with "No practice is running".
    if (it.kind === 'session' && it.action !== 'start' && !sess) { declined = { text: t, at: now() }; return false; }
    handle(it, source === 'typed' ? 'knot' : 'voice');
    return true;
  }
  // -> an intent; { kind: 'stay' } when the sentence is the coach's to keep but could not be read
  // (the model was slow, failed, is not set up, or answered off the form); or null, which only ever
  // means the model read it and answered "none": not about the coach at all (privacy review B1).
  async function understand(t) {
    const cardAsks = card && card.expecting && now() - card.at < (prefs.CARD_WINDOW_MS || 120000) ? card.expecting : undefined;
    // An offer on screen asks about a length ("make it 5 minutes").
    const expecting = cardAsks || (offer && offer.shownAt ? 'minutes' : undefined);
    let it = null;
    try { it = prefs.parse(t, { now: now(), tz: tz(), current: speaking().prefs, expecting, objectives: objectivesNow() }); } catch (_) { it = null; }
    if (cardAsks && it && it.kind !== 'unsure' && card) card.expecting = null;
    if (it && it.kind !== 'unsure') return it;
    const r = await callModel(d.llm, { ...prefs.modelRequest(t) }, { timeoutMs: MODEL_PREF_MS, now });
    try { if (d.ledger) d.ledger({ feature: 'coach', outcome: r.code === 'ok' ? 'ok' : 'error', ms: r.ms, note: 'pref ' + r.code }); } catch (_) { /* the host's */ }
    if (r.code !== 'ok' || !r.text) { log('pref ' + r.code); return { kind: 'stay' }; }
    let got = null;
    try { got = prefs.fromModel(r.text, { now: now(), tz: tz(), text: t }) || null; } catch (_) { got = null; }
    if (got) return got;
    return saidNone(r.text) ? null : { kind: 'stay' };
  }
  // The model's own word that the sentence is not about the coach: the one answer that hands it back.
  function saidNone(raw) {
    try { const m = /\{[\s\S]*\}/.exec(String(raw || '')); const j = m ? JSON.parse(m[0]) : null; return !!j && j.setting === 'none'; } catch (_) { return false; }
  }

  // The My growth page's typed box. It is the coach's own surface, so no gate; nothing is logged.
  async function typed(text) {
    const t = String(text || '').trim().slice(0, 4200);
    if (!t) throw new Error('Type what you would like to change.');
    lastCardAt = now();
    const plain = (line) => ({ say: line, changed: false, undoId: null, confirm: null });
    if (!switches().coach) return plain(COPY.off);
    // "practise this: ..." is the person's own material for one exercise. Whatever its length it
    // stops here: it never reaches the one-sentence model call below.
    if (PASTE_HEAD.test(t)) {
      const body = t.replace(PASTE_HEAD, '').trim();
      if (body.length > PASTE_MAX) return plain(COPY.pasteLong);
      if (body.length < PASTE_MIN) return plain(COPY.pasteShort);
      const r = startSession({ start: 'manual', context: { topic: 'your own material', text: body } });
      return plain(r.ok ? COPY.pasteStarted : COPY.pasteNotStarted);
    }
    const it = await understand(t.slice(0, 600));
    if (!it) return { say: prefs.CANT, changed: false, undoId: null, confirm: null };
    if (it.kind === 'change') {
      if (it.confirm) return { say: it.say, changed: false, undoId: null, confirm: { patch: patchOf(it) } };
      const r = applyIntent(it, 'mynus');
      return { say: r.say, changed: r.changed, undoId: r.undoId, confirm: null };
    }
    if (it.kind === 'forget' && !it.confirm) return { say: forget(it.target), changed: true, undoId: null, confirm: null };
    // The goal or the topic: asked first, and the Yes comes back through prefsSet as { forget }.
    if (it.kind === 'forget' && (it.target === 'goal' || it.target === 'topic')) return { say: forgetAsk(it.target), changed: false, undoId: null, confirm: { patch: { forget: it.target } } };
    if (it.kind === 'forget') return { say: 'Use Reset or the Delete buttons on this page for that.', changed: false, undoId: null, confirm: null };
    if (it.kind === 'session') { handle(it, 'mynus'); return { say: 'Look at the Knot.', changed: false, undoId: null, confirm: null }; }
    if (it.kind === 'question') {
      if (it.which === 'remember') { let rows = []; try { rows = engine.view.remember(); } catch (_) { rows = []; } return { say: rows.length ? rows.join(' ') : 'Nothing yet. I only keep what practice shows.', changed: false, undoId: null, confirm: null }; }
      if (it.which === 'why') { let w = ''; try { w = engine.view.why(); } catch (_) { w = ''; } return { say: w, changed: false, undoId: null, confirm: null }; }
      if (it.which === 'what_can_i_ask') return { say: askList('coach').map((r) => r.title + ': "' + (r.examples[0] || '') + '"').join(' '), changed: false, undoId: null, confirm: null };
      if (it.which === 'add_list') { const c = addChoices(); return { say: c.full ? COPY.addFull : c.kinds.length ? 'You can add: ' + c.kinds.map((k) => k.label).join(', ') + '. Pick one under "Add an objective" on this page, or type it, for example "add ' + c.kinds[0].label.toLowerCase() + '".' : COPY.addOwn, changed: false, undoId: null, confirm: null }; }
      if (it.which === 'recommend') { const rec = recommendNow(true); changed(); return { say: rec ? rec.line + '. ' + rec.why : COPY.noRecommend, changed: false, undoId: null, confirm: null }; }
      return { say: totalsLine(), changed: false, undoId: null, confirm: null };
    }
    if (it.kind === 'criticism') return { say: it.say + ' ' + (it.offers || []).map((o) => o.label).join(', ') + (it.offers && it.offers.length ? ': tell me which.' : ''), changed: false, undoId: null, confirm: null };
    return { say: it.say || prefs.CANT, changed: false, undoId: null, confirm: null };
  }
  // A change intent as the page's patch (the keys growth:prefs:set takes), for its Yes button.
  function patchOf(it) {
    const v = it.value;
    switch (it.setting) {
      case 'coach_off': return { on: false };
      case 'coach_on': return { on: true };
      case 'pause': return { pauseUntil: v };
      case 'resume': return { pauseUntil: null };
      case 'frequency': return v === 'ask_only' ? { cues: { work: false, drift: false, morning: false } } : v === 'less' ? { maxPerDay: 1 } : v === 'more' ? { maxPerDay: 2 } : { moreThanOne: v === 'more_than_one' };
      case 'tips': return { tips: v !== false };
      case 'objective_add': case 'objective_primary': case 'objective_pause': case 'objective_resume': case 'objective_remove':
        return { objective: { op: it.setting.slice('objective_'.length), id: v && v.id ? v.id : null, kind: v && v.kind ? v.kind : null, label: v && v.label ? String(v.label).slice(0, 80) : null, until: it.temp && it.until ? it.until : null } };
      default: return { [it.setting]: v };
    }
  }

  // ---- in: what was pressed on the Knot ---------------------------------------------------
  function act(p) {
    const m = p && typeof p === 'object' ? p : {};
    const action = String(m.action || '').slice(0, 24);
    const id = m.id == null ? null : String(m.id).slice(0, 80);
    const value = m.value;
    const mine = (o) => o && (id == null || o.id === id);
    // A button on the invite itself: its place in the pop-up budget is the host app's to close.
    const onInvite = !!inviteId && id === inviteId;
    if (onInvite && (action === 'open_growth' || action === 'later')) inviteId = null;
    switch (action) {
      // the offer
      case 'shown': if (mine(offer) && !offer.shownAt) offerShown(); return;
      case 'timeout': if (mine(offer)) offerOver('timeout'); return;
      // (Later on the card that asks what to practise closes it and counts nothing.)
      case 'later': if (mine(offer)) { offerOver('later'); return; } card = null; askAt = 0; return;
      case 'not_today': if (mine(offer)) offerOver('not_today'); return;
      case 'start': {
        const minutes = LENGTHS.includes(Number(value)) ? Number(value) : null;
        const named = typeof m.objective === 'string' && m.objective ? m.objective.slice(0, 80) : null;
        // An offer names its objective (the one on the card, or the one picked after Switch): no second question.
        if (mine(offer) && id != null) {
          const o = offerOver('start', minutes || offer.minutes);
          const ids = (o.objectives || []).map((x) => x.id).concat(o.objective ? [o.objective.id] : []);
          const oid = named && ids.includes(named) ? named : o.picked || (o.objective ? o.objective.id : null);
          startSession({ start: o.cue, minutes: minutes || o.minutes, feeds: o.trade ? o.trade.feeds : null, offerId: o.id, objective: oid, noPick: true });
          return;
        }
        // Start on the card that asked what to practise.
        if (card && card.kind === 'pick' && id != null && card.id === id) {
          const c = card;
          card = null; askAt = 0;
          const oid = named && c.objectives.some((x) => x.id === named) ? named : c.objective;
          startSession({ start: 'manual', minutes: minutes || c.minutes, objective: oid, context: c.context || null, noPick: true });
          return;
        }
        startSession({ start: 'manual', minutes, objective: named });       // the menu's row, or a card's button
        return;
      }
      case 'pick_objective': {
        const v = typeof value === 'string' ? value.slice(0, 80) : '';
        if (mine(offer) && id != null) { if ((offer.objectives || []).some((x) => x.id === v)) offer.picked = v; return; }
        if (card && card.kind === 'pick' && (id == null || card.id === id) && card.objectives.some((x) => x.id === v)) card.objective = v;
        return;
      }
      // the session
      case 'done': pressDone(); return;
      case 'cancel': pressCancel(); return;
      case 'turn_done': if (sess && (id == null || id === sess.id)) turnOver('button'); return;
      case 'repeat': if (sess && (id == null || id === sess.id)) repeat(); return;
      case 'retry_turn': if (sess && (id == null || id === sess.id)) retryTurn(); return;
      case 'said': if (id != null) said(id, typeof value === 'string' ? value : 'failed'); return;
      case 'give_back': if (sess) { freeFeeds('asked'); pushSessionNow(); } return;
      case 'mic_error': micError(); return;
      case 'useful_yes': useful(id, 'yes', null); return;
      case 'useful_no': useful(id, 'no', null); return;
      case 'chip': useful(id, 'no', CHIPS.includes(value) ? value : null); return;
      case 'tell_maker': try { if (d.openTell) d.openTell('coach'); } catch (_) { /* the host's */ } return;
      // cards
      case 'confirm_yes': { const c = card; card = null; askAt = 0; if (c && c.intent) { if (c.intent.kind === 'forget') say(forget(c.intent.target)); else handle({ ...c.intent, confirm: false }, 'card'); } return; }
      case 'confirm_no': card = null; askAt = 0; return;
      case 'undo': if (value != null) undo(value); return;
      case 'pick': {
        const c = card;
        const o = c && c.offers && mine(c) ? c.offers[Number(value)] : null;
        if (!o) return;
        if (o.intent) handle(o.intent.kind === 'change' ? { ...o.intent, confirm: false } : o.intent, 'card');
        else if (o.list) listCard('coach');
        else if (o.tell) { try { if (d.openTell) d.openTell('coach'); } catch (_) { /* the host's */ } }
        else if (o.growth) { try { if (d.openGrowth) d.openGrowth(); } catch (_) { /* the host's */ } }
        return;
      }
      case 'customize': listCard('coach'); return;
      case 'ask_list': listCard(undefined); try { store.update((dr) => { discovery.mark(dr, 'coach_start', 'interested', now()); }); } catch (_) { /* only a mark */ } return;
      case 'open_growth': {
        const wasInvite = onInvite || (card && card.kind === 'invite');
        card = null;
        if (wasInvite) { try { if (d.hook) d.hook('used', 'coach_invite'); } catch (_) { /* the host's */ } }
        try { if (d.openGrowth) d.openGrowth(); } catch (_) { /* the host's */ }
        return;
      }
      case 'tip_dismiss': { const capId = String(value || '').slice(0, 40); try { store.update((dr) => { discovery.mark(dr, capId, 'dismissed', now()); }); changed(); } catch (_) { /* only a mark */ } return; }
      case 'setup_goal': { setup(typeof value === 'string' ? value.slice(0, 200) : null, 'knot'); say(COPY.setupDone); return; }
      case 'setup_done': { setup(null, 'knot'); say(COPY.setupDone); return; }
      // The set-up card: one or more kinds in the order picked (the first is the main one), and
      // maybe the person's own words. Nothing picked and nothing written is the plain set-up.
      case 'setup_goals': {
        const v = value && typeof value === 'object' ? value : {};
        const kinds = (Array.isArray(v.kinds) ? v.kinds : []).filter((k) => KINDS.includes(k) && k !== 'custom').slice(0, 8);
        const text = typeof v.text === 'string' ? v.text.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
        if (kinds.length || text) setup(null, 'knot', { kinds, text: text || null }); else setup(null, 'knot');
        say(COPY.setupDone);
        return;
      }
      default: return;
    }
  }

  // "Was that useful?": the answer is kept on this computer; one stats row per session, fixed words.
  function useful(id, answer, chip) {
    const sid = String(id || '').slice(0, 80);
    if (!sid || !['yes', 'no'].includes(answer)) return false;
    const why = CHIPS.includes(chip) ? chip : null;
    // Answered before (on the Knot and again on the page, or before a restart): the answer is kept
    // again, and no second row goes out (review B, M3).
    let had = false;
    try { const row = store.read().sessions.find((x) => x.id === sid); had = !!(row && row.useful); } catch (_) { had = false; }
    let ok = false;
    try { ok = engine.session.useful(sid, answer, why); } catch (_) { ok = false; }
    changed();
    if (!ok) return false;                           // no such session: nothing to report
    const w = usefulWait.get(sid) || { timer: null, sent: had };
    if (w.sent) return ok;
    const sendRow = (withWhy) => { if (w.sent) return; w.sent = true; if (w.timer) { clearTimer(w.timer); w.timer = null; } stat('session', { phase: 'useful', useful: answer, ...(withWhy ? { why: withWhy } : {}) }); };
    if (answer === 'yes' || why) sendRow(why);
    else if (!w.timer) w.timer = setTimer(() => { w.timer = null; sendRow(null); }, USEFUL_WAIT_MS);
    usefulWait.set(sid, w);
    if (usefulWait.size > 20) usefulWait.delete(usefulWait.keys().next().value);
    return ok;
  }

  // ---- the dashboard (INTERFACES section 7) --------------------------------------------------
  const bad = (sentence) => { throw new Error(sentence); };
  const idOf = (x) => { const s = String(x == null ? '' : x).slice(0, 80); if (!s) bad('That item is no longer there.'); return s; };
  const page = {
    // q: { month: 'YYYY-MM' | null, objective: id | null } (the calendar's filter); a bare month still works.
    view(q) {
      const p = q && typeof q === 'object' ? q : { month: q };
      const month = typeof p.month === 'string' && /^\d{4}-\d{2}$/.test(p.month) ? p.month : undefined;
      const objective = typeof p.objective === 'string' && p.objective ? p.objective.slice(0, 80) : null;
      const raw = engine.view.growth({ month, objective });
      // canDrift: the drift moment can really happen on this computer (the page hides its switch otherwise).
      const v = { ...raw, canDrift: caps().canHoldFeeds === true };
      return switches().coach ? v : { ...v, status: v.status === 'unrecognised' ? 'unrecognised' : 'off' };
    },
    day(day) { if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) bad('That day could not be read.'); return engine.view.day(day); },
    setup(p) { if (!switches().coach) bad(COPY.off); return setup(p && typeof p.goal === 'string' ? p.goal.slice(0, 200) : null, 'mynus'); },
    prefsSet(patch) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) bad('That change could not be read.');
      // Every key is read and checked first, so a bad one changes nothing (review B, M6).
      const todo = [];
      for (const [k, v] of Object.entries(patch)) {
        // "Forget my goal", confirmed on the page: the value and every history line that held its words.
        if (k === 'forget') { if (v !== 'goal' && v !== 'topic') bad('That change could not be read.'); todo.push([k, null, v]); continue; }
        if (!PATCH_KEYS.includes(k) && k !== 'on' && k !== 'tips') bad('That setting cannot be changed here.');
        // The maker's switch is off: the person's own switch is not turned on behind it (review B, M9).
        if (k === 'on' && v !== false && !switches().coach) bad(COPY.off);
        let it = null;
        if (k === 'minutes') { if (!LENGTHS.includes(v)) bad('Sessions come in 1, 3, 5 or 10 minutes.'); it = { setting: 'minutes', value: v }; }
        else if (k === 'focus') { if (!prefs.FOCI.includes(v)) bad('That focus is not one of the four.'); it = { setting: 'focus', value: v }; }
        else if (k === 'tone') { if (!prefs.TONES.includes(v)) bad('That tone is not one I have.'); it = { setting: 'tone', value: v }; }
        else if (k === 'maxPerDay') { if (v !== 1 && v !== 2) bad('Offers can be at most 1 or 2 a day.'); it = { setting: 'frequency', value: v === 1 ? 'less' : 'more' }; }
        else if (k === 'moreThanOne') { if (typeof v !== 'boolean') bad('That change could not be read.'); it = { setting: 'frequency', value: v ? 'more_than_one' : 'one_a_day' }; }
        else if (k === 'topic' || k === 'goal') { if (v != null && typeof v !== 'string') bad('That change could not be read.'); it = { setting: k, value: v == null ? null : v.slice(0, 200) }; }
        else if (k === 'window') { if (v != null && typeof v !== 'object') bad('Those times could not be read.'); it = { setting: 'window', value: v ? { from: v.from || null, to: v.to || null } : null }; }
        else if (k === 'pauseUntil') { if (v != null && !/^\d{4}-\d{2}-\d{2}$/.test(String(v))) bad('That day could not be read.'); it = v ? { setting: 'pause', value: v } : { setting: 'resume', value: null }; }
        else if (k === 'cues') { if (!v || typeof v !== 'object') bad('That change could not be read.'); const c = {}; for (const q of CUES) if (typeof v[q] === 'boolean') c[q] = v[q]; it = { setting: 'cues', value: c }; }
        else if (k === 'voice' || k === 'caption') { if (typeof v !== 'boolean') bad('That change could not be read.'); it = { setting: k, value: v }; }
        // An objective change the typed box asked about first: its Yes comes back here.
        else if (k === 'objective') {
          if (!v || typeof v !== 'object' || !OBJECTIVE_OPS.includes(v.op)) bad('That change could not be read.');
          if (v.kind != null && !KINDS.includes(v.kind)) bad('That change could not be read.');
          if (v.until != null && !/^\d{4}-\d{2}-\d{2}$/.test(String(v.until))) bad('That day could not be read.');
          const ref = { id: v.id == null ? null : String(v.id).slice(0, 80), kind: v.kind || null, label: typeof v.label === 'string' ? v.label.slice(0, 80) : null };
          if (!ref.id && !ref.kind) bad('That change could not be read.');
          if (sess && (v.op === 'remove' || v.op === 'pause') && ref.id && sess.meta.objective && sess.meta.objective.id === ref.id) bad(COPY.objectiveInUse);
          it = { setting: 'objective_' + v.op, value: ref, ...(v.until ? { temp: true, until: String(v.until) } : {}) };
        }
        else if (k === 'on') { it = { setting: v === false ? 'coach_off' : 'coach_on', value: true }; }
        else if (k === 'tips') { it = { setting: 'tips', value: v !== false }; }
        todo.push([k, it]);
      }
      const out = [];
      for (const [k, it, what] of todo) {
        if (k === 'forget') { const line = forget(what); out.push({ key: k, changed: line !== prefs.CANT, undoId: null }); continue; }
        let r = null;
        try { r = applyThrowing({ kind: 'change', temp: false, until: null, confirm: false, ...it }); } catch (_) { bad('That change could not be made.'); }
        out.push({ key: k, changed: r.changed, undoId: r.undoId });
      }
      return { ok: true, changes: out };
    },
    say: (text) => typed(text),
    // p: { minutes, objective: id | null }; a bare number still works. No objective named and
    // several to choose from: the Knot asks which (reason 'pick').
    start(p) {
      const q = p && typeof p === 'object' ? p : { minutes: p };
      if (!LENGTHS.includes(q.minutes)) bad('Sessions come in 1, 3, 5 or 10 minutes.');
      const r = startSession({ start: 'manual', minutes: q.minutes, objective: typeof q.objective === 'string' && q.objective ? q.objective.slice(0, 80) : null });
      return { ok: r.ok, reason: r.reason || null };
    },
    // The objective cards (INTERFACES-V2 section 8). The page asks growth:view again after each.
    objectiveAdd(p) {
      if (!switches().coach) bad(COPY.off);
      const q = p && typeof p === 'object' ? p : {};
      if (!KINDS.includes(q.kind)) bad('Pick what you want to get better at.');
      const text = typeof q.text === 'string' ? q.text.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
      if (q.kind === 'custom' && !text) bad('Write what you want to get better at, in your own words.');
      const r = engine.objectives.add({ kind: q.kind, text: text || null });
      if (!r || !r.ok) bad(r && r.reason === 'limit' ? 'You have 8 objectives, the most I keep. Remove one first.' : r && r.reason === 'exists' ? 'That is already on your list.' : 'That could not be added.');
      stat('setup', { from: 'mynus', state: 'objective_added' });
      changed();
      return { ok: true, id: r.id };
    },
    objectiveEdit(p) {
      const q = p && typeof p === 'object' ? p : {};
      const text = typeof q.text === 'string' ? q.text.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
      if (!text) bad('Write the new words first.');
      const ok = engine.objectives.edit(idOf(q.id), { text });
      changed();
      return { ok: !!ok };
    },
    objectivePrimary(id) { const ok = engine.objectives.setPrimary(idOf(id)); changed(); return { ok: !!ok }; },
    objectivePause(p) {
      const q = p && typeof p === 'object' ? p : {};
      if (q.until != null && !/^\d{4}-\d{2}-\d{2}$/.test(String(q.until))) bad('That day could not be read.');
      const id = idOf(q.id);
      if (sess && sess.meta.objective && sess.meta.objective.id === id) bad(COPY.objectiveInUse);
      const ok = engine.objectives.pause(id, q.until == null ? null : String(q.until));
      if (ok) displaced();
      changed();
      return { ok: !!ok };
    },
    objectiveResume(id) { const ok = engine.objectives.resume(idOf(id)); changed(); return { ok: !!ok }; },
    // The page has already asked the person. Its sessions stay.
    objectiveRemove(id) {
      const oid = idOf(id);
      if (sess && sess.meta.objective && sess.meta.objective.id === oid) bad(COPY.objectiveInUse);
      const ok = engine.objectives.remove(oid);
      if (ok) { stat('setup', { from: 'mynus', state: 'objective_removed' }); displaced(); if (card && card.kind === 'pick') { const cid = card.id; card = null; askAt = 0; send('coach:clear', { id: cid }); } }
      changed();
      return { ok: !!ok };
    },
    recommend() { const rec = recommendNow(false); return rec ? { objective: rec.objective, label: rec.label, line: rec.line, why: rec.why } : null; },
    noteWrong(id) { const r = engine.memory.correctNote(idOf(id)); changed(); return { ok: !!r }; },
    noteDelete(id) { const r = engine.memory.deleteNote(idOf(id)); changed(); return { ok: !!r }; },
    sessionDelete(id) { const r = engine.memory.deleteSession(idOf(id)); changed(); return { ok: !!r }; },
    changeBack(id) { const r = undo(idOf(id), true); if (!r) bad('That change can no longer be changed back.'); return { ok: true, say: r.say || '' }; },
    exportAll() { return store.exportAll(); },
    reset() { if (sess) endSession('early'); displaced(); engine.memory.reset(); stat('setup', { from: 'mynus', state: 'reset' }); changed(); return { ok: true }; },
    // The engine's own delete: it clears the running session, any card and the last result in
    // memory, then removes the files (the main file last, so a failure can be tried again).
    deleteAll() {
      if (sess) endSession('early');
      displaced();
      if (card) { const id = card.id; card = null; askAt = 0; send('coach:clear', { id }); }
      let gone = false;
      try { gone = engine.memory.deleteAll() !== false; } catch (e) { log('delete_failed ' + ((e && e.code) || 'error')); gone = false; }
      if (!gone) bad('Not everything could be deleted. Try again in a moment.');
      stat('setup', { from: 'mynus', state: 'deleted' });
      changed();
      return { ok: true };
    },
    setOn(on) {
      if (typeof on !== 'boolean') bad('That change could not be read.');
      if (on && !switches().coach) bad(COPY.off);
      const r = engine.memory.setOn(on);
      if (r) { stat('setup', { from: 'mynus', state: on ? 'on' : 'off' }); if (!on) { if (sess) endSession('early'); displaced(); } }
      changed();
      return { ok: true };
    },
    askList() { try { store.update((dr) => { discovery.mark(dr, 'coach_start', 'interested', now()); }); } catch (_) { /* only a mark */ } return askList(undefined); },
    tips(on) { if (typeof on !== 'boolean') bad('That change could not be read.'); store.update((dr) => { dr.discovery.tipsOff = !on; }); changed(); return { ok: true }; },
    useful(id, answer, chip) { if (!['yes', 'no'].includes(answer)) bad('That answer could not be read.'); return { ok: useful(idOf(id), answer, chip) }; },
  };
  function applyThrowing(it) {
    const wasOn = isOn();
    const res = store.update((dr) => prefs.apply(dr, it, { now: now(), by: 'you', tz: tz() }));
    if (res && res.change) {
      const k = res.change.kind;
      if (k === 'coach_on' && !wasOn) stat('setup', { from: 'mynus', state: 'on' });
      if (k === 'coach_off') { stat('setup', { from: 'mynus', state: 'off' }); if (sess) endSession('early'); displaced(); }
      if (k === 'pause') { stat('setup', { from: 'mynus', state: 'paused' }); displaced(); }
      if (k === 'cues' && !Object.values(speaking().prefs.cues || {}).some(Boolean)) stat('setup', { from: 'mynus', state: 'offers_off' });
    }
    changed();
    return { changed: !!(res && res.change), undoId: res && res.change ? res.undoId : null };
  }

  return {
    boot, expire, presence, cue, displaced, invite, inviteGone, act, pcm, gates, takes, talkKey, interrupted, page,
    speaking: speaking_,
    // The person's own focus command took the guard, or gave the feeds back: the mark goes.
    guardTaken() { const had = trade.taken(); try { engine.session.giveBack(); } catch (_) { /* no trade */ } if (had && sess) pushSession(); return had; },
    // The maker's switch: `coach` ends a running session cleanly and frees the feeds; `coach_offers` takes an offer down.
    switched() { const sw = switches(); if (!sw.coach && sess) interrupted('switch'); if (!sw.coach_offers) displaced(); if (!sw.coach && card) { card = null; send('coach:clear', {}); } changed(); },
    esc() { return pressCancel(); },
    active: () => !!sess,
    recording: () => !!(sess && sess.phase === 'listening' && sess.mic),
    offerUp: () => !!offer,
    cardAt: () => (sess ? lastCardAt : askAt),
    blocksOthersUntil() { try { return engine.offer.blocksOthersUntil(); } catch (_) { return 0; } },
    inviteDue() { try { const s = speaking(); return switches().coach_offers && !s.on && !s.since; } catch (_) { return false; } },
    state: () => ({ session: sess ? { id: sess.id, phase: sess.phase, mic: sess.mic } : null, offer: offer ? { id: offer.id, cue: offer.cue, shown: !!offer.shownAt } : null, card: card ? card.kind : null }),
    COPY,
  };
}

module.exports = { createCoachHost, LENGTHS, CHIPS, CUES, PATCH_KEYS, COPY };
