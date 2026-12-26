// Newman projections, chairs and energy diagrams. Axial or equatorial, staggered or
// eclipsed: worked out here from up/down and an angle, never taken from the model.
'use strict';

const { Scene, chemRuns, reagentRuns } = require('./scene');
const polar = (r, deg) => [r * Math.cos(deg * Math.PI / 180), -r * Math.sin(deg * Math.PI / 180)];

// spec: { front: [3], back: [3], turn } , groups clockwise from the top; turn: degrees the back is turned on from the front, clockwise.
function newman(spec) {
  const s = new Scene(), R = 44, OUT = 78;
  // Exactly behind, the back groups would be hidden: they are drawn a little to one side, as on paper.
  const near = ((spec.turn % 120) + 120) % 120, shown = spec.turn + (near < 10 ? 20 - near : near > 110 ? 140 - near : 0);
  s.path(circle([0, 0], R), { ink: 'main' });
  const hid = near < 10 || near > 110;
  const put = (g, deg, from, bold) => { const at = polar(OUT + (hid && !bold ? 20 : 0), deg), k = polar(from, deg); s.line(k, at, { w: bold ? 2.4 : 2, ink: bold ? 'main' : 'quiet' }); const u = polar(1, deg), runs = chemRuns(g), w = widthOfRuns(runs) / 2 + 5; s.text([at[0] + u[0] * w + u[0] * 2, at[1] + u[1] * 14], runs, { size: 17, ink: bold ? 'main' : 'quiet' }); };
  spec.back.forEach((g, i) => put(g, 90 - i * 120 - shown, R, false));
  spec.front.forEach((g, i) => put(g, 90 - i * 120, 0, true));
  s.dot([0, 0], 3.5);
  return s;
}
const { runWidth } = require('./scene');
const widthOfRuns = (runs) => runWidth(runs, 17);
const circle = (c, r) => { const k = 0.5523 * r, [x, y] = c; return [['M', x + r, y], ['C', x + r, y + k, x + k, y + r, x, y + r], ['C', x - k, y + r, x - r, y + k, x - r, y], ['C', x - r, y - k, x - k, y - r, x, y - r], ['C', x + k, y - r, x + r, y - k, x + r, y], ['Z']]; };

// spec: { groups: [{ at: 1-6, up, text }], flip } . A real chair in three dimensions, seen from a little above.
function oneChair(spec, flipped) {
  const s = new Scene(), K = 58, spin = (flipped ? -9 : 9) * Math.PI / 180, tilt = 13 * Math.PI / 180;
  const see = ([x, y, z]) => { const X = x * Math.cos(spin) - y * Math.sin(spin), Y = x * Math.sin(spin) + y * Math.cos(spin); return [X * K, -(z * Math.cos(tilt) + Y * Math.sin(tilt)) * K]; };
  // Carbon 1 on the right, numbered round the ring.
  const ring = Array.from({ length: 6 }, (_, i) => { const a = -i * Math.PI / 3, high = (i % 2 === 0) !== flipped; return { p: [Math.cos(a) * 1.0, Math.sin(a) * 1.0, high ? 0.17 : -0.17], a, high }; });
  ring.forEach((c, i) => s.line(see(c.p), see(ring[(i + 1) % 6].p), { w: 2.2 }));
  const kinds = [];
  for (const g of [...spec.groups].sort((a, b) => a.at - b.at)) {
    const c = ring[g.at - 1], axial = g.up === c.high;
    kinds.push(axial ? 'axial' : 'equatorial');
    const v = axial ? [0, 0, g.up ? 0.62 : -0.62] : [Math.cos(c.a) * 0.6, Math.sin(c.a) * 0.6, g.up ? 0.2 : -0.2];
    const a = see(c.p), b = see(c.p.map((n, k) => n + v[k])), d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, u = [(b[0] - a[0]) / d, (b[1] - a[1]) / d];
    const end = [a[0] + u[0] * Math.max(d, 24), a[1] + u[1] * Math.max(d, 24)], runs = chemRuns(g.text), w = widthOfRuns(runs) / 2 + 4;
    s.line(a, end, { ink: axial ? 'accent' : 'gold' });
    s.text([end[0] + u[0] * w, end[1] + u[1] * 12], runs, { size: 17 });
  }
  for (const [i, c] of ring.entries()) if (spec.numbers || spec.groups.some((g) => g.at === i + 1)) { const p = see(c.p), l = Math.hypot(...p) || 1; s.label(p, String(i + 1), { size: 12, gap: 5, prefer: Math.atan2(-p[1] / l, -p[0] / l) }); }
  return { s, kinds };
}
function chair(spec) {
  const one = oneChair(spec, spec.start === 'flipped');
  const named = (x) => { const b = x.s.bounds(), t = new Scene().put(x.s, -b[0], -(b[1] + b[3]) / 2), e = t.bounds(); t.text([(e[0] + e[2]) / 2, e[3] + 16], spec.groups.map((g, i) => x.kinds[i]).join(', '), { size: 13, ink: 'quiet' }); return t; };
  if (!spec.flip) return named(one);
  const two = named(oneChair(spec, spec.start !== 'flipped')), s = named(one), b = s.bounds(), c = two.bounds(), y = b[3] + 20 - c[1];
  // One above the other: two chairs side by side are too small to read on the card.
  s.arrow([(b[0] + b[2]) / 2 - 5, b[3] + 6], [(b[0] + b[2]) / 2 - 5, b[3] + 34], { ink: 'quiet', head: 7 });
  s.arrow([(b[0] + b[2]) / 2 + 5, b[3] + 34], [(b[0] + b[2]) / 2 + 5, b[3] + 6], { ink: 'quiet', head: 7 });
  return s.put(two, 0, y + 20);
}

// spec: { levels: [{ e, label }], gaps: [{ from, to, label }], xlabel }
function energy(spec) {
  const s = new Scene(), W = 320, H = 190, es = spec.levels.map((l) => l.e), lo = Math.min(...es), hi = Math.max(...es);
  if (!(hi > lo) || es.length < 2) return null;
  const n = es.length, x = (i) => 34 + (W - 68) * i / (n - 1), y = (e) => H - 24 - (H - 60) * (e - lo) / (hi - lo);
  s.arrow([0, H], [0, 0], { ink: 'quiet', w: 1.5, head: 7 });
  s.arrow([0, H], [W + 6, H], { ink: 'quiet', w: 1.5, head: 7 });
  s.text([4, -12], 'Energy', { size: 13, ink: 'quiet', align: 'start' });
  s.text([W, H + 14], spec.xlabel || 'Reaction progress', { size: 13, ink: 'quiet', align: 'end' });
  const d = [['M', x(0) - 22, y(es[0])], ['L', x(0), y(es[0])]];
  for (let i = 1; i < n; i++) { const m = (x(i) - x(i - 1)) * 0.5; d.push(['C', x(i - 1) + m, y(es[i - 1]), x(i) - m, y(es[i]), x(i), y(es[i])]); }
  d.push(['L', x(n - 1) + 22, y(es[n - 1])]);
  s.path(d, { ink: 'accent', w: 2.6, solid: false });
  for (let i = 1; i < n; i++) for (let k = 0; k < 12; k++) { const at = (t) => { const e = t * t * (3 - 2 * t); return [x(i - 1) + (x(i) - x(i - 1)) * t, y(es[i - 1]) + (y(es[i]) - y(es[i - 1])) * e]; }; s.segs.push([at(k / 12), at((k + 1) / 12)]); }
  for (const g of spec.gaps) {
    const a = spec.levels[g.from], b = spec.levels[g.to];
    if (!a || !b || a.e === b.e) return null;
    const X = x(g.to);
    s.line([x(g.from), y(a.e)], [X + 12, y(a.e)], { ink: 'quiet', w: 1.2, dash: true });
    s.arrow([X, y(a.e)], [X, y(b.e) + (b.e > a.e ? 5 : -5)], { ink: 'gold', w: 1.8, head: 8 });
    if (g.label) s.label([X, (y(a.e) + y(b.e)) / 2], g.label, { prefer: 0, ink: 'gold', gap: 8 });
  }
  spec.levels.forEach((l, i) => { if (l.label) { const top = (es[i - 1] === undefined || l.e >= es[i - 1]) && (es[i + 1] === undefined || l.e >= es[i + 1]); s.label([x(i), y(l.e)], reagentRuns(l.label), { prefer: top ? -Math.PI / 2 : Math.PI / 2, ink: 'main', gap: 8, size: 14, within: [2, -4, W + 14, H - 2] }); } });
  return s;
}

module.exports = { newman, chair, energy, circle };
