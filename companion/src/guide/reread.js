'use strict';
// A second, closer read of the short lines Windows OCR leaves out (0.1.40).
//
// Measured 2026-11-23 on the test homework page (conditor/next-0140/measure in
// the vault): Windows OCR drops a line made only of one-character words
// ("x = 9") at every display scale and zoom tried, even cut out and enlarged
// three times, and sometimes reads only "27" of "3x = 27". The same line with
// a word already read off the same page copied in front of it ("Question
// x = 9") reads whole, every token with its own box: 4 of 4 renders. So the
// lines of ink the first read did not cover are each put on a row of a white
// sheet behind such a word, the sheet is read once, and the words are mapped
// back to where their ink is on the screen.
//
// Fail closed: this only adds word boxes, each one where its ink is. A mark
// still needs the words the answer quoted (marks.js findWords), and a line the
// first read had more of is left as the first read had it.
//
// Pure: a BGRA bitmap in (nativeImage.toBitmap on Windows), plain rects and a
// bitmap out. The caller reads the sheet with Windows OCR.

const { norm } = require('./marks');

const CELL = 32;            // the page's own colour is judged per square of this many pixels
const INK = 64;             // a pixel this far from every colour around it is ink
const COVERED = 0.8;        // a line with this much of its ink under words already read was read
const MAX_ROWS = 12;        // lines on one sheet
const MAX_SIDE = 4000;      // the sheet's longest side (Windows OCR reads up to 10,000)
const NEAR = 8;             // a line further than this many line heights from any word read is not looked at

function luma(bgra, width, height) {
  const n = width * height, L = new Uint8Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) L[i] = (bgra[p + 2] * 77 + bgra[p + 1] * 150 + bgra[p] * 29) >> 8;
  return L;
}

// The most common brightness in each square: the page's colour there.
function backgrounds(L, width, height) {
  const cols = Math.ceil(width / CELL), rows = Math.ceil(height / CELL);
  const bg = new Uint8Array(cols * rows);
  const hist = new Uint32Array(32), sum = new Float64Array(32);
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    hist.fill(0); sum.fill(0);
    const x0 = cx * CELL, y0 = cy * CELL, x1 = Math.min(width, x0 + CELL), y1 = Math.min(height, y0 + CELL);
    for (let y = y0; y < y1; y++) for (let i = y * width + x0, e = y * width + x1; i < e; i++) { const v = L[i]; hist[v >> 3]++; sum[v >> 3] += v; }
    let best = 0;
    for (let b = 1; b < 32; b++) if (hist[b] > hist[best]) best = b;
    bg[cy * cols + cx] = hist[best] ? Math.round(sum[best] / hist[best]) : 255;
  }
  return { cols, rows, bg };
}
const bgAt = (grid, x, y) => grid.bg[Math.min(grid.rows - 1, Math.max(0, Math.floor(y / CELL))) * grid.cols + Math.min(grid.cols - 1, Math.max(0, Math.floor(x / CELL)))];

// Ink: far from the page colour of its own square AND of every square around
// it, so the edge between two colours (a dark code block on a white page) is
// not ink, only what is written on them.
function inkMask(L, width, height, grid) {
  const { cols, rows, bg } = grid;
  const ink = new Uint8Array(width * height);
  const near = [];
  for (let cy = 0; cy < rows; cy++) for (let cx = 0; cx < cols; cx++) {
    near.length = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = cx + dx, y = cy + dy;
      if (x < 0 || y < 0 || x >= cols || y >= rows) continue;
      const v = bg[y * cols + x];
      if (!near.some((u) => Math.abs(u - v) < 12)) near.push(v);
    }
    const x0 = cx * CELL, y0 = cy * CELL, x1 = Math.min(width, x0 + CELL), y1 = Math.min(height, y0 + CELL);
    for (let y = y0; y < y1; y++) {
      for (let i = y * width + x0, e = y * width + x1; i < e; i++) {
        const v = L[i];
        let on = 1;
        for (let k = 0; k < near.length; k++) if (Math.abs(v - near[k]) <= INK) { on = 0; break; }
        ink[i] = on;
      }
    }
  }
  return ink;
}

// Lines of ink: in each row the runs of ink, gaps shorter than `gap` closed
// (the spaces between letters and words), and a run joined to the runs it
// touches in the row above. -> [{ x0, y0, x1, y1, ink }]
function inkLines(ink, width, height, gap) {
  const parent = [], box = [];
  const root = (a) => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const join = (a, b) => {
    a = root(a); b = root(b);
    if (a === b) return;
    const [keep, drop] = a < b ? [a, b] : [b, a];
    parent[drop] = keep;
    const k = box[keep], d = box[drop];
    k.x0 = Math.min(k.x0, d.x0); k.y0 = Math.min(k.y0, d.y0); k.x1 = Math.max(k.x1, d.x1); k.y1 = Math.max(k.y1, d.y1); k.ink += d.ink;
  };
  let prev = [];
  for (let y = 0; y < height; y++) {
    const row = y * width;
    const cur = [];
    let x = 0;
    while (x < width) {
      while (x < width && !ink[row + x]) x++;
      if (x >= width) break;
      const a = x;
      let n = 0;
      while (x < width && ink[row + x]) { x++; n++; }
      const last = cur[cur.length - 1];
      if (last && a - last.x1 < gap) { last.x1 = x; last.n += n; } else cur.push({ x0: a, x1: x, n });
    }
    let j = 0;
    for (const r of cur) {
      const id = parent.length;
      parent.push(id);
      box.push({ x0: r.x0, y0: y, x1: r.x1, y1: y + 1, ink: r.n });
      r.id = id;
      while (j < prev.length && prev[j].x1 < r.x0) j++;
      for (let k = j; k < prev.length && prev[k].x0 <= r.x1; k++) join(id, prev[k].id);
    }
    prev = cur;
  }
  const out = [];
  for (let i = 0; i < parent.length; i++) if (parent[i] === i) out.push(box[i]);
  return out;
}

function allWords(ocr) {
  const out = [];
  for (const line of (ocr && ocr.lines) || []) for (const w of line.words || []) if (w && w.w > 0 && w.h > 0) out.push(w);
  return out;
}
function median(xs) { const s = xs.slice().sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : 0; }
function gapBetween(a, b) {
  // a: {x0,y0,x1,y1}; b: {x,y,w,h}
  const dx = Math.max(0, b.x - a.x1, a.x0 - (b.x + b.w)), dy = Math.max(0, b.y - a.y1, a.y0 - (b.y + b.h));
  return Math.hypot(dx, dy);
}

// Where the first read missed a line: text-shaped lines of ink near the words
// it did read, most of whose ink is under no word. -> [{x0,y0,x1,y1}] nearest first
function missedLines(bgra, width, height, ocr) {
  const words = allWords(ocr);
  if (!words.length || !bgra || bgra.length < width * height * 4) return { lines: [], grid: null, L: null };
  const medH = median(words.map((w) => w.h));
  if (!(medH >= 4)) return { lines: [], grid: null, L: null };
  const L = luma(bgra, width, height);
  const grid = backgrounds(L, width, height);
  const ink = inkMask(L, width, height, grid);
  // Under a word already read, grown a little: the ink there was read.
  const cover = new Uint8Array(width * height);
  for (const w of words) {
    const g = Math.round(w.h * 0.15) + 2;
    const x0 = Math.max(0, Math.floor(w.x - g)), y0 = Math.max(0, Math.floor(w.y - g)), x1 = Math.min(width, Math.ceil(w.x + w.w + g)), y1 = Math.min(height, Math.ceil(w.y + w.h + g));
    for (let y = y0; y < y1; y++) cover.fill(1, y * width + x0, y * width + x1);
  }
  const found = [];
  for (const c of inkLines(ink, width, height, Math.max(4, Math.round(medH * 0.8)))) {
    const tall = c.y1 - c.y0, wide = c.x1 - c.x0;
    if (tall < Math.max(8, medH * 0.5) || tall > medH * 2.6) continue;
    if (wide < tall * 0.5 || wide > width * 0.6) continue;
    const dens = c.ink / (tall * wide);
    if (dens < 0.04 || dens > 0.6) continue;
    let all = 0, read = 0, runs = 0;
    for (let y = c.y0; y < c.y1; y++) {
      let was = 0;
      for (let i = y * width + c.x0, e = y * width + c.x1; i < e; i++) {
        const on = ink[i];
        if (on) { all++; if (cover[i]) read++; if (!was) runs++; }
        was = on;
      }
    }
    if (!all || read / all >= COVERED) continue;
    // Writing is many short strokes; the fringe along the edge of a box or a
    // picture is a few long ones (the dark code block's top edge, 2026-11-23).
    if (all / runs > tall * 0.8) continue;
    let d = Infinity;
    for (const w of words) d = Math.min(d, gapBetween(c, w));
    if (d > NEAR * medH) continue;
    found.push({ x0: c.x0, y0: c.y0, x1: c.x1, y1: c.y1, d });
  }
  found.sort((a, b) => a.d - b.d);
  return { lines: found.slice(0, MAX_ROWS).map(({ x0, y0, x1, y1 }) => ({ x0, y0, x1, y1 })), grid, L, medH };
}

// The words that can stand in front of a line: letters only, five or more, read whole.
function anchorWords(ocr) {
  return allWords(ocr).filter((w) => /^\p{L}{5,14}$/u.test(String(w.t)) && w.w > w.h * 1.5);
}

// Copy a rect of the picture onto the sheet as grey, dark writing on white
// (a light-on-dark line is turned over), scaled by `k`.
function blit(sheet, sw, L, width, height, src, at, k, flip) {
  const dw = Math.max(1, Math.round(src.w * k)), dh = Math.max(1, Math.round(src.h * k));
  for (let y = 0; y < dh; y++) {
    const sy = src.y + (y + 0.5) / k - 0.5;
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(sy))), y1 = Math.min(height - 1, y0 + 1), fy = Math.min(1, Math.max(0, sy - y0));
    for (let x = 0; x < dw; x++) {
      const sx = src.x + (x + 0.5) / k - 0.5;
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(sx))), x1 = Math.min(width - 1, x0 + 1), fx = Math.min(1, Math.max(0, sx - x0));
      let v = (L[y0 * width + x0] * (1 - fx) + L[y0 * width + x1] * fx) * (1 - fy) + (L[y1 * width + x0] * (1 - fx) + L[y1 * width + x1] * fx) * fy;
      if (flip) v = 255 - v;
      const p = ((at.y + y) * sw + at.x + x) * 4;
      sheet[p] = sheet[p + 1] = sheet[p + 2] = Math.round(v); sheet[p + 3] = 255;
    }
  }
  return { w: dw, h: dh };
}

// The sheet: each missed line on its own row, behind a word read off the same
// page at about the same size. -> { width, height, buf (BGRA), rows } or null
function buildSheet(bgra, width, height, ocr, found) {
  const { lines, grid, L } = found || {};
  if (!lines || !lines.length) return null;
  const anchors = anchorWords(ocr);
  if (!anchors.length) return null;
  const plan = [];
  for (const c of lines) {
    const tall = c.y1 - c.y0;
    const a = anchors.reduce((best, w) => (Math.abs(Math.log(w.h / tall)) < Math.abs(Math.log(best.h / tall)) ? w : best));
    const ratio = tall / a.h;
    const k = ratio >= 0.75 && ratio <= 1.33 ? 1 : ratio;
    const mx = Math.round(tall * 0.4), my = Math.round(tall * 0.15);
    const src = { x: Math.max(0, c.x0 - mx), y: Math.max(0, c.y0 - my) };
    src.w = Math.min(width, c.x1 + mx) - src.x; src.h = Math.min(height, c.y1 + my) - src.y;
    const asrc = { x: Math.max(0, Math.floor(a.x - 2)), y: Math.max(0, Math.floor(a.y - 2)) };
    asrc.w = Math.min(width, Math.ceil(a.x + a.w + 2)) - asrc.x; asrc.h = Math.min(height, Math.ceil(a.y + a.h + 2)) - asrc.y;
    const aw = Math.round(asrc.w * k), ah = Math.round(asrc.h * k);
    plan.push({ box: c, src, asrc, k, aw, ah, sep: Math.round(Math.max(src.h, ah) * 0.6), rowH: Math.max(src.h, ah),
      flip: bgAt(grid, (c.x0 + c.x1) / 2, (c.y0 + c.y1) / 2) < 128, aflip: bgAt(grid, a.x + a.w / 2, a.y + a.h / 2) < 128 });
  }
  const tallest = Math.max(...plan.map((p) => p.rowH));
  const pad = Math.round(tallest * 0.8), gapY = Math.round(tallest * 1.2);
  // As many rows as fit.
  let n = plan.length, sw = 0, sh = 0;
  for (; n > 0; n--) {
    const rows = plan.slice(0, n);
    sw = pad * 2 + Math.max(...rows.map((p) => p.aw + p.sep + p.src.w));
    sh = pad * 2 + rows.reduce((s, p) => s + p.rowH, 0) + gapY * (n - 1);
    if (sw <= MAX_SIDE && sh <= MAX_SIDE) break;
  }
  if (!n) return null;
  const buf = Buffer.alloc(sw * sh * 4, 255);
  const rows = [];
  let top = pad;
  for (const p of plan.slice(0, n)) {
    blit(buf, sw, L, width, height, p.asrc, { x: pad, y: top + Math.floor((p.rowH - p.ah) / 2) }, p.k, p.aflip);
    const at = { x: pad + p.aw + p.sep, y: top + Math.floor((p.rowH - p.src.h) / 2) };
    blit(buf, sw, L, width, height, p.src, at, 1, p.flip);
    rows.push({ box: p.box, src: p.src, at, top, h: p.rowH });
    top += p.rowH + gapY;
  }
  return { width: sw, height: sh, buf, rows, gapY };
}

// The sheet's words back on the screen: each to the row it sits on, the
// stand-in word left out, and a word that runs from the stand-in into the line
// not trusted. -> one array of words per row, in the picture's own pixels.
function readSheet(sheetOcr, sheet) {
  const out = sheet.rows.map(() => []);
  for (const w of allWords(sheetOcr)) {
    const cy = w.y + w.h / 2;
    const i = sheet.rows.findIndex((r) => cy >= r.top - sheet.gapY / 2 && cy <= r.top + r.h + sheet.gapY / 2);
    if (i < 0) continue;
    const r = sheet.rows[i];
    if (w.x + w.w <= r.at.x + 1) continue;
    if (w.x < r.at.x - Math.max(3, r.h * 0.15)) continue;
    const word = { t: w.t, x: r.src.x + (w.x - r.at.x), y: r.src.y + (w.y - r.at.y), w: w.w, h: w.h };
    const b = r.box, g = (b.y1 - b.y0) * 0.5;
    const cx = word.x + word.w / 2, wy = word.y + word.h / 2;
    if (cx < b.x0 - g || cx > b.x1 + g || wy < b.y0 - g || wy > b.y1 + g) continue;
    out[i].push(word);
  }
  for (const ws of out) ws.sort((a, b) => a.x - b.x);
  return out;
}

const chars = (ws) => ws.reduce((n, w) => n + norm(w.t).length, 0);
function rectOf(ws) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const w of ws) { x0 = Math.min(x0, w.x); y0 = Math.min(y0, w.y); x1 = Math.max(x1, w.x + w.w); y1 = Math.max(y1, w.y + w.h); }
  return { x0, y0, x1, y1 };
}

// The first read with each line the sheet read better put in, in reading
// order (after the nearest line above it in the same column), and whatever the
// first read had of that line taken out. -> { ocr, lines, words }
function mergeReread(ocr, sheet, found) {
  let lines = ((ocr && ocr.lines) || []).map((l) => ({ words: (l.words || []).slice() }));
  let added = 0, words = 0;
  sheet.rows.forEach((row, i) => {
    const got = found[i];
    if (!got || !got.length) return;
    const b = row.box, g = (b.y1 - b.y0) * 0.2;
    const inBox = (w) => { const cx = w.x + w.w / 2, cy = w.y + w.h / 2; return cx >= b.x0 - g && cx <= b.x1 + g && cy >= b.y0 - g && cy <= b.y1 + g; };
    const before = [];
    for (const l of lines) for (const w of l.words) if (inBox(w)) before.push(w);
    const have = chars(got);
    if (!have || have < chars(before)) return;
    lines = lines.map((l) => ({ words: l.words.filter((w) => !inBox(w)) })).filter((l) => l.words.length);
    let at = -1, best = Infinity;
    lines.forEach((l, k) => {
      const r = rectOf(l.words);
      if (r.x0 < b.x1 && r.x1 > b.x0 && r.y1 <= b.y0 + 2 && b.y0 - r.y1 < best) { best = b.y0 - r.y1; at = k; }
    });
    const line = { words: got, reread: true };
    if (at < 0) lines.push(line); else lines.splice(at + 1, 0, line);
    added += 1; words += got.length;
  });
  return { ocr: { width: ocr.width, height: ocr.height, lines }, lines: added, words };
}

module.exports = { missedLines, buildSheet, readSheet, mergeReread, anchorWords, inkLines, CELL, INK, COVERED, MAX_ROWS };
