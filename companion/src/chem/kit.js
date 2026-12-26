// Molecules, worked out by code and not by the AI: is it a possible structure,
// its formula, R/S and E/Z, whether two drawings are the same compound, and
// where to draw each atom. RDKit's own JavaScript build does the chemistry
// (@rdkit/rdkit, BSD-3), here in the main process: nothing is sent anywhere.
//
//   const kit = await load();     // once; about 50 ms
//   const m = kit.read('C[C@H](Br)CC');   // { ok, why, graph }
//   kit.facts(m.graph)            // { formula, unsaturation, stereo, chiral, ... }
//
// A graph is plain data: { atoms: [{ z, h, chg, rad, map, stereo }], bonds: [{ a, b, bo, stereo, stereoAtoms }] }.
// Atoms keep the order they have in the SMILES. `map` is the number in [CH3:1], or 0.
'use strict';

const SYMBOLS = ('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba ' +
  'La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi').split(' ');
const symbol = (z) => SYMBOLS[z - 1] || '?';
const NAMES = { H: 'hydrogen', B: 'boron', C: 'carbon', N: 'nitrogen', O: 'oxygen', F: 'fluorine', P: 'phosphorus', S: 'sulfur', Cl: 'chlorine', Br: 'bromine', I: 'iodine', Si: 'silicon', Mg: 'magnesium', Li: 'lithium' };
const MAX_SMILES = 400, MAX_ATOMS = 120;
// Outer electrons of a neutral atom. Metals of the middle block are left out: their electrons are not counted here.
const OUTER = { 1: 1, 3: 1, 4: 2, 5: 3, 6: 4, 7: 5, 8: 6, 9: 7, 11: 1, 12: 2, 13: 3, 14: 4, 15: 5, 16: 6, 17: 7, 19: 1, 20: 2, 34: 6, 35: 7, 53: 7, 55: 1 };

const clone = (g) => ({ atoms: g.atoms.map((a) => ({ ...a })), bonds: g.bonds.map((b) => ({ ...b, ...(b.stereoAtoms ? { stereoAtoms: b.stereoAtoms.slice() } : {}) })) });
const flip = { cw: 'ccw', ccw: 'cw' };
const byMap = (g, n) => g.atoms.findIndex((a) => a.map === n);
const bondBetween = (g, a, b) => g.bonds.find((x) => (x.a === a && x.b === b) || (x.a === b && x.b === a));
const bondsAt = (g, i) => g.bonds.filter((b) => b.a === i || b.b === i);
// In the order a stereo mark counts them.
const neighbours = (g, i) => bondsAt(g, i).map((b) => (b.a === i ? b.b : b.a));
const bondSum = (g, i) => bondsAt(g, i).reduce((n, b) => n + b.bo, 0) + g.atoms[i].h;
// Electrons an atom holds that are in no bond. null for metals not counted here.
function unshared(g, i) { const a = g.atoms[i], v = OUTER[a.z]; return v == null ? null : v - a.chg - bondSum(g, i); }
// "carbon 2", "the nitrogen": how an atom is called in a sentence.
function called(g, i) { const a = g.atoms[i], s = symbol(a.z), name = NAMES[s] || s; return a.map ? name + ' ' + a.map : 'the ' + name + (g.atoms.filter((x) => x.z === a.z).length > 1 ? ' at position ' + (i + 1) : ''); }

function pieces(g) {
  const at = g.atoms.map(() => -1);
  let n = 0;
  for (let i = 0; i < at.length; i++) {
    if (at[i] >= 0) continue;
    const todo = [i]; at[i] = n;
    while (todo.length) for (const k of neighbours(g, todo.pop())) if (at[k] < 0) { at[k] = n; todo.push(k); }
    n++;
  }
  return { at, count: n };
}

function formula(g) {
  const n = {};
  let chg = 0;
  for (const a of g.atoms) { const s = symbol(a.z); n[s] = (n[s] || 0) + 1; if (a.h) n.H = (n.H || 0) + a.h; chg += a.chg; }
  const order = Object.keys(n).sort((a, b) => { const r = (s) => (n.C ? (s === 'C' ? 0 : s === 'H' ? 1 : 2) : 2); return r(a) - r(b) || (a < b ? -1 : 1); });
  return order.map((s) => s + (n[s] > 1 ? n[s] : '')).join('') + (chg ? '^' + (Math.abs(chg) > 1 ? Math.abs(chg) : '') + (chg > 0 ? '+' : '-') : '');
}
// Rings plus pi bonds.
function unsaturation(g) {
  return g.bonds.length - g.atoms.length + pieces(g).count + g.bonds.reduce((n, b) => n + Math.max(0, b.bo - 1), 0);
}

// How many kinds of carbon there are, by what each is joined to: the number of 13C signals.
function carbonKinds(g, aromatic) {
  let kind = g.atoms.map((a) => [a.z, a.h, a.chg].join());
  const order = (b) => (aromatic.has(b) ? 1.5 : b.bo);
  for (let round = 0; round < g.atoms.length; round++) {
    const next = g.atoms.map((_, i) => kind[i] + '(' + bondsAt(g, i).map((b) => order(b) + ':' + kind[b.a === i ? b.b : b.a]).sort().join('|') + ')');
    const ids = new Map(); for (const k of next) if (!ids.has(k)) ids.set(k, String(ids.size));
    const short = next.map((k) => ids.get(k));
    const settled = new Set(short).size === new Set(kind).size;
    kind = short;
    if (settled) break;
  }
  return new Set(kind.filter((_, i) => g.atoms[i].z === 6)).size;
}

function make(R) {
  const open = (text, opts) => { try { const m = R.get_mol(text, JSON.stringify(opts || {})); if (m && m.is_valid()) return m; if (m) m.delete(); } catch (_) { /* not a molecule */ } return null; };
  const using = (m, fn) => { if (!m) return null; try { return fn(m); } finally { m.delete(); } };

  // The numbers in "[CH3:1]" and which atom each is on: RDKit's plain data leaves them out.
  function maps(smiles) {
    return (smiles.match(/\[[^\]]+\]|Br|Cl|[BCNOPSFIbcnops*]/g) || []).map((t) => { const m = /:(\d+)\]$/.exec(t); return m ? Number(m[1]) : 0; });
  }
  function toGraph(m, numbers) {
    const doc = JSON.parse(m.get_json()), g = doc.molecules[0];
    const atoms = g.atoms.map((a, i) => ({ z: a.z ?? 6, h: a.impHs || 0, chg: a.chg || 0, rad: a.nRad || 0, iso: a.isotope || 0, map: (numbers && numbers[i]) || 0, stereo: a.stereo === 'cw' || a.stereo === 'ccw' ? a.stereo : '' }));
    const bonds = (g.bonds || []).map((b) => ({ a: b.atoms[0], b: b.atoms[1], bo: b.bo ?? 1, stereo: b.stereo === 'cis' || b.stereo === 'trans' ? b.stereo : '', ...(b.stereoAtoms ? { stereoAtoms: b.stereoAtoms } : {}) }));
    return { atoms, bonds };
  }
  function toJson(g) {
    return JSON.stringify({ rdkitjson: { version: 12 }, defaults: { atom: { z: 6, impHs: 0, chg: 0, nRad: 0, isotope: 0, stereo: 'unspecified' }, bond: { bo: 1, stereo: 'unspecified' } },
      molecules: [{ atoms: g.atoms.map((a) => ({ z: a.z, impHs: a.h, chg: a.chg, nRad: a.rad, isotope: a.iso || 0, stereo: a.stereo || 'unspecified' })),
        bonds: g.bonds.map((b) => ({ atoms: [b.a, b.b], bo: b.bo, ...(b.stereo && b.stereoAtoms ? { stereo: b.stereo, stereoAtoms: b.stereoAtoms } : {}) })) }] });
  }

  // Why a structure cannot exist, in words a student or a model can act on.
  function whyNot(g) {
    for (let i = 0; i < g.atoms.length; i++) {
      const a = g.atoms[i], n = bondSum(g, i), s = symbol(a.z);
      const most = { B: 3 - a.chg, C: 4 - Math.abs(a.chg), N: 3 + a.chg, O: 2 + a.chg, F: 1 + a.chg, H: 1 - Math.abs(a.chg) }[s];
      if (most != null && n > most) return called(g, i) + ' has ' + n + ' bonds' + (a.chg ? ' and a ' + (a.chg > 0 ? 'positive' : 'negative') + ' charge' : '');
    }
    return 'its atoms and bonds do not add up';
  }

  // "[CH:3]([H:8])": the hydrogen written as its own atom is often counted in the CH as
  // well, and "[CH+:3]" keeps a hydrogen that has left. Only a count written beside a numbered
  // atom is put right, never a bond. -> true when mended.
  function countOnce(g) {
    let mended = false;
    g.atoms.forEach((a, i) => {
      const most = { 6: 4 - Math.abs(a.chg), 7: 3 + a.chg, 8: 2 + a.chg }[a.z], over = bondSum(g, i) - most;
      if (over > 0 && a.map && a.h >= over) { a.h -= over; mended = true; }
    });
    return mended;
  }

  // SMILES -> { ok, why, graph }. The bonds are the ones written, so a mechanism's arrows find them.
  function read(smiles) {
    const s = String(smiles || '').trim();
    if (!s || s.length > MAX_SMILES || /\s|>/.test(s)) return { ok: false, why: 'it is not one structure in SMILES' };
    const numbers = maps(s);
    const written = using(open(s, { removeHs: false, sanitize: false, kekulize: false }), (m) => toGraph(m, numbers));
    if (!written) return { ok: false, why: 'the SMILES cannot be read' };
    if (written.atoms.length !== numbers.length || written.atoms.some((a) => !a.z)) return { ok: false, why: 'the SMILES has atoms I do not know' };
    if (written.atoms.length > MAX_ATOMS) return { ok: false, why: 'it is too big to check' };
    const clean = using(open(s, { removeHs: false }), (m) => toGraph(m, numbers)) || (countOnce(written) ? using(open(toJson(written), { removeHs: false }), (m) => toGraph(m, numbers)) : null);
    if (!clean) return { ok: false, why: whyNot(written) };
    const seen = new Set();
    for (const a of written.atoms) if (a.map) { if (seen.has(a.map)) return { ok: false, why: 'two atoms have the number ' + a.map }; seen.add(a.map); }
    // Hydrogens and stereo as RDKit settles them; bond orders as written, unless aromatic letters were used.
    const lower = written.bonds.some((b) => b.bo !== Math.round(b.bo)) || /(?:^|[^A-Z\[])[bcnops]|\[[0-9]*[bcnops]/.test(s.replace(/Cl|Br/g, ''));
    if (!lower && written.bonds.length === clean.bonds.length) clean.bonds.forEach((b, i) => { b.bo = written.bonds[i].bo; });
    return { ok: true, why: '', graph: clean };
  }

  // One spelling for one compound. flat: without stereo. A graph's own [H] atoms and numbers do not count.
  function canon(g, { flat = false } = {}) {
    const first = using(open(toJson(g), { removeHs: false }), (m) => m.get_smiles());
    return first && using(open(first), (m) => m.get_smiles(JSON.stringify({ doIsomericSmiles: !flat })));
  }
  const smilesOf = (g) => canon(g);
  function mirror(g) { const m = clone(g); for (const a of m.atoms) if (a.stereo) a.stereo = flip[a.stereo]; return m; }

  // Each R/S and E/Z in the structure: [{ atoms: [index], is: 'R' }]. Small letters ("s") are the ring kind.
  function stereo(g) {
    return using(open(toJson(g), { removeHs: false }), (m) => {
      const t = JSON.parse(m.get_stereo_tags());
      const tag = (x) => String(x).replace(/[()]/g, '');
      return [...(t.CIP_atoms || []).filter((x) => tag(x[1]) !== '?').map(([i, x]) => ({ atoms: [i], is: tag(x) })), ...(t.CIP_bonds || []).map(([a, b, x]) => ({ atoms: [a, b], is: tag(x) }))];
    }) || [];
  }
  // Stereocentres and double bonds the structure leaves open.
  function openStereo(g) {
    return using(open(toJson(g), { removeHs: false }), (m) => {
      const t = JSON.parse(m.get_stereo_tags());
      return (t.CIP_atoms || []).filter((x) => /\?/.test(x[1])).length + (t.CIP_bonds || []).filter((x) => /\?/.test(x[2])).length;
    }) || 0;
  }

  // The same with no stereocentre settled.
  function flattened(g) { const f = clone(g); for (const a of f.atoms) a.stereo = ''; return f; }
  // A structure drawn without its stereochemistry, but called "S" or "(2R,3S)": the one
  // compound those letters fit, or null when they fit none or more than one.
  function named(g, want) {
    const spots = using(open(toJson(g), { removeHs: false }), (m) => {
      const t = JSON.parse(m.get_stereo_tags());
      return (t.CIP_atoms || []).filter((x) => /\?/.test(x[1])).map(([i]) => i);
    }) || [];
    if (!spots.length || spots.length > 5) return null;
    const key = want.slice().sort().join(), fits = new Map();
    for (let n = 0; n < 2 ** spots.length; n++) {
      const t = clone(g);
      spots.forEach((i, k) => { t.atoms[i].stereo = (n >> k) & 1 ? 'cw' : 'ccw'; });
      if (stereo(t).map((x) => x.is).sort().join() === key) fits.set(canon(t), t);
    }
    return fits.size === 1 ? [...fits.values()][0] : null;
  }

  function facts(g) {
    const flat = canon(g, { flat: true }), full = canon(g), st = stereo(g);
    const aromatic = using(open(toJson(g), { removeHs: false }), (m) => {
      const doc = JSON.parse(m.get_json()).molecules[0], ext = (doc.extensions || [])[0] || {};
      return new Set((ext.aromaticBonds || []).map((i) => g.bonds.find((b) => b.a === doc.bonds[i].atoms[0] && b.b === doc.bonds[i].atoms[1])));
    }) || new Set();
    const handed = full !== canon(mirror(g));
    return { smiles: full, formula: formula(g), unsaturation: unsaturation(g), stereo: st, centres: st.filter((x) => x.atoms.length === 1).length,
      chiral: handed, meso: !handed && st.some((x) => /^[RS]$/.test(x.is)), carbons: carbonKinds(g, aromatic), hasStereo: full !== flat };
  }

  // What two structures are to each other, in the words a course uses.
  function relation(a, b) {
    const A = canon(a), B = canon(b);
    if (!A || !B) return '';
    if (A === B) return 'the same compound';
    if (formula(a) !== formula(b)) return 'not isomers';
    if (canon(a, { flat: true }) !== canon(b, { flat: true })) return 'constitutional isomers';
    if (stereo(a).length !== stereo(b).length) return 'the same connections, with stereochemistry shown on only one';
    return canon(mirror(a)) === B ? 'enantiomers' : 'diastereomers';
  }

  // Where to draw it: x and y in bond lengths, y up, bonds as written.
  function layout(smiles) {
    const r = typeof smiles === 'string' ? read(smiles) : { ok: true, graph: smiles };
    if (!r.ok) return { ok: false, why: r.why };
    const g = r.graph;
    const block = using(open(toJson(g), { removeHs: false }), (m) => { m.set_new_coords(); return m.get_molblock(); });
    if (!block) return { ok: false, why: 'it could not be laid out' };
    const rows = block.split('\n'), n = g.atoms.length, k = Number(rows[3].slice(3, 6));
    if (Number(rows[3].slice(0, 3)) !== n) return { ok: false, why: 'it could not be laid out' };
    const st = stereo(g), xy = rows.slice(4, 4 + n).map((l) => ({ x: Number(l.slice(0, 10)), y: Number(l.slice(10, 20)) }));
    const bonds = rows.slice(4 + n, 4 + n + k).map((l) => {
      const a = Number(l.slice(0, 3)) - 1, b = Number(l.slice(3, 6)) - 1, own = bondBetween(g, a, b), s = Number(l.slice(9, 12));
      const ez = st.find((x) => x.atoms.length === 2 && x.atoms.includes(a) && x.atoms.includes(b));
      return { a, b, order: own ? own.bo : Number(l.slice(6, 9)), stereo: s === 1 ? 'wedge' : s === 6 ? 'hash' : '', ez: ez ? ez.is : '' };
    });
    const long = bonds.map((b) => Math.hypot(xy[b.a].x - xy[b.b].x, xy[b.a].y - xy[b.b].y)).sort((a, b) => a - b), unit = long[long.length >> 1] || 1.5;
    const atoms = g.atoms.map((a, i) => {
      const free = unshared(g, i), cip = st.find((x) => x.atoms.length === 1 && x.atoms[0] === i);
      return { el: symbol(a.z), x: Math.round(xy[i].x / unit * 1000) / 1000, y: Math.round(xy[i].y / unit * 1000) / 1000, charge: a.chg, h: a.h, map: a.map, lone: free > 0 ? Math.floor(free / 2) : 0, radical: free > 0 ? free % 2 : 0, cip: cip ? cip.is : '' };
    });
    return { ok: true, why: '', atoms, bonds };
  }

  return { version: R.version(), read, canon, smilesOf, mirror, stereo, openStereo, named, flattened, facts, relation, layout };
}

let loading = null;
// One copy for the whole app, started by the first question that needs it.
function load() {
  if (!loading) loading = Promise.resolve().then(() => require('@rdkit/rdkit')()).then((R) => { try { R.disable_logging(); } catch (_) { /* older build */ }
    // The older way of finding stereo loses E and Z when a graph is read back in.
    R.use_legacy_stereo_perception(false);
    return make(R); });
  loading.catch(() => { loading = null; });
  return loading;
}

module.exports = { load, clone, flip, byMap, bondBetween, bondsAt, neighbours, bondSum, unshared, called, symbol, formula, unsaturation, pieces, OUTER };
