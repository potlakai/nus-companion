// A drawing as plain shapes: lines, paths, dots and words, in pixels, y going down.
//
// Everything Pip draws ends up as one of these. The model never sends a picture:
// it sends a small description (spec.js), code here works out where things go, and
// companion/renderer/drawing.js turns the shapes into SVG, word by word as text.
// `ink` names a colour in drawing.css, never a colour value.
'use strict';

const INKS = new Set(['main', 'quiet', 'accent', 'gold', 'curve1', 'curve2', 'curve3', 'curve4']);
const SIZE = 17;
const r1 = (n) => Math.round(n * 10) / 10;

// Widths near enough for Geist: a label that is a little too roomy is fine, one that runs into a bond is not.
function widthOf(text, size) {
  let w = 0;
  for (const c of String(text)) w += /[iljtfI.,:;'|!()[\]]/.test(c) ? 0.34 : /[mwMW@]/.test(c) ? 0.9 : /[A-Z]/.test(c) ? 0.68 : c === ' ' ? 0.28 : 0.58;
  return w * size;
}
const runWidth = (runs, size) => runs.reduce((w, r) => w + widthOf(r.t, r.k ? size * 0.7 : size), 0);

// "CH3" -> CH with a small 3; "x^2" and "v_0" the way the lesson card writes them.
function chemRuns(text) {
  const out = [];
  const m = /^(.*?)([+\-−]|\d[+\-−])?$/.exec(String(text));
  for (const part of m[1].split(/(\d+)/).filter(Boolean)) out.push(/^\d+$/.test(part) && out.length ? { t: part, k: 'sub' } : { t: part });
  if (m[2]) out.push({ t: m[2].replace('-', '−'), k: 'sup' });
  return out;
}
const { raised } = require('../../renderer/lesson-card');
const plainRuns = (text) => raised(String(text).replace(/->/g, '→').replace(/(\d)\s*(?:deg|degrees)\b/g, '$1°').replace(/<=/g, '≤').replace(/>=/g, '≥').replace(/\bsqrt\s*(?=\()/g, '√').replace(/\bpi\b/g, 'π').replace(/\btheta\b/g, 'θ').replace(/\bdelta\b/g, 'Δ').replace(/(^|[\s(=,])-(?=\S)/g, '$1−'));

// "1. Et2O", "H2SO4, heat": the formulas get their small numbers, the words stay as they are.
const FORMULA = /^\(?(?:(?:[A-Z][a-z]?|\()\d*\)?\d*)+(?:[+\-−]|\d[+\-−])?$/;
function reagentRuns(text) {
  return String(text).split(/([\s,;/]+)/).filter(Boolean).flatMap((w) => (FORMULA.test(w) && /\d|[+\-−]$/.test(w) ? chemRuns(w) : plainRuns(w)));
}

class Scene {
  constructor() { this.items = []; this.boxes = []; this.segs = []; }
  // solid: labels keep clear of it.
  line(a, b, o = {}) { this.items.push({ t: 'path', d: [['M', a[0], a[1]], ['L', b[0], b[1]]], ink: o.ink || 'main', w: o.w || 2, dash: Boolean(o.dash) }); if (o.solid !== false) this.segs.push([a, b]); return this; }
  path(d, o = {}) {
    this.items.push({ t: 'path', d, ink: o.ink || 'main', w: o.w == null ? 2 : o.w, fill: o.fill || '', dash: Boolean(o.dash) });
    if (o.solid !== false) { let p = null; for (const c of d) { const q = c[0] === 'Z' ? null : c.slice(-2); if (p && q) this.segs.push([p, q]); p = q; } }
    return this;
  }
  dot(p, r, o = {}) { this.items.push({ t: 'dot', x: p[0], y: p[1], r, ink: o.ink || 'main', open: Boolean(o.open), soft: Boolean(o.soft), w: o.w || 2 }); if (!o.soft) this.boxes.push([p[0] - r, p[1] - r, p[0] + r, p[1] + r]); return this; }
  // Words centred on (x, y), or starting or ending there.
  text(p, runs, o = {}) {
    if (typeof runs === 'string') runs = plainRuns(runs);
    const size = o.size || SIZE, w = runWidth(runs, size), align = o.align || 'middle';
    const x0 = align === 'middle' ? p[0] - w / 2 : align === 'end' ? p[0] - w : p[0];
    this.items.push({ t: 'text', x: p[0], y: p[1], runs, size, ink: o.ink || 'main', align, strong: Boolean(o.strong) });
    this.boxes.push([x0, p[1] - size * 0.55, x0 + w, p[1] + size * 0.55]);
    return this;
  }
  arrow(a, b, o = {}) {
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), h = o.head || 9;
    const back = [b[0] - Math.cos(ang) * h * 0.7, b[1] - Math.sin(ang) * h * 0.7];
    this.line(a, back, o);
    return this.head(b, ang, { ...o, size: h });
  }
  // half: one barb, for an arrow that moves a single electron.
  head(tip, ang, o = {}) {
    const h = o.size || 9, at = (turn, len) => [tip[0] - Math.cos(ang + turn) * len, tip[1] - Math.sin(ang + turn) * len];
    const a = at(0.42, h * 1.1), b = at(-0.42, h * 1.1), mid = at(0, h * 0.72);
    const pts = o.half === 1 ? [tip, a, mid] : o.half === -1 ? [tip, b, mid] : [tip, a, mid, b];
    return this.path(pts.map((p, i) => [i ? 'L' : 'M', ...p]).concat([['Z']]), { ink: o.ink, w: 0, fill: 'solid', solid: false });
  }
  // How much a box would cover what is drawn already.
  clash(box) {
    let hit = 0;
    for (const b of this.boxes) { const w = Math.min(box[2], b[2]) - Math.max(box[0], b[0]), h = Math.min(box[3], b[3]) - Math.max(box[1], b[1]); if (w > 0 && h > 0) hit += 40 + w * h; }
    for (const s of this.segs) hit += 6 * inside(s, box);
    return hit;
  }
  // A label beside a point, on whichever side is free. prefer: an angle to lean to.
  // o.spots: other points it may go by instead, best first.
  label(p, text, o = {}) {
    const runs = typeof text === 'string' ? plainRuns(text) : text, size = o.size || 15;
    const w = runWidth(runs, size), h = size * 1.1, gap = o.gap == null ? 9 : o.gap;
    let best = null;
    for (const [s, p2] of [p].concat(o.spots || []).entries()) for (const far of [0, 10, 22]) for (let i = 0; i < 12; i++) {
      const ang = (o.prefer == null ? -Math.PI / 4 : o.prefer) + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * Math.PI / 6;
      const cx = p2[0] + Math.cos(ang) * (gap + far + w / 2), cy = p2[1] + Math.sin(ang) * (gap + far + h / 2);
      const box = [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2];
      let cost = this.clash([box[0] - 2, box[1] - 1, box[2] + 2, box[3] + 1]) + i * 1.5 + far * 1.2 + s * 3;
      if (o.within) cost += 400 * (Math.max(0, o.within[0] - box[0]) + Math.max(0, box[2] - o.within[2]) + Math.max(0, o.within[1] - box[1]) + Math.max(0, box[3] - o.within[3])) / 10;
      if (!best || cost < best.cost) best = { cost, cx, cy };
    }
    return this.text([best.cx, best.cy], runs, { size, ink: o.ink || 'quiet', strong: o.strong });
  }
  bounds() {
    let b = [Infinity, Infinity, -Infinity, -Infinity];
    const add = (x0, y0, x1, y1) => { b = [Math.min(b[0], x0), Math.min(b[1], y0), Math.max(b[2], x1), Math.max(b[3], y1)]; };
    for (const i of this.items) {
      if (i.t === 'path') { for (const c of i.d) for (let k = 1; k + 1 < c.length; k += 2) add(c[k], c[k + 1], c[k], c[k + 1]); }
      else if (i.t === 'dot') add(i.x - i.r, i.y - i.r, i.x + i.r, i.y + i.r);
    }
    for (const x of this.boxes) add(...x);
    return b;
  }
  // Another scene put down inside this one, moved by (dx, dy).
  put(s, dx, dy) {
    for (const i of s.items) this.items.push(i.t === 'path' ? { ...i, d: i.d.map((c) => c.map((n, k) => (k ? n + (k % 2 ? dx : dy) : n))) } : { ...i, x: i.x + dx, y: i.y + dy });
    for (const b of s.boxes) this.boxes.push([b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy]);
    for (const [a, b] of s.segs) this.segs.push([[a[0] + dx, a[1] + dy], [b[0] + dx, b[1] + dy]]);
    return this;
  }
  // What the window gets: numbers and words only, starting at 0,0.
  done(alt, pad = 10) {
    const b = this.bounds();
    if (!b.every(Number.isFinite)) return null;
    const dx = pad - b[0], dy = pad - b[1], items = [];
    for (const i of this.items) {
      if (!INKS.has(i.ink)) throw new Error('no such ink: ' + i.ink);
      const o = i.t === 'path' ? { ...i, d: i.d.map((c) => c.map((n, k) => (k ? r1(n + (k % 2 ? dx : dy)) : n))) } : { ...i, x: r1(i.x + dx), y: r1(i.y + dy) };
      if (![o.x, o.y].every((n) => n === undefined || Number.isFinite(n)) || (o.d && o.d.some((c) => c.some((n, k) => k && !Number.isFinite(n))))) return null;
      items.push(o);
    }
    return { w: r1(b[2] - b[0] + pad * 2), h: r1(b[3] - b[1] + pad * 2), alt: String(alt || 'Drawing').slice(0, 300), items };
  }
}

// How many of a segment's points are in the box: enough to tell a touch from a crossing.
function inside([a, b], box) {
  if (Math.max(a[0], b[0]) < box[0] || Math.min(a[0], b[0]) > box[2] || Math.max(a[1], b[1]) < box[1] || Math.min(a[1], b[1]) > box[3]) return 0;
  const n = Math.max(2, Math.min(24, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 5)));
  let hit = 0;
  for (let i = 0; i <= n; i++) { const x = a[0] + (b[0] - a[0]) * i / n, y = a[1] + (b[1] - a[1]) * i / n; if (x >= box[0] && x <= box[2] && y >= box[1] && y <= box[3]) hit++; }
  return hit;
}

module.exports = { reagentRuns, Scene, INKS, SIZE, widthOf, runWidth, chemRuns, plainRuns };
