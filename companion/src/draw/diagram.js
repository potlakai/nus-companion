// A labelled diagram: points, lines, forces, angles and shapes on a grid the model
// places things on. Right angles, angle arcs and where the labels sit are worked out here.
'use strict';

const { Scene, runWidth, plainRuns } = require('./scene');
const { circle } = require('./organic');

// spec: { points: { A: [x, y] }, shapes: [...] } on a grid 100 wide, y going up.
function diagram(spec) {
  const s = new Scene(), K = 3.2, late = [];
  const at = (p) => { const v = typeof p === 'string' ? spec.points[p] : p; return v ? [v[0] * K, -v[1] * K] : null; };
  const inkOf = (o, d) => (o.strong ? 'accent' : o.quiet ? 'quiet' : d);
  const every = spec.shapes.flatMap((o) => (o.points || [o.at, o.from, o.to]).filter(Boolean).map(at)).filter(Boolean);
  const heart = every.reduce((t, p) => [t[0] + p[0] / every.length, t[1] + p[1] / every.length], [0, 0]);
  // Inside its shape when there is room, beside it when a line runs through there.
  const name = (c, text, r) => { const w = runWidth(plainRuns(text), 15) / 2; if (s.clash([c[0] - w, c[1] - 8, c[0] + w, c[1] + 8]) > 8) s.label(c, text, { gap: r, size: 15 }); else s.text(c, text, { size: 15 }); };
  for (const o of spec.shapes) {
    const ink = inkOf(o, 'main');
    if (o.t === 'line' || o.t === 'arrow') {
      const a = at(o.from), b = at(o.to);
      if (!a || !b || Math.hypot(b[0] - a[0], b[1] - a[1]) < 1) return null;
      const arrow = o.t === 'arrow', i = arrow ? inkOf(o, 'accent') : ink;
      if (arrow) s.arrow(a, b, { ink: i, w: 2.4, head: 11, dash: o.dashed }); else s.line(a, b, { ink: i, dash: o.dashed });
      // A force is named at its tip, a side at its middle.
      if (o.label) late.push(() => { const u = Math.atan2(b[1] - a[1], b[0] - a[0]); s.label(arrow ? b : [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], o.label, { prefer: arrow ? u : Math.atan2((a[1] + b[1]) / 2 - heart[1], (a[0] + b[0]) / 2 - heart[0]), ink: i, gap: 7 }); });
    } else if (o.t === 'circle') {
      const c = at(o.at); if (!c) return null;
      s.path(circle(c, o.r * K), { ink, fill: o.fill ? 'soft' : '', dash: o.dashed });
      if (o.label) late.push(() => (o.r * K > 22 ? s.text(c, o.label, { size: 15 }) : s.label(c, o.label, { gap: o.r * K + 6 })));
    } else if (o.t === 'box') {
      const c = at(o.at); if (!c) return null;
      const a = (o.tilt || 0) * Math.PI / 180, w = o.w * K / 2, h = o.h * K / 2, q = [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => [c[0] + x * Math.cos(a) + y * Math.sin(a), c[1] - x * Math.sin(a) + y * Math.cos(a)]);
      s.path(q.map((p, i) => [i ? 'L' : 'M', ...p]).concat([['Z']]), { ink, fill: o.fill === false ? '' : 'soft' });
      if (o.label) late.push(() => name(c, o.label, 12));
    } else if (o.t === 'polygon' || o.t === 'curve') {
      const p = o.points.map(at); if (p.some((x) => !x)) return null;
      if (o.t === 'polygon') s.path(p.map((x, i) => [i ? 'L' : 'M', ...x]).concat([['L', ...p[0]], ['Z']]), { ink, fill: o.fill ? 'soft' : '' });
      else s.path(smooth(p), { ink, dash: o.dashed });
      if (o.label) late.push(() => { const m = o.t === 'polygon' ? p.reduce((t, x) => [t[0] + x[0] / p.length, t[1] + x[1] / p.length], [0, 0]) : p[Math.floor(p.length / 2)]; if (o.t === 'polygon') s.text(m, o.label, { size: 15 }); else s.label(m, o.label); });
    } else if (o.t === 'angle') {
      const v = at(o.at), a = at(o.from), b = at(o.to); if (!v || !a || !b) return null;
      const A = Math.atan2(a[1] - v[1], a[0] - v[0]), B = Math.atan2(b[1] - v[1], b[0] - v[0]), gap = Math.atan2(Math.sin(B - A), Math.cos(B - A));
      const sides = Math.min(Math.hypot(a[0] - v[0], a[1] - v[1]), Math.hypot(b[0] - v[0], b[1] - v[1])), r = Math.min(26, sides * 0.35), to = (t, k) => [v[0] + Math.cos(t) * k, v[1] + Math.sin(t) * k];
      if (o.right) {
        // Only a real right angle gets the square.
        if (Math.abs(Math.abs(gap) - Math.PI / 2) > 0.06) return null;
        const q = r * 0.55, p = to(A, q), z = to(B, q); s.path([['M', ...p], ['L', p[0] + z[0] - v[0], p[1] + z[1] - v[1]], ['L', ...z]], { ink: 'quiet', w: 1.6 });
      } else { const d = []; for (let i = 0; i <= 12; i++) d.push([i ? 'L' : 'M', ...to(A + gap * i / 12, r)]); s.path(d, { ink: 'gold', w: 1.8 }); }
      if (o.label) late.push(() => s.label(to(A + gap / 2, r * 0.6), o.label, { prefer: A + gap / 2, ink: 'gold', gap: r * 0.4 + 3 }));
    } else if (o.t === 'point') { const p = at(o.at); if (!p) return null; s.dot(p, 4, { ink: 'gold' }); if (o.label) late.push(() => s.label(p, o.label, { ink: 'main' })); }
    else if (o.t === 'text') { const p = at(o.at); if (!p) return null; late.unshift(() => s.text(p, o.label, { size: 15, ink })); }
  }
  // Labels last, so each one can see everything it has to keep clear of.
  for (const f of late) f();
  return s.items.length ? s : null;
}
function smooth(p) {
  const d = [['M', ...p[0]]];
  for (let i = 0; i + 1 < p.length; i++) { const a = p[i - 1] || p[i], b = p[i], c = p[i + 1], e = p[i + 2] || c; d.push(['C', b[0] + (c[0] - a[0]) / 6, b[1] + (c[1] - a[1]) / 6, c[0] - (e[0] - b[0]) / 6, c[1] - (e[1] - b[1]) / 6, ...c]); }
  return d;
}

module.exports = { diagram };
