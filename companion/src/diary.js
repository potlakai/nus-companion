'use strict';
// The diary: what the person did with Nus, kept on this computer only, so the
// Knot can pick up where they left off ("where did I leave off", the morning
// greeting) and notice what they do the same way every day.
//
// One line per thing: an ask (their words, cut to 200 characters), an action
// the Knot took for them (open an app, open a site), a routine it ran, or a
// line that a watch the person made found on a page they had open.
//
// The dashboard says this about it, and this file has to keep it true:
//   "Kept on this computer only. It is never sent to us and never put in
//   front of an AI. When Nus types for you, the words it typed are not kept.
//   If you set a watch, the lines it finds are listed here too."
// So nothing here is sent anywhere, and nothing here is put in any prompt,
// system or user turn (recall.js reads it out with no model, or not at all).
// An ask that has Nus type keeps only the words before the typing part, and
// when the host saw Nus type for an ask whose words did not say so plainly,
// it calls typedFor() and the words of that ask go. Dictation (Ctrl + Win) is
// never an ask, so it never comes here. The only words read off a screen that
// are kept are the lines a watch found, and never one that reads like a
// one-time code. Nothing that looks like a card number, a password or an ID
// is kept (memory.js looksSensitive).
//
// The person can read it, delete one line or all of it, and switch it off
// (the `enabled` callback, the diary setting). Off, nothing is written.
//
// Pure Node; the file and the clock are injected. Stored as one JSON object
// per line (appended), rewritten whole only when something is removed.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { looksSensitive } = require('./memory');
const { localDay } = require('./retention');

const DAY_MS = 86400000;
const MAX_ENTRIES = 1500;
const MAX_AGE_MS = 45 * DAY_MS;
const TEXT_MAX = 200;
const LEFT_OFF_MAX_DAYS = 14;
// A new sitting: nothing for this long, and what came before is "earlier".
const SITTING_GAP_MS = 30 * 60000;
const KINDS = new Set(['ask', 'action', 'routine', 'found']);
// Steps whose label is safe to keep (what was opened or searched). Every other
// step keeps only its kind: "type text" never keeps the text.
const LABELLED = new Set(['open_app', 'open_site', 'web_search']);
const LAUNCHES = new Set(['open_app', 'open_site']);
// Words typed for the person are never kept. A part of an ask that starts with
// one of these verbs is typing, and nothing from there on is kept.
const TYPE_VERBS = ['type', 'write', 'enter', 'dictate'];
// Words that can come before the verb without making it a different ask.
const POLITE = /^(?:hey|ok|okay|so|um|uh|please|nus|pip|just click|can you|could you|would you|will you|now|just|also|and|then)\b[\s,]*/i;
// Where a new part of an ask can start: after a comma or the end of a
// sentence, and after "and" or "then" ("and then" is both, one after the other).
const CLAUSE_BREAK = /[,.;:!?]+|\b(?:and|then)\b/gi;
// A line that reads like a one-time code. Best effort: a watch keeps only
// lines that hold a word the person asked for, and this drops the ones that
// read like a code sent to them. Three ways to be one:
//   words only a sign-in code uses ("verification code", "OTP", "PIN: 4821")
//     and a number standing on its own (4 to 10 digits, or "482 913");
//   the word "code" right before the code itself, digits or capitals
//     ("door code is 4471", "code is: 482913", "Steam Guard code is F7K2P"),
//     or the number right before it ("482913 is your code"), or "use 558201
//     to sign in";
//   a sign-in phrase and a six to eight digit number ("For your security,
//     enter 771204", "Acme security check" with 482913 under it).
// Ordinary lines a watch should keep: "Security Engineer Intern, Summer
// 2027", "Security Engineer Intern (Req 482913)", "Zip code 14850", "Course
// code CS2110 moved", "Pin 2027 internship megathread".
const NUM = '(?:\\d{4,10}|\\d{3}[ -]\\d{3}|\\d(?:\\s\\d){3,9})';
const CODE_DIGITS = new RegExp('(?<![\\w.])' + NUM + '(?![\\w]|\\.\\d)');
const CODE_STRONG = new RegExp('\\b(?:otps?|2fa|passcodes?|pass\\s+codes?|one[- ]time|tokens?)\\b'
  + '|\\b(?:verification|verify|security|log[- ]?in|sign[- ]?in|access|auth\\w*|confirmation|recovery|reset|device|guard)\\s+(?:codes?|pins?|numbers?)\\b'
  + '|\\bpin\\s*(?:codes?|numbers?|is\\b|:)', 'i');
// "PIN" in capitals is the number; "Pin 2027 megathread" is a pinned post.
const PIN_WORD = /\bPINs?\b/;
// "code" about something else: a zip code, a course code, an error code.
const OTHER_CODE = '(?:zip|postal|post|area|course|class|error|status|country|dress|colou?r|product|item|order|tracking|promo|discount|coupon|bar|qr|source|http|building|room|exit|honor|morse)';
const NOT_OTHER = '(?<!\\b' + OTHER_CODE + '\\s)';
const CODE_NEAR = new RegExp(NOT_OTHER + '\\bcodes?\\b(?:\\s+(?:is|are|was))?\\s*[:=#-]?\\s*#?\\s*' + NUM + '(?![\\w])'
  + '|(?<![\\w.])' + NUM + '\\s+(?:is|as)\\s+(?:your|the)\\b[^.]*?' + NOT_OTHER + '\\bcode\\b'
  + '|\\b(?:use|enter)\\s+(?:the\\s+)?(?:code\\s+)?' + NUM + '\\s+to\\s+(?:sign|log|finish|verify|confirm|complete|continue|reset|access)', 'i');
// "code is F7K2P", "verification code A1B2C3", "device code is WDJB-MJHT": the
// code in capitals and digits, four to twelve characters. The word "code" in
// any case, the code itself only in capitals.
const CODE_CAPS = new RegExp('\\b[Cc][Oo][Dd][Ee]\\b(?:\\s+(?:is|was))?\\s*[:=]?\\s*(?=[A-Z0-9-]{4,12}(?![\\w-]))(?=[A-Z-]*\\d|[A-Z]{2,}-[A-Z]{2,})[A-Z0-9]{2,}(?:-[A-Z0-9]{2,})*', 'g');
const OTHER_BEFORE = new RegExp('\\b' + OTHER_CODE + '\\s$', 'i');
function capsCode(t) {
  for (const m of t.matchAll(CODE_CAPS)) if (!OTHER_BEFORE.test(t.slice(0, m.index))) return true;
  return false;
}
// A sign-in phrase and a long number (six to eight digits, so never a year),
// and not one that is labelled as something else ("Req 482913", "ID 1048233").
const SIGN_IN_WORD = /\bfor\s+your\s+security\b|\bsecurity\s+(?:check|alert|notice)\b|\bverif(?:y|ied|ication)\b|\bauthenticat\w+\b/i;
const LONG_NUMBER = /(?<![\w.])(?<!\b(?:req|id|job|ref|no|number|order|ticket|case|spring|summer|fall|winter)[.:#\s-]{1,3})(?<![#-])(?:\d{6,8}|\d{3}[ -]\d{3})(?![\w]|\.\d)/i;
// An ask that opens like a question is a question all the way through: "what
// is the difference between read and write permissions" has no typing in it.
const QUESTION_LED = /^(?:what|whats|which|who|whose|whom|why|how|where|when|is|are|was|were|does|do|did|should|shall|explain|describe|compare|define|summari[sz]e|tell\s+me|help\s+me)\b/i;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function dayTime(key) { const [y, m, d] = String(key).split('-').map(Number); return new Date(y, m - 1, d).getTime(); }
function dayStart(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
function daysBetween(fromKey, t) { return Math.round((dayStart(t) - dayTime(fromKey)) / DAY_MS); }
// "Yesterday", "On Tuesday", "On Nov 12": the day in the words a person uses.
function whenWords(dayKey, now) {
  const gap = daysBetween(dayKey, now);
  if (gap <= 0) return 'Earlier today';
  if (gap === 1) return 'Yesterday';
  const d = new Date(dayTime(dayKey));
  if (gap <= 6) return 'On ' + WEEKDAYS[d.getDay()];
  return 'On ' + MONTHS[d.getMonth()] + ' ' + d.getDate();
}
function tidy(text) { return String(text || '').replace(/\s+/g, ' ').trim(); }
function quote(text) { return tidy(text).replace(/[.?!\s]+$/, ''); }

function cutText(t) { return t.length > TEXT_MAX ? t.slice(0, TEXT_MAX - 1) + '…' : t; }

// Is this word the verb, or the verb with one slip of the fingers: two
// neighbouring letters swapped ("wrtie"), one left out ("wrte"), or one hit
// twice ("typpe")? A different letter is not a slip: "white" and "wrote" are
// their own words.
function slipOf(word, verb) {
  if (word === verb) return true;
  const n = word.length, m = verb.length;
  if (n === m) {
    for (let i = 0; i < m - 1; i++) if (word === verb.slice(0, i) + verb[i + 1] + verb[i] + verb.slice(i + 2)) return true;
  } else if (n === m - 1) {
    for (let i = 0; i < m; i++) if (word === verb.slice(0, i) + verb.slice(i + 1)) return true;
  } else if (n === m + 1) {
    for (let i = 0; i < m; i++) if (word === verb.slice(0, i + 1) + verb[i] + verb.slice(i + 1)) return true;
  }
  return false;
}
function stripPolite(text) {
  let rest = text.replace(/^[\s,]+/, '');
  for (let m = POLITE.exec(rest); m; m = POLITE.exec(rest)) rest = rest.slice(m[0].length);
  return rest;
}
// Where the typing part of an ask starts, or -1 when it has none. Only a part
// that STARTS with the verb counts: "what type of chart is this" and "how do I
// write a for loop" are ordinary asks.
function typingStart(t) {
  const starts = [{ cut: 0, from: 0 }];
  // In a question only the end of a sentence starts a new part: "... read and
  // write permissions" is one question, "What is this? Type my name" is two.
  const question = QUESTION_LED.test(stripPolite(t));
  for (const m of t.matchAll(CLAUSE_BREAK)) {
    if (question && !/[.;:!?]/.test(m[0])) continue;
    starts.push({ cut: m.index, from: m.index + m[0].length });
  }
  for (const s of starts) {
    const word = /^[a-z]+/i.exec(stripPolite(t.slice(s.from)));
    if (word && TYPE_VERBS.some((v) => slipOf(word[0].toLowerCase(), v))) return s.cut;
  }
  return -1;
}

// What is kept of an ask: the words, cut; nothing of a sensitive one; and of
// an ask that had Nus type, only the words before the typing part ("open
// notepad and type my address is 12 Main Street" keeps "open notepad").
function askText(raw) {
  const t = tidy(raw);
  if (!t) return null;
  if (looksSensitive('note', t)) return { text: '', private: true };
  const typing = typingStart(t);
  if (typing >= 0) {
    const before = tidy(t.slice(0, typing)).replace(/[\s,;:.!?&]+$/, '');
    // "hey nus. dictate this": only polite words are left, so nothing is kept.
    return { text: stripPolite(before) ? cutText(before) : '', typed: true };
  }
  return { text: cutText(t) };
}
// Does this line read like a one-time code or a secret sent to the person?
// A watch must never keep one, even when it holds a watched word.
function looksLikeCode(text) {
  const t = String(text || '');
  if (capsCode(t)) return true;
  if (!CODE_DIGITS.test(t)) return false;
  return CODE_STRONG.test(t) || PIN_WORD.test(t) || CODE_NEAR.test(t) || (SIGN_IN_WORD.test(t) && LONG_NUMBER.test(t));
}
// A line off a page that must not be kept.
function notKept(text) { return looksSensitive('note', text) || looksLikeCode(text); }
// What is kept of a step the Knot took: enough to say it and to run it again.
function stepOf(step) {
  if (!step || !step.intent) return null;
  const intent = String(step.intent);
  if (!LABELLED.has(intent)) return { intent };
  const out = { intent, label: tidy(step.label || step.appName || step.url || intent).slice(0, 80) };
  if (step.appKey) out.appKey = String(step.appKey);
  if (step.appName) out.appName = String(step.appName).slice(0, 60);
  if (step.url) out.url = String(step.url).slice(0, 300);
  if (looksSensitive('note', out.label + ' ' + (out.url || ''))) return { intent };
  return out;
}

function createDiary({ file, now = () => Date.now(), enabled = () => true, log = () => {} } = {}) {
  let entries = null;
  let frozen = false;

  function load() {
    if (entries) return entries;
    entries = [];
    if (!file) return entries;
    let raw = '';
    // A file that is there but cannot be read is never written over: nothing
    // is kept until it can be read again.
    try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e && e.code !== 'ENOENT') { frozen = true; log('diary not readable, nothing will be written: ' + e.message); } return entries; }
    // Lines written before these rules were this strict are brought up to them
    // here, so the file never holds more than the dashboard says it does.
    let changed = false;
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      let e = null;
      // A torn line is dropped, and the file is written again without it:
      // left there, the next line added would be glued to it and lost too.
      try { e = JSON.parse(line); } catch (_) { changed = true; continue; }
      if (!e || !e.id || !KINDS.has(e.kind) || !Number.isFinite(e.at)) continue;
      if (e.kind === 'found' && notKept(e.text)) { changed = true; continue; }
      if (e.kind === 'ask' && e.text) {
        const a = askText(e.text);
        if (a && (a.private || a.typed) && a.text !== e.text) {
          e.text = a.text;
          if (a.private) e.private = true;
          if (a.typed) e.typed = true;
          changed = true;
        }
      }
      entries.push(e);
    }
    const before = entries.length;
    trim();
    if (changed || entries.length !== before) rewrite();
    return entries;
  }
  function trim() {
    const oldest = now() - MAX_AGE_MS;
    entries = entries.filter((e) => e.at >= oldest);
    if (entries.length > MAX_ENTRIES) entries = entries.slice(-MAX_ENTRIES);
  }
  function rewrite() {
    if (!file || frozen) return;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file + '.tmp', entries.map((e) => JSON.stringify(e)).join('\n') + (entries.length ? '\n' : ''), { mode: 0o600 });
      fs.renameSync(file + '.tmp', file);
    } catch (e) { log('diary save failed: ' + e.message); }
  }
  function append(e) {
    if (!file || frozen) return;
    try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.appendFileSync(file, JSON.stringify(e) + '\n', { mode: 0o600 }); }
    catch (err) { log('diary save failed: ' + err.message); }
  }

  // e: { kind, text, feature, app, step, name, where }. -> the entry, or null
  // when the diary is off or there is nothing to keep.
  function note(e) {
    if (!enabled() || !e || !KINDS.has(e.kind)) return null;
    const entry = { id: crypto.randomBytes(5).toString('hex'), at: now(), kind: e.kind };
    if (e.kind === 'ask') {
      const a = askText(e.text);
      if (!a) return null;
      entry.text = a.text;
      if (a.private) entry.private = true;
      if (a.typed) entry.typed = true;
      // The host already saw Nus type for this ask, and the words did not
      // say so in a way askText could cut: none of them are kept.
      else if (e.typed && !a.private) { entry.text = ''; entry.typed = true; }
    } else if (e.kind === 'action') {
      const s = stepOf(e.step);
      if (!s) return null;
      entry.step = s;
      entry.text = s.label || s.intent.replace(/_/g, ' ');
    } else if (e.kind === 'routine') {
      entry.text = tidy(e.name || 'routine').slice(0, 60);
    } else {
      // Something a watch found: words off a page. Shown to the person, never
      // treated as their words, never a memory fact. A line that reads like a
      // one-time code is not kept, whatever watched word it holds.
      const t = tidy(e.text);
      if (!t || notKept(t)) return null;
      entry.text = t.slice(0, TEXT_MAX);
      if (e.where) entry.where = tidy(e.where).slice(0, 60);
    }
    if (e.feature) entry.feature = String(e.feature).slice(0, 20);
    if (e.app) entry.app = tidy(e.app).slice(0, 60);
    load().push(entry);
    // The age cap holds in a session that runs for weeks too, not only at
    // start-up. A day of slack keeps the rewrite to about once a day.
    if (entries.length > MAX_ENTRIES + 100 || entries[0].at < now() - MAX_AGE_MS - DAY_MS) { trim(); rewrite(); } else append(entry);
    return entry;
  }
  // The app that was in front, learned a moment after the ask was noted.
  function tag(id, patch) {
    const e = load().find((x) => x.id === id);
    if (!e || !patch) return false;
    if (patch.app) e.app = tidy(patch.app).slice(0, 60);
    if (patch.feature) e.feature = String(patch.feature).slice(0, 20);
    rewrite();
    return true;
  }
  // Nus just typed something for the person. The ask that led to it (the
  // newest one, in the last withinMs) keeps no words unless askText already
  // cut it at the typing part. -> true when an entry changed.
  function typedFor({ withinMs = 60000 } = {}) {
    const all = load();
    for (let i = all.length - 1; i >= 0; i--) {
      const e = all[i];
      if (e.at < now() - withinMs) break;
      if (e.kind !== 'ask') continue;
      if (e.typed || e.private) return false;
      e.text = ''; e.typed = true;
      rewrite();
      return true;
    }
    return false;
  }
  // Newest first.
  function list({ sinceMs = 0, limit = 200, kinds = null } = {}) {
    return load().filter((e) => e.at >= sinceMs && (!kinds || kinds.includes(e.kind))).slice(-limit).reverse();
  }
  function remove(id) { const n = load().length; entries = entries.filter((e) => e.id !== id); if (entries.length !== n) rewrite(); return entries.length !== n; }
  function clear() { load(); const n = entries.length; entries = []; rewrite(); return n; }

  // The asks worth saying back: real words, not private, not typing.
  function spoken(e) { return e.kind === 'ask' && e.text && !e.private && !e.typed; }
  function mostCommon(values) {
    const counts = new Map();
    for (const v of values) if (v) counts.set(v, (counts.get(v) || 0) + 1);
    let best = '', n = 0;
    for (const [v, c] of counts) if (c > n) { best = v; n = c; }
    return best;
  }

  // Where they left off: the last sitting before this one.
  //   includeToday false (the morning greeting): the last day before today.
  //   includeToday true ("where did I leave off"): also earlier today, when
  //   there was a break of half an hour or more since.
  // -> { day, daysAgo, when, lastAsk, asks, app, line, show } or null.
  function leftOff({ includeToday = false } = {}) {
    const t = now(), today = localDay(t);
    const all = load().filter((e) => spoken(e) || e.kind === 'action');
    let pool = [];
    if (includeToday) {
      const todays = all.filter((e) => localDay(e.at) === today);
      // Walk back to the last gap: everything before it is "earlier today".
      let cut = todays.length;
      for (let i = todays.length - 1; i >= 0; i--) {
        const next = i === todays.length - 1 ? t : todays[i + 1].at;
        if (next - todays[i].at >= SITTING_GAP_MS) { cut = i + 1; break; }
        if (i === 0) cut = 0;
      }
      pool = todays.slice(0, cut);
    }
    if (!pool.length) {
      const before = all.filter((e) => localDay(e.at) < today && t - e.at <= LEFT_OFF_MAX_DAYS * DAY_MS);
      if (!before.length) return null;
      const day = localDay(before[before.length - 1].at);
      pool = before.filter((e) => localDay(e.at) === day);
    }
    const asks = pool.filter(spoken).map((e) => quote(e.text));
    const last = pool[pool.length - 1];
    const day = localDay(last.at);
    const lastAskEntry = pool.filter(spoken).pop() || null;
    const app = (lastAskEntry && lastAskEntry.app) || mostCommon(pool.map((e) => e.app || (e.step && e.step.appName) || ''));
    const when = whenWords(day, t);
    const lastAsk = asks.length ? asks[asks.length - 1] : '';
    let line;
    if (lastAsk && app) line = when + ' you were in ' + app + '. Your last ask: "' + lastAsk + '".';
    else if (lastAsk) line = when + ' your last ask was "' + lastAsk + '".';
    else if (app) line = when + ' you were in ' + app + '.';
    else line = when + ' I ' + (last.text ? 'did this for you: ' + last.text + '.' : 'helped with a few things.');
    const recent = asks.slice(-4);
    const show = recent.length > 1 ? line + '\n' + recent.slice(0, -1).map((a) => '· ' + a).join('\n') : line;
    return { day, daysAgo: daysBetween(day, t), when, lastAsk, asks: asks.slice(-5), app: app || '', launch: launchFor(pool, app), line, show };
  }
  // The step that opened the app they were in, when the Knot opened it: it can
  // be run again as is. Otherwise null, and the host looks the app up by name.
  function launchFor(pool, app) {
    for (let i = pool.length - 1; i >= 0; i--) {
      const s = pool[i].step;
      if (s && LAUNCHES.has(s.intent) && (!app || s.appName === app || !s.appName)) return s;
    }
    return null;
  }

  // "What was I working on this week": their asks, by day, newest day first.
  // -> { say, show } or null when the diary has nothing in that window.
  function answerRecent({ sinceMs = 0, label = '' } = {}) {
    const t = now();
    const asks = load().filter((e) => spoken(e) && e.at >= sinceMs);
    if (!asks.length) return null;
    const byDay = new Map();
    for (const e of asks) { const k = localDay(e.at); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(e); }
    const days = Array.from(byDay.keys()).sort().reverse().slice(0, 4);
    const lines = [];
    for (const k of days) {
      const es = byDay.get(k);
      const app = mostCommon(es.map((e) => e.app || ''));
      lines.push(whenWords(k, t).replace(/^On /, '') + (app ? ' (' + app + ')' : '') + ': ' + es.slice(-3).map((e) => '"' + quote(e.text) + '"').join(', '));
    }
    const newest = byDay.get(days[0]);
    const say = 'From what you asked me' + (label ? ' ' + (/^(since|today)/.test(label) ? label : 'in ' + label) : '') + ': most recently, "' + quote(newest[newest.length - 1].text) + '".'
      + (asks.length > 1 ? ' ' + asks.length + ' asks over ' + byDay.size + (byDay.size === 1 ? ' day.' : ' days.') : '');
    return { say, show: lines.join('\n'), count: asks.length };
  }

  // For the dashboard: newest first, grouped by day, in plain words.
  function panel({ limit = 200 } = {}) {
    const t = now();
    const rows = list({ limit }).map((e) => ({
      id: e.id, at: e.at, day: localDay(e.at), when: whenWords(localDay(e.at), t).replace(/^On /, ''), kind: e.kind, app: e.app || '',
      text: e.kind === 'ask' ? (e.private ? '(private, not kept)' : e.typed ? (e.text ? e.text + ' (then typed something for you)' : '(typed something for you)') : e.text) : e.kind === 'routine' ? 'Ran ' + e.text : e.kind === 'found' ? 'Found' + (e.where ? ' in ' + e.where : '') + ': ' + e.text : 'Did: ' + e.text,
    }));
    return { on: !!enabled(), count: load().length, rows };
  }

  return { note, tag, typedFor, list, remove, clear, leftOff, answerRecent, panel, get count() { return load().length; }, file };
}

module.exports = { createDiary, askText, looksLikeCode, stepOf, whenWords, MAX_ENTRIES, MAX_AGE_MS, TEXT_MAX, SITTING_GAP_MS, LAUNCHES };
