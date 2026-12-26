'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { installer } = require('../../src/plans/opencode-install');
const Tour = require('../src/tour');
const { view } = require('../home/plans');
const { PLANS } = require('../../src/plans/catalog');

function tmp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'just click setup-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
const sha = data => createHash('sha256').update(data).digest('hex');
const mac = { skip: process.platform !== 'darwin' };

test('install verifies both pins, reuses only an intact CLI and cleans staging on failure', mac, async t => {
  const dir = tmp(t), data = 'test fixture';
  fs.writeFileSync(path.join(dir, 'opencode'), data);
  const zip = execFileSync('/usr/bin/zip', ['-q', '-', 'opencode'], { cwd: dir });
  const pin = { version: 'test', bytes: zip.length, archive: sha(zip), binary: sha(data) };
  let calls = 0;
  const download = async () => { calls++; return new Response(zip); };
  const tools = installer(dir, pin, download);
  const run = x => x.install(new AbortController().signal, () => {});
  const file = await run(tools);
  assert.equal(await tools.installed(), file);
  assert.equal(await run(tools), file);
  assert.equal(calls, 1);
  fs.writeFileSync(file, 'corrupted');
  assert.equal(await tools.installed(), null);
  await assert.rejects(run(installer(dir, { ...pin, archive: 'bad' }, download)), /verification/);
  await assert.rejects(run(installer(dir, { ...pin, binary: 'bad' }, download)), /verification/);
  await assert.rejects(run(installer(dir, pin, async () => new Response('offline', { status: 503 }))), /download/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'corrupted');
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['opencode']);
  await run(tools);
  assert.equal(await tools.installed(), file);
  assert.equal(fs.readFileSync(path.join(dir, 'opencode'), 'utf8'), data);
});

test('aborting the download leaves no partial executable', async t => {
  const dir = tmp(t), ctl = new AbortController();
  const tools = installer(dir, { version: 'test', bytes: 10 }, async () => {
    ctl.abort();
    return new Response('partial');
  });
  await assert.rejects(tools.install(ctl.signal, () => {}), { name: 'AbortError' });
  assert.equal(await tools.installed(), null);
  assert.deepEqual(fs.readdirSync(path.join(dir, 'tools', 'opencode', 'test')), []);
});

test('the Mac tour offers explicit setup with disclosure, Settings offers cancel and retry', () => {
  const caps = { mac: true, freeSetup: true };
  assert.equal(Tour.nextStep(Tour.STEP.voice, caps), Tour.STEP.ai);
  const card = Tour.card(Tour.STEP.ai, { caps });
  assert.match(card.body, /free option with no account/);
  assert.deepEqual(card.actions.map(a => a.id), ['tour-free', 'tour-pick-plan', 'tour-next']);
  assert.equal(card.actions.some(a => a.primary), false);
  assert.match(card.actions[1].label, /Claude or ChatGPT/);
  assert.match(card.body, /screenshots/);
  assert.match(card.body, /AI can be wrong/);
  const paid = Tour.card(Tour.STEP.ai, { caps: { ...caps, cli: true, plan: 'codex' } });
  assert.ok(paid.actions.some(a => a.id === 'tour-free' && !a.primary));
  const tile = state => view({ ...PLANS.opencode, managed: true, state });
  assert.equal(tile('not_installed').buttons[0].do, 'download');
  assert.equal(tile('setting_up').buttons[0].do, 'cancel-free');
  assert.equal(tile('limit').buttons[0].do, 'download');
  assert.deepEqual(tile('off').buttons, []);
});

// Run the real plan manager with a private fake installer and the protocol
// stand-in. No contacts with a provider or changes to the user's settings.
// mine: the version of an OpenCode the person already has, or nothing.
function harness(t, how, offered = true, mine) {
  const dir = tmp(t), log = path.join(dir, 'requests');
  const Module = require('node:module'), load = Module._load;
  const entry = require.resolve('../../src/ai');
  const script = path.join(__dirname, 'fake-opencode.js');
  const cli = require('../../src/plans/opencode');
  const ownFile = path.join(dir, 'opencode');
  if (mine !== undefined) fs.writeFileSync(ownFile, '#!' + process.execPath + '\nprocess.env.FAKE = process.env.FAKE || ' + JSON.stringify(JSON.stringify({ version: mine })) + ';\nrequire(' + JSON.stringify(script) + ');\n', { mode: 0o755 });
  let installed = false;
  const tools = {
    installed: async () => installed ? script : null,
    install: async (signal, report) => {
      report('installing');
      signal.throwIfAborted();
      installed = true;
    }
  };
  delete require.cache[entry];
  Module._load = function (id, ...rest) {
    if (id === 'electron') return { app: { getPath: () => dir, getVersion: () => 'test' } };
    if (id === './plans/opencode-install') return { supported: true, installer: () => tools };
    if (id === './plans/find') {
      const find = load.call(this, id, ...rest);
      return { ...find, createFinder: name => name === 'opencode' ? { path: async () => mine === undefined ? null : ownFile, forget() {} } : find.createFinder(name) };
    }
    if (id === './plans/opencode') return { createOpenCodePlan: options => cli.createOpenCodePlan({
      ...options, env: () => ({ LOG: log, FAKE: JSON.stringify(how) }),
      spawn: (cmd, args, opts) => require('node:child_process').spawn(process.execPath, [cmd, ...args], opts)
    }) };
    return load.call(this, id, ...rest);
  };
  let ai;
  try { ai = require(entry); } finally { Module._load = load; }
  t.after(() => { ai.shutdown(); delete require.cache[entry]; });
  if (offered) fs.writeFileSync(path.join(dir, 'try-free-option'), '');
  ai.setPlan('codex');
  return { ai, log, downloaded: () => installed };
}
const unix = { skip: process.platform === 'win32' };
test('only a successful fixed text probe replaces the old plan', unix, async t => {
  const { ai, log } = harness(t, { reply: 'OK' });
  const r = await ai.setupOpenCode(() => {}, ai.setPlan, { download: true });
  assert.equal(r.ok, true);
  assert.equal(await ai.currentPlan(), 'opencode');
  const calls = fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse);
  const sent = calls.find(c => /\/prompt$/.test(c.call)).body;
  assert.deepEqual(sent, { text: 'Reply with exactly the word OK and nothing else.' });
});
test('the free option is offered only where it is being tried', unix, async t => {
  const off = harness(t, { reply: 'OK' }, false).ai;
  off.setEnabled(false);
  assert.deepEqual((await off.plans()).plans.map(p => p.id), ['claude', 'codex']);
  off.setEnabled(true);
  assert.deepEqual(await off.setupOpenCode(() => {}, off.setPlan), { ok: false, message: 'The free option is not available yet.' });
  assert.equal(await off.currentPlan(), 'codex');
  const on = harness(t, {}).ai;
  on.setEnabled(false);
  assert.ok((await on.plans()).plans.some(p => p.id === 'opencode'));
});
test('an OpenCode they already have is used and nothing is downloaded', unix, async t => {
  const { ai, log, downloaded } = harness(t, { reply: 'OK' }, true, 'opencode v2.6.3');
  const tile = async () => (await ai.plans()).plans.find(p => p.id === 'opencode');
  assert.deepEqual([(await tile()).state, (await tile()).own], ['installed', { version: '2.6.3', fits: '' }]);
  assert.equal((await ai.status()).freeCopy, 'own');
  assert.equal(fs.existsSync(log), false, 'only asked its version so far');
  assert.equal((await ai.setupOpenCode(() => {}, ai.setPlan)).ok, true);
  assert.equal(downloaded(), false);
  assert.equal(await ai.currentPlan(), 'opencode');
  assert.equal((await tile()).state, 'ready');
});
test('no usable OpenCode: the size is said and nothing is downloaded until that press', unix, async t => {
  for (const [mine, fits, says] of [[undefined, undefined, /not on this Mac/], ['opencode v2.5.1', 'old', /too old/], ['opencode v2.7.0', 'newer', /newer/], ['', 'unknown', /can’t tell/]]) {
    const { ai, downloaded } = harness(t, { reply: 'OK' }, true, mine);
    const r = await ai.setupOpenCode(() => {}, ai.setPlan);
    assert.deepEqual([r.ok, r.needsDownload, downloaded()], [false, true, false]);
    assert.match(r.message, says); assert.match(r.message, /114 MB to download, 235 MB on your Mac/);
    const p = (await ai.plans()).plans.find(x => x.id === 'opencode');
    assert.deepEqual([p.state, p.own && p.own.fits], ['not_installed', mine === undefined ? null : fits]);
    assert.equal(await ai.currentPlan(), 'codex');
    assert.equal((await ai.setupOpenCode(() => {}, ai.setPlan, { download: true })).ok, true);
    assert.equal(downloaded(), true);
  }
});
test('one of theirs that will not start is left alone, and a copy is offered', unix, async t => {
  const { ai, downloaded } = harness(t, { quits: true }, true, 'opencode v2.6.7');
  const r = await ai.setupOpenCode(() => {}, ai.setPlan);
  assert.deepEqual([r.ok, r.needsDownload, downloaded()], [false, true, false]);
  assert.match(r.message, /did not start\. It stays as it is/);
  assert.equal((await ai.plans()).plans.find(x => x.id === 'opencode').state, 'failed');
});
test('the size said matches the pin, and a full disk stops it before the download', async t => {
  const { release } = require('../../src/plans/opencode-install');
  assert.equal(PLANS.opencode.size, Math.round(release.bytes / 1e6) + ' MB to download, ' + Math.round(release.unpacked / 1e6) + ' MB on your Mac');
  let asked = 0;
  const full = installer(tmp(t), release, async () => { asked++; return new Response(''); }, async () => ({ bavail: 100, bsize: 1e6 }));
  await assert.rejects(full.install(new AbortController().signal, () => {}), { code: 'ENOSPC', free: 1e8 });
  assert.equal(asked, 0);
});
test('the intro says what setting up will do on this Mac', () => {
  const says = freeCopy => Tour.card(Tour.STEP.ai, { caps: { mac: true, freeSetup: true, freeCopy } }).body;
  assert.match(says(), /download it \(114 MB to download, 235 MB on your Mac\)/);
  for (const c of ['own', 'private']) assert.match(says(c), /already on this Mac, so there is nothing to download/);
  assert.match(says('unfit'), /235 MB on your Mac\) and test it\. Yours stays as it is/);
});
test('free quota, no eligible model and an invalid answer preserve the previous plan', unix, async t => {
  for (const [how, code] of [[{ retry: 'Free usage exceeded' }, 'cli_spend_limit'], [{ models: [] }, 'no_free_model'], [{ reply: 'no' }, 'unexpected_reply']]) {
    const { ai } = harness(t, how);
    const r = await ai.setupOpenCode(() => {}, ai.setPlan, { download: true });
    assert.equal(r.error, code);
    assert.equal(await ai.currentPlan(), 'codex');
  }
});
test('concurrent clicks, Stop and Off never start another installation or change the plan', async t => {
  const { ai, log } = harness(t, {});
  let count = 0;
  const start = () => ai.setupOpenCode(() => count++, ai.setPlan, { download: true });
  const first = start(), other = start();
  ai.stopAll();
  assert.equal((await other).ok, false);
  assert.equal((await first).ok, false);
  ai.setEnabled(false);
  assert.equal((await start()).ok, false);
  assert.equal(count, 1);
  assert.equal(await ai.currentPlan(), 'codex');
  assert.equal(fs.existsSync(log), false);
});
