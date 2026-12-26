// School level and school rules: how Pip talks, and how far he may go.
//
// To change the default level, change DEFAULTS.level. To change how a level
// sounds, change its `tone`. Nothing else in the tutor knows about levels.
//
// A rule belongs to a class ("Calculus II: hints only"). What a rule allows is
// decided here and enforced in session.js, on this side of the window: the card
// is never sent something its rule does not allow.
'use strict';

const LEVELS = {
  middle: { label: 'Middle school', tone: 'The student is in middle school. Use everyday words, one small idea at a time, and explain any term you use.' },
  high: { label: 'High school', tone: 'The student is in high school. Be friendly and clear, and explain a term the first time it matters.' },
  college: { label: 'College', tone: 'The student is in college. Be quick and direct, use the proper terms of the subject, and name the theorem, definition or method that applies. Expect proofs, readings and long problem sets as well as calculations.' },
};

// full: may the student ask for the full working. own: may Pip work on the
// student's own problem at all (Explain only teaches on a different example).
const RULES = {
  full: { label: 'Full help', about: 'A nudge, then the next step, then the full working if you ask for it.', full: true, own: true },
  hints: { label: 'Hints only', about: 'A nudge and the next step. Never the full working.', full: false, own: true },
  explain: { label: 'Explain only', about: 'Teaches the idea on a different example. Never works your own problem.', full: false, own: false },
};

const DEFAULTS = { level: 'college', defaultRule: 'full', classes: [], voice: true, textSize: 18 };
const TEXT_SIZE = { min: 15, max: 24 };
const MAX_CLASSES = 20;
const MAX_NAME = 40;

const has = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);

// Whatever is in the settings file, or came from a window -> settings that are safe to use.
function normalize(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const seen = new Set();
  const classes = [];
  for (const c of Array.isArray(r.classes) ? r.classes : []) {
    const name = String((c && c.name) || '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME);
    const key = name.toLowerCase();
    if (!name || seen.has(key) || classes.length >= MAX_CLASSES) continue;
    seen.add(key);
    classes.push({ name, code: String((c && c.code) || '').replace(/\s+/g, ' ').trim().slice(0, MAX_NAME), rule: has(RULES, c.rule) ? c.rule : 'full' });
  }
  const size = Math.round(Number(r.textSize));
  return {
    level: has(LEVELS, r.level) ? r.level : DEFAULTS.level,
    defaultRule: has(RULES, r.defaultRule) ? r.defaultRule : DEFAULTS.defaultRule,
    classes,
    voice: r.voice !== false,
    textSize: size >= TEXT_SIZE.min && size <= TEXT_SIZE.max ? size : DEFAULTS.textSize,
  };
}

// "MATH 221" is in "MATH-221 Homework 4 - Canvas", and not in "MATH 2210".
function nameInTitle(name, title) {
  const parts = String(name || '').toLowerCase().match(/[\p{L}\p{M}]+|\p{N}+/gu);
  if (!parts || parts.join('').length < 3) return false;
  const re = new RegExp('(?<![\\p{L}\\p{M}\\p{N}])' + parts.join('[^\\p{L}\\p{N}]*') + '(?![\\p{L}\\p{M}\\p{N}])', 'u');
  return re.test(String(title || '').toLowerCase());
}

// The class a window belongs to, from its title: by name ("Calculus II") or code ("MATH 122"). The longest name wins ("Physics 2 Lab" over "Physics 2").
function classForTitle(settings, title) {
  const hits = settings.classes.filter((c) => nameInTitle(c.name, title) || nameInTitle(c.code, title));
  return hits.sort((a, b) => b.name.length - a.name.length)[0] || null;
}

// The rule that applies: the class's own, or the default. Read again at every
// press, so a rule changed in Settings counts at once.
function ruleFor(settings, className) {
  const c = className ? settings.classes.find((x) => x.name.toLowerCase() === String(className).toLowerCase()) : null;
  const id = c ? c.rule : settings.defaultRule;
  return { id, className: c ? c.name : '', ...RULES[id] };
}

// For every other way of asking (a typed question, the pointer, Hands): they
// must not be a way round the hints. Fixed text, so a warm process can hold it.
const EVERYWHERE = [
  'Schoolwork rule. If they ask you to solve, answer or write coursework (a homework problem, problem set, quiz, exercise, proof or essay question), do not give the final answer or the full working, and do not type it in for them.',
  'Give one short hint about how to start, then tell them to say "help me with this problem" for hints step by step, or "check my work".',
  'Everything else is answered normally: facts, definitions, readings, how an app works, errors, their schedule.',
].join('\n');

module.exports = { LEVELS, RULES, DEFAULTS, TEXT_SIZE, MAX_CLASSES, MAX_NAME, EVERYWHERE, normalize, nameInTitle, classForTitle, ruleFor };
