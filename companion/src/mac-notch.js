'use strict';
// Where the notch is on each Mac display. Electron has no call for
// it; AppKit does: NSScreen.safeAreaInsets.top is the notch strip's height, and the notch is the gap
// between auxiliaryTopLeftArea and auxiliaryTopRightArea. Read through osascript's JavaScript bridge,
// which every Mac has: nothing to build, sign or copy out of the app. About 0.15 s, once at start and
// again when the displays change. Any failure reads as "no notch", and the plain pill stays.

const { execFile } = require('child_process');

const OSASCRIPT = '/usr/bin/osascript';
// One row per screen. Rects are AppKit points (origin at the bottom left of the main screen); only
// x matters here, and AppKit's x is Electron's x.
const SCRIPT = [
  "ObjC.import('AppKit');",
  'const out = [];',
  'const ss = $.NSScreen.screens;',
  'for (let i = 0; i < ss.count; i++) {',
  "  const s = ss.objectAtIndex(i), f = s.frame, n = s.deviceDescription.objectForKey('NSScreenNumber');",
  '  const ins = s.safeAreaInsets, l = s.auxiliaryTopLeftArea, r = s.auxiliaryTopRightArea;',
  '  out.push({ id: n ? n.intValue : -1, x: f.origin.x, w: f.size.width, top: ins ? ins.top : 0,',
  '    lx: l ? l.origin.x : 0, lw: l ? l.size.width : 0, rx: r ? r.origin.x : 0, rw: r ? r.size.width : 0 });',
  '}',
  'JSON.stringify(out);',
].join('\n');

// The script's output -> Map(display id -> { x, w, h } or null). x is points from the display's own
// left edge to the notch's left edge; w and h are the notch's width and height. null: no notch.
function parse(text) {
  const out = new Map();
  let rows;
  try { rows = JSON.parse(String(text || '').trim()); } catch (_) { return out; }
  if (!Array.isArray(rows)) return out;
  for (const s of rows) {
    if (!s || !Number.isFinite(s.id) || s.id < 0) continue;
    const fx = Number(s.x), fw = Number(s.w), top = Number(s.top);
    const lx = Number(s.lx), lw = Number(s.lw), rx = Number(s.rx), rw = Number(s.rw);
    const left = lx + lw, gap = rx - left;
    const sane = [fx, fw, top, lx, lw, rx, rw].every(Number.isFinite) && top > 0 && top < 80 && lw > 0 && rw > 0 && gap > 0 && gap < fw;
    out.set(s.id, sane ? { x: left - fx, w: gap, h: top } : null);
  }
  return out;
}

// Resolves to that Map; never rejects.
function readNotches({ exec = execFile, timeoutMs = 4000 } = {}) {
  return new Promise((resolve) => {
    try {
      exec(OSASCRIPT, ['-l', 'JavaScript', '-e', SCRIPT], { timeout: timeoutMs, encoding: 'utf8' }, (err, stdout) => resolve(err ? new Map() : parse(stdout)));
    } catch (_) { resolve(new Map()); }
  });
}

module.exports = { OSASCRIPT, SCRIPT, parse, readNotches };
