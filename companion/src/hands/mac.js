'use strict';
// Hands on a Mac (the beta, 2026-11-17): what the Windows build gets from hands.ps1 and the probe,
// the Mac gets from one small Swift helper (companion/src/mac/nus-hands/main.swift), plus the parts
// that are plain Node here: the app list, launching, file search, and the Accessibility card.
//
// Slice 1 and 2 of ventures/nus/conditor/mac-beta/HANDS-ON-MAC-ESTIMATE.md: Hands clicks by the
// screenshot's x and y and by the controls the Accessibility API lists, opens apps and sites, and types.
//
// Coordinates. The agent works in the screenshot's pixels on the display's origin (what
// screen-points.js calls screen space, the Windows probe's physical pixels). The helper works in
// macOS points (CGEvent and Accessibility). createMacHands converts on the way out and back, so
// the agent and actions.js stay the same on both computers.
//
// Every function takes its dependencies (fs, spawn, execFile, the helper) so the tests run on Windows.
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const HELPER = 'nus-hands';
// System Settings > Privacy & Security > Accessibility.
const ACCESS_URL = 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility';

// The helper in the app (Resources/hands/nus-hands) or, from a source checkout, vendor/hands-mac.
// Pip's eyes (src/eyes/mac.js) is a second helper, found the same way under its own names.
function helperPath({ resourcesPath, appRoot, fsImpl = fs, name = HELPER, folder = 'hands', vendor = 'hands-mac' } = {}) {
  const candidates = [];
  if (resourcesPath) candidates.push(path.join(resourcesPath, folder, name));
  if (appRoot) candidates.push(path.join(appRoot, 'vendor', vendor, name));
  for (const p of candidates) { try { if (fsImpl.existsSync(p)) return p; } catch (_) { /* next */ } }
  return null;
}

// A downloaded app's files carry the quarantine flag, and macOS may refuse to start a flagged,
// unnotarized helper even after the person allowed the app. As with whisper (src/whisper-server.js
// runnableCopy), the helper runs from a copy in the app's own data folder, which carries no flag.
// macOS still counts it as Nus Companion's (it is started by the app), for Accessibility too.
function runnableHelper(bin, userData, { platform = process.platform, fsImpl = fs, log = () => {}, name = HELPER } = {}) {
  if (platform !== 'darwin' || !bin || !userData) return bin;
  try {
    const st = fsImpl.statSync(bin);
    const stamp = crypto.createHash('sha1').update(name + '-' + st.size + '-' + Math.round(Number(st.mtimeMs) || 0)).digest('hex').slice(0, 12);
    const dir = path.join(userData, 'hands-bin', stamp);
    const to = path.join(dir, name);
    if (fsImpl.existsSync(to) && fsImpl.statSync(to).size === st.size) return to;
    fsImpl.mkdirSync(dir, { recursive: true });
    fsImpl.copyFileSync(bin, to + '.part');
    fsImpl.chmodSync(to + '.part', 0o755);
    fsImpl.renameSync(to + '.part', to);
    log('copied the ' + name + ' helper to the data folder');
    return to;
  } catch (e) {
    log('could not copy the ' + name + ' helper, running it from the app: ' + (e && e.message));
    return bin;
  }
}

// -------- coordinates --------
// points: { screenToDip(pt), dipToScreen(pt) } from screen-points.js.
function rectToScreen(points, r) {
  if (!r || !points) return r;
  const a = points.dipToScreen({ x: r.x, y: r.y });
  const b = points.dipToScreen({ x: r.x + r.w, y: r.y + r.h });
  return { x: a.x, y: a.y, w: Math.max(1, b.x - a.x), h: Math.max(1, b.y - a.y) };
}
function pointToMac(points, x, y) {
  const p = points.screenToDip({ x: Number(x), y: Number(y) });
  return { x: p.x, y: p.y };
}

// -------- keys --------
const VK_CTRL = 0x11, VK_SHIFT = 0x10, VK_ALT = 0x12, VK_CMD = 0x5B;
// The Hands prompt and the agent's own select-all were written for Windows: Ctrl with a letter,
// a digit, Enter or punctuation means Command on a Mac (Ctrl+N in TextEdit moves the caret down a
// line; Command+N is the new document that was meant). Ctrl with Tab or an arrow keeps Ctrl.
const COMMAND_KEYS = new Set([0x0D, 0xBB, 0xBD, 0xBC, 0xBE, 0xBF, 0xDB, 0xDD]);
function commandish(k) { return (k >= 0x41 && k <= 0x5A) || (k >= 0x30 && k <= 0x39) || COMMAND_KEYS.has(k); }
function macChord(keys) {
  const vks = (Array.isArray(keys) ? keys : []).map(Number);
  if (!vks.includes(VK_CTRL) || vks.includes(VK_CMD)) return vks;
  const rest = vks.filter((k) => k !== VK_CTRL && k !== VK_SHIFT && k !== VK_ALT);
  if (!rest.length || !rest.every(commandish)) return vks;
  return vks.map((k) => (k === VK_CTRL ? VK_CMD : k));
}

// -------- what the Accessibility API calls a control, in the Windows words the rest of Hands knows --------
const ROLE_TYPES = {
  AXButton: 'button', AXMenuButton: 'button', AXPopUpButton: 'button', AXDisclosureTriangle: 'button',
  AXTextField: 'edit', AXSearchField: 'edit', AXTextArea: 'document', AXWebArea: 'document',
  AXSecureTextField: 'password', AXComboBox: 'combobox',
  AXMenuItem: 'menu item', AXMenuBarItem: 'menu bar', AXMenu: 'menu', AXMenuBar: 'menu bar',
  AXLink: 'hyperlink', AXCheckBox: 'check box', AXRadioButton: 'radio button', AXTab: 'tab item',
  AXStaticText: 'text', AXImage: 'image', AXGroup: 'group', AXRow: 'list item', AXCell: 'list item',
  AXSlider: 'slider', AXScrollBar: 'scroll bar', AXToolbar: 'tool bar', AXWindow: 'window', AXSplitter: 'separator',
  AXList: 'list', AXTable: 'table', AXOutline: 'tree', AXIncrementor: 'spinner',
};
function roleType(role, subrole) {
  if (subrole === 'AXSecureTextField') return 'password';
  if (subrole === 'AXTabButton') return 'tab item';
  if (subrole === 'AXSearchField') return 'edit';
  return ROLE_TYPES[role] || String(role || '').replace(/^AX/, '').toLowerCase();
}
function axToElement(el) {
  if (!el || typeof el !== 'object') return null;
  const isPassword = el.isPassword === true || el.subrole === 'AXSecureTextField' || el.role === 'AXSecureTextField';
  return { name: String(el.name || ''), type: roleType(el.role, el.subrole), isPassword, rect: el.rect || null, pid: el.pid };
}

// -------- the helper, as the agent and actions.js call it --------
// sidecar: createProbe({ exe }) started on the helper. Ops keep their Windows names; mouse
// coordinates go out in points and frames come back in screen pixels.
const POINT_OPS = new Set(['mouse.click', 'mouse.move', 'mouse.scroll', 'ax.frompoint']);
const MAC_OPS = new Set(['ping', 'fg', 'win.activate', 'mouse.click', 'mouse.move', 'mouse.scroll', 'mouse.drag', 'keys.press', 'keys.text', 'ax.focused', 'ax.frompoint', 'ax.list', 'ax.words', 'mouse.count', 'keys.media', 'win.snap']);
function outbound(points, op, params) {
  const q = Object.assign({}, params || {});
  if (POINT_OPS.has(op) && q.x != null && q.y != null) Object.assign(q, pointToMac(points, q.x, q.y));
  if (op === 'mouse.drag') {
    const a = pointToMac(points, q.x0, q.y0), b = pointToMac(points, q.x1, q.y1);
    Object.assign(q, { x0: a.x, y0: a.y, x1: b.x, y1: b.y });
  }
  if (op === 'keys.press') q.keys = macChord(q.keys);
  // Every caller names an app from the Mac's own app list, so only that app counts: "Notes" must
  // not bring GoodNotes forward when Notes is closed (review 2026-12-02).
  if (op === 'win.activate' && q.name && q.exact == null) q.exact = true;
  return q;
}
function inbound(points, op, r) {
  if (!r || typeof r !== 'object') return r;
  const out = Object.assign({}, r);
  if (out.rect) out.rect = rectToScreen(points, out.rect);
  if (out.under && out.under.rect) out.under = Object.assign({}, out.under, { rect: rectToScreen(points, out.under.rect) });
  if (out.element && out.element.rect) out.element = Object.assign({}, out.element, { rect: rectToScreen(points, out.element.rect) });
  for (const key of ['elements', 'containers']) if (Array.isArray(out[key])) out[key] = out[key].filter((e) => e && e.rect).map((e) => Object.assign({}, e, { rect: rectToScreen(points, e.rect) }));
  if (Array.isArray(out.words)) out.words = out.words.filter((w) => w && w.rect).map((w) => Object.assign({}, w, { rect: rectToScreen(points, w.rect) }));
  if (out.typing) out.typing = rectToScreen(points, out.typing);
  if (out.selection && out.selection.rect) out.selection = Object.assign({}, out.selection, { rect: rectToScreen(points, out.selection.rect) });
  // An app with no window on screen (TextEdit on its file sheet a moment before it draws) still
  // counts as the front app: its pid stands in for a window number.
  if (op === 'fg' && !out.hwnd && out.ok && out.pid) out.hwnd = 'pid:' + out.pid;
  return out;
}
function createMacHands({ sidecar, points }) {
  return {
    get available() { return Boolean(sidecar && sidecar.available); },
    start() { if (sidecar) sidecar.start(); },
    stop() { if (sidecar) sidecar.stop(); },
    status() { return sidecar ? sidecar.status() : { available: false }; },
    on(ev, cb) { return sidecar && sidecar.on ? sidecar.on(ev, cb) : () => {}; },
    request(op, params, ms) {
      // keys.slow (the Windows Notepad hello) and keys.chord (the focus guard) are not on a Mac:
      // the hello types into TextEdit through AppleScript, and the guard is not offered.
      if (!MAC_OPS.has(op)) return Promise.reject(new Error(op + ' is not on a Mac'));
      return Promise.resolve(sidecar.request(op, outbound(points, op, params), ms)).then((r) => inbound(points, op, r));
    },
  };
}
// What actions.js and the guide call `probe` (reads only): the front window, the field with focus,
// the control under a point and the list of controls, from the same helper.
// selfPid: Just Click's own windows are never read.
const LIST_MAX = 150, LIST_BUDGET_MS = 900;
function listed(el) {
  const e = axToElement(el);
  return Object.assign(e, { id: el.id, automationId: String(el.automationId || '') }, el.state ? { state: String(el.state) } : {});
}
// The control a saved step or a label names: the same scores as the Windows helper (100 the name,
// 80 begins with it, 60 holds it), a matching kind breaking a tie.
function findByName(elements, name, type) {
  const norm = (s) => String(s || '').toLowerCase().replace(/[…]|\.\.\.$/g, '').replace(/\s+/g, ' ').trim();
  const want = norm(name);
  let best = null, score = 0;
  if (!want) return { element: null, score };
  for (const e of elements) {
    const n = norm(e.name);
    const s = !n ? 0 : n === want ? 100 : n.startsWith(want) ? 80 : n.includes(want) ? 60 : 0;
    if (s && (s > score || (s === score && type && e.type === type && best.type !== type))) { best = e; score = s; }
  }
  return { element: best, score };
}
function createMacProbe(hands, { selfPid = -1 } = {}) {
  const list = async (params, ms) => {
    const p = params || {};
    const r = await hands.request('ax.list', { pid: p.pid, selfPid, max: p.max || LIST_MAX, budgetMs: Math.min(p.budgetMs || LIST_BUDGET_MS, LIST_BUDGET_MS) }, ms || 3000);
    if (!r || !r.ok) throw new Error((r && r.error) || 'the controls could not be read');
    return Object.assign({}, r, { elements: (r.elements || []).map(listed) });
  };
  return {
    get available() { return hands.available !== false; },
    async request(op, params, ms) {
      if (op === 'fg') return hands.request('fg', params, ms);
      if (op === 'uia.focused') return hands.request('ax.focused', {}, ms).then((r) => ({ element: axToElement(r && r.element) }));
      if (op === 'uia.frompoint') return hands.request('ax.frompoint', Object.assign({ x: params && params.x, y: params && params.y }, selfPid > 0 ? { ignorePid: selfPid } : {}), ms).then((r) => ({ element: axToElement(r && r.element) }));
      if (op === 'uia.list') return list(params, ms);
      if (op === 'words') return hands.request('ax.words', { pid: params && params.pid, selfPid, budgetMs: (params && params.budgetMs) || 700 }, ms || 2500);
      if (op === 'uia.find') { const r = await list(params, ms); return findByName(r.elements, params && params.name, params && params.type); }
      throw new Error(op + ' is not on a Mac yet');
    },
  };
}

// -------- apps --------
const APP_DIRS = ['/Applications', '/Applications/Utilities', '/System/Applications', '/System/Applications/Utilities'];
// Words people use for an app that its name does not carry ("open notepad" on a Mac is TextEdit).
const ALSO_CALLED = { TextEdit: 'notepad text editor', 'Google Chrome': 'chrome browser', Safari: 'browser', 'System Settings': 'settings preferences control panel', Finder: 'files file explorer' };
function listMacApps({ fsImpl = fs, home = '', dirs } = {}) {
  const roots = dirs || APP_DIRS.concat(home ? [path.posix.join(home, 'Applications')] : []);
  const seen = new Map();
  for (const dir of roots) {
    let names = [];
    try { names = fsImpl.readdirSync(dir); } catch (_) { continue; }
    for (const n of names) {
      if (!/\.app$/i.test(n) || n.startsWith('.')) continue;
      const name = n.replace(/\.app$/i, '');
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.set(key, { name, appId: path.posix.join(dir, n), describe: ALSO_CALLED[name] ? name + ' ' + ALSO_CALLED[name] : name });
    }
  }
  // Finder is not in /Applications but is always there.
  if (!seen.has('finder')) seen.set('finder', { name: 'Finder', appId: '/System/Library/CoreServices/Finder.app', describe: 'Finder ' + ALSO_CALLED.Finder });
  return Array.from(seen.values()).sort((a, b) => a.name.localeCompare(b.name));
}
// `open -a` starts the app or brings it to the front; the path is one argument, never a shell line.
function launchApp(appPath, { spawn = require('child_process').spawn, log = () => {} } = {}) {
  const child = spawn('open', ['-a', String(appPath)], { detached: true, stdio: 'ignore' });
  if (child && child.on) child.on('error', (e) => log('[hands] open failed: ' + e.message));
  if (child && child.unref) child.unref();
}
// A web address in a named browser: `open -a "Google Chrome" https://...`. Rejects when the
// browser is not installed (open exits 1), so the agent falls back to the default browser.
function createMacBrowserLaunch({ execFile }) {
  return function launchBrowser(browser, url) {
    return new Promise((resolve, reject) => {
      execFile('open', ['-a', browser.macApp || browser.label, String(url)], { timeout: 8000 }, (e) => (e ? reject(new Error(browser.label + ' is not installed')) : resolve(true)));
    });
  };
}

// -------- files --------
// The same search as Windows (name contains the words, Documents, Desktop and Downloads, four
// folders deep, newest first), in Node: there is no PowerShell on a Mac.
const WALK_LIMIT = 15000;
function createMacFileSearch({ homedir, fsImpl = fs, kinds, folders, clean }) {
  return async function searchFiles(query, { kind, max = 8 } = {}) {
    const q = clean(query).toLowerCase();
    if (!q) return [];
    const exts = kinds[String(kind || '').toLowerCase()] || null;
    const cap = Math.max(1, Math.min(50, Number(max) || 8));
    const hits = [];
    let seen = 0;
    const walk = (dir, depth) => {
      let entries = [];
      try { entries = fsImpl.readdirSync(dir, { withFileTypes: true }); } catch (_) { return; }
      for (const e of entries) {
        if (++seen > WALK_LIMIT) return;
        if (e.name.startsWith('.')) continue;
        const full = path.posix.join(dir, e.name);
        if (e.isDirectory()) { if (depth < 4 && !/\.(app|photoslibrary|bundle)$/i.test(e.name)) walk(full, depth + 1); continue; }
        if (!e.isFile() || !e.name.toLowerCase().includes(q)) continue;
        if (exts && !exts.includes(path.posix.extname(e.name).toLowerCase())) continue;
        let mtime = 0;
        try { mtime = fsImpl.statSync(full).mtimeMs; } catch (_) { continue; }
        hits.push({ path: full, name: e.name, folder: path.posix.basename(dir), mtime });
      }
    };
    for (const f of folders) walk(path.posix.join(homedir, f), 0);
    hits.sort((a, b) => b.mtime - a.mtime);
    return hits.slice(0, cap).map((h) => ({ path: h.path, name: h.name, folder: h.folder, when: new Date(h.mtime).toISOString().slice(0, 10) }));
  };
}

// -------- the Accessibility permission --------
// off: the Settings switch is off. no-helper: this build has no helper (its compile failed on the
// runner). needs-access: the switch is on but macOS has not given Nus Companion Accessibility.
// ready: Hands works.
function accessState({ setting, helper, trusted }) {
  if (!setting) return 'off';
  if (!helper) return 'no-helper';
  return trusted ? 'ready' : 'needs-access';
}
// The plain card by the Knot, asked only when the person turns Hands on (never at first start).
// With an ad-hoc signed app every new build is a new app to macOS, so a switch flipped for an
// earlier copy no longer counts. Turning it off and on does not help, so the card leads to the
// permissions card, whose Allow clears the old entry (companion/src/mac-perms.js).
const ACCESS_LINES = {
  title: 'Hands needs one more permission on a Mac',
  hint: 'Press Allow, then turn on Just Click in the list that opens. If it already looks on, that switch belongs to an older version, and Allow clears it.',
  again: 'I cannot click or type for you yet. To allow it, click my icon in the menu bar and choose Mac permissions.',
  noHelper: 'Hands is not in this Mac build yet.',
  ready: 'Hands is on. Ask me to do something in an app, like "open TextEdit and write my to-do list". Press Esc to stop me.',
  dictationTitle: 'Typing what you say needs one more permission on a Mac',
  keysTitle: 'Typing and pressing keys for you needs one more permission on a Mac',
};
// keys: asked by a quick command ("type hello", "new tab"), not by the Hands switch.
function accessCard(state, { keys = false, dictation = false } = {}) {
  if (state === 'needs-access') return { text: dictation ? ACCESS_LINES.dictationTitle : keys ? ACCESS_LINES.keysTitle : ACCESS_LINES.title, hint: ACCESS_LINES.hint, kicker: 'one more step', anchor: 'knot', task: 'hands', sessionId: 'hands-access', actions: [{ id: 'hands-access-open', label: 'Allow', primary: true }, { id: 'dismiss', label: 'Not now' }] };
  if (state === 'no-helper') return { text: ACCESS_LINES.noHelper, hint: '', anchor: 'knot', task: 'hands', sessionId: 'hands-access', actions: [{ id: 'dismiss', label: 'OK' }] };
  return null;
}

// -------- the quick commands (the reflex layer) on a Mac --------
// "type hello", "new tab", "close tab", "turn it up", "snap this left": on Windows the reflex
// executor (src/reflex/executor.js) sends Windows key chords to hands.ps1. On a Mac the same
// decisions arrive here as the same chords and leave as what a Mac does for them.
const VK_T = 0x54, VK_N = 0x4E, VK_W = 0x57, VK_TAB = 0x09, VK_LEFT = 0x25, VK_UP = 0x26, VK_RIGHT = 0x27, VK_DOWN = 0x28, VK_M = 0x4D;
const VK_PRTSC = 0x2C, VK_VOL_MUTE = 0xAD, VK_VOL_DOWN = 0xAE, VK_VOL_UP = 0xAF, VK_PLAY = 0xB3, VK_3 = 0x33;
// Apps where Command+T is "Show Fonts", not a new tab. There a new tab is a new document
// (Command+N), which macOS opens as a tab when the person's "Prefer tabs" setting says so.
const FONTS_ON_T = new Set(['com.apple.TextEdit', 'com.apple.Notes', 'com.apple.mail', 'com.apple.Stickies', 'com.apple.iWork.Pages', 'com.apple.iWork.Numbers', 'com.apple.iWork.Keynote']);
const sameKeys = (a, b) => a.length === b.length && a.every((k, i) => k === b[i]);
// One Windows chord -> { op, params } for the helper. fg: the front app (its bundleId decides "new tab").
function reflexChord(keys, fg) {
  const k = (Array.isArray(keys) ? keys : []).map(Number);
  const press = (...vks) => ({ op: 'keys.press', params: { keys: vks } });
  if (sameKeys(k, [VK_CTRL, VK_T])) return fg && FONTS_ON_T.has(String(fg.bundleId || '')) ? press(VK_CMD, VK_N) : press(VK_CMD, VK_T);
  if (sameKeys(k, [VK_CMD, VK_LEFT])) return { op: 'win.snap', params: { side: 'left' } };
  if (sameKeys(k, [VK_CMD, VK_RIGHT])) return { op: 'win.snap', params: { side: 'right' } };
  if (sameKeys(k, [VK_CMD, VK_UP])) return { op: 'win.snap', params: { side: 'max' } };
  if (sameKeys(k, [VK_CMD, VK_DOWN])) return press(VK_CMD, VK_M);
  if (sameKeys(k, [VK_CMD, VK_PRTSC])) return press(VK_CMD, VK_SHIFT, VK_3);
  if (sameKeys(k, [VK_VOL_UP])) return { op: 'keys.media', params: { key: 'volume_up' } };
  if (sameKeys(k, [VK_VOL_DOWN])) return { op: 'keys.media', params: { key: 'volume_down' } };
  if (sameKeys(k, [VK_VOL_MUTE])) return { op: 'keys.media', params: { key: 'mute' } };
  if (sameKeys(k, [VK_PLAY])) return { op: 'keys.media', params: { key: 'play' } };
  // Ctrl+N, Ctrl+W and the like become Command; Ctrl+Tab stays Ctrl (macChord).
  return press(...macChord(k));
}
// What the reflex executor calls `probe` (reads): the front app and the list of apps to open.
function createReflexProbe({ hands, apps, selfPid = -1 }) {
  return {
    request(op, params, ms) {
      if (op === 'fg') return hands.request('fg', Object.assign({ ignorePid: selfPid }, params || {}), ms);
      if (op === 'apps.list') return Promise.resolve({ apps: (typeof apps === 'function' ? apps() : apps) || [] });
      return Promise.reject(new Error(op + ' is not on a Mac yet'));
    },
  };
}
// What the reflex executor calls `hands` (keys). Every key goes to the app the person is in, named
// by its pid, so a command typed into the Knot lands in that app and never in Nus itself.
// onNoAccess: macOS has not given Accessibility, so nothing was pressed (the host shows the card).
// A spoken command can fire while the talk key is still held or only just let go, and the helper
// presses nothing while the person holds a key. So "you were using the keyboard" is waited out:
// tried again every quarter second for up to three seconds, then given up.
const HELD_TRIES = 12, HELD_WAIT_MS = 250;
// stopCount goes up with every Stop: keys still waiting for the person's hands to leave the
// keyboard, or for the look at the front window, are then not pressed.
function createReflexHands({ hands, selfPid = -1, onNoAccess, stopCount = () => 0, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), log = () => {} }) {
  async function front() { try { const f = await hands.request('fg', { ignorePid: selfPid }, 1500); return f && f.ok !== false && f.pid ? f : null; } catch (_) { return null; } }
  // The sidecar (src/win/probe.js) rejects with the helper's own words whenever an answer carries
  // an error, so "Accessibility is off" and "you were using the keyboard" arrive here as thrown
  // errors, not as answers. Both are read from the words; anything else is a plain "not done".
  async function once(op, params, ms) {
    try { return await hands.request(op, params, ms); }
    catch (e) {
      const m = String((e && e.message) || e);
      if (/Accessibility is off/i.test(m)) return { ok: false, trusted: false, error: m };
      if (/you were using the (?:keyboard|mouse)/i.test(m)) return { ok: false, stopped: 'person', error: m };
      return { ok: false, error: m };
    }
  }
  async function send(op, params, ms, born) {
    const stopped = () => born !== stopCount();
    if (stopped()) return { ok: false, error: 'stopped' };
    let r = await once(op, params, ms);
    for (let i = 0; i < HELD_TRIES && r && r.stopped === 'person'; i++) { await sleep(HELD_WAIT_MS); if (stopped()) return { ok: false, error: 'stopped' }; r = await once(op, params, ms); }
    if (r && r.trusted === false && r.ok === false) { log('quick command not done: Accessibility is off'); if (onNoAccess) { try { onNoAccess(); } catch (_) { /* a card, never a failure */ } } return Object.assign({}, r, { refused: 'accessibility' }); }
    if (r && r.ok === false && r.error) log('quick command not done: ' + String(r.error).slice(0, 140));
    return r;
  }
  return {
    async request(op, params, ms) {
      const born = stopCount();
      if (op === 'ping') return hands.request('ping', {}, ms);
      if (op === 'win.activate') return hands.request('win.activate', Object.assign({ selfPid }, params || {}), ms);
      if (op === 'keys.text') { const fg = await front(); return send('keys.text', Object.assign({}, params || {}, { selfPid }, fg ? { pid: fg.pid } : {}), ms, born); }
      if (op === 'keys.chord' || op === 'keys.press') {
        const fg = await front();
        const to = reflexChord(params && params.keys, fg);
        // The volume and play keys go to the system, not to an app.
        const target = to.op === 'keys.media' ? {} : Object.assign({ selfPid }, fg ? { pid: fg.pid } : {});
        return send(to.op, Object.assign({}, to.params, target), ms, born);
      }
      return Promise.reject(new Error(op + ' is not on a Mac'));
    },
  };
}
// "open chrome and search X" goes to Chrome, as on Windows: the browser named a moment ago, by its
// name in the Applications folder. -> true when it was handed to `open`.
const MAC_BROWSERS = [[/chrome/i, 'Google Chrome'], [/safari/i, 'Safari'], [/firefox/i, 'Firefox'], [/edge/i, 'Microsoft Edge'], [/brave/i, 'Brave Browser'], [/^arc$/i, 'Arc'], [/opera/i, 'Opera']];
function reflexOpenUrl(url, browserApp, { spawn = require('child_process').spawn, log = () => {} } = {}) {
  const hit = MAC_BROWSERS.find(([re]) => re.test(String(browserApp || '')));
  if (!hit || !/^https?:\/\//i.test(String(url || ''))) return false;
  try {
    const child = spawn('open', ['-a', hit[1], String(url)], { detached: true, stdio: 'ignore' });
    if (child.on) child.on('error', (e) => log('[reflex] open -a failed: ' + e.message));
    if (child.unref) child.unref();
    return true;
  } catch (e) { log('[reflex] open -a failed: ' + e.message); return false; }
}

module.exports = {
  HELPER, ACCESS_URL, ACCESS_LINES, APP_DIRS, ROLE_TYPES, MAC_OPS,
  helperPath, runnableHelper, rectToScreen, pointToMac, macChord, roleType, axToElement,
  createMacHands, createMacProbe, listMacApps, launchApp, createMacBrowserLaunch, createMacFileSearch,
  accessState, accessCard,
  reflexChord, createReflexProbe, createReflexHands, reflexOpenUrl, FONTS_ON_T, MAC_BROWSERS,
};
