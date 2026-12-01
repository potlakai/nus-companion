'use strict';
// The person's to-do list for the morning rundown, kept on this computer.
//
// Every task here is one the person confirmed: a line they picked from a note
// or a pasted list, or a thing they typed. Each task keeps the source it came
// from and a stable key for that line, so pasting the same note again finds
// the task that is already here instead of making a second one. A date the
// person changed, or a task they finished, is never undone by a re-import.
//
// The person can read all of it (inspect, panel), switch it off (setEnabled,
// setSourceEnabled), and delete one task, one source with its tasks, or all
// of it. Switched off, nothing new is added and the list is empty, but reading
// and deleting still work, so "off" never traps anything.
//
// Nothing here calls a model or the network. A label that looks like a
// password, card number or ID is refused (memory.js looksSensitive).
//
// Dates are the person's LOCAL calendar day as YYYY-MM-DD. All date math is on
// those labels at noon UTC, so time zones and daylight saving never move a day.
//
// Pure Node; the file path and the clock are injected. Synchronous like the
// rest of the main process, which is the only writer. Each call reads the file
// fresh, so a second instance on the same file after a restart sees the same
// state. A file that cannot be read as this format is never replaced: the call
// throws and the file stays as it is, for the person or a fix to look at.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { looksSensitive } = require('./memory');

const VERSION = 1;
const LABEL_MAX = 200;
const KIND_MAX = 20;
const MAX_SOURCES = 200;
const MAX_TASKS = 1000;
const LIST_MAX = 3;
const UPCOMING_DAYS = 7;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// Words that say nothing about which task is meant ("what about my lab").
const FILLER = new Set(['a', 'an', 'the', 'my', 'about', 'what', 'whats', 'when', 'is', 'its', 'it', 'that', 'this', 'for', 'of', 'and', 'with', 'how']);

function requiredText(value) {
  if (typeof value !== 'string' || !value.trim()) throw Error('Expected nonempty text');
  return value.trim().replace(/\s+/g, ' ');
}
// Does this hold an actual secret, not just name one? "Renew passport" and
// "change my bank password" are ordinary things to do, and the wider memory
// rule (looksSensitive, which goes by the word alone) made them vanish from a
// pasted list with no word said (the dashboard check, 2026-11-30). A task is
// refused only when the secret itself is in it: a card or ID number, or a
// password, PIN or code written out, with or without "is" in front of it.
const SECRET_VALUE = /\b(?:password|passcode|pass\s?word|pin|cvv|cvc|otp|security\s+code|verification\s+code)\b\s*(?:is|was|:|=)\s*\S+/i;
const ID_VALUE = /\b(?:passport|licen[cs]e|ssn|social\s+security|account|routing|iban|card|tax\s+id)\b\s*(?:number|no\.?|num|#)?\s*(?:is|:|=)?\s*#?(?=[A-Z0-9-]*\d)[A-Z0-9-]{5,}/i;
// The secret written straight after its name, with no "is" or colon: "wifi
// password hunter22", "bank pin 4821", "door code 4471". The name is one of
// these words, or "code" after a word that makes it a secret one.
const SECRET_WORD = /^(?:passwords?|passcodes?|pins?|cvv|cvc|otp)$/;
const CODE_OWNER = /^(?:door|gate|garage|alarm|locker|security|verification|wi-?fi|login|access|bank)$/;
// How many words after the name the secret can sit: "the door code is now 4471".
const SECRET_REACH = 3;
// A day, a date or a time is not a secret: "change my bank password by Dec 4",
// "reset the pin before 12/5", "update the wifi password at 5pm".
const DATE_OR_TIME = /^(?:\d{1,2}(?:st|nd|rd|th)?|\d{1,2}[/.]\d{1,2}(?:[/.]\d{2,4})?|\d{4}-\d{2}-\d{2}|\d{1,2}(?::\d{2})?(?:am|pm|a\.m\.?|p\.m\.?)?)$/i;
function namedSecret(text) {
  const tokens = text.split(/[\s:=#]+/).filter(Boolean);
  const bare = tokens.map((w) => w.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, ''));
  for (let i = 0; i < bare.length; i++) {
    const named = SECRET_WORD.test(bare[i]) || (/^codes?$/.test(bare[i]) && i > 0 && CODE_OWNER.test(bare[i - 1]));
    if (!named) continue;
    for (let j = i + 1; j <= i + SECRET_REACH && j < bare.length; j++) {
      if (/\d/.test(bare[j]) && !DATE_OR_TIME.test(bare[j])) return true;
    }
  }
  return false;
}
function holdsSecret(text) {
  const t = String(text || '');
  if (SECRET_VALUE.test(t) || ID_VALUE.test(t) || namedSecret(t)) return true;
  // The number checks of the wider rule (a card number by its check digit, an
  // SSN by its shape), without its word list.
  return looksSensitive('note', t.replace(/[A-Za-z]+/g, ' '));
}
// A label the person will see: plain, short, and never a secret.
function labelText(value) {
  const text = requiredText(value);
  if (text.length > LABEL_MAX) throw Error('Keep it under ' + LABEL_MAX + ' characters');
  if (holdsSecret(text)) throw Error('That holds a number or password, so it is not kept');
  return text;
}
function switchValue(value) {
  if (typeof value !== 'boolean') throw Error('Expected a switch value');
  return value;
}
function calendarDay(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Error('Confirm a full local date first');
  const date = new Date(value + 'T12:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) throw Error('Invalid calendar date');
  return value;
}
function dueValue(due) { return due === null ? null : calendarDay(due); }
function noon(day) { return new Date(calendarDay(day) + 'T12:00:00Z'); }
function addDays(day, n) { const d = noon(day); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
// The same day n months on, or the month's last day when it is shorter.
function addMonths(day, n) {
  const d = noon(day);
  const y = d.getUTCFullYear(), m = d.getUTCMonth() + n;
  const last = new Date(Date.UTC(y, m + 1, 0, 12)).getUTCDate();
  return new Date(Date.UTC(y, m, Math.min(d.getUTCDate(), last), 12)).toISOString().slice(0, 10);
}
// 0 is Sunday.
function weekdayOf(day) { return noon(day).getUTCDay(); }
// "Tuesday, December 1".
function longDate(day) { const d = noon(day); return WEEKDAYS[d.getUTCDay()] + ', ' + MONTHS[d.getUTCMonth()] + ' ' + d.getUTCDate(); }
// "Dec 3".
function shortDate(day) { const d = noon(day); return MONTHS[d.getUTCMonth()].slice(0, 3) + ' ' + d.getUTCDate(); }

function words(text) { return String(text || '').toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean); }
// "labs" finds "lab" and "class" finds "classes": a plural is the same word.
function sameWord(a, b) { return a === b || a === b + 's' || b === a + 's' || a === b + 'es' || b === a + 'es'; }
// Dated first, soonest first, then undated; never by recency.
function byDue(a, b) {
  if (a.due !== b.due) { if (a.due === null) return 1; if (b.due === null) return -1; return a.due < b.due ? -1 : 1; }
  return a.label.localeCompare(b.label);
}

function fresh() { return { version: VERSION, enabled: true, sources: [], tasks: [] }; }
const isText = (v) => typeof v === 'string' && v.length > 0;
function validSource(s) { return s && typeof s === 'object' && isText(s.id) && isText(s.label) && typeof s.enabled === 'boolean'; }
function validTask(t) {
  return t && typeof t === 'object' && isText(t.id) && isText(t.sourceId) && isText(t.key) && isText(t.label)
    && (t.due === null || (typeof t.due === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(t.due)))
    && typeof t.done === 'boolean' && typeof t.revisedByUser === 'boolean';
}

function createTodo({ file, now = () => Date.now(), log = () => {} } = {}) {
  if (!isText(file)) throw Error('Expected a file path');

  function read() {
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch (error) {
      if (error.code === 'ENOENT') return fresh();
      throw error;
    }
    let state;
    try { state = JSON.parse(text); } catch (_) { state = null; }
    if (!state || state.version !== VERSION || typeof state.enabled !== 'boolean'
        || !Array.isArray(state.sources) || !Array.isArray(state.tasks)
        || !state.sources.every(validSource) || !state.tasks.every(validTask)) {
      log('to-do file not recognised, left as it is');
      throw Error('Unrecognized memory file');
    }
    return state;
  }
  // A temp file in the same folder, then a rename: a crash mid-write leaves
  // the old file whole. The temp name is new each time so a stale one from a
  // crash can never be written into.
  function write(state) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const temporary = file + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
    try {
      fs.writeFileSync(temporary, JSON.stringify(state, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
      fs.renameSync(temporary, file);
    } catch (error) {
      log('to-do save failed: ' + error.message);
      throw error;
    } finally {
      try { fs.unlinkSync(temporary); } catch (error) { if (error.code !== 'ENOENT') log('to-do temp file left: ' + error.message); }
    }
  }
  // Read, change, write. A change that throws writes nothing.
  function edit(change) {
    const state = read();
    const result = change(state);
    write(state);
    return result;
  }
  function on(state) { if (!state.enabled) throw Error('Memory is off'); }
  function sourceIn(state, id) {
    const source = state.sources.find((row) => row.id === id);
    if (!source) throw Error('Source missing');
    return source;
  }
  function taskIn(state, id) {
    const task = state.tasks.find((row) => row.id === id);
    if (!task) throw Error('Task missing');
    return task;
  }
  // A task can be changed only while its source is on.
  function editableTask(state, id) {
    on(state);
    const task = taskIn(state, id);
    if (!sourceIn(state, task.sourceId).enabled) throw Error('Source is off');
    return task;
  }
  function newId() { return crypto.randomBytes(8).toString('hex'); }
  function openRows(state) {
    const labels = new Map(state.sources.filter((s) => s.enabled).map((s) => [s.id, s.label]));
    return { labels, open: state.tasks.filter((t) => !t.done && labels.has(t.sourceId)) };
  }
  function row(task, labels) {
    return { id: task.id, label: task.label, due: task.due, source: labels.get(task.sourceId), locator: task.key, revisedByUser: task.revisedByUser };
  }

  return {
    // Management works with the list switched off.
    inspect: () => read(),
    setEnabled(value) {
      return edit((state) => { state.enabled = switchValue(value); });
    },
    // kind says where it came from: 'pasted', 'file', 'goal', 'typed'.
    addSource(label, { kind = 'pasted' } = {}) {
      return edit((state) => {
        on(state);
        const text = labelText(label);
        if (typeof kind !== 'string' || !/^[a-z][a-z-]*$/.test(kind) || kind.length > KIND_MAX) throw Error('Expected a short source kind');
        if (state.sources.length >= MAX_SOURCES) throw Error('Too many sources');
        const source = { id: newId(), label: text, kind, enabled: true, at: now() };
        state.sources.push(source);
        return source.id;
      });
    },
    setSourceEnabled(id, value) {
      return edit((state) => {
        const flag = switchValue(value);
        sourceIn(state, id).enabled = flag;
      });
    },
    // key is a stable id for the line inside its source (todo-lines.js makes
    // one). The same (source, key) again returns the task already here as it
    // is: a corrected date stays corrected and a done task stays done. That is
    // right for a note imported twice.
    //
    // { again: true } is for a person saying it again ("add buy milk to my
    // list", a week after the last milk was bought). A finished task is still
    // never reopened, but a new open one is made beside it under a fresh key
    // (the key, "~" and a number), so "Added" is true. While one of them is
    // still open, that one is returned and no second copy is made.
    confirmTask(sourceId, key, label, due = null, options = null) {
      return edit((state) => {
        on(state);
        if (!sourceIn(state, sourceId).enabled) throw Error('Source is off');
        let sourceKey = requiredText(key);
        const again = Boolean(options && options.again === true);
        const existing = state.tasks.find((t) => t.sourceId === sourceId && t.key === sourceKey);
        if (existing && !again) return existing.id;
        if (again) {
          // This line and every earlier "again" of it.
          const said = state.tasks.filter((t) => t.sourceId === sourceId
            && (t.key === sourceKey || (t.key.startsWith(sourceKey + '~') && /^\d+$/.test(t.key.slice(sourceKey.length + 1)))));
          const open = said.find((t) => !t.done);
          if (open) return open.id;
          if (said.length) {
            let n = 2;
            while (said.some((t) => t.key === sourceKey + '~' + n)) n++;
            sourceKey = sourceKey + '~' + n;
          }
        }
        const text = labelText(label);
        const day = dueValue(due);
        if (state.tasks.length >= MAX_TASKS) throw Error('Too many tasks');
        const task = { id: newId(), sourceId, key: sourceKey, label: text, due: day, done: false, revisedByUser: false, at: now() };
        state.tasks.push(task);
        return task.id;
      });
    },
    correctDate(id, due) {
      return edit((state) => {
        const task = editableTask(state, id);
        task.due = dueValue(due);
        task.revisedByUser = true;
      });
    },
    rename(id, label) {
      return edit((state) => {
        const task = editableTask(state, id);
        task.label = labelText(label);
      });
    },
    markDone(id) {
      return edit((state) => {
        const task = editableTask(state, id);
        task.done = true;
        task.doneAt = now();
      });
    },
    forgetTask(id) {
      return edit((state) => {
        const before = state.tasks.length;
        state.tasks = state.tasks.filter((t) => t.id !== id);
        return state.tasks.length !== before;
      });
    },
    // The source and every task that came from it.
    forgetSource(id) {
      return edit((state) => {
        const before = state.sources.length;
        state.sources = state.sources.filter((s) => s.id !== id);
        state.tasks = state.tasks.filter((t) => t.sourceId !== id);
        return state.sources.length !== before;
      });
    },
    clear() {
      return edit((state) => { state.sources = []; state.tasks = []; });
    },
    // The morning list: what is due today, then the one nearest dated task in
    // the next 7 days, then undated ones, at most 3. Past dates never show:
    // nothing is moved to a new day without the person.
    list(today) {
      calendarDay(today);
      const state = read();
      if (!state.enabled) return [];
      const lastDay = addDays(today, UPCOMING_DAYS);
      const { labels, open } = openRows(state);
      const dueToday = open.filter((t) => t.due === today);
      const upcoming = open.filter((t) => t.due !== null && t.due > today && t.due <= lastDay)
        .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0)).slice(0, 1);
      const undated = open.filter((t) => t.due === null);
      return [...dueToday, ...upcoming, ...undated].slice(0, LIST_MAX).map((t) => row(t, labels));
    },
    // "what about my lab": every open task whose label has all the words, so
    // the caller can ask "Which lab?" when two fit. Never picks by recency.
    find(said) {
      const wanted = words(Array.isArray(said) ? said.join(' ') : said).filter((w) => !FILLER.has(w));
      if (!wanted.length) return [];
      const state = read();
      if (!state.enabled) return [];
      const { labels, open } = openRows(state);
      return open.filter((t) => { const have = words(t.label); return wanted.every((w) => have.some((h) => sameWord(w, h))); })
        .sort(byDue).map((t) => row(t, labels));
    },
    // For the dashboard: every source with its tasks, done ones included and
    // marked, in plain fields. Works with the list switched off.
    panel(today) {
      if (today !== undefined) calendarDay(today);
      const state = read();
      const when = (t) => {
        if (t.done) return 'Done';
        if (t.due === null) return 'No date';
        if (today === undefined) return 'Due ' + shortDate(t.due);
        if (t.due === today) return 'Due today';
        return (t.due < today ? 'Was due ' : 'Due ') + shortDate(t.due);
      };
      const sources = state.sources.map((s) => {
        const mine = state.tasks.filter((t) => t.sourceId === s.id);
        const ordered = [...mine.filter((t) => !t.done).sort(byDue), ...mine.filter((t) => t.done)];
        return {
          id: s.id, label: s.label, kind: s.kind || 'pasted', enabled: s.enabled,
          tasks: ordered.map((t) => ({ id: t.id, label: t.label, due: t.due, done: t.done, revisedByUser: t.revisedByUser, when: when(t), note: t.revisedByUser ? 'Date updated by you' : '' })),
        };
      });
      return { on: state.enabled, open: state.tasks.filter((t) => !t.done).length, done: state.tasks.filter((t) => t.done).length, sources };
    },
    file,
  };
}

module.exports = { createTodo, holdsSecret, calendarDay, addDays, addMonths, weekdayOf, longDate, shortDate, sameWord, LABEL_MAX, LIST_MAX, UPCOMING_DAYS, MONTHS, WEEKDAYS };
