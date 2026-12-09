'use strict';
// The growth engine: when to offer practice, several objectives and which to
// practise today, the practice itself as a back-and-forth (or a solo turn)
// from start to its one final write, credit, notes, the views for My growth,
// and the memory controls.
//
// No Electron, no model call, no mic, no clock of its own. The host feeds it
// facts (a cue fired, a turn's measures and words, the model's reply) and does
// what it says (show this card, send this request, speak this line, free the
// feeds).
//
// Every write goes through store.update. prefs.js, changes.js and discovery.js
// (coach-prefs) are injected; without them the engine still works and its own
// tests run.
//
// Words: the conversation so far (the person's words and Nūs's lines) lives in
// memory for the length of the session, goes into the model requests, and is
// dropped at the end. Only counts, the set question of each step and one short
// quote the model returns (checked against the person's words) are kept. Lines
// the model wrote in role are never stored. Pasted material goes into the
// requests only and is never stored.
const crypto = require('crypto');
const speaking = require('./skills/speaking');
const scenarios = require('./skills/scenarios');
const { capsReader } = require('./capabilities');
const { freshSkill, MINUTES, CUES, OBJECTIVE_KINDS, OBJECTIVE_LABELS, MAX_OBJECTIVES, makeObjective, freshPlan, kindOf } = require('./store');

const MIN = 60000;
const DAY_MS = 86400000;
const BUDGET = 2;                  // shown offers a day, all cues and all objectives together
const COACH_GAP_MS = 45 * MIN;     // between two coach offers (and the Later retry)
const OTHER_GAP_MS = 20 * MIN;     // from any other nudge, both ways
const IGNORE_MS = 45000;           // untouched this long with the person there = ignored
const DISPLACED_COSTS_MS = 10000;  // a displaced offer costs budget only from here
const WORK_MIN = 120;              // active minutes before the long-stretch cue
const PARTIAL_SEC = 30;            // spoken seconds for partial credit
const ROUND_SPOKE_SEC = 5;         // a turn with less speech than this is not a practised turn
const STALE_CARD_MS = 2 * MIN;     // an offer row unanswered this long was displaced
const MAX_WORDS_PER_SEC = 4.5;     // faster than this, the transcript ran away (Whisper repeats)
const FEEDBACK_WAIT_MS = 8000;
const REPLY_WAIT_MS = 6000;
const CANCEL_WAIT_MS = 3000;       // Cancel during the feedback wait waits this long for it
const LAST_TURN_MS = 35000;        // under this left, the next reply is the feedback
const TURN_RULES = Object.freeze({ minSpeechSec: 1.5, quietSec: 2.2, capSec: 90, hintSec: 12, nothingSec: 40 });
// A turn that is one longer piece of speaking (a solo scene's first turn) waits longer on a pause:
// people stop to think in the middle of a minute of talking.
const SOLO_RULES = Object.freeze({ ...TURN_RULES, quietSec: 4 });
const STALE_SESSIONS = 3;
const STALE_DAYS = 30;
const RECURRING_OF = 4;
const REVISIT_STEPS = [1, 3, 7];   // days after the note was seen, then after each revisit
const REASSESS_DAYS = 7;
const MAJOR = new Set(['goal', 'focus', 'pause', 'resume', 'cues', 'coach_on', 'coach_off', 'objective_met',
  'objective_added', 'objective_removed', 'objective_paused', 'objective_resumed', 'objective_primary']);
const NUMBER_WORDS = { 1: 'One minute', 3: 'Three minutes', 5: 'Five minutes', 10: 'Ten minutes' };
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const ORDINAL = { 1: 'First', 5: 'Fifth', 10: 'Tenth', 25: 'Twenty-fifth', 50: 'Fiftieth' };

const pad = (n) => String(n).padStart(2, '0');
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n, 12)).toISOString().slice(0, 10);
}
function dayWords(day) {
  const [y, m, d] = day.split('-').map(Number);
  return WEEKDAYS[new Date(Date.UTC(y, m - 1, d, 12)).getUTCDay()] + ', ' + MONTHS[m - 1] + ' ' + d;
}
function daysBetween(a, b) {
  const [y1, m1, d1] = a.split('-').map(Number), [y2, m2, d2] = b.split('-').map(Number);
  return Math.round((Date.UTC(y2, m2 - 1, d2) - Date.UTC(y1, m1 - 1, d1)) / DAY_MS);
}
const credited = (s) => s.credit === 'full' || s.credit === 'partial';
const ended = (s) => s.end !== null && s.end !== undefined;
const spokenSec = (s) => (s.rounds || []).reduce((a, r) => a + ((r.measures && r.measures.speakSec) || 0), 0);
const EMPTY_FEEDBACK = () => ({ source: 'none', well: null, evidence: null, try: null, met: null, applied: null, tag: null });
const EMPTY_DIAG = () => ({ pieces: 0, audioSec: 0, replies: 0, replyMsMax: null, fb: null, fbMs: null });
const num = (v) => (Number.isFinite(v) ? v : 0);

// The speech model sometimes returns a short sentence repeated until its token
// limit. A sentence said back to back counts once, and a text that is one
// phrase of 3+ words said 3+ times is that phrase once.
function collapseRepeats(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (!t) return t;
  const norm = (x) => x.toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, '').replace(/\s+/g, ' ').trim();
  const kept = [];
  for (const part of t.split(/(?<=[.!?])\s+/)) {
    if (kept.length && norm(part) && norm(part) === norm(kept[kept.length - 1])) continue;
    kept.push(part);
  }
  const out = kept.join(' ');
  const toks = out.split(' ');
  const nt = toks.map(norm);
  for (let n = 3; n * 3 <= nt.length; n++) {
    let same = true;
    for (let i = n; i < nt.length && same; i++) if (nt[i] !== nt[i % n]) same = false;
    if (same) return toks.slice(0, n).join(' ');
  }
  return out;
}
const escapeRe = (x) => String(x).replace(/[.*+?^${}()|[\]\\]/g, (c) => '\\' + c);

function createEngine({
  store, now = () => Date.now(), tz, caps = {}, skills = { speaking },
  prefs = null, discovery = null, changes = null, flags = {},
  newId = () => crypto.randomBytes(8).toString('hex'),
} = {}) {
  if (!store || typeof store.update !== 'function') throw Error('engine: needs the growth store');
  const capsNow = capsReader(caps);
  const skill = skills.speaking || speaking;
  const offset = () => {
    const v = typeof tz === 'function' ? tz() : tz;
    return typeof v === 'number' && Number.isFinite(v) ? v : -new Date(now()).getTimezoneOffset();
  };
  // The local day, hour and HH:MM for a moment, in the zone given (default: now's).
  function local(ms = now(), off = offset()) {
    const d = new Date(ms + off * MIN);
    const hour = d.getUTCHours();
    return { day: d.toISOString().slice(0, 10), hour, hhmm: pad(hour) + ':' + pad(d.getUTCMinutes()) };
  }
  const flag = (name) => (typeof flags === 'function' ? flags()[name] : flags[name]);

  // ---- helpers over a state -------------------------------------------------------
  const sk = (state) => state.skills.speaking;
  const objs = (state) => sk(state).objectives || [];
  const objById = (state, id) => objs(state).find((o) => o.id === id) || null;
  const primaryOf = (state) => objs(state).find((o) => o.primary && o.status !== 'removed') || null;
  const labelOf = (o) => (!o ? 'Practice' : o.kind === 'custom' ? o.text : OBJECTIVE_LABELS[o.kind]);
  const shortLabel = (o) => { const l = labelOf(o); return l.length > 40 ? l.slice(0, 39).replace(/\s+\S*$/, '') + '…' : l; };
  // Active today: active, or paused with its end day come.
  const activeOn = (o, day) => o.status === 'active' || (o.status === 'paused' && isDay(o.pausedUntil) && day >= o.pausedUntil);
  const endedSessions = (state) => state.sessions.filter((s) => s.skill === skill.id && ended(s)).sort((a, b) => a.at - b.at);
  const creditedSessions = (state) => endedSessions(state).filter(credited);
  const sessionsOf = (state, oid) => endedSessions(state).filter((s) => s.objective === oid);
  const planOf = (d, oid) => { if (!d.plan[oid]) d.plan[oid] = freshPlan(); return d.plan[oid]; };
  const offerDay = (o) => o.day || local(o.at).day;
  const costs = (o) => !(o.answer === 'displaced' && (o.upMs || 0) < DISPLACED_COSTS_MS);
  function inWindow(w, hhmm) {
    if (!w || (!w.from && !w.to)) return true;
    if (w.from && w.to) return w.from <= w.to ? hhmm >= w.from && hhmm < w.to : hhmm >= w.from || hhmm < w.to;
    return w.from ? hhmm >= w.from : hhmm < w.to;
  }
  function pausedOn(state, day) {
    const p = sk(state).prefs;
    return Boolean(p.pauseUntil && day < p.pauseUntil);
  }
  function sceneLine(o, scene) {
    if (!scene) return labelOf(o);
    if (/_baseline$/.test(scene.id)) return labelOf(o) + ': your starting point, 60 seconds';
    return labelOf(o) + ', with ' + scene.role;
  }
  function addChange(d, { kind, from = null, to = null, by = 'you', temp = false, until = null, active = true, session = null, area = null, objective = null, label = null }) {
    let line;
    if (changes && typeof changes.add === 'function' && (!changes.KINDS || changes.KINDS.includes(kind))) {
      line = changes.add(d, { at: now(), day: local().day, kind, from, to, by, temp, until, active });
    } else {
      const at = now();
      const ids = new Set(d.changes.map((l) => l.id));
      let n = d.changes.length, id;
      do { id = 'c' + at.toString(36) + '-' + n++; } while (ids.has(id));
      line = { id, at, day: local(at).day, kind, from, to, by, temp, until, active, major: MAJOR.has(kind) };
      d.changes.push(line);
    }
    if (session) line.session = session;
    if (area) line.area = area;
    if (objective) line.objective = objective;
    if (label) line.label = label;
    return line;
  }
  function scrubText(d, text) {
    if (!text) return;
    if (changes && typeof changes.scrub === 'function') changes.scrub(d, text);
    const needle = String(text).toLowerCase().replace(/\s+/g, ' ').trim();
    for (const l of d.changes) for (const f of ['from', 'to', 'label']) {
      if (typeof l[f] === 'string' && l[f] !== 'removed' && l[f].toLowerCase().replace(/\s+/g, ' ').includes(needle)) l[f] = 'removed';
    }
  }
  // Every line of these kinds loses its from and to (an earlier goal included).
  function scrubKind(d, kinds) {
    if (changes && typeof changes.scrubKind === 'function') { changes.scrubKind(d, kinds); return; }
    for (const l of d.changes) {
      if (!kinds.includes(l.kind)) continue;
      for (const f of ['from', 'to']) if (l[f] !== null && l[f] !== undefined) l[f] = 'removed';
    }
  }
  // Stored set questions were built from the goal or topic ("Explain your
  // startup to..."): their phrase becomes the fallback phrase.
  const FALLBACK_PHRASE = skill.topicPhrase({});
  function rewritePrompts(d, oid, texts) {
    const swaps = new Set();
    for (const { kind, text } of texts) {
      const phrase = skill.topicPhrase(kind === 'goal' ? { goal: { text } } : { topic: text });
      if (phrase && phrase !== FALLBACK_PHRASE) swaps.add(phrase);
      swaps.add(text); swaps.add(skill.toYou(text));
    }
    const list = [...swaps].filter((x) => x && x.length >= 2).sort((a, b) => b.length - a.length);
    for (const sess of d.sessions) {
      if (oid && sess.objective && sess.objective !== oid) continue;
      for (const r of sess.rounds || []) {
        if (typeof r.prompt !== 'string') continue;
        let out = r.prompt;
        for (const w of list) out = out.replace(new RegExp(escapeRe(w), 'gi'), FALLBACK_PHRASE);
        r.prompt = out;
      }
    }
  }
  // Ends a pause whose day has come and any temporary change whose end has
  // come (prefs.expire is idempotent). Tried on a copy first, so the file is
  // written only when something actually ends, not on every tick. An
  // objective paused until a day that has come is set active again.
  function maybeExpire() {
    const st = store.read();
    const today = local().day;
    const resumeDue = objs(st).some((o) => o.status === 'paused' && isDay(o.pausedUntil) && o.pausedUntil <= today);
    let prefsDue = false;
    if (prefs && typeof prefs.expire === 'function') {
      const before = JSON.stringify(st);
      const trial = JSON.parse(before);
      try { prefs.expire(trial, now(), { tz: offset() }); prefsDue = JSON.stringify(trial) !== before; } catch (_) { prefsDue = false; }
    }
    if (!resumeDue && !prefsDue) return;
    store.update((d) => {
      if (prefsDue) prefs.expire(d, now(), { tz: offset() });
      for (const o of objs(d)) {
        if (o.status !== 'paused' || !isDay(o.pausedUntil) || o.pausedUntil > today) continue;
        const from = snap(o);
        o.status = 'active'; o.pausedUntil = null;
        settleLines(d, ['objective_paused', 'objective_resumed'], o.id);
        addChange(d, { kind: 'objective_resumed', from, to: snap(o), by: 'expiry', objective: o.id, label: labelOf(o) });
      }
    });
  }
  function tipFor(state, moment, extra = {}) {
    if (!discovery || typeof discovery.pick !== 'function') return null;
    const day = local().day;
    try {
      return discovery.pick(state, moment, {
        caps: capsNow(), flags: typeof flags === 'function' ? flags() : flags, now: now(),
        declinedToday: state.offers.some((o) => offerDay(o) === day && o.answer === 'not_today'),
        paused: pausedOn(state, day), tz: offset(), ...extra,
      }) || null;
    } catch (_) { return null; }
  }
  function markTip(d, tip) {
    if (tip && discovery && typeof discovery.mark === 'function' && tip.capId) discovery.mark(d, tip.capId, 'shown', now());
  }

  // ---- objectives -----------------------------------------------------------------------
  function objectiveRowRaw(o, state) {
    return { id: o.id, kind: o.kind, label: labelOf(o), text: o.text, status: o.status, pausedUntil: o.pausedUntil || null,
      primary: Boolean(o.primary), focus: o.focus, level: o.level[o.focus], since: o.since };
  }
  function list() {
    const st = store.read();
    const rank = (o) => (o.status === 'removed' ? 2 : o.status === 'paused' ? 1 : 0);
    return objs(st).slice().sort((a, b) => rank(a) - rank(b) || (b.primary - a.primary)).map((o) => objectiveRowRaw(o, st));
  }
  // A copy of an objective as a change line holds it (the same shape the
  // spoken changes write), so Change back works the same for both.
  const snap = (o) => (o ? { id: o.id, kind: o.kind, label: labelOf(o), text: o.text == null ? null : o.text, status: o.status, pausedUntil: o.pausedUntil || null, primary: Boolean(o.primary) } : null);
  const lineIsAbout = (l, id) => l.objective === id || [l.from, l.to].some((v) => v && typeof v === 'object' && v.id === id);
  // A newer change of these kinds makes the older ones about the same objective no longer current.
  function settleLines(d, kinds, id) {
    for (const l of d.changes) if (l.active && kinds.includes(l.kind) && lineIsAbout(l, id)) l.active = false;
  }
  const OBJ_LINE_KINDS = ['objective_added', 'objective_removed', 'objective_paused', 'objective_resumed', 'objective_primary', 'objective_edited'];
  // Takes an objective's own words out of every change line about it, in both
  // shapes: lines whose from and to are copies of it, and older lines whose
  // from, to and label are plain names. Returns every text it ever had, for
  // the callers to clear elsewhere too. A kind's own label is not personal.
  function blankObjectiveWords(d, o, more = []) {
    const custom = o.kind === 'custom';
    const labels = new Set(Object.values(OBJECTIVE_LABELS));
    const own = new Set();
    const keep = (x) => { if (typeof x === 'string' && x.trim() && x !== 'removed' && !labels.has(x) && !isDay(x)) own.add(x); };
    keep(o.text); more.forEach(keep);
    for (const l of d.changes) {
      if (!lineIsAbout(l, o.id)) continue;
      for (const f of ['from', 'to']) {
        const v = l[f];
        if (v && typeof v === 'object') { if (v.id === o.id) { keep(v.text); if (custom) keep(v.label); } }
        else if (l.kind === 'objective_edited' || l.kind === 'goal' || (custom && l.kind !== 'objective_primary') || (custom && f === 'to')) keep(v);
      }
      if (custom) keep(l.label);
    }
    for (const l of d.changes) {
      if (!lineIsAbout(l, o.id)) continue;
      for (const f of ['from', 'to']) {
        const v = l[f];
        if (v && typeof v === 'object') {
          if (v.id !== o.id) continue;
          if (own.has(v.text) || (custom && v.text != null)) v.text = 'removed';
          if (custom || own.has(v.label)) v.label = 'removed';
        } else if (own.has(v)) l[f] = 'removed';
      }
      if (own.has(l.label) || (custom && typeof l.label === 'string')) l.label = 'removed';
    }
    for (const text of own) scrubText(d, text);
    return [...own];
  }
  // The next objective to be primary after `gone` stops being one.
  function promoteNext(d, goneId) {
    const next = objs(d).find((o) => o.id !== goneId && o.status === 'active') || objs(d).find((o) => o.id !== goneId && o.status === 'paused');
    if (next) next.primary = true;
    return next;
  }
  function add({ kind, text = null } = {}) {
    const k = OBJECTIVE_KINDS.includes(kind) ? kind : null;
    const words = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    if (!k || (k === 'custom' && !words)) return { ok: false, reason: 'kind' };
    return store.update((d) => {
      const live = objs(d).filter((o) => o.status !== 'removed');
      const same = live.find((o) => o.kind === k && (k !== 'custom' || o.text.toLowerCase() === words.toLowerCase()));
      if (same) return { ok: false, reason: 'exists', id: same.id };
      if (live.length >= MAX_OBJECTIVES) return { ok: false, reason: 'limit' };
      const id = 'o' + newId();
      const o = makeObjective({ id, kind: k, text: words || null, at: now(), primary: !live.some((x) => x.primary) });
      sk(d).objectives.push(o);
      planOf(d, id);
      addChange(d, { kind: 'objective_added', from: null, to: snap(o), objective: id, label: labelOf(o) });
      return { ok: true, id };
    });
  }
  function edit(id, { text = null, kind = null } = {}) {
    return store.update((d) => {
      const o = objById(d, id);
      if (!o || o.status === 'removed') return false;
      const words = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, 200) : null;
      const k = OBJECTIVE_KINDS.includes(kind) ? kind : o.kind;
      const oldKind = o.kind, before = snap(o);
      if ((!words || words === o.text) && k === o.kind) return false;
      if (k === 'custom' && !words && o.text === OBJECTIVE_LABELS[oldKind]) return false;
      o.kind = k;
      if (words) o.text = words;
      else if (o.text === OBJECTIVE_LABELS[oldKind]) o.text = OBJECTIVE_LABELS[k];
      // Editing keeps the old words in the history (the person can see how it changed).
      addChange(d, { kind: 'objective_edited', from: before, to: snap(o), objective: id, label: labelOf(o) });
      return true;
    });
  }
  function setPrimary(id) {
    return store.update((d) => {
      const o = objById(d, id);
      if (!o || o.status === 'removed' || o.primary) return false;
      const was = primaryOf(d);
      const from = snap(was);
      for (const x of objs(d)) x.primary = false;
      o.primary = true;
      settleLines(d, ['objective_primary'], was ? was.id : id);
      addChange(d, { kind: 'objective_primary', from, to: snap(o), objective: id, label: labelOf(o) });
      return true;
    });
  }
  function pauseObjective(id, until = null) {
    return store.update((d) => {
      const o = objById(d, id);
      if (!o || o.status === 'removed') return false;
      const day = isDay(until) && until > local().day ? until : null;
      if (o.status === 'paused' && o.pausedUntil === day) return false;
      const from = snap(o);
      o.status = 'paused'; o.pausedUntil = day;
      settleLines(d, ['objective_paused', 'objective_resumed'], id);
      addChange(d, { kind: 'objective_paused', from, to: snap(o), temp: Boolean(day), until: day, objective: id, label: labelOf(o) });
      return true;
    });
  }
  function resumeObjective(id) {
    return store.update((d) => {
      const o = objById(d, id);
      if (!o || o.status !== 'paused') return false;
      const from = snap(o);
      o.status = 'active'; o.pausedUntil = null;
      settleLines(d, ['objective_paused', 'objective_resumed'], id);
      addChange(d, { kind: 'objective_resumed', from, to: snap(o), objective: id, label: labelOf(o) });
      return true;
    });
  }
  // Its sessions stay (shown as a removed objective until deleted). The
  // person's own words for it go, in the same write: its name (and every
  // earlier name), its topic, every change line about it and the stored set
  // questions that named it. A kind's own label stays.
  function remove(id) {
    if (run && run.objective === id) return false;
    return store.update((d) => {
      const o = objById(d, id);
      if (!o || o.status === 'removed') return false;
      const wasPrimary = o.primary;
      const topic = o.topic;
      const before = snap(o);
      o.status = 'removed'; o.primary = false; o.pausedUntil = null;
      const next = wasPrimary ? promoteNext(d, id) : null;
      d.plan[id] = { ...planOf(d, id), revisit: [], next: null, reassessDue: null };
      settleLines(d, OBJ_LINE_KINDS, id);
      const own = blankObjectiveWords(d, o, topic ? [topic] : []);
      o.text = OBJECTIVE_LABELS[o.kind];
      o.topic = null;
      if (topic) scrubText(d, topic);
      rewritePrompts(d, id, [...own.map((text) => ({ kind: 'goal', text })), ...(topic ? [{ kind: 'topic', text: topic }] : [])]);
      const from = { ...before, label: o.kind === 'custom' ? 'removed' : before.label, text: o.kind === 'custom' ? 'removed' : o.text };
      addChange(d, { kind: 'objective_removed', from, to: { ...snap(o), label: o.kind === 'custom' ? 'removed' : labelOf(o), newPrimary: next ? next.id : null }, objective: id, label: o.kind === 'custom' ? 'removed' : labelOf(o) });
      return true;
    });
  }

  // "What should I practise today?" from stored facts only.
  function recommendFrom(st) {
    const me = sk(st);
    if (!me.on) return null;
    const today = local().day;
    const active = objs(st).filter((o) => activeOn(o, today));
    if (!active.length) return null;
    const lastDay = (o) => { const s = sessionsOf(st, o.id).filter(credited).pop(); return s ? s.day : null; };
    const prim = active.find((o) => o.primary);
    let pick = prim && lastDay(prim) !== today ? prim : null;
    if (!pick) pick = active.slice().sort((a, b) => (lastDay(a) || '') < (lastDay(b) || '') ? -1 : (lastDay(a) || '') > (lastDay(b) || '') ? 1 : (b.primary - a.primary))[0];
    const p = scenarios.pick({ objective: pick, sessions: sessionsOf(st, pick.id), plan: st.plan[pick.id], notes: st.notes.filter((n) => n.objective === pick.id), today });
    const last = lastDay(pick);
    const tryLine = lastTryOf(st, pick.id);
    let why;
    if (!last && !pick.baseline) why = 'Your first session sets your starting point.';
    else if (!last) why = 'You have not practised ' + labelOf(pick) + ' yet.';
    else if (pick === prim && tryLine) why = 'Last time the thing to try was: ' + tryLine.replace(/^[A-Z]/, (c) => c.toLowerCase());
    else {
      const gap = daysBetween(last, today);
      why = gap === 0 ? 'You practised ' + labelOf(pick) + ' earlier today.' : gap === 1 ? 'You last did ' + labelOf(pick) + ' yesterday.'
        : 'You have not done ' + labelOf(pick) + ' since ' + (gap < 7 ? dayWords(last).split(',')[0] : dayWords(last)) + '.';
    }
    return { objective: pick.id, label: labelOf(pick), scenario: { id: p.scene.id, role: p.scene.role, setting: p.scene.setting, shape: p.scene.shape },
      line: sceneLine(pick, p.scene), why };
  }
  function recommend() { return recommendFrom(store.read()); }

  // ---- offers -------------------------------------------------------------------------
  const pending = new Map();

  // A card nobody answered (replaced, lost) must not block the rest of the
  // day: after 2 minutes its row is displaced, charged for the time it was up.
  function expireStale() {
    const t = now();
    for (const [id, o] of pending) if (t - o.at > STALE_CARD_MS) pending.delete(id);
    const st = store.read();
    if (!st.offers.some((o) => !o.answer && t - o.at > STALE_CARD_MS)) return;
    store.update((d) => {
      for (const o of d.offers) if (!o.answer && t - o.at > STALE_CARD_MS) { o.answer = 'displaced'; o.upMs = Math.max(0, t - o.at); }
    });
  }
  // The daily limits, from the file alone (consider and shown both use them).
  function limitWhy(st, cue, t, L) {
    const p = sk(st).prefs;
    const today = st.offers.filter((o) => offerDay(o) === L.day).sort((a, b) => a.at - b.at);
    if (today.some((o) => o.answer === 'not_today')) return 'not_today';
    const practisedToday = st.sessions.some((x) => x.day === L.day && credited(x));
    if (practisedToday && (cue === 'morning' || !p.moreThanOne)) return 'practised';
    const answered = today.filter((o) => o.answer && costs(o));
    const lastTwo = answered.slice(-2);
    if (lastTwo.length === 2 && lastTwo.every((o) => o.answer === 'ignored' || o.answer === 'not_today')) return 'quiet';
    if (today.some((o) => o.answer === null || o.answer === undefined)) return 'showing';
    const counted = today.filter(costs);
    if (counted.length >= Math.min(BUDGET, p.maxPerDay)) return 'budget';
    const mine = counted.filter((o) => o.cue === cue);
    if (mine.length >= 2 || (mine.length === 1 && mine[0].answer !== 'later')) return 'cue_used';
    const last = st.offers.filter(costs).sort((a, b) => b.at - a.at)[0];
    if (last && t - last.at < COACH_GAP_MS) return 'gap';
    return null;
  }

  function consider(cue, ctx = {}) {
    const no = (why) => ({ show: false, why });
    if (!CUES.includes(cue)) return no('cue');
    if (store.status && !store.status().ok) return no('unrecognised');
    maybeExpire();
    expireStale();
    const st = store.read();
    const s = sk(st), p = s.prefs, t = now(), L = local(t), c = capsNow();
    if (!s.on) return no('off');
    if (pausedOn(st, L.day)) return no('paused');
    if (!p.cues[cue]) return no('cue_off');
    if (!inWindow(p.window, L.hhmm)) return no('window');
    if (run || st.open.session) return no('session');
    if (ctx.busy) return no('busy');
    if (ctx.personHere === false) return no('away');
    if (cue === 'drift') {
      if (!c.canHoldFeeds) return no('no_trade');
      if (ctx.ownGuard) return no('own_guard');
      if (!ctx.feedInFront) return no('no_feed');
    }
    if (cue === 'work' && !(ctx.activeMin >= WORK_MIN)) return no('not_long');
    const rec = recommendFrom(st);
    if (!rec) return no('no_objective');

    const limit = limitWhy(st, cue, t, L);
    if (limit) return no(limit);
    if ([...pending.values()].some((x) => x.shown)) return no('showing');
    if (Number.isFinite(ctx.lastOtherNudgeAt) && t - ctx.lastOtherNudgeAt < OTHER_GAP_MS) return no('other_nudge');
    const atHour = st.offers.filter((o) => o.hour === L.hour);
    const refusals = atHour.filter((o) => o.answer === 'not_today' || o.answer === 'ignored').length;
    if (refusals >= 3 && !atHour.some((o) => o.answer === 'start')) return no('hour');

    const minutes = p.minutes;
    const feeds = Array.isArray(ctx.feeds) ? ctx.feeds.filter((f) => typeof f === 'string') : [];
    const target = objById(st, rec.objective);
    const offer = {
      id: newId(), cue, minutes, line: offerLine(cue, minutes, feeds), lengths: MINUTES.slice(),
      trade: cue === 'drift' ? { feeds, minutes: minutes + 2, closesTab: true } : null,
      tip: tipFor(st, 'on_offer'),
      objective: { id: target.id, label: labelOf(target) },
      objectives: objs(st).filter((o) => activeOn(o, L.day)).map((o) => ({ id: o.id, label: labelOf(o) })),
    };
    pending.set(offer.id, { ...offer, at: t, hour: L.hour, day: L.day, shown: false });
    return { show: true, offer };
  }
  // The line stays the round 1 wording; the card names the objective from
  // offer.objective.label.
  function offerLine(cue, minutes, feeds) {
    const n = NUMBER_WORDS[minutes] || NUMBER_WORDS[3];
    if (cue === 'drift') return n + ' of practice before ' + (feeds[0] || 'the feed') + '?';
    if (cue === 'morning') return 'You wanted to work on your speaking. ' + n + ' sometime today?';
    return 'You have been at it for a while. ' + n + ' of speaking practice?';
  }
  // The card is really on screen: the offer now counts. The limits are checked
  // again (another card may have been shown since consider): false means drop
  // the card.
  function shown(id) {
    const o = pending.get(id);
    if (!o || o.shown) return false;
    const st = store.read();
    const t = now();
    if (run || st.open.session || limitWhy(st, o.cue, t, local(t))) { pending.delete(id); return false; }
    o.shown = true;
    o.at = t;
    store.update((d) => {
      d.offers.push({ id, at: t, day: o.day, hour: o.hour, cue: o.cue, minutes: o.minutes, answer: null, upMs: null, objective: o.objective ? o.objective.id : null });
      markTip(d, o.tip);
    });
    return true;
  }
  // answer: start | later | not_today | ignored | displaced | timeout (= ignored).
  // ignored needs the full 45 seconds with the person there; otherwise it is displaced.
  function answer(id, said, { upMs = null, minutes = null, personHere = true } = {}) {
    let a = said === 'timeout' ? 'ignored' : said;
    if (!['start', 'later', 'not_today', 'ignored', 'displaced'].includes(a)) throw Error('engine: unknown offer answer');
    if (a === 'ignored' && (!(upMs >= IGNORE_MS) || personHere === false)) a = 'displaced';
    const o = pending.get(id);
    pending.delete(id);
    return store.update((d) => {
      let row = d.offers.find((x) => x.id === id);
      if (!row) {
        if (!o) return null;
        row = { id, at: now(), day: o.day, hour: o.hour, cue: o.cue, minutes: o.minutes, answer: null, upMs: null };
        d.offers.push(row);
      }
      if (row.answer) return { answer: row.answer, already: true };
      row.answer = a;
      row.upMs = Number.isFinite(upMs) ? Math.max(0, Math.round(upMs)) : null;
      if (a === 'start' && MINUTES.includes(minutes)) row.minutes = minutes;
      return { answer: a };
    });
  }
  // Other nudges wait 20 minutes after a coach offer, too.
  function blocksOthersUntil() {
    const st = store.read();
    const last = st.offers.filter(costs).sort((a, b) => b.at - a.at)[0];
    const showing = [...pending.values()].some((x) => x.shown && now() - x.at <= STALE_CARD_MS);
    if (showing) return now() + OTHER_GAP_MS;
    return last ? last.at + OTHER_GAP_MS : 0;
  }

  // ---- the session --------------------------------------------------------------------
  let run = null;
  let lastFinal = null;

  function lastTryOf(state, oid) {
    const rounds = sessionsOf(state, oid).flatMap((s) => s.rounds || []);
    for (let i = rounds.length - 1; i >= 0; i--) if (rounds[i].feedback && rounds[i].feedback.source === 'ai' && rounds[i].feedback.try) return rounds[i].feedback.try;
    return null;
  }
  function elapsedMs(r = run) {
    if (!r) return 0;
    const t = now();
    return t - r.startedAt - r.pausedMs - (r.pausedAt ? t - r.pausedAt : 0);
  }
  function endsAt() {
    if (!run) return null;
    const t = now();
    return run.startedAt + run.minutes * MIN + run.pausedMs + (run.pausedAt ? t - run.pausedAt : 0);
  }
  function state() {
    if (!run) return null;
    const sc = run.scene;
    return {
      id: run.id, shape: run.shape, kind: run.kind,
      objective: { id: run.objective, kind: run.objectiveKind, label: run.label },
      scenario: { id: sc.id, role: sc.role, setting: sc.setting, line: run.line },
      phase: run.phase, turn: Math.min(run.turn + (run.phase === 'listening' ? 1 : 0), run.of) || 1, of: run.of,
      prompt: run.askSet, says: run.says, noAi: run.fallbacks > 0, aim: run.aim, minutes: run.minutes,
      endsAt: endsAt(), timeLeftMs: Math.max(0, endsAt() - now()), paused: Boolean(run.pausedAt), tradeOn: Boolean(run.trade),
      waitingFeedback: Boolean(run.pending && run.pending.type === 'feedback'),
      check: run.check || null, turnRules: run.scene.solo && run.turn === 0 ? SOLO_RULES : TURN_RULES,
      seconds: run.scene.solo && run.turn === 0 ? run.scene.solo.seconds : TURN_RULES.capSec,
    };
  }
  function transcript() {
    return run.memory.map((t) => (t.who === 'nus' ? 'Nūs (' + run.scene.role + '): ' : 'Them: ') + t.text).join('\n');
  }

  // start: 'manual' | 'work' | 'drift' | 'morning'. Starting by hand always
  // works while coaching is on, whatever the offer limits say.
  function start({ start: how = 'manual', cue = null, minutes = null, objective = null, context = null, feeds = null, offerId = null } = {}) {
    if (run) return { ok: false, reason: 'running' };
    let st = store.read();
    if (st.open.session || st.sessions.some((x) => !ended(x))) { recover(); st = store.read(); }
    const s = sk(st);
    if (!s.on) return { ok: false, reason: 'off' };
    const t = now(), L = local(t);
    let o = null;
    if (objective) {
      o = objById(st, objective);
      if (!o || o.status === 'removed') return { ok: false, reason: 'no_objective' };
      if (!activeOn(o, L.day)) return { ok: false, reason: 'paused' };
    } else {
      const rec = recommendFrom(st);
      o = rec ? objById(st, rec.objective) : null;
      if (!o) return { ok: false, reason: 'no_objective' };
    }
    const plan = MINUTES.includes(minutes) ? minutes : s.prefs.minutes;
    const picked = scenarios.pick({ objective: o, sessions: sessionsOf(st, o.id), plan: st.plan[o.id], notes: st.notes.filter((n) => n.objective === o.id), today: L.day, context });
    const scene = picked.scene;
    const shape = scene.shape;
    const of = scenarios.turnsFor(scene, plan, picked.kind);
    const c = capsNow();
    const startWord = ['manual', 'work', 'drift', 'morning'].includes(how) ? how : (CUES.includes(cue) ? cue : 'manual');
    const trade = startWord === 'drift' && c.canHoldFeeds
      ? { feeds: Array.isArray(feeds) ? feeds.slice() : [], minutes: plan + 2, until: t + (plan + 2) * MIN } : null;
    const id = newId();
    const subj = scenarios.subject(o);
    store.update((d) => {
      d.sessions.push({ id, skill: skill.id, day: L.day, at: t, tz: offset(), start: startWord,
        plan, rounds: [], end: null, fail: null, credit: null, useful: null, why: null, cost: null, offer: offerId || null,
        objective: o.id, shape, scenario: scene.id, turns: 0, diag: EMPTY_DIAG() });
      d.open.session = id;
      d.open.trade = trade ? { until: trade.until } : null;
    });
    const focus = o.focus, level = o.level[o.focus];
    run = {
      id, objective: o.id, objectiveKind: o.kind, label: labelOf(o), objectiveText: o.text, focus, level, aim: skill.objectiveOf(focus, level),
      kind: picked.kind, scene, shape, of, subject: subj, opener: picked.opener, line: sceneLine(o, scene), revisitNoteId: picked.revisitNoteId,
      minutes: plan, startedAt: t, pausedMs: 0, pausedAt: null, phase: 'intro', turn: 0, says: null, askSet: picked.opener,
      memory: [], words: [], lastWords: null, material: picked.material || null, sent: null,
      check: lastTryOf(st, o.id), trade, turnsSpoken: 0, turnsAnswered: 0, spoken: 0, exchanged: false, fallbacks: 0,
      calls: 0, chars: 0, diag: EMPTY_DIAG(), pending: { type: 'opener', at: t, sent: false },
    };
    // Conversation scenes have the model word the opener in role; solo scenes,
    // the baseline and the check-in use the set opener as it is.
    let request = null;
    if (shape === 'conversation' && picked.kind !== 'baseline' && picked.kind !== 'reassess') {
      const req = scenarios.replyPrompt({ scene, objective: { label: run.label, text: o.text }, subject: subj, tone: s.prefs.tone, notes: [], turns: [], opening: true });
      run.pending.sent = true;
      run.calls++; run.chars += req.system.length + req.user.length;
      request = { sessionId: id, kind: 'opener', ...req, timeoutMs: REPLY_WAIT_MS };
    }
    return { ok: true, ...state(), trade: trade ? { feeds: trade.feeds, minutes: trade.minutes, until: trade.until } : null, request };
  }
  // The talk key, a lock: the clock stops and the gap is left out.
  function pause() { if (!run || run.pausedAt) return false; run.pausedAt = now(); return true; }
  function resume() {
    if (!run || !run.pausedAt) return false;
    run.pausedMs += now() - run.pausedAt; run.pausedAt = null; return true;
  }
  // Give it back: the feeds are freed at once; the session goes on.
  function giveBack() {
    if (!run || !run.trade) return false;
    run.trade = null;
    // The feeds are free in memory either way; recover() clears a mark left behind.
    try { store.update((d) => { d.open.trade = null; }); } catch (_) { /* kept free in memory */ }
    return true;
  }

  // What Nūs says next: the opener (after start) or a reaction and a question
  // (after a turn). result is the model's reply, or null (no request, failed,
  // or slower than 6 s): then the scene's set question is used and the card
  // says so. Returns { say, fallback, firstFallback, noAi, phase, turn, of }.
  function reply(result, { ms = null } = {}) {
    if (!run || !run.pending || (run.pending.type !== 'opener' && run.pending.type !== 'reply')) return null;
    const opening = run.pending.type === 'opener';
    const sent = run.pending.sent;
    const r = result && sent ? scenarios.readReply(result, { words: run.lastWords, opening }) : null;
    if (r) {
      run.diag.replies++;
      const took = Number.isFinite(ms) ? Math.max(0, Math.round(ms)) : now() - run.pending.at;
      run.diag.replyMsMax = Math.max(run.diag.replyMsMax || 0, took);
      run.chars += (typeof result === 'string' ? result : JSON.stringify(result)).length;
    }
    const setLine = opening ? run.opener : (scenarios.setQuestion(run.scene, run.turn, run.subject) || 'Tell me more.');
    const fallback = Boolean(sent && !r);
    const firstFallback = fallback && run.fallbacks === 0;
    if (fallback) run.fallbacks++;
    // The opener of a solo scene is the task; a reply to it is one reaction and one question.
    const say = r ? [r.react, r.ask].filter(Boolean) : [setLine];
    run.says = say.join(' ');
    run.memory.push({ who: 'nus', text: run.says.slice(0, scenarios.TURN_MAX) });
    run.askSet = setLine;     // what is stored for the next turn: never the model's words
    if (!opening) run.exchanged = true;
    run.pending = null;
    run.lastWords = null;
    run.phase = 'listening';
    return { say, fallback, firstFallback, noAi: run.fallbacks > 0, phase: 'listening', turn: run.turn + 1, of: run.of };
  }

  // A turn has ended (quiet, Done talking, or the cap). words is this turn's
  // text: it goes into the requests and is dropped at the session's end.
  // -> { next: 'reply'|'feedback'|'nothing', request }
  function turnDone({ measures = null, heard = 'all', heardFraction = null, words = null, frames = null, frameMs = null, pieces = null, audioSec = null } = {}) {
    if (!run || run.phase !== 'listening') return null;
    if (!store.read().sessions.some((x) => x.id === run.id)) { run = null; return null; }
    let h = ['all', 'part', 'none'].includes(heard) ? heard : 'all';
    let text = typeof words === 'string' ? collapseRepeats(words) : null;
    const m = skill.measure({ measures, frames, frameMs, words: text || '' });
    if (text === null && measures && Number.isFinite(measures.words)) m.words = measures.words;
    // More words than anyone says in that much speech: the transcript ran
    // away. Nothing from it is trusted, kept or sent.
    if (text && m.speakSec > 0 && m.words / m.speakSec > MAX_WORDS_PER_SEC) {
      h = 'part'; heardFraction = 0; text = null; m.words = null; m.pace = null;
    }
    if (Number.isFinite(pieces)) run.diag.pieces += Math.max(0, Math.round(pieces));
    if (Number.isFinite(audioSec)) run.diag.audioSec = Math.round((run.diag.audioSec + Math.max(0, audioSec)) * 10) / 10;
    const trusted = text && text.trim() && (h === 'all' || (h === 'part' && !(Number.isFinite(heardFraction) && heardFraction < 0.5)));
    // Nothing said: the turn does not count; the host offers Try again or End.
    if (!(m.speakSec >= TURN_RULES.minSpeechSec) && !trusted) return { next: 'nothing', request: null };
    const first = run.turn === 0;
    const round = { exercise: run.scene.id, kind: run.kind === 'scenario' ? (first ? 'scenario' : 'turn') : (first ? run.kind : 'turn'),
      focus: run.focus, level: run.level, prompt: String(run.askSet || ''), context: run.kind === 'context', heard: h, measures: m, feedback: EMPTY_FEEDBACK() };
    if (first && run.revisitNoteId) round.revisit = run.revisitNoteId;
    store.update((d) => {
      const s = d.sessions.find((x) => x.id === run.id);
      s.rounds.push(round);
      s.turns = s.rounds.length;
    });
    run.turn++;
    run.spoken += m.speakSec || 0;
    if ((m.speakSec || 0) >= ROUND_SPOKE_SEC) {
      run.turnsSpoken++;
      // With a speech model on this computer, a turn counts as answered only
      // when words were written down for it (a hum or music is not an answer).
      if (trusted || !capsNow().hasSpeech) run.turnsAnswered++;
    }
    if (trusted) {
      run.memory.push({ who: 'you', text: text.slice(0, scenarios.TURN_MAX) });
      run.words.push(text);
      run.lastWords = text;
    } else run.lastWords = null;
    const left = endsAt() - now();
    if (run.turn >= run.of || left < LAST_TURN_MS) return feedbackRequest();
    run.phase = 'thinking';
    let request = null;
    if (trusted) {
      const st = store.read();
      const req = scenarios.replyPrompt({ scene: run.scene, objective: { label: run.label, text: run.objectiveText }, subject: run.subject,
        tone: sk(st).prefs.tone, notes: notesForPrompt(st, run.objective, run.focus), turns: run.memory, opening: false });
      run.calls++; run.chars += req.system.length + req.user.length;
      request = { sessionId: run.id, kind: 'reply', ...req, timeoutMs: REPLY_WAIT_MS };
    }
    run.pending = { type: 'reply', at: now(), sent: Boolean(request) };
    return { next: 'reply', request };
  }
  // Try again after "heard nothing": the turn opens again.
  function retryTurn() {
    if (!run || run.phase !== 'listening') return null;
    return state();
  }
  // Done pressed mid-conversation: the feedback comes now.
  function wrapUp() {
    if (!run || run.phase === 'feedback' || (run.pending && run.pending.type === 'feedback')) return null;
    if (!run.turn) return null;
    return feedbackRequest();
  }
  function feedbackRequest() {
    run.phase = 'thinking';
    let request = null;
    if (run.words.length) {
      const st = store.read();
      const s = sk(st);
      const rows = st.sessions.find((x) => x.id === run.id);
      const all = (rows ? rows.rounds : []).map((r) => r.measures);
      const speakSec = all.reduce((a, x) => a + num(x.speakSec), 0);
      const words = all.reduce((a, x) => a + num(x.words), 0);
      const req = skill.feedbackPrompt({
        goal: run.objectiveText, focus: run.focus, level: run.level, objective: run.aim,
        exercise: { title: run.line, prompt: run.scene.setting + ' Nūs played ' + run.scene.role + (run.shape === 'conversation' ? ', in a back-and-forth.' : '.') },
        notes: notesForPrompt(st, run.objective, run.focus), words: transcript(),
        measures: { speakSec: Math.round(speakSec * 10) / 10, pauses: all.reduce((a, x) => a + num(x.pauses), 0), pace: speakSec >= 5 && words ? Math.round(words / (speakSec / 60)) : null },
        heard: all.length && rowsHeardPart(rows) ? 'part' : 'all', check: run.check, tone: s.prefs.tone, material: run.material,
      });
      run.sent = run.material;
      run.material = null;
      run.calls++; run.chars += req.system.length + req.user.length;
      request = { sessionId: run.id, kind: 'feedback', ...req, timeoutMs: FEEDBACK_WAIT_MS };
    }
    run.pending = { type: 'feedback', at: now(), sent: Boolean(request) };
    return { next: 'feedback', request };
  }
  const rowsHeardPart = (row) => (row && row.rounds || []).some((r) => r.heard !== 'all');
  // At most two notes go to the model: this objective's active difficulties, this focus first, then the newest.
  function notesForPrompt(state, oid, focus) {
    return state.notes.filter((n) => n.kind === 'difficulty' && n.status === 'active' && (!n.objective || n.objective === oid))
      .sort((a, b) => ((skill.TAGS[b.tag] || {}).focus === focus) - ((skill.TAGS[a.tag] || {}).focus === focus) || (b.last || 0) - (a.last || 0))
      .slice(0, 2).map((n) => n.text);
  }

  // The model's feedback on the whole practice (or null: failed, late,
  // unparseable). The session ends here. how: 'cancel' when the person pressed
  // Cancel while it was on its way and the host waited for it: it is saved,
  // the end is stored as cancel and credit is as if done.
  // Returns { lines, next: null, ended, ask, tip }.
  function feedback(result, { ms = null, how = 'done' } = {}) {
    if (!run || !run.pending || run.pending.type !== 'feedback') return null;
    const sent = run.pending.sent;
    const fb = result && sent ? skill.readFeedback(result, { words: run.words.join('\n'), check: run.check, material: run.sent || null }) : null;
    run.sent = null;
    if (fb) {
      run.chars += (typeof result === 'string' ? result : JSON.stringify(result)).length;
      run.diag.fbMs = Number.isFinite(ms) ? Math.max(0, Math.round(ms)) : now() - run.pending.at;
    }
    run.diag.fb = fb ? 'ai' : run.spoken > 0 ? 'local' : 'none';
    const t = now(), L = local(t), id = run.id, oid = run.objective;
    let last = null;
    try {
      store.update((d) => {
        const s = d.sessions.find((x) => x.id === id);
        if (!s || !s.rounds.length) return;
        last = s.rounds[s.rounds.length - 1];
        if (!fb) { last.feedback = { ...EMPTY_FEEDBACK(), source: spokenSec(s) ? 'local' : 'none' }; return; }
        last.feedback = fb;
        const o = objById(d, oid);
        if (!o) return;
        // Only AI feedback writes notes, tags and level moves, in this objective only.
        if (fb.tag) noteFromTag(d, fb.tag, id, oid, run.scene.id, t, L.day);
        const rev = s.rounds.find((r) => r.revisit);
        if (rev) stepRevisit(d, oid, rev.revisit, L.day);
        if (run.kind === 'baseline' && fb.tag && !d.changes.some((l) => l.kind === 'focus' && l.by !== 'nus' && (!l.objective || l.objective === oid))) {
          const to = skill.TAGS[fb.tag].focus;
          if (to !== o.focus) { addChange(d, { kind: 'focus', from: o.focus, to, by: 'nus', session: id, objective: oid }); o.focus = to; }
        }
        if (!['baseline', 'reassess'].includes(run.kind)) {
          const ai = d.sessions.filter((x) => x.objective === oid).sort((a, b) => a.at - b.at).flatMap((x) => x.rounds || [])
            .filter((r) => r.feedback && r.feedback.source === 'ai' && r.focus && r.kind !== 'baseline' && r.kind !== 'reassess').map((r) => ({ focus: r.focus, level: r.level, met: r.feedback.met }));
          const next = skill.nextLevel(ai, run.focus, run.level);
          if (next > o.level[run.focus]) {
            addChange(d, { kind: 'objective_met', from: o.level[run.focus], to: next, by: 'nus', session: id, area: run.focus, objective: oid });
            o.level[run.focus] = next;
          }
        }
      });
    } catch (_) { /* finish below reports saved: false */ }
    if (fb && fb.try) run.check = fb.try;
    const lines = linesFor(last, fb);
    const done = finish(how === 'cancel' ? 'cancel' : 'done', { feedbackIn: true });
    return { lines, next: null, ended: done, ask: done.ask, tip: done.tip };
  }
  function linesFor(round, fb) {
    const st = store.read();
    const row = st.sessions.find((x) => x.id === (run && run.id));
    const all = row ? row.rounds.map((r) => r.measures) : round ? [round.measures] : [];
    const words = all.reduce((a, x) => a + num(x.words), 0);
    const measured = skill.measuredLine({ words: words || null, speakSec: all.reduce((a, x) => a + num(x.speakSec), 0), pauses: all.reduce((a, x) => a + num(x.pauses), 0), quality: all.every((x) => x.quality === 'ok') ? 'ok' : 'unknown' });
    if (!fb) {
      if (row && rowsHeardPart(row)) return ['Only part of that was heard, so no AI feedback this time.', measured];
      return [measured, 'No AI feedback this time.'];
    }
    const first = fb.well || (fb.applied === 'yes' ? 'You did what we tried last time.' : null);
    return [first, measured, 'Try: ' + fb.try].filter(Boolean);
  }
  function noteFromTag(d, tag, sessionId, oid, sceneId, t, day) {
    const note = d.notes.find((n) => n.kind === 'difficulty' && n.tag === tag && (n.objective || null) === oid);
    if (note) {
      if (note.status === 'corrected' || note.status === 'removed') return;
      if (!note.evidence.includes(sessionId)) note.evidence.push(sessionId);
      note.seen += 1; note.last = t; note.status = 'active';
      return;
    }
    const id = 'n' + newId();
    d.notes.push({ id, kind: 'difficulty', tag, text: skill.TAGS[tag].text, source: 'nus', evidence: [sessionId], seen: 1, first: t, last: t, status: 'active', objective: oid });
    // Come back to it about 1, 3 and 7 days on, only inside this objective's sessions.
    planOf(d, oid).revisit.push({ exercise: sceneId, noteId: id, due: addDays(day, REVISIT_STEPS[0]), step: 0, session: sessionId });
  }
  function stepRevisit(d, oid, noteId, day) {
    const list = planOf(d, oid).revisit;
    const i = list.findIndex((r) => r.noteId === noteId);
    if (i < 0) return;
    const r = list[i];
    const step = (r.step || 0) + 1;
    if (step >= REVISIT_STEPS.length) list.splice(i, 1);
    else { r.step = step; r.due = addDays(day, REVISIT_STEPS[step]); }
  }

  // Credit: full when the practice reached its feedback (or Done after at
  // least one exchange) with real speech: a turn of 5 s or more and, in all,
  // a quarter of the planned length (at most 30 s); partial when 30 s or more
  // were spoken and it ended early, was cancelled or cut; else none. One id,
  // one final write. The session is over whatever happens to that write:
  // saved: false says it did not land (recover() closes the row next start).
  function finish(how, { fail = null, partial = null, cost = null, feedbackIn = false } = {}) {
    const r = run;
    const id = r.id;
    const sec = Math.max(0, Math.round(elapsedMs(r) / 1000));
    run = null;
    const end = ['done', 'early', 'cancel', 'interrupted', 'fail'].includes(how) ? how : 'early';
    const failWhy = ['mic', 'speech', 'none'].includes(fail) ? fail : 'none';
    const freed = Boolean(r.trade);
    let credit = 'none', tip = null, n = 0, saved = true;
    try {
      const st = store.read();
      const row = st.sessions.find((x) => x.id === id);
      let spoken = row ? spokenSec(row) : 0;
      let cut = null;
      if (partial && partial.measures) {
        const m = skill.measure({ measures: partial.measures, words: '' });
        cut = { exercise: r.scene.id, kind: r.turn === 0 ? (r.kind === 'scenario' ? 'scenario' : r.kind) : 'turn', focus: r.focus, level: r.level,
          prompt: String(r.askSet || ''), context: r.kind === 'context', heard: 'none', measures: m, feedback: EMPTY_FEEDBACK(), cut: true };
        spoken += m.speakSec || 0;
      }
      // A back-and-forth with every planned turn answered (5 s or more each,
      // with words) needs 5 s a turn in all; anything else needs the spoken
      // floor: a quarter of the planned length, at most 30 s.
      const everyTurn = r.shape === 'conversation' && r.of > 1 && r.turnsAnswered >= r.of;
      const floor = everyTurn ? Math.min(PARTIAL_SEC, 5 * r.of) : Math.min(PARTIAL_SEC, r.minutes * 60 / 4);
      const reached = feedbackIn || (end === 'done' && r.exchanged);
      if (reached && r.turnsSpoken >= 1 && spoken >= floor) credit = 'full';
      else credit = spoken >= PARTIAL_SEC ? 'partial' : 'none';
      const band = cost || costBand(r.calls, r.chars);
      n = creditedSessions(st).length + (credit !== 'none' ? 1 : 0);
      store.update((d) => {
        const s = d.sessions.find((x) => x.id === id);
        if (!s || ended(s)) return;
        if (cut) s.rounds.push(cut);
        s.end = end; s.credit = credit; s.fail = failWhy; s.sec = sec; s.cost = band;
        s.turns = s.rounds.length; s.diag = { ...r.diag };
        d.open.session = null;
        d.open.trade = null;
        const o = objById(d, r.objective);
        if (o && credit !== 'none' && !o.baseline && s.rounds.some((x) => x.kind === 'baseline')) o.baseline = id;
        settle(d);
        // The tip is picked from the state with the session closed.
        tip = credit !== 'none' ? tipFor(d, n === 5 ? 'after_sessions_5' : 'after_session', { inSession: false }) : null;
        markTip(d, tip);
      });
    } catch (_) {
      saved = false; tip = null;
    }
    // The conversation's words were in r.memory and r.words: dropped with r.
    const ask = saved && credit !== 'none' && (n <= 3 || n % 5 === 0) ? 'useful' : null;
    lastFinal = { id, end, credit, fail: failWhy, freed, sec, ask, tip, sessions: n, saved, turns: r.turn, objective: r.objective };
    return lastFinal;
  }
  function costBand(calls, chars) {
    if (!calls) return 'none';
    return chars < 6000 ? 'low' : chars < 20000 ? 'mid' : 'high';
  }
  // how: done | early | cancel | interrupted | fail. A second call returns the
  // first result and writes nothing.
  function end(how = 'early', opts = {}) {
    if (!run) return lastFinal ? { ...lastFinal, already: true } : null;
    return finish(how, opts);
  }

  // After every final write: each objective's plan for next time, stale notes.
  function settle(d) {
    const t = now();
    const today = local(t).day;
    const done = d.sessions.filter((s) => ended(s) && credited(s)).sort((a, b) => a.at - b.at);
    for (const o of objs(d)) {
      const sp = planOf(d, o.id);
      const mine = done.filter((s) => s.objective === o.id);
      const lastCheck = mine.filter((s) => (s.rounds || []).some((r) => r.kind === 'baseline' || r.kind === 'reassess')).pop();
      sp.reassessDue = o.baseline && lastCheck ? addDays(lastCheck.day, REASSESS_DAYS) : null;
      for (const note of d.notes) {
        if (note.kind !== 'difficulty' || note.status !== 'active' || (note.objective || null) !== o.id) continue;
        const lastSeen = mine.reduce((i, s, k) => (note.evidence.includes(s.id) ? k : i), -1);
        const since = lastSeen < 0 ? mine.length : mine.length - 1 - lastSeen;
        if (since >= STALE_SESSIONS || (note.last && t - note.last > STALE_DAYS * DAY_MS)) note.status = 'stale';
      }
      const live = new Set(d.notes.filter((n) => n.status === 'active').map((n) => n.id));
      sp.revisit = sp.revisit.filter((r) => live.has(r.noteId));
      if (o.status === 'removed') { sp.next = null; continue; }
      const next = scenarios.pick({ objective: o, sessions: d.sessions.filter((s) => ended(s) && s.objective === o.id).sort((a, b) => a.at - b.at), plan: sp, notes: d.notes.filter((n) => n.objective === o.id), today });
      sp.next = { exercise: next.scene.id, level: next.scene.level || null };
    }
  }

  // At start-up: an open session is closed as crash (partial if 30 s were
  // spoken), a leftover trade mark is cleared (the guard lived in memory), and
  // an offer card left up is displaced.
  function recover() {
    run = null;
    pending.clear();
    const st = store.read();
    const open = st.sessions.filter((s) => !ended(s));
    const tradeOpen = Boolean(st.open.trade);
    const offersUp = st.offers.filter((o) => !o.answer).length;
    if (!open.length && !st.open.session && !tradeOpen && !offersUp) return { crashed: [], tradeCleared: false, offers: 0 };
    const crashed = [];
    store.update((d) => {
      for (const s of d.sessions) {
        if (ended(s)) continue;
        s.end = 'crash'; s.fail = 'none'; s.credit = spokenSec(s) >= PARTIAL_SEC ? 'partial' : 'none';
        s.turns = (s.rounds || []).length;
        crashed.push({ id: s.id, credit: s.credit });
      }
      // Charged for the time it was up (displaced under 10 s still costs nothing).
      for (const o of d.offers) if (!o.answer) { o.answer = 'displaced'; o.upMs = Math.max(0, now() - (o.at || now())); }
      d.open.session = null;
      d.open.trade = null;
      if (crashed.length) settle(d);
    });
    return { crashed, tradeCleared: tradeOpen, offers: offersUp };
  }

  // "Was that useful?" from the card or from the session's row in My growth.
  function useful(id, said, chip = null) {
    if (!['yes', 'no'].includes(said)) throw Error('engine: useful is yes or no');
    const why = said === 'no' && ['generic', 'timing', 'relevance', 'misheard', 'technical', 'other'].includes(chip) ? chip : null;
    return store.update((d) => {
      const s = d.sessions.find((x) => x.id === id);
      if (!s) return false;
      s.useful = said; s.why = why;
      return true;
    });
  }

  // ---- set-up and memory controls -------------------------------------------------------
  // goal: the person's words (round 1: one objective, kind from the word
  // list); kinds + text: the set-up card (each kind an objective, the text a
  // custom one; the first is the primary).
  function setup({ goal = null, minutes = null, kinds = null, text = null } = {}) {
    const words = typeof goal === 'string' ? goal.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    const own = typeof text === 'string' ? text.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    const picked = Array.isArray(kinds) ? [...new Set(kinds.filter((k) => OBJECTIVE_KINDS.includes(k) && k !== 'custom'))] : [];
    return store.update((d) => {
      const me = sk(d);
      const was = me.on;
      me.on = true;
      if (!me.since) me.since = now();
      if (MINUTES.includes(minutes)) me.prefs.minutes = minutes;
      if (!was) addChange(d, { kind: 'coach_on', from: false, to: true });
      const live = () => objs(d).filter((o) => o.status !== 'removed');
      const addOne = (kind, words2) => {
        if (live().length >= MAX_OBJECTIVES) return null;
        if (live().some((o) => o.kind === kind && (kind !== 'custom' || o.text.toLowerCase() === String(words2).toLowerCase()))) return null;
        const id = 'o' + newId();
        const o = makeObjective({ id, kind, text: words2 || null, at: now(), primary: !live().some((x) => x.primary) });
        me.objectives.push(o);
        planOf(d, id);
        return o;
      };
      if (words) {
        const prim = primaryOf(d);
        if (prim) {
          if (prim.text !== words) { addChange(d, { kind: 'goal', from: prim.text, to: words, objective: prim.id }); prim.text = words; }
        } else {
          const o = addOne(kindOf(words), words);
          if (o) addChange(d, { kind: 'goal', from: null, to: words, objective: o.id });
        }
      }
      for (const k of picked) { const o = addOne(k, null); if (o) addChange(d, { kind: 'objective_added', from: null, to: labelOf(o), objective: o.id, label: labelOf(o) }); }
      if (own) { const o = addOne(kindOf(own) === 'custom' || picked.includes(kindOf(own)) ? 'custom' : kindOf(own), own); if (o) addChange(d, { kind: 'objective_added', from: null, to: labelOf(o), objective: o.id, label: labelOf(o) }); }
      return { ok: true, objectives: live().map((o) => o.id) };
    });
  }
  function setOn(on) {
    return store.update((d) => {
      const me = sk(d);
      if (me.on === Boolean(on)) return false;
      me.on = Boolean(on);
      if (me.on && !me.since) me.since = now();
      addChange(d, { kind: me.on ? 'coach_on' : 'coach_off', from: !me.on, to: me.on });
      return true;
    });
  }
  // "Not right": kept as corrected, never used again.
  function correctNote(id) {
    return store.update((d) => {
      const note = d.notes.find((n) => n.id === id);
      if (!note || note.status === 'corrected') return false;
      note.status = 'corrected';
      for (const sp of Object.values(d.plan)) sp.revisit = sp.revisit.filter((r) => r.noteId !== id);
      addChange(d, { kind: 'note_corrected', from: null, to: null });
      return true;
    });
  }
  // 'goal' and 'topic' are the person's own words on an objective (the
  // primary when none is named): deleting them also blanks them in every old
  // change line and in the stored set questions.
  function deleteNote(id, objectiveId = null) {
    return store.update((d) => {
      if (id === 'goal' || id === 'topic') {
        const o = objectiveId ? objById(d, objectiveId) : primaryOf(d);
        if (!o) return false;
        const old = id === 'goal' ? (o.text !== OBJECTIVE_LABELS[o.kind] ? o.text : null) : o.topic;
        if (!old) return false;
        // Every value it ever had: the current one and the earlier ones an
        // edit kept in the history.
        const olds = new Set([old]);
        const kinds = id === 'goal' ? ['goal', 'objective_edited'] : ['topic'];
        for (const l of d.changes) {
          if (!kinds.includes(l.kind) || (l.objective && l.objective !== o.id)) continue;
          for (const f of ['from', 'to']) if (typeof l[f] === 'string' && l[f] !== 'removed') olds.add(l[f]);
        }
        // The lines that added the objective, made it the main one or renamed
        // it hold copies of its words: blanked in the same write.
        if (id === 'goal') for (const text of blankObjectiveWords(d, o, [...olds])) olds.add(text);
        if (id === 'goal') o.text = OBJECTIVE_LABELS[o.kind === 'custom' ? 'custom' : o.kind];
        else o.topic = null;
        scrubKind(d, id === 'goal' ? ['goal'] : ['topic']);
        for (const l of d.changes) if (l.kind === 'objective_edited' && (!l.objective || l.objective === o.id)) { if (l.from != null) l.from = 'removed'; if (l.to != null) l.to = 'removed'; }
        for (const text of olds) scrubText(d, text);
        rewritePrompts(d, o.id, [...olds].map((text) => ({ kind: id, text })));
        return true;
      }
      const before = d.notes.length;
      d.notes = d.notes.filter((n) => n.id !== id);
      for (const sp of Object.values(d.plan)) sp.revisit = sp.revisit.filter((r) => r.noteId !== id);
      return d.notes.length !== before;
    });
  }
  // The session, its evidence on every note (a note left with none goes), the
  // objective's baseline (re-picked), plan items and change lines that came
  // from it. The store rewrites the last-good copy in the same step.
  function deleteSession(id) {
    if (run && run.id === id) return false;
    return store.update((d) => {
      const gone0 = d.sessions.find((s) => s.id === id);
      if (!gone0) return false;
      d.sessions = d.sessions.filter((s) => s.id !== id);
      const o = gone0.objective ? objById(d, gone0.objective) : primaryOf(d);
      const gone = new Set();
      for (const note of d.notes) {
        if (!note.evidence.includes(id)) continue;
        note.evidence = note.evidence.filter((e) => e !== id);
        note.seen = Math.max(0, note.seen - 1);
        if (!note.evidence.length) gone.add(note.id);
      }
      d.notes = d.notes.filter((n) => !gone.has(n.id));
      for (const sp of Object.values(d.plan)) sp.revisit = sp.revisit.filter((r) => r.session !== id && !gone.has(r.noteId));
      // Change lines from it go; a level or focus it moved goes back.
      for (const l of d.changes.filter((x) => x.session === id)) {
        const on = (l.objective && objById(d, l.objective)) || o;
        if (!on) continue;
        if (l.kind === 'objective_met' && l.area && on.level[l.area] === l.to && [1, 2, 3].includes(l.from)) on.level[l.area] = l.from;
        if (l.kind === 'focus' && on.focus === l.to && skill.FOCUS_IDS.includes(l.from)) on.focus = l.from;
      }
      d.changes = d.changes.filter((x) => x.session !== id);
      if (d.open.session === id) { d.open.session = null; d.open.trade = null; }
      if (o && o.baseline === id) {
        const next = d.sessions.filter((s) => ended(s) && credited(s) && s.objective === o.id && (s.rounds || []).some((r) => r.kind === 'baseline' || r.kind === 'reassess'))
          .sort((a, b) => a.at - b.at)[0];
        o.baseline = next ? next.id : null;
      }
      settle(d);
      return true;
    });
  }
  // Delete all: the running session and any card go first, then the files.
  // Nothing written after this brings the old data back.
  function deleteAll() {
    run = null;
    lastFinal = null;
    pending.clear();
    return store.deleteAll();
  }
  // Start over: sessions, notes, objectives, plan, offers and history go;
  // coaching is off until set up again. Preferences and tip state stay.
  function reset() {
    if (run) { run = null; }
    pending.clear();
    return store.update((d) => {
      const keep = sk(d).prefs;
      d.skills.speaking = { ...freshSkill(), prefs: keep };
      d.sessions = []; d.notes = []; d.offers = []; d.changes = [];
      d.plan = {};
      d.open = { session: null, trade: null };
      return true;
    });
  }

  // ---- views ----------------------------------------------------------------------------
  function pauseRanges(state) {
    const out = [];
    const lines = state.changes.slice().sort((a, b) => a.at - b.at);
    lines.forEach((l, i) => {
      if (l.kind !== 'pause') return;
      let until = isDay(l.until) ? l.until : isDay(l.to) ? l.to : null;
      const resumed = lines.slice(i + 1).find((x) => x.kind === 'resume' || x.kind === 'pause');
      if (resumed && (!until || resumed.day < until)) until = resumed.day;
      if (until) out.push([l.day, until]);
    });
    const p = sk(state).prefs.pauseUntil;
    if (p && !out.some(([, u]) => u === p)) out.push([local().day, p]);
    return out;
  }
  const inRanges = (ranges, day) => ranges.some(([a, b]) => day >= a && day < b);
  const REASSESS_TEXT = 'Your check-in: the same explain-it prompt as your first session';
  function upcomingFor(state, today) {
    let out = null;
    if (changes && typeof changes.upcoming === 'function') {
      try { out = changes.upcoming(state, today).filter((u) => u.kind !== 'reassess').map((u) => ({ day: u.day, kind: u.kind, text: u.text })); } catch (_) { out = null; }
    }
    if (!out) {
      out = [];
      const p = sk(state).prefs;
      if (isDay(p.pauseUntil) && p.pauseUntil >= today) out.push({ day: p.pauseUntil, kind: 'pause_end', text: 'Offers come back' });
    }
    for (const o of objs(state)) {
      if (o.status === 'removed') continue;
      const due = state.plan[o.id] && state.plan[o.id].reassessDue;
      if (isDay(due) && due >= today) out.push({ day: due, kind: 'reassess_due', text: REASSESS_TEXT + (objs(state).filter((x) => x.status !== 'removed').length > 1 ? ' (' + labelOf(o) + ')' : ''), objective: o.id });
      if (o.status === 'paused' && isDay(o.pausedUntil) && o.pausedUntil >= today) out.push({ day: o.pausedUntil, kind: 'objective_back', text: labelOf(o) + ' comes back', objective: o.id });
    }
    return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  }
  function changeRows(state) {
    let rows;
    if (changes && typeof changes.list === 'function') {
      try { rows = changes.list(state, { filter: 'all' }); } catch (_) { rows = null; }
    }
    if (!rows) rows = state.changes.map((l) => ({ ...l, text: changeText(l) }));
    const raw = new Map(state.changes.map((l) => [l.id, l]));
    return rows.map((l) => {
      const r = raw.get(l.id) || l;
      const own = r.kind === 'objective_met' && r.area ? objectiveMetText(r) : /^objective_/.test(r.kind) ? changeText(r) : l.text;
      return { id: l.id, day: l.day, kind: l.kind, text: own,
        temp: Boolean(l.temp), until: l.until || null, active: Boolean(l.active), major: MAJOR.has(l.kind), at: l.at };
    }).sort((a, b) => a.at - b.at).map(({ at, ...rest }) => rest);
  }
  function objectiveMetText(l) {
    const f = skill.focusAreas.find((x) => x.id === l.area);
    return 'Objective met: ' + (f ? f.name.toLowerCase() : 'practice') + ', now step ' + l.to + ' of 3';
  }
  function changeText(l) {
    const v = (x) => (x === 'removed' ? 'removed' : x === null || x === undefined ? 'none' : typeof x === 'object' ? 'changed' : String(x));
    const named = (x) => (typeof x === 'string' && x && x !== 'removed' ? x : null);
    const lab = (v) => (v && typeof v === 'object' ? named(v.label) : null);
    const name = named(l.label) || lab(l.to) || lab(l.from) || 'an objective';
    const toDay = isDay(l.to) ? l.to : l.to && typeof l.to === 'object' && isDay(l.to.pausedUntil) ? l.to.pausedUntil : isDay(l.until) ? l.until : null;
    const newName = l.to && typeof l.to === 'object' ? named(l.to.text) : named(l.to);
    switch (l.kind) {
      case 'coach_on': return 'Speaking practice switched on';
      case 'coach_off': return 'Speaking practice switched off';
      case 'pause': return isDay(l.until || l.to) ? 'Offers paused until ' + dayWords(l.until || l.to) : 'Offers paused';
      case 'resume': return 'Offers back after the pause';
      case 'note_corrected': return 'A note was marked not right';
      case 'focus': return 'Focus from ' + focusLabel(l.from) + ' to ' + focusLabel(l.to);
      case 'minutes': return 'Sessions from ' + v(l.from) + ' to ' + v(l.to) + ' minutes';
      case 'goal': return l.from ? 'Goal changed to: ' + v(l.to) : 'Goal set: ' + v(l.to);
      case 'objective_met': return 'Objective met';
      case 'objective_added': return 'Added: ' + name;
      case 'objective_removed': return 'Removed: ' + name;
      case 'objective_paused': return 'Paused ' + name + (toDay ? ' until ' + dayWords(toDay) : '');
      case 'objective_resumed': return name + ' back on';
      case 'objective_primary': return 'Main objective: ' + name;
      case 'objective_edited': return 'Edited ' + (newName ? 'to: ' + newName : name);
      default: return l.kind.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase()) + ' changed';
    }
  }
  function focusLabel(id) { const f = skill.focusAreas.find((x) => x.id === id); return f ? f.label : 'none'; }

  function sessionTitle(st, s) {
    const sc = s.scenario ? scenarios.byId(s.scenario) : null;
    const o = s.objective ? objById(st, s.objective) : null;
    if (sc && sc.id === 'context') { const r = (s.rounds || [])[0]; return r && r.prompt ? r.prompt : 'Your own material'; }
    if (sc) return sceneLine(o, sc);
    const r = (s.rounds || [])[0];
    if (!r) return 'Practice';
    if (r.context) return r.prompt;
    return (skill.exercises[r.exercise] || {}).title || 'Practice';
  }
  function noticedRows(state) {
    const done = creditedSessions(state);
    const lastFour = new Set(done.slice(-RECURRING_OF).map((s) => s.id));
    const t = now();
    const live = state.notes.filter((n) => n.status !== 'removed');
    const rows = [];
    for (const n of live) {
      // A tag seen under two objectives shows once, with where else it showed up.
      const twin = rows.find((r) => r.tag && r.tag === n.tag && n.kind === 'difficulty');
      const o = n.objective ? objById(state, n.objective) : null;
      if (twin) { if (o && !twin.also.includes(labelOf(o)) && twin.objective !== n.objective) twin.also.push(labelOf(o)); continue; }
      rows.push({
        id: n.id, text: n.text, source: n.source, evidence: n.evidence.length,
        status: n.status === 'active' && n.last && t - n.last > STALE_DAYS * DAY_MS ? 'stale' : n.status,
        recurring: n.status === 'active' && n.evidence.filter((e) => lastFour.has(e)).length >= 2,
        objective: n.objective || null, also: [], tag: n.tag || null,
      });
    }
    for (const o of objs(state)) {
      if (o.status === 'removed' || !o.topic) continue;
      rows.push({ id: 'topic', text: 'You want exercises about ' + skill.toYou(o.topic) + '.', source: 'you', evidence: 0, status: 'active', recurring: false, objective: o.id, also: [], tag: null });
    }
    return rows.map(({ tag, ...rest }) => rest);
  }
  function milestoneRows(state) {
    const done = creditedSessions(state);
    const out = [];
    done.forEach((s, i) => { if (ORDINAL[i + 1]) out.push({ text: ORDINAL[i + 1] + ' session', day: s.day }); });
    const rev = done.find((s) => (s.rounds || []).some((r) => r.kind === 'revisit'));
    if (rev) out.push({ text: 'First revisit', day: rev.day });
    const mine = done.find((s) => s.start === 'manual');
    if (mine) out.push({ text: 'First session you started yourself', day: mine.day });
    return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  }
  function baselineView(state, o) {
    const base = o && o.baseline && state.sessions.find((s) => s.id === o.baseline);
    const pack = (s) => {
      const r = (s.rounds || [])[0];
      const fb = (s.rounds || []).map((x) => x.feedback).filter((f) => f && f.source === 'ai').pop();
      return { day: s.day, words: r && r.measures ? r.measures.words : null, lines: fb ? [fb.well, fb.try].filter(Boolean) : [] };
    };
    if (!base) return { first: null, latest: null };
    const later = creditedSessions(state).filter((s) => s.objective === o.id && s.at > base.at && (s.rounds || []).some((r) => r.kind === 'reassess')).pop();
    return { first: pack(base), latest: later ? pack(later) : null };
  }
  function trendView(state, oid) {
    const off = flag('trend') === false;
    const groups = new Map();
    for (const s of creditedSessions(state)) {
      if (oid && s.objective !== oid) continue;
      const r = (s.rounds || []).find((x) => x.measures && x.measures.quality === 'ok' && x.measures.speakSec >= 60 && Number.isFinite(x.measures.pauses));
      if (!r) continue;
      if (!groups.has(r.exercise)) groups.set(r.exercise, []);
      groups.get(r.exercise).push({ day: s.day, value: Math.round((r.measures.pauses / (r.measures.speakSec / 60)) * 10) / 10 });
    }
    let best = null;
    for (const [ex, points] of groups) if (!best || points.length > best.points.length || (points.length === best.points.length && /baseline|explain/.test(ex))) best = { ex, points };
    if (off) return { show: false, why: 'hidden', metric: 'pauses', points: [], caption: 'Not shown in this version.' };
    if (!best || best.points.length < 3) return { show: false, why: 'few', metric: 'pauses', points: [], caption: 'Your trend shows after three sessions.' };
    const name = best.ex === 'explain' ? 'explain-it' : /_baseline$/.test(best.ex) ? 'first-practice' : ((skill.exercises[best.ex] || {}).title || 'practice').toLowerCase();
    return { show: true, why: null, metric: 'pauses', points: best.points, caption: 'Pauses per minute in your ' + name + ' rounds. A rough guide, not a score.' };
  }
  function monthGrid(state, month, oid = null) {
    const today = local().day;
    const [y, m] = month.split('-').map(Number);
    const first = new Date(Date.UTC(y, m - 1, 1, 12));
    const last = new Date(Date.UTC(y, m, 0, 12));
    const lead = (first.getUTCDay() + 6) % 7; // weeks start on Monday
    const trail = (7 - last.getUTCDay()) % 7;
    const startDay = addDays(first.toISOString().slice(0, 10), -lead);
    const count = lead + last.getUTCDate() + trail;
    const practice = new Map();
    const byObj = new Map();
    for (const s of creditedSessions(state)) {
      const key = s.objective || 'none';
      if (!byObj.has(s.day)) byObj.set(s.day, {});
      byObj.get(s.day)[key] = (byObj.get(s.day)[key] || 0) + 1;
      if (oid && s.objective !== oid) continue;
      practice.set(s.day, (practice.get(s.day) || 0) + 1);
    }
    const ranges = pauseRanges(state);
    const upcoming = new Set(upcomingFor(state, today).filter((u) => !oid || !u.objective || u.objective === oid).map((u) => u.day));
    const days = [];
    for (let i = 0; i < count; i++) {
      const day = addDays(startDay, i);
      const lines = state.changes.filter((l) => l.day === day && (!oid || !l.objective || l.objective === oid));
      days.push({
        day, inMonth: day.slice(0, 7) === month, practice: practice.get(day) || 0,
        change: lines.some((l) => MAJOR.has(l.kind)), minorChange: lines.some((l) => !MAJOR.has(l.kind)),
        paused: inRanges(ranges, day), upcoming: day >= today && upcoming.has(day), today: day === today,
        byObjective: { ...(byObj.get(day) || {}) },
      });
    }
    return { label: MONTHS[m - 1] + ' ' + y, days };
  }
  function canAsk() {
    if (!discovery || typeof discovery.list !== 'function') return [];
    try {
      return (discovery.list({ caps: capsNow(), flags: typeof flags === 'function' ? flags() : flags }) || [])
        .map((e) => ({ id: e.id, title: e.title, examples: (e.examples || []).slice() }));
    } catch (_) { return []; }
  }
  function objectiveRows(st) {
    const rank = (o) => (o.primary ? 0 : o.status === 'active' ? 1 : 2);
    return objs(st).filter((o) => o.status !== 'removed').sort((a, b) => rank(a) - rank(b)).map((o) => {
      const done = creditedSessions(st).filter((s) => s.objective === o.id);
      const f = skill.focusAreas.find((x) => x.id === o.focus);
      const nextId = st.plan[o.id] && st.plan[o.id].next && st.plan[o.id].next.exercise;
      const nextScene = (nextId && scenarios.byId(nextId)) || scenarios.pick({ objective: o, sessions: sessionsOf(st, o.id), plan: st.plan[o.id], notes: [], today: local().day }).scene;
      return {
        id: o.id, kind: o.kind, label: labelOf(o), text: o.text, status: o.status, pausedUntil: o.pausedUntil || null, primary: Boolean(o.primary),
        focusLabel: f ? f.name : null, level: o.level[o.focus], sessions: done.length, minutes: Math.round(done.reduce((a, s) => a + (s.sec || 0), 0) / 60),
        lastDay: done.length ? done[done.length - 1].day : null, lastTry: lastTryOf(st, o.id), next: nextLine(nextScene),
      };
    });
  }
  function nextLine(scene) {
    if (!scene) return null;
    if (/_baseline$/.test(scene.id)) return 'Your starting point: one short prompt, 60 seconds';
    return scene.role.charAt(0).toUpperCase() + scene.role.slice(1);
  }
  function lastCheck(st) {
    const s = endedSessions(st).pop();
    if (!s) return null;
    const dg = s.diag || {};
    return { day: s.day, audioSec: Number.isFinite(dg.audioSec) ? dg.audioSec : null, pieces: Number.isFinite(dg.pieces) ? dg.pieces : null,
      turns: Number.isFinite(s.turns) ? s.turns : (s.rounds || []).length, fb: dg.fb || null, fbMs: Number.isFinite(dg.fbMs) ? dg.fbMs : null, fail: s.fail && s.fail !== 'none' ? s.fail : null };
  }

  // growth('YYYY-MM') or growth({ month, objective }).
  function growth(arg, objectiveArg = null) {
    const st = store.read();
    const me = sk(st), p = me.prefs;
    const month = arg && typeof arg === 'object' ? arg.month : arg;
    const oid0 = arg && typeof arg === 'object' ? arg.objective : objectiveArg;
    const oid = oid0 && objById(st, oid0) ? oid0 : null;
    const want = typeof month === 'string' && /^\d{4}-\d{2}$/.test(month) ? month : local().day.slice(0, 7);
    const done = creditedSessions(st);
    const prim = primaryOf(st);
    const shown = oid ? objById(st, oid) : prim;
    const focus = shown ? shown.focus : me.focus, level = shown ? shown.level[shown.focus] : me.level[me.focus];
    const rec = recommendFrom(st);
    return {
      on: me.on, status: store.status && !store.status().ok ? 'unrecognised' : 'ok',
      goal: me.goal ? me.goal.text : null, focus: me.focus, topic: me.topic,
      prefs: { minutes: p.minutes, cues: { ...p.cues }, maxPerDay: p.maxPerDay, moreThanOne: p.moreThanOne,
        window: p.window ? { ...p.window } : null, pauseUntil: p.pauseUntil, tone: p.tone },
      totals: { minutes: Math.round(done.reduce((a, s) => a + (s.sec || 0), 0) / 60), sessions: done.length, days: new Set(done.map((s) => s.day)).size },
      month: monthGrid(st, want, oid),
      objective: { text: skill.objectiveOf(focus, level), level, focus },
      noticed: noticedRows(st).map(({ objective, also, ...rest }) => rest),
      milestones: milestoneRows(st),
      baseline: baselineView(st, shown),
      trend: trendView(st, oid),
      changes: changeRows(st),
      discovery: { tipsOff: Boolean(st.discovery.tipsOff) },
      canAsk: canAsk(),
      objectives: objectiveRows(st),
      recommend: rec ? { objective: rec.objective, label: rec.label, line: rec.line, why: rec.why } : null,
      last: lastCheck(st),
    };
  }
  function day(dayId) {
    const st = store.read();
    const today = local().day;
    // Every ended session is listed (and deletable); credit decides only the
    // calendar marker and the totals.
    const sessions = endedSessions(st).filter((s) => s.day === dayId).map((s) => {
      const rounds = s.rounds || [];
      const ai = rounds.filter((r) => r.feedback && r.feedback.source === 'ai').pop();
      const fb = (ai || rounds[rounds.length - 1] || { feedback: EMPTY_FEEDBACK() }).feedback;
      const qual = rounds.some((r) => r.measures.quality === 'noisy') ? 'noisy' : rounds.length && rounds.every((r) => r.measures.quality === 'ok') ? 'ok' : 'unknown';
      const first = rounds[0];
      const o = s.objective ? objById(st, s.objective) : null;
      const sc = s.scenario ? scenarios.byId(s.scenario) : null;
      return {
        id: s.id, at: new Date(s.at + s.tz * MIN).toISOString().slice(0, 19),
        minutes: s.sec ? Math.max(1, Math.round(s.sec / 60)) : s.plan, plan: s.plan, start: s.start,
        exercise: sessionTitle(st, s), objective: first && first.focus && first.level ? skill.objectiveOf(first.focus, first.level) : null,
        credit: s.credit, end: s.end,
        feedback: { source: fb.source, well: fb.well, evidence: fb.evidence, try: fb.try },
        measures: { speakSec: Math.round(rounds.reduce((a, r) => a + (r.measures.speakSec || 0), 0)),
          words: rounds.reduce((a, r) => a + (r.measures.words || 0), 0), quality: qual },
        useful: s.useful,
        objectiveLabel: o ? labelOf(o) : null,
        scenario: sc && sc.id !== 'context' ? sc.role : null,
        turns: Number.isFinite(s.turns) ? s.turns : rounds.length,
      };
    });
    const rows = changeRows(st).filter((l) => l.day === dayId);
    const upcoming = upcomingFor(st, today).filter((u) => u.day === dayId).map((u) => ({ kind: u.kind, text: u.text }));
    return { day: dayId, sessions, changes: rows, upcoming, paused: inRanges(pauseRanges(st), dayId) };
  }
  // "What do you remember?" in plain sentences, from the person's own data.
  function remember() {
    const st = store.read();
    const me = sk(st);
    const lines = [];
    const live = objs(st).filter((o) => o.status !== 'removed');
    if (!me.on && !st.sessions.length && !live.length) return ['Nothing yet. Once you set up speaking practice, I keep what you are working on and how your sessions go, on this computer only.'];
    for (const o of live) {
      const f = skill.focusAreas.find((x) => x.id === o.focus);
      const own = o.text !== OBJECTIVE_LABELS[o.kind] && o.kind !== 'custom' ? ' In your words: "' + o.text + '".' : o.kind === 'custom' ? '' : '';
      lines.push((o.primary ? 'Your main objective: ' : 'Also: ') + (o.kind === 'custom' ? '"' + o.text + '"' : labelOf(o)) + (o.status === 'paused' ? ' (paused)' : '') + '.' + own
        + ' Working on ' + f.name.toLowerCase() + ': ' + skill.objectiveOf(o.focus, o.level[o.focus]));
      if (o.topic) lines.push('Exercises there are about ' + skill.toYou(o.topic) + '.');
    }
    lines.push('Sessions are ' + me.prefs.minutes + (me.prefs.minutes === 1 ? ' minute.' : ' minutes.'));
    if (pausedOn(st, local().day)) lines.push('Offers are paused until ' + dayWords(me.prefs.pauseUntil) + '.');
    const done = creditedSessions(st);
    if (done.length) {
      const days = new Set(done.map((s) => s.day)).size;
      lines.push('You have practised ' + done.length + (done.length === 1 ? ' time' : ' times') + ' on ' + days + (days === 1 ? ' day.' : ' days.'));
    }
    for (const n of noticedRows(st)) {
      if (n.source !== 'nus' || n.status !== 'active') continue;
      lines.push('Nūs\'s read, from ' + n.evidence + (n.evidence === 1 ? ' session: ' : ' sessions: ') + n.text + (n.recurring ? ' It came up in 2 of your last 4 sessions.' : '') + (n.also.length ? ' It also showed up in ' + n.also.join(' and ') + '.' : ''));
    }
    lines.push('You can see and delete all of it in My Nūs.');
    return lines;
  }
  // "Why this skill?"
  function why() {
    const st = store.read();
    const me = sk(st);
    const o = primaryOf(st);
    if (!me.on && !o) return 'Speaking practice is off. You can set it up from My Nūs or the Knot\'s menu.';
    const parts = [];
    if (me.since) parts.push('You set up speaking practice on ' + dayWords(local(me.since).day) + '.');
    if (!o) { parts.push('There is nothing to practise yet: add an objective in My growth.'); return parts.join(' '); }
    parts.push('Your main objective is ' + (o.kind === 'custom' ? '"' + o.text + '"' : labelOf(o)) + (o.kind !== 'custom' && o.text !== OBJECTIVE_LABELS[o.kind] ? ', in your words: "' + o.text + '"' : '') + '.');
    const f = skill.focusAreas.find((x) => x.id === o.focus);
    const last = st.changes.filter((l) => l.kind === 'focus' && (!l.objective || l.objective === o.id)).sort((a, b) => b.at - a.at)[0];
    const reason = !last ? 'it is where everyone starts' : last.by === 'nus' ? 'your first session pointed there' : 'you asked for it';
    parts.push('Exercises work on "' + f.name + '" because ' + reason + '.');
    return parts.join(' ');
  }

  const objectives = { list, add, edit, setPrimary, pause: pauseObjective, resume: resumeObjective, remove, recommend };
  return {
    offer: { consider, shown, answer, blocksOthersUntil },
    objectives,
    recommend,
    session: { start, reply, turnDone, retryTurn, wrapUp, feedback, pause, resume, giveBack, end, recover, state, useful },
    view: { growth, day, remember, why },
    memory: { correctNote, deleteNote, deleteSession, reset, setOn, setup, deleteAll },
    setup, recover,
  };
}

module.exports = {
  createEngine, collapseRepeats, STALE_CARD_MS, MAX_WORDS_PER_SEC, ROUND_SPOKE_SEC, TURN_RULES, CANCEL_WAIT_MS, LAST_TURN_MS,
  BUDGET, COACH_GAP_MS, OTHER_GAP_MS, IGNORE_MS, DISPLACED_COSTS_MS, WORK_MIN, PARTIAL_SEC, FEEDBACK_WAIT_MS, REPLY_WAIT_MS,
  STALE_SESSIONS, STALE_DAYS, REVISIT_STEPS, REASSESS_DAYS,
};
