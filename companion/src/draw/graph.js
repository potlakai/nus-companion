// A graph from formulas. The model says what to plot; every point on the curve is
// worked out here, so the picture is right even where the model's numbers are not.
'use strict';

const { Scene } = require('./scene');
const { compile } = require('./expr');

const W = 336, H = 236;
const CURVES = ['curve1', 'curve2', 'curve3', 'curve4'];
const isRange = (r) => Array.isArray(r) && r.length === 2 && r.every(Number.isFinite) && r[1] > r[0];

function step(span, most) {
  const raw = span / most, p = Math.pow(10, Math.floor(Math.log10(raw)));
  return [1, 2, 5, 10].map((m) => m * p).find((s) => s >= raw * 0.999);
}
function tickText(v, s) { return String(Number(v.toFixed(Math.max(0, Math.ceil(-Math.log10(s) + 0.001))))).replace('-', '−'); }

// spec: from readDraw (spec.js), so every field is there and every number is one.
function graph(spec) {
  const fns = spec.curves.map((c) => {
    if (c.f) { const f = compile(c.f, ['x']); return f && { f }; }
    if (c.r) { const r = compile(c.r, ['t']); return r && { at: (t) => [r(t) * Math.cos(t), r(t) * Math.sin(t)] }; }
    if (c.px) { const x = compile(c.px, ['t']), y = compile(c.py, ['t']); return x && y && { at: (t) => [x(t), y(t)] }; }
    return c.points ? { list: c.points } : null;
  });
  if (fns.some((f) => !f)) return null;
  const params = fns.map((g, i) => {
    if (!g.at) return null;
    const [a, b] = isRange(spec.curves[i].t) ? spec.curves[i].t : [0, 2 * Math.PI];
    return Array.from({ length: 361 }, (_, k) => g.at(a + (b - a) * k / 360));
  });
  const free = params.concat(fns.map((g) => g.list || null)).filter(Boolean).flat().filter((p) => p.every(Number.isFinite));
  // A point may name the curve it is on; its height is then worked out, not taken on trust.
  const points = spec.points.map((p) => { const f = p.on ? compile(p.on, ['x']) : null; return { ...p, y: f ? f(p.x) : p.y }; }).filter((p) => Number.isFinite(p.x) && Number.isFinite(p.y));

  let X = isRange(spec.x) ? spec.x : null, Y = isRange(spec.y) ? spec.y : null;
  if (!X) { const xs = free.map((p) => p[0]).concat(points.map((p) => p.x)); X = xs.length && !fns.some((g) => g.f) ? pad(Math.min(...xs), Math.max(...xs)) : [-5, 5]; }
  if (!Y) {
    const ys = [];
    for (const g of fns) if (g.f) for (let k = 0; k <= 200; k++) { const y = g.f(X[0] + (X[1] - X[0]) * k / 200); if (Number.isFinite(y)) ys.push(y); }
    ys.sort((a, b) => a - b);
    // A curve that runs off to infinity must not flatten everything else.
    const q = (p) => ys[Math.round((ys.length - 1) * p)], all = free.map((p) => p[1]).concat(points.map((p) => p.y), spec.lines.map((l) => l.y).filter(Number.isFinite));
    if (ys.length) { const mid = q(0.85) - q(0.15) || 1; all.push(Math.max(ys[0], q(0.15) - 1.6 * mid), Math.min(ys[ys.length - 1], q(0.85) + 1.6 * mid)); }
    if (!all.length) all.push(-5, 5);
    let lo = Math.min(...all), hi = Math.max(...all);
    if (lo > 0 && lo < (hi - lo) * 0.6) lo = 0;
    if (hi < 0 && -hi < (hi - lo) * 0.6) hi = 0;
    Y = pad(lo, hi);
  }
  // Circles and polar curves look like themselves only when both axes share a scale.
  if (params.some(Boolean) || spec.equal) {
    const k = Math.max((X[1] - X[0]) / W, (Y[1] - Y[0]) / H), cx = (X[0] + X[1]) / 2, cy = (Y[0] + Y[1]) / 2;
    X = [cx - k * W / 2, cx + k * W / 2]; Y = [cy - k * H / 2, cy + k * H / 2];
  }
  const px = (x) => (x - X[0]) / (X[1] - X[0]) * W, py = (y) => H - (y - Y[0]) / (Y[1] - Y[0]) * H;
  const s = new Scene();
  const ax = Math.min(H, Math.max(0, py(0))), ay = Math.min(W, Math.max(0, px(0)));

  for (const a of spec.shade) {
    const f = compile(a.f, ['x']), g = compile(a.g || '0', ['x']);
    if (!f || !g) return null;
    const lo = Math.max(X[0], a.from), hi = Math.min(X[1], a.to), top = [], low = [];
    if (!(hi > lo)) continue;
    for (let k = 0; k <= 80; k++) { const x = lo + (hi - lo) * k / 80, y1 = f(x), y2 = g(x); if (Number.isFinite(y1) && Number.isFinite(y2)) { top.push([px(x), clamp(py(y1), 0, H)]); low.unshift([px(x), clamp(py(y2), 0, H)]); } }
    if (top.length > 1) s.path(top.concat(low).map((p, i) => [i ? 'L' : 'M', ...p]).concat([['Z']]), { ink: 'accent', w: 0, fill: 'soft', solid: false });
  }
  const sx = step(X[1] - X[0], 7), sy = step(Y[1] - Y[0], 5);
  for (let v = Math.ceil(X[0] / sx) * sx; v <= X[1] + sx * 1e-6; v += sx) {
    const x = px(v); s.line([x, 0], [x, H], { ink: 'quiet', w: 0.4, solid: false });
    if (Math.abs(v) > sx * 1e-6 && x > 8 && x < W - 8) s.text([x, ax + 13 > H + 14 ? H + 13 : ax + 13], tickText(v, sx), { size: 12, ink: 'quiet' });
  }
  for (let v = Math.ceil(Y[0] / sy) * sy; v <= Y[1] + sy * 1e-6; v += sy) {
    const y = py(v); s.line([0, y], [W, y], { ink: 'quiet', w: 0.4, solid: false });
    if (Math.abs(v) > sy * 1e-6 && y > 8 && y < H - 8) s.text([ay - 6, y], tickText(v, sy), { size: 12, ink: 'quiet', align: 'end' });
  }
  s.arrow([0, ax], [W + 8, ax], { ink: 'quiet', w: 1.5, head: 7 });
  s.arrow([ay, H], [ay, -8], { ink: 'quiet', w: 1.5, head: 7 });
  s.text([W + 12, ax], spec.xlabel || 'x', { size: 14, ink: 'quiet', align: 'start' });
  s.text([ay, -17], spec.ylabel || 'y', { size: 14, ink: 'quiet' });

  const names = [];
  for (const l of spec.lines) {
    const ends = l.x !== undefined ? [[l.x, Y[0]], [l.x, Y[1]]] : l.y !== undefined ? [[X[0], l.y], [X[1], l.y]] : [l.from, l.to];
    const cut = clip(ends.map((p) => [px(p[0]), py(p[1])]), W, H);
    if (cut) { s.line(cut[0], cut[1], { ink: 'quiet', w: 1.6, dash: true }); if (l.label) { const up = cut[1][1] < cut[0][1]; names.push([l.label, [cut[up ? 1 : 0], cut[up ? 0 : 1]], 'quiet']); }; }
  }
  fns.forEach((g, i) => {
    const c = spec.curves[i], ink = CURVES[i % CURVES.length], runs = g.f ? sample(g.f, X, Y) : [params[i] || g.list];
    let seen = null;
    for (const run of runs) {
      let d = [], was = null;
      for (const p of run) {
        const q = [px(p[0]), py(p[1])];
        if (was) { const cut = clip([was, q], W, H); if (cut) { const last = d.length && d[d.length - 1]; if (!last || Math.hypot(last[1] - cut[0][0], last[2] - cut[0][1]) > 0.5) d.push(['M', ...cut[0]]); d.push(['L', ...cut[1]]); } }
        was = q.every(Number.isFinite) ? q : null;
      }
      if (d.length > 1) { s.path(d, { ink, w: 2.6, dash: c.dashed }); seen = (seen || []).concat(d.map((k) => [k[1], k[2]])); }
    }
    if (c.label && seen) names.push([c.label, seen, ink]);
  });
  if (!fns.length && !points.length && !spec.lines.length) return null;
  for (const p of points) if (inRange(p.x, X) && inRange(p.y, Y)) s.dot([px(p.x), py(p.y)], 4.5, { ink: 'gold', open: p.open });
  for (const p of points) if (p.label && inRange(p.x, X) && inRange(p.y, Y)) s.label([px(p.x), py(p.y)], p.label, { ink: 'main', within: [-4, -10, W + 24, H + 4] });
  // The name goes where the curve has room round it: near its right end first.
  for (const [text, seen, ink] of names) {
    const spots = seen.length === 2 ? seen : [0.86, 0.95, 0.72, 0.58, 0.3, 0.14].map((k) => seen[Math.floor((seen.length - 1) * k)]);
    s.label(spots[0], text, { ink, strong: ink !== 'quiet', within: [0, -10, W + 24, H], gap: 8, spots: spots.slice(1) });
  }
  return s;
}

const pad = (lo, hi) => { const m = (hi - lo) * 0.1 || Math.abs(hi) * 0.5 || 1; return [lo - (lo === 0 ? m * 0.6 : m), hi + (hi === 0 ? m * 0.6 : m)]; };
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const inRange = (v, r) => v >= r[0] - 1e-9 && v <= r[1] + 1e-9;

// The curve in unbroken pieces: a jump or a pole starts a new one.
function sample(f, X, Y) {
  const n = 480, span = Y[1] - Y[0], runs = [];
  let run = [], last = null;
  for (let k = 0; k <= n; k++) {
    const x = X[0] + (X[1] - X[0]) * k / n, y = f(x);
    if (!Number.isFinite(y)) {
      // Out to the very edge of where it exists: sqrt(4 - x^2) must reach the axis.
      if (last) { const e = edge(f, last[0], x); if (e) run.push(e); }
      if (run.length > 1) runs.push(run); run = []; last = null; continue;
    }
    if (!last && k) { const e = edge(f, x, X[0] + (X[1] - X[0]) * (k - 1) / n); if (e) run.push(e); }
    if (last && Math.abs(y - last[1]) > span * 0.04 && broken(f, last, [x, y], span)) { if (run.length > 1) runs.push(run); run = []; }
    run.push([x, y]); last = [x, y];
  }
  if (run.length > 1) runs.push(run);
  return runs;
}
function edge(f, good, bad) { for (let i = 0; i < 40; i++) { const m = (good + bad) / 2; if (Number.isFinite(f(m))) good = m; else bad = m; } const y = f(good); return Number.isFinite(y) ? [good, y] : null; }
// Still far apart however close the two sides come: not joined.
function broken(f, a, b, span) {
  for (let i = 0; i < 40; i++) { const m = (a[0] + b[0]) / 2, y = f(m); if (!Number.isFinite(y)) return true; if (Math.abs(y - a[1]) > Math.abs(b[1] - y)) b = [m, y]; else a = [m, y]; }
  return Math.abs(b[1] - a[1]) > span * 0.02;
}
// A line cut to the frame (Liang-Barsky).
function clip([a, b], w, h) {
  if (!a.concat(b).every(Number.isFinite)) return null;
  const d = [b[0] - a[0], b[1] - a[1]];
  let lo = 0, hi = 1;
  for (const [p, q] of [[-d[0], a[0]], [d[0], w - a[0]], [-d[1], a[1]], [d[1], h - a[1]]]) {
    if (p === 0) { if (q < 0) return null; continue; }
    const t = q / p;
    if (p < 0) lo = Math.max(lo, t); else hi = Math.min(hi, t);
  }
  return lo > hi ? null : [[a[0] + d[0] * lo, a[1] + d[1] * lo], [a[0] + d[0] * hi, a[1] + d[1] * hi]];
}

module.exports = { graph };
