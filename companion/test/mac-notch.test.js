'use strict';
// Island in the notch (Mac). Notch mode is its own setting, on by default since 2026-12-01;
// island.test.js stays untouched.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.resolve(__dirname, '../..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const { parse, readNotches, OSASCRIPT, SCRIPT } = require('../src/mac-notch');

// What osascript printed on a MacBook Air on 2026-12-01: 1920 x 1243 points, the notch 208 x 37.5 at x 856.
const MACBOOK = '[{"id":1,"x":0,"w":1920,"top":37.5,"lx":0,"lw":856,"rx":1064,"rw":856}]';

test('the notch is the gap between the two top strips, as tall as the safe area', () => {
  assert.deepEqual([...parse(MACBOOK)], [[1, { x: 856, w: 208, h: 37.5 }]]);
  assert.deepEqual([...parse(MACBOOK + '\n')], [[1, { x: 856, w: 208, h: 37.5 }]], 'osascript ends its answer with a newline');
});

test('a display with no notch, or nonsense, reads as no notch', () => {
  assert.deepEqual([...parse('[{"id":2,"x":1920,"w":2560,"top":0,"lx":0,"lw":0,"rx":0,"rw":0}]')], [[2, null]], 'an external display');
  assert.deepEqual([...parse('[{"id":3,"x":0,"w":1512,"top":32,"lx":0,"lw":800,"rx":700,"rw":812}]')], [[3, null]], 'strips that overlap');
  assert.deepEqual([...parse('[{"id":4,"x":0,"w":1512,"top":300,"lx":0,"lw":600,"rx":900,"rw":612}]')], [[4, null]], 'a band far too tall to be a notch');
  assert.deepEqual([...parse('[{"id":6,"x":0,"w":1512}]')], [[6, null]], 'an older macOS without the fields');
  assert.equal(parse('not json').size, 0);
  assert.equal(parse('{"id":1}').size, 0);
  assert.equal(parse('').size, 0);
  assert.equal(parse('[{"x":0},{"id":-1}]').size, 0, 'rows without a real display id are skipped');
});

test('a second display measures its notch from its own left edge', () => {
  const two = MACBOOK.slice(0, -1) + ',{"id":5,"x":-1512,"w":1512,"top":32,"lx":-1512,"lw":664,"rx":-664,"rw":664}]';
  const m = parse(two);
  assert.deepEqual(m.get(1), { x: 856, w: 208, h: 37.5 });
  assert.deepEqual(m.get(5), { x: 664, w: 184, h: 32 });
});

test('read through osascript\'s JavaScript bridge; a failure is no notch, never a throw', async () => {
  let call = null;
  const ok = await readNotches({ exec: (cmd, args, opts, cb) => { call = { cmd, args, opts }; cb(null, MACBOOK + '\n'); } });
  assert.equal(call.cmd, '/usr/bin/osascript');
  assert.equal(OSASCRIPT, '/usr/bin/osascript', 'the system copy, nothing shipped in the app');
  assert.deepEqual(call.args.slice(0, 3), ['-l', 'JavaScript', '-e']);
  assert.equal(call.args[3], SCRIPT);
  assert.ok(call.opts.timeout > 0, 'a hung read gives up');
  assert.deepEqual([...ok], [[1, { x: 856, w: 208, h: 37.5 }]]);
  assert.equal((await readNotches({ exec: (c, a, o, cb) => cb(new Error('osascript failed'), '') })).size, 0);
  assert.equal((await readNotches({ exec: () => { throw new Error('spawn failed'); } })).size, 0);
  for (const name of ['safeAreaInsets', 'auxiliaryTopLeftArea', 'auxiliaryTopRightArea', 'NSScreenNumber']) assert.ok(SCRIPT.includes(name), name);
});

test('notch mode is its own setting, on by default, and needs island mode, a Mac and a notch', () => {
  const store = read('companion/src/store.js');
  assert.match(store, /knotIsland: false,\n[\s\S]*?knotNotch: true,\n\s*knotNotchRest: 'knot',/, 'island mode stays off by default; turned on, on a Mac with a notch, it goes into the notch ("Yes, notch by default", 2026-12-01)');
  const main = read('companion/index.js');
  assert.match(main, /function notchOn\(\) \{ const e = process\.env\.NUS_NOTCH; if \(e === '1' \|\| e === '0'\) return e === '1'; return store\.getSettings\(\)\.knotNotch !== false; \}/, 'on unless switched off');
  assert.match(main, /function notchRest\(\) \{ const r = process\.env\.NUS_NOTCH_REST \|\| store\.getSettings\(\)\.knotNotchRest; return r === 'none' \? 'none' : 'knot'; \}/);
  assert.match(main, /function notchFor\(display\) \{ return IS_MAC && display \? notches\.get\(display\.id\) \|\| null : null; \}/);
  assert.match(main, /function notchActive\(display = knotDisplay\(\)\) \{ return IS_MAC && islandOn\(\) && notchOn\(\) && !!notchFor\(display\); \}/);
  assert.match(main, /notchRead = require\('\.\/src\/mac-notch'\)\.readNotches\(\)/, 'read on a Mac only, at start and after display changes');
  assert.match(main, /if \(IS_MAC && !notchWatch\) \{/);
});

test('in the notch the overlay takes the whole display; anywhere else nothing changes', () => {
  const main = read('companion/index.js');
  const at = main.indexOf('function overlayBounds()');
  const ob = main.slice(at, main.indexOf('\n}', at));
  assert.match(ob, /if \(notchActive\(display\)\) return display\.bounds;\n  return process\.platform === 'win32' \? overlayArea\(display\) : display\.workArea;/);
  assert.match(main, /\.\.\.\(IS_MAC \? \{ enableLargerThanScreen: true \} : \{\}\),/, 'macOS keeps a frameless window under the menu bar without it (measured on a MacBook Air)');
  assert.match(main, /\.\.\.\(process\.platform === 'win32' \? \{ type: 'toolbar' \} : \{\}\),/, 'Windows keeps its own window type');
  assert.match(main, /if \(!n \|\| !win \|\| win\.isDestroyed\(\)\) return \{ on: false \};/, 'the plain pill unless every condition holds');
  assert.match(main, /return \{ on: true, x: d\.bounds\.x \+ n\.x - b\.x, y: d\.bounds\.y - b\.y, w: n\.w, h: n\.h, rest: notchRest\(\), thread: notchThread\(\) \};/, 'window coordinates, from the window as it really is');
  assert.match(main, /function sendNotch\(\) \{ if \(IS_MAC\) send\('knot:notch', notchPayload\(\)\); \}/);
  assert.match(main, /try \{ win\.setBounds\(overlayBounds\(\)\); \} catch \(_\) \{[^\n]*\}\n\s*\/\/[^\n]*\n\s*sendNotch\(\);/, 'every rebound tells the pill where the notch now is');
  assert.match(read('companion/preload.js'), /'knot:island', 'knot:notch', 'notch:list'/, 'the renderer may hear it');
});

test('the tray offers it only on a Mac with a notch; on turns island mode on too, off keeps the plain pill', () => {
  const main = read('companion/index.js');
  assert.match(main, /\.\.\.\(IS_MAC && anyNotch\(\) \? \[\{ label: 'Island in the notch', type: 'checkbox', checked: islandOn\(\) && notchOn\(\), click: \(\) => applySettingsPatch\(islandOn\(\) && notchOn\(\) \? \{ knotNotch: false \} : \{ knotNotch: true, knotIsland: true \}\) \}\] : \[\]\),/);
  assert.match(main, /label: 'Show Pip at rest', type: 'checkbox', checked: notchRest\(\) === 'knot', click: \(\) => applySettingsPatch\(\{ knotNotchRest: notchRest\(\) === 'knot' \? 'none' : 'knot' \}\)/, 'both rest looks, to pick on the real screen');
  assert.match(main, /if \(IS_MAC && \(touched\('knotNotch'\) \|\| touched\('knotNotchRest'\) \|\| touched\('knotNotchThread'\) \|\| \(touched\('knotIsland'\) && notchOn\(\)\)\)\) \{ reboundOverlay\(\); updateTrayMenu\(\); \}\n\s*if \(Object\.prototype\.hasOwnProperty\.call\(patch, 'knotIsland'\)\)/, 'the pill knows the notch before the island switch docks Pip');
});

test('nothing black beside the notch at rest; the words hang below it, as wide as the notch and its shoulders', () => {
  const r = read('companion/renderer/renderer.js'), css = read('companion/renderer/styles.css'), spec = read('companion/renderer/knot-spec.js');
  assert.match(spec, /notch: \{ shoulder: 48, radius: 18, ear: 6, hoverMs: 120, hoverSpeed: 900, leaveMs: 500, panel: 400, threadAfterMs: 20000, threadFirstMs: 3000, threadOutMs: 1700, threadBackMs: 950 \}/);
  assert.match(spec, /pixel black on an LCD is lit from behind and never matches the hardware/, 'why, where the numbers live');
  assert.match(r, /const NOTCH = KSPEC\.character\.notch;/);
  assert.match(r, /function notchKnotX\(width\) \{ return Math\.round\(notchGeo\.cx \+ width \/ 2\) - ISLAND\.pad - ISLAND\.h \/ 2; \}/, 'Pip sits just right of the notch, centred on it');
  assert.match(r, /if \(notchGeo\) return \{ x: notchKnotX\(width\), y: Math\.round\(notchGeo\.y \+ notchGeo\.h \/ 2\) \};/, 'on the menu bar, level with the notch');
  assert.match(r, /function dockKnot\(opts = \{\}\) \{\s*if \(notchLoose\) return;[^\n]*\n\s*const at = islandDock\(islWidth\), off = [^\n]*\n\s*applyKnotPos\(\{ x: at\.x \+ off\.x, y: at\.y \+ off\.y \}, \{ dock: true, silent: !!opts\.silent \}\);/, 'out showing something, it is not pulled back');
  assert.match(r, /if \(notchGeo && islandOn\) return islandEl\.classList\.contains\('live'\) \? notchLiveW\(\) : notchRestW\(\);/, 'a fixed width: the words wrap below instead of pushing sideways');
  assert.match(r, /function notchRestW\(\) \{ return notchGeo\.rest === 'none' \? Math\.round\(notchGeo\.w\) : notchLiveW\(\); \}/, 'nothing at rest: Pip waits behind the hardware');
  assert.match(r, /const dock = islandDock\(notchGeo \? notchRestW\(\) : ISLAND\.idle\);/, 'the tour flies Pip to the right dock');
  assert.match(r, /nus\.on\('knot:notch', setNotch\);/);
  assert.match(r, /document\.body\.classList\.toggle\('notch', !!n\);/);
  assert.match(css, /body\.island\.notch #island \{\s*top: calc\(var\(--notch-top, 0px\) \+ var\(--notch-h\)\); left: var\(--notch-cx, 50%\); min-height: 40px;/, 'hung from the notch\'s bottom edge, below the menu bar');
  assert.match(css, /body\.island\.notch #island:not\(\.live\), body\.island\.notch\.notch-open #island \{ display: none; \}/, 'at rest nothing black is drawn');
  assert.match(css, /body\.island\.notch #island::before \{ left: calc\(-1 \* var\(--notch-ear\)\); background: radial-gradient\(circle at 0 100%, transparent/, 'its top corners curve outward into the menu bar\'s edge');
  assert.match(css, /body\.island\.notch #island \.isl-slot \{ display: none; \}/, 'Pip stays beside the notch, not in the row of words');
});

test('a hover on the notch opens the panel: the ask line first, then today\'s list', () => {
  const r = read('companion/renderer/renderer.js'), css = read('companion/renderer/styles.css'), main = read('companion/index.js');
  const html = r.match(/notchPanelEl\.innerHTML = '([^']+)'/)[1];
  assert.ok(html.indexOf('np-ask') < html.indexOf('np-rows'), 'the ask line first (ruling 3), the list under it');
  assert.match(r, /dwellMs: NOTCH\.hoverMs,\s*leaveMs: NOTCH\.leaveMs,/, 'opens after a short rest on the notch, folds after leaving');
  assert.match(r, /const onNotch = !handsMoving && overNotchZone\(x, y\) && \(notchPanelOpen \|\| speed < NOTCH\.hoverSpeed\);/, 'never for a pointer passing through to a menu');
  assert.match(r, /holds: \(\) => document\.hasFocus\(\) && \(!!npAsk\.value\.trim\(\) \|\| document\.activeElement === npAsk\),/, 'a half-typed ask holds it open, only while this window has the keys (review, 2026-12-01)');
  assert.match(r, /window\.addEventListener\('blur', \(\) => \{ if \(notchPanelOpen\) closeNotchPanel\(true, true\); \}\);/, 'another app taking the keys folds it, the draft kept, so it never sits over that app');
  assert.match(r, /if \(!keepDraft\) npAsk\.value = '';/);
  assert.match(r, /notchPanelEl\.addEventListener\('animationend', reportNotchPanelRect\);/, 'the screenshot mask is measured again once the panel has opened');
  assert.match(r, /if \(notchGeo\) notchPointer\(x, y, handsMoving\);/, 'main\'s cursor read reaches it');
  assert.match(r, /document\.addEventListener\('mousemove', \(e\) => \{ if \(notchGeo\) notchPointer\(e\.clientX, e\.clientY, false\); \}\);/, 'and the window\'s own pointer events (both seen in the notch strip)');
  const open = r.slice(r.indexOf('function openNotchPanel()'), r.indexOf('function closeNotchPanel('));
  assert.doesNotMatch(open, /focus\(\)|setIgnoreSafe\(false\)/, 'a hover never takes the keys from the app in front');
  assert.match(r, /function notchPanelClick\(\) \{[\s\S]*?setIgnoreSafe\(false\);\s*npAsk\.focus\(\);/, 'a click does');
  assert.match(r, /if \(islandOn && notchGeo && !notchLoose && !guideActive\(\) && notchPanelClick\(\)\) return;/, 'a click on Pip opens it at the ask line');
  assert.match(r, /if \(nus\.guideAsk\) nus\.guideAsk\(\{ text: text\.slice\(0, 500\), source: 'typed' \}\);/, 'Enter asks, as the ask line does');
  assert.match(r, /if \(e\.key === 'Escape'\) \{ e\.preventDefault\(\); closeNotchPanel\(true\); return; \}/);
  const render = r.slice(r.indexOf('function renderNotchPanel()'), r.indexOf("nus.on('notch:list'"));
  assert.doesNotMatch(render, /innerHTML/, 'the list goes in as text: it is in the person\'s own words');
  assert.match(r, /nus\.assignmentPainted\(\{ panel: r && r\.width \?/, 'masked out of what the model reads, like the pill');
  assert.match(r, /el\.closest\('#knot-shell, [^']*#notch-panel'\) \|\| overPillAt\(cssX, cssY\)/, 'it takes the mouse');
  assert.match(main, /if \(p && p\.action === 'notch-list' && IS_MAC\) \{ send\('notch:list', notchListPayload\(\)\); return; \}/);
  assert.match(main, /try \{ rows = listRows\(\); \}/, 'the morning list\'s own rows, nothing made up');
  assert.match(css, /#notch-panel \{\s*position: fixed; z-index: 6; top: calc\(var\(--notch-top, 0px\) \+ var\(--notch-h, 38px\)\);/, 'hung from the notch');
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\s*#notch-panel \{ animation: none; \}/);
});

test('asked where something is, Pip leaves the notch at its own size, shows it, and flies home', () => {
  const r = read('companion/renderer/renderer.js');
  const target = r.slice(r.indexOf('function onGuideTarget(p)'), r.indexOf("nus.on('guide:update'"));
  const notchAt = target.indexOf('notchFly(spotBeside(rect), { lasso: rect, region });');
  assert.ok(notchAt > 0 && notchAt < target.indexOf('if (!silent && !islandOn && !dragging'), 'ahead of the plain pill, which keeps the thread');
  assert.match(target, /if \(!silent && islandOn && notchGeo && !dragging && knotPos && knot3d && !perchWorthy\(rect, frame\)\) \{/, 'Hands and whole windows keep the thread from the notch');
  assert.match(r, /if \(!notchLoose\) \{ notchLoose = true; document\.body\.classList\.add\('notch-loose'\); closeNotchPanel\(true\); notchThreadSync\(false\); setLooseSize\(true\); \}/);
  assert.match(r, /orb\.style\.setProperty\('--knot-scale', String\(on \? \(KNOT_SCALES\[lastKnotSize\] \|\| 1\) : ISLAND\.scale\)\);/, 'its own size out, small again at home');
  assert.match(r, /function endGuide\(after\) \{\s*setGuideState\(null\);\s*clearCircle\(\); lastTargetRect = null;\s*\/\/[^\n]*\n\s*if \(notchLoose\) \{ notchHome\(after\); return; \}/, 'home when the guide ends');
  assert.match(r, /if \(!notchFly\(islandDock\(notchLiveW\(\)\), \{ exact: true, onDone: done \}\)\) done\(\);/);
  assert.match(r, /if \(notchLoose\) \{ requestAnimationFrame\(step\); return; \}/, 'the pill\'s own move leaves the flying Pip be');
  assert.match(r, /if \(!on\) \{ notchLoose = false; document\.body\.classList\.remove\('notch-loose'\); closeNotchPanel\(true\); notchThreadIn\(\); \}/, 'island off: nothing is left out');
});

test('the thread round the notch: on by default in notch mode, one motion each way, one timer at rest', () => {
  const r = read('companion/renderer/renderer.js'), css = read('companion/renderer/styles.css'), main = read('companion/index.js'), store = read('companion/src/store.js');
  assert.match(store, /knotNotchThread: true,/, 'on by default in notch mode (2026-12-01)');
  assert.match(main, /function notchThread\(\) \{ const e = process\.env\.NUS_NOTCH_THREAD; if \(e === '1' \|\| e === '0'\) return e === '1'; return store\.getSettings\(\)\.knotNotchThread !== false; \}/, 'on unless switched off');
  assert.match(main, /label: 'Thread round the notch at rest', type: 'checkbox', checked: notchThread\(\)/, 'still a switch');
  assert.match(r, /notchThreadTimer = setTimeout\(notchThreadShow, notchThreadFirst \? NOTCH\.threadFirstMs : NOTCH\.threadAfterMs\);/, 'one timer while it rests');
  assert.match(r, /if \(n && n\.thread && !\(notchGeo && notchGeo\.thread\)\) notchThreadFirst = true;/, 'the first showing comes soon after the switch goes on');
  assert.match(r, /if \(!notchThreadOut && !notchThreadTimer\) notchThreadTimer = /, 'a busy pill does not keep restarting the wait');
  assert.match(r, /function notchThreadWanted\(\) \{ return !!\(notchGeo && notchGeo\.thread && islandOn && !notchLoose && !notchPanelOpen && !dragging && !islandEl\.classList\.contains\('live'\) && !guideActive\(\)\); \}/, 'only at rest');
  assert.match(r, /if \(notchThreadOut && x >= 0 && y <= notchGeo\.y \+ notchGeo\.h \+ 60/, 'the pointer coming near ties it back');
  assert.match(r, /const x0 = g\.x - o, x1 = g\.x \+ g\.w \+ o, y0 = g\.y, y1 = g\.y \+ g\.h \+ o;/, 'just outside the hardware');
  assert.match(css, /body\.notch-threaded #notch-thread path \{ stroke-dashoffset: 0;/);
  assert.match(css, /body\.island\.notch\.notch-threaded #knot-canvas \{ opacity: 0;/, 'Pip becomes the thread');
  assert.match(r, /function notchThreadPhase\(cls, ms\) \{[\s\S]*?if \(reducedMotion\(\)\) return;/, 'reduced motion: it simply shows');
  assert.match(r, /notchThreadPhase\('notch-unravel', NOTCH\.threadOutMs\);/);
  assert.match(r, /notchThreadPhase\('notch-retie', NOTCH\.threadBackMs\);/);
  assert.match(r, /threadBead\.style\.offsetPath = "path\('" \+ d \+ "'\)";/, 'the bead rides the thread\'s own path');
  assert.match(css, /body\.notch-unravel #knot-canvas \{ animation: nt-knot-out /, 'going out, Pip twists and shrinks into its loose end');
  assert.match(css, /body\.notch-unravel #notch-thread path \{ animation: nt-draw /);
  assert.match(css, /body\.notch-retie #knot-canvas \{ animation: nt-knot-in 560ms 380ms cubic-bezier\(\.3,1\.5,\.55,1\) both; \}/, 'coming back, it springs into shape once the thread is in');
  assert.match(css, /@keyframes nt-bead-out \{ 0% \{ offset-distance: 0%;/);
  assert.match(css, /stroke-dasharray: 100 102; stroke-dashoffset: 100; visibility: hidden; \}/, 'no speck at the far end at rest (a round cap draws even a zero-length dash)');
  assert.match(css, /body\.notch-retie #knot-canvas, body\.notch-retie #notch-thread path, body\.notch-retie #notch-bead \{ animation: none; \}/);
});

test('the plain pill and the free Pip are as they were', () => {
  const css = read('companion/renderer/styles.css'), r = read('companion/renderer/renderer.js');
  assert.match(css, /#island \{\s*position: fixed; top: 8px;/);
  assert.match(r, /return \{ x: islandKnotX\(width\), y: ISLAND\.top \+ ISLAND\.h \/ 2 \};/, 'without a notch the dock is where it always was');
  const notchRules = css.replace(/\/\*[\s\S]*?\*\//g, '').split('}').filter((rule) => rule.includes('--notch-'));
  assert.ok(notchRules.length >= 4);
  const scoped = (sel) => /^(body\.island\.notch|#notch-panel|#notch-thread)/.test(sel.trim());
  for (const rule of notchRules) assert.ok(rule.split('{')[0].replace(/^[^#b]*@media[^{]*\{/, '').split(',').every(scoped), 'every notch rule is scoped to the notch: ' + rule.split('{')[0].trim());
  assert.match(css, /#notch-thread \{[^}]*display: none; \}\s*body\.island\.notch #notch-thread \{ display: block; \}/, 'the thread exists only in the notch');
  assert.match(r, /notchPanelEl\.hidden = true;/, 'the panel starts hidden');
  assert.doesNotMatch(r, /notch[^\n]*\beyes?\b/i, 'no eyes on Pip, ever');
});

test('asked in words, the notch\'s switches answer on a Mac with a notch; elsewhere "notch" is island mode, as before', () => {
  const main = read('companion/index.js');
  const src = main.slice(main.indexOf('const VOICE_SETTINGS = ['), main.indexOf('function routeUtteranceSlow('));
  const load = (mac, notch) => { const ctx = { IS_MAC: mac, anyNotch: () => notch }; vm.runInNewContext(src, ctx); return (s) => JSON.parse(JSON.stringify(ctx.settingByVoice(s))); };
  const mac = load(true, true);
  assert.deepEqual(mac('turn on thread around the notch'), { key: 'knotNotchThread', on: true, label: 'The thread round the notch', patch: { knotNotchThread: true, knotNotch: true, knotIsland: true } }, 'what a tester typed on 2026-12-01');
  assert.deepEqual(mac('turn off the thread around the notch').patch, { knotNotchThread: false }, 'off is only off');
  assert.deepEqual(mac('turn on notch mode').patch, { knotNotch: true, knotIsland: true });
  assert.equal(mac('put the island in the notch on').key, 'knotNotch');
  assert.equal(mac('turn on island mode').key, 'knotIsland', 'island mode is still island mode');
  assert.equal(load(true, false)('turn on thread around the notch').key, 'knotIsland', 'a Mac with no notch: as before');
  assert.equal(load(false, false)('turn on thread around the notch').key, 'knotIsland', 'Windows: as before');
  assert.match(main, /applySettingsPatch\(sv\.patch \|\| \{ \[sv\.key\]: sv\.on \}\);/);
});

test('the docked Pip takes clicks only where it is drawn, never beside the notch or below the menu bar (review, 2026-12-01)', () => {
  const r = read('companion/renderer/renderer.js'), css = read('companion/renderer/styles.css');
  assert.match(css, /body\.island\.notch:not\(\.notch-loose\) #orb \{ clip-path: circle\(17px at 50% 50%\); \}/, 'docked: the drawn Pip, not its 72 px box');
  assert.match(css, /body\.island\.notch\.notch-threaded #orb \{ pointer-events: none; \}/, 'the thread out: no clicks at all');
  assert.match(r, /notchLoose = true; document\.body\.classList\.add\('notch-loose'\);/, 'out pointing: its own size again');
  assert.match(r, /setTimeout\(\(\) => \{ if \(!notchLoose\) document\.body\.classList\.remove\('notch-loose'\); \}, 340\);/, 'small again only once it has shrunk');
  assert.match(r, /if \(!on\) \{ notchLoose = false; document\.body\.classList\.remove\('notch-loose'\);/);
  assert.match(r, /let fired = false;\s*const done = \(\) => \{ if \(fired\) return; fired = true; notchLooseEnd\(\); if \(after\) after\(\); \};/, 'home once, even when travelTo both calls onDone and returns false');
});


test('the words get out of the way of what Pip shows, and go back after (a MacBook, 2026-12-25)', () => {
  const { stepAside } = require(path.join(root, 'companion/renderer/pill.js'));
  const words = { x: 715, y: 33, w: 281, h: 40 }, view = { w: 1710, h: 1000 };
  const hits = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
  const keep = { x: 650, y: 36, w: 336, h: 124 };   // the button at 672-798 by 61-107, its ring, and Pip on its right
  const off = stepAside(words, keep, view, 10);
  assert.deepEqual(off, { x: 281, y: 0 }, 'along the menu bar, to the nearer clear side');
  assert.ok(!hits({ x: words.x + off.x, y: words.y + off.y, w: words.w, h: words.h }, keep));
  assert.deepEqual(stepAside(words, { x: 300, y: 400, w: 90, h: 40 }, view, 10), { x: 0, y: 0 }, 'not in the way: it stays');
  assert.deepEqual(stepAside(words, { x: 40, y: 40, w: 1630, h: 60 }, view, 10), { x: 0, y: 77 }, 'no room at either side: below');
  assert.deepEqual(stepAside(words, { x: 0, y: 0, w: 1710, h: 1000 }, view, 10), { x: 0, y: 0 }, 'nowhere to go');
  const r = read('companion/renderer/renderer.js');
  assert.match(r, /setIslandClear\(rect, clampPos\(spotBeside\(rect\)\)\);\n\s+notchFly\(/, 'Pip and the arrow count too');
  assert.match(r, /function notchHome\(after\) \{\n\s+setIslandClear\(null\);/, 'back when the guide ends');
});
