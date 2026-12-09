'use strict';
// The change log of the growth file (0.1.43, coach-prefs). Pure: no disk, no Date.now(). Current
// values live in skills.speaking.prefs; this log sits beside them in the same file and says what
// changed, when, from what, to what, who asked, and whether it is temporary.
//
// A line: { id, at, day, kind, from, to, by: 'you'|'nus_accepted'|'expiry', temp, until, active, major }
// It never holds the sentence a change came from, nor the reason ("exams"). goal and topic keep the
// person's words because those words are the setting; scrub() blanks them when they are deleted.

const KINDS = ['goal', 'focus', 'topic', 'minutes', 'cues', 'frequency', 'window', 'tone', 'pause', 'resume',
  'coach_on', 'coach_off', 'note_corrected', 'objective_met', 'reassess_due', 'tips', 'voice', 'caption',
  'objective_added', 'objective_removed', 'objective_paused', 'objective_resumed', 'objective_primary', 'objective_edited'];
// Always on the calendar. The rest show there only with the page's "Show changes" filter on, and
// always in the Changes list.
const MAJOR = new Set(['goal', 'focus', 'pause', 'resume', 'cues', 'coach_on', 'coach_off', 'objective_met',
  'objective_added', 'objective_removed', 'objective_paused', 'objective_resumed', 'objective_primary']);
const major = (kind) => MAJOR.has(kind);

// ---- time: local days from an injected clock --------------------------------------------------
// now: epoch ms, or a function returning it. tz: minutes east of UTC (a number), an IANA zone (a
// string), or missing for this computer's own zone.
const nowMs = (now) => (typeof now === 'function' ? Number(now()) : Number(now));
const pad = (n) => String(n).padStart(2, '0');
function localParts(ms, tz) {
  if (typeof tz === 'number' && Number.isFinite(tz)) {
    const d = new Date(ms + tz * 60000);
    return { y: d.getUTCFullYear(), m: d.getUTCMonth() + 1, d: d.getUTCDate(), wd: d.getUTCDay(), hh: d.getUTCHours(), mi: d.getUTCMinutes() };
  }
  if (typeof tz === 'string' && tz) {
    try {
      const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
      const p = {}; for (const x of f.formatToParts(new Date(ms))) p[x.type] = x.value;
      const y = Number(p.year), m = Number(p.month), d = Number(p.day);
      return { y, m, d, wd: new Date(Date.UTC(y, m - 1, d)).getUTCDay(), hh: Number(p.hour) % 24, mi: Number(p.minute) };
    } catch { /* unknown zone: fall through to the computer's own */ }
  }
  const d = new Date(ms);
  return { y: d.getFullYear(), m: d.getMonth() + 1, d: d.getDate(), wd: d.getDay(), hh: d.getHours(), mi: d.getMinutes() };
}
const localDay = (now, tz) => { const p = localParts(nowMs(now), tz); return p.y + '-' + pad(p.m) + '-' + pad(p.d); };
const isDay = (s) => typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s);
function addDays(day, n) {
  const [y, m, d] = day.split('-').map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.getUTCFullYear() + '-' + pad(t.getUTCMonth() + 1) + '-' + pad(t.getUTCDate());
}
const weekdayOf = (day) => { const [y, m, d] = day.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay(); };
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
// "Friday, December 11"
function dayWords(day) { const [, m, d] = day.split('-').map(Number); return WEEKDAYS[weekdayOf(day)] + ', ' + MONTHS[m - 1] + ' ' + d; }

// ---- words for a line, for the Changes list and the day panel ---------------------------------
const FOCUS_WORDS = { point: 'one clear point', shorter: 'say it shorter', steady: 'steady delivery', story: 'storytelling' };
const TONE_WORDS = { gentle: 'gentle', plain: 'plain', direct: 'direct' };
const CUE_WORDS = { work: 'after a long stretch', drift: 'when a feed opens', morning: 'in the morning' };
function clock(hhmm) {
  if (!hhmm) return '';
  const [h, mi] = hhmm.split(':').map(Number);
  if (h === 12 && mi === 0) return 'noon';
  if (h === 0 && mi === 0) return 'midnight';
  const ap = h >= 12 ? 'pm' : 'am'; const h12 = h % 12 || 12;
  return h12 + (mi ? ':' + pad(mi) : '') + ' ' + ap;
}
function windowWords(w) {
  if (!w || (!w.from && !w.to)) return 'any time';
  if (w.from && w.to) return 'between ' + clock(w.from) + ' and ' + clock(w.to);
  return w.from ? 'after ' + clock(w.from) : 'before ' + clock(w.to);
}
function cueWords(c) {
  if (!c || typeof c !== 'object') return '';
  const on = Object.keys(CUE_WORDS).filter((k) => c[k]);
  if (!on.length) return 'only when you ask';
  if (on.length === 3) return 'all moments';
  return on.map((k) => CUE_WORDS[k]).join(' and ');
}
function freqWords(v) {
  if (v && typeof v === 'object') return (v.maxPerDay === 1 ? 'one offer a day' : 'up to two offers a day') + (v.moreThanOne ? ', more than one practice a day' : '');
  return String(v == null ? '' : v);
}
function valueWords(kind, v) {
  if (v === 'removed') return 'removed';
  switch (kind) {
    case 'minutes': return v == null ? '' : v + ' min';
    case 'focus': return FOCUS_WORDS[v] || '';
    case 'tone': return TONE_WORDS[v] || '';
    case 'window': return windowWords(v);
    case 'cues': return cueWords(v);
    case 'frequency': return freqWords(v);
    case 'goal': case 'topic': return v == null ? 'none' : String(v);
    default: return v == null ? '' : String(v);
  }
}
const NAMES = { minutes: 'Session length', focus: 'Focus', tone: 'Feedback tone', window: 'Times', cues: 'When Nūs offers', frequency: 'How often', goal: 'Goal', topic: 'Exercises about' };
const objName = (v) => (v && typeof v === 'object' && v.label ? String(v.label) : 'an objective');
const objText = (v) => (v && typeof v === 'object' ? String(v.text != null ? v.text : v.label || '') : '');
function describe(line) {
  if (!line) return '';
  const k = line.kind;
  const tail = line.temp && isDay(line.until) ? ', until ' + dayWords(line.until) : '';
  switch (k) {
    case 'pause': return isDay(line.to) ? 'Offers paused until ' + dayWords(line.to) : 'Offers paused';
    case 'resume': return line.by === 'expiry' ? 'Pause ended, offers back' : 'Offers back on';
    case 'coach_on': return 'Speaking practice turned on';
    case 'coach_off': return 'Speaking practice turned off';
    case 'tips': return line.to ? 'Tips turned on' : 'Tips turned off';
    case 'voice': return line.to ? 'Practice spoken out loud' : 'Practice shown, not spoken';
    case 'caption': return line.to ? 'Words heard shown during practice' : 'Words heard hidden during practice';
    case 'objective_added': return 'Objective added: ' + objName(line.to);
    case 'objective_removed': return 'Objective removed: ' + objName(line.from);
    case 'objective_paused': return objName(line.to) + ' paused' + (line.to && isDay(line.to.pausedUntil) ? ' until ' + dayWords(line.to.pausedUntil) : '');
    case 'objective_resumed': return objName(line.to) + (line.by === 'expiry' ? ' back after its pause' : ' back on');
    case 'objective_primary': return 'Main objective: ' + (line.from ? objName(line.from) + ' to ' : '') + objName(line.to);
    case 'objective_edited': return 'Objective renamed: ' + objText(line.from) + ' to ' + objText(line.to);
    case 'note_corrected': return 'A note was marked not right';
    case 'objective_met': return 'Objective met';
    case 'reassess_due': return 'Check-in on the first exercise';
    default: {
      const name = NAMES[k] || k;
      const from = valueWords(k, line.from), to = valueWords(k, line.to);
      return name + ': ' + (from ? from + ' to ' : '') + (to || 'none') + tail;
    }
  }
}

// ---- reading the log --------------------------------------------------------------------------
const rows = (state) => (state && Array.isArray(state.changes) ? state.changes : []);
const view = (l) => ({ id: l.id, at: l.at, day: l.day, kind: l.kind, from: l.from, to: l.to, by: l.by, temp: !!l.temp, until: l.until || null, active: !!l.active, major: major(l.kind), text: describe(l) });
// filter: 'all' (default), 'major', 'minor', a kind, or an array of kinds. objective: an id, for the
// lines about that one objective. Newest first.
function list(state, { filter = 'all', objective = null } = {}) {
  const want = Array.isArray(filter) ? new Set(filter) : null;
  const about = (l) => [l.from, l.to].some((v) => v && typeof v === 'object' && v.id === objective);
  return rows(state).filter((l) => {
    if (objective && !about(l)) return false;
    if (want) return want.has(l.kind);
    if (filter === 'major') return major(l.kind);
    if (filter === 'minor') return !major(l.kind);
    if (filter && filter !== 'all') return l.kind === filter;
    return true;
  }).map(view).sort((a, b) => b.at - a.at);
}
// The changes that happened on one local day, oldest first.
function forDay(state, day) { return rows(state).filter((l) => l.day === day).map(view).sort((a, b) => a.at - b.at); }
// What is planned and not done yet, from today on: a pause ending, a temporary change ending, a
// reassessment. Never drawn as done.
function upcoming(state, today) {
  const out = [];
  const sp = state && state.skills && state.skills.speaking;
  const p = sp && sp.prefs;
  if (p && isDay(p.pauseUntil) && p.pauseUntil >= today) out.push({ day: p.pauseUntil, kind: 'pause_end', text: 'Offers come back' });
  const objs = sp && Array.isArray(sp.objectives) ? sp.objectives : [];
  for (const o of objs) if (o && o.status === 'paused' && isDay(o.pausedUntil) && o.pausedUntil >= today) out.push({ day: o.pausedUntil, kind: 'objective_back', objective: o.id, text: (o.kind === 'custom' ? String(o.text || '') : o.text || 'An objective') + ' comes back' });
  for (const l of rows(state)) if (l.active && l.temp && isDay(l.until) && l.until >= today && l.kind !== 'pause' && !/^objective_/.test(l.kind)) out.push({ day: l.until, kind: 'temp_end', text: (NAMES[l.kind] || l.kind) + ' goes back to ' + valueWords(l.kind, l.from) });
  const due = state && state.plan && state.plan.speaking && state.plan.speaking.reassessDue;
  if (isDay(due) && due >= today) out.push({ day: due, kind: 'reassess', text: 'Check-in on the first exercise' });
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

// Deleting or editing a personal detail (the goal, the topic) blanks it in every old line, so it
// is gone from the history too. Matches the whole value or a value that contains it, ignoring case
// and spacing. Returns how many fields were blanked.
const squash = (s) => String(s).toLowerCase().replace(/\s+/g, ' ').trim();
function scrub(draft, text) {
  const needle = squash(text || '');
  if (!needle || !draft || !Array.isArray(draft.changes)) return 0;
  let n = 0;
  for (const l of draft.changes) for (const f of ['from', 'to']) {
    if (typeof l[f] === 'string' && l[f] !== 'removed' && squash(l[f]).includes(needle)) { l[f] = 'removed'; n++; }
  }
  return n;
}

// Deleting or forgetting the goal or topic blanks every line of that kind, earlier values
// included (editing keeps the old value in history). Writes 'removed' in from and to. Returns how
// many fields were blanked.
function scrubKind(draft, kinds) {
  const want = new Set(Array.isArray(kinds) ? kinds : [kinds]);
  if (!draft || !Array.isArray(draft.changes)) return 0;
  let n = 0;
  for (const l of draft.changes) if (want.has(l.kind)) for (const f of ['from', 'to']) {
    if (l[f] != null && l[f] !== 'removed') { l[f] = 'removed'; n++; }
  }
  return n;
}

// A new line, written into the draft. Ids are unique within the log.
function add(draft, { at, day, kind, from = null, to = null, by = 'you', temp = false, until = null, active = true }) {
  if (!KINDS.includes(kind)) throw new Error('changes: unknown kind');
  if (!Array.isArray(draft.changes)) draft.changes = [];
  const ids = new Set(draft.changes.map((l) => l.id));
  let n = draft.changes.length, id;
  do { id = 'c' + Number(at).toString(36) + '-' + n++; } while (ids.has(id));
  const line = { id, at: Number(at), day, kind, from: clone(from), to: clone(to), by, temp: !!temp, until: temp && isDay(until) ? until : null, active: !!active, major: major(kind) };
  draft.changes.push(line);
  return line;
}
const clone = (v) => (v && typeof v === 'object' ? JSON.parse(JSON.stringify(v)) : v);

module.exports = {
  KINDS, MAJOR, major, list, forDay, upcoming, scrub, scrubKind, add, describe, valueWords,
  // time helpers shared with prefs.js and discovery.js
  nowMs, localParts, localDay, addDays, weekdayOf, dayWords, isDay, clock, windowWords, WEEKDAYS,
};
