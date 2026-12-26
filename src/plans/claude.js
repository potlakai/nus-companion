'use strict';
// Claude Code, on the person's own Claude plan. The answers come from the warm
// pool in src/claude-pool.js; this file adds what the other tools have too:
// is it signed in, sign in, and close.
const { spawn: nodeSpawn, execFile } = require('child_process');
const { track } = require('../children');
const fs = require('fs');
const path = require('path');
const { createClaudePool, killTree } = require('../claude-pool');
const { claudeLookup } = require('./lookup');

const MODEL = 'claude-sonnet-5';
const TIMEOUT_MS = 180000;
const SIGN_IN_MS = 10 * 60 * 1000;
// 'quick' and 'careful' differ in effort (the caller's), not in the model.
const MODELS = { quick: process.env.NUS_GUIDE_MODEL || MODEL, careful: process.env.NUS_SOLVE_MODEL || MODEL };

// Signed out, a warm spare is a Claude Code process (about 150 MB, a second or
// more of CPU to boot) that can only fail. After a signed-out answer no spare is
// started for a while; a real ask still tries, so signing back in is noticed.
const SIGNED_OUT_REST_MS = 10 * 60 * 1000;

// What `claude auth status` says. null when this version cannot tell (it is
// older than the command): then only a real answer proves the sign-in.
function readAuthStatus(stdout) {
  let j;
  try { j = JSON.parse(String(stdout)); } catch { return { signedIn: null }; }
  if (typeof j.loggedIn !== 'boolean') return { signedIn: null };
  // A key is not a plan: this app strips keys, so such a sign-in cannot answer.
  const plan = j.loggedIn && !/^(api_key|api_key_helper|third_party|none)$/.test(String(j.authMethod || ''));
  return { signedIn: plan, planName: plan && typeof j.subscriptionType === 'string' ? j.subscriptionType : '' };
}

function createClaudePlan({ finder, baseDir, env, log = () => {}, spawn = nodeSpawn, run = execFile, prewarm = process.env.NUS_CLI_PREWARM !== '0', now = () => Date.now() }) {
  let pool = null, signedOutAt = 0;

  // No tools, no MCP, safe mode, nothing persisted, an empty app-owned cwd.
  // The screenshot travels as an image block on stdin, so no capture file has
  // to sit where the CLI could read it.
  function getPool(cliPath) {
    if (!pool) {
      const cwd = path.join(baseDir, 'claude-cwd');
      try { fs.mkdirSync(cwd, { recursive: true }); } catch {}
      pool = createClaudePool({ cliPath, cwd, env: env(), promptDir: path.join(baseDir, 'prompts'), spawn, log, prewarm });
    }
    return pool;
  }
  function close() { if (pool) { try { pool.close(); } catch {} pool = null; } }
  const effortOf = (o) => (o.effort ? String(o.effort) : (o.fast ? 'low' : undefined));
  const modelOf = (o) => MODELS[o.model] || o.model || MODEL;

  function noteResult(result) {
    if (result && result.error === 'cli_not_logged_in') { if (!signedOutAt) log('Claude Code is signed out; no warm spares for a while'); signedOutAt = now(); }
    else if (result && !result.error) signedOutAt = 0;
  }
  function resting() { return Boolean(signedOutAt) && now() - signedOutAt < SIGNED_OUT_REST_MS; }

  async function warm(o = {}) {
    if (resting()) return false;
    const cliPath = await finder.path();
    if (!cliPath || (o.still && !o.still()) || (o.wanted && !o.wanted())) return false;
    try { return getPool(cliPath).warm({ model: modelOf(o), effort: effortOf(o), system: o.system }); } catch { return false; }
  }

  async function ask(prompt, o = {}) {
    const cliPath = await finder.path();
    if (o.signal && o.signal.aborted) return { error: 'aborted' };
    if (!cliPath) return { error: 'cli_missing' };
    const content = [];
    const pictures = [o.image, o.closeUp].filter(Boolean);
    pictures.forEach((dataUrl, i) => { if (pictures.length > 1) content.push({ type: 'text', text: 'Picture ' + (i + 1) + ':' }); content.push({ type: 'image', dataUrl }); });
    content.push({ type: 'text', text: prompt });
    const result = await getPool(cliPath).run({ model: modelOf(o), effort: effortOf(o), system: o.system, content, onDelta: o.onDelta, timeoutMs: TIMEOUT_MS, signal: o.signal });
    if (result.error === 'cli_spawn_failed') { finder.forget(); close(); }   // it moved or was removed: look again next time
    noteResult(result);
    return result;
  }

  // One search phrase, looked up in a process of its own (lookup.js). The pool stays without tools.
  async function lookup(query, { signal } = {}) {
    const cliPath = await finder.path();
    if (!cliPath) return { error: 'cli_missing' };
    const cwd = path.join(baseDir, 'claude-cwd');
    try { fs.mkdirSync(cwd, { recursive: true }); } catch {}
    return claudeLookup({ cliPath, cwd, env: env(), model: MODEL, query, signal, spawn });
  }

  async function status() {
    const cliPath = await finder.path();
    if (!cliPath) return { installed: false, signedIn: false };
    const out = await new Promise((resolve) => {
      const shim = /\.(cmd|bat)$/i.test(cliPath);
      run(shim ? 'cmd.exe' : cliPath, [...(shim ? ['/c', cliPath] : []), 'auth', 'status'], { timeout: 10000, env: env(), windowsHide: true }, (_e, stdout) => resolve(stdout));
    });
    return { installed: true, ...readAuthStatus(out) };
  }

  // Claude Code opens the browser itself and ends when the sign-in is done.
  // Its stdin stays open: closed, it would stop waiting for the browser.
  async function signIn({ signal } = {}) {
    const cliPath = await finder.path();
    if (!cliPath) return { error: 'cli_missing' };
    return new Promise((resolve) => {
      let child, timer, done = false;
      const finish = (r) => { if (done) return; done = true; clearTimeout(timer); if (signal) signal.removeEventListener('abort', stop); resolve(r); };
      const stop = () => { killTree(child); finish({ error: 'aborted' }); };
      try { child = track(spawn(cliPath, ['auth', 'login', '--claudeai'], { env: env(), cwd: baseDir, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] })); }
      catch (e) { resolve({ error: 'cli_spawn_failed', detail: e.message }); return; }
      if (child.stdin) child.stdin.on('error', () => {});
      child.on('error', (e) => finish({ error: 'cli_spawn_failed', detail: e.message }));
      child.on('close', (code) => { if (code === 0) signedOutAt = 0; finish(code === 0 ? { ok: true } : { error: 'sign_in_failed' }); });
      timer = setTimeout(() => { killTree(child); finish({ error: 'sign_in_failed', detail: 'timed out' }); }, SIGN_IN_MS);
      if (signal) { if (signal.aborted) stop(); else signal.addEventListener('abort', stop, { once: true }); }
    });
  }

  return { id: 'claude', status, ask, lookup, warm, signIn, close, noteResult, resting };
}

module.exports = { createClaudePlan, readAuthStatus, MODEL, SIGNED_OUT_REST_MS };
