#!/usr/bin/env node
'use strict';
// Stands in for the Mac's nus-eyes helper where Vision is not there: the same JSON lines, with the
// words of the pages in ./homework known beforehand instead of read. A picture is recognised by its bytes.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const dir = path.join(__dirname, 'homework');
const hash = (f) => crypto.createHash('sha1').update(fs.readFileSync(f)).digest('hex');
const pages = new Map(fs.readdirSync(dir).filter((f) => f.endsWith('.png')).map((f) => [hash(path.join(dir, f)), JSON.parse(fs.readFileSync(path.join(dir, f.replace('.png', '.json')), 'utf8'))]));
const out = (o) => process.stdout.write(JSON.stringify(o) + '\n');
let watching = false;
function lines(words) {
  const rows = [];
  for (const w of words) {
    const last = rows[rows.length - 1], p = last && last[last.length - 1];
    if (p && Math.abs(p.y - w.y) < 4 && w.x > p.x && w.x - (p.x + p.w) < 60) last.push(w); else rows.push([w]);
  }
  return rows;
}
function answer(q) {
  if (q.op === 'ping') return { ok: true, pid: process.pid, v: 1 };
  if (q.op === 'fg') return { ok: true, pid: 77, process: 'Safari', bundleId: 'com.apple.Safari', hwnd: 5, title: 'Homework', rect: { x: 10, y: 40, w: 1000, h: 600 }, ignored: q.ignorePid };
  if (q.op === 'ocr.warm') return { ok: true };
  if (q.op === 'watch.start') { watching = true; return { ok: true }; }
  if (q.op === 'watch.stop') { watching = false; return { ok: true }; }
  if (q.op === 'fake.click') { if (watching) out({ ev: 'click' }); return { ok: true, watching }; }
  if (q.op === 'ocr') {
    const words = pages.get(hash(q.path));
    if (!words) return { error: 'could not open the picture' };
    if (!q.words) return { ok: true, text: lines(words).map((l) => l.map((w) => w.t).join(' ')).join('\n') };
    return { ok: true, width: 2000, height: 1200, words: lines(words).map((l) => l.map((w) => [w.x, w.y, w.w, w.h].map((n) => n.toFixed(1)).join(' ') + ' ' + w.t + '\n').join('') + '\n').join('') };
  }
  return { error: 'unknown op ' + q.op };
}
out({ ev: 'ready', pid: process.pid, v: 1 });
require('readline').createInterface({ input: process.stdin }).on('line', (l) => { const q = JSON.parse(l); out(Object.assign(answer(q), { id: q.id })); }).on('close', () => process.exit(0));
