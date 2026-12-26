'use strict';
// Pip's voice is a download on a Mac, so it is asked for first: early in the setup, with its size and
// the free space, and with a way to go on without it (2026-12-26).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const T = require('../src/tour');
const { createVoice, MODELS, VOICES, DEFAULT_VOICE, download, spaceNeeded } = require('../src/voice');
const { SAMPLE_LINE } = require('../src/voice/catalog');
const { createLineCache, openRecorded } = require('../src/voice/lines');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const model = MODELS[VOICES[DEFAULT_VOICE].model];
const need = spaceNeeded(model);
const own = (o) => Object.assign({ installed: false, bytes: model.bytes, need, free: 48e9 }, o);
const card = (voice, more) => T.card(T.STEP.voice, { caps: Object.assign({ mac: true, voice }, more) });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'jc-voice-'));
const on = (c) => c.choices.find((x) => x.on).id;

function rig({ voice = '', ...o } = {}) {
  const userData = tmp(), settings = { voice }, calls = [];
  const unpackFn = async (_a, into) => { const d = path.join(into, model.folder); fs.mkdirSync(d, { recursive: true }); for (const f of model.files) fs.writeFileSync(path.join(d, f), 'x'); };
  const v = createVoice({ userData, settings: { get: () => settings }, bundled: [], freeFn: () => 48e9, hashFn: async () => model.sha256, unpackFn,
    fetchFn: async (url, file) => { calls.push(url); fs.writeFileSync(file, 'x'); }, ...o });
  return { v, settings, calls, root: path.join(userData, 'voice') };
}

test('the card: Pip\'s voice picked already, the size and the free space shown, and Download says how much', () => {
  const c = card({ own: own() });
  assert.equal(on(c), 'tour-voice-own');
  assert.match(c.body, /one download of 123 MB/); assert.match(c.body, /48 GB free/);
  assert.deepEqual(c.actions.map((a) => [a.id, a.label]), [['tour-voice-get', 'Download 123 MB']]);
  assert.match(c.note, /later in Settings/);
  const mac = card({ own: own() }, { voicePick: 'mac' });
  assert.deepEqual(mac.actions.map((a) => a.id), ['tour-next']);
  assert.equal(mac.choices[1].text, 'Nothing to download');
});

test('low on space: the Mac\'s own voice is picked, and the card says why', () => {
  const c = card({ own: own({ free: 1.4e9 }) });
  assert.equal(on(c), 'tour-voice-mac'); assert.match(c.body, /only 1\.4 GB free/);
  assert.equal(T.voiceFits(own({ free: 1.4e9 })), true, 'it can still be chosen');
  assert.equal(T.voiceFits(own({ free: need - 1 })), false);
  assert.equal(on(card({ own: own({ free: null }) })), 'tour-voice-own', 'unknown is not low');
});

test('already here, or a voice chosen before: nothing is offered as a download', () => {
  const c = card({ installed: true, own: own({ installed: true, free: null }) });
  assert.match(c.body, /nothing to download/); assert.deepEqual(c.actions.map((a) => a.id), ['tour-next']);
  assert.equal(on(card({ optedOut: true, own: own() })), 'tour-voice-mac');
  assert.deepEqual(card({ downloading: { got: 1, total: 2 }, own: own() }).actions.map((a) => a.id), ['tour-next'], 'coming back while it runs');
});

test('its progress shows on the cards after it, only once asked for', () => {
  const voice = { own: own(), downloading: { got: 30, total: 100 } };
  assert.equal(T.card(T.STEP.ai, { caps: { mac: true, voice } }).progress, null);
  assert.equal(T.card(T.STEP.ai, { caps: { mac: true, voice, voiceAsked: true } }).progress.pct, 30);
});

test('its line and the samples are recordings, heard with no voice on this computer', () => {
  const rec = openRecorded(VOICES[DEFAULT_VOICE].lines);
  assert.ok(rec.get(T.VOICE_SPOKEN));
  assert.ok(openRecorded(VOICES[DEFAULT_VOICE].sample).get(SAMPLE_LINE).secs > 1);
  const cache = createLineCache({ dir: tmp(), recorded: () => rec, voiceKey: () => '', synth: async () => null });
  assert.equal(cache.has(T.VOICE_SPOKEN), true); assert.ok(cache.get(T.VOICE_SPOKEN));
  assert.equal(cache.get('Not recorded.'), null);
});

test('not chosen and not here: the computer\'s voice speaks, and status says what the download would take', () => {
  const s = rig().v.status();
  assert.equal(s.voice, 'system'); assert.equal(s.saved, '');
  assert.deepEqual(s.own, { installed: false, bytes: model.bytes, need, free: 48e9 });
});

test('no room: said before anything is fetched', async () => {
  const r = rig({ freeFn: () => 5e7 });
  await assert.rejects(r.v.install(), /not enough free space/);
  assert.equal(r.calls.length, 0); assert.equal(r.v.status().downloading, null);
});

test('installed whole or not at all: an unpack cut off half way does not count', async () => {
  const r = rig({ unpackFn: async (_a, into) => { const d = path.join(into, model.folder); fs.mkdirSync(d, { recursive: true }); fs.writeFileSync(path.join(d, model.files[0]), 'x'); throw new Error('cut'); } });
  await assert.rejects(r.v.install(), /cut/);
  assert.equal(r.v.status().own.installed, false); assert.equal(fs.existsSync(path.join(r.root, model.folder)), false);
  const ok = rig();
  assert.equal((await ok.v.install()).own.installed, true);
  assert.equal(ok.v.status().voice, DEFAULT_VOICE);
  assert.deepEqual(fs.readdirSync(ok.root), [model.folder], 'nothing left over');
});

test('choosing the computer\'s voice ends a running download and gives the space back', async () => {
  const server = http.createServer((_q, res) => { res.writeHead(200, { 'content-length': 1e6 }); res.write(Buffer.alloc(1000)); });
  await new Promise((done) => server.listen(0, '127.0.0.1', done));
  let begun; const started = new Promise((done) => { begun = done; });
  const url = 'http://127.0.0.1:' + server.address().port + '/v';
  const r = rig({ fetchFn: (_u, file, tell, n, opts) => download(url, file, (got, total) => { tell(got, total); begun(); }, n, opts) });
  try {
    const going = r.v.install();
    await started;
    r.v.cancel();
    assert.equal((await going).own.installed, false, 'a stop is not an error');
    assert.equal(r.v.status().downloading, null);
    assert.deepEqual(fs.readdirSync(r.root), []);
  } finally { server.closeAllConnections(); server.close(); }
});

test('main: only a button that names the size fetches the voice', () => {
  const main = read('index.js'), host = read('../src/main-companion.js');
  assert.equal((main.match(/getVoice\(\)\.install\(/g) || []).length, 1, 'one way in: voiceGet');
  assert.equal((main.match(/\bvoiceGet\(/g) || []).length, 4, 'itself, the setup, Pip\'s one question and the dashboard');
  assert.doesNotMatch(host, /__nusVoice\.install/);
  const chosen = main.slice(main.indexOf('function tourVoiceChosen('), main.indexOf('function tourHeard('));
  assert.ok(chosen.indexOf('if (!get) return;') < chosen.indexOf('voiceGet()'));
  assert.match(main, /tourVoiceChosen\(action === 'tour-voice-get'\); tourNext\(\); return;/);
  assert.match(main, /if \(patch\.voice === 'system'\) getVoice\(\)\.cancel\(\);/);
  assert.match(main, /if \(st\.saved \|\| own\.installed\) return;/, 'asked once after an update, never of somebody who chose');
  assert.match(read('home/index.html'), /id="voice-offer" hidden/);
});
