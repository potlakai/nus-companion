// "The first day it was super quick; I shut down my computer and now it's very
// slow" (a user, 2026-11-23). After a restart the Companion starts at sign-in,
// cold, and some parts did not come back (0.1.40):
//   - the Windows probe gave up for the whole day when its first ping missed 15 s
//   - Fable was loaded again on a press only when picked by hand, so after its
//     30 quiet minutes every reply was in the Windows voice
//   - every talk-key press loaded Parakeet (650 MB) though that ask never waits for it
//   - a speech model download cut off by a shutdown began again from zero
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');

const { createProbe, PING_TRIES_MS } = require('../src/win/probe');
const { createVoice, download, MODELS, VOICES, DEFAULT_VOICE } = require('../src/voice/index');
const { createParakeet, pressLoads, PARAKEET_IDLE_UNLOAD_MS } = require('../src/voice/parakeet');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8').replace(/\r\n/g, '\n');
const tmp = (name) => fs.mkdtempSync(path.join(os.tmpdir(), 'nus-cold-' + name + '-'));
async function waitFor(fn, ms = 3000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 5)); }
  return fn();
}

// ---- the probe ------------------------------------------------------------------
function fakeSpawn() {
  const children = [];
  const spawn = () => {
    const child = new EventEmitter();
    child.stdout = new PassThrough();
    child.stderr = new PassThrough();
    child.written = [];
    child.stdin = { destroyed: false, write: (s) => { child.written.push(JSON.parse(s)); return true; }, end: () => {} };
    child.killed = false;
    child.kill = () => { child.killed = true; child.emit('exit', 0, null); };
    child.answerPing = () => { const ping = child.written.find((m) => m.op === 'ping'); child.stdout.write(JSON.stringify({ id: ping.id, ok: true, pid: 77, ps: '5.1' }) + '\n'); };
    children.push(child);
    return child;
  };
  return { spawn, children };
}

test('a probe that is slow to answer at sign-in is started again with longer to answer, and comes up', async () => {
  assert.deepEqual(PING_TRIES_MS, [15000, 45000, 90000], 'fifteen seconds, then forty-five, then ninety');
  const { spawn, children } = fakeSpawn();
  const logs = [], seen = [];
  const probe = createProbe({ spawn, platform: 'win32', script: 'C:\\probe.ps1', pingTriesMs: [40, 400, 800], slowRetryMs: 5, log: (m) => logs.push(m) });
  probe.on('availability', (v) => seen.push(v));
  probe.start();
  assert.equal(children.length, 1);
  // The first start never answers: it is stopped and started again, not given up on.
  assert.ok(await waitFor(() => children.length === 2), 'started again');
  assert.equal(children[0].killed, true);
  assert.ok(logs.some((l) => /no ping reply in 0 s, starting it again/.test(l)), logs.join(' | '));
  children[1].answerPing();
  assert.ok(await waitFor(() => probe.available));
  assert.deepEqual(seen, [false, true]);
  assert.equal(probe.status().slowStarts, 0, 'a start that answered clears the count');
  assert.ok(probe.status().firstPingMs >= 0);
  assert.ok(logs.some((l) => /ready in \d+ ms on try 2/.test(l)));
  probe.stop();
});

test('a probe that never answers is given up on after the last try, not restarted for ever', async () => {
  const { spawn, children } = fakeSpawn();
  const logs = [];
  const probe = createProbe({ spawn, platform: 'win32', script: 'C:\\probe.ps1', pingTriesMs: [20, 30, 40], slowRetryMs: 5, log: (m) => logs.push(m) });
  probe.start();
  assert.ok(await waitFor(() => logs.some((l) => /giving up/.test(l))), logs.join(' | '));
  await new Promise((r) => setTimeout(r, 120));
  assert.equal(children.length, 3, 'three tries, no fourth');
  assert.equal(probe.available, false);
  // Hands' sidecar is made the same way, so it gets the same tries.
  assert.match(read('index.js'), /hands = createProbe\(\{ script:/);
  // And route.log says when the probe came up, or why it went down.
  assert.match(read('index.js'), /routeLog\('probe: up in ' \+ st\.firstPingMs \+ ' ms'/);
  probe.stop();
});

// ---- the voice --------------------------------------------------------------------
test('a press loads our voice again whenever it is the voice, picked by hand or not', () => {
  const root = tmp('voice');
  const model = path.join(root, 'bundled', MODELS[VOICES[DEFAULT_VOICE].model].folder);
  fs.mkdirSync(model, { recursive: true });
  for (const f of MODELS[VOICES[DEFAULT_VOICE].model].files) fs.writeFileSync(path.join(model, f), 'x');
  const voiceFor = (s) => createVoice({ userData: path.join(root, 'profile'), settings: { get: () => s }, bundled: [path.join(root, 'bundled')] }).status();
  // What warmGuideBrain asks before it loads it.
  const loads = (st) => st.installed && st.voice !== 'system' && !st.ready;
  assert.equal(loads(voiceFor({})), true, 'no choice made: ours, so it is loaded again');
  assert.equal(loads(voiceFor({ voice: DEFAULT_VOICE })), true);
  assert.equal(loads(voiceFor({ voice: 'system' })), false, 'the Windows voice chosen: nothing to load');
  const main = read('index.js');
  const warm = main.slice(main.indexOf('function warmGuideBrain()'), main.indexOf('function warmGuideBrain()') + 900);
  assert.match(warm, /const st = getVoice\(\)\.status\(\); if \(st\.installed && st\.voice !== 'system' && !st\.ready\) getVoice\(\)\.warm\(\);/);
  assert.doesNotMatch(warm, /store\.getSettings\(\)\.voice &&/, 'no longer only a voice picked by hand');
});

// ---- Parakeet on the talk key -------------------------------------------------------
test('a talk-key press loads Parakeet only in a run of asks; one ask on its own loads nothing', () => {
  const now = 10 * 60 * 1000 * 6;
  assert.equal(pressLoads({ ready: false, loading: false, lastPressAt: 0, now }), false, 'the first press since the start');
  assert.equal(pressLoads({ ready: false, loading: false, lastPressAt: now - PARAKEET_IDLE_UNLOAD_MS - 1, now }), false, 'an ask on its own, minutes after the last');
  assert.equal(pressLoads({ ready: false, loading: false, lastPressAt: now - 40 * 1000, now }), true, 'the second ask of a run');
  assert.equal(pressLoads({ ready: true, loading: false, lastPressAt: 0, now }), true, 'loaded: the press keeps it');
  assert.equal(pressLoads({ ready: false, loading: true, lastPressAt: 0, now }), true, 'on its way: the press keeps it');
});

// ---- a download cut off by a shutdown -------------------------------------------------
function server(body, { honourRange = true, cutAt = 0 } = {}) {
  const ranges = [];
  const s = http.createServer((req, res) => {
    ranges.push(req.headers.range || '');
    const m = /^bytes=(\d+)-$/.exec(req.headers.range || '');
    if (m && honourRange) {
      const from = Number(m[1]);
      if (from >= body.length) { res.writeHead(416); res.end(); return; }
      res.writeHead(206, { 'Content-Length': body.length - from, 'Content-Range': 'bytes ' + from + '-' + (body.length - 1) + '/' + body.length });
      res.end(body.subarray(from));
      return;
    }
    res.writeHead(200, { 'Content-Length': body.length });
    if (cutAt) { res.write(body.subarray(0, cutAt)); setTimeout(() => res.socket.destroy(), 20); return; }
    res.end(body);
  });
  return new Promise((ok) => s.listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + s.address().port + '/model.tar.bz2', ranges, close: () => new Promise((r) => s.close(r)) })));
}
const BODY = Buffer.from(Array.from({ length: 20000 }, (_, i) => i % 251));

test('a download cut off part way picks up where it stopped', async () => {
  const dir = tmp('dl');
  const file = path.join(dir, 'model.tar.bz2');
  // A shutdown left the first 7,000 bytes.
  fs.writeFileSync(file + '.part', BODY.subarray(0, 7000));
  const srv = await server(BODY);
  try {
    const seen = [];
    await download(srv.url, file, (got, total) => seen.push([got, total]));
    assert.deepEqual(srv.ranges, ['bytes=7000-'], 'only the rest was asked for');
    assert.ok(fs.readFileSync(file).equals(BODY), 'the whole file, once');
    assert.equal(fs.existsSync(file + '.part'), false);
    assert.deepEqual(seen[seen.length - 1], [20000, 20000], 'progress counts what was already there');
  } finally { await srv.close(); }
});

test('a server that sends the whole file again, or nothing past the end, still gives the whole file once', async () => {
  const dir = tmp('dl2');
  const file = path.join(dir, 'model.tar.bz2');
  fs.writeFileSync(file + '.part', BODY.subarray(0, 5000));
  const whole = await server(BODY, { honourRange: false });
  try {
    await download(whole.url, file);
    assert.ok(fs.readFileSync(file).equals(BODY), 'started over, not added on');
  } finally { await whole.close(); }
  // A kept part as long as the file (or longer): the server says 416, so it starts again.
  fs.unlinkSync(file);
  fs.writeFileSync(file + '.part', Buffer.concat([BODY, Buffer.from('extra')]));
  const srv = await server(BODY);
  try {
    await download(srv.url, file);
    assert.deepEqual(srv.ranges, ['bytes=20005-', '']);
    assert.ok(fs.readFileSync(file).equals(BODY));
  } finally { await srv.close(); }
});

test('a download that ends short is never called finished, and the next try finishes it', async () => {
  const dir = tmp('dl3');
  const file = path.join(dir, 'model.tar.bz2');
  const cut = await server(BODY, { cutAt: 9000 });
  try {
    await assert.rejects(download(cut.url, file));
    assert.equal(fs.existsSync(file), false, 'no finished file from a short one');
    assert.ok(fs.statSync(file + '.part').size > 0, 'what came is kept');
  } finally { await cut.close(); }
  const srv = await server(BODY);
  try {
    await download(srv.url, file);
    assert.match(srv.ranges[0], /^bytes=\d+-$/);
    assert.ok(fs.readFileSync(file).equals(BODY));
  } finally { await srv.close(); }
});

test('a resumed download that does not check out is fetched once more from nothing before it counts as a bad file', async () => {
  const root = tmp('pk');
  const model = { url: 'https://example.invalid/pk.tar.bz2', sha256: 'good', bytes: 4, folder: 'pk', files: { 'a.bin': 3 } };
  let fetches = 0;
  const archive = path.join(root, 'pk.tar.bz2');
  fs.mkdirSync(root, { recursive: true });
  fs.writeFileSync(archive + '.part', 'BA');
  const p = createParakeet({ root, settings: { get: () => ({}) }, model,
    fetchFn: async (url, file) => { fetches += 1; try { fs.unlinkSync(file + '.part'); } catch (_) { /* none */ } fs.writeFileSync(file, fetches === 1 ? 'BAD!' : 'GOOD'); },
    hashFn: async (file) => (fs.readFileSync(file, 'utf8') === 'GOOD' ? 'good' : 'bad'),
    unpackFn: async (file, into) => { fs.mkdirSync(path.join(into, 'pk'), { recursive: true }); fs.writeFileSync(path.join(into, 'pk', 'a.bin'), 'abc'); } });
  const st = await p.install();
  assert.equal(fetches, 2);
  assert.equal(st.installed, true);
  // With no kept part a bad file is a bad file, as before: one fetch, an error.
  const root2 = tmp('pk2');
  let tries = 0;
  const q = createParakeet({ root: root2, settings: { get: () => ({}) }, model, fetchFn: async (url, file) => { tries += 1; fs.writeFileSync(file, 'BAD!'); }, hashFn: async () => 'bad', unpackFn: async () => {} });
  await assert.rejects(q.install(), /expected hash/);
  assert.equal(tries, 1);
});

// ---- the download's three limits (security review 2026-11-24) ---------------------------
test('a part that is no use is started over once, never for ever', async () => {
  const dir = tmp('dl4');
  const file = path.join(dir, 'model.tar.bz2');
  fs.writeFileSync(file + '.part', Buffer.concat([BODY, Buffer.from('extra')]));
  // A server that says 416 whatever is asked. Before this the same ask went out again and again.
  let asked = 0;
  const s = http.createServer((req, res) => { asked += 1; res.writeHead(416); res.end(); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  try {
    await assert.rejects(download('http://127.0.0.1:' + s.address().port + '/model.tar.bz2', file), /HTTP 416/);
    assert.equal(asked, 2, 'once with the part, once from the start, then it stops');
  } finally { await new Promise((r) => s.close(r)); }
});

test('only https: plain http is for this computer, and a redirect that steps down to it is not followed', async () => {
  const dir = tmp('dl5');
  const file = path.join(dir, 'model.tar.bz2');
  await assert.rejects(download('http://models.example.test/model.tar.bz2', file), /not a secure address/);
  await assert.rejects(download('ftp://127.0.0.1/model.tar.bz2', file), /not a secure address/);
  await assert.rejects(download('not an address', file), /not an address/);
  const s = http.createServer((req, res) => { res.writeHead(302, { Location: 'http://models.example.test/model.tar.bz2' }); res.end(); });
  await new Promise((ok) => s.listen(0, '127.0.0.1', ok));
  try { await assert.rejects(download('http://127.0.0.1:' + s.address().port + '/model.tar.bz2', file), /not a secure address/); }
  finally { await new Promise((r) => s.close(r)); }
  assert.equal(fs.existsSync(file), false);
});

test('a server that keeps sending past the limit is stopped, and nothing of it is kept', async () => {
  const dir = tmp('dl6');
  const file = path.join(dir, 'model.tar.bz2');
  const srv = await server(BODY);
  try {
    await assert.rejects(download(srv.url, file, null, 0, { maxBytes: 5000 }), /more than 5000 bytes/);
    assert.equal(fs.existsSync(file), false);
    assert.equal(fs.existsSync(file + '.part'), false, 'the part is removed');
    // The same file under the limit is fine.
    await download(srv.url, file, null, 0, { maxBytes: 20000 });
    assert.ok(fs.readFileSync(file).equals(BODY));
  } finally { await srv.close(); }
});
