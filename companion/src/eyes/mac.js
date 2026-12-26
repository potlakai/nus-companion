'use strict';
// Pip's eyes on a Mac: the helper in companion/src/mac/nus-eyes, as the rest of the app calls it.
//
// It answers three questions, all on this Mac: which window is in front, what words are in a
// picture, and "was something clicked or scrolled". It is not the Windows probe: there is no control
// list, so callers get it through `foreground` and the text reader, and the probe stays absent.
//
// Coordinates: the helper works in macOS points. The rest of the app works in the display's own
// pixels (src/screen-points.js calls that screen space), so a window's rect is converted here, on
// the one display the window is mostly on. `displayId` goes with it, because with two displays the
// pixel ranges overlap and the display cannot be worked out again from the pixels.
//
// Dependencies are injected so the tests run on any computer.
const Mac = require('../hands/mac');
const { createProbe } = require('../win/probe');

const HELPER = 'nus-eyes';
const FG_MS = 2500;

// Whether the Screen Recording switch is on now, from a fresh process: 'on', 'off' or '' (no answer).
function screenAccess(exe, { execFile = require('child_process').execFile } = {}) {
  return new Promise((resolve) => {
    execFile(exe, ['--screen-access'], { timeout: 3000 }, (err, out) => { const word = String(out || '').trim(); resolve(!err && /^(on|off)$/.test(word) ? word : ''); });
  });
}
function eyesPath(opts) { return Mac.helperPath(Object.assign({ name: HELPER, folder: 'eyes', vendor: 'eyes-mac' }, opts)); }

// The display a rect (points) is mostly on, or null.
function displayOf(rect, displays) {
  let best = null, most = 0;
  for (const d of displays || []) {
    const b = d.bounds;
    const w = Math.min(rect.x + rect.w, b.x + b.width) - Math.max(rect.x, b.x);
    const h = Math.min(rect.y + rect.h, b.y + b.height) - Math.max(rect.y, b.y);
    if (w > 0 && h > 0 && w * h > most) { most = w * h; best = d; }
  }
  return best;
}
function toScreenPixels(fg, displays) {
  if (!fg || !fg.rect) return fg;
  const d = displayOf(fg.rect, displays);
  if (!d) return fg;
  const s = Number(d.scaleFactor) > 0 ? Number(d.scaleFactor) : 1, b = d.bounds, r = fg.rect;
  return Object.assign({}, fg, { displayId: d.id, rect: { x: Math.round(b.x + (r.x - b.x) * s), y: Math.round(b.y + (r.y - b.y) * s), w: Math.max(1, Math.round(r.w * s)), h: Math.max(1, Math.round(r.h * s)) } });
}

// displays(): Electron's screen.getAllDisplays(). selfPid: Just Click is never "the app in front".
function createEyes({ exe, displays, selfPid = -1, log = () => {}, probe = createProbe }) {
  const helper = probe({ exe, log });
  let watching = false;
  const warm = () => helper.request('ocr.warm', {}, 20000).catch((e) => { log('warm: ' + e.message); });
  // A helper that died and came back is told again what it was doing.
  helper.on('availability', (up) => { if (up && watching) helper.request('watch.start', {}).catch((e) => log('watch: ' + e.message)); });
  return {
    get available() { return helper.available; },
    start() { helper.start(); },
    stop() { watching = false; helper.stop(); },
    status() { return helper.status(); },
    on: (ev, cb) => helper.on(ev, cb),
    // What src/win/ocr.js calls: request('ocr', { path, words }).
    request: (op, params, ms) => helper.request(op, params, ms),
    async foreground() {
      if (!helper.available) return null;
      let fg = null;
      try { fg = await helper.request('fg', { ignorePid: selfPid }, FG_MS); } catch (e) { log('fg: ' + e.message); return null; }
      if (!fg || !fg.ok || !fg.hwnd || fg.pid === selfPid) return null;
      return toScreenPixels(fg, displays());
    },
    warm,
    watch() {
      if (watching) return;
      watching = true;
      if (helper.available) { helper.request('watch.start', {}).catch((e) => log('watch: ' + e.message)); warm(); }
    },
    unwatch() {
      if (!watching) return;
      watching = false;
      if (helper.available) helper.request('watch.stop', {}).catch(() => {});
    },
    watching: () => watching,
  };
}

module.exports = { HELPER, eyesPath, screenAccess, createEyes, displayOf, toScreenPixels };
