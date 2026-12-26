// Curly arrows, done as bookkeeping: move the electrons each arrow says, and see
// what is left. So a mechanism is not taken on trust: the arrows must give the
// structure drawn after them, and no atom may end up with too many electrons.
//
// An arrow is { from, to, half? }. An end is "lp:5" (a lone pair on atom 5),
// "b:1-2" (a bond, or the bond being made) or "a:2" (an atom). Numbers are the
// atom map numbers in the SMILES. half is a fishhook: one electron, not two.
'use strict';

const { clone, flip, byMap, bondBetween, neighbours, bondSum, unshared, called, OUTER } = require('./kit');

const FULL = { 1: 2, 5: 8, 6: 8, 7: 8, 8: 8, 9: 8 };   // the most electrons round an atom that cannot go past it
const MAX_ARROWS = 12;

function end(text, g) {
  const m = /^\s*(?:(lp|e|a):(\d+)|b:(\d+)-(\d+))\s*$/.exec(String(text || ''));
  if (!m) return { why: '"' + String(text).slice(0, 20) + '" is not an arrow end' };
  const nums = (m[1] ? [m[2]] : [m[3], m[4]]).map(Number), at = nums.map((n) => byMap(g, n));
  const lost = at.findIndex((i) => i < 0);
  if (lost >= 0) return { why: 'there is no atom numbered ' + nums[lost] };
  if (!m[1] && at[0] === at[1]) return { why: 'a bond needs two different atoms' };
  return { kind: m[1] ? (m[1] === 'a' ? 'a' : 'lp') : 'b', at };
}

// Is the order of these two lists of neighbours an odd number of swaps apart?
function odd(from, to) {
  const p = from.map((x) => to.indexOf(x));
  let swaps = 0;
  for (let i = 0; i < p.length; i++) while (p[i] !== i) { const j = p[i]; [p[i], p[j]] = [p[j], p[i]]; swaps++; }
  return swaps % 2 === 1;
}

// -> { ok, why, graph, turned, loose }. turned: atoms whose shape was turned over by a
// backside attack. loose: atoms where the arrows alone do not settle the stereochemistry.
function push(before, arrows) {
  const list = Array.isArray(arrows) ? arrows.slice(0, MAX_ARROWS) : [];
  if (!list.length) return { ok: false, why: 'there are no arrows' };
  const g = clone(before), free = g.atoms.map((_, i) => unshared(before, i)), moved = new Map();
  const no = (why) => ({ ok: false, why });
  const key = (a, b) => (a < b ? a + '-' + b : b + '-' + a);
  const order = (a, b, by) => moved.set(key(a, b), (moved.get(key(a, b)) || 0) + by);
  for (const [n, arrow] of list.entries()) {
    const A = 'arrow ' + (n + 1), by = arrow && arrow.half ? 1 : 2;
    const from = end(arrow && arrow.from, before), to = end(arrow && arrow.to, before);
    if (from.why || to.why) return no(A + ': ' + (from.why || to.why));
    if (from.kind === 'a') return no(A + ' starts at an atom: electrons come from a lone pair or a bond');
    if (from.kind === 'lp') {
      const x = from.at[0];
      if (free[x] == null) return no(A + ' starts at a metal');
      if (free[x] < by) return no(A + ': ' + called(before, x) + ' has no lone pair to give');
      free[x] -= by;
      const other = to.kind === 'a' ? to.at[0] : to.at.find((i) => i !== x);
      if (other === x) return no(A + ' starts and ends on the same atom');
      if (to.kind === 'b' && !to.at.includes(x)) return no(A + ': a lone pair on ' + called(before, x) + ' can only make a bond to that atom');
      order(x, other, by / 2);
    } else {
      const [x, y] = from.at, bond = bondBetween(before, x, y);
      if (!bond) return no(A + ': there is no bond between ' + called(before, x) + ' and ' + called(before, y));
      order(x, y, -by / 2);
      if (to.kind === 'a') {
        if (!to.at.some((i) => from.at.includes(i))) return no(A + ': say which atom makes the new bond, as in b:' + before.atoms[y].map + '-' + before.atoms[to.at[0]].map);
        if (free[to.at[0]] != null) free[to.at[0]] += by;
      } else {
        if (!to.at.some((i) => from.at.includes(i))) return no(A + ': the new bond must share an atom with the bond the electrons leave');
        if (key(...to.at) === key(x, y)) return no(A + ' starts and ends at the same bond');
        order(to.at[0], to.at[1], by / 2);
      }
    }
  }
  // The new bonds.
  const touched = new Set();
  for (const [k, by] of moved) {
    if (!by) continue;
    const [a, b] = k.split('-').map(Number), bond = bondBetween(g, a, b), now = (bond ? bond.bo : 0) + by;
    if (now < 0) return no('more electrons leave the bond between ' + called(before, a) + ' and ' + called(before, b) + ' than it has');
    if (now !== Math.round(now)) return no('the bond between ' + called(before, a) + ' and ' + called(before, b) + ' is left with an odd electron: a one-electron arrow is missing');
    if (now > 3) return no('there would be ' + now + ' bonds between ' + called(before, a) + ' and ' + called(before, b));
    if (bond) bond.bo = now; else g.bonds.push({ a, b, bo: now, stereo: '' });
    touched.add(a); touched.add(b);
  }
  g.bonds = g.bonds.filter((b) => b.bo > 0);
  // Charges, from the electrons each atom has now, and the octet rule.
  for (let i = 0; i < g.atoms.length; i++) {
    const a = g.atoms[i];
    if (OUTER[a.z] == null) { if (touched.has(i)) a.chg = before.atoms[i].chg - (bondSum(g, i) - bondSum(before, i)); continue; }
    a.chg = OUTER[a.z] - free[i] - bondSum(g, i);
    a.rad = Math.abs(free[i] % 2);
    const round = free[i] + 2 * bondSum(g, i);
    if (FULL[a.z] && round > FULL[a.z] && touched.has(i)) return no(called(before, i) + ' would have ' + round + ' electrons round it, and ' + FULL[a.z] + ' is the most it can hold: ' + (a.z === 1 ? 'break its other bond' : 'something must leave, or a pi bond must open, as the new bond forms'));
  }
  // Stereochemistry. One group in as another leaves is a backside attack: the atom turns over.
  const turned = [], loose = [];
  let remade = false;   // a double bond is new or gone: E or Z is then not settled by the arrows
  for (let i = 0; i < g.atoms.length; i++) {
    const a = g.atoms[i];
    const was = neighbours(before, i), is = neighbours(g, i);
    const out = was.filter((x) => !is.includes(x)), came = is.filter((x) => !was.includes(x));
    if (!out.length && !came.length) continue;
    if (!a.stereo) { if (is.length + a.h === 4 || g.bonds.some((b) => b.bo === 2 && (b.a === i || b.b === i))) loose.push(i); continue; }
    if (out.length === 1 && came.length === 1) {
      const want = was.map((x) => (x === out[0] ? came[0] : x));
      a.stereo = odd(want, is) ? a.stereo : flip[a.stereo];
      turned.push(i);
    } else { a.stereo = ''; if (is.length + a.h === 4) loose.push(i); }
  }
  for (const b of g.bonds) {
    const had = bondBetween(before, b.a, b.b), same = had && had.bo === b.bo;
    if (b.stereo && !(same && (b.stereoAtoms || []).every((s) => bondBetween(g, b.a, s) || bondBetween(g, b.b, s)))) { b.stereo = ''; delete b.stereoAtoms; }
    if (b.bo === 2 && !same) { loose.push(b.a, b.b); remade = true; }
  }
  return { ok: true, why: '', graph: g, turned, loose: [...new Set(loose)], remade };
}

// "b:4-5" to "a:6" is how people draw it, and it leaves open whether atom 4 or 5 makes the
// bond. Every reading of such arrows, as lists that say it.
function readings(arrows, g) {
  let all = [[]];
  for (const arrow of Array.isArray(arrows) ? arrows.slice(0, MAX_ARROWS) : []) {
    const b = /^\s*b:(\d+)-(\d+)\s*$/.exec(String((arrow && arrow.from) || '')), a = /^\s*a:(\d+)\s*$/.exec(String((arrow && arrow.to) || ''));
    const open = b && a && a[1] !== b[1] && a[1] !== b[2] && byMap(g, Number(a[1])) >= 0;
    const ways = open ? [b[1], b[2]].map((x) => ({ ...arrow, to: 'b:' + x + '-' + a[1] })) : [arrow];
    all = all.flatMap((list) => ways.map((w) => [...list, w])).slice(0, 16);
  }
  return all;
}

// Do the arrows on `from` give `to`? to may leave out what is not followed (the leaving
// group, a counterion). -> { ok, why, gives, turned, product }
function checkStep(kit, step) {
  const from0 = kit.read(step && step.from), ways = from0.ok ? readings(step.arrows, from0.graph) : [step && step.arrows];
  const tried = ways.map((arrows) => checkArrows(kit, { ...step, arrows }));
  // None holds: the reason that says most is a wrong product, not an atom that is too full.
  return tried.find((r) => r.ok) || tried.find((r) => r.gives) || tried[0];
}
function checkArrows(kit, step) {
  const from = kit.read(step && step.from), to = kit.read(step && step.to);
  if (!from.ok) return { ok: false, why: 'the starting structure is not possible: ' + from.why };
  if (!to.ok) return { ok: false, why: 'the structure after the arrows is not possible: ' + to.why };
  const r = push(from.graph, step.arrows);
  if (!r.ok) return { ok: false, why: r.why };
  const split = (g, opts) => (kit.canon(g, opts) || '').split('.').filter(Boolean);
  const gives = split(r.graph), left = split(r.graph, { flat: true });
  if (!left.length) return { ok: false, why: 'the arrows do not give a possible structure' };
  for (const piece of split(to.graph, { flat: true })) {
    const at = left.indexOf(piece);
    if (at < 0) return { ok: false, why: 'the arrows give ' + gives.join(' and ') + ', not ' + piece, gives };
    left.splice(at, 1);
  }
  // Same atoms joined the same way. Now the three dimensions, where the arrows settle them.
  const turned = r.turned.map((i) => called(r.graph, i));
  const pool = gives.slice(), wrong = split(to.graph).filter((p) => { const at = pool.indexOf(p); if (at >= 0) pool.splice(at, 1); return at < 0; });
  if (wrong.length && r.turned.length && !r.loose.length && kit.facts(to.graph).hasStereo) return { ok: false, why: 'a backside attack turns ' + turned.join(' and ') + ' over, which gives ' + gives.join(' and ') + ', not ' + wrong.join(' and '), gives, turned };
  // A double bond no arrow touches keeps its E or Z.
  if (wrong.length && !r.remade) {
    const flat = (g) => kit.flattened(g), marks = (g) => kit.stereo(flat(g)).filter((x) => x.atoms.length === 2 && /^[EZ]$/.test(x.is)).map((x) => x.is).sort().join();
    const is = marks(r.graph), said = marks(to.graph);
    if (is && said && is.length === said.length && is !== said) return { ok: false, why: 'no arrow touches the double bond, so it keeps its shape and is ' + is + ': the arrows give ' + gives.join(' and ') + ', not ' + wrong.join(' and '), gives, turned };
  }
  return { ok: true, why: '', gives, turned, settled: !wrong.length };
}

module.exports = { push, checkStep };
