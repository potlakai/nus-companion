'use strict';
// Updates (src/update): only a download we signed counts, and it goes in only after everything has closed.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const V = require('../../src/update/verify');
const { findLatest, fromFeed } = require('../../src/update/find');
const mac = require('../../src/update/mac');
const { createUpdates } = require('../../src/update');
const { makeUpdateFile } = require('../../scripts/make-update-file');
const { publicOf } = require('../../scripts/update-key');
const { createLeave } = require('../../src/leave');

const pair = () => { const { privateKey } = crypto.generateKeyPairSync('ed25519'); const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }); return { pem, privateKey, pub: publicOf(pem) }; };
const ours = pair(), theirs = pair();
const facts = (o = {}) => ({ product: 'just-click', version: '0.2.0', platform: 'darwin', arch: 'arm64', file: 'Just-Click-mac-arm64.dmg', size: 5, sha256: 'a'.repeat(64), minSystem: '13.0', ...o });
const temp = (t) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-update-')); t.after(() => fs.rmSync(d, { recursive: true, force: true })); return d; };
const until = async (fn, ms = 8000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return; await new Promise((r) => setTimeout(r, 25)); } assert.fail('waited too long for ' + fn); };

test('versions: only a higher plain number is newer', () => {
  assert.ok(V.newer('0.1.10', '0.1.9')); assert.ok(V.newer('1.0.0', '0.9.9'));
  for (const [a, b] of [['0.1.1', '0.1.1'], ['0.1.0', '0.1.1'], ['0.2.0-test.1', '0.1.1'], ['', '0.1.1'], ['0.2.0', '0.1.1-dev']]) assert.equal(V.newer(a, b), false, a);
  assert.ok(V.osAtLeast('26.6.2', '13.0')); assert.ok(V.osAtLeast('13', '13.0')); assert.ok(!V.osAtLeast('12.7', '13.0'));
});
test('an update file counts only when our key signed exactly these words', () => {
  const good = V.signManifest(facts(), ours.privateKey);
  assert.equal(V.readManifest(good, [ours.pub]).version, '0.2.0');
  assert.equal(V.readManifest(good, [theirs.pub, ours.pub]).version, '0.2.0', 'an old and a new key side by side');
  const edited = JSON.parse(good); edited.update = edited.update.replace('0.2.0', '9.9.9');
  const plain = facts(), bare = JSON.stringify({ update: JSON.stringify(plain), signature: crypto.sign(null, Buffer.from(JSON.stringify(plain)), ours.privateKey).toString('base64') });
  for (const [body, keys] of [[good, [theirs.pub]], [good, []], [V.signManifest(facts(), theirs.privateKey), [ours.pub]], [JSON.stringify(edited), [ours.pub]], [bare, [ours.pub]], ['<html>', [ours.pub]], ['null', [ours.pub]]]) assert.throws(() => V.readManifest(body, keys));
  for (const bad of [{ product: 'other' }, { version: 'x' }, { file: '../x.dmg' }, { file: 'x.zip' }, { sha256: '' }, { size: 0 }, { size: 1e15 }, { minSystem: '' }]) assert.throws(() => V.readManifest(V.signManifest(facts(bad), ours.privateKey), [ours.pub]), JSON.stringify(bad));
});

// GitHub, played by a table: tag -> { title, file body }.
function hub(rows, { limited = false, dmg = Buffer.from('hello') } = {}) {
  const asked = [];
  const fetch = async (url, o = {}) => {
    asked.push(url); o.signal?.throwIfAborted();
    if (url.startsWith('https://api.github.com/')) return limited ? new Response('', { status: 403 }) : Response.json(rows.map((r) => ({ tag_name: r.tag, name: r.title || r.tag, draft: !!r.draft })));
    if (url.endsWith('.atom')) return new Response('<feed><title>Release notes</title>' + rows.map((r) => '<entry><id>tag:github.com,2008:Repository/1/' + r.tag + '</id><link rel="alternate" type="text/html" href="https://github.com/higamer312/JustDoit/releases/tag/' + r.tag + '"/><title>' + (r.title || r.tag) + '</title></entry>').join('') + '</feed>');
    const row = rows.find((r) => url.includes('/download/' + r.tag + '/'));
    if (url.endsWith('.dmg')) return new Response(dmg);
    return row && row.body ? new Response(row.body) : new Response('', { status: 404 });
  };
  return { fetch, asked };
}
const release = (version, o = {}, key = ours) => V.signManifest(facts({ version, ...o }), key.privateKey);
const find = (h) => findLatest({ fetch: h.fetch, keys: [ours.pub], platform: 'darwin', arch: 'arm64' });

test('the newest published version is found by number, past old, pulled, draft and other releases', async () => {
  const rows = [{ tag: 'v0.4.0', title: 'DO NOT download: Just Click 0.4.0', body: release('0.4.0') }, { tag: 'v0.5.0', draft: true, body: release('0.5.0') }, { tag: 'v0.2.0-test.1', body: release('0.2.0') }, { tag: 'v0.3.0', body: release('0.3.0') }, { tag: 'v0.1.0-test.1' }];
  const u = await find(hub(rows));
  assert.equal(u.version, '0.3.0');
  assert.equal(u.url, 'https://github.com/higamer312/JustDoit/releases/download/v0.3.0/Just-Click-mac-arm64.dmg');
  assert.equal(await find(hub([{ tag: 'v0.1.0-test.1' }])), null);
  await assert.rejects(find(hub([{ tag: 'v9', body: release('9.0.0', {}, theirs) }])), /not signed/);
  assert.equal((await find(hub([{ tag: 'v9', body: release('9.0.0', {}, theirs) }, rows[3]]))).version, '0.3.0', 'a false one does not hide the real one');
});
test('a campus over GitHub\'s hourly count still hears about updates, from the feed', async () => {
  const h = hub([{ tag: 'v0.4.0', title: 'Do not use &amp; read this', body: release('0.4.0') }, { tag: 'v0.3.0', body: release('0.3.0') }], { limited: true });
  assert.equal((await find(h)).version, '0.3.0');
  assert.deepEqual(fromFeed('<entry><title>x</title></entry>'), [{ tag: '', title: 'x' }]);
});

const plist = (version, id = 'com.justincorporated.justclick') => '<plist><dict>\n<key>CFBundleIdentifier</key>\n<string>' + id + '</string>\n<key>CFBundleShortVersionString</key>\n<string>' + version + '</string></dict></plist>';
function appAt(dir, version, id) { fs.mkdirSync(path.join(dir, 'Contents', 'MacOS'), { recursive: true }); fs.writeFileSync(path.join(dir, 'Contents', 'Info.plist'), plist(version, id)); return dir; }
// An Applications folder holding this version, and stand-ins for the Mac's own tools.
function rig(t, { version = '0.1.1', inside = '0.2.0', id, requirement = 'cdhash H"abc"', newFits = true, sealed = true, dmg = Buffer.from('hello'), rows, ...o } = {}) {
  const root = temp(t), bundle = appAt(path.join(root, 'Applications', 'Just Click.app'), version), dir = path.join(root, 'data');
  const calls = [], states = [], logs = [];
  const { EventEmitter } = require('node:events');
  const spawnImpl = (file, args, opts) => {
    calls.push([path.basename(file), ...args]);
    const c = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), pid: 1, kill() {}, unref() {} });
    let code = 0;
    if (file.endsWith('ditto')) appAt(args[1], inside, id);
    if (file.endsWith('codesign') && args[0] === '--verify') code = args.some((a) => a.startsWith('-R=')) ? (newFits ? 0 : 3) : sealed ? 0 : 1;
    setImmediate(() => { if (args[0] === '-d') c.stdout.emit('data', '# designated => ' + requirement); c.emit('close', code); });
    return c;
  };
  const size = dmg.length, sha256 = crypto.createHash('sha256').update('hello').digest('hex');
  const h = hub(rows || [{ tag: 'v0.2.0', body: release('0.2.0', { size: 5, sha256 }) }], { dmg });
  const make = (extra = {}) => createUpdates({ version, dir, keys: [ours.pub], fetch: h.fetch, platform: 'darwin', arch: 'arm64', execPath: path.join(bundle, 'Contents/MacOS/Just Click'), argv: ['x', '--autostart', '--data-dir=/a b'],
    pid: 42, osVersion: '26.6.2', spawnImpl, freeBytes: () => 1e12, onState: (s) => states.push(s.phase), log: (m) => logs.push(m), ...o, ...extra });
  return { root, bundle, dir, calls, states, logs, h, size, make, hold: path.join(root, 'Applications', '.just-click-update') };
}
test('look, download, check, ready; and only then does quitting install', async (t) => {
  const r = rig(t), u = r.make();
  assert.equal(u.install(), false);
  assert.equal((await u.look()).phase, 'available');
  assert.equal(u.install({ asked: true }), false, 'nothing is downloaded yet');
  const s = await u.get();
  assert.equal(s.phase, 'ready', r.logs.join()); assert.equal(s.permissions, 'each');
  assert.ok(!fs.existsSync(path.join(r.dir, 'download.dmg')));
  assert.deepEqual(r.states.filter((x, i, a) => x !== a[i - 1]), ['checking', 'available', 'downloading', 'unpacking', 'ready']);
  assert.ok(r.calls.some((c) => c[0] === 'hdiutil' && c[1] === 'detach'));
  r.calls.length = 0;
  assert.equal(u.install(), true);
  assert.deepEqual(r.calls[0].slice(0, 2), ['sh', '-c']);
  assert.deepEqual(r.calls[0].slice(4, 6), ['42', r.bundle]);
  assert.deepEqual(r.calls[0].slice(-3), ['no', '240', '--data-dir=/a b'], 'a quit does not open it again');
});
test('a changed, short or broken download is deleted and nothing is installed', async (t) => {
  for (const [o, words] of [[{ dmg: Buffer.from('jello') }, /did not match/], [{ dmg: Buffer.from('hello and more') }, /did not match/], [{ dmg: Buffer.from('hel') }, /did not finish/], [{ inside: '0.1.9' }, /did not pass/], [{ id: 'com.other.app' }, /did not pass/], [{ sealed: false }, /did not pass/], [{ freeBytes: () => 6 }, /free space/]]) {
    const r = rig(t, o), u = r.make();
    await u.look(); const s = await u.get();
    assert.equal(s.phase, 'failed'); assert.match(s.message, words);
    assert.equal(u.install({ asked: true }), false);
    assert.ok(!fs.existsSync(path.join(r.hold, 'ready')) && !fs.existsSync(path.join(r.dir, 'download.dmg')));
    assert.equal(mac.identity(r.bundle).version, '0.1.1');
  }
});
test('permissions: carried over, lost, or asked again each time', async (t) => {
  const cert = 'identifier "com.justincorporated.justclick" and certificate leaf = H"1"';
  const same = rig(t, { requirement: cert }).make(); await same.look();
  assert.equal((await same.get()).permissions, 'same'); assert.equal(same.install(), true);
  const lost = rig(t, { requirement: cert, newFits: false }).make(); await lost.look();
  assert.equal((await lost.get()).permissions, 'lost');
  assert.equal(lost.install(), false, 'never by itself at a quit'); assert.equal(lost.install({ asked: true }), true);
});
test('an exam or a shutdown leaves the update for later, and a waiting one is found again', async (t) => {
  const r = rig(t), u = r.make(); await u.look(); await u.get();
  u.hold(); assert.equal(u.install(), false);
  const again = r.make(); await again.begin();
  assert.equal(again.state().phase, 'ready'); assert.equal(again.state().version, '0.2.0');
  // macOS refused: it says so, and does not try again by itself.
  fs.writeFileSync(path.join(r.dir, 'result'), 'blocked');
  const after = r.make(); await after.begin();
  assert.match(after.state().message, /did not let/); assert.equal(after.install(), false); assert.equal(after.install({ asked: true }), true);
  // Updated: the new version says so.
  fs.writeFileSync(path.join(r.dir, 'result'), 'done');
  const updated = r.make({ version: '0.2.0' }); await updated.begin();
  assert.match(updated.state().message, /Updated to version 0\.2\.0/);
});
test('a disk image left open by a quit is closed at the next start and before the next one is opened', async (t) => {
  let open = true;
  const r = rig(t, { mounted: () => open }), u = r.make();
  const starting = u.begin();
  assert.deepEqual(r.calls.map((c) => c.slice(0, 2)), [['hdiutil', 'detach']], 'at once');
  await u.look(); assert.deepEqual(r.h.asked, [], 'nothing starts in the middle of it');
  await starting; r.calls.length = 0;
  await u.look(); assert.equal((await u.get()).phase, 'ready');
  assert.deepEqual(r.calls.filter((c) => c[0] === 'hdiutil').map((c) => c[1]), ['detach', 'attach', 'detach']);
  open = false; const clean = rig(t, { mounted: () => open }), v = clean.make();
  await v.begin(); assert.deepEqual(clean.calls, [], 'nothing open: nothing is run');
  assert.equal(mac.isOpen(path.join(clean.root, 'none')), false); assert.equal(mac.isOpen(clean.root), fs.statSync(clean.root).dev !== fs.statSync(path.dirname(clean.root)).dev);
});
test('opened again while an installer works: its lock and copies are left alone; an old lock goes', async (t) => {
  const r = rig(t), u = r.make(); await u.look(); await u.get();
  const lock = path.join(r.hold, 'lock'), previous = path.join(r.hold, 'previous'); fs.mkdirSync(lock); fs.mkdirSync(previous);
  await r.make().begin(); assert.ok(fs.existsSync(lock));
  // The new copy has just been moved away by that installer: nothing is cleaned up under it.
  fs.rmSync(path.join(r.hold, 'ready'), { recursive: true });
  const mid = r.make(); await mid.begin(); assert.ok(fs.existsSync(previous) && fs.existsSync(lock)); assert.equal(mid.state().phase, 'idle');
  const old = (Date.now() - 4 * 60000) / 1000; fs.utimesSync(lock, old, old);
  await r.make().begin(); assert.ok(!fs.existsSync(lock));
});
test('cancel stops a download, and a quit during one installs nothing', async (t) => {
  const r = rig(t);
  const slow = (url, o) => url.endsWith('.dmg') ? Promise.resolve(new Response(new ReadableStream({ start(c) { c.enqueue(Buffer.from('he')); o.signal.addEventListener('abort', () => c.error(new Error('stopped'))); } }))) : r.h.fetch(url, o);
  const u = r.make({ fetch: slow }); await u.look();
  const going = u.get(); await until(() => u.state().phase === 'downloading'); await new Promise((d) => setTimeout(d, 30));
  u.cancel(); assert.equal((await going).phase, 'available');
});
test('a copy that cannot be replaced says what to do, and never asks GitHub', async (t) => {
  for (const [o, words] of [[{ execPath: '/private/var/folders/x/AppTranslocation/y/d/Just Click.app/Contents/MacOS/Just Click' }, /Applications folder/], [{ execPath: '/Volumes/None/Just Click.app/Contents/MacOS/Just Click' }, /Applications folder/], [{ packaged: false }, /source/], [{ platform: 'win32' }, /only on the Mac/], [{ keys: [] }, /download page/]]) {
    const r = rig(t), u = r.make(o);
    await u.begin(); await u.look(); await u.get();
    assert.equal(u.state().phase, 'off'); assert.match(u.state().message, words); assert.deepEqual(r.h.asked, []); assert.equal(u.install({ asked: true }), false);
  }
  const old = rig(t, { osVersion: '12.7' }).make(); assert.match((await old.look()).message, /needs macOS 13/);
});

// The installer itself, as the shell runs it, with `open` played by a script that writes down its words.
const unix = { skip: process.platform === 'win32' };
function swapRig(t) {
  const root = temp(t), apps = path.join(root, 'My Apps'), hold = path.join(apps, '.just-click-update'), bin = path.join(root, 'bin');
  const place = { bundle: path.join(apps, 'Just Click.app'), ready: path.join(hold, 'ready', 'Just Click.app'), previous: path.join(hold, 'previous', 'Just Click.app') };
  appAt(place.bundle, '0.1.1'); appAt(place.ready, '0.2.0'); fs.mkdirSync(bin);
  const tool = (name, body) => fs.writeFileSync(path.join(bin, name), '#!/bin/sh\n' + body + '\n', { mode: 0o755 });
  tool('open', 'printf "%s\\n" "$@" > "' + path.join(root, 'opened') + '"'); tool('ps', 'cat "' + path.join(root, 'ps') + '" 2>/dev/null; true');
  const result = path.join(root, 'result');
  const args = (o = {}) => { const a = mac.swapArgs({ place, pid: 2 ** 30, result, reopen: true, ...o }); a[1] = a[1].replace('PATH=/usr/bin', 'PATH="' + bin + '":/usr/bin'); return a; };
  return { root, place, hold, tool, args, result: () => { try { return fs.readFileSync(result, 'utf8'); } catch { return ''; } }, opened: () => { try { return fs.readFileSync(path.join(root, 'opened'), 'utf8').split('\n').slice(0, -1); } catch { return null; } }, version: () => mac.identity(place.bundle).version };
}
test('installer: waits for the app and its helpers, swaps, keeps the old copy, opens the new one', unix, async (t) => {
  const r = swapRig(t), app = spawn('sleep', ['30']);
  fs.writeFileSync(path.join(r.root, 'ps'), r.place.bundle + '/Contents/Frameworks/Helper\n');
  const done = spawn('/bin/sh', r.args({ pid: app.pid, args: ['--data-dir=/a b'] }));
  await new Promise((d) => setTimeout(d, 700)); assert.equal(r.version(), '0.1.1', 'the app is still open');
  app.kill(); await new Promise((d) => app.once('exit', d));
  await new Promise((d) => setTimeout(d, 700)); assert.equal(r.version(), '0.1.1', 'a helper is still open');
  fs.rmSync(path.join(r.root, 'ps'));
  await new Promise((d) => done.once('exit', d));
  assert.equal(r.result(), 'done'); assert.equal(r.version(), '0.2.0'); assert.equal(mac.identity(r.place.previous).version, '0.1.1');
  assert.deepEqual(r.opened(), ['-n', r.place.bundle, '--args', '--data-dir=/a b']);
  assert.ok(!fs.existsSync(path.join(r.hold, 'lock')));
});
test('installer: an app that never closes is left alone', unix, (t) => {
  const r = swapRig(t);
  assert.equal(spawnSync('/bin/sh', r.args({ pid: process.pid, limit: 2 })).status, 1);
  assert.equal(r.result(), 'busy'); assert.equal(r.version(), '0.1.1'); assert.ok(fs.existsSync(r.place.ready)); assert.equal(r.opened(), null);
});
test('installer: a change macOS refuses puts the old version back and opens it', unix, (t) => {
  const first = swapRig(t); first.tool('mv', 'exit 1');
  spawnSync('/bin/sh', first.args()); assert.equal(first.result(), 'blocked'); assert.equal(first.version(), '0.1.1'); assert.ok(first.opened());
  const second = swapRig(t); second.tool('mv', 'case "$1" in */ready/*) exit 1;; esac; exec /bin/mv "$@"');
  spawnSync('/bin/sh', second.args()); assert.equal(second.result(), 'blocked'); assert.equal(second.version(), '0.1.1'); assert.ok(second.opened());
});
test('installer: two waiting at once make one change, and a quit opens nothing', unix, async (t) => {
  const r = swapRig(t);
  await Promise.all([0, 1, 2].map(() => new Promise((d) => spawn('/bin/sh', r.args({ reopen: false })).once('exit', d))));
  assert.equal(r.result(), 'done'); assert.equal(r.version(), '0.2.0'); assert.equal(mac.identity(r.place.previous).version, '0.1.1'); assert.equal(r.opened(), null);
});

// Everything with macOS's own tools, on a tiny app in a scratch folder. Only GitHub is played. It opens nothing.
test('on a real Mac: a dmg is opened, checked, and swapped in after the app closes', { skip: process.platform !== 'darwin' }, async (t) => {
  const root = temp(t), run = (f, ...a) => { const r = spawnSync(f, a, { encoding: 'utf8' }); assert.equal(r.status, 0, f + ': ' + r.stderr); return r.stdout; };
  const app = (dir, version) => { appAt(dir, version); const f = path.join(dir, 'Contents/MacOS/Just Click'); fs.writeFileSync(f, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
    const p = path.join(dir, 'Contents/Info.plist'); fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace('<dict>', '<dict><key>CFBundleExecutable</key><string>Just Click</string>')); run('/usr/bin/codesign', '--force', '--deep', '--sign', '-', dir); return dir; };
  const bundle = app(path.join(root, 'Applications', 'Just Click.app'), '0.1.1'), out = path.join(root, 'out');
  app(path.join(out, 'Just Click.app'), '0.2.0');
  const dmg = path.join(root, 'Just-Click-mac-arm64.dmg'); run('/usr/bin/hdiutil', 'create', '-quiet', '-srcfolder', out, '-volname', 'Just Click', dmg);
  const body = fs.readFileSync(await makeUpdateFile({ dmg, version: '0.2.0', minSystem: '13.0', privateKey: ours.pem, keys: [ours.pub] }), 'utf8');
  const h = hub([{ tag: 'v0.2.0', body }], { dmg: fs.readFileSync(dmg) }), logs = [];
  const old = spawn('sleep', ['30']), dir = path.join(root, 'data');
  const u = createUpdates({ version: '0.1.1', dir, keys: [ours.pub], fetch: h.fetch, arch: 'arm64', execPath: path.join(bundle, 'Contents/MacOS/Just Click'), argv: ['x'], pid: old.pid, osVersion: '99', log: (m) => logs.push(m) });
  // A quit in the middle of unpacking left an image open in the very place the next one goes.
  const left = path.join(dir, 'open'); fs.mkdirSync(left, { recursive: true }); run('/usr/bin/hdiutil', 'attach', dmg, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', left);
  assert.ok(mac.isOpen(left));
  await u.look(); const s = await u.get();
  assert.equal(mac.isOpen(left), false);
  assert.equal(s.phase, 'ready', logs.join('\n')); assert.equal(s.permissions, 'each', 'ad hoc: every version is a new app');
  assert.equal(u.install(), true);
  await new Promise((d) => setTimeout(d, 1200)); assert.equal(mac.identity(bundle).version, '0.1.1');
  old.kill();
  await until(() => fs.existsSync(path.join(dir, 'result')), 15000);
  assert.equal(fs.readFileSync(path.join(dir, 'result'), 'utf8'), 'done'); assert.equal(mac.identity(bundle).version, '0.2.0');
  run('/usr/bin/codesign', '--verify', '--deep', '--strict', bundle);
});

function leaving(installs) {
  const did = [];
  const leave = createLeave({ app: { isPackaged: true, quit: () => did.push('quit'), exit() {}, relaunch: () => did.push('relaunch') }, platform: 'darwin', argv: ['/A/Just Click.app/Contents/MacOS/Just Click'], execPath: '/A/Just Click.app/Contents/MacOS/Just Click',
    install: ({ asked }) => { did.push(asked ? 'install+open' : 'install'); return installs; }, endHelpers: () => did.push('helpers'), setTimer() {} });
  return { did, leave };
}
test('leaving: a quit installs, a plain restart does not, and a failed installer still opens the app', () => {
  let x = leaving(true); x.leave.finish(); assert.deepEqual(x.did, ['helpers', 'install']);
  x = leaving(true); x.leave.restart(); x.leave.finish(); assert.deepEqual(x.did, ['quit', 'helpers', 'relaunch']);
  x = leaving(true); x.leave.restartToUpdate(); x.leave.finish(); assert.deepEqual(x.did, ['quit', 'helpers', 'install+open']);
  x = leaving(false); x.leave.restartToUpdate(); x.leave.finish(); assert.deepEqual(x.did, ['quit', 'helpers', 'install+open', 'relaunch']);
  x = leaving(true); x.leave.restartToUpdate(); x.leave.stayed(); x.leave.finish(); assert.deepEqual(x.did, ['quit', 'helpers', 'install']);
});
test('the update file is made only with a key installed copies know', async (t) => {
  const dmg = path.join(temp(t), 'Just-Click-mac-arm64.dmg'); fs.writeFileSync(dmg, 'hello');
  const o = { dmg, version: '0.2.0', minSystem: '13.0', privateKey: ours.pem };
  await assert.rejects(makeUpdateFile({ ...o, keys: [theirs.pub] }), /not in src\/update\/key\.js/);
  const file = await makeUpdateFile({ ...o, keys: [ours.pub] });
  assert.equal(path.basename(file), V.manifestName('darwin', 'arm64'));
  assert.equal(V.readManifest(fs.readFileSync(file, 'utf8'), [ours.pub]).size, 5);
});
test('the app ships the updater, no private key, and words for every state', () => {
  const root = path.join(__dirname, '..', '..'), read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  assert.ok(require('../../electron-builder.companion.config.js').files.includes('src/update/index.js'));
  assert.doesNotMatch(read('src/update/key.js'), /PRIVATE/);
  for (const k of require('../../src/update/key').KEYS) assert.equal(crypto.createPublicKey({ key: Buffer.from(k, 'base64'), format: 'der', type: 'spki' }).asymmetricKeyType, 'ed25519');
  assert.match(read('src/main-companion.js'), /updates\.hold\(\);\s*try \{ companion\?\.hide/, 'nothing is installed as an exam starts');
  const { view } = require('../home/updates');
  for (const phase of ['off', 'idle', 'checking', 'current', 'available', 'downloading', 'unpacking', 'ready', 'failed']) { const v = view({ phase, version: '0.2.0', message: 'm', got: 1, total: 2, permissions: 'each' }); assert.ok(v.title, phase); assert.doesNotMatch(v.title + v.line, /undefined|—/); }
  assert.match(view({ phase: 'ready', version: '1.0.0', message: '', permissions: 'each' }).line, /allow its permissions once more/);
  assert.doesNotMatch(view({ phase: 'ready', version: '1.0.0', message: '', permissions: 'same' }).line, /permissions/);
});
