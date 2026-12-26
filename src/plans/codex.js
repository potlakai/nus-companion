'use strict';
// ChatGPT Codex, on the person's own ChatGPT plan, through `codex app-server`
// (JSON lines on stdin and stdout). One process serves every question; each
// question is its own private conversation that is never written to disk.
//
// Lock-down: every conversation asks for Codex's isolated mode with no tools.
// Checked on codex 0.180.0 (2026-12-25): without it Codex offers the model a
// command tool even with a read-only sandbox, and starts the person's own MCP
// servers. A Codex that does not confirm the mode is refused, never used.
//
// Pure Node: spawn is injected for tests.
const { spawn: nodeSpawn } = require('child_process');
const { track } = require('../children');
const fs = require('fs');
const path = require('path');
const { killTree } = require('../claude-pool');
const { codexLookup } = require('./lookup');

// The first Codex that confirms isolated mode (0.178.0 ignores it; checked on Linux, 2026-12-25).
const OLDEST = '0.179.0';
const FIRST_OUTPUT_MS = 45000;
const TIMEOUT_MS = 180000;
const REQUEST_MS = 20000;
const IDLE_MS = 10 * 60 * 1000;
const SIGN_IN_MS = 10 * 60 * 1000;
const STOP_GRACE_MS = 2000;
// The app's prompts ask for sentences, tags or JSON. Codex must not reshape them.
// "You have no tools here" alone made it answer "I can't verify that" instead of asking for a lookup, which
// is only a reply in words (Codex 0.180.0 on a Mac, 2026-12-26).
const FORMAT_RULE = 'You have no tools of your own here, only your reply. Reply in exactly the format the instructions ask for, and nothing else. If the message offers a [LOOKUP: ...] reply, that is one of the formats: the app does the search and asks you again.';
const TOOL_ITEMS = /^(commandExecution|fileChange|mcpToolCall|dynamicToolCall|webSearch|collabAgentToolCall)$/;

// Codex's own error words -> the app's.
function classify(error) {
  const info = error && error.codexErrorInfo;
  const name = typeof info === 'string' ? info : info && typeof info === 'object' ? Object.keys(info)[0] : '';
  const status = info && typeof info === 'object' && info[name] ? Number(info[name].httpStatusCode) || 0 : 0;
  const text = String((error && error.message) || '');
  if (name === 'unauthorized' || status === 401 || /not logged in|sign in again|refresh token/i.test(text)) return 'cli_not_logged_in';
  if (/LimitExceeded$/.test(name) && name !== 'rateLimitExceeded' || /usage limit/i.test(text)) return 'cli_spend_limit';
  if (name === 'rateLimitExceeded' || status === 429) return 'cli_too_many';
  if (name === 'serverOverloaded' || name === 'internalServerError' || status >= 500) return 'cli_busy';
  if (/^(httpConnectionFailed|responseStreamConnectionFailed|responseStreamDisconnected|responseTooManyFailedAttempts)$/.test(name)) return 'cli_offline';
  if (/Policy/.test(name)) return 'cli_refused';
  if (/requires a newer version of codex/i.test(text)) return 'cli_unsupported';
  return 'cli_failed';
}

// The model for a question: Codex's own default if it reads pictures, else the first that does.
function pickModel(list) {
  const seeing = (list || []).filter((m) => m && !m.hidden && (!Array.isArray(m.inputModalities) || m.inputModalities.includes('image')));
  return seeing.find((m) => m.isDefault) || seeing[0] || null;
}
function pickEffort(model, wanted) {
  const have = ((model && model.supportedReasoningEfforts) || []).map((e) => e.reasoningEffort || e.effort || e);
  return have.includes(wanted) ? wanted : undefined;
}

// When a used-up limit comes back (Unix seconds), or null.
function resetTime(limits) {
  const s = limits && limits.rateLimits;
  const used = [s && s.primary, s && s.secondary].filter((w) => w && w.usedPercent >= 100 && w.resetsAt);
  return used.length ? Math.max(...used.map((w) => w.resetsAt)) : null;
}

function createCodexPlan({ finder, baseDir, env, log = () => {}, spawn = nodeSpawn, provider = 'openai', version = '0.0.0' }) {
  let server = null;       // the running app-server, or null
  let starting = null;     // the promise of the one being started
  let idle = null;

  // Which file is really behind the command, and when it was written: an update changes it.
  function stampOf(cliPath) { try { const real = fs.realpathSync(cliPath), st = fs.statSync(real); return [real, st.ino, st.size, st.ctimeMs].join(' '); } catch { return ''; } }

  // -> a ready server, or throws { code, detail }.
  function ensure() {
    // Codex was updated while the old one was running: the old one must not keep answering.
    const now = server && !server.turns.size && !server.logins.size ? stampOf(server.cliPath) : '';
    if (now && now !== server.stamp) { log('codex changed on disk, started again'); server.kill('cli_failed', 'updated'); }
    if (server) return Promise.resolve(server);
    if (!starting) starting = start().finally(() => { starting = null; });
    return starting;
  }

  function fail(code, detail) { return Object.assign(new Error(code), { code, detail: String(detail || '').slice(0, 300) }); }

  async function start() {
    const cliPath = await finder.path();
    if (!cliPath) throw fail('cli_missing');
    const cwd = path.join(baseDir, 'codex-cwd');
    fs.mkdirSync(cwd, { recursive: true });
    const stamp = stampOf(cliPath);
    const shim = /\.(cmd|bat)$/i.test(cliPath);
    const child = track(spawn(shim ? 'cmd.exe' : cliPath, [...(shim ? ['/c', cliPath] : []), 'app-server'], { cwd, env: env(), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }));
    const s = { child, cwd, cliPath, stamp, version: '', next: 0, waiting: new Map(), turns: new Map(), logins: new Map(), models: null, dead: false, stderr: '' };
    const die = (code, detail) => {
      if (s.dead) return;
      s.dead = true;
      if (server === s) { server = null; clearTimeout(idle); }
      const e = fail(code, detail);
      for (const w of s.waiting.values()) { clearTimeout(w.timer); w.reject(e); }
      s.waiting.clear();
      for (const t of [...s.turns.values()]) t.end({ error: code, detail: e.detail });
      for (const l of [...s.logins.values()]) l({ success: false });
    };
    s.kill = (code, detail) => { die(code, detail); killTree(child); };
    s.call = (method, params, ms = REQUEST_MS) => new Promise((resolve, reject) => {
      if (s.dead) { reject(fail('cli_failed', 'Codex closed')); return; }
      const id = ++s.next;
      const timer = setTimeout(() => { s.waiting.delete(id); reject(fail('cli_timeout', method + ' got no reply')); }, ms);
      s.waiting.set(id, { resolve, reject, timer });
      child.stdin.write(JSON.stringify({ id, method, params }) + '\n');
    });
    child.stdin.on('error', () => {});
    child.on('error', (e) => { finder.forget(); die('cli_spawn_failed', e.message); });
    child.on('close', () => die(/unrecognized subcommand|unexpected argument/i.test(s.stderr) ? 'cli_unsupported' : 'cli_failed', s.stderr.slice(-300) || 'Codex closed'));
    child.stderr.on('data', (d) => { s.stderr = (s.stderr + d).slice(-4000); });
    let buf = '';
    child.stdout.setEncoding && child.stdout.setEncoding('utf8');
    child.stdout.on('data', (chunk) => {
      buf += chunk;
      const lines = buf.split('\n');
      buf = lines.pop();
      for (const line of lines) { let m; try { m = JSON.parse(line); } catch { continue; } receive(s, m); }
    });
    try {
      const hello = await s.call('initialize', { clientInfo: { name: 'just_click', title: 'Just Click', version }, capabilities: { experimentalApi: true } });
      s.version = (/\/(\d+\.\d+\.\d+\S*)/.exec(String(hello.userAgent || '')) || [])[1] || '';
      child.stdin.write('{"method":"initialized"}\n');
    } catch (e) { s.kill(e.code || 'cli_failed', e.detail); throw e; }
    server = s;
    rest();
    log('codex ' + (s.version || '(version not given)') + ' started from ' + cliPath);
    return s;
  }

  function receive(s, m) {
    if (m.method && m.id != null) {
      // Codex asking the app to approve or run something. The answer is always no.
      s.child.stdin.write(JSON.stringify({ id: m.id, error: { code: -32601, message: 'Just Click only takes words.' } }) + '\n');
      return;
    }
    if (m.id != null) {
      const w = s.waiting.get(m.id);
      if (!w) return;
      s.waiting.delete(m.id); clearTimeout(w.timer);
      if (m.error) w.reject(fail(/experimental|unknown|invalid|missing field/i.test(m.error.message || '') ? 'cli_unsupported' : classify(m.error), m.error.message));
      else w.resolve(m.result || {});
      return;
    }
    const p = m.params || {};
    if (m.method === 'account/login/completed') { const l = s.logins.get(p.loginId); if (l) l(p); return; }
    const t = p.threadId && s.turns.get(p.threadId);
    if (t) t.event(m.method, p);
  }

  // Nothing asked for a while: let the process go. The next question starts it again.
  function rest() {
    clearTimeout(idle);
    idle = setTimeout(() => { if (server && !server.turns.size && !server.logins.size) { log('codex idle, closed'); server.kill('cli_failed', 'idle'); } else if (server) rest(); }, IDLE_MS);
    if (idle.unref) idle.unref();
  }

  async function modelFor(s) {
    if (!s.models) { const r = await s.call('model/list', {}); s.models = r.data || []; }
    return pickModel(s.models);
  }

  function ask(prompt, o = {}) {
    const { signal, onDelta } = o;
    if (signal && signal.aborted) return Promise.resolve({ error: 'aborted' });
    return new Promise((resolve) => {
      let done = false, s = null, threadId = '', turnId = '', text = '', first = null;
      const wasUp = Boolean(server);
      const total = setTimeout(() => end({ error: 'cli_timeout', detail: 'the answer did not finish in time' }, true), TIMEOUT_MS);
      const waitForWord = () => { clearTimeout(first); first = setTimeout(() => { if (!text) end({ error: 'cli_timeout', detail: 'no answer started in time' }, true); }, FIRST_OUTPUT_MS); };
      // The caller hears at once; what Codex still sends after this goes nowhere.
      const end = (result, cut) => {
        if (done) return;
        done = true;
        clearTimeout(total); clearTimeout(first);
        if (signal) signal.removeEventListener('abort', stop);
        if (s && threadId) { if (cut) interrupt(); else forget(); }
        resolve({ warm: wasUp, ...result });
      };
      const stop = () => end({ error: 'aborted' }, true);
      const forget = () => { s.turns.delete(threadId); if (!s.dead) s.call('thread/unsubscribe', { threadId }).catch(() => {}); rest(); };
      // Tell Codex to stop; if it does not say it has, end the process.
      const interrupt = () => {
        const at = s, id = threadId;
        const force = setTimeout(() => at.kill('cli_failed', 'did not stop'), STOP_GRACE_MS);
        at.turns.set(id, { end() { clearTimeout(force); }, event(method) { if (method === 'turn/completed') { clearTimeout(force); forget(); } } });
        if (turnId) at.call('turn/interrupt', { threadId: id, turnId }).catch(() => {});
      };
      if (signal) signal.addEventListener('abort', stop, { once: true });
      (async () => {
        waitForWord();
        s = await ensure();
        if (done) return;
        const model = await modelFor(s);
        if (done) return;
        const made = await s.call('thread/start', {
          cwd: s.cwd, ephemeral: true, isolatedDynamicTools: true, dynamicTools: [], environments: [], sandbox: 'read-only', approvalPolicy: 'never',
          modelProvider: provider, ...(model ? { model: model.model || model.id } : {}),
          baseInstructions: o.system || 'Answer the person in plain words.', developerInstructions: FORMAT_RULE,
        });
        const id = made.thread && made.thread.id;
        if (made.isolatedDynamicTools !== true || !id) { end({ error: 'cli_unsupported', detail: 'Codex ' + (s.version || 'of an unknown version') + ' did not confirm its isolated mode (' + OLDEST + ' or newer does)' }); if (!s.turns.size) s.kill('cli_unsupported', 'too old'); else if (id) s.call('thread/unsubscribe', { threadId: id }).catch(() => {}); return; }
        if (done) { s.call('thread/unsubscribe', { threadId: id }).catch(() => {}); return; }
        threadId = id;
        s.turns.set(threadId, { end, event });
        const input = [];
        const pictures = [o.image, o.closeUp].filter(Boolean);
        pictures.forEach((url, i) => { if (pictures.length > 1) input.push({ type: 'text', text: 'Picture ' + (i + 1) + ':' }); input.push({ type: 'image', url }); });
        input.push({ type: 'text', text: String(prompt) });
        const effort = pickEffort(model, o.effort ? String(o.effort) : o.fast ? 'low' : 'medium');
        const started = await s.call('turn/start', { threadId, input, ...(effort ? { effort } : {}) });
        turnId = turnId || (started.turn && started.turn.id) || '';
        // Stopped while the turn was being set up: it has an id only now.
        if (done && turnId && !s.dead && s.turns.has(threadId)) s.call('turn/interrupt', { threadId, turnId }).catch(() => {});
      })().catch((e) => end({ error: e.code || 'cli_failed', detail: e.detail || e.message }));

      function event(method, p) {
        if (method === 'turn/started') { turnId = p.turn.id; return; }
        if (method === 'item/started' && p.item && TOOL_ITEMS.test(p.item.type)) { end({ error: 'cli_ran_tools' }, true); return; }
        if (method === 'item/agentMessage/delta') { clearTimeout(first); text += p.delta; if (onDelta) onDelta(p.delta); return; }
        // Only a reply with no streamed words: take it whole.
        if (method === 'item/completed' && p.item && p.item.type === 'agentMessage' && !text && p.item.text) { clearTimeout(first); text = p.item.text; if (onDelta) onDelta(text); return; }
        if (method === 'turn/completed') {
          const turn = p.turn || {};
          if (turn.status === 'completed') end(text ? { text, model: '' } : { error: 'cli_failed', detail: 'no answer' });
          else failed(turn.error || { message: 'the turn was ' + turn.status });
          return;
        }
        if (method === 'error' && !p.willRetry) { failed(p.error); return; }
        if (method.startsWith('item/') && !text) waitForWord();   // it is thinking: the wait starts again
      }
      async function failed(error) {
        const code = classify(error);
        let resetsAt = null;
        if (code === 'cli_spend_limit') { try { resetsAt = resetTime(await s.call('account/rateLimits/read', {}, 4000)); } catch { /* the time is a nicety */ } }
        end({ error: code, detail: String((error && error.message) || '').slice(0, 300), ...(resetsAt ? { resetsAt } : {}) });
      }
    });
  }

  // One search phrase, looked up in a process of its own (lookup.js). The server stays without tools.
  async function lookup(query, { signal } = {}) {
    const cliPath = await finder.path();
    if (!cliPath) return { error: 'cli_missing' };
    const cwd = path.join(baseDir, 'codex-cwd');
    fs.mkdirSync(cwd, { recursive: true });
    return codexLookup({ cliPath, cwd, env: env(), query, signal, spawn });
  }

  async function status() {
    if (!(await finder.path())) return { installed: false, signedIn: false };
    try {
      const s = await ensure();
      const { account } = await s.call('account/read', {});
      // A Codex signed in with an API key is not a plan.
      const plan = account && account.type === 'chatgpt';
      return { installed: true, signedIn: Boolean(plan), planName: plan && account.planType !== 'unknown' ? account.planType : '' };
    } catch (e) { return { installed: true, signedIn: null, error: e.code || 'cli_failed' }; }
  }

  // Codex gives the sign-in page; the app opens it in the person's browser.
  async function signIn({ signal, openUrl } = {}) {
    let s, login;
    try { s = await ensure(); login = await s.call('account/login/start', { type: 'chatgpt' }); } catch (e) { return { error: e.code || 'sign_in_failed', detail: e.detail }; }
    let host = '';
    try { const u = new URL(login.authUrl); host = u.protocol === 'https:' ? u.hostname : ''; } catch {}
    if (!/(^|\.)(openai|chatgpt)\.com$/.test(host)) return { error: 'sign_in_failed', detail: 'unexpected sign-in page' };
    return new Promise((resolve) => {
      const finish = (r) => { clearTimeout(timer); s.logins.delete(login.loginId); if (signal) signal.removeEventListener('abort', stop); s.models = null; resolve(r); };
      const cancel = () => { if (!s.dead) s.call('account/login/cancel', { loginId: login.loginId }).catch(() => {}); };
      const stop = () => { cancel(); finish({ error: 'aborted' }); };
      const timer = setTimeout(() => { cancel(); finish({ error: 'sign_in_failed', detail: 'timed out' }); }, SIGN_IN_MS);
      s.logins.set(login.loginId, (p) => finish(p.success ? { ok: true } : { error: 'sign_in_failed', detail: p.error || '' }));
      if (signal && signal.aborted) { stop(); return; }
      if (signal) signal.addEventListener('abort', stop, { once: true });
      Promise.resolve(openUrl(login.authUrl)).catch(() => stop());
    });
  }

  async function warm(o = {}) {
    if (o.still && !o.still()) return false;
    try { const s = await ensure(); await modelFor(s); } catch { return false; }
    if (o.still && !o.still()) { close(); return false; }
    return true;
  }
  function close() {
    clearTimeout(idle);
    if (server) server.kill('aborted', '');
    // One that is still starting is ended as soon as it is up.
    else if (starting) starting.then((s) => s.kill('aborted', ''), () => {});
  }

  return { id: 'codex', status, ask, lookup, warm, signIn, close };
}

module.exports = { createCodexPlan, classify, pickModel, pickEffort, resetTime };
