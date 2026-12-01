// Saved routines: a run of reflex actions the person chose to keep, replayed
// later by voice ("run my routine", "do my morning routine"). Stored as plain
// JSON next to the other Companion settings. Only actions from the reflex
// registry can be in one, so a routine can never do anything a spoken command
// could not.
//
// A routine may have a name the person gave it and may be the morning one
// (when: 'morning'): offered with one button at the start of their day, or,
// only when they said so in words or pressed "Yes, every morning", started by
// itself (auto: true). Started by itself (AUTO_SAFE) it opens apps, sites and
// searches, writes a line the person reviewed into a fresh Notepad document
// it opened itself ('write_fresh'), and shows their list ('show_list'). It
// never types into whatever window happens to be in front ('type_text' stays
// out), and never moves or closes a window, with nobody asking.
//
// 'write_fresh' and 'show_list' come from a morning the person described and
// reviewed (src/reflex/morning-plan.js, after the first real try, 2026-11-30).
// The host runs them (companion/index.js runSteps): the reflex executor has no
// such action, so a spoken command can never trigger one by accident.
const fs = require('fs');

const REPLAYABLE = new Set(['open_app', 'open_site', 'web_search', 'type_text', 'new_item', 'new_tab', 'close_tab', 'next_tab', 'snap_left', 'snap_right', 'maximize', 'minimize']);
const AUTO_SAFE = new Set(['open_app', 'open_site', 'web_search', 'write_fresh', 'show_list']);
// Steps the host runs itself, never the reflex executor.
const HOST_STEPS = new Set(['write_fresh', 'show_list']);
const MAX_ROUTINES = 20;
const MAX_STEPS = 8;
const MAX_DECLINED = 40;
const NAME_MAX = 40;

function toStep(d) {
  if (!d || !REPLAYABLE.has(d.intent)) return null;
  return { intent: d.intent, appKey: d.app ? d.app.key : null, appName: d.app ? d.app.name : null, url: d.url || null, text: d.text || null, label: d.label || d.intent, browser: d.browserApp || null };
}

// A file that is there but cannot be read is copied aside before anything is
// written over it (once), so a bad save never costs the person their routines.
function keepUnreadable(file) {
  try { if (!fs.existsSync(file + '.unreadable')) fs.copyFileSync(file, file + '.unreadable'); } catch (_) { /* nothing to keep */ }
}
function readAll(file) {
  let raw = '';
  try { raw = fs.readFileSync(file, 'utf8'); } catch (e) { if (e && e.code !== 'ENOENT') keepUnreadable(file); return {}; }
  if (!raw.trim()) return {};
  try {
    const j = JSON.parse(raw);
    if (j && typeof j === 'object' && !Array.isArray(j)) return j;
  } catch (_) { /* kept aside below */ }
  keepUnreadable(file);
  return {};
}
// Everything in the file is kept (the routines and what was turned down), so
// one writer never drops what another wrote.
function writeAll(file, all) {
  const out = Object.assign({}, all, { routines: (all.routines || []).slice(-MAX_ROUTINES) });
  fs.writeFileSync(file + '.tmp', JSON.stringify(out, null, 2), 'utf8');
  fs.renameSync(file + '.tmp', file);
}

// Only routines that are whole: a hand-edited entry with no list of steps is
// left in the file and never run or shown.
function load(file) {
  const all = readAll(file);
  return (Array.isArray(all.routines) ? all.routines : []).filter((r) => r && typeof r === 'object' && Array.isArray(r.steps));
}

// "morning" and "Morning routine" are the same routine.
function norm(name) {
  return String(name || '').toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').replace(/\b(my|the|usual|routine|ritual|flow)\b/g, ' ').replace(/\s+/g, ' ').trim();
}
function displayName(name, steps) {
  const n = String(name || '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX);
  if (!n) { const first = steps[0].appName || steps[0].label || 'routine'; return first + ' routine'; }
  const cap = n.charAt(0).toUpperCase() + n.slice(1);
  return /\b(routine|setup|set up|ritual|flow)$/i.test(cap) ? cap : cap + ' routine';
}
// One key per step, for telling two routines apart and for the learner.
function stepKey(step) {
  if (!step) return '';
  let what = step.appKey || step.appName || '';
  if (!what && step.url) { try { what = new URL(step.url).host.replace(/^www\./, ''); } catch (_) { what = String(step.url); } }
  return step.intent + ':' + String(what || step.label || '').toLowerCase();
}
function signature(steps) { return (steps || []).map(stepKey).filter(Boolean).sort().join('|'); }

// opts: { name, when: 'morning', auto, learned, minSteps }. A routine saved
// under a name that exists replaces it; there is one morning routine at most.
function save(file, steps, now, opts) {
  const o = opts || {};
  const clean = (steps || []).filter(Boolean).slice(0, MAX_STEPS);
  if (!file || clean.length < (o.minSteps || 2)) return null;
  const all = readAll(file);
  let routines = Array.isArray(all.routines) ? all.routines : [];
  const routine = { name: displayName(o.name, clean), savedAt: new Date(now || Date.now()).toISOString(), steps: clean };
  if (o.when === 'morning') { routine.when = 'morning'; routine.auto = o.auto === true; }
  if (o.learned) routine.learned = true;
  if (o.name) routines = routines.filter((r) => norm(r.name) !== norm(routine.name));
  if (routine.when === 'morning') routines = routines.map((r) => (r.when === 'morning' ? Object.assign({}, r, { when: undefined, auto: undefined }) : r));
  routines.push(routine);
  writeAll(file, Object.assign(all, { routines }));
  return routine;
}

// Add steps to a routine that is already there. "Do that every morning" said
// after "open Spotify" must not throw away the morning the person set up and
// tried step by step (review 2026-12-01: Gmail, Calendar and the list became
// Spotify alone). Steps already in it are not added twice.
// -> { routine, added, dropped } or null when there is no such routine.
function addSteps(file, savedAt, steps) {
  const all = readAll(file);
  const routines = Array.isArray(all.routines) ? all.routines : [];
  const i = routines.findIndex((r) => r && r.savedAt === savedAt && Array.isArray(r.steps));
  if (i < 0) return null;
  const have = new Set(routines[i].steps.map(stepKey));
  const fresh = [];
  for (const s of (steps || []).filter(Boolean)) { const k = stepKey(s); if (!have.has(k)) { have.add(k); fresh.push(s); } }
  const room = Math.max(0, MAX_STEPS - routines[i].steps.length);
  const next = Object.assign({}, routines[i], { steps: routines[i].steps.concat(fresh.slice(0, room)) });
  routines[i] = next;
  if (fresh.length) writeAll(file, Object.assign(all, { routines }));
  return { routine: next, added: Math.min(fresh.length, room), dropped: Math.max(0, fresh.length - room) };
}

function latest(file) {
  const all = load(file);
  return all.length ? all[all.length - 1] : null;
}
// The routine a spoken name means: the same name, else one that holds it.
function find(file, name) {
  const want = norm(name);
  const all = load(file);
  if (!want) return null;
  // Whole words: "art" must not find "Start up routine".
  const holds = (r) => (' ' + norm(r.name) + ' ').includes(' ' + want + ' ');
  return all.slice().reverse().find((r) => norm(r.name) === want) || all.slice().reverse().find((r) => holds(r) || (want === 'morning' && r.when === 'morning')) || null;
}
function morning(file) { return load(file).slice().reverse().find((r) => r.when === 'morning') || null; }

// patch: { name, when, auto }. when: null takes the morning off it.
function update(file, savedAt, patch) {
  const all = readAll(file);
  let routines = Array.isArray(all.routines) ? all.routines : [];
  const i = routines.findIndex((r) => r.savedAt === savedAt);
  if (i < 0) return null;
  const next = Object.assign({}, routines[i]);
  if (patch.name) next.name = displayName(patch.name, next.steps);
  if (patch.when === 'morning') {
    routines = routines.map((r) => (r.when === 'morning' ? Object.assign({}, r, { when: undefined, auto: undefined }) : r));
    next.when = 'morning';
    next.auto = patch.auto === true;
  } else if (patch.when === null) { delete next.when; delete next.auto; }
  else if (typeof patch.auto === 'boolean' && next.when === 'morning') next.auto = patch.auto;
  routines[i] = next;
  writeAll(file, Object.assign(all, { routines }));
  return next;
}
function remove(file, savedAt) {
  const all = readAll(file);
  const routines = (Array.isArray(all.routines) ? all.routines : []).filter((r) => r.savedAt !== savedAt);
  writeAll(file, Object.assign(all, { routines }));
  return routines;
}

// A pattern the person said no to is never offered again.
function declined(file) { const all = readAll(file); return Array.isArray(all.declined) ? all.declined : []; }
function decline(file, sig) {
  if (!file || !sig) return;
  const all = readAll(file);
  const list = Array.isArray(all.declined) ? all.declined : [];
  if (!list.includes(sig)) list.push(sig);
  writeAll(file, Object.assign(all, { routines: Array.isArray(all.routines) ? all.routines : [], declined: list.slice(-MAX_DECLINED) }));
}

// What a routine does when it starts by itself: see AUTO_SAFE above.
function autoSteps(routine) { return (routine && Array.isArray(routine.steps) ? routine.steps : []).filter((s) => s && AUTO_SAFE.has(s.intent)); }
// "Excel, Gmail and Spotify": the routine in a few words.
function shortName(s) {
  if (!s) return '';
  if (s.intent === 'write_fresh') return 'a note';
  if (s.intent === 'show_list') return 'your list';
  if (s.appName) return s.appName;
  // "Search YouTube for 'study music' in Chrome" is "YouTube"; "Open Gmail in Edge" is "Gmail".
  const label = String(s.label || '');
  const search = /^Search\s+(.+?)\s+for\b/.exec(label);
  if (search) return search[1];
  const open = /^Open\s+(.+?)(?:\s+in\s+\S+(?:\s+\S+)?)?$/.exec(label);
  const name = open ? open[1] : label;
  // "youtube.com/playlist?list=PLabc" is "youtube.com".
  const host = /^(?:https?:\/\/)?(?:www\.)?([a-z0-9-]+(?:\.[a-z0-9-]+)+)(?:[/?#:]|$)/i.exec(name);
  return host ? host[1].toLowerCase() : name;
}
function stepNames(steps, max) {
  const seen = new Set();
  const names = (steps || []).map(shortName).filter((n) => n && !seen.has(n) && seen.add(n)).slice(0, max || 3);
  if (names.length <= 1) return names.join('');
  return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
}

// A saved step back into a decision the executor understands. The app is
// looked up again in today's catalog: an uninstalled app is skipped, not guessed.
function toDecision(step, apps) {
  // A host step has no reflex action: it is never handed to the executor.
  if (HOST_STEPS.has(step.intent)) return null;
  const d = { intent: step.intent, confidence: 1, ms: 0, final: true, label: step.label, url: step.url || undefined, text: step.text || undefined, replay: true };
  // The browser the person named ("on Chrome") is kept with the step.
  if (step.browser) d.browserApp = step.browser;
  if (step.intent === 'open_app') {
    const app = (apps || []).find((a) => a.key === step.appKey) || (apps || []).find((a) => a.name === step.appName);
    if (!app) return null;
    d.app = app;
  }
  return d;
}

module.exports = { toStep, save, addSteps, load, latest, find, morning, update, remove, declined, decline, autoSteps, stepNames, stepKey, signature, norm, toDecision, REPLAYABLE, AUTO_SAFE, HOST_STEPS, MAX_STEPS };
