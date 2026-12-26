// What the model may ask to have drawn, and how its request is read.
//
// DRAW_TEXT goes into a prompt; readDraw turns whatever came back into a clean
// description, or null. index.js turns that into shapes. The model only ever
// describes: it never sends an image, SVG or anything that is run.
'use strict';

const CHEM_TEXT = [
  '- {"kind": "molecule", "smiles": "C[C@H](O)CC", "stereo": true, "lone": false, "marks": [{"atom": 2, "text": "electrophile"}]}. stereo writes R, S, E or Z beside the structure, worked out by code. marks need atom map numbers, like [CH2:2].',
  '- {"kind": "reaction", "from": "<SMILES, molecules joined by a dot>", "over": "<reagent>", "under": "<conditions>", "to": "<SMILES>", "both": false}. both draws an equilibrium arrow.',
  '- {"kind": "mechanism", "from": "[OH-:1].[CH3:2][Br:3]", "arrows": [{"from": "lp:1", "to": "a:2"}, {"from": "b:2-3", "to": "a:3"}], "to": "[OH:1][CH3:2].[Br-:3]"}. One step only: a mechanism of three steps is three drawings.',
  '  Give the same atom the same map number on both sides, and number every atom that an arrow touches. An arrow starts at electrons: "lp:1" (a lone pair on atom 1) or "b:2-3" (a bond), and ends at "a:3" (an atom) or "b:1-2" (a bond, or one being made). "half": true is a one-electron arrow. Write a hydrogen that moves as its own atom, [H:7]. Code pushes the electrons and refuses arrows that do not give "to".',
  '- {"kind": "newman", "front": ["CH3", "H", "H"], "back": ["CH3", "H", "H"], "turn": 180}. Groups clockwise from the top; turn is how far the back is turned clockwise from the front, so 0 is eclipsed and 60 staggered.',
  '- {"kind": "chair", "groups": [{"at": 1, "up": true, "text": "CH3"}], "flip": true}. Say only up or down: code works out axial and equatorial. flip shows both chairs.',
  '- {"kind": "energy", "levels": [{"e": 0, "label": "Reactants"}, {"e": 80, "label": "TS"}, {"e": -30, "label": "Products"}], "gaps": [{"from": 0, "to": 1, "label": "Ea"}]}. Levels left to right, peaks included.',
];
const PLAIN_TEXT = [
  '- {"kind": "graph", "x": [-3, 3], "y": [-2, 8], "curves": [{"f": "x^2 - 1", "label": "f", "dashed": false}], "points": [{"x": 1, "on": "x^2 - 1", "label": "(1, 0)", "open": false}], "lines": [{"y": 2, "label": "y = 2"}, {"from": [0, 0], "to": [2, 4]}], "shade": [{"f": "x^2 - 1", "g": "0", "from": 1, "to": 2}], "xlabel": "t", "ylabel": "v"}.',
  '  f is a formula in x with + - * / ^ ( ), sqrt, ln, log, exp, abs, sin and the like. Leave y out to have it fitted. A curve can also be {"r": "1 + cos(t)", "t": [0, 6.283]} (polar), {"px": "cos(t)", "py": "sin(t)", "t": [0, 6.283]}, or {"points": [[0, 1], [1, 3]]}. Give a point "on" with the formula instead of "y", so it lies on the curve.',
  '- {"kind": "diagram", "points": {"A": [10, 10], "B": [80, 10]}, "shapes": [...]} for geometry, forces, circuits as boxes, cells, flows and anything else with labels. The grid is 100 wide and up to 75 tall, y going up; use most of it. "at", "from" and "to" are [x, y] or the name of a point. Shapes:',
  '  {"t": "line", "from": "A", "to": "B", "label": "5 cm", "dashed": false}, {"t": "arrow", "from": [50, 30], "to": [50, 5], "label": "mg"}, {"t": "circle", "at": [50, 40], "r": 12, "label": "", "fill": false}, {"t": "box", "at": [50, 40], "w": 20, "h": 12, "tilt": 30, "label": "m"}, {"t": "polygon", "points": ["A", "B", "C"]}, {"t": "curve", "points": [[0, 0], [20, 15], [40, 10]]}, {"t": "angle", "at": "A", "from": "B", "to": "C", "label": "30 deg", "right": false}, {"t": "point", "at": "A", "label": "A"}, {"t": "text", "at": [50, 70], "label": "..."}.',
  '  Any shape can have "strong": true for the one thing to look at, or "quiet": true for background.',
];
const RULES_TEXT = [
  '- Draw when a picture shows what words cannot: a structure, a mechanism step, a graph, a setup. Leave it out otherwise. One idea in each drawing, and short labels, five words at most.',
  '- Never draw a structure or a graph in words or characters; use the drawing.',
];
const HEAD = 'A drawing is one JSON object that describes the picture. Code draws it. The kinds:';
// The whole thing, for a prompt. chem: false leaves the chemistry kinds out.
const drawText = ({ chem = true } = {}) => [HEAD, ...(chem ? CHEM_TEXT : []), ...PLAIN_TEXT, ...RULES_TEXT].join('\n');
const DRAW_TEXT = drawText({ chem: false });

const list = (x, n) => (Array.isArray(x) ? x.slice(0, n) : []);
const num = (x, lo = -1e6, hi = 1e6) => { const n = typeof x === 'string' && x.trim() ? Number(x) : x; return typeof n === 'number' && Number.isFinite(n) && n >= lo && n <= hi ? n : null; };
const word = (x, n = 40) => { const s = typeof x === 'string' || typeof x === 'number' ? String(x).replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e\u2066-\u2069]/g, ' ').replace(/\s+/g, ' ').replace(/\s[–—]\s/g, ', ').trim() : ''; return s.length > n ? s.slice(0, n - 1).trim() + '…' : s; };
const range = (x) => { const r = list(x, 2).map((n) => num(n)); return r.length === 2 && r.every((n) => n !== null) && r[1] > r[0] ? r : null; };
const pair = (x) => { const r = list(x, 2).map((n) => num(n)); return r.length === 2 && r.every((n) => n !== null) ? r : null; };
const smiles = (x) => (typeof x === 'string' && x.length <= 400 && /^[A-Za-z0-9@+\-[\]()=#$%:./\\*]+$/.test(x.trim()) ? x.trim() : '');
const formula = (x) => (typeof x === 'string' || typeof x === 'number' ? String(x).trim().slice(0, 160) : '');
const marks = (x) => list(x, 6).map((m) => ({ atom: num(m && m.atom, 1, 999), text: word(m && m.text) })).filter((m) => m.atom);

const READ = {
  molecule(o) { const s = smiles(o.smiles); return s && { smiles: s, stereo: o.stereo === true, lone: o.lone === true, marks: marks(o.marks) }; },
  reaction(o) { const from = smiles(o.from), to = smiles(o.to); return from && to && { from, to, over: word(o.over), under: word(o.under), both: o.both === true, stereo: o.stereo === true, marks: marks(o.marks) }; },
  mechanism(o) {
    const from = smiles(o.from), to = smiles(o.to);
    const arrows = list(o.arrows, 8).map((a) => ({ from: String((a && a.from) || '').trim(), to: String((a && a.to) || '').trim(), ...(a && a.half === true ? { half: true } : {}) }));
    if (!from || !arrows.length || !arrows.every((a) => [a.from, a.to].every((e) => /^(?:(?:lp|e|a):\d{1,3}|b:\d{1,3}-\d{1,3})$/.test(e)))) return null;
    return { from, to, arrows, over: word(o.over), under: word(o.under), marks: marks(o.marks) };
  },
  newman(o) { const g = (x) => list(x, 3).map((t) => word(t, 12)).filter(Boolean), front = g(o.front), back = g(o.back), turn = num(o.turn == null ? 60 : o.turn, -720, 720); return front.length === 3 && back.length === 3 && turn !== null && { front, back, turn }; },
  chair(o) {
    const groups = list(o.groups, 12).map((g) => ({ at: num(g && g.at, 1, 6), up: g && g.up, text: word(g && g.text, 12) }));
    if (!groups.length || groups.some((g) => !Number.isInteger(g.at) || typeof g.up !== 'boolean' || !g.text)) return null;
    // One up and one down at each carbon, no more.
    if (new Set(groups.map((g) => g.at + '' + g.up)).size !== groups.length) return null;
    return { groups, flip: o.flip === true, start: o.start === 'flipped' ? 'flipped' : '', numbers: o.numbers === true };
  },
  energy(o) {
    const levels = list(o.levels, 9).map((l) => ({ e: num(l && l.e), label: word(l && l.label, 28) }));
    if (levels.length < 2 || levels.some((l) => l.e === null)) return null;
    const gaps = list(o.gaps, 4).map((g) => ({ from: num(g && g.from, 0, levels.length - 1), to: num(g && g.to, 0, levels.length - 1), label: word(g && g.label, 24) })).filter((g) => Number.isInteger(g.from) && Number.isInteger(g.to) && g.from !== g.to);
    return { levels, gaps, xlabel: word(o.xlabel, 28) };
  },
  graph(o) {
    const curves = list(o.curves, 4).map((c) => {
      const base = { label: word(c && c.label, 28), dashed: Boolean(c && c.dashed), t: range(c && c.t) };
      if (c && c.f != null) return { ...base, f: formula(c.f) };
      if (c && c.r != null) return { ...base, r: formula(c.r) };
      if (c && c.px != null && c.py != null) return { ...base, px: formula(c.px), py: formula(c.py) };
      const points = list(c && c.points, 200).map(pair);
      return points.length > 1 && points.every(Boolean) ? { ...base, points } : null;
    });
    if (curves.some((c) => !c)) return null;
    const points = list(o.points, 10).map((p) => ({ x: num(p && p.x), y: num(p && p.y), on: formula(p && p.on), label: word(p && p.label, 28), open: Boolean(p && p.open) })).filter((p) => p.x !== null && (p.y !== null || p.on));
    const lines = list(o.lines, 6).map((l) => { const label = word(l && l.label, 28), x = num(l && l.x), y = num(l && l.y), from = pair(l && l.from), to = pair(l && l.to); return x !== null ? { x, label } : y !== null ? { y, label } : from && to ? { from, to, label } : null; }).filter(Boolean);
    const shade = list(o.shade, 3).map((s) => ({ f: formula(s && s.f), g: formula(s && s.g), from: num(s && s.from), to: num(s && s.to) })).filter((s) => s.f && s.from !== null && s.to !== null);
    if (!curves.length && !points.length && !lines.length) return null;
    return { x: range(o.x), y: range(o.y), curves, points, lines, shade, xlabel: word(o.xlabel, 24), ylabel: word(o.ylabel, 24), equal: o.equal === true };
  },
  diagram(o) {
    const spot = (p) => { const v = pair(p); return v && v.every((n) => n >= -20 && n <= 130) ? v : null; };
    const points = Object.create(null);
    for (const [k, v] of Object.entries(o.points && typeof o.points === 'object' && !Array.isArray(o.points) ? o.points : {}).slice(0, 30)) { const p = spot(v); if (p) points[word(k, 12)] = p; }
    const at = (p) => (typeof p === 'string' ? (points[word(p, 12)] ? word(p, 12) : null) : spot(p));
    const shapes = list(o.shapes, 40).map((s) => {
      if (!s || typeof s !== 'object') return null;
      const b = { t: String(s.t || s.type || ''), label: word(s.label, 60), dashed: s.dashed === true, strong: s.strong === true, quiet: s.quiet === true };
      if (['line', 'arrow'].includes(b.t)) { const from = at(s.from), to = at(s.to); return from && to && { ...b, from, to }; }
      if (b.t === 'circle') { const p = at(s.at), r = num(s.r, 0.5, 60); return p && r && { ...b, at: p, r, fill: s.fill === true }; }
      if (b.t === 'box') { const p = at(s.at), w = num(s.w, 1, 120), h = num(s.h, 1, 120); return p && w && h && { ...b, at: p, w, h, tilt: num(s.tilt, -360, 360) || 0, fill: s.fill !== false }; }
      if (['polygon', 'curve'].includes(b.t)) { const p = list(s.points, 40).map(at); return p.length > 1 && p.every(Boolean) && { ...b, points: p, fill: s.fill === true }; }
      if (b.t === 'angle') { const p = at(s.at), from = at(s.from), to = at(s.to); return p && from && to && { ...b, at: p, from, to, right: s.right === true }; }
      if (b.t === 'point' || b.t === 'text') { const p = at(s.at); return p && (b.t === 'point' || b.label) && { ...b, at: p }; }
      return null;
    });
    // One shape that cannot be read makes the picture wrong, not just smaller.
    return shapes.length && shapes.every(Boolean) ? { points: { ...points }, shapes } : null;
  },
};
const KINDS = Object.keys(READ), CHEM = new Set(['molecule', 'reaction', 'mechanism']);

// Any value -> { kind, ... } with every field present and safe to use, or null.
function readDraw(obj) {
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  const kind = String(obj.kind || obj.type || '');
  if (!KINDS.includes(kind)) return null;
  const spec = READ[kind](obj);
  return spec ? { kind, ...spec, caption: word(obj.caption, 80) } : null;
}

module.exports = { DRAW_TEXT, drawText, readDraw, KINDS, CHEM };
