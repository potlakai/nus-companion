// "x^2 - 3 sin(2x)" -> a function. A small reader of its own, so a formula that
// came back from a model is never run as code.
'use strict';

const FUNCS = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, sec: (x) => 1 / Math.cos(x), csc: (x) => 1 / Math.sin(x), cot: (x) => 1 / Math.tan(x),
  arcsin: Math.asin, arccos: Math.acos, arctan: Math.atan, asin: Math.asin, acos: Math.acos, atan: Math.atan,
  sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, exp: Math.exp, ln: Math.log, log: Math.log10, sqrt: Math.sqrt, cbrt: Math.cbrt,
  abs: Math.abs, floor: Math.floor, ceil: Math.ceil, sign: Math.sign,
};
const CONSTS = { pi: Math.PI, e: Math.E };
const NAMES = Object.keys(FUNCS).concat(Object.keys(CONSTS)).sort((a, b) => b.length - a.length);

function tokens(text, vars) {
  const s = String(text).replace(/\*\*/g, '^').replace(/[·×]/g, '*').replace(/[−–]/g, '-').replace(/π/g, 'pi').replace(/√/g, 'sqrt').replace(/θ/g, 't').replace(/²/g, '^2').replace(/³/g, '^3');
  const out = [];
  for (let i = 0; i < s.length;) {
    const rest = s.slice(i);
    let m;
    if ((m = /^\s+/.exec(rest))) { i += m[0].length; continue; }
    if ((m = /^(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+(?![a-z(]))?/i.exec(rest))) { out.push({ n: Number(m[0]) }); i += m[0].length; continue; }
    const name = NAMES.find((n) => rest.toLowerCase().startsWith(n) && !(vars.includes(n)));
    const v = vars.find((x) => rest.startsWith(x));
    if (name && !(v && v.length >= name.length)) { out.push(FUNCS[name] ? { f: FUNCS[name] } : { n: CONSTS[name] }); i += name.length; continue; }
    if (v) { out.push({ v }); i += v.length; continue; }
    if ('+-*/^()|'.includes(s[i])) { out.push({ op: s[i] }); i++; continue; }
    return null;
  }
  return out;
}

// -> (value of the first variable) => number, or null when it is not a formula in `vars`.
function compile(text, vars = ['x']) {
  if (typeof text === 'number') text = String(text);
  if (typeof text !== 'string' || !text.trim() || text.length > 160) return null;
  const toks = tokens(text.replace(/^\s*(?:y|r|[a-z]\s*\(\s*[a-z]\s*\))\s*=/i, ''), vars);
  if (!toks || !toks.length) return null;
  let i = 0, bars = 0;
  const op = (c) => toks[i] && toks[i].op === c;
  // Something that can stand right after a factor and multiply it: 2x, 3(x+1), x sin(x).
  const starts = () => toks[i] && (toks[i].n !== undefined || toks[i].v || toks[i].f || toks[i].op === '(' || (toks[i].op === '|' && !bars));
  function sum() {
    let a = product();
    while (op('+') || op('-')) { const c = toks[i++].op, l = a, r = product(); a = c === '+' ? (x) => l(x) + r(x) : (x) => l(x) - r(x); }
    return a;
  }
  function product() {
    let a = unary();
    for (;;) {
      if (op('*')) { i++; const l = a, r = unary(); a = (x) => l(x) * r(x); }
      else if (op('/')) { i++; const l = a, r = unary(); a = (x) => l(x) / r(x); }
      else if (starts()) { const l = a, r = power(); a = (x) => l(x) * r(x); }
      else return a;
    }
  }
  function unary() { if (op('-')) { i++; const a = unary(); return (x) => -a(x); } if (op('+')) { i++; return unary(); } return power(); }
  function power() {
    const a = atom();
    if (!op('^')) return a;
    i++;
    const at = i, b = unary(), frac = thirds(toks.slice(at, i));
    // x^(1/3) is a real number for a negative x, which Math.pow does not know.
    if (frac) return (x) => { const v = a(x); return v < 0 ? (frac[0] % 2 ? -1 : 1) * Math.pow(-v, frac[0] / frac[1]) : Math.pow(v, frac[0] / frac[1]); };
    return (x) => Math.pow(a(x), b(x));
  }
  function atom() {
    const t = toks[i++];
    if (!t) throw new Error('ended early');
    if (t.n !== undefined) return () => t.n;
    if (t.v) return (x) => x;
    if (t.op === '(') { const held = bars; bars = 0; const a = sum(); bars = held; if (!op(')')) throw new Error('no closing bracket'); i++; return a; }
    if (t.op === '|') { bars++; const a = sum(); bars--; if (!op('|')) throw new Error('no closing bar'); i++; return (x) => Math.abs(a(x)); }
    if (t.f) {
      let n = null;
      if (op('^')) { i++; const p = toks[i++]; if (!p || p.n === undefined) throw new Error('power of a function'); n = p.n; }   // sin^2(x)
      let a;
      if (op('(')) a = atom();
      else { a = power(); while (toks[i] && (toks[i].v || toks[i].n !== undefined)) { const l = a, r = power(); a = (x) => l(x) * r(x); } }   // sin 2x
      return n === null ? (x) => t.f(a(x)) : (x) => Math.pow(t.f(a(x)), n);
    }
    throw new Error('unexpected ' + t.op);
  }
  try { const f = sum(); if (i !== toks.length) return null; f(1); return f; } catch (_) { return null; }
}
// "(2/3)" with an odd bottom.
function thirds(t) {
  const v = t[0] && t[0].op === '(' ? t.slice(1, -1) : null;
  if (!v || v.length !== 3 || v[1].op !== '/' || !Number.isInteger(v[0].n) || !Number.isInteger(v[2].n) || v[2].n % 2 !== 1) return null;
  return [v[0].n, v[2].n];
}

module.exports = { compile };
