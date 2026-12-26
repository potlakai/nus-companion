// The one door for answers. Every answer comes from a tool the person already
// has, with their own sign-in: Claude Code, ChatGPT Codex, or OpenCode's free
// models (src/plans/). There are no API keys here. Stop, Pause and the off
// switch act here too, so nothing can keep answering after the person said stop.
const fs = require('fs');
const { execFile } = require('child_process');
const path = require('path');
const { app } = require('electron');
const { createFinder, toolEnv } = require('./plans/find');
const { createClaudePlan } = require('./plans/claude');
const { createCodexPlan } = require('./plans/codex');
const { createOpenCodePlan } = require('./plans/opencode');
const managed = require('./plans/opencode-install');
const { readVersion } = require('./plans/opencode-api');
const { PLANS } = require('./plans/catalog');
const { openTerminal } = require('./plans/terminal');
const { resetLine } = require('../companion/src/ask-error');

function logAiError(code, detail) {
  const line = `${new Date().toISOString()} ${code}${detail ? ': ' + String(detail).slice(0, 500) : ''}\n`;
  console.error('[ai]', line.trim());
  try { fs.appendFileSync(path.join(app.getPath('userData'), 'ai-errors.log'), line); } catch {}
}

// To add a tool: a file in src/plans/ with status, ask, warm, close and (if it has one)
// signIn; its entry in catalog.js; and its line here. plans-contract.test.js then
// holds it to the same promises as the others.
const MAKE = { claude: createClaudePlan, codex: createCodexPlan, opencode: createOpenCodePlan };
const made = {}, finders = {};
let tools, setup;
// Whether the free option is offered. Off until OpenCode says an app built on it may use its
// free models (https://opencode.ai/docs/console/models/ does not). To try it on one computer,
// put an empty file named try-free-option in the app's data folder.
function freeOption() { return fs.existsSync(path.join(app.getPath('userData'), 'try-free-option')); }
function openCodeTools() {
  return tools || (tools = managed.installer(path.join(app.getPath('userData'), 'companion')));
}
// The person's own OpenCode, when they have one: { path, version, fits }. fits: '' when this app
// can use it, else 'old', 'newer' or 'unknown' (opencode-api.js says which versions, and why).
// Only asked its version, in the app's own home folder, and only again after the file changes.
const ownOpenCode = createFinder(PLANS.opencode.command);
let ownKnown = null;
async function own() {
  const file = await ownOpenCode.path();
  if (!file) return null;
  let stamp = file;
  try { const real = fs.realpathSync(file), s = fs.statSync(real); stamp = [real, s.size, s.mtimeMs].join(':'); } catch {}
  if (ownKnown && ownKnown.stamp === stamp) return ownKnown;
  const home = path.join(app.getPath('userData'), 'companion', 'opencode-home');
  try { fs.mkdirSync(home, { recursive: true }); } catch {}
  const said = await new Promise((resolve) => execFile(file, ['--version'], { cwd: home, env: { ...toolEnv(), HOME: home }, timeout: 15000 }, (e, out) => resolve(e ? '' : out)));
  const v = readVersion(said);
  return ownKnown = { stamp, path: file, version: v.version, fits: !v.version ? 'unknown' : v.old ? 'old' : v.newer ? 'newer' : '' };
}
function finder(id) {
  if (finders[id]) return finders[id];
  if (id !== 'opencode' || !managed.supported) return finders[id] = createFinder(PLANS[id].command);
  // Just Click's own copy when it was downloaded, else theirs, once they have picked it.
  return finders[id] = {
    async path() {
      if (process.env.NUS_DISABLE_CLI === '1') return null;
      const local = await openCodeTools().installed();
      return local || (chosen === id || (setup && setup.own) ? ownOpenCode.path() : null);
    },
    forget() { ownOpenCode.forget(); ownKnown = null; },
  };
}
function plan(id) {
  if (!made[id]) {
    const baseDir = path.join(app.getPath('userData'), 'companion');
    try { fs.mkdirSync(baseDir, { recursive: true }); } catch {}
    made[id] = MAKE[id]({ finder: finder(id), baseDir, env: toolEnv, version: app.getVersion(), log: (m) => console.log('[ai] ' + id, m) });
  }
  return made[id];
}

// -------- which plan answers --------
// The person's choice from Settings, or '' for no choice yet. With no choice,
// their own Claude Code or Codex is used if it is here. The free option is
// never picked for them: it sends the screen to a company they did not choose.
let chosen = '';
function setPlan(id) {
  const next = PLANS[id] ? id : '';
  if (setup) cancelOpenCode();
  if (next !== chosen) { stopAll(); for (const other of Object.values(made)) if (other.id !== next) other.close(); }
  chosen = next;
  return chosen;
}
async function currentPlan() {
  if (chosen) return chosen;
  for (const p of Object.values(PLANS)) if (p.automatic && await finder(p.id).path()) return p.id;
  return '';
}

async function status() {
  const id = await currentPlan();
  return { cli: Boolean(id && await finder(id).path()), plan: id, planName: id ? PLANS[id].name : '', enabled, freeCopy: await freeCopy() };
}
// Which OpenCode setting up would use, for what the intro says before the press:
// 'private', 'own', 'unfit' (theirs is a version this app can't use) or '' (none here).
async function freeCopy() {
  if (!enabled || !managed.supported || !freeOption()) return '';
  if (await openCodeTools().installed()) return 'private';
  const theirs = await own();
  return !theirs ? '' : theirs.fits ? 'unfit' : 'own';
}

// What the last answer from each plan said about it: a limit with the time it
// comes back, a sign-in that ran out, a version that is too old.
const trouble = {}, logged = {};
const LASTING = /^(cli_spend_limit|cli_not_logged_in|cli_unsupported|no_free_model)$/;
function noteResult(id, result) {
  if (!result || result.error === 'aborted' || result.error === 'off') return;
  if (!result.error) delete trouble[id];
  else if (LASTING.test(result.error)) trouble[id] = { error: result.error, resetsAt: result.resetsAt || null, detail: result.detail || '' };
}
// What is still wrong: a limit whose time has come is over.
function troubleOf(id) {
  const t = trouble[id];
  if (t && t.resetsAt && t.resetsAt * 1000 <= Date.now()) delete trouble[id];
  return trouble[id] || null;
}

// One plan, in the words the screens use:
// not_installed, signed_out, ready, limit, needs_update, failed.
async function planState(id) {
  const base = { id, name: PLANS[id].name, chosen: chosen === id };
  if (id === 'opencode' && managed.supported) {
    // private: Just Click's own copy is here. own: the person's, used when there is no private one.
    base.managed = true;
    if (!enabled) return { ...base, state: 'off' };
    base.private = Boolean(await openCodeTools().installed());
    if (setup) return { ...base, state: 'setting_up', progress: setup.progress };
    const theirs = await own();
    base.own = theirs && { version: theirs.version, fits: theirs.fits };
    if (chosen !== id) {
      const t = troubleOf(id), limit = t && t.error === 'cli_spend_limit';
      if (t) return { ...base, state: limit ? 'limit' : 'failed', error: t.error, resetLine: limit ? resetLine(t.resetsAt, t.detail) : '' };
      return { ...base, state: base.private || (theirs && !theirs.fits) ? 'installed' : 'not_installed' };
    }
  }
  if (!enabled && !(await finder(id).path())) return { ...base, state: 'not_installed' };
  if (!enabled) return { ...base, state: 'off' };
  const s = await plan(id).status();
  // Settings looks every few seconds: the same problem is logged once.
  const problem = s.error ? s.error + ' ' + (s.detail || '') : '';
  if (problem && problem !== logged[id]) logAiError(id + ' status ' + s.error, s.detail);
  logged[id] = problem;
  const t = troubleOf(id);
  const error = s.error || (t && t.error) || '';
  const state = !s.installed ? 'not_installed'
    : error === 'cli_unsupported' ? 'needs_update'
      : s.signedIn === false || (s.signedIn !== true && error === 'cli_not_logged_in') ? 'signed_out'
        : error === 'cli_spend_limit' ? 'limit'
          : s.error ? 'failed' : 'ready';
  return { ...base, state, error, planName: s.planName || '', resetLine: state === 'limit' && t ? resetLine(t.resetsAt, t.detail) : '' };
}
async function plans() {
  const [current, list] = await Promise.all([currentPlan(), Promise.all(Object.keys(PLANS).filter((id) => !PLANS[id].free || chosen === id || freeOption()).map(planState))]);
  // Looking at Settings must not leave the other plans' processes running.
  for (const p of Object.values(made)) if (p.id !== current && !signingIn[p.id] && !(p.id === 'opencode' && setup)) p.close();
  return { current, chosen, plans: list };
}

// -------- signing in --------
const signingIn = {};
async function signIn(id, { openUrl } = {}) {
  if (!enabled) return { error: 'off' };
  const p = PLANS[id] && plan(id);
  if (!p || !p.signIn) return { error: 'sign_in_failed' };
  cancelSignIn(id);
  const ctl = signingIn[id] = new AbortController();
  try {
    const r = await p.signIn({ signal: ctl.signal, openUrl });
    if (r.ok) delete trouble[id];
    else if (r.error !== 'aborted') logAiError(id + ' ' + r.error, r.detail);
    return r;
  } finally { if (signingIn[id] === ctl) delete signingIn[id]; }
}
function cancelSignIn(id) { if (signingIn[id]) signingIn[id].abort(); }

// Install, update, or sign in the long way: in the person's own Terminal, with
// the tool's official command, run only when they press Return there.
// what: 'install', 'update' or 'signIn'. -> { ok } or, off the Mac, { ok, help: url }.
async function inTerminal(id, what, openPath) {
  if (!PLANS[id]) return { ok: false };
  if (process.platform !== 'darwin') return { ok: true, help: PLANS[id].help };
  if (what === 'signIn') cancelSignIn(id);
  // The old version must not keep answering, or keep its complaint, after an update.
  if (what === 'update') { if (made[id]) made[id].close(); delete trouble[id]; }
  return openTerminal(id, what, { dir: path.join(app.getPath('userData'), 'companion', 'terminal'), openPath, toolPath: await finder(id).path() });
}

// -------- stop, pause and off --------
// running: one AbortController per answer in flight. Aborting it ends that
// answer at once in whichever plan is giving it.
const running = new Set();
let enabled = true;
let stops = 0;
function stopAll() {
  stops++;
  cancelOpenCode();
  const stopped = running.size;
  for (const ctl of [...running]) ctl.abort();
  return stopped;
}
// Off: nothing in flight, no process waiting, and every later ask is refused
// until the person turns the app back on.
function setEnabled(on) {
  enabled = on === true;
  if (!enabled) shutdown();
  return enabled;
}
function shutdown() {
  stopAll();
  for (const id of Object.keys(signingIn)) cancelSignIn(id);
  for (const p of Object.values(made)) { try { p.close(); } catch {} }
}

// Get the plan ready for the next question while the person is still talking.
async function warm(opts = {}) {
  if (!enabled) return false;
  const born = stops, wanted = () => enabled && born === stops;
  const id = await currentPlan();
  if (!id || !wanted()) return false;
  // wanted: nothing is started for a question that was stopped. still: only Off ends what is
  // already up, because the question after a stop may be using it.
  return plan(id).warm({ ...opts, wanted, still: () => enabled });
}

// opts.model:   'quick' or 'careful'; each plan has its own model for them.
// opts.fast:    one short answer, at low effort.
// opts.effort:  a reasoning effort for this one call.
// opts.system:  a system prompt, kept stable so it caches.
// opts.image:   a data URL screenshot.
// opts.closeUp: a second one, the part of it that matters, drawn large.
// opts.onDelta: streamed text, when the caller can use it.
// opts.signal:  the caller's own stop; stopAll() stops it too.
// opts.plan:    ask this plan instead of the chosen one (Test it, in Settings).
// -> { text, plan, ... } or { error, detail, plan }. 'off' and 'aborted' are not failures.
async function complete(prompt, opts = {}) {
  if (!enabled) return { error: 'off' };
  const ctl = new AbortController();
  running.add(ctl);
  try {
    const id = PLANS[opts.plan] ? opts.plan : await currentPlan();
    if (ctl.signal.aborted) return { error: 'aborted' };
    if (!id) return { error: 'no_ai' };
    const startedAt = Date.now();
    // Nothing is said after a stop, whatever the tool still sends.
    const onDelta = opts.onDelta && ((t) => { if (!ctl.signal.aborted && !(opts.signal && opts.signal.aborted)) opts.onDelta(t); });
    const result = await plan(id).ask(prompt, { ...opts, onDelta, signal: opts.signal ? AbortSignal.any([opts.signal, ctl.signal]) : ctl.signal });
    if (result.text != null) console.log('[ai] ' + id + (result.warm ? ' warm' : ' cold') + ' wall=' + (Date.now() - startedAt) + 'ms');
    noteResult(id, result);
    if (result.error && result.error !== 'aborted') logAiError(id + ' ' + result.error, result.detail);
    return { ...result, plan: id };
  } finally { running.delete(ctl); }
}

// Look one search phrase up on the web, on the plan that is answering. Only a plan with a
// search-only mode has this (src/plans/lookup.js). -> { notes, sites } or { error }.
async function canLookup() { const id = await currentPlan(); return Boolean(enabled && id && plan(id).lookup); }
async function lookup(query, { signal } = {}) {
  if (!enabled) return { error: 'off' };
  const ctl = new AbortController();
  running.add(ctl);
  try {
    const id = await currentPlan();
    if (ctl.signal.aborted) return { error: 'aborted' };
    if (!id || !plan(id).lookup) return { error: 'no_lookup' };
    const startedAt = Date.now();
    const r = await plan(id).lookup(query, { signal: signal ? AbortSignal.any([signal, ctl.signal]) : ctl.signal });
    // The search words are never written to a log.
    if (r.error && r.error !== 'aborted') logAiError(id + ' ' + r.error, r.detail);
    else if (!r.error) console.log('[ai] ' + id + ' lookup wall=' + (Date.now() - startedAt) + 'ms');
    return r;
  } finally { running.delete(ctl); }
}

async function testConnection(id, signal) {
  const result = await complete('Reply with exactly the word OK and nothing else.', { fast: true, plan: id, signal });
  if (result.error) return result;
  return /\bOK\b/i.test(result.text) ? { ok: true, plan: result.plan } : { error: 'unexpected_reply', plan: result.plan };
}

// Only a deliberate choice can start setup. Do not change the saved plan until
// the isolated CLI has answered a fixed question with no screen or file data.
const NOT_FITTING = { old: 'Your OpenCode is too old for Just Click.', newer: 'Your OpenCode is newer than this Just Click can use.', unknown: 'I can’t tell which version your OpenCode is, so I won’t use it.' };
function cancelOpenCode() { if (setup) setup.controller.abort(); }
// download: the person was told the size and pressed the button that says so. Without it their own
// OpenCode, or a copy already here, is used; if there is neither, needsDownload asks for that press.
async function setupOpenCode(report, save, { download = false } = {}) {
  const failed = message => ({ ok: false, message });
  const offer = why => ({ ...failed(why + ' I can download a copy just for Just Click (' + PLANS.opencode.size + ').'), needsDownload: true });
  if (!enabled) return failed('Turn Pip on first.');
  if (!freeOption()) return failed('The free option is not available yet.');
  if (!managed.supported || process.env.NUS_DISABLE_CLI === '1') return failed('Automatic setup is unavailable on this Mac.');
  if (setup) return failed('OpenCode setup is already running.');
  const job = setup = { controller: new AbortController(), progress: '' };
  const { signal } = job.controller;
  const show = text => { if (!signal.aborted) { job.progress = text; report(text); } };
  const canceled = () => failed('Setup canceled. You can try again any time.');
  let testing = false;
  try {
    if (!download && !(await openCodeTools().installed(signal))) {
      const theirs = await own();
      if (signal.aborted) return canceled();
      if (!theirs) return offer('OpenCode is not on this Mac.');
      if (theirs.fits) return offer(NOT_FITTING[theirs.fits] + ' It stays as it is.');
      job.own = true;
    } else await openCodeTools().install(signal, show);
    signal.throwIfAborted();
    testing = true;
    // Discard a server started with a different CLI or stale model list.
    if (made.opencode) { made.opencode.close(); delete made.opencode; }
    delete trouble.opencode;
    show('Connecting to a free model and checking its answer…');
    const result = await testConnection('opencode', signal);
    if (signal.aborted || !enabled) return canceled();
    if (!result.ok && job.own && /^cli_(spawn_failed|unsupported|too_new)$/.test(result.error)) {
      trouble.opencode = { error: result.error, resetsAt: null, detail: result.detail || '' };
      return offer('Your OpenCode did not start. It stays as it is.');
    }
    if (!result.ok) return result;
    setup = null;
    save('opencode');
    return { ok: true };
  } catch (e) {
    if (signal.aborted) return canceled();
    if (e.code === 'ENOSPC') return failed(e.need ? 'OpenCode needs ' + Math.ceil(e.need / 1e6) + ' MB of free space while it installs, and your Mac has ' + Math.floor(e.free / 1e6) + ' MB. Nothing was downloaded. Clear some space and try again.' : 'Your Mac needs more free space. Clear some space and try again.');
    if (e.message === 'verification') return failed('The download didn’t pass verification. Try again.');
    return failed(testing ? 'OpenCode couldn’t connect. Try again.' : 'Couldn’t install OpenCode. Check your internet connection and try again.');
  } finally {
    if (setup === job) {
      setup = null;
      if (testing && made.opencode && (signal.aborted || chosen !== 'opencode')) made.opencode.close();
    }
  }
}

module.exports = { freeOption, setupOpenCode, cancelOpenCode, status, plans, setPlan, currentPlan, signIn, cancelSignIn, inTerminal, complete, canLookup, lookup, warm, testConnection, stopAll, setEnabled, shutdown };
