'use strict';
// Hands on a Mac (slices 1 and 2): everything that can be checked without a Mac. The Swift helper's
// protocol and safety rules are read from its source and held against the Windows helper; the
// adapter, the actions and the agent run against fakes. What only a Mac can show (the events
// landing, Accessibility, macOS 14+ handing over the front) is a tester's next round.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const Mac = require('../src/hands/mac');
const consent = require('../src/hands/consent');
const { createActions, parseKeys, frontIs, FILE_KINDS, HOME_FOLDERS, cleanFileQuery, BROWSERS } = require('../src/hands/actions');
const { HandsAgent, isSwitcher } = require('../src/hands/agent');
const { systemFor, SYSTEM, MAC_HANDS } = require('../src/hands/prompt');
const { createProbe } = require('../src/win/probe');

const root = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const SWIFT = read('companion/src/mac/nus-hands/main.swift');
const PS1 = read('companion/src/reflex/hands.ps1');
// The body of one Swift function, up to the next top-level func.
function swiftFunc(name) {
  const at = SWIFT.indexOf('func ' + name + '(');
  assert.ok(at >= 0, 'main.swift has func ' + name);
  const next = SWIFT.indexOf('\nfunc ', at + 5);
  return SWIFT.slice(at, next < 0 ? undefined : next);
}
// A Swift [Int: CGKeyCode] dictionary literal, as pairs.
function swiftMap(name) {
  const m = new RegExp('let ' + name + ': \\[Int: [A-Za-z]+\\] = \\[([\\s\\S]*?)\\n?\\]').exec(SWIFT);
  assert.ok(m, 'main.swift has ' + name);
  return [...m[1].matchAll(/(0x[0-9A-Fa-f]+):\s*(0x[0-9A-Fa-f]+)/g)].map((x) => [parseInt(x[1], 16), parseInt(x[2], 16)]);
}

// -------- the helper's protocol, against the Windows helper --------
test('the Swift helper answers the same ops the Mac adapter sends, and nothing else', () => {
  const ops = [...swiftFunc('handle').matchAll(/case "([a-z.]+)":/g)].map((m) => m[1]).sort();
  assert.deepEqual(ops, [...Mac.MAC_OPS].sort());
  // The ops Hands uses on Windows that carry over (keys.slow and keys.chord stay Windows only).
  const ps = [...PS1.matchAll(/^\s+'([a-z.]+)' \{/gm)].map((m) => m[1]);
  for (const op of ['ping', 'win.activate', 'mouse.click', 'mouse.move', 'mouse.scroll', 'mouse.drag', 'keys.press', 'keys.text']) {
    assert.ok(ps.includes(op), op + ' is a Windows op');
    assert.ok(ops.includes(op), op + ' is a Mac op');
  }
  assert.ok(!ops.includes('keys.slow') && !ops.includes('keys.chord'));
  // Same wire format: a ready event first, the request id echoed, unknown ops as an error.
  assert.match(SWIFT, /emit\(\["ev": "ready", "pid": helperPid/);
  assert.match(swiftFunc('handleLine'), /res\["id"\] = id/);
  assert.match(swiftFunc('handle'), /default: return \["error": "unknown op "/);
});

test('the Mac key map covers every Windows Hands key a Mac has, once each', () => {
  const keymap = swiftMap('KEYMAP');
  const mods = swiftMap('MOD_KEYS').map(([vk]) => vk);
  const keys = keymap.map(([vk]) => vk);
  assert.equal(new Set(keys).size, keys.length, 'no Windows key twice (a duplicate key crashes a Swift literal)');
  assert.equal(new Set(keymap.map(([, mac]) => mac)).size, keymap.length, 'no two Windows keys on the same Mac key');
  // $PressVk in hands.ps1, ranges expanded.
  const m = /\$PressVk = @\(([^)]*)\) \+ @\(0x30\.\.0x39\) \+ @\(0x41\.\.0x5A\) \+ @\(([^)]*)\)/.exec(PS1);
  assert.ok(m, 'hands.ps1 $PressVk');
  const win = new Set([...m[1].split(','), ...m[2].split(',')].map((s) => parseInt(s.trim(), 16)));
  for (let k = 0x30; k <= 0x39; k++) win.add(k);
  for (let k = 0x41; k <= 0x5A; k++) win.add(k);
  const notOnMac = [0x2C, 0xAD, 0xAE, 0xAF, 0xB3];
  assert.match(SWIFT, /let NOT_ON_MAC: Set<Int> = \[0x2C, 0xAD, 0xAE, 0xAF, 0xB3\]/);
  for (const vk of win) {
    if (notOnMac.includes(vk)) { assert.ok(!keys.includes(vk)); continue; }
    assert.ok(keys.includes(vk) || mods.includes(vk), 'Windows key 0x' + vk.toString(16) + ' has a Mac key');
  }
  for (const vk of keys) assert.ok(win.has(vk), 'the Mac presses nothing Windows would refuse (0x' + vk.toString(16) + ')');
  assert.deepEqual(mods.sort(), [0x10, 0x11, 0x12, 0x5B], 'Shift, Control, Option and Command');
  // Spot checks against Apple's key codes (kVK_ANSI_*).
  const k = new Map(keymap);
  assert.equal(k.get(0x41), 0x00); assert.equal(k.get(0x4E), 0x2D); assert.equal(k.get(0x56), 0x09); assert.equal(k.get(0x0D), 0x24); assert.equal(k.get(0x1B), 0x35);
});

test('the Swift helper keeps the Windows safety rules', () => {
  // Nothing is posted without Accessibility (macOS would drop it, and say nothing).
  for (const f of ['opClick', 'opMove', 'opScroll', 'opDrag', 'opPress', 'opText']) assert.match(swiftFunc(f), /guard trusted\(\) else \{ return notTrusted\(\) \}/, f + ' needs Accessibility');
  // The person holding a key or a button stops it, before clicks, keys, scrolls and drags.
  for (const f of ['opClick', 'opScroll', 'opDrag', 'opPress', 'opText']) assert.match(swiftFunc(f), /personActive\(\)/, f + ' checks the person');
  // While typing: every tenth character, the same app in front and nobody typing.
  const text = swiftFunc('opText');
  // Every tenth character: still the same app, and nobody typing. The helper's own carrier key (code 0)
  // is not the person once the first character has gone out; before it, every key counts.
  assert.match(text, /if typed % 10 == 0 \{\s*if frontPid\(\) != target \{ stopped = "focus"; break \}[\s\S]{0,120}if personActive\(own: typed > 0 \? \[0\] : \[\]\) != nil \{ stopped = "person"; break \}/);
  // Keys only to the app Hands works in, never to Nus itself.
  for (const f of ['opPress', 'opText']) assert.match(swiftFunc(f), /let t = ensureTarget\(req\)\s*if !t\.ok \{ return t\.out \}/);
  const target = swiftFunc('ensureTarget');
  assert.match(target, /if front != want \{\s*return \(false/, 'still not in front after one try: nothing typed');
  assert.match(target, /front == selfPid \{ return \(false, \["ok": false, "error": "the keys would have gone to Just Click itself"/);
  // Passwords: a click on one and typing into one are refused (subrole, and macOS secure input).
  assert.match(swiftFunc('opClick'), /if isSecure\(under\) \{ return \["ok": false, "refused": "password"\] \}/);
  assert.match(text, /if secureInputOn\(\) \|\| isSecure\(focusedElement\(\)\) \{ return \["ok": false, "refused": "password"/);
  // Several lines are a paste, so a line break is never an Enter that sends; Enter only when asked and not stopped.
  assert.match(text, /text\.contains\("\\n"\)/);
  assert.match(text, /if bool\(req\["enter"\]\) && stopped == nil && how != "none"/);
  // A text field's own words are never read back.
  assert.match(swiftFunc('describe'), /role == "AXStaticText" \|\| role == "AXButton"/);
  // The page's words are read by ax.words alone, which never opens a password and never acts.
  const words = swiftFunc('opWords'), picked = swiftFunc('selectionIn');
  assert.ok(!/AXSelectedText|kAXValueAttribute|AXStringForRange/.test(SWIFT.replace(words, '').replace(picked, '')));
  assert.equal(SWIFT.split('selectionIn(').length - 1, 1 + words.split('selectionIn(').length - 1, 'only ax.words asks what is selected');
  assert.match(words, /guard trusted\(\) else \{ return notTrusted\(\) \}/);
  assert.match(words, /if s\.subrole == "AXSecureTextField" \|\| s\.role == "AXSecureTextField" \{ continue \}/);
  assert.match(words, /!isSecure\(f\)/);
  assert.ok(!/"AXTextField"[^\n]*selectionIn|postEvent|\.post\(|AXUIElementSetAttributeValue|AXUIElementPerformAction/.test(words), 'it reads and does nothing else');
  // Caps lock (held while on) and fn never count as the person typing; Esc does.
  assert.match(SWIFT, /let IGNORED_HELD: Set<Int> = \[0x39, 0x3F\]/);
  // Same limits as Windows: 1 to 4 keys, scrolls of 20 steps, 1500 characters unless asked.
  assert.match(swiftFunc('opPress'), /vks\.count < 1 \|\| vks\.count > 4/);
  assert.match(swiftFunc('opScroll'), /abs\(dy\) > 20 \|\| abs\(dx\) > 20/);
  assert.match(text, /var cap = 1500/);
  assert.match(swiftFunc('opPress'), /Command alone/);
});

test('the helper builds on the macOS runner like whisper, and ships in the dmg', () => {
  const wf = read('.github/workflows/build-mac.yml');
  const step = wf.slice(wf.indexOf('- name: Build the Hands helper (Swift)'), wf.indexOf('- uses: actions/cache@v4\n        id: model-cache'));
  assert.match(step, /continue-on-error: true/, 'a failed compile does not cost the dmg');
  assert.match(step, /mkdir -p vendor\/hands-mac\n/, 'the folder exists whatever happens');
  assert.match(step, /swiftc -O -swift-version 5 -target arm64-apple-macos12\.0 companion\/src\/mac\/nus-hands\/main\.swift -o vendor\/hands-mac\/nus-hands/);
  assert.match(step, /codesign --force --sign - vendor\/hands-mac\/nus-hands/);
  assert.ok(!/mouse\.click|keys\.text/.test(step), 'the smoke test sends no input on the runner');
  assert.match(wf, /node --test companion\/test\/mac-hands\.test\.js/);
  const cfg = read('electron-builder.companion.config.js');
  assert.match(cfg, /\{ from: 'vendor\/hands-mac', to: 'hands', filter: \['nus-hands'\] \}/);
  assert.match(cfg, /'!companion\/src\/mac\/\*\*'/, 'the Swift source stays out of the asar');
});

// -------- the adapter --------
// A 2x display at the origin: one point is two screenshot pixels.
const POINTS = { screenToDip: (p) => ({ x: Math.round(p.x / 2), y: Math.round(p.y / 2) }), dipToScreen: (p) => ({ x: Math.round(p.x * 2), y: Math.round(p.y * 2) }) };
function fakeSidecar(answers = {}) {
  const calls = [];
  return { calls, available: true, start() {}, stop() {}, status: () => ({}), on: () => () => {}, request(op, p) { calls.push({ op, p }); const a = answers[op]; return Promise.resolve(typeof a === 'function' ? a(p) : a || { ok: true }); } };
}

test('the adapter sends points to the helper and frames back in screenshot pixels', async () => {
  const side = fakeSidecar({ fg: { ok: true, pid: 77, process: 'TextEdit', bundleId: 'com.apple.TextEdit', title: 'Untitled', hwnd: 512, rect: { x: 100, y: 50, w: 600, h: 400 } }, 'ax.frompoint': { ok: true, element: { role: 'AXButton', name: 'Send', rect: { x: 10, y: 20, w: 30, h: 15 } } } });
  const h = Mac.createMacHands({ sidecar: side, points: POINTS });
  await h.request('mouse.click', { x: 801, y: 400, button: 'left' });
  assert.deepEqual(side.calls[0], { op: 'mouse.click', p: { x: 401, y: 200, button: 'left' } });
  await h.request('mouse.drag', { x0: 0, y0: 0, x1: 200, y1: 100 });
  assert.deepEqual(side.calls[1].p, { x0: 0, y0: 0, x1: 100, y1: 50 });
  const fg = await h.request('fg', { ignorePid: 5 });
  assert.deepEqual(fg.rect, { x: 200, y: 100, w: 1200, h: 800 });
  const at = await h.request('ax.frompoint', { x: 40, y: 50 });
  assert.deepEqual(side.calls[3].p, { x: 20, y: 25 });
  assert.deepEqual(at.element.rect, { x: 20, y: 40, w: 60, h: 30 });
  // The Notepad hello and the focus guard's chord are Windows only.
  await assert.rejects(h.request('keys.slow', {}), /not on a Mac/);
  await assert.rejects(h.request('keys.chord', {}), /not on a Mac/);
  // An app with no window on screen yet still counts as in front.
  const side2 = fakeSidecar({ fg: { ok: true, pid: 9, hwnd: 0, process: 'TextEdit' } });
  assert.equal((await Mac.createMacHands({ sidecar: side2, points: POINTS }).request('fg', {})).hwnd, 'pid:9');
  const side3 = fakeSidecar({ fg: { ok: false, hwnd: 0 } });
  assert.equal((await Mac.createMacHands({ sidecar: side3, points: POINTS }).request('fg', {})).hwnd, 0, 'nothing in front stays nothing');
});

test('Ctrl with a letter means Command on a Mac; Ctrl with Tab or an arrow stays Control', async () => {
  assert.deepEqual(Mac.macChord([0x11, 0x4E]), [0x5B, 0x4E], 'ctrl+n is a new TextEdit document');
  assert.deepEqual(Mac.macChord([0x11, 0x10, 0x54]), [0x5B, 0x10, 0x54], 'ctrl+shift+t reopens a tab');
  assert.deepEqual(Mac.macChord([0x11, 0x0D]), [0x5B, 0x0D]);
  assert.deepEqual(Mac.macChord([0x11, 0x09]), [0x11, 0x09], 'ctrl+tab is ctrl+tab on a Mac too');
  assert.deepEqual(Mac.macChord([0x11, 0x25]), [0x11, 0x25]);
  assert.deepEqual(Mac.macChord([0x5B, 0x11, 0x46]), [0x5B, 0x11, 0x46], 'a chord that already has Command is left alone');
  assert.deepEqual(Mac.macChord([0x0D]), [0x0D]);
  assert.deepEqual(Mac.macChord([0x11]), [0x11]);
  const side = fakeSidecar();
  await Mac.createMacHands({ sidecar: side, points: POINTS }).request('keys.press', { keys: [0x11, 0x41], pid: 4 });
  assert.deepEqual(side.calls[0].p, { keys: [0x5B, 0x41], pid: 4 }, "the agent's own select-all is Command+A");
});

test('the probe stand-in: focused field and the control under a point, in the Windows words', async () => {
  const side = fakeSidecar({
    'ax.focused': { ok: true, element: { role: 'AXTextField', subrole: 'AXSecureTextField', name: 'Password', rect: { x: 1, y: 1, w: 10, h: 5 } } },
    'ax.frompoint': { ok: true, element: { role: 'AXRadioButton', subrole: 'AXTabButton', name: 'Inbox' } },
  });
  const probe = Mac.createMacProbe(Mac.createMacHands({ sidecar: side, points: POINTS }));
  const f = await probe.request('uia.focused', { ignorePid: 3 });
  assert.equal(f.element.isPassword, true); assert.equal(f.element.type, 'password'); assert.deepEqual(f.element.rect, { x: 2, y: 2, w: 20, h: 10 });
  const p = await probe.request('uia.frompoint', { x: 100, y: 60 });
  assert.equal(p.element.type, 'tab item'); assert.deepEqual(side.calls[1].p, { x: 50, y: 30 });
  await assert.rejects(probe.request('uia.text', {}), /not on a Mac yet/);
  assert.equal(Mac.roleType('AXTextArea'), 'document'); assert.equal(Mac.roleType('AXButton'), 'button'); assert.equal(Mac.roleType('AXTextField', 'AXSearchField'), 'edit');
  assert.equal(Mac.axToElement(null), null);
  const none = fakeSidecar({ 'ax.focused': { ok: true, element: null } });
  assert.equal((await Mac.createMacProbe(Mac.createMacHands({ sidecar: none, points: POINTS })).request('uia.focused', {})).element, null);
});

test('the controls of a Mac app are listed in screen pixels and found by name', async () => {
  const side = fakeSidecar({ 'ax.list': { ok: true, visited: 9, elements: [
    { id: 1, role: 'AXRadioButton', subrole: '', name: 'Insert', rect: { x: 10, y: 20, w: 30, h: 10 }, state: 'selected' },
    { id: 2, role: 'AXButton', name: 'Insert Function', automationId: 'Fx', rect: { x: 50, y: 20, w: 10, h: 10 } }] } });
  const probe = Mac.createMacProbe(Mac.createMacHands({ sidecar: side, points: POINTS }), { selfPid: 77 });
  const r = await probe.request('uia.list', { pid: 4, max: 150, budgetMs: 5000 });
  assert.deepEqual(r.elements[0].rect, { x: 20, y: 40, w: 60, h: 20 });
  assert.equal(r.elements[0].state, 'selected'); assert.equal(r.elements[1].automationId, 'Fx');
  assert.equal(side.calls[0].p.selfPid, 77); assert.equal(side.calls[0].p.budgetMs, 900, 'never a long walk');
  const f = await probe.request('uia.find', { pid: 4, name: 'insert' });
  assert.equal(f.element.id, 1); assert.equal(f.score, 100);
  assert.equal((await probe.request('uia.find', { pid: 4, name: 'Chart' })).element, null);
});

test('the sidecar runner starts a native helper directly, on a Mac too', async () => {
  const spawned = [];
  const { EventEmitter } = require('events');
  const { PassThrough } = require('stream');
  const spawn = (cmd, args, opts) => {
    const child = new EventEmitter();
    child.stdin = new PassThrough(); child.stdout = new PassThrough(); child.stderr = new PassThrough();
    child.kill = () => {};
    spawned.push({ cmd, args, opts });
    child.stdin.on('data', (d) => { for (const line of String(d).split('\n').filter(Boolean)) { const req = JSON.parse(line); child.stdout.write(JSON.stringify({ id: req.id, ok: true, pid: 42, trusted: true, v: 1 }) + '\n'); } });
    return child;
  };
  const logs = [];
  const p = createProbe({ exe: '/data/hands-bin/x/nus-hands', platform: 'darwin', spawn, log: (m) => logs.push(m) });
  p.start();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(spawned[0].cmd, '/data/hands-bin/x/nus-hands'); assert.deepEqual(spawned[0].args, []);
  assert.equal(p.available, true); assert.equal(p.status().trusted, true);
  assert.match(logs.join('\n'), /helper v1, Accessibility on/);
  p.stop();
  // Without exe, a Mac still starts nothing (the Windows probe).
  const q = createProbe({ platform: 'darwin', spawn });
  q.start();
  assert.equal(spawned.length, 1); assert.equal(q.status().lastError, 'not windows');
});

test('the helper is found in the app or the checkout, and runs from a copy in the data folder', () => {
  const files = new Map([[path.join('/R', 'hands', 'nus-hands'), { size: 100, mtimeMs: 5 }]]);
  const fakeFs = {
    existsSync: (p) => files.has(p), statSync: (p) => files.get(p), mkdirSync() {},
    copyFileSync: (a, b) => files.set(b, files.get(a)), chmodSync() {}, renameSync: (a, b) => { files.set(b, files.get(a)); files.delete(a); },
  };
  const bin = Mac.helperPath({ resourcesPath: '/R', appRoot: '/src', fsImpl: fakeFs });
  assert.equal(bin, path.join('/R', 'hands', 'nus-hands'));
  assert.equal(Mac.helperPath({ resourcesPath: '/none', appRoot: '/src', fsImpl: fakeFs }), null, 'a build whose compile failed has no helper');
  const run = Mac.runnableHelper(bin, '/U', { platform: 'darwin', fsImpl: fakeFs });
  assert.ok(run.startsWith(path.join('/U', 'hands-bin')) && run.endsWith('nus-hands'));
  assert.equal(Mac.runnableHelper(bin, '/U', { platform: 'darwin', fsImpl: fakeFs }), run, 'copied once');
  assert.equal(Mac.runnableHelper(bin, '/U', { platform: 'win32', fsImpl: fakeFs }), bin);
});

// -------- apps, browsers, files --------
function fakeDirs(tree) {
  return {
    readdirSync(dir, opts) {
      const d = tree[dir];
      if (!d) throw new Error('ENOENT ' + dir);
      if (opts && opts.withFileTypes) return Object.keys(d).map((name) => ({ name, isDirectory: () => typeof d[name] === 'object', isFile: () => typeof d[name] === 'number' }));
      return Object.keys(d);
    },
    statSync(p) { const dir = path.posix.dirname(p), name = path.posix.basename(p); return { mtimeMs: tree[dir][name] }; },
  };
}

test('the Mac app list: the Applications folders, Notepad finds TextEdit, Finder is always there', async () => {
  const tree = { '/Applications': { 'Google Chrome.app': {}, 'Safari.app': {}, '.hidden.app': {}, 'notes.txt': 1 }, '/System/Applications': { 'TextEdit.app': {}, 'Notes.app': {}, 'Safari.app': {} }, '/Users/z/Applications': { 'Figma.app': {} } };
  const list = Mac.listMacApps({ fsImpl: fakeDirs(tree), home: '/Users/z' });
  assert.deepEqual(list.map((a) => a.name), ['Figma', 'Finder', 'Google Chrome', 'Notes', 'Safari', 'TextEdit']);
  assert.equal(list.find((a) => a.name === 'Safari').appId, '/Applications/Safari.app', 'the first folder wins');
  // open_app through the actions: "Notepad" on a Mac is TextEdit, started with `open -a` and the path.
  const launched = [];
  const r = macRig({ apps: list, launchApp: (id) => launched.push(id), front: { ok: true, pid: 31, process: 'TextEdit', title: 'Untitled', hwnd: 3, bundleId: 'com.apple.TextEdit' } });
  const out = await r.actions.run('open_app', { name: 'Notepad' }, r.ctx);
  assert.equal(out.ok, true, out.report);
  assert.deepEqual(launched, ['/System/Applications/TextEdit.app']);
  assert.equal(r.ctx.target.name, 'TextEdit');
  const spawned = [];
  Mac.launchApp('/System/Applications/TextEdit.app', { spawn: (cmd, args) => { spawned.push([cmd, args]); return { on() {}, unref() {} }; } });
  assert.deepEqual(spawned, [['open', ['-a', '/System/Applications/TextEdit.app']]]);
});

test('a named browser on a Mac gets the address through open -a; any browser in front counts', async () => {
  const calls = [];
  const launch = Mac.createMacBrowserLaunch({ execFile: (cmd, args, opts, cb) => { calls.push([cmd, args]); cb(args[1] === 'Brave Browser' ? new Error('exit 1') : null); } });
  await launch(BROWSERS.find((b) => b.key === 'chrome'), 'https://mail.google.com/mail/?view=cm&to=a@b.c&su=Hi');
  assert.deepEqual(calls[0], ['open', ['-a', 'Google Chrome', 'https://mail.google.com/mail/?view=cm&to=a@b.c&su=Hi']], 'one argument, no shell, the & survives');
  await assert.rejects(launch(BROWSERS.find((b) => b.key === 'brave'), 'https://x.test'), /not installed/);
  assert.ok(frontIs({ process: 'Google Chrome', title: 'Inbox' }, { name: 'the browser', anyBrowser: true }));
  assert.ok(frontIs({ process: 'Safari', title: 'Apple' }, { name: 'the browser', anyBrowser: true }));
  assert.ok(frontIs({ process: 'Google Chrome', title: 'x' }, { name: 'Chrome', process: 'chrome' }));
  assert.ok(!frontIs({ process: 'TextEdit', title: 'x' }, { name: 'the browser', anyBrowser: true }));
});

test('the Mac file search: the same three folders, the name, newest first, no hidden or app folders', async () => {
  const tree = {
    '/Users/z/Documents': { 'Lab 3 report.pdf': 30, 'lab 3 notes.txt': 50, '.lab 3 secret.pdf': 99, School: {}, 'Thing.app': {} },
    '/Users/z/Documents/School': { 'LAB 3 rubric.pdf': 40 },
    '/Users/z/Documents/Thing.app': { 'lab 3 inside.pdf': 60 },
    '/Users/z/Downloads': { 'lab 3.zip': 10 },
  };
  const search = Mac.createMacFileSearch({ homedir: '/Users/z', fsImpl: fakeDirs(tree), kinds: FILE_KINDS, folders: HOME_FOLDERS, clean: cleanFileQuery });
  const all = await search('lab 3');
  assert.deepEqual(all.map((h) => h.name), ['lab 3 notes.txt', 'LAB 3 rubric.pdf', 'Lab 3 report.pdf', 'lab 3.zip']);
  assert.equal(all[1].folder, 'School');
  assert.deepEqual((await search('lab 3', { kind: 'pdf' })).map((h) => h.name), ['LAB 3 rubric.pdf', 'Lab 3 report.pdf']);
  assert.deepEqual(await search('   '), []);
});

// -------- the actions and the agent on a Mac --------
function macRig(opts = {}) {
  const calls = [];
  const front = opts.front || { ok: true, pid: 31, process: 'TextEdit', title: 'Untitled', hwnd: 3, bundleId: 'com.apple.TextEdit', rect: { x: 0, y: 0, w: 800, h: 600 } };
  const hands = { request: async (op, p) => { calls.push({ op, p }); if (op === 'fg') return front; if (op === 'ax.focused') return { ok: true, element: opts.focused || null }; if (op === 'ax.frompoint') return { ok: true, element: opts.under || null }; if (op === 'keys.text') return { ok: true, chars: String(p.text).length, how: 'type', verified: null, window: 'Untitled' }; if (op === 'win.activate') return Object.assign({ ok: false, found: false }, opts.answers && opts.answers[op]); return Object.assign({ ok: true }, opts.answers && opts.answers[op]); } };
  const probe = Mac.createMacProbe(hands);
  const actions = createActions({ probe, hands, shell: { openExternal: async () => {} }, launchApp: opts.launchApp || (() => {}), apps: () => opts.apps || [], searchFiles: async () => [], openPath: async () => '', sleep: async () => {}, selfPid: 5, mac: true });
  const ctx = { elements: [], cap: { pxWidth: 2000, pxHeight: 1000, dataUrl: 'data:' }, originPhys: { x: 0, y: 0 }, fg: front };
  return { actions, calls, ctx, hands };
}

test('on a Mac: cmd and option are keys, keys name the app they must land in, x and y clicks work', async () => {
  assert.deepEqual(parseKeys('cmd+n', { mac: true }), [0x5B, 0x4E]);
  assert.deepEqual(parseKeys('command+option+esc', { mac: true }), [0x5B, 0x12, 0x1B]);
  assert.equal(parseKeys('cmd', { mac: true }), null, 'Command alone is never pressed');
  const r = macRig();
  assert.deepEqual(r.actions.parseKeys('cmd+t'), [0x5B, 0x54]);
  const press = await r.actions.run('press', { keys: 'cmd+n' }, r.ctx);
  assert.equal(press.ok, true, press.report);
  assert.deepEqual(r.calls.find((c) => c.op === 'keys.press').p, { keys: [0x5B, 0x4E], hwnd: 3, selfPid: 5, pid: 31 });
  const type = await r.actions.run('type', { text: 'To-do: milk' }, r.ctx);
  assert.equal(type.ok, true, type.report);
  assert.equal(r.calls.find((c) => c.op === 'keys.text').p.pid, 31);
  assert.match(type.report, /could not read the box back/, 'no read-back on a Mac yet: the agent looks before saying done');
  const click = await r.actions.run('click', { x: 0.5, y: 0.25, label: 'Body' }, r.ctx);
  assert.equal(click.ok, true, click.report);
  assert.deepEqual(r.calls.find((c) => c.op === 'mouse.click').p, { x: 1000, y: 250, button: 'left', double: false });
  // Asking by text finds nothing on a Mac (no list): the report says to use x and y.
  const byText = await r.actions.run('click', { text: 'Send' }, r.ctx);
  assert.equal(byText.ok, false); assert.match(byText.report, /click by x and y/);
});

test('on a Mac a click on a password field, or typing into one, is refused before any input', async () => {
  const r = macRig({ under: { role: 'AXTextField', subrole: 'AXSecureTextField', name: 'Password' } });
  const c = await r.actions.run('click', { x: 0.1, y: 0.1 }, r.ctx);
  assert.equal(c.ok, false); assert.equal(c.refused, 'password');
  assert.ok(!r.calls.some((x) => x.op === 'mouse.click'));
  const r2 = macRig({ focused: { role: 'AXTextField', subrole: 'AXSecureTextField', name: '' } });
  const t = await r2.actions.run('type', { text: 'hunter2' }, r2.ctx);
  assert.equal(t.ok, false); assert.equal(t.refused, 'password');
  assert.ok(!r2.calls.some((x) => x.op === 'keys.text'));
});

test('on Windows nothing changes: no cmd, no pid on keys, no name lookup before the card', async () => {
  assert.equal(parseKeys('cmd+s'), null, 'cmd is not a Windows key name (Win+S would open search)');
  const calls = [];
  const hands = { request: async (op, p) => { calls.push({ op, p }); return { ok: true }; } };
  const a = createActions({ probe: { request: async () => ({}) }, hands, shell: {}, launchApp() {}, apps: () => [], searchFiles: async () => [], openPath: async () => '', sleep: async () => {}, selfPid: 5 });
  assert.equal(a.nameAt, undefined);
  await a.run('press', { keys: 'ctrl+s' }, { fg: { hwnd: 9, pid: 31, title: 'Notepad', process: 'notepad' }, elements: [] });
  assert.deepEqual(calls[0].p, { keys: [0x11, 0x53], hwnd: 9, selfPid: 5 });
  assert.equal(systemFor('win32'), SYSTEM);
  assert.ok(systemFor('darwin').startsWith(SYSTEM) && systemFor('darwin').endsWith(MAC_HANDS));
});

test('the Mac prompt: x and y with a label, cmd shortcuts, TextEdit', () => {
  assert.match(MAC_HANDS, /listed control by its id/);
  assert.match(MAC_HANDS, /"label": "Send"/);
  assert.match(MAC_HANDS, /cmd\+n/);
  assert.match(MAC_HANDS, /TextEdit/);
  assert.ok(!/—/.test(MAC_HANDS), 'no em dashes');
});

test('ask first on a Mac: the model\'s label, the name under the point, and the Mac\'s own risky keys', async () => {
  // The label the Mac prompt asks for decides the card, as a listed control's name does on Windows.
  assert.ok(consent.preview({ name: 'click', args: { x: 0.8, y: 0.1, label: 'Send' } }, {}));
  for (const k of ['cmd+q', 'command+q', 'cmd+enter', 'cmd+shift+q', 'cmd+option+esc', 'cmd+delete', 'cmd+d']) assert.ok(consent.preview({ name: 'press', args: { keys: k } }, {}), k + ' asks first');
  for (const k of ['cmd+n', 'cmd+t', 'cmd+a', 'cmd+s']) assert.equal(consent.preview({ name: 'press', args: { keys: k } }, {}), null, k + ' just goes');
  // No label, but the button under the point says Send: the card still comes up, and nothing is clicked before the answer.
  const r = macRig({ under: { role: 'AXButton', name: 'Send', rect: { x: 0, y: 0, w: 10, h: 10 } } });
  const nm = await r.actions.nameAt({ name: 'click', args: { x: 0.8, y: 0.1 } }, r.ctx);
  assert.equal(nm, 'Send');
  const pending = consent.createPending();
  const sent = [];
  let reads = 0;
  const replies = ['Sending it. [DO:click {"x": 0.8, "y": 0.1}]'];
  const agent = new HandsAgent({
    read: async () => { reads++; return { fg: r.ctx.fg, cap: r.ctx.cap, elements: [], originPhys: { x: 0, y: 0 }, controls: false }; },
    llm: () => ({ ready: true, provider: 'test', async complete() { return replies.shift() || 'Done. [DONE]'; } }),
    actions: r.actions, consent: { preview: consent.preview, pending }, send: (ch, p) => sent.push([ch, p]), speak() {},
    watcher: null, fingerprint: () => 'f', retract() {}, log() {}, sleep: async () => {}, now: () => 1000, onActive() {}, system: systemFor('darwin'),
  });
  const run = agent.run('send the email', 'typed');
  for (let i = 0; i < 20 && !agent.asking(); i++) await new Promise((res) => setImmediate(res));
  assert.equal(agent.asking(), true, 'the card is up');
  assert.match(sent.filter(([c]) => c === 'guide:bubble').pop()[1].text, /Click "Send"\?/);
  assert.ok(!r.calls.some((c) => c.op === 'mouse.click'), 'not clicked before the answer');
  agent.answer(false);
  await run;
  assert.ok(!r.calls.some((c) => c.op === 'mouse.click'), 'Not now: never clicked');
});

test('the agent on a Mac: a window with no controls is a real app, and another app coming up stops it', async () => {
  const fgs = [
    { process: 'TextEdit', title: 'Untitled', hwnd: 3, pid: 31, bundleId: 'com.apple.TextEdit' },
    { process: 'Messages', title: 'Messages', hwnd: 8, pid: 44, bundleId: 'com.apple.MobileSMS' },
  ];
  let i = 0;
  const sent = [];
  const prompts = [];
  const r = macRig();
  const agent = new HandsAgent({
    read: async () => ({ fg: fgs[Math.min(i++, 1)], cap: r.ctx.cap, elements: [], originPhys: { x: 0, y: 0 }, controls: false }),
    llm: () => ({ ready: true, provider: 'test', async complete(p) { prompts.push(p.system); return 'Typing. [DO:type {"text": "hi"}]'; } }),
    actions: r.actions, consent: { preview: consent.preview, pending: consent.createPending() }, send: (ch, p) => sent.push([ch, p]), speak() {},
    watcher: null, fingerprint: () => 'same', retract() {}, log() {}, sleep: async () => {}, now: () => 1000, onActive() {}, system: systemFor('darwin'),
  });
  await agent.run('type hi in textedit', 'typed');
  assert.equal(agent.last.outcome, 'away', 'Messages came to the front and Hands did not open it');
  assert.match(sent.filter(([c]) => c === 'guide:bubble').pop()[1].text, /Messages came to the front/);
  assert.ok(prompts[0].includes(MAC_HANDS), 'the model got the Mac instructions');
  // macOS's own surfaces are never the task's app; a Windows window without a bundle id is not judged by the Mac list.
  assert.ok(isSwitcher({ process: 'Dock', title: 'Dock', bundleId: 'com.apple.dock' }));
  assert.ok(isSwitcher({ process: 'Spotlight', title: '', bundleId: 'com.apple.Spotlight' }));
  assert.ok(!isSwitcher({ process: 'TextEdit', title: 'Untitled', bundleId: 'com.apple.TextEdit' }));
  assert.ok(!isSwitcher({ process: 'dock', title: 'Dock' }));
});

test('nothing on screen changed on a Mac is told by the screenshot, not by an empty control list', async () => {
  const notes = [];
  const shots = ['a', 'a', 'a', 'b'];
  let n = 0;
  const r = macRig();
  const replies = ['Pressing. [DO:press {"keys": "cmd+n"}]', 'Pressing. [DO:press {"keys": "cmd+t"}]', 'Pressing. [DO:press {"keys": "cmd+l"}]', 'Done. [DONE]'];
  const agent = new HandsAgent({
    read: async () => ({ fg: r.ctx.fg, cap: { pxWidth: 2000, pxHeight: 1000, dataUrl: 'data:', shot: shots[Math.min(n++, 3)] }, elements: [], originPhys: { x: 0, y: 0 }, controls: false }),
    llm: () => ({ ready: true, provider: 'test', async complete(p) { notes.push(p.turns[0].text); return replies.shift() || 'Done. [DONE]'; } }),
    actions: r.actions, consent: { preview: consent.preview, pending: consent.createPending() }, send() {}, speak() {},
    watcher: null, fingerprint: (cap) => cap.shot, retract() {}, log() {}, sleep: async () => {}, now: () => 1000, onActive() {},
  });
  await agent.run('do three things', 'typed');
  assert.ok(!/Nothing on screen has changed/.test(notes[1]));
  assert.match(notes[2], /Nothing on screen has changed for two steps/, 'the same screenshot three times');
  assert.ok(!/Nothing on screen has changed/.test(notes[3]), 'a new screenshot resets it');
});

// -------- Accessibility, and the words --------
test('Accessibility: asked only when Hands is turned on, with a plain card that opens the right pane', () => {
  assert.equal(Mac.accessState({ setting: false, helper: true, trusted: true }), 'off');
  assert.equal(Mac.accessState({ setting: true, helper: false, trusted: true }), 'no-helper');
  assert.equal(Mac.accessState({ setting: true, helper: true, trusted: false }), 'needs-access');
  assert.equal(Mac.accessState({ setting: true, helper: true, trusted: true }), 'ready');
  const card = Mac.accessCard('needs-access');
  assert.equal(card.actions[0].id, 'hands-access-open');
  assert.equal(card.actions[0].label, 'Allow');
  assert.match(card.hint, /belongs to an older version, and Allow clears it/, 'an ad-hoc build is a new app to macOS each time');
  assert.doesNotMatch(card.hint, /off and on/, 'that never helped');
  assert.equal(Mac.accessCard('ready'), null); assert.equal(Mac.accessCard('off'), null);
  assert.match(Mac.accessCard('no-helper').text, /not in this Mac build/);
  assert.equal(Mac.ACCESS_URL, 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility');
  for (const s of [card.text, card.hint, Mac.ACCESS_LINES.ready, Mac.ACCESS_LINES.noHelper]) assert.ok(!/—/.test(s), 'no em dashes');
  const main = read('companion/index.js');
  // The only call that makes macOS ask is behind a button: Allow on the permissions card, which this card's Allow presses.
  const asks = [...main.matchAll(/isTrustedAccessibilityClient\(true\)/g)];
  assert.equal(asks.length, 1);
  const allow = main.slice(main.indexOf('async function tourPermAsk(which)'), main.indexOf('function tourPermsRestart()'));
  assert.match(allow, /isTrustedAccessibilityClient\(true\)/);
  assert.match(main, /function macAllowAccessibility\(\) \{\s*permsOpen\(\);\s*tourPermAsk\('accessibility'\)/);
  assert.match(main, /p\.action === 'hands-access-open' && IS_MAC\) \{ guideDismiss\('access'\); macAllowAccessibility\(\)/);
  assert.match(main, /if \(IS_MAC && patch && Object\.prototype\.hasOwnProperty\.call\(patch, 'hands'\)\) macHandsSwitched\(patch\.hands === true\)/);
  // Hands the agent on a Mac only with the switch, the helper and Accessibility. The helper itself
  // runs whenever it is in the build (the quick commands need it without the switch, as on Windows)
  // and refuses every key by itself until Accessibility is on.
  assert.match(main, /if \(IS_MAC\) return macAccess\(\) === 'ready';/);
  assert.match(main, /if \(IS_MAC\) \{\s*if \(!macHelperPath\(\)\) return NO_HANDS;/);
});

test('the Mac words: Hands is shown in Settings with its note, and "no Hands on a Mac" is gone where it works', () => {
  const words = require('../renderer/mac-words');
  assert.equal(words.macText('open Notepad and write my to-do list'), 'open TextEdit and write my to-do list');
  const src = read('companion/renderer/mac-words.js');
  assert.match(src, /for \(const id of \['start-with-windows', 'tasks', 'focus-guard'\]\) hideRow\(id\);/);
  assert.match(src, /getElementById\('hands-mac-note'\)/);
  const html = read('companion/home/index.html');
  assert.match(html, /<p id="hands-mac-note" class="muted" hidden>On a Mac, Hands needs one permission/);
  const main = read('companion/index.js');
  assert.ok(!/There is no Hands on a Mac/.test(main));
  const now = read('companion/home/now.js');
  assert.ok(!/A Mac has no Hands/.test(now));
  assert.match(now, /open TextEdit and write my to-do list/);
  // The tour keeps no Hands card on a Mac: its demo would need Accessibility at first start.
  const Tour = require('../src/tour');
  assert.equal(Tour.skipStep(Tour.STEP.hands, { mac: true }), true);
});

// -------- the quick commands (the reflex layer) on a Mac --------
test('quick commands on a Mac: a Windows chord becomes what a Mac does for it', () => {
  const { VK, CHORDS } = require('../src/reflex/executor');
  const CMD = 0x5B, SHIFT = 0x10;
  const safari = { bundleId: 'com.apple.Safari' }, textedit = { bundleId: 'com.apple.TextEdit' };
  assert.deepEqual(Mac.reflexChord(CHORDS.new_tab[0], safari), { op: 'keys.press', params: { keys: [CMD, VK.T] } });
  // Command+T is Show Fonts in TextEdit: a new tab there is a new document.
  assert.deepEqual(Mac.reflexChord(CHORDS.new_tab[0], textedit), { op: 'keys.press', params: { keys: [CMD, VK.N] } });
  assert.deepEqual(Mac.reflexChord(CHORDS.close_tab[0], textedit), { op: 'keys.press', params: { keys: [CMD, VK.W] } });
  assert.deepEqual(Mac.reflexChord(CHORDS.new_item[0], null), { op: 'keys.press', params: { keys: [CMD, VK.N] } });
  assert.deepEqual(Mac.reflexChord(CHORDS.next_tab[0], safari), { op: 'keys.press', params: { keys: [VK.CTRL, VK.TAB] } }, 'Ctrl+Tab stays Ctrl');
  assert.deepEqual(Mac.reflexChord(CHORDS.snap_left[0]), { op: 'win.snap', params: { side: 'left' } });
  assert.deepEqual(Mac.reflexChord(CHORDS.snap_right[0]), { op: 'win.snap', params: { side: 'right' } });
  assert.deepEqual(Mac.reflexChord(CHORDS.maximize[0]), { op: 'win.snap', params: { side: 'max' } });
  assert.deepEqual(Mac.reflexChord(CHORDS.minimize[0]), { op: 'keys.press', params: { keys: [CMD, 0x4D] } });
  assert.deepEqual(Mac.reflexChord(CHORDS.screenshot[0]), { op: 'keys.press', params: { keys: [CMD, SHIFT, 0x33] } });
  assert.deepEqual(Mac.reflexChord(CHORDS.volume_up[0]), { op: 'keys.media', params: { key: 'volume_up' } });
  assert.deepEqual(Mac.reflexChord(CHORDS.volume_down[0]), { op: 'keys.media', params: { key: 'volume_down' } });
  assert.deepEqual(Mac.reflexChord(CHORDS.mute[0]), { op: 'keys.media', params: { key: 'mute' } });
  assert.deepEqual(Mac.reflexChord(CHORDS.play_pause[0]), { op: 'keys.media', params: { key: 'play' } });
  // Every chord the executor knows has a Mac answer the helper takes.
  const swift = read('companion/src/mac/nus-hands/main.swift');
  for (const [name, list] of Object.entries(CHORDS)) for (const c of list) { const to = Mac.reflexChord(c, safari); assert.ok(Mac.MAC_OPS.has(to.op), name); assert.ok(swift.includes('case "' + to.op + '"'), name + ' -> ' + to.op); }
});

test('quick commands on a Mac: the whole engine types, opens a tab and closes it through the helper', async () => {
  const { createReflex } = require('../src/reflex');
  const sent = [];
  const helper = { request: async (op, p) => {
    sent.push([op, p]);
    if (op === 'fg') return { ok: true, pid: 77, hwnd: 5, process: 'TextEdit', bundleId: 'com.apple.TextEdit', title: 'Untitled' };
    return { ok: true };
  } };
  const launched = [];
  const r = createReflex({
    probe: Mac.createReflexProbe({ hands: helper, apps: () => [{ name: 'TextEdit', appId: '/System/Applications/TextEdit.app', describe: 'TextEdit notepad text editor' }], selfPid: 9 }),
    hands: Mac.createReflexHands({ hands: helper, selfPid: 9 }),
    launchApp: (id) => launched.push(id), openIn: () => false, isBrowser: () => false,
    shell: { openExternal: async () => {} }, log: () => {}, jevClient: undefined,
  });
  assert.equal(await r.start(), true);
  assert.equal(r.apps.length, 1);
  assert.match(r.apps[0].describe, /notepad/, 'a Mac app keeps the other names people say for it');
  const keysOnly = () => sent.filter(([op]) => op !== 'fg' && op !== 'ping');
  let out = await r.handle('type I just made an app that lets you type at the speed of light', { final: true, keyed: true, uttId: 'a' });
  assert.equal(out.fired, 1);
  assert.deepEqual(keysOnly().pop(), ['keys.text', { text: 'I just made an app that lets you type at the speed of light', selfPid: 9, pid: 77 }]);
  out = await r.handle('open a new tab', { final: true, keyed: true, uttId: 'b' });
  assert.equal(out.fired, 1);
  assert.deepEqual(keysOnly().pop(), ['keys.press', { keys: [0x5B, 0x4E], selfPid: 9, pid: 77 }]);
  out = await r.handle('close tab', { final: true, keyed: true, uttId: 'c' });
  assert.equal(out.fired, 1);
  assert.deepEqual(keysOnly().pop(), ['keys.press', { keys: [0x5B, 0x57], selfPid: 9, pid: 77 }]);
  // "help me click don't save" is never a key press: it goes on to the guide.
  const before = keysOnly().length;
  out = await r.handle("help me click don't save", { final: true, keyed: true, uttId: 'd' });
  assert.equal(out.fired, 0); assert.equal(out.handled, false); assert.equal(keysOnly().length, before);
  await r.handle('open TextEdit', { final: true, keyed: true, uttId: 'e' });
  assert.deepEqual(launched, ['/System/Applications/TextEdit.app']);
});

test('quick commands on a Mac: no Accessibility shows the card once and presses nothing; a key still held is waited out', async () => {
  let cards = 0;
  // As the real sidecar does it: an answer with an error is a rejected promise carrying the helper's words
  // (found on a real Mac 2026-12-02: the card never showed and "type hello" went to the guide).
  const swiftWords = /"error": "(Accessibility is off[^"]*)"/.exec(read('companion/src/mac/nus-hands/main.swift'))[1];
  const off = { request: async (op) => { if (op === 'fg') return { ok: true, pid: 77, bundleId: 'com.apple.Safari' }; throw new Error(swiftWords); } };
  const h = Mac.createReflexHands({ hands: off, selfPid: 9, onNoAccess: () => { cards++; } });
  const r1 = await h.request('keys.text', { text: 'hello' }, 1000);
  assert.equal(r1.ok, false); assert.equal(r1.refused, 'accessibility'); assert.equal(cards, 1);
  const r2 = await h.request('keys.chord', { keys: [0x11, 0x54] }, 1000);
  assert.equal(r2.refused, 'accessibility');
  // The executor passes the refusal on instead of calling it done.
  const { createExecutor } = require('../src/reflex/executor');
  const ex = createExecutor({ probe: Mac.createReflexProbe({ hands: off, apps: [] }), hands: h, shell: {}, log: () => {} });
  assert.deepEqual(await ex.run({ intent: 'new_tab' }), { ok: false, refused: 'accessibility' });
  assert.equal((await ex.run({ intent: 'type_text', text: 'x' })).refused, 'accessibility');
  // The talk key was only just let go: the first "you were using the keyboard" is tried again once.
  let n = 0; const waits = [];
  const held = { request: async (op) => { if (op === 'fg') return { ok: true, pid: 77 }; n++; if (n === 1) throw new Error('you were using the keyboard (key 59), so I did not type'); return n === 2 ? { ok: false, stopped: 'person' } : { ok: true, chars: 5 }; } };
  assert.match(read('companion/src/mac/nus-hands/main.swift'), /you were using the \\\(who\), so I did not type/);
  const h2 = Mac.createReflexHands({ hands: held, selfPid: 9, sleep: async (ms) => { waits.push(ms); } });
  assert.equal((await h2.request('keys.text', { text: 'hello' }, 1000)).ok, true);
  assert.deepEqual(waits, [250, 250]);
  // Held for good (a stuck key): it gives up after three seconds and says so.
  const stuck = Mac.createReflexHands({ hands: { request: async (op) => { if (op === 'fg') return { ok: true, pid: 77 }; throw new Error('you were using the keyboard (key 59), so I did not press anything'); } }, selfPid: 9, sleep: async () => {} });
  assert.equal((await stuck.request('keys.chord', { keys: [0x11, 0x57] }, 1000)).stopped, 'person');
  // Any other refusal from the helper is "not done", never a thrown error that sends the words to the guide.
  const other = Mac.createReflexHands({ hands: { request: async (op) => { if (op === 'fg') return { ok: true, pid: 77 }; throw new Error('the keys would have gone to Just Click itself'); } }, selfPid: 9 });
  const r3 = await other.request('keys.text', { text: 'x' }, 1000);
  assert.equal(r3.ok, false); assert.match(r3.error, /Just Click itself/);
  // The volume keys go to the system, never to an app's pid.
  const seen = [];
  const h3 = Mac.createReflexHands({ hands: { request: async (op, p) => { seen.push([op, p]); return op === 'fg' ? { ok: true, pid: 77 } : { ok: true }; } }, selfPid: 9 });
  await h3.request('keys.chord', { keys: [0xAF] }, 1000);
  assert.deepEqual(seen.pop(), ['keys.media', { key: 'volume_up' }]);
});

test('quick commands on a Mac: a named browser gets the address, and the main file wires the helper in', () => {
  const calls = [];
  const spawn = (cmd, args) => { calls.push([cmd, args]); return { on() {}, unref() {} }; };
  assert.equal(Mac.reflexOpenUrl('https://www.google.com/search?q=cats', 'Google Chrome', { spawn }), true);
  assert.deepEqual(calls[0], ['open', ['-a', 'Google Chrome', 'https://www.google.com/search?q=cats']]);
  assert.equal(Mac.reflexOpenUrl('https://example.com', '', { spawn }), false, 'no browser named: the default one');
  assert.equal(Mac.reflexOpenUrl('file:///etc/passwd', 'Safari', { spawn }), false, 'only web addresses');
  assert.match(Mac.accessCard('needs-access', { keys: true }).text, /Typing and pressing keys/);
  const main = read('companion/index.js');
  assert.match(main, /probe: macSide \? macSide\.probe : \{ request: \(op, p, ms\) => probe\.request\(op, p, ms\) \}/);
  assert.match(main, /if \(!reflexStarted && \(probeReady\(\) \|\| macReflexReady\(\)\)\)/);
  assert.match(main, /if \(f\.refused === 'accessibility'\) return;/);
});

// -------- from the pre-release review, 2026-12-02 --------
test('two displays: a click by the screenshot lands on the display that was captured, not the first one whose pixels overlap it', () => {
  const { createScreenPoints } = require('../src/screen-points');
  // A 2x laptop screen (1512 points, 3024 pixels wide) with a 1x 1920 display to its right at x 1512.
  const laptop = { id: 1, scaleFactor: 2, bounds: { x: 0, y: 0, width: 1512, height: 982 } };
  const external = { id: 2, scaleFactor: 1, bounds: { x: 1512, y: 0, width: 1920, height: 1080 } };
  const screen = { getAllDisplays: () => [laptop, external], getDisplayNearestPoint: (p) => (p.x >= 1512 ? external : laptop) };
  const sp = createScreenPoints(screen, 'darwin');
  // A quarter of the way across the external display, in the pixels of a screenshot of it.
  const px = { x: 1512 + 480, y: 540 };
  assert.deepEqual(sp.screenToDip(px, external), { x: 1992, y: 540 }, 'on the display that was read');
  assert.deepEqual(sp.screenToDip(px), { x: 996, y: 270 }, 'without the display it is a guess (the old answer)');
  // A display the point is not on is no help: the old rule stands.
  assert.deepEqual(sp.screenToDip({ x: 100, y: 100 }, external), { x: 50, y: 50 });
  assert.deepEqual(sp.screenToDip({ x: 100, y: 100 }, laptop), { x: 50, y: 50 });
  const main = read('companion/index.js');
  assert.match(main, /screenToDip: \(pt\) => screenPoints\(\)\.screenToDip\(pt, macHandsDisplay\)/);
  assert.match(main, /macHandsDisplay = cap && cap\.display \? cap\.display : null;/);
});

test('an app is brought forward by its own name only, and a long text is one paste', async () => {
  const sent = [];
  const sidecar = { available: true, request: async (op, p) => { sent.push([op, p]); return { ok: true }; } };
  const hands = Mac.createMacHands({ sidecar, points: POINTS });
  await hands.request('win.activate', { name: 'Notes' }, 1000);
  assert.deepEqual(sent.pop(), ['win.activate', { name: 'Notes', exact: true }]);
  await hands.request('win.activate', { pid: 12 }, 1000);
  assert.deepEqual(sent.pop(), ['win.activate', { pid: 12 }], 'by pid there is no name to match');
  const swift = read('companion/src/mac/nus-hands/main.swift');
  assert.match(swift, /if names\.contains\(w\) \{ return a \}\s*\}\s*if exact \{ return nil \}/, 'GoodNotes is not Notes');
  assert.match(swift, /runningApp\(named: str\(req\["name"\]\), except: except, exact: bool\(req\["exact"\]\)\)/);
  assert.match(swift, /let LONG_TEXT = 300/);
  assert.match(swift, /if total > 0 && \(text\.contains\("\\n"\) \|\| total > LONG_TEXT\) \{/);
});
