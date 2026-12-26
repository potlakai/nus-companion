// From how a stereocentre looks on the page to which hand it is.
//
// Reading wedges is easy for a model; turning them into R or S in its head is
// where it goes wrong. So it only says what it sees, and this does the turning:
//   { atom: 2, clockwise: [1, 3, 4], wedge: [4], dash: [] }
// clockwise: the atoms joined to atom 2, in clockwise order as drawn (numbers are
// atom map numbers). wedge: those that come toward the viewer. dash: those that go
// back. An atom that is only in wedge or dash is straight in front or straight
// behind, as in a Newman projection. A hydrogen nobody drew is left out.
//   { bond: [2, 3], same: [1, 4] }   or   { bond: [2, 3], across: [1, 4] }
// is a double bond with those two groups on the same side, or on opposite sides.
'use strict';

const { clone, byMap, neighbours, bondBetween, called } = require('./kit');

const nums = (x) => (Array.isArray(x) ? x : x == null ? [] : [x]).map(Number).filter(Number.isInteger);

// Sign of the turn from a to b to c, seen from d's far side.
function turn(p, order) {
  const [a, b, c, d] = order.map((i) => p.get(i)), v = (q) => [q[0] - d[0], q[1] - d[1], q[2] - d[2]];
  const [x, y, z] = [v(a), v(b), v(c)];
  return x[0] * (y[1] * z[2] - y[2] * z[1]) - x[1] * (y[0] * z[2] - y[2] * z[0]) + x[2] * (y[0] * z[1] - y[1] * z[0]);
}

function centre(g, see) {
  const i = byMap(g, Number(see.atom));
  if (i < 0) return 'there is no atom numbered ' + see.atom;
  const joined = neighbours(g, i), at = (list) => nums(list).map((n) => byMap(g, n));
  const ring = at(see.clockwise), wedge = at(see.wedge), dash = at(see.dash);
  const all = [...new Set([...ring, ...wedge, ...dash])];
  const name = called(g, i);
  if (all.some((k) => !joined.includes(k))) return 'the drawing notes for ' + name + ' name an atom that is not joined to it';
  if (all.length !== joined.length || joined.length < 3 || joined.length + g.atoms[i].h !== 4) return 'the drawing notes for ' + name + ' do not name all its groups';
  if (!wedge.length && !dash.length) return 'the drawing notes for ' + name + ' say no wedge and no dash';
  if (wedge.some((k) => dash.includes(k))) return 'the drawing notes for ' + name + ' have one group both ways';
  const p = new Map();
  // Clockwise on the page, x to the right, y up, z toward the viewer.
  ring.forEach((k, n) => { const t = Math.PI / 2 - (2 * Math.PI * n) / ring.length; p.set(k, [Math.cos(t), Math.sin(t), (wedge.includes(k) ? 1 : 0) - (dash.includes(k) ? 1 : 0)]); });
  for (const k of all) if (!p.has(k)) p.set(k, [0, 0, wedge.includes(k) ? 1.5 : -1.5]);
  const order = joined.slice();
  if (order.length === 3) { const s = [0, 1, 2].map((ax) => -order.reduce((n, k) => n + p.get(k)[ax], 0)); p.set(-1, s); order.push(-1); }
  const t = turn(p, order);
  if (Math.abs(t) < 1e-6) return 'the wedges and dashes at ' + name + ' do not settle it';
  g.atoms[i].stereo = t > 0 ? 'ccw' : 'cw';
  return '';
}

function double(g, see) {
  const [a, b] = nums(see.bond).map((n) => byMap(g, n)), together = nums(see.same).length > 0;
  const [x, y] = nums(together ? see.same : see.across).map((n) => byMap(g, n));
  const bond = a >= 0 && b >= 0 ? bondBetween(g, a, b) : null;
  if (!bond || bond.bo !== 2) return 'the drawing notes name a double bond that is not there';
  const near = (end, k) => k >= 0 && k !== a && k !== b && Boolean(bondBetween(g, end, k));
  const ends = near(bond.a, x) && near(bond.b, y) ? [x, y] : near(bond.a, y) && near(bond.b, x) ? [y, x] : null;
  if (!ends) return 'the drawing notes for a double bond name atoms that are not on it';
  bond.stereo = together ? 'cis' : 'trans'; bond.stereoAtoms = ends;
  return '';
}

// Numbered as a name is: along the longest carbon chain, from either end, then the groups on it.
function chainNumbers(g) {
  if (g.bonds.length >= g.atoms.length || g.atoms.length > 20) return [];
  let best = [];
  const walk = (path) => { if (path.length > best.length) best = path; for (const k of neighbours(g, path[path.length - 1])) if (g.atoms[k].z === 6 && !path.includes(k)) walk([...path, k]); };
  g.atoms.forEach((a, i) => { if (a.z === 6) walk([i]); });
  return [best, best.slice().reverse()].map((chain) => {
    const order = chain.slice();
    for (let n = 0; n < order.length; n++) for (const k of neighbours(g, order[n])) if (!order.includes(k)) order.push(k);
    return order;
  });
}

// Notes that use numbers the SMILES does not have: every sensible way to number it that all the
// notes fit. fits(graph) picks between two, such as the ends of a chain.
function asDrawn(graph, notes, fits = () => true) {
  const said = (Array.isArray(notes) ? notes : []).length > 0;
  if (!said || graph.atoms.some((a) => a.map)) return fromNotes(graph, notes);
  const ways = [graph.atoms.map((_, i) => i), ...chainNumbers(graph)].filter((o) => o.length === graph.atoms.length).map((order) => {
    const g = clone(graph);
    order.forEach((i, n) => { g.atoms[i].map = n + 1; });
    return fromNotes(g, notes);
  });
  const good = ways.filter((w) => !w.why.length);
  return good.find((w) => fits(w.graph)) || good[0] || ways[0];
}

// -> { graph, why: [...] }: the structure with its stereochemistry as drawn. A note
// that makes no sense is reported and leaves that atom as the SMILES had it.
function fromNotes(graph, notes) {
  const g = clone(graph), why = [];
  for (const see of (Array.isArray(notes) ? notes : []).slice(0, 24)) {
    if (!see || typeof see !== 'object') continue;
    const no = see.bond ? double(g, see) : centre(g, see);
    if (no) why.push(no);
  }
  return { graph: g, why };
}

module.exports = { asDrawn };
