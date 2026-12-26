'use strict';
// The plans an answer can come from (src/plans): each is run for real against a stand-in tool that
// speaks its protocol, so what is checked is what the person gets: the words as they arrive, nothing
// after Stop, no tools, a plain reason when it fails, and nothing left running.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const { createCodexPlan, pickModel: codexModel, classify: codexError } = require('../../src/plans/codex');
const openCode = require('../../src/plans/opencode-api');
const { createOpenCodePlan, pickModel: freeModel, classify: openCodeError, ALLOWED_MODELS } = require('../../src/plans/opencode');
const { createClaudePlan, readAuthStatus } = require('../../src/plans/claude');
const { toolEnv } = require('../../src/plans/find');
const { scriptFor, openTerminal } = require('../../src/plans/terminal');
const { classifyError, createParser } = require('../../src/claude-pool');
const { plainAskError, failureText, resetLine } = require('../src/ask-error');

const SKIP = process.platform === 'win32' ? 'the stand-ins are Unix scripts' : false;
const IMAGE = 'data:image/png;base64,iVBORw0KGgo=';
const later = (ms) => new Promise((r) => setTimeout(r, ms));
const alive = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };

function rig(kind, fake = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-plan-')), file = path.join(dir, 'log'), pids = [];
  fs.writeFileSync(file, '');
  const script = path.join(__dirname, 'fake-' + kind + '.js');
  const plan = (kind === 'codex' ? createCodexPlan : createOpenCodePlan)({ baseDir: dir, finder: { path: async () => script, forget() {} },
    env: () => ({ ...toolEnv({ ...process.env, OPENAI_API_KEY: 'k', OPENCODE_API_KEY: 'k' }), FAKE: JSON.stringify(fake), LOG: file }),
    spawn: (cmd, args, o) => { const c = spawn(process.execPath, [cmd, ...args], o); pids.push(c.pid); return c; } });
  return { dir, plan, pids, log: () => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) };
}

for (const [kind, fake, name = kind] of [['codex'], ['opencode']]) {
  test(name + ': the words arrive one by one, Stop ends them at once, and Off leaves nothing running', { skip: SKIP }, async () => {
    const r = rig(kind, fake);
    try {
      const got = [];
      const whole = await r.plan.ask('What is this?', { image: IMAGE, system: 'You are Pip.', fast: true, onDelta: (t) => got.push(t) });
      assert.equal(whole.text, 'w1 w2 w3 w4 w5 ', 'thinking is not part of the answer');
      assert.equal(got.length, 5);
      const ctl = new AbortController(), heard = [];
      const cut = await r.plan.ask('Again', { signal: ctl.signal, onDelta: (t) => { heard.push(t); if (heard.length === 2) ctl.abort(); } });
      assert.equal(cut.error, 'aborted');
      await later(120);
      assert.equal(heard.length, 2, 'no words after Stop');
      const early = new AbortController(), asked = r.plan.ask('Never mind', { signal: early.signal });
      early.abort();
      assert.equal((await asked).error, 'aborted');
      assert.equal((await r.plan.ask('Still there?')).text, 'w1 w2 w3 w4 w5 ', 'it answers after a stop');
      assert.equal(r.pids.filter(alive).length, 1, 'one process for all of them');
    } finally { r.plan.close(); }
    await later(200);
    assert.equal(r.pids.some(alive), false, 'nothing is left running');
  });
}

test('codex: every question is an isolated, unsaved conversation with no tools, and approvals are refused', { skip: SKIP }, async () => {
  const r = rig('codex');
  try { await r.plan.ask('Hi', { image: IMAGE, system: 'You are Pip.', effort: 'high' }); await later(50); } finally { r.plan.close(); }
  const sent = r.log(), of = (m) => sent.find((x) => x.method === m).params;
  const t = of('thread/start');
  assert.deepEqual([t.isolatedDynamicTools, t.ephemeral, t.dynamicTools, t.environments, t.sandbox, t.approvalPolicy, t.modelProvider], [true, true, [], [], 'read-only', 'never', 'openai']);
  assert.equal(t.model, 'eyes', 'a model that can see the screenshot');
  assert.equal(t.baseInstructions, 'You are Pip.');
  assert.deepEqual(of('turn/start').input, [{ type: 'image', url: IMAGE }, { type: 'text', text: 'Hi' }]);
  assert.equal(of('turn/start').effort, undefined, 'an effort the model does not have is left out');
  assert.ok(sent.find((x) => x.id === 'ask-1').error, 'the answer to an approval is no');
});

test('codex: one that does not confirm the isolated mode is never asked anything', { skip: SKIP }, async () => {
  const r = rig('codex', { old: true });
  try {
    const got = await r.plan.ask('Hi', { image: IMAGE });
    assert.equal(got.error, 'cli_unsupported');
    assert.ok(!r.log().some((x) => x.method === 'turn/start'), 'the screenshot was not sent');
    assert.match(got.detail, /Codex 0\.178\.0 .*0\.179\.0 or newer/, 'the log says which version it was');
    await later(200);
    assert.equal(alive(r.pids[0]), false, 'the old one is not kept for the next question');
  } finally { r.plan.close(); }
});

test('codex: updated while the app is open, the new one answers without a restart', { skip: SKIP }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-codex-')), cmd = path.join(dir, 'codex');
  const put = (v) => { const f = path.join(dir, v); fs.copyFileSync(path.join(__dirname, 'fake-codex.js'), f + '.js'); fs.rmSync(cmd, { force: true }); fs.symlinkSync(f + '.js', cmd); };
  put('one');
  const pids = [], said = [];
  const plan = createCodexPlan({ baseDir: dir, finder: { path: async () => cmd, forget() {} }, log: (m) => said.push(m),
    env: () => ({ ...process.env, FAKE: '{}', LOG: path.join(dir, 'log') }),
    spawn: (c, args, o) => { const p = spawn(process.execPath, [c, ...args], o); pids.push(p.pid); return p; } });
  try {
    assert.ok((await plan.ask('Hi')).text);
    fs.rmSync(cmd);
    assert.ok((await plan.ask('Half way through an update')).text, 'the running one still answers');
    assert.equal(pids.length, 1);
    put('two');
    assert.ok((await plan.ask('Hi again')).text);
    assert.equal(pids.length, 2, 'the new file was started');
    await later(200);
    assert.equal(alive(pids[0]), false, 'the old one is gone');
    assert.match(said[0], /^codex 0\.180\.0 started from /);
  } finally { plan.close(); }
});

test('codex: a command, a used-up plan and a stop it ignores', { skip: SKIP }, async () => {
  const tool = rig('codex', { tool: true });
  try { assert.equal((await tool.plan.ask('Hi')).error, 'cli_ran_tools'); } finally { tool.plan.close(); }
  const limit = rig('codex', { error: { message: 'You have hit your usage limit.', codexErrorInfo: 'usageLimitExceeded' } });
  try { const got = await limit.plan.ask('Hi'); assert.equal(got.error, 'cli_spend_limit'); assert.equal(got.resetsAt, 1900000000, 'the window that is used up, not the other'); } finally { limit.plan.close(); }
  const deaf = rig('codex', { deaf: true });
  try {
    const ctl = new AbortController();
    assert.equal((await deaf.plan.ask('Hi', { signal: ctl.signal, onDelta: () => ctl.abort() })).error, 'aborted');
    await later(2300);
    assert.equal(alive(deaf.pids[0]), false, 'the process is ended when it will not stop');
  } finally { deaf.plan.close(); }
});

test('codex: a ChatGPT sign-in is a plan, an API key is not, and only OpenAI pages are opened', { skip: SKIP }, async () => {
  const cases = [[{}, { installed: true, signedIn: true, planName: 'plus' }], [{ account: { type: 'apiKey' } }, { installed: true, signedIn: false, planName: '' }], [{ account: null }, { installed: true, signedIn: false, planName: '' }]];
  for (const [fake, want] of cases) { const r = rig('codex', fake); try { const s = await r.plan.status(); assert.deepEqual({ ...s, planName: s.planName || '' }, want); } finally { r.plan.close(); } }
  const opened = [], good = rig('codex', { login: true });
  try { assert.deepEqual(await good.plan.signIn({ openUrl: async (u) => opened.push(u) }), { ok: true }); } finally { good.plan.close(); }
  const bad = rig('codex', { authUrl: 'https://openai.com.evil.test/' });
  try { assert.equal((await bad.plan.signIn({ openUrl: async (u) => opened.push(u) })).error, 'sign_in_failed'); } finally { bad.plan.close(); }
  assert.deepEqual(opened, ['https://auth.openai.com/oauth']);
  const gone = rig('codex'), ctl = new AbortController();
  try { const p = gone.plan.signIn({ signal: ctl.signal, openUrl: async () => ctl.abort() }); assert.equal((await p).error, 'aborted'); } finally { gone.plan.close(); }
});

test('opencode: its own home, asks before everything, an allowed model, and the conversation deleted', { skip: SKIP }, async () => {
  const r = rig('opencode');
  try { await r.plan.ask('Hi', { image: IMAGE, system: 'You are Pip.' }); await later(80); } finally { r.plan.close(); }
  const [start, ...calls] = r.log(), ask = [{ action: '*', resource: '*', effect: 'ask' }], sent = (re) => calls.find((c) => re.test(c.call)).body;
  assert.ok(start.env.HOME.startsWith(r.dir), 'not the person\'s own settings');
  assert.equal(start.env.KEY, '');
  assert.ok(fs.existsSync(path.join(r.dir, 'opencode-home', 'empty', '.git', 'HEAD')), 'a workspace of its own, not a project further up');
  assert.ok(start.args.includes('127.0.0.1'));
  const c = start.env.CONFIG;
  assert.deepEqual([c.share, c.update, c.permissions, c.agents], ['disabled', 'disable', ask, undefined]);
  assert.equal(c.snapshots, false);
  assert.ok(c.policies.some((p) => p.action === 'mcp.use' && p.resource === '*' && p.effect === 'deny'));
  assert.deepEqual(sent(/POST \/api\/session$/), { title: 'question', model: { providerID: 'opencode', id: 'hy4-flash-free' }, permissions: ask }, 'a free model that trains on people is passed over');
  assert.match(sent(/instructions/).value, /Do not use any tools[\s\S]*You are Pip\.$/);
  assert.deepEqual(sent(/prompt$/), { text: 'Hi', files: [{ uri: IMAGE, name: 'screen' }] });
  assert.ok(calls.some((x) => x.call === 'DELETE /api/session/ses_1'));
});

test('opencode: every tool it asks for is refused, and the answer still comes', { skip: SKIP }, async () => {
  const r = rig('opencode', { asks: 2 });
  try { assert.equal((await r.plan.ask('Hi')).text.trim(), 'w1 w2 w3 w4 w5'); } finally { r.plan.close(); }
  assert.deepEqual(r.log().filter((c) => /permission/.test(c.call || '')).map((c) => [c.call, c.body.decision]),
    [1, 2].map((n) => ['POST /api/session/ses_1/permission/per_' + n + '/reply', 'reject']));
  for (const [fake, want] of [[{ asks: 99 }, 'cli_ran_tools'], [{ ran: true }, 'cli_ran_tools'], [{ retry: 'Free usage limit reached' }, 'cli_spend_limit'], [{ error: { type: 'provider', message: 'overloaded', status: 503 } }, 'cli_busy']]) {
    const one = rig('opencode', fake);
    try { assert.equal((await one.plan.ask('Hi')).error, want); } finally { one.plan.close(); }
  }
});

test('opencode: an answer that beats its own question to the end does not cost the next one', { skip: SKIP }, async () => {
  const r = rig('opencode', { slow: true, reply: 'OK' });
  try { for (let i = 0; i < 4; i++) { assert.equal((await r.plan.ask('Hi')).text, 'OK', 'question ' + i); if (i % 2) await later(300); } } finally { r.plan.close(); }
  assert.equal(r.log().filter((l) => l.env).length, 1, 'one OpenCode for all of them');
});

test('opencode: too old, too new and broken are told apart, and only a checked version is started', { skip: SKIP }, async () => {
  for (const [version, want] of [['1.19.6', 'cli_unsupported'], ['opencode v2.5.1', 'cli_unsupported'], ['opencode v2.7.0', 'cli_too_new'], ['opencode v3.0.1', 'cli_too_new'], ['', 'cli_spawn_failed']]) {
    const r = rig('opencode', { version });
    try { const s = await r.plan.status(); assert.equal(s.error, want, version); assert.match(s.detail, version ? /\d\.\d+\.\d/ : /did not say/); assert.deepEqual(r.log(), [], 'not started'); } finally { r.plan.close(); }
  }
  for (const [fake, want, why] of [[{ flag: '--hostname' }, 'cli_unsupported', /Unrecognized flag: --hostname/], [{ quits: true }, 'cli_spawn_failed', /2\.6\.7 did not start: bad settings/]]) {
    const r = rig('opencode', fake);
    try { const s = await r.plan.status(); assert.equal(s.error, want); assert.match(s.detail, why); } finally { r.plan.close(); }
  }
});

test('opencode: no allowed model means no question; used up is said, not waited out', { skip: SKIP }, async () => {
  const none = rig('opencode', { models: [] });
  try { assert.equal((await none.plan.ask('Hi')).error, 'no_free_model'); assert.equal((await none.plan.status()).error, 'no_free_model'); assert.ok(!none.log().some((c) => /prompt/.test(c.call || ''))); } finally { none.plan.close(); }
  const used = rig('opencode', { retry: 'Free usage exceeded' });
  try { assert.equal((await used.plan.ask('Hi')).error, 'cli_spend_limit'); } finally { used.plan.close(); }
});

test('opencode: a free model that is gone or overloaded gives the question to the other one, a used-up limit does not', { skip: SKIP }, async () => {
  const both = ['deepseek-v4.1-flash-free', 'hy4-flash-free'], [first, second] = ALLOWED_MODELS;
  const busy = { message: 'overloaded', data: { statusCode: 503 } }, missing = { name: 'ModelNotFound', message: 'x' }, used = { message: 'Free usage limit reached' };
  const asked = (r) => r.log().filter((c) => c.call === 'POST /api/session').map((c) => c.body.model.id);
  const run = async (down, times = 1) => {
    const r = rig('opencode', { models: both, down, reply: 'OK' }), got = [];
    try { for (let i = 0; i < times; i++) { const a = await r.plan.ask('Hi'); got.push(a.text || a.error); } await later(80); } finally { r.plan.close(); }
    assert.equal(r.log().filter((c) => /^DELETE/.test(c.call || '')).length, asked(r).length, 'every conversation is deleted');
    return [got, asked(r)];
  };
  assert.deepEqual(await run({ [first]: busy }), [['OK'], [first, second]]);
  assert.deepEqual(await run({ [first]: missing }, 2), [['OK', 'OK'], [first, second, second]], 'one that is gone is not asked again');
  assert.deepEqual(await run({ [first]: used }), [['cli_spend_limit'], [first]]);
  assert.deepEqual(await run({ [first]: busy, [second]: busy }), [['cli_busy'], [first, second]]);
});

test('opencode: a used-up free limit is known by its type, and says when it comes back', { skip: SKIP }, async () => {
  // As 2.6.7 words it (its own code, and on a Mac, 2026-12-26).
  const error = { type: 'provider.free-limit', message: 'Something new', status: 429, retryAfterMs: 3600000 };
  const r = rig('opencode', { error });
  try {
    const got = await r.plan.ask('Hi'), wait = got.resetsAt - Date.now() / 1000;
    assert.equal(got.error, 'cli_spend_limit');
    assert.ok(wait > 3500 && wait < 3700, String(wait));
    assert.match(plainAskError(failureText({ ...got, plan: 'opencode' })), /^The free option is out of usage for now\. It resets .*\d:\d\d [AP]M\./);
  } finally { r.plan.close(); }
  assert.equal(openCodeError({ message: 'Free usage limit reached. Connect a provider or subscribe to OpenCode Go to keep going, or switch models.' }), 'cli_spend_limit');
});

test('opencode: one left behind by a crash is ended before another starts', { skip: SKIP }, async () => {
  const r = rig('opencode');
  const old = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)', 'opencode', 'serve'], { detached: true, stdio: 'ignore' });
  const other = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { detached: true, stdio: 'ignore' });
  const pidFile = path.join(r.dir, 'opencode.pid');
  try {
    fs.writeFileSync(pidFile, String(old.pid)); await r.plan.status(); r.plan.close(); await later(100);
    assert.equal(old.exitCode !== null || old.signalCode !== null, true);
    fs.writeFileSync(pidFile, String(other.pid)); await r.plan.status(); await later(50);
    assert.equal(alive(other.pid), true, 'a reused number that is something else is left alone');
  } finally { r.plan.close(); for (const c of [old, other]) { try { c.kill('SIGKILL'); } catch {} } }
});

test('models: codex takes its default if it can see; the free list is short and must cost nothing', () => {
  const eyes = { id: 'a', isDefault: true }, blind = { id: 'b', isDefault: true, inputModalities: ['text'] };
  assert.equal(codexModel([{ id: 'x' }, eyes]).id, 'a'); assert.equal(codexModel([blind, { id: 'c', hidden: true }]), null);
  const id = ALLOWED_MODELS[0], model = { id, providerID: 'opencode', cost: [{ input: 0, output: 0 }], capabilities: { input: ['text', 'image'] } };
  return Promise.all([{}, { cost: [{ input: 1, output: 1 }] }, { cost: [] }, { capabilities: { input: ['text'] } }].map(async (o) => freeModel(await openCode.models(async () => ({ data: [{ ...model, ...o }] }), 'opencode'))))
    .then((got) => assert.deepEqual(got, [id, null, null, null], 'free and sees; no longer free; no price given; cannot see'));
});

test('Claude Code: a plan sign-in is ready, a key or an old version is not taken for one', async () => {
  assert.deepEqual(readAuthStatus('{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"max"}'), { signedIn: true, planName: 'max' });
  assert.equal(readAuthStatus('{"loggedIn":true,"authMethod":"api_key"}').signedIn, false);
  assert.equal(readAuthStatus('{"loggedIn":false,"authMethod":"none"}').signedIn, false);
  assert.equal(readAuthStatus('error: unknown command').signedIn, null);
  const c = Object.assign(new EventEmitter(), { stdin: new EventEmitter(), kill() {} });
  const plan = createClaudePlan({ baseDir: os.tmpdir(), finder: { path: async () => '/x/claude', forget() {} }, env: () => ({}), spawn: (_f, args) => { c.args = args; setImmediate(() => c.emit('close', 0)); return c; } });
  assert.deepEqual(await plan.signIn(), { ok: true });
  assert.deepEqual(c.args, ['auth', 'login', '--claudeai']);
});

test('Claude\'s real limit words are a limit, with the time it comes back', () => {
  for (const s of ['You\'ve hit your session limit · resets 3:45pm', 'You\'ve hit your weekly limit · resets Mon 12:00am', 'You\'ve hit your Opus limit · resets 3:45pm', 'You\'ve hit your org\'s monthly spend limit', 'You\'ve hit your team\'s shared budget']) assert.equal(classifyError(s), 'cli_spend_limit', s);
  assert.match(plainAskError(failureText({ error: 'cli_spend_limit', detail: 'You\'ve hit your session limit · resets 3:45pm', plan: 'claude' })), /^Your Claude plan is out of usage for now\. It resets 3:45pm\./);
  const p = createParser();
  p.feed('{"type":"rate_limit_event","rate_limit_info":{"status":"allowed_warning","resetsAt":5}}'); assert.equal(p.resetsAt, null);
  p.feed('{"type":"rate_limit_event","rate_limit_info":{"status":"rejected","resetsAt":1900000000}}'); assert.equal(p.resetsAt, 1900000000);
  const now = new Date(2026, 11, 25, 9, 0), at = (d, h) => new Date(2026, 11, d, h, 0) / 1000;
  assert.equal(resetLine(at(25, 16), '', now), 'It resets at 4:00 PM.');
  assert.equal(resetLine(at(28, 0), '', now), 'It resets Monday at 12:00 AM.');
  assert.equal(resetLine(null, 'You have hit a limit'), '');
});

test('each tool\'s own errors become the app\'s', () => {
  for (const [e, want] of [[{ codexErrorInfo: 'unauthorized' }, 'cli_not_logged_in'], [{ codexErrorInfo: 'rateLimitExceeded' }, 'cli_too_many'], [{ codexErrorInfo: 'serverOverloaded' }, 'cli_busy'],
    [{ codexErrorInfo: { httpConnectionFailed: { httpStatusCode: null } } }, 'cli_offline'], [{ codexErrorInfo: { responseTooManyFailedAttempts: { httpStatusCode: 401 } } }, 'cli_not_logged_in'], [{ message: 'odd' }, 'cli_failed']]) assert.equal(codexError(e), want, JSON.stringify(e));
  for (const [e, want] of [[{ data: { statusCode: 429, message: 'Free usage exceeded' } }, 'cli_spend_limit'], [{ data: { statusCode: 429, message: 'slow down' } }, 'cli_too_many'], [{ name: 'ProviderAuthError' }, 'no_free_model'], [{ data: { message: 'fetch failed' } }, 'cli_offline']]) assert.equal(openCodeError(e), want, JSON.stringify(e));
});

test('Terminal shows the official command and runs it only after Return', { skip: SKIP }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-term-'));
  let opened = '';
  assert.deepEqual(await openTerminal('codex', 'install', { dir, openPath: async (f) => { opened = f; return ''; } }), { ok: true });
  assert.equal(fs.statSync(opened).mode & 0o777, 0o700);
  const s = fs.readFileSync(opened, 'utf8');
  assert.ok(s.indexOf('read -r _ || exit 0') < s.indexOf('( set -o pipefail; curl'), 'the wait comes first');
  assert.match(scriptFor('claude', 'update', '/Users/a b/it\'s/claude'), /if '\/Users\/a b\/it'\\''s\/claude' update; then/);
  assert.equal(scriptFor('opencode', 'signIn'), null, 'the free option has no sign-in');
  assert.equal(scriptFor('nope', 'install'), null); assert.equal(scriptFor('claude', 'constructor'), null);
});
