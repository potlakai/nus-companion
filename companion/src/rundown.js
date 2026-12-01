'use strict';
// The morning list: one to three rows, built only from things the person set
// up themselves, in a fixed order (storyboard section 4):
//   1. a reminder they set, due today, earliest first
//   2. confirmed tasks due today
//   3. the one nearest dated task in the next seven days
//   4. their weekly goal, then undated tasks they picked
//   5. one "pick up where you left off" row from the diary
// Each row says what it is, an honest time label and where it came from.
//
// It never makes up work: a goal stays "This week" and never becomes a
// deadline, a task is shown in the person's own words, an old date is never
// moved to today, and an empty input gives an empty list (the caller then
// shows nothing on an automatic run).
//
// Pure: no files, no clock of its own, no model, no network.
const { calendarDay, addDays, longDate, shortDate, UPCOMING_DAYS } = require('./todo');

const MAX_ROWS = 3;
const ASK_MAX = 80;

function pad(n) { return String(n).padStart(2, '0'); }
// The day on this computer's clock, as the person sees it.
function localDay(t) { const d = new Date(t); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
// "10:30 AM".
function clock(t) {
  const d = new Date(t);
  let h = d.getHours(); const pm = h >= 12; h = h % 12 || 12;
  return h + ':' + pad(d.getMinutes()) + ' ' + (pm ? 'PM' : 'AM');
}
function tidy(text) { return String(text || '').replace(/\s+/g, ' ').trim(); }
// "submit the joins lab" -> "Submit the joins lab." The words stay theirs.
function sentence(text) {
  const t = tidy(text);
  if (!t) return '';
  const first = t[0].toLocaleUpperCase() + t.slice(1);
  return /[.!?…)"']$/u.test(first) ? first : first + '.';
}
function sameText(text) { return tidy(text).toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); }
function validDay(value) { try { return calendarDay(value); } catch (_) { return null; } }
function nowValue(now) { const t = typeof now === 'function' ? now() : now; return Number.isFinite(t) ? t : null; }

// today: the person's local day, YYYY-MM-DD.
// now: ms (or a function giving ms); a reminder already past is left out.
// tasks: todo.list(today) rows. reminders: [{ id, at, what, kind }].
// goal: { text, until } or null. leftOff: the diary's { lastAsk, app, when }.
// -> [{ text, when, source, kind, id }], at most 3.
function rundown({ today, now = null, tasks = [], reminders = [], goal = null, leftOff = null } = {}) {
  calendarDay(today);
  const at = nowValue(now);
  const rows = [];
  const seen = new Set();
  function add(text, when, source, kind, id) {
    if (rows.length >= MAX_ROWS) return;
    const key = sameText(text);
    if (!key || seen.has(key)) return;
    seen.add(key);
    rows.push({ text: sentence(text), when, source, kind, id: id === undefined ? null : id });
  }

  // 1. Reminders they set for today. Timers are not plans.
  const todays = (Array.isArray(reminders) ? reminders : [])
    .filter((r) => r && r.kind !== 'timer' && Number.isFinite(r.at) && tidy(r.what) && localDay(r.at) === today && (at === null || r.at >= at))
    .sort((a, b) => a.at - b.at);
  for (const r of todays) add(r.what, 'Today ' + clock(r.at), 'Your reminder', 'reminder', r.id);

  const list = (Array.isArray(tasks) ? tasks : []).filter((t) => t && tidy(t.label) && (t.due === null || t.due === undefined || validDay(t.due)));
  // A date the person changed says so in place of the source, as in the storyboard.
  const from = (t) => (t.revisedByUser ? 'Date updated by you' : tidy(t.source) || 'My list');

  // 2. Due today.
  for (const t of list.filter((x) => x.due === today)) add(t.label, 'Due today', from(t), 'task', t.id);

  // 3. The one nearest dated task this coming week.
  const lastDay = addDays(today, UPCOMING_DAYS);
  const next = list.filter((x) => x.due && x.due > today && x.due <= lastDay).sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0))[0];
  if (next) add(next.label, 'Due ' + shortDate(next.due), from(next), 'task', next.id);

  // 4. The weekly goal, until its week is over, then undated tasks they picked.
  if (goal && tidy(goal.text)) {
    const until = goal.until === undefined || goal.until === null ? null : validDay(goal.until);
    const current = goal.until === undefined || goal.until === null ? true : Boolean(until && today <= until);
    if (current) add(goal.text, 'This week', 'Your weekly goal', 'goal', goal.id);
  }
  for (const t of list.filter((x) => x.due === null || x.due === undefined)) add(t.label, 'My list', from(t), 'task', t.id);

  // 5. Where they left off: their last ask, as they said it.
  if (leftOff && tidy(leftOff.lastAsk)) {
    let ask = tidy(leftOff.lastAsk).replace(/[.?!\s]+$/, '');
    if (ask.length > ASK_MAX) ask = ask.slice(0, ASK_MAX - 1).replace(/\s+\S*$/, '') + '…';
    const app = tidy(leftOff.app);
    const when = tidy(leftOff.when).replace(/^On /, '') || 'Before';
    add('You asked about "' + ask + '"' + (app ? ' in ' + app : '') + '.', when, 'Your diary', 'resume', null);
  }
  return rows;
}

// The plain text typed into a note: the long date, then numbered rows.
// '' when there is nothing, so an automatic run writes nothing.
function renderText(rows, { today } = {}) {
  if (!Array.isArray(rows) || !rows.length) return '';
  const lines = [longDate(today)];
  rows.forEach((r, i) => lines.push((i + 1) + '. ' + r.text + ' · ' + r.when + ' · ' + r.source));
  return lines.join('\n');
}

// The same rows, short, for a bubble: no date and no source.
function renderCard(rows) {
  if (!Array.isArray(rows) || !rows.length) return '';
  return rows.map((r, i) => (i + 1) + '. ' + r.text + ' · ' + r.when).join('\n');
}

module.exports = { rundown, renderText, renderCard, MAX_ROWS };
