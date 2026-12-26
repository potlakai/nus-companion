'use strict';
// Pip's eyes on a Mac: the words on the screen, the window in front, and homework mode noticing the
// next problem by itself. The same walk runs twice: over the real wire with a stand-in helper
// (any computer), and with the real one and Apple's Vision where it has been built (the build-mac
// workflow, which sets NUS_EYES_REQUIRED so a missing helper is a failure, not a skip).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createEyes, displayOf, toScreenPixels, eyesPath } = require('../src/eyes/mac');
const { ocrJpeg, ocrWords, sweep } = require('../src/win/ocr');
const { Assignment } = require('../src/guide/assignment');
const { resolveMark } = require('../src/guide/marks');
const { createSnapshotter } = require('../src/guide/snapshot');
const { GuideSession } = require('../src/guide/session');
const { captureAssignment } = require('../src/guide/assignment-capture');

const root = path.join(__dirname, '..', '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const SWIFT = read('companion/src/mac/nus-eyes/main.swift');
const INDEX = read('companion/index.js');
const PAGES = path.join(__dirname, 'fixtures', 'homework');
const page = (n) => fs.readFileSync(path.join(PAGES, n + '.png'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, ms, what) { const t = Date.now(); while (!fn()) { if (Date.now() - t > ms) assert.fail('waited ' + ms + ' ms for ' + what); await sleep(15); } }
const retina = { id: 1, bounds: { x: 0, y: 0, width: 1512, height: 982 }, scaleFactor: 2 };
const beside = { id: 2, bounds: { x: 1512, y: 0, width: 1920, height: 1080 }, scaleFactor: 1 };

const fake = path.join(__dirname, 'fixtures', 'fake-eyes.js');
const real = process.platform === 'darwin' ? eyesPath({ appRoot: root }) : null;
const readers = [];
if (process.platform !== 'win32') readers.push({ name: 'stand-in helper', exe: fake, pace: 5 });
if (real) readers.push({ name: 'the real helper', exe: real, pace: 1 });
test('the real helper is there when the build says it must be', { skip: process.env.NUS_EYES_REQUIRED !== '1' }, () => { assert.ok(real, 'vendor/eyes-mac/nus-eyes was built'); });

async function up(exe) {
  const eyes = createEyes({ exe, displays: () => [retina], selfPid: process.pid });
  eyes.start();
  await until(() => eyes.available, 15000, 'the helper');
  return eyes;
}

for (const reader of readers) {
  test('homework mode notices the next problem by itself, and only that (' + reader.name + ')', async () => {
    const eyes = await up(reader.exe);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eyes-'));
    let shown = 'q1', reads = 0;
    const solved = [];
    const a = new Assignment({
      foreground: async () => ({ hwnd: 5, process: 'Safari', title: 'Homework' }),
      frame: async () => ({ cells: new Uint8Array(1296).fill({ q1: 10, 'q1-typed': 60, q2: 120 }[shown]) }),
      capture: async (o) => ({ jpeg: page(shown), dataUrl: o && o.model ? 'data:,' + shown : null }),
      ocr: async (cap) => { reads++; return ocrJpeg(cap.jpeg, dir, eyes); },
      judge: null, send: () => {}, hedgeAfterMs: 0,
      later: (ms, fn) => setTimeout(fn, ms / reader.pace),
      solveLane: async (p) => { if (p.lane === 'fast') solved.push(shown); const raw = JSON.stringify({ found: true, problem: shown, steps: [{ title: 'One', body: 'Step.' }], answer: '1', confidence: 0.9 }); p.onToken(raw); return { text: raw }; },
    });
    eyes.on('click', () => a.poke('click'));
    try {
      await a.start('typed', { solve: false });
      eyes.watch();
      // A click, as the helper reports it. The real one counts real clicks, which a test cannot make.
      const click = async () => { if (reader.exe === fake) await eyes.request('fake.click', {}); else a.poke('click'); };
      await click();
      await until(() => solved.length === 1, 20000, 'the first problem');
      // The student types an answer into the same problem.
      shown = 'q1-typed'; let was = reads; await click();
      await until(() => reads > was, 10000, 'a look at the typed answer');
      await sleep(2500 / reader.pace);
      assert.deepEqual(solved, ['q1'], 'an answer typed in is the same problem');
      // The next page.
      shown = 'q2'; await click();
      await until(() => solved.length === 2, 20000, 'the next problem');
      assert.equal(solved[1], 'q2');
      assert.match(a.solveText || a.lookText, /rectangle/i);
      // Off: the same click reads nothing.
      a.stop(); eyes.unwatch(); was = reads; shown = 'q1';
      await click(); await sleep(2000 / reader.pace);
      assert.equal(reads, was, 'nothing is read once homework mode is off');
      assert.deepEqual(fs.readdirSync(dir), [], 'no picture of the screen is left on disk');
    } finally { a.stop(); eyes.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
    assert.equal(eyes.available, false);
    await assert.rejects(ocrJpeg(page('q1'), dir, eyes), process.platform === 'win32' ? undefined : /no text reader is running/);
  });

  test('a mark lands on the words it names (' + reader.name + ')', async () => {
    const eyes = await up(reader.exe);
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eyes-'));
    try {
      const ocr = await ocrWords(page('q1'), dir, eyes, '.png');
      assert.deepEqual([ocr.width, ocr.height], [2000, 1200]);
      const truth = JSON.parse(fs.readFileSync(path.join(PAGES, 'q1.json'), 'utf8'));
      const cap = { width: 2000, height: 1200, pxWidth: 2000, pxHeight: 1200 };
      for (const line of ['3x + 5 = 32', '3x = 27', 'x = 9', 'Solve the equation']) {
        const placed = resolveMark({ shape: 'underline', target: { kind: 'words', text: line } }, { elements: [], ocr, cap, originPhys: { x: 0, y: 0 } });
        assert.ok(placed, '"' + line + '" was found');
        const want = line.split(' ');
        const at = truth.findIndex((w, i) => want.every((t, k) => truth[i + k] && truth[i + k].t === t));
        const first = truth[at], last = truth[at + want.length - 1], r = placed.rects[0];
        assert.ok(Math.abs(r.x - first.x) < 24 && Math.abs(r.x + r.w - (last.x + last.w)) < 24, line + ': across, ' + JSON.stringify(r));
        const mid = r.y + r.h / 2;
        assert.ok(mid > first.y - 6 && mid < first.y + first.h + 16, line + ': down, ' + JSON.stringify(r));
      }
    } finally { eyes.stop(); fs.rmSync(dir, { recursive: true, force: true }); }
  });
}

// What Apple's Vision gave for q1.png on a real Mac (macOS 26, 2026-12-25): two of the three
// equations come back with their spaces gone. A mark on the whole equation still finds it.
test('an equation read without its spaces is still found', () => {
  const w = (t, y, width) => ({ t, x: 500, y, w: width, h: 40 });
  const ocr = { width: 2000, height: 1200, lines: [{ words: [w('3x+5=32', 300, 220)] }, { words: [w('x=9', 460, 100)] }] };
  for (const [text, y, width] of [['3x + 5 = 32', 300, 220], ['x = 9', 460, 100]]) for (const shape of ['underline', 'circle', 'wrong']) {
    const placed = resolveMark({ shape, target: { kind: 'words', text } }, { elements: [], ocr, cap: { width: 2000, height: 1200, pxWidth: 2000, pxHeight: 1200 }, originPhys: { x: 0, y: 0 } });
    assert.deepEqual(placed && placed.rects[0], { x: 500, y, w: width, h: 40 }, shape + ' ' + text);
  }
});

test('the front window comes back in the pixels of the display it is on', async (t) => {
  if (process.platform === 'win32') return t.skip();
  const eyes = await up(fake);
  try {
    const fg = await eyes.foreground();
    assert.deepEqual(fg.rect, { x: 20, y: 80, w: 2000, h: 1200 });
    assert.equal(fg.displayId, 1);
    assert.equal(fg.ignored, process.pid, 'our own windows are walked past');
  } finally { eyes.stop(); }
  assert.equal(await eyes.foreground(), null, 'stopped: no answer, and no error');
});

test('two displays: a window is placed on the one it is mostly on', () => {
  const rect = { x: 1400, y: 100, w: 1000, h: 500 };
  assert.equal(displayOf(rect, [retina, beside]).id, 2);
  assert.deepEqual(toScreenPixels({ rect }, [retina, beside]), { displayId: 2, rect });
  assert.equal(displayOf({ x: 9000, y: 0, w: 10, h: 10 }, [retina, beside]), null);
});

test('homework is photographed on the display its window is on', async () => {
  // In pixels this window reads as the Retina display's own area; displayId says otherwise.
  const fg = toScreenPixels({ hwnd: 1, process: 'Safari', title: 'Homework', rect: { x: 1600, y: 100, w: 800, h: 600 } }, [retina, beside]);
  const asked = [];
  await captureAssignment({ foreground: async () => fg, captureDisplay: async (id) => { asked.push(id); return null; }, electron: { nativeImage: {}, screen: { getAllDisplays: () => [retina, beside], getDisplayNearestPoint: () => retina } } });
  assert.deepEqual(asked, [2]);
});

test('with no probe, the guide and its early read ask the eyes which window is in front', async () => {
  const fg = { hwnd: 5, pid: 77, process: 'Safari', title: 'Homework' };
  const g = new GuideSession({ probe: null, front: async () => fg, selfPid: 1, log: () => {} });
  assert.equal(await g.foreground(), fg);
  const bare = new GuideSession({ probe: null, selfPid: 1, log: () => {} });
  assert.equal(await bare.foreground(), null);
  const snap = createSnapshotter({ probe: () => null, front: async () => fg, capture: async () => ({ dataUrl: 'data:,' }) });
  snap.kick('test');
  assert.equal((await snap.take()).fg, fg);
});

test('pictures left by a crash go at the next start, and nothing else does', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'eyes-'));
  for (const f of ['ocr-1766600000000-ab12c.jpg', 'ocr-1766600000001-zz9.png', 'keep.jpg', 'ocr-notes.jpg']) fs.writeFileSync(path.join(dir, f), 'x');
  assert.equal(await sweep(dir), 2);
  assert.deepEqual(fs.readdirSync(dir).sort(), ['keep.jpg', 'ocr-notes.jpg']);
  assert.equal(await sweep(path.join(dir, 'none')), 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the helper can only read: no clicks, no keys, no Accessibility, no network', () => {
  const code = SWIFT.replace(/\/\/.*$/gm, '');
  for (const no of [/\.post\(/, /CGEvent\(/, /AXUIElement/, /AXIsProcessTrusted/, /tapCreate/, /URLSession/, /keyDown|keyState|keyUp/, /NSPasteboard/, /\.write\(to/]) assert.doesNotMatch(code, no);
  const ops = [...code.matchAll(/case "([a-z.]+)":/g)].map((m) => m[1]).sort();
  assert.deepEqual(ops, ['fg', 'ocr', 'ocr.warm', 'ping', 'watch.start', 'watch.stop']);
});

test('Off, Pause and Quit end the helper, Stop ends the watching, and nothing starts it while off', () => {
  assert.match(INDEX, /function startEyes\(\) \{\n {2}if \(!IS_MAC \|\| !isOn\(\)\) return;/);
  assert.match(INDEX, /function stopProbe\(\) \{ if \(eyes\) eyes\.stop\(\);/);
  const off = INDEX.slice(INDEX.indexOf('function disableCompanion()'), INDEX.indexOf('function enableCompanion()'));
  assert.match(off, /stopEverything\('off'\)/); assert.match(off, /stopProbe\(\);/);
  assert.match(INDEX, /function assignmentOff\(quiet\) \{[\s\S]{0,700}if \(eyes\) eyes\.unwatch\(\);/);
  assert.match(INDEX, /function eyesReady\(\) \{ return Boolean\(eyes && eyes\.available && isOn\(\)\); \}/);
  const find = INDEX.slice(INDEX.indexOf('async function findOnScreen('), INDEX.indexOf('function drawFakeBrain('));
  assert.match(find, /if \(seq !== stopSeq \|\| !isOn\(\)\) return true;/);
  // Electron's own point conversion does not exist on a Mac.
  assert.doesNotMatch(INDEX, /screen\.(?:dipToScreenPoint|screenToDipPoint)\(/);
});

test('the build compiles, tests, signs and ships the helper', () => {
  const wf = read('.github/workflows/build-mac.yml');
  assert.match(wf, /swiftc -O -swift-version 5 -target arm64-apple-macos12\.0 companion\/src\/mac\/nus-eyes\/main\.swift -o vendor\/eyes-mac\/nus-eyes/);
  assert.match(wf, /NUS_EYES_REQUIRED: '1'/);
  assert.match(read('electron-builder.companion.config.js'), /\{ from: 'vendor\/eyes-mac', to: 'eyes', filter: \['nus-eyes'\] \}/);
});
