'use strict';
// A pasted list or a small note, turned into lines the person can confirm.
//
// This only proposes. Nothing here saves anything: each candidate goes in front
// of the person, and only the ones they pick reach todo.js confirmTask. So the
// rules lean toward leaving a line out (a heading, "CS major", a question, a
// long sentence) and never toward making one up: the label is the person's own
// words with the list marker and the date words taken off, and a date is only
// one they wrote.
//
// Dates are the forms students write: "Dec 1", "December 4", "4th of Dec",
// "12/1", "12/01/2026", "2026-12-01", "Dec 3 at 5 pm" (the day is kept, the time
// is only shown back). A weekday, "today" or "tomorrow" is turned into a full
// date to show the person, marked needsConfirm. A date with no year takes the
// next one on or after today, and is marked needsConfirm when that is more than
// six months away, since it is more likely a stale line than a far deadline.
//
// Nothing here calls a model or the network. A line that looks like a password,
// card number or ID is skipped (memory.js looksSensitive).
const crypto = require('crypto');
const { calendarDay, addDays, addMonths, weekdayOf, LABEL_MAX, holdsSecret } = require('./todo');

const MAX_CANDIDATES = 40;
const LINE_MAX = 300;
// A line with no list marker and no date is a task only when it is short.
const PLAIN_MAX_WORDS = 15;
const CONFIRM_AFTER_MONTHS = 6;

const MONTH_NUMBER = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const WEEKDAY_NUMBER = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };

const MONTH = '(?<mon>jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)';
// "at 5 pm", "5:30pm", "by 11:59 p.m.", "at noon": shown back, never stored.
const TIME = '(?:\\s*,?\\s*(?:at|by|@)?\\s*\\d{1,2}(?::\\d{2})?\\s*(?:am|pm|a\\.m\\.|p\\.m\\.)(?![a-z])'
  + '|\\s*,?\\s*(?:at|by|@)\\s*\\d{1,2}:\\d{2}(?!\\d)'
  + '|\\s*,?\\s*(?:at|by)\\s+(?:noon|midnight)\\b)?';
// "due", "due by", "on", "by" in front of a date come off with it.
const LEAD = '(?:\\b(?:due|deadline)\\b\\s*:?\\s*)?(?:\\b(?:on|by)\\s+)?';
// Tried in this order; a later pattern never takes words an earlier one took.
const PATTERNS = [
  ['iso', new RegExp(LEAD + '(?<w>\\b(?<y>\\d{4})-(?<m>\\d{2})-(?<d>\\d{2})\\b' + TIME + ')', 'gi')],
  ['numeric', new RegExp(LEAD + '(?<w>(?<![\\d/.])(?<m>\\d{1,2})\\/(?<d>\\d{1,2})(?:\\/(?<y>\\d{4}|\\d{2}))?(?![\\d/])' + TIME + ')', 'gi')],
  ['month-day', new RegExp(LEAD + '(?<w>\\b' + MONTH + '\\.?\\s+(?<d>\\d{1,2})(?:st|nd|rd|th)?(?!\\d)(?!:\\d)(?:,?\\s+(?<y>\\d{4})(?!\\d))?' + TIME + ')', 'gi')],
  ['day-month', new RegExp(LEAD + '(?<w>\\b(?<d>\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?' + MONTH + '\\b\\.?(?:,?\\s+(?<y>\\d{4})(?!\\d))?' + TIME + ')', 'gi')],
  ['relative', new RegExp(LEAD + '(?<w>\\b(?<rel>today|tonight|tomorrow|tomorow|tmrw|tmr)\\b' + TIME + ')', 'gi')],
  // "sat" and "sun" are left out on purpose: "SAT prep", "sun screen".
  ['weekday', new RegExp(LEAD + '(?<w>\\b(?:(?<which>this|next)\\s+)?(?<wd>monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues?|weds?|thu(?:rs?)?|fri)\\b\\.?' + TIME + ')', 'gi')],
];

// Lines that are about the person, not something to do ("CS major",
// "I'm a sophomore", "Name: Maya").
const IDENTITY = [
  /^(?:i'?m|i am)\b/i,
  /^(?:my name|name|pronouns|major|minor|school|university|college|year|grade|email|phone|gpa|address|birthday)\s*(?::|is\b)/i,
  /^class of \d{2,4}\b/i,
  /\b(?:major|minor)\s*$/i,
  /^(?:freshman|sophomore|junior|senior|first[- ]year|grad student|undergrad)(?:\s+(?:year|at|in)\b|\s*$)/i,
];
const HEADING_WORDS = /^(?:to ?-?do(?:s| list)?|tasks?|notes?|reminders?|this week|next week|today|tomorrow|week \d+|homework|assignments?)$/i;

function pad(n) { return String(n).padStart(2, '0'); }
function dayOf(y, m, d) {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null;
  const s = String(y).padStart(4, '0') + '-' + pad(m) + '-' + pad(d);
  try { return calendarDay(s); } catch (_) { return null; }
}
// The next date with this month and day on or after today (Feb 29 waits for a leap year).
function nextOccurrence(today, m, d) {
  const start = Number(today.slice(0, 4));
  for (let y = start; y <= start + 8; y++) {
    const s = dayOf(y, m, d);
    if (s && s >= today) return s;
  }
  return null;
}

// The list marker off the front: bullets, numbers, checkboxes.
function stripMarker(raw) {
  let text = raw.trim();
  let marked = false, checked = false, m;
  if ((m = /^(?:[-*+•·▪◦‣\u2013\u2014>]|\d{1,3}[.)])\s+/u.exec(text))) { marked = true; text = text.slice(m[0].length); }
  if ((m = /^\[([ xX✓✔-]?)\]\s*/u.exec(text))) { marked = true; checked = /[xX✓✔]/u.test(m[1]); text = text.slice(m[0].length); }
  else if ((m = /^([☐□☑✅✔✓])️?\s*/u.exec(text))) { marked = true; checked = m[1] !== '☐' && m[1] !== '□'; text = text.slice(m[0].length); }
  if (/^~~.+~~$/.test(text)) checked = true;
  text = text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').trim();
  return { text, marked, checked };
}

// Each date in the line: { start, end, words, due, explicit, needsConfirm }.
function findDates(text, today) {
  const found = [];
  for (const [kind, pattern] of PATTERNS) {
    pattern.lastIndex = 0;
    let m;
    while ((m = pattern.exec(text))) {
      const start = m.index, end = m.index + m[0].length;
      if (!m[0].length) { pattern.lastIndex++; continue; }
      if (found.some((f) => start < f.end && end > f.start)) continue;
      const g = m.groups;
      let due = null, explicit = true, needsConfirm = false;
      if (kind === 'relative') {
        explicit = false; needsConfirm = true;
        due = /^(?:today|tonight)$/i.test(g.rel) ? today : addDays(today, 1);
      } else if (kind === 'weekday') {
        explicit = false; needsConfirm = true;
        const target = WEEKDAY_NUMBER[g.wd.slice(0, 3).toLowerCase()];
        let ahead = (target - weekdayOf(today) + 7) % 7;
        if (g.which && g.which.toLowerCase() === 'next') ahead += 7;
        due = addDays(today, ahead);
      } else {
        const month = kind === 'iso' || kind === 'numeric' ? Number(g.m) : MONTH_NUMBER[g.mon.slice(0, 3).toLowerCase()];
        const day = Number(g.d);
        if (g.y) {
          const year = g.y.length === 2 ? 2000 + Number(g.y) : Number(g.y);
          due = dayOf(year, month, day);
          // A full date already gone is likely a stale line: ask.
          needsConfirm = Boolean(due && due < today);
        } else {
          due = nextOccurrence(today, month, day);
          needsConfirm = Boolean(due && due > addMonths(today, CONFIRM_AFTER_MONTHS));
        }
      }
      // "Feb 30" is not a date: the words stay in the label.
      if (!due) continue;
      found.push({ start, end, words: g.w.trim(), due, explicit, needsConfirm });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

function tidyLabel(text) {
  let t = text.replace(/\(\s*\)|\[\s*\]/g, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/\s+([,;:])/g, '$1');
  t = t.replace(/^[\s:;,|\-\u2013\u2014.]+/u, '').replace(/[\s:;,|\-\u2013\u2014]+$/u, '').trim();
  // "Calc exam due" with the date gone reads as "Calc exam".
  t = t.replace(/\s+(?:due|deadline)$/i, '').trim();
  return t;
}
function cut(text, max) {
  if (text.length <= max) return text;
  const head = text.slice(0, max - 1);
  const space = head.lastIndexOf(' ');
  return (space > max / 2 ? head.slice(0, space) : head).replace(/[\s,;:]+$/, '') + '…';
}
function hashKey(text) { return crypto.createHash('sha1').update(text).digest('hex').slice(0, 12); }
function normalise(text) { return text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim(); }

function notATask(text, raw, marked, hasDate) {
  if (!/\p{L}/u.test(text)) return true;
  if (/^#{1,6}\s/.test(raw.trim())) return true;
  if (/:\s*$/.test(text)) return true;
  if (HEADING_WORDS.test(text.replace(/[.!]+$/, ''))) return true;
  if (/\?\s*$/.test(text)) return true;
  if (/^\S+$/.test(text) && /(?:\/\/|www\.|@)/i.test(text)) return true;
  if (!hasDate && IDENTITY.some((re) => re.test(text))) return true;
  if (!marked && !hasDate && text.split(/\s+/).length > PLAIN_MAX_WORDS) return true;
  return false;
}

// text: what the person pasted or the note's words. today: their local day.
// -> [{ key, line, label, due, dueWords, needsConfirm }], at most 40.
function extractLines(text, { today } = {}) {
  calendarDay(today);
  const out = [];
  const keys = new Set();
  const seen = new Set();
  for (const raw of String(text || '').split(/\r?\n/)) {
    if (out.length >= MAX_CANDIDATES) break;
    if (!raw.trim()) continue;
    // Only a line that holds the secret itself is skipped (todo.js holdsSecret):
    // "renew passport Dec 12" is a task, "passport number X1234567" is not kept.
    if (holdsSecret(raw)) continue;
    const { text: body, marked, checked } = stripMarker(raw);
    // A ticked box is already done.
    if (checked || !body) continue;
    const dates = findDates(body, today);
    if (notATask(body, raw, marked, dates.length > 0)) continue;

    let label = body, due = null, dueWords = null, needsConfirm = false;
    if (dates.length) {
      const days = new Set(dates.map((d) => d.due));
      if (days.size === 1) {
        // One date, or the same day said twice ("Thursday Dec 3").
        due = dates[0].due;
        const explicit = dates.filter((d) => d.explicit);
        needsConfirm = explicit.length ? explicit.some((d) => d.needsConfirm) : true;
        dueWords = dates.map((d) => d.words).join(' ');
        let rest = '', at = 0;
        for (const d of dates) { rest += body.slice(at, d.start) + ' '; at = d.end; }
        label = rest + body.slice(at);
      } else {
        // Two different dates: no telling which is the deadline, so none is set.
        needsConfirm = true;
        dueWords = dates.map((d) => d.words).join(' / ');
      }
    }
    label = cut(tidyLabel(label), LABEL_MAX);
    if (!/\p{L}/u.test(label) || HEADING_WORDS.test(label)) continue;

    // The key is the label without its date, so the same list pasted again
    // gives the same keys, and a line whose date changed in the note still
    // finds its task (the caller can then ask which date is right). Two lines
    // with the same words in one paste are told apart by their date.
    const words = normalise(label);
    const same = words + '|' + (due || dueWords || '');
    if (seen.has(same)) continue;
    seen.add(same);
    let key = hashKey(words);
    if (keys.has(key)) key = hashKey(same);
    if (keys.has(key)) continue;
    keys.add(key);
    out.push({ key, line: cut(raw.trim(), LINE_MAX), label, due, dueWords, needsConfirm });
  }
  return out;
}

module.exports = { extractLines, findDates, stripMarker, MAX_CANDIDATES, PLAIN_MAX_WORDS };
