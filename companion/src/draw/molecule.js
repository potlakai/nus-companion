// Molecules, reactions and curly arrows, from the atoms and bonds that chem/ worked out.
//
// mol: { atoms: [{ el, x, y, charge, h, map, lone, radical, cip }], bonds: [{ a, b, order, stereo, ez }] }
// with x and y in bond lengths, y up. Everything here is only about where ink goes.
'use strict';

const { Scene, runWidth, widthOf, reagentRuns } = require('./scene');

const BOND = 40, TEXT = 18, WIDE = 344, GAP = 34;
const HALOGEN = new Set(['F', 'Cl', 'Br', 'I']);
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]], add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k];
const len = (v) => Math.hypot(v[0], v[1]) || 1, unit = (v) => { const l = len(v); return [v[0] / l, v[1] / l]; };
const mid = (a, b) => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

// ---- pieces: one molecule each, moved and turned on its own ---------------------
function pieces(mol) {
  const home = mol.atoms.map((_, i) => i);
  const root = (i) => { while (home[i] !== i) i = home[i]; return i; };
  for (const b of mol.bonds) home[root(b.a)] = root(b.b);
  const by = new Map();
  mol.atoms.forEach((_, i) => { const r = root(i); if (!by.has(r)) by.set(r, []); by.get(r).push(i); });
  return [...by.values()].map((atoms) => ({ atoms, pos: new Map(atoms.map((i) => [i, [mol.atoms[i].x * BOND, -mol.atoms[i].y * BOND]])) }));
}
const turn = (piece, ang) => { const c = Math.cos(ang), s = Math.sin(ang); return { ...piece, pos: new Map([...piece.pos].map(([i, p]) => [i, [p[0] * c - p[1] * s, p[0] * s + p[1] * c]])) }; };
const extent = (piece) => { const v = [...piece.pos.values()], xs = v.map((p) => p[0]), ys = v.map((p) => p[1]); return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]; };

// ---- what is written at an atom ------------------------------------------------------
// Skeletal drawings: carbons are corners. When everything in the picture is small, every CH3
// is written out, as a textbook would, and the same way on both sides of the arrow.
const SMALL = 5;
const heaviest = (mol) => Math.max(...pieces(mol).map((p) => p.atoms.filter((i) => mol.atoms[i].el !== 'H').length));
function writer(mol, set, spelt) {
  // CH3O- and CH3MgBr keep their CH3 even beside a big molecule: a bare line would say too little.
  const tiny = set.atoms.filter((i) => mol.atoms[i].el !== 'H').length <= 3;
  const near = mol.atoms.map(() => []);
  mol.bonds.forEach((b, i) => { near[b.a].push([b.b, i]); near[b.b].push([b.a, i]); });
  return { near, label(i, pos) {
    const a = mol.atoms[i], n = near[i];
    const plain = a.el === 'C' && !a.charge && !a.radical && !a.isotope && n.length > 0 && !(n.length === 1 && (spelt || (tiny && a.h === 3)));
    if (plain) return null;
    const dir = n.reduce((s, [j]) => add(s, unit(sub(pos.get(j), pos.get(i)))), [0, 0]);
    const h = a.h ? [{ t: 'H' }].concat(a.h > 1 ? [{ t: String(a.h), k: 'sub' }] : []) : [];
    const q = a.charge ? [{ t: (Math.abs(a.charge) > 1 ? Math.abs(a.charge) : '') + (a.charge > 0 ? '+' : '−'), k: 'sup' }] : [];
    const el = (a.isotope ? [{ t: String(a.isotope), k: 'sup' }] : []).concat([{ t: a.el }]);
    // The hydrogens go on the side away from the bonds: HO- on the left end, -OH on the right.
    // On its own: H2O and HCl, but NH3 and HO- as OH-.
    const left = h.length > 0 && (n.length ? dir[0] > 0.3 : !a.charge && (a.el === 'O' || a.el === 'S' || HALOGEN.has(a.el)));
    const runs = left ? h.concat(el, q) : el.concat(h, q);
    // The bond meets the element's own letter, not the middle of the word.
    const lead = left ? runWidth(h, TEXT) : 0, own = widthOf(a.el, TEXT);
    return { runs, dx: -(lead + own / 2), w: runWidth(runs, TEXT), own };
  } };
}

// Bonds in rings, with the ring's middle: a double bond in a ring is drawn on the inside.
function ringCentres(mol, pos) {
  const near = mol.atoms.map(() => []);
  mol.bonds.forEach((b) => { near[b.a].push(b.b); near[b.b].push(b.a); });
  return mol.bonds.map((b) => {
    if (!pos.has(b.a)) return null;
    let paths = [[b.a]];
    for (let d = 0; d < 7 && paths.length < 400; d++) {
      const next = [];
      for (const p of paths) for (const j of near[p[p.length - 1]]) {
        if (p.length === 1 && j === b.b) continue;
        if (j === b.b) { const ring = p.concat(j), c = ring.reduce((s, i) => add(s, pos.get(i)), [0, 0]); return [c[0] / ring.length, c[1] / ring.length]; }
        if (!p.includes(j)) next.push(p.concat(j));
      }
      paths = next;
    }
    return null;
  });
}

// One set of pieces in place -> ink. Returns where everything ended up, for the arrows.
function ink(s, mol, set, o = {}) {
  const pos = set.pos, W = writer(mol, set, o.spelt), labels = new Map(), rings = ringCentres(mol, pos);
  for (const i of set.atoms) { const l = W.label(i, pos); if (l) labels.set(i, l); }
  // A bond stops short of the letters at its end.
  const stop = (i, toward) => {
    const p = pos.get(i), l = labels.get(i);
    if (!l) return p;
    const u = unit(sub(toward, p)), right = u[0] > 0;
    const wx = (right ? l.dx + l.w : -l.dx) + 3, hx = l.own / 2 + 3, hy = TEXT * 0.48 + 3;
    // Mostly sideways: past the whole word on that side. Mostly up or down: past the letter only.
    const w = Math.abs(u[0]) > 0.75 ? wx : hx;
    return add(p, u, Math.min(Math.abs(u[0]) > 1e-3 ? w / Math.abs(u[0]) : 1e9, Math.abs(u[1]) > 1e-3 ? hy / Math.abs(u[1]) : 1e9));
  };
  mol.bonds.forEach((b, k) => {
    if (!pos.has(b.a)) return;
    const A = pos.get(b.a), B = pos.get(b.b), a = stop(b.a, B), c = stop(b.b, A), u = unit(sub(B, A)), n = [-u[1], u[0]];
    if (b.stereo === 'wedge') return void s.path([['M', ...a], ['L', ...add(c, n, 4.5)], ['L', ...add(c, n, -4.5)], ['Z']], { w: 0, fill: 'solid' });
    if (b.stereo === 'hash') { for (let j = 0; j < 6; j++) { const p = add(a, sub(c, a), (j + 0.7) / 6), h = 0.8 + 4 * (j + 1) / 6; s.line(add(p, n, h), add(p, n, -h), { w: 1.8 }); } return; }
    if (b.order === 1) return void s.line(a, c, { dash: b.stereo === 'partial' });
    if (b.order === 3) { s.line(a, c); s.line(add(a, n, 5), add(c, n, 5), { w: 1.8 }); s.line(add(a, n, -5), add(c, n, -5), { w: 1.8 }); return; }
    const busy = (i, side) => W.near[i].some(([j, q]) => q !== k && (sub(pos.get(j), pos.get(i))[0] * n[0] + sub(pos.get(j), pos.get(i))[1] * n[1]) * side > 4);
    let side = 0;
    if (rings[k]) { const r = sub(rings[k], A); side = r[0] * n[0] + r[1] * n[1] > 0 ? 1 : -1; }
    else if (W.near[b.a].length > 1 && W.near[b.b].length > 1) side = (busy(b.a, 1) + busy(b.b, 1)) >= (busy(b.a, -1) + busy(b.b, -1)) ? 1 : -1;
    if (!side) { s.line(add(a, n, 2.8), add(c, n, 2.8)); s.line(add(a, n, -2.8), add(c, n, -2.8)); return; }
    s.line(a, c);
    const trim = (p, i, d) => (labels.has(i) ? p : add(p, u, d));
    s.line(add(trim(a, b.a, 5), n, 5.5 * side), add(trim(c, b.b, -5), n, 5.5 * side));
  });
  const halo = o.halo || new Set();
  for (const i of set.atoms) {
    const p = pos.get(i), l = labels.get(i);
    if (halo.has(i)) s.dot(p, 15, { ink: 'accent', soft: true });
    if (l) s.text([p[0] + l.dx, p[1]], l.runs, { size: TEXT, align: 'start' });
  }
  // Lone pairs, in the widest free gaps round the atom.
  const lone = new Map();
  for (const i of set.atoms) {
    const a = mol.atoms[i], want = o.dots && o.dots(i);
    if (!want || !(a.lone || a.radical)) continue;
    const p = pos.get(i), l = labels.get(i), spots = [];
    const taken = W.near[i].map(([j]) => { const v = sub(pos.get(j), p); return Math.atan2(v[1], v[0]); });
    if (l && a.h) taken.push(l.dx < -l.own * 0.6 ? Math.PI : 0);
    if (l && a.charge) taken.push(-Math.PI / 5);
    for (let k = 0; k < Math.min(4, a.lone) + (a.radical ? 1 : 0); k++) {
      let best = null;
      // Up, down and to the sides first: that is where people draw them.
      for (let d = 0; d < 24; d++) { const ang = d * Math.PI / 12, room = Math.min(Math.PI, ...taken.map((t) => Math.abs(Math.atan2(Math.sin(ang - t), Math.cos(ang - t))))), score = Math.min(room, 1.45) + (d % 6 ? 0 : 0.12); if (!best || score > best.score + 1e-9) best = { score, ang }; }
      taken.push(best.ang);
      const u = [Math.cos(best.ang), Math.sin(best.ang)], c = add(p, [u[0] * ((l ? l.own / 2 : 0) + 6.5), u[1] * (TEXT * 0.4 + 6)]), n = [-u[1], u[0]];
      const single = k >= a.lone;
      if (single) s.dot(c, 2); else { s.dot(add(c, n, 3.4), 1.7); s.dot(add(c, n, -3.4), 1.7); }
      spots.push({ c, u });
    }
    lone.set(i, spots);
  }
  return { labels, lone, pos };
}

// ---- curly arrows ---------------------------------------------------------------------
// ends: "lp:5" | "e:5" (one electron) | "b:1-2" | "a:2", by map number.
function end(text) { const m = /^(lp|e|b|a):(\d+)(?:-(\d+))?$/.exec(String(text)); return m ? { t: m[1], a: Number(m[2]), b: m[3] ? Number(m[3]) : 0 } : null; }

function curl(s, mol, at, arrow, byMap) {
  const f = end(arrow.from), t = end(arrow.to);
  if (!f || !t) return false;
  const P = (m) => at.pos.get(byMap.get(m));
  const bonded = (x, y) => mol.bonds.some((b) => (b.a === byMap.get(x) && b.b === byMap.get(y)) || (b.a === byMap.get(y) && b.b === byMap.get(x)));
  if (![f.a, f.b, t.a, t.b].every((m) => !m || P(m))) return false;
  const rim = (m, toward, gap = 6) => { const i = byMap.get(m), p = P(m), l = at.labels.get(i), u = unit(sub(toward, p)); return add(p, u, l ? Math.min((l.own / 2 + 3) / Math.max(Math.abs(u[0]), 0.01), (TEXT * 0.5 + 2) / Math.max(Math.abs(u[1]), 0.01)) + gap * 0.5 : gap); };
  // Where it points. A bond being made is reached at the atom that does not have the electrons yet.
  let to;
  if (t.t === 'b' && !bonded(t.a, t.b)) to = { atom: [f.a, f.b].includes(t.a) ? t.b : t.a };
  else if (t.t === 'b') to = { p: mid(P(t.a), P(t.b)), axis: unit(sub(P(t.b), P(t.a))) };
  else to = { atom: t.a };
  const goal = to.p || P(to.atom);
  let start = [];
  if (f.t === 'b') { const m = mid(P(f.a), P(f.b)), u = unit(sub(P(f.b), P(f.a))), n = [-u[1], u[0]]; start = [add(m, n, 4), add(m, n, -4)]; }
  else {
    const spots = at.lone.get(byMap.get(f.a)) || [];
    start = spots.length ? spots.map((x) => add(x.c, x.u, 4)) : [rim(f.a, goal)];
  }
  let best = null;
  // A bond's electrons going to an atom at its own end: a small hook that comes down on the letter.
  const own = f.t === 'b' && to.atom && [f.a, f.b].includes(to.atom);
  if (own) {
    const p = P(to.atom), from = P(to.atom === f.a ? f.b : f.a), u = unit(sub(p, from)), l = at.labels.get(byMap.get(to.atom));
    for (const side of [1, -1]) for (const lean of [0.15, 0.5, -0.2]) {
      const n = [-u[1] * side, u[0] * side], a = add(mid(p, from), n, 4), way = unit(add(n, u, lean));
      const z = add(p, way, l ? Math.min((l.own / 2 + 5) / Math.max(Math.abs(way[0]), 0.01), (TEXT * 0.5 + 4) / Math.max(Math.abs(way[1]), 0.01)) : 8), c = add(add(z, n, 17), u, -10);
      let cost = 0;
      for (let k = 2; k <= 14; k++) { const q = quad(a, c, z, k / 14); cost += s.clash([q[0] - 3, q[1] - 3, q[0] + 3, q[1] + 3]) * 0.5; }
      if (!best || cost < best.cost) best = { cost, a, c, z, bend: side };
    }
  } else for (const a of start) for (const bend of [0.35, -0.35, 0.55, -0.55, 0.85, -0.85, 1.2, -1.2]) {
    const d = sub(goal, a), L = len(d), n = [-d[1] / L, d[0] / L], lift = Math.max(20, L * Math.abs(bend)) * Math.sign(bend);
    const c = add(mid(a, goal), n, lift);
    // Come in from where the curve comes from.
    const z = to.p ? add(goal, [-to.axis[1], to.axis[0]], ((c[0] - goal[0]) * -to.axis[1] + (c[1] - goal[1]) * to.axis[0] > 0 ? 1 : -1) * 6) : rim(to.atom, c);
    let cost = Math.abs(bend) * 6 + L * 0.05;
    for (let k = 2; k <= 13; k++) { const q = quad(a, c, z, k / 14); cost += s.clash([q[0] - 3, q[1] - 3, q[0] + 3, q[1] + 3]) * 0.5; }
    // An arrow that has to bend back on itself is hard to read.
    if (len(sub(z, a)) < 16) cost += 12;
    if (!best || cost < best.cost) best = { cost, a, c, z, bend };
  }
  const { a, c, z } = best, ang = Math.atan2(z[1] - c[1], z[0] - c[0]), back = add(z, [Math.cos(ang), Math.sin(ang)], -6);
  s.path([['M', ...a], ['Q', ...c, ...back]], { ink: 'accent', w: 2.2, solid: false });
  for (let k = 1; k < 6; k++) s.segs.push([quad(a, c, back, (k - 1) / 5), quad(a, c, back, k / 5)]);
  s.head(z, ang, { ink: 'accent', size: 10, half: arrow.half ? (best.bend > 0 ? 1 : -1) : 0 });
  return true;
}
const quad = (a, c, b, t) => [(1 - t) * (1 - t) * a[0] + 2 * t * (1 - t) * c[0] + t * t * b[0], (1 - t) * (1 - t) * a[1] + 2 * t * (1 - t) * c[1] + t * t * b[1]];

// ---- a row of molecules -------------------------------------------------------------------
// arrows decide the order and the turn: what gives electrons stands beside what takes them,
// facing it, with the leaving group on the far side.
function row(mol, { arrows = [], marks = [], like = null, stereo = false, dots = null, ringed = null, spelt = heaviest(mol) <= SMALL } = {}) {
  const byMap = new Map(); mol.atoms.forEach((a, i) => { if (a.map) byMap.set(a.map, i); });
  let sets = pieces(mol);
  const of = (m) => sets.findIndex((p) => p.atoms.includes(byMap.get(m)));
  const links = [];
  for (const a of arrows) {
    const f = end(a.from), t = end(a.to);
    if (!f || !t) continue;
    const target = t.t === 'b' ? ([f.a, f.b].includes(t.a) ? t.b : t.a) : t.a;
    if (of(f.a) >= 0 && of(target) >= 0 && of(f.a) !== of(target)) links.push([f.a, target, byMap.get(f.a), byMap.get(target)]);
  }
  if (like) sets = sets.map((p) => align(p, mol, like));
  // Both ends of one piece meet both ends of the other, as in a Diels-Alder: each is drawn the way
  // it will sit in the ring that forms, a little pulled apart.
  const ring = links.length > 1 && sets.length === 2 && ringed && mol.atoms.every((a) => a.map && ringed.has(a.map));
  if (ring) {
    sets = sets.map((p) => ({ ...p, pos: new Map(p.atoms.map((i) => [i, ringed.get(mol.atoms[i].map)])) }));
    const c = sets.map((p) => { const v = [...p.pos.values()]; return v.reduce((t, q) => add(t, q, 1 / v.length), [0, 0]); }), turned = -Math.atan2(c[1][1] - c[0][1], c[1][0] - c[0][0]);
    sets = sets.map((p) => turn(p, turned));
  } else if (links.length) {
    // Givers to the left of takers.
    const order = [], seen = new Set();
    const visit = (i) => { if (seen.has(i)) return; seen.add(i); for (const [f, t] of links) if (of(t) === i) visit(of(f)); order.push(i); };
    sets.forEach((_, i) => visit(i));
    const faced = sets.map((p, i) => {
      const mine = links.filter(([f, t]) => of(f) === i || of(t) === i);
      if (!mine.length || p.atoms.length < 2) return p;
      let best = null;
      for (let k = 0; k < 12; k++) {
        const q = turn(p, k * Math.PI / 6), e = extent(q);
        let cost = (e[3] - e[1]) * 0.35 + (k % 2 ? 6 : 0) + (k ? 2 : 0);
        for (const [f, , fi, ti] of mine) { const gives = of(f) === i, at = q.pos.get(gives ? fi : ti); cost += gives ? e[2] - at[0] : at[0] - e[0]; cost += Math.abs(at[1] - (e[1] + e[3]) / 2) * 0.3;
          // Backside attack: what leaves goes straight on, away from what comes in.
          const out = gives ? null : arrows.map((a) => [end(a.from), end(a.to)]).find(([x, y]) => x.t === 'b' && y.t === 'a' && [x.a, x.b].map((m) => byMap.get(m)).includes(ti) && q.pos.has(byMap.get(y.a)) && single(mol, byMap.get(x.a), byMap.get(x.b)));
          if (out) { const z = q.pos.get(byMap.get(out[1].a)); cost += Math.abs(z[1] - at[1]) * 0.8 + Math.max(0, at[0] - z[0]) * 2; } }
        if (!best || cost < best.cost) best = { cost, q };
      }
      return best.q;
    });
    sets = order.map((i) => faced[i]);
  }
  // Side by side, the linked atoms level with each other.
  const drawn = sets.map((set) => { const s = new Scene(); return { set, s, at: null }; });
  const all = new Scene(), merged = { labels: new Map(), lone: new Map(), pos: new Map() }, halo = new Set(marks.map((m) => byMap.get(m.atom)));
  let x = 0;
  drawn.forEach((d, i) => {
    d.at = ink(d.s, mol, d.set, { halo, dots, spelt });
    const b = d.s.bounds();
    const link = i ? links.find(([, , f, t]) => (merged.pos.has(f) && d.set.pos.has(t)) || (merged.pos.has(t) && d.set.pos.has(f))) : null;
    let dy = -(b[1] + b[3]) / 2;
    if (ring) dy = 0; else if (link) { const [, , f, t] = link, there = merged.pos.get(f) || merged.pos.get(t), here = d.set.pos.get(t) || d.set.pos.get(f); dy = there[1] - here[1]; }
    if (i && !links.length) { all.text([x + 13, 0], '+', { size: 20, ink: 'quiet' }); x += 26 + 10; } else if (i) x += GAP + (ring ? 6 : 0);
    const dx = x - b[0];
    all.put(d.s, dx, dy);
    for (const [k, v] of d.at.labels) merged.labels.set(k, v);
    for (const [k, v] of d.at.lone) merged.lone.set(k, v.map((z) => ({ u: z.u, c: add(z.c, [dx, dy]) })));
    for (const [k, v] of d.set.pos) merged.pos.set(k, add(v, [dx, dy]));
    x = all.bounds()[2] + (links.length ? 0 : 10);
  });
  if (!arrows.every((a) => curl(all, mol, merged, a, byMap))) return null;
  if (stereo) {
    mol.atoms.forEach((a, i) => { if (a.cip === 'R' || a.cip === 'S') all.label(merged.pos.get(i), '(' + a.cip + ')', { ink: 'gold', gap: 8, strong: true }); });
    mol.bonds.forEach((b) => { if (b.ez === 'E' || b.ez === 'Z') all.label(mid(merged.pos.get(b.a), merged.pos.get(b.b)), '(' + b.ez + ')', { ink: 'gold', gap: 9, strong: true }); });
  }
  for (const m of marks) { const p = merged.pos.get(byMap.get(m.atom)); if (!p) return null; if (m.text) all.label(p, m.text, { gap: 16, ink: 'accent' }); }
  return { s: all, pos: merged.pos, byMap };
}

const single = (mol, a, b) => mol.bonds.some((x) => x.order === 1 && ((x.a === a && x.b === b) || (x.a === b && x.b === a)));

// The product turned to sit the way the starting material did, so the eye can follow the atoms.
function align(piece, mol, like) {
  const pairs = piece.atoms.map((i) => [piece.pos.get(i), like.get(mol.atoms[i].map)]).filter((p) => p[1]);
  if (pairs.length < 2) return piece;
  const c = (k) => { const s = pairs.reduce((t, p) => add(t, p[k]), [0, 0]); return [s[0] / pairs.length, s[1] / pairs.length]; }, c0 = c(0), c1 = c(1);
  let X = 0, Y = 0;
  for (const [p, q] of pairs) { const a = sub(p, c0), b = sub(q, c1); X += a[0] * b[0] + a[1] * b[1]; Y += a[0] * b[1] - a[1] * b[0]; }
  return turn(piece, Math.round(Math.atan2(Y, X) / (Math.PI / 6)) * Math.PI / 6);
}

function molecule(spec, layout) {
  const mol = layout(spec.smiles);
  const r = mol && row(mol, { marks: spec.marks, stereo: spec.stereo, dots: spec.lone ? () => true : null });
  return r && r.s;
}

// from -> to, on one line when it fits and on two when it does not.
function reaction(spec, layout) {
  const from = layout(spec.from), to = spec.to ? layout(spec.to) : null;
  if (!from || (spec.to && !to)) return null;
  const arrows = spec.arrows || [];
  const used = new Set(arrows.flatMap((a) => [end(a.from), end(a.to)].filter(Boolean).flatMap((e) => [e.a, e.b])));
  // Halogens carry three pairs each: drawn only where they matter.
  const dots = (mol) => (arrows.length ? (i) => mol.atoms[i].el !== 'C' && (!HALOGEN.has(mol.atoms[i].el) || used.has(mol.atoms[i].map) || mol.atoms[i].charge) || used.has(mol.atoms[i].map) : null);
  const spelt = Math.max(heaviest(from), to ? heaviest(to) : 0) <= SMALL;
  const ringed = to && new Map(to.atoms.filter((x) => x.map).map((x) => [x.map, [x.x * BOND, -x.y * BOND]]));
  const a = row(from, { arrows, spelt, ringed, marks: spec.marks, dots: dots(from) });
  if (!a) return null;
  if (!to) return a.s;
  const like = new Map([...a.byMap].map(([m, i]) => [m, a.pos.get(i)]));
  const b = row(to, { like, spelt, dots: dots(to), stereo: spec.stereo });
  if (!b) return null;
  const s = new Scene(), A = a.s.bounds(), B = b.s.bounds(), h = (x) => (x[1] + x[3]) / 2, wa = A[2] - A[0], wb = B[2] - B[0];
  const over = spec.over ? new Scene().text([0, 0], reagentRuns(spec.over), { size: 14, ink: 'quiet' }) : null, under = spec.under ? new Scene().text([0, 0], reagentRuns(spec.under), { size: 14, ink: 'quiet' }) : null;
  const say = Math.max(44, ...[over, under].filter(Boolean).map((x) => x.bounds()[2] - x.bounds()[0] + 14));
  s.put(a.s, -A[0], -h(A));
  const one = wa + wb + say + 32 <= WIDE, x = one ? wa + 16 : 0, y = one ? 0 : (A[3] - A[1]) / 2 + (B[3] - B[1]) / 2 + 26;
  if (spec.both) { s.arrow([x, y - 4], [x + say, y - 4], { ink: 'quiet', head: 8 }); s.arrow([x + say, y + 4], [x, y + 4], { ink: 'quiet', head: 8 }); }
  else s.arrow([x, y], [x + say, y], { ink: 'quiet' });
  if (over) s.put(over, x + say / 2 - 2, y - 15);
  if (under) s.put(under, x + say / 2 - 2, y + 16);
  s.put(b.s, x + say + 16 - B[0], y - h(B));
  return s;
}

module.exports = { molecule, reaction, row, end };
