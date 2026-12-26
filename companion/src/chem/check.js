// Does the chemistry in a lesson hold? What the AI wrote down (guide.js) is worked
// out again by code. Whatever does not agree comes back as plain sentences, and the
// tutor asks the AI once more with them (tutor/session.js).
'use strict';

const { load } = require('./kit');
const { asDrawn } = require('./drawn');
const { checkStep } = require('./arrows');

const MAX = { structures: 14, claims: 16, steps: 10 };
const list = (x, n) => (Array.isArray(x) ? x.filter((v) => v && typeof v === 'object').slice(0, n) : []);
const text = (x, n) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim().slice(0, n);
const ROLES = new Set(['given', 'theirs', 'answer', 'other']);

// The chem field as it came -> the same with every part in shape, or null when there is none.
function readChem(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const structures = list(raw.structures, MAX.structures).map((s) => ({ name: text(s.name, 80), role: ROLES.has(s.role) ? s.role : 'other', smiles: text(s.smiles, 400), drawn: list(s.drawn, 24), trace: (Array.isArray(s.trace) ? s.trace : []).slice(0, 80).map((p) => (Array.isArray(p) ? p.slice(0, 2).map(Number) : [])).filter((p) => p.length === 2 && p.every(Number.isFinite)) })).filter((s) => s.smiles);
  const claims = list(raw.claims, MAX.claims).map((c) => ({ about: text(c.about, 80), what: text(c.what, 30).toLowerCase(), to: text(c.to, 80), is: text(c.is, 80) })).filter((c) => c.is);
  const mechanism = list(raw.mechanism, MAX.steps).map((s) => ({ from: text(s.from, 400), to: text(s.to, 400), arrows: list(s.arrows, 12).map((a) => ({ from: text(a.from, 20), to: text(a.to, 20), ...(a.half === true ? { half: true } : {}) })) })).filter((s) => s.from && s.to);
  return structures.length || mechanism.length ? { structures, claims, mechanism } : null;
}

const key = (n) => n.toLowerCase().replace(/[^a-z0-9]/g, '');
const plainFormula = (s) => String(s).replace(/[₀-₉]/g, (d) => '₀₁₂₃₄₅₆₇₈₉'.indexOf(d)).replace(/[\s_{}()^]/g, '').replace(/−/g, '-');
// "(2R,3S)" and "R, S" -> ['R', 'S'].
const letters = (s) => (String(s).match(/(?<![A-Za-z])\d*[a-z]?(?:[RSEZrs])(?![A-Za-z])/g) || []).map((x) => x.replace(/^\d*[a-z]?(?=[RSEZrs]$)/, '')).sort();
const sayStereo = (st) => (st.length ? st.map((x) => x.is).join(', ') : 'none');

function relationWord(s) {
  const t = String(s).toLowerCase();
  if (/not isomer|unrelated|different compound/.test(t)) return 'not isomers';
  if (/enantiomer|mirror/.test(t)) return 'enantiomers';
  if (/diastereo|epimer|anomer|cis.?trans|geometric/.test(t)) return 'diastereomers';
  if (/constitution|structural|regio|tautomer/.test(t)) return 'constitutional isomers';
  if (/same|identical|conform/.test(t)) return 'the same compound';
  return '';
}

function checkClaim(kit, c, find) {
  const s = find(c.about);
  if (!s) return '';
  const f = s.facts, name = s.name || 'the structure';
  if (/formula/.test(c.what)) return plainFormula(c.is) === plainFormula(f.formula) || !/^[A-Z]/.test(c.is) ? '' : name + ' has the formula ' + f.formula + ', not ' + c.is;
  if (/unsat|hydrogen defic/.test(c.what)) { const n = Number((/\d+/.exec(c.is) || [])[0]); return Number.isFinite(n) && n !== f.unsaturation ? name + ' has ' + f.unsaturation + ' degrees of unsaturation, not ' + n : ''; }
  // Groups made different only by a stereocentre nearby are not counted here, so only a molecule without one is judged.
  if (/carbon|13c/.test(c.what)) { const n = Number((/\d+/.exec(c.is) || [])[0]); return Number.isFinite(n) && !f.hasStereo && !s.open && n !== f.carbons ? name + ' has ' + f.carbons + ' different kinds of carbon, not ' + n : ''; }
  if (/chiral/.test(c.what)) {
    if (s.open) return '';
    const said = /^(?:no\b|not|achiral|meso|false)/i.test(c.is) ? false : /^(?:yes|chiral|true)/i.test(c.is) ? true : null;
    return said === null || said === f.chiral ? '' : name + (f.chiral ? ' is chiral' : f.meso ? ' is meso, so it is not chiral' : ' is not chiral');
  }
  if (/relation/.test(c.what)) {
    const b = find(c.to), said = relationWord(c.is);
    if (!b || !said || b === s) return '';
    const is = kit.relation(s.graph, b.graph);
    return !is || is === said || /only one/.test(is) ? '' : name + ' and ' + (b.name || 'the other') + ' are ' + is + ', not ' + said;
  }
  if (/stereo|r\/s|e\/z|config/.test(c.what)) {
    const said = letters(c.is), is = f.stereo.map((x) => x.is).sort();
    if (!said.length) return '';
    if (!is.length) return s.open ? name + ' is written without its stereochemistry, but you call it ' + c.is : name + ' has no stereocentre, but you call it ' + c.is;
    // A claim about one centre of several is only wrong when no centre is that.
    const rest = is.slice(), missing = said.filter((x) => { const at = rest.findIndex((y) => y.toLowerCase() === x.toLowerCase()); if (at >= 0) rest.splice(at, 1); return at < 0; });
    return missing.length ? name + ' is ' + sayStereo(f.stereo) + ' as you wrote it, not ' + c.is : '';
  }
  return '';
}

// The corners as they were followed on the page, held against the SMILES. A line drawing has
// bonds of about one length, so a corner that is not there shows as a crowded or a stretched bond.
function checkTrace(g, trace) {
  if (!trace.length) return '';
  const heavy = g.atoms.map((a, i) => (a.z === 1 ? -1 : i)).filter((i) => i >= 0);
  if (trace.length !== heavy.length) return 'you traced ' + trace.length + ' corners, ends and letters on the page, but its SMILES has ' + heavy.length + ' atoms: follow the drawing again and count';
  const at = new Map(heavy.map((i, n) => [i, trace[n]]));
  const long = g.bonds.filter((b) => at.has(b.a) && at.has(b.b)).map((b) => Math.hypot(at.get(b.a)[0] - at.get(b.b)[0], at.get(b.a)[1] - at.get(b.b)[1]));
  if (long.length < 3) return '';
  const mid = long.slice().sort((a, b) => a - b)[long.length >> 1];
  return long.some((d) => d < mid * 0.4 || d > mid * 2) ? 'the bonds between the points you traced are very uneven, so a corner may be missing or counted twice: follow the drawing again and count' : '';
}

// chem: what readChem gave. verdict: what the lesson says about their work.
// -> { ok, checked, problems: [text], facts: [text], hidden: [canonical SMILES of the answer],
//      answers: [{ name, smiles }], with the stereochemistry as it was drawn }
async function checkChem(chem, { verdict = 'none' } = {}) {
  const out = { ok: true, checked: 0, problems: [], facts: [], hidden: [], answers: [], read: [] };
  if (!chem) return out;
  const kit = await load(), all = [];
  for (const s of chem.structures) {
    const name = s.name || s.role, r = kit.read(s.smiles);
    out.checked++;
    if (!r.ok) { out.problems.push(name + ' is not a possible structure: ' + r.why); continue; }
    const stereoSaid = chem.claims.filter((c) => /stereo|r\/s|config/.test(c.what) && key(c.about) === key(s.name)).map((c) => c.is)[0] || (/^\(([^)]*)\)-/.exec(s.name) || [])[1];
    const want = stereoSaid ? letters(stereoSaid) : [];
    const seen = asDrawn(r.graph, s.drawn, (g) => !want.length || kit.stereo(g).map((x) => x.is).sort().join() === want.join());
    const off = checkTrace(r.graph, s.trace);
    if (off) out.problems.push(name + ': ' + off);
    for (const w of seen.why) out.problems.push(name + ': ' + w);
    const facts = kit.facts(seen.graph);
    // No drawing notes, but an R or S in a claim or in its name: that is the structure meant. Written
    // flat it has none, and a model's own @ or @@ is wrong more often than the letter it worked out.
    if (want.length && !s.drawn.length) {
      const meant = kit.named(facts.stereo.some((x) => x.atoms.length === 1) ? kit.flattened(seen.graph) : seen.graph, want);
      if (meant) { seen.graph = meant; Object.assign(facts, kit.facts(meant)); }
    }
    all.push({ ...s, name, graph: seen.graph, facts, open: kit.openStereo(seen.graph) });
    out.facts.push(name + ' (' + s.role + '): ' + facts.formula + ', SMILES ' + facts.smiles + ', stereo ' + sayStereo(facts.stereo) + (facts.meso ? ', meso' : '') + ', degrees of unsaturation ' + facts.unsaturation);
  }
  const find = (n) => all.find((s) => key(s.name) === key(n)) || (all.length === 1 && !n ? all[0] : null);
  for (const c of chem.claims) { out.checked++; const no = checkClaim(kit, c, find); if (no) out.problems.push(no); }
  let last = null;
  for (const [i, step] of chem.mechanism.entries()) {
    out.checked++;
    const r = checkStep(kit, step);
    if (!r.ok) { out.problems.push('mechanism step ' + (i + 1) + ': ' + r.why); last = null; continue; }
    // Each step goes on from the one before: at least one piece of it is carried over.
    const from = (kit.canon(kit.read(step.from).graph, { flat: true }) || '').split('.');
    if (last && !from.some((p) => last.includes(p))) out.problems.push('mechanism step ' + (i + 1) + ' does not start from what step ' + i + ' gave');
    last = (kit.canon(kit.read(step.to).graph, { flat: true }) || '').split('.');
  }
  // Their final structure against the answer: the check that catches "right, but drawn another way".
  // Finished and right, with no other answer written down: theirs is the answer.
  if (verdict === 'done' && !all.some((s) => s.role === 'answer')) { const mine = all.filter((s) => s.role === 'theirs'); if (mine.length === 1) all.push({ ...mine[0], role: 'answer' }); }
  const answers = all.filter((s) => s.role === 'answer'), theirs = all.filter((s) => s.role === 'theirs');
  if (answers.length && theirs.length) for (const t of theirs) {
    const how = answers.map((a) => kit.relation(t.graph, a.graph)), same = how.includes('the same compound');
    out.facts.push('Their structure and the answer: ' + how.join(' / '));
    if (verdict === 'done' && !same) out.problems.push('you call their work finished and right, but their structure and your answer are ' + how[0]);
    if (verdict === 'mistake' && same && theirs.length === 1) out.problems.push('their structure is the same compound as your answer, only drawn another way: do not call that structure wrong');
  }
  const given = new Set(all.filter((s) => s.role !== 'answer').flatMap((s) => s.facts.smiles.split('.')));
  out.hidden = [...new Set(answers.flatMap((s) => s.facts.smiles.split('.')).filter((p) => !given.has(p)))];
  // What was read off the page, to show the student how it was read.
  out.read = all.filter((s) => s.role === 'given' && (s.trace.length || s.drawn.length)).map((s) => ({ name: s.name, smiles: s.facts.smiles }));
  out.answers = answers.map((s) => ({ name: s.name, smiles: s.facts.smiles }));
  out.ok = !out.problems.length;
  return out;
}

// Does this structure show the answer? For a drawing on its way to the card.
async function showsAnswer(smiles, hidden) {
  if (!hidden || !hidden.length) return false;
  const kit = await load(), r = kit.read(smiles);
  if (!r.ok) return false;
  const flat = (s) => { const g = kit.read(s); return g.ok ? kit.canon(g.graph, { flat: true }) : s; };
  const pieces = (kit.canon(r.graph, { flat: true }) || '').split('.');
  return hidden.map(flat).some((h) => pieces.includes(h));
}

module.exports = { readChem, checkChem, showsAnswer };
