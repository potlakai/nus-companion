'use strict';
// growth.json: the coach's one file, and the only way anything writes it.
//
// Every write in the app goes through update(fn). fn changes a draft copy of
// the state; then the draft is checked row by row, written to a fresh temp
// file and renamed over the real one, and the last-good copy is rewritten
// from the same draft. A change that throws, or a draft that fails the check,
// writes nothing: the file on disk stays exactly as it was.
//
// The last-good copy is rewritten after every successful update, so a delete
// or a correction can never come back from it.
//
// A file that cannot be read as this format (bad JSON, a newer version, a row
// that fails the check) is never overwritten: status() says 'unrecognised',
// update() throws, and read() serves the last-good copy if that one is whole
// (else a fresh state). deleteAll() still works, so nothing is ever trapped.
//
// Synchronous and not re-entrant: a nested update throws. One instance per
// process (the main process). That is what stops a preference change, a
// session write and a history line overwriting one another.
//
// Pure Node: the file path, the clock and fs are injected. Nothing here logs
// or throws the person's words; errors carry codes only.
const path = require('path');
const crypto = require('crypto');

const VERSION = 2;
const OFFER_DAYS = 90;
const DAY_MS = 86400000;

const FOCUS = ['point', 'shorter', 'steady', 'story'];
const MINUTES = [1, 3, 5, 10];
const TONES = ['gentle', 'plain', 'direct'];
const STARTS = ['manual', 'work', 'drift', 'morning'];
const HEARD = ['all', 'part', 'none'];
const QUALITY = ['ok', 'noisy', 'unknown'];
const SOURCES_FB = ['ai', 'local', 'none'];
const MET = ['yes', 'partly', 'no'];
const ENDS = ['done', 'early', 'cancel', 'interrupted', 'fail', 'crash'];
const FAILS = ['mic', 'speech', 'none'];
const CREDITS = ['full', 'partial', 'none'];
const WHY = ['generic', 'timing', 'relevance', 'misheard', 'technical', 'other'];
const NOTE_KINDS = ['goal', 'preference', 'difficulty', 'achievement', 'objective'];
// Version 2: several objectives, each with its own ladder, plan, baseline and notes.
const OBJECTIVE_KINDS = ['pitching', 'storytelling', 'public_speaking', 'interviews', 'conversation', 'ideas', 'professional', 'on_your_feet', 'custom'];
const OBJECTIVE_LABELS = Object.freeze({
  pitching: 'Pitching', storytelling: 'Storytelling', public_speaking: 'Public speaking', interviews: 'Interviews',
  conversation: 'Everyday conversation', ideas: 'Explaining ideas', professional: 'Work conversations',
  on_your_feet: 'Thinking on your feet', custom: 'Your own objective',
});
const OBJECTIVE_STATUS = ['active', 'paused', 'removed'];
const MAX_OBJECTIVES = 8;
const SHAPES = ['conversation', 'solo'];
// A fixed word list over the person's own words; anything else is custom.
const KIND_WORDS = [
  ['interviews', /\binterview/i],
  ['pitching', /\bpitch|\binvestor|fundrais|demo day|\bsales\b|\bsell(?:ing)?\b/i],
  ['storytelling', /\bstor(?:y|ies|ytelling)\b|anecdote/i],
  ['public_speaking', /public speaking|\btalks?\b|presentation|\bpresent(?:ing)?\b|\bspeech|\bstage\b|audience|keynote/i],
  ['on_your_feet', /on (?:my|your) feet|unexpected|impromptu|off the cuff|on the spot|quick thinking/i],
  ['conversation', /small talk|conversation|\bchat(?:ting)?\b|\bsocial\b|making friends|everyday/i],
  ['professional', /\bwork\b|meeting|manager|\bboss\b|negotiat|colleague|\bclient|feedback/i],
  ['ideas', /\bexplain|\bteach|\bideas?\b|concept/i],
];
function kindOf(text) {
  const t = String(text || '');
  for (const [kind, re] of KIND_WORDS) if (re.test(t)) return kind;
  return 'custom';
}
const freshLevel = () => ({ point: 1, shorter: 1, steady: 1, story: 1 });
function makeObjective({ id, kind, text = null, at = null, primary = false }) {
  const k = OBJECTIVE_KINDS.includes(kind) ? kind : 'custom';
  const words = typeof text === 'string' && text.trim() ? text.replace(/\s+/g, ' ').trim().slice(0, 200) : OBJECTIVE_LABELS[k];
  return { id, kind: k, text: words, status: 'active', pausedUntil: null, primary: Boolean(primary), since: at,
    focus: 'point', topic: null, level: freshLevel(), baseline: null };
}
const freshPlan = () => ({ next: null, revisit: [], reassessDue: null });
const NOTE_SOURCES = ['you', 'nus', 'measured'];
const NOTE_STATUS = ['active', 'corrected', 'stale', 'removed'];
const ANSWERS = ['start', 'later', 'not_today', 'ignored', 'displaced'];
const CUES = ['work', 'drift', 'morning'];
const CHANGE_KINDS = ['goal', 'focus', 'topic', 'minutes', 'cues', 'frequency', 'window', 'tone', 'pause', 'resume',
  'coach_on', 'coach_off', 'note_corrected', 'objective_met', 'reassess_due', 'tips',
  'objective_added', 'objective_removed', 'objective_paused', 'objective_resumed', 'objective_primary', 'objective_edited',
  'voice', 'caption'];   // round 2: Nus speaking in practice, and the heard-words line
// 'nus' is a change Nūs made by its own rule (a level met, the focus the
// baseline pointed at); 'nus_accepted' is one Nūs suggested and the person took.
const CHANGE_BY = ['you', 'nus_accepted', 'expiry', 'nus'];

function freshSkill() {
  return {
    on: false, since: null,
    // goal, focus, topic, level and baseline are a copy of the primary
    // objective, kept by the store (see syncMirror), for v1 readers.
    goal: null, focus: 'point', topic: null, level: freshLevel(), baseline: null,
    prefs: {
      minutes: 3,
      cues: { work: true, drift: true, morning: true },
      maxPerDay: 2, moreThanOne: false, window: null, pauseUntil: null, tone: 'plain',
      voice: true, caption: true,
    },
    objectives: [],
  };
}
function freshState() {
  return {
    v: VERSION,
    skills: { speaking: freshSkill() },
    sessions: [], notes: [],
    plan: {},                 // keyed by objective id
    offers: [], changes: [],
    discovery: { tipsOff: false, caps: {} },
    open: { session: null, trade: null },
  };
}

// ---- the row-by-row check ---------------------------------------------------

class Invalid extends Error { constructor(where) { super('growth state invalid at ' + where); this.code = 'GROWTH_INVALID'; this.where = where; } }
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isText = (v) => typeof v === 'string' && v.length > 0;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isDay = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);
const isHHMM = (v) => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const orNull = (test) => (v) => v === null || v === undefined || test(v);
const oneOf = (list) => (v) => list.includes(v);
const isBool = (v) => typeof v === 'boolean';

function need(ok, where) { if (!ok) throw new Invalid(where); }

function checkSkill(s, w) {
  need(isObj(s), w);
  need(isBool(s.on), w + '.on');
  need(orNull(isNum)(s.since), w + '.since');
  need(s.goal === null || (isObj(s.goal) && typeof s.goal.text === 'string' && orNull(isNum)(s.goal.at)), w + '.goal');
  need(oneOf(FOCUS)(s.focus), w + '.focus');
  need(orNull((v) => typeof v === 'string')(s.topic), w + '.topic');
  need(isObj(s.level), w + '.level');
  for (const f of FOCUS) need([1, 2, 3].includes(s.level[f]), w + '.level.' + f);
  need(orNull(isText)(s.baseline), w + '.baseline');
  const p = s.prefs;
  need(isObj(p), w + '.prefs');
  need(MINUTES.includes(p.minutes), w + '.prefs.minutes');
  need(isObj(p.cues) && CUES.every((c) => isBool(p.cues[c])), w + '.prefs.cues');
  need([1, 2].includes(p.maxPerDay), w + '.prefs.maxPerDay');
  need(isBool(p.moreThanOne), w + '.prefs.moreThanOne');
  need(p.window === null || (isObj(p.window) && orNull(isHHMM)(p.window.from) && orNull(isHHMM)(p.window.to)), w + '.prefs.window');
  need(orNull(isDay)(p.pauseUntil), w + '.prefs.pauseUntil');
  need(oneOf(TONES)(p.tone), w + '.prefs.tone');
  need(orNull(isBool)(p.voice) && orNull(isBool)(p.caption), w + '.prefs.voice');
  need(Array.isArray(s.objectives), w + '.objectives');
  const ids = new Set();
  s.objectives.forEach((o, i) => {
    const ww = w + '.objectives[' + i + ']';
    need(isObj(o) && isText(o.id) && !ids.has(o.id), ww + '.id');
    ids.add(o.id);
    need(oneOf(OBJECTIVE_KINDS)(o.kind), ww + '.kind');
    need(typeof o.text === 'string', ww + '.text');
    need(oneOf(OBJECTIVE_STATUS)(o.status), ww + '.status');
    need(orNull(isDay)(o.pausedUntil), ww + '.pausedUntil');
    need(isBool(o.primary), ww + '.primary');
    need(orNull(isNum)(o.since), ww + '.since');
    need(oneOf(FOCUS)(o.focus), ww + '.focus');
    need(orNull((v) => typeof v === 'string')(o.topic), ww + '.topic');
    need(isObj(o.level) && FOCUS.every((f) => [1, 2, 3].includes(o.level[f])), ww + '.level');
    need(orNull(isText)(o.baseline), ww + '.baseline');
  });
  const live = s.objectives.filter((o) => o.status !== 'removed');
  need(live.length <= MAX_OBJECTIVES, w + '.objectives.count');
  need(live.filter((o) => o.primary).length <= 1 && s.objectives.every((o) => !(o.primary && o.status === 'removed')), w + '.objectives.primary');
}
function checkMeasures(m, w) {
  need(isObj(m), w);
  for (const k of ['speakSec', 'pauses', 'pauseSec', 'longestPause', 'words', 'pace']) need(orNull(isNum)(m[k]), w + '.' + k);
  need(orNull(isNum)(m.fillers), w + '.fillers');
  need(oneOf(QUALITY)(m.quality), w + '.quality');
}
function checkFeedback(f, w) {
  need(isObj(f), w);
  need(oneOf(SOURCES_FB)(f.source), w + '.source');
  for (const k of ['well', 'evidence', 'try', 'tag']) need(orNull((v) => typeof v === 'string')(f[k]), w + '.' + k);
  need(orNull(oneOf(MET))(f.met), w + '.met');
  need(orNull(oneOf(MET))(f.applied), w + '.applied');
}
function checkRound(r, w) {
  need(isObj(r), w);
  need(isText(r.exercise), w + '.exercise');
  need(isText(r.kind), w + '.kind');
  need(orNull((v) => [1, 2, 3].includes(v))(r.level), w + '.level');
  need(typeof r.prompt === 'string', w + '.prompt');
  need(isBool(r.context), w + '.context');
  need(oneOf(HEARD)(r.heard), w + '.heard');
  checkMeasures(r.measures, w + '.measures');
  checkFeedback(r.feedback, w + '.feedback');
}
function checkSession(s, w) {
  need(isObj(s), w);
  need(isText(s.id), w + '.id');
  need(isText(s.skill), w + '.skill');
  need(isDay(s.day), w + '.day');
  need(isNum(s.at), w + '.at');
  need(isNum(s.tz), w + '.tz');
  need(oneOf(STARTS)(s.start), w + '.start');
  need(MINUTES.includes(s.plan), w + '.plan');
  need(Array.isArray(s.rounds), w + '.rounds');
  s.rounds.forEach((r, i) => checkRound(r, w + '.rounds[' + i + ']'));
  // end and credit are null only while the session is open.
  need(orNull(oneOf(ENDS))(s.end), w + '.end');
  need(orNull(oneOf(FAILS))(s.fail), w + '.fail');
  need(orNull(oneOf(CREDITS))(s.credit), w + '.credit');
  need((s.end === null || s.end === undefined) === (s.credit === null || s.credit === undefined), w + '.credit');
  need(orNull(oneOf(['yes', 'no']))(s.useful), w + '.useful');
  need(orNull(oneOf(WHY))(s.why), w + '.why');
  need(orNull((v) => typeof v === 'string')(s.cost), w + '.cost');
  need(orNull(isText)(s.objective), w + '.objective');
  need(orNull(oneOf(SHAPES))(s.shape), w + '.shape');
  need(orNull(isText)(s.scenario), w + '.scenario');
  need(orNull(isNum)(s.turns), w + '.turns');
  need(orNull(isObj)(s.diag), w + '.diag');
  if (isObj(s.diag)) for (const k of ['pieces', 'audioSec', 'replies', 'replyMsMax', 'fbMs']) need(orNull(isNum)(s.diag[k]), w + '.diag.' + k);
  if (isObj(s.diag)) need(orNull(oneOf(SOURCES_FB))(s.diag.fb), w + '.diag.fb');
}
function checkNote(n, w) {
  need(isObj(n), w);
  need(isText(n.id), w + '.id');
  need(oneOf(NOTE_KINDS)(n.kind), w + '.kind');
  need(typeof n.text === 'string', w + '.text');
  need(oneOf(NOTE_SOURCES)(n.source), w + '.source');
  need(Array.isArray(n.evidence) && n.evidence.every(isText), w + '.evidence');
  need(isNum(n.seen), w + '.seen');
  need(orNull(isNum)(n.first) && orNull(isNum)(n.last), w + '.first');
  need(oneOf(NOTE_STATUS)(n.status), w + '.status');
  need(orNull(isText)(n.objective), w + '.objective');
}
function checkPlan(p, w) {
  need(isObj(p), w);
  for (const [id, sp] of Object.entries(p)) {
    const ww = w + '.' + id;
    need(isObj(sp), ww);
    need(sp.next === null || (isObj(sp.next) && isText(sp.next.exercise)), ww + '.next');
    need(Array.isArray(sp.revisit) && sp.revisit.every((r) => isObj(r) && isText(r.exercise) && isDay(r.due)), ww + '.revisit');
    need(orNull(isDay)(sp.reassessDue), ww + '.reassessDue');
  }
}
function checkOffer(o, w) {
  need(isObj(o), w);
  need(isText(o.id) && isNum(o.at), w + '.id');
  need(isNum(o.hour) && o.hour >= 0 && o.hour <= 23, w + '.hour');
  need(oneOf(CUES)(o.cue), w + '.cue');
  need(MINUTES.includes(o.minutes), w + '.minutes');
  // null while the card is still up.
  need(orNull(oneOf(ANSWERS))(o.answer), w + '.answer');
  need(orNull(isNum)(o.upMs), w + '.upMs');
}
function checkChange(c, w) {
  need(isObj(c), w);
  need(isText(c.id) && isNum(c.at) && isDay(c.day), w + '.id');
  need(oneOf(CHANGE_KINDS)(c.kind), w + '.kind');
  need(oneOf(CHANGE_BY)(c.by), w + '.by');
  need(isBool(c.temp) && isBool(c.active) && isBool(c.major), w + '.flags');
  need(orNull(isDay)(c.until), w + '.until');
}
function checkDiscovery(d, w) {
  need(isObj(d) && isBool(d.tipsOff) && isObj(d.caps), w);
  for (const [id, c] of Object.entries(d.caps)) need(isObj(c) && (c.shown === undefined || Array.isArray(c.shown)), w + '.caps.' + id);
}
function validate(state) {
  need(isObj(state), 'root');
  need(state.v === VERSION, 'v');
  need(isObj(state.skills), 'skills');
  for (const [id, s] of Object.entries(state.skills)) checkSkill(s, 'skills.' + id);
  need(isObj(state.skills.speaking), 'skills.speaking');
  need(Array.isArray(state.sessions), 'sessions');
  state.sessions.forEach((s, i) => checkSession(s, 'sessions[' + i + ']'));
  const ids = new Set(state.sessions.map((s) => s.id));
  need(ids.size === state.sessions.length, 'sessions.unique');
  need(Array.isArray(state.notes), 'notes');
  state.notes.forEach((n, i) => checkNote(n, 'notes[' + i + ']'));
  checkPlan(state.plan, 'plan');
  need(Array.isArray(state.offers), 'offers');
  state.offers.forEach((o, i) => checkOffer(o, 'offers[' + i + ']'));
  need(Array.isArray(state.changes), 'changes');
  state.changes.forEach((c, i) => checkChange(c, 'changes[' + i + ']'));
  checkDiscovery(state.discovery, 'discovery');
  need(isObj(state.open), 'open');
  need(orNull(isText)(state.open.session), 'open.session');
  need(state.open.trade === null || state.open.trade === undefined || (isObj(state.open.trade) && isNum(state.open.trade.until)), 'open.trade');
  return state;
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}
const clone = (v) => JSON.parse(JSON.stringify(v));

// ---- version 1 to 2 ------------------------------------------------------------
// The one v1 goal becomes one primary objective; its focus, topic, level,
// baseline and plan move into it; every session and note gets its id. Nothing
// is dropped: rows keep every field they had.
const MIGRATED_ID = 'o1';
function migrate1(old) {
  const st = clone(old);
  const sp = st.skills && st.skills.speaking;
  if (!isObj(sp)) return st;
  const sessions = Array.isArray(st.sessions) ? st.sessions : [];
  const goalText = sp.goal && typeof sp.goal.text === 'string' && sp.goal.text.trim() ? sp.goal.text : null;
  sp.objectives = [];
  if (goalText || sessions.length) {
    const first = sessions.map((x) => x.at).filter(isNum).sort((a, b) => a - b)[0];
    const o = makeObjective({ id: MIGRATED_ID, kind: goalText ? kindOf(goalText) : 'custom', text: goalText || 'Speaking practice',
      at: (sp.goal && isNum(sp.goal.at) && sp.goal.at) || (isNum(sp.since) && sp.since) || first || null, primary: true });
    if (FOCUS.includes(sp.focus)) o.focus = sp.focus;
    o.topic = typeof sp.topic === 'string' ? sp.topic : null;
    if (isObj(sp.level)) for (const f of FOCUS) if ([1, 2, 3].includes(sp.level[f])) o.level[f] = sp.level[f];
    o.baseline = isText(sp.baseline) ? sp.baseline : null;
    sp.objectives.push(o);
    for (const x of sessions) {
      x.objective = MIGRATED_ID;
      if (!x.shape) x.shape = 'solo';
      if (!isNum(x.turns)) x.turns = Array.isArray(x.rounds) ? x.rounds.length : 0;
    }
    for (const n of Array.isArray(st.notes) ? st.notes : []) n.objective = MIGRATED_ID;
  }
  if (isObj(sp.prefs)) { if (!isBool(sp.prefs.voice)) sp.prefs.voice = true; if (!isBool(sp.prefs.caption)) sp.prefs.caption = true; }
  const oldPlan = st.plan && isObj(st.plan.speaking) ? st.plan.speaking : null;
  st.plan = {};
  if (sp.objectives.length) st.plan[MIGRATED_ID] = oldPlan || freshPlan();
  st.v = 2;
  syncMirror(st, null);
  return st;
}

// ---- the compatibility mirror ----------------------------------------------------
// skills.speaking.goal/focus/topic/level/baseline are a copy of the primary
// objective. A writer that still sets them (prefs.apply's goal, focus and topic
// sentences) changes the primary objective; then the copy is rewritten.
const MIRROR = ['goal', 'focus', 'topic', 'level', 'baseline'];
function primaryOf(sp) { return (sp && Array.isArray(sp.objectives) ? sp.objectives : []).find((o) => o.primary && o.status !== 'removed') || null; }
function mirrorFrom(o) {
  // The goal copy is the person's own words: null when the objective holds only its kind's label.
  return o ? { goal: o.text && o.text !== OBJECTIVE_LABELS[o.kind] ? { text: o.text, at: isNum(o.since) ? o.since : null } : null, focus: o.focus, topic: o.topic == null ? null : o.topic, level: { ...o.level }, baseline: o.baseline || null }
    : { goal: null, focus: 'point', topic: null, level: freshLevel(), baseline: null };
}
const snapshot = (sp) => (isObj(sp) ? JSON.stringify(MIRROR.map((k) => (sp[k] === undefined ? null : sp[k]))) : null);
function syncMirror(state, before, at = null) {
  const sp = state && state.skills && state.skills.speaking;
  if (!isObj(sp) || !Array.isArray(sp.objectives)) return;
  if (before) {
    const was = JSON.parse(before);
    const changed = MIRROR.filter((k, i) => JSON.stringify(sp[k] === undefined ? null : sp[k]) !== JSON.stringify(was[i]));
    let o = primaryOf(sp);
    if (!o && changed.includes('goal') && sp.goal && isText(sp.goal.text)) {
      const ids = new Set(sp.objectives.map((x) => x.id));
      let n = sp.objectives.length + 1, id;
      do { id = 'o' + n++; } while (ids.has(id));
      o = makeObjective({ id, kind: kindOf(sp.goal.text), text: sp.goal.text, at: isNum(sp.goal.at) ? sp.goal.at : at, primary: true });
      sp.objectives.push(o);
      if (isObj(state.plan) && !state.plan[id]) state.plan[id] = freshPlan();
    } else if (o) {
      for (const k of changed) {
        if (k === 'goal') o.text = sp.goal && typeof sp.goal.text === 'string' && sp.goal.text.trim() ? sp.goal.text : OBJECTIVE_LABELS[o.kind];
        else if (k === 'focus') { if (FOCUS.includes(sp.focus)) o.focus = sp.focus; }
        else if (k === 'level') { if (isObj(sp.level)) for (const f of FOCUS) if ([1, 2, 3].includes(sp.level[f])) o.level[f] = sp.level[f]; }
        else if (k === 'topic') o.topic = typeof sp.topic === 'string' && sp.topic ? sp.topic : null;
        else if (k === 'baseline') o.baseline = isText(sp.baseline) ? sp.baseline : null;
      }
    }
  }
  Object.assign(sp, mirrorFrom(primaryOf(sp)));
}

// ---- the store ----------------------------------------------------------------

// upgrade: { [oldVersion]: (state) => stateOfNextVersion }. A file at an older
// version is brought forward step by step on read and checked as the current
// version; the file itself is rewritten only by the next update. A file at a
// version with no path forward (a newer one, or a gap) is 'unrecognised'.
function createGrowthStore({ file, now = () => Date.now(), fs = require('fs'), upgrade: extra = {}, log = () => {} } = {}) {
  if (!isText(file)) throw Error('growth store: expected a file path');
  const upgrade = { 1: migrate1, ...extra };
  const lastGood = file.replace(/\.json$/i, '') + '.last-good.json';
  // The older file as it was, kept once before it is written forward (deleteAll removes it).
  const v1Copy = file.replace(/\.json$/i, '') + '.before-upgrade.json';
  let busy = false;

  // { state, ok } where ok is false for a file that is there but not this format.
  function load(target) {
    let text;
    try { text = fs.readFileSync(target, 'utf8'); } catch (error) {
      if (error.code === 'ENOENT') return { state: null, ok: true, missing: true };
      throw error;
    }
    let state;
    try { state = JSON.parse(text); } catch (_) { return { state: null, ok: false }; }
    const fromV = isObj(state) ? state.v : null;
    try {
      let guard = 0;
      while (isObj(state) && isNum(state.v) && state.v !== VERSION && typeof upgrade[state.v] === 'function' && guard++ < 50) {
        state = upgrade[state.v](state);
      }
      return { state: validate(state), ok: true, fromV, text };
    } catch (_) {
      return { state: null, ok: false };
    }
  }
  function current() {
    const main = load(file);
    if (main.ok && main.state) {
      // An older file, brought forward: written forward once (and the
      // last-good copy with it), after keeping the old file as it was.
      if (main.fromV !== VERSION) {
        try {
          try { fs.writeFileSync(v1Copy, main.text, { flag: 'wx', mode: 0o600 }); } catch (e) { if (e.code !== 'EEXIST') throw e; }
          if (busy) return { state: main.state, ok: true };   // update() writes it forward itself
          writeWhole(file, main.state);
          try { writeWhole(lastGood, main.state); } catch (_) { try { fs.unlinkSync(lastGood); } catch (_e) { /* gone or stuck */ } }
        } catch (error) { log('growth upgrade not written: ' + (error.code || 'error')); }
      }
      return { state: main.state, ok: true };
    }
    // Main missing or not recognised: the last-good copy, if whole, is what
    // the person sees. A missing main file is a normal first run.
    const backup = load(lastGood);
    const fallback = backup.ok && backup.state ? backup.state : freshState();
    return { state: fallback, ok: main.ok };
  }

  // A temp file in the same folder, then a rename. The temp name is new each
  // time so a stale one from a crash is never written into.
  function writeWhole(target, state) {
    fs.mkdirSync(path.dirname(target), { recursive: true });
    const temporary = target + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
    try {
      fs.writeFileSync(temporary, JSON.stringify(state, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      fs.renameSync(temporary, target);
    } finally {
      try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') log('growth temp left: ' + error.code); }
    }
  }

  function prune(state) {
    const cut = now() - OFFER_DAYS * DAY_MS;
    state.offers = state.offers.filter((o) => !isNum(o.at) || o.at >= cut);
  }

  function read() {
    return deepFreeze(current().state);
  }

  function update(fn) {
    if (typeof fn !== 'function') throw Error('growth store: update needs a function');
    if (busy) { const e = Error('growth store: nested update'); e.code = 'GROWTH_NESTED'; throw e; }
    busy = true;
    try {
      const { state, ok } = current();
      if (!ok) { const e = Error('growth store: file not recognised, left as it is'); e.code = 'GROWTH_UNRECOGNISED'; throw e; }
      const draft = clone(state);
      const before = snapshot(draft.skills && draft.skills.speaking);
      const result = fn(draft);
      if (result && typeof result.then === 'function') { const e = Error('growth store: update must be synchronous'); e.code = 'GROWTH_ASYNC'; throw e; }
      if (Array.isArray(draft.offers)) prune(draft);
      syncMirror(draft, before, now());
      validate(draft);
      writeWhole(file, draft);
      // The older file kept from the upgrade is the way back only until the
      // person deletes something: after that it would still hold what they
      // took out, so it goes in the same step.
      if (hasUpgradeCopy() && deletes(state, draft)) dropUpgradeCopy();
      // The main file holds the change now. If the copy cannot be rewritten,
      // remove it: an old copy could bring deleted data back, a missing one
      // cannot. The update still counts as saved.
      try { writeWhole(lastGood, draft); } catch (error) {
        log('growth last-good not written: ' + (error.code || 'error'));
        try { fs.unlinkSync(lastGood); } catch (e2) { if (e2.code !== 'ENOENT') log('growth last-good not removed: ' + (e2.code || 'error')); }
      }
      return result;
    } finally {
      busy = false;
    }
  }

  function hasUpgradeCopy() {
    try { fs.statSync(v1Copy); return true; } catch (_) { return false; }
  }
  // Removes the kept older file (a missing one is fine). -> true when it is gone.
  function dropUpgradeCopy() {
    try { fs.unlinkSync(v1Copy); return true; } catch (error) {
      if (error.code === 'ENOENT') return true;
      log('growth upgrade copy not removed: ' + (error.code || 'error'));
      return false;
    }
  }

  function exportAll() {
    return { format: 'nus-growth', v: VERSION, exportedAt: now(), data: clone(current().state) };
  }

  function deleteAll() {
    if (busy) { const e = Error('growth store: deleteAll inside update'); e.code = 'GROWTH_NESTED'; throw e; }
    // Temp files and the last-good copy first, the main file last: if any
    // step fails, the main file is still there, nothing is served from the
    // copy as if it were a first run, and the person can simply try again.
    const gone = (target) => { try { fs.unlinkSync(target); } catch (error) { if (error.code !== 'ENOENT') throw error; } };
    const dir = path.dirname(file);
    let names = [];
    try { names = fs.readdirSync(dir); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const bases = [path.basename(file), path.basename(lastGood), path.basename(v1Copy)];
    for (const name of names) {
      if (bases.some((b) => name.startsWith(b + '.')) && name.endsWith('.tmp')) gone(path.join(dir, name));
    }
    gone(v1Copy);
    gone(lastGood);
    gone(file);
    return true;
  }

  function status() {
    return load(file).ok ? { ok: true } : { ok: false, reason: 'unrecognised' };
  }

  return { read, update, exportAll, deleteAll, dropUpgradeCopy, status, file, lastGood, upgradeCopy: v1Copy };
}

// True when an update took something out: a session, note or objective gone,
// a note marked not right, an objective removed, or words blanked in place
// (every deletion path writes the word "removed" where the words were).
function deletes(before, after) {
  const ids = (list) => new Set((Array.isArray(list) ? list : []).map((x) => x && x.id));
  const lost = (a, b) => { const kept = ids(b); for (const id of ids(a)) if (!kept.has(id)) return true; return false; };
  const sp = (st) => (st && st.skills && st.skills.speaking) || {};
  if (lost(before.sessions, after.sessions) || lost(before.notes, after.notes) || lost(sp(before).objectives, sp(after).objectives)) return true;
  const count = (st, word) => (JSON.stringify(st).match(new RegExp('"' + word + '"', 'g')) || []).length;
  return count(after, 'removed') > count(before, 'removed') || count(after, 'corrected') > count(before, 'corrected')
    || (sp(before).topic && !sp(after).topic) || (sp(before).goal && !sp(after).goal);
}

module.exports = {
  createGrowthStore, freshState, freshSkill, validate, deepFreeze,
  VERSION, OFFER_DAYS, FOCUS, MINUTES, TONES, STARTS, ENDS, CREDITS, WHY, CUES, ANSWERS,
  CHANGE_KINDS, CHANGE_BY, NOTE_KINDS, NOTE_SOURCES, NOTE_STATUS, QUALITY,
  OBJECTIVE_KINDS, OBJECTIVE_LABELS, OBJECTIVE_STATUS, MAX_OBJECTIVES, SHAPES,
  kindOf, makeObjective, freshPlan, freshLevel, primaryOf, migrate1, syncMirror,
};
