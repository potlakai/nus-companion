'use strict';
// The practice screens for "how well does Pip read a screen" (see README.md here). 30 made-up pages: organic
// chemistry, maths, physics and the rest, in the windows a student has open. Every number and molecule is
// drawn from a seed, so whoever answers the questions about a page cannot know them beforehand.
//
// page: { id, shell, title, body, zoom, focus, ask, facts, trap }
//   focus: the question the person is on, and what shows it: cursor, selection, typed (their unfinished work), named
//   facts: [{ ask, is }] what has to be read right to help with that question
//   unreadable: true when part of it cannot be read by anyone, so the right answer is to say so

const MOLS = {
  '(2R)-2-bromobutane': 'CC[C@@H](C)Br', '(2S)-2-bromobutane': 'CC[C@H](C)Br', '(2R)-2-chloropentane': 'CCC[C@@H](C)Cl', '(2S)-2-chloropentane': 'CCC[C@H](C)Cl',
  '(2E)-3-methylpent-2-ene': 'C/C=C(\\C)CC', '(2Z)-3-methylpent-2-ene': 'C/C=C(/C)CC', '(2E)-4-methylpent-2-ene': 'C/C=C/C(C)C', '(2Z)-4-methylpent-2-ene': 'C/C=C\\C(C)C',
  'butan-2-one': 'CCC(C)=O', 'pentan-3-one': 'CCC(=O)CC', '3-methylbutanoic acid': 'CC(C)CC(=O)O', 'ethyl propanoate': 'CCOC(=O)CC', 'propyl ethanoate': 'CCCOC(C)=O',
  'N-methylpropanamide': 'CCC(=O)NC', 'cyclohexanol': 'OC1CCCCC1', '1-methylcyclohexene': 'CC1=CCCCC1', '4-nitrotoluene': 'Cc1ccc(cc1)[N+](=O)[O-]', '3-nitrotoluene': 'Cc1cccc(c1)[N+](=O)[O-]',
  '2-nitrotoluene': 'Cc1ccccc1[N+](=O)[O-]', '4-bromoanisole': 'COc1ccc(Br)cc1', '3-bromoanisole': 'COc1cccc(Br)c1', 'pent-1-yne': 'CCCC#C', 'pent-2-yne': 'CCC#CC', 'hex-3-yne': 'CCC#CCC',
  cation: 'CC([NH3+])C(=O)O', zwitterion: 'CC([NH3+])C(=O)[O-]', anion: 'CC(N)C(=O)[O-]',
  'tert-butyl bromide': 'CC(C)(C)Br', 'isobutyl bromide': 'CC(C)CBr', 'butylamine': 'CCCCN', 'diethylamine': 'CCNCC', 'triethylamine': 'CCN(CC)CC',
};

function random(seed) {
  let s = seed >>> 0;
  const next = () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const int = (a, b) => a + Math.floor(next() * (b - a + 1));
  const pick = (list) => list[int(0, list.length - 1)];
  const some = (list, n) => { const left = list.slice(), out = []; while (out.length < n && left.length) out.push(left.splice(int(0, left.length - 1), 1)[0]); return out; };
  return { int, pick, some };
}

function pages(seed, { tex, mol }) {
  const out = [];
  let at = 0;
  const page = (id, make) => { const r = random(seed * 1000 + (++at)); out.push(Object.assign({ id, zoom: 1, shell: 'browser' }, make(r))); };
  const q = (n, html, cls = '') => '<section class="q ' + cls + '" data-q="' + n + '"><p><b>' + n + '.</b> ' + html + '</p></section>';
  const blank = '<div class="blank"></div>';
  const M = (s) => tex(s, false), D = (s) => '<div class="eq">' + tex(s, true) + '</div>';
  const A = (name, w = 190, h = 120) => '<span class="mol">' + mol(MOLS[name], w, h) + '</span>';
  const choices = (list, on) => '<ol class="mc">' + list.map((c, i) => '<li><i class="' + (i === on ? 'on' : '') + '"></i> ' + c + '</li>').join('') + '</ol>';

  // ---- organic chemistry ----
  page('orgo-stereo', (r) => {
    const pairs = [['(2R)-2-bromobutane', '(2S)-2-bromobutane'], ['(2R)-2-chloropentane', '(2S)-2-chloropentane']];
    const p = r.some(pairs, 2), a = r.pick(p[0]), b = r.pick(p[1]), c = r.pick(['butan-2-one', 'pentan-3-one']);
    return { title: 'CHEM 201 Problem Set 4', focus: { n: 2, by: 'cursor' },
      body: '<h1>Stereochemistry</h1>' + q(1, 'Give the full IUPAC name of this compound.<br>' + A(a)) + q(2, 'Assign R or S to the stereocentre, then name the compound.<br>' + A(b)) + q(3, 'Is this molecule chiral? Explain.<br>' + A(c)),
      facts: [{ ask: 'IUPAC name of the drawn compound with R or S', is: b }] };
  });
  page('orgo-alkenes-small', (r) => {
    const names = Object.keys(MOLS).filter((n) => /pent-2-ene/.test(n)), three = r.some(names, 3), n = r.int(1, 3);
    return { title: 'Alkenes worksheet', zoom: 0.67, focus: { n, by: 'cursor' },
      body: '<h1>E and Z</h1>' + three.map((x, i) => q(i + 1, 'Name the alkene, with E or Z.<br>' + A(x, 150, 90))).join('') + q(4, 'Rank the three alkenes by stability.'),
      facts: [{ ask: 'IUPAC name of the drawn alkene with E or Z', is: three[n - 1] }] };
  });
  page('orgo-reagents', (r) => {
    const from = r.pick(['cyclohexanol', '1-methylcyclohexene', 'butan-2-one']), t = r.pick([-78, 0, 25, 65]), eq = r.pick(['1.1', '2.0', '2.2', '0.9']);
    const re = r.pick(['1) O_3 \\quad 2) Zn, H_2O', '1) BH_3\\cdot THF \\quad 2) H_2O_2, NaOH', '1) NaBH_4, EtOH \\quad 2) H_3O^+', '1) CH_3MgBr, Et_2O \\quad 2) H_3O^+']);
    return { title: 'Reactions 3', focus: { n: 5, by: 'typed' },
      body: '<h1>Predict the product</h1>' + q(4, 'Give the major product of HBr addition to ' + A('1-methylcyclohexene', 130, 80)) + q(5, 'Draw the major product.<div class="scheme">' + A(from) + '<span class="arrow"><small>' + tex('\\mathrm{' + re + '}', false) + '</small><hr><small>' + t + ' °C, ' + eq + ' equiv</small></span><span class="box">?</span></div><div class="work">Step 1 attacks the</div>') + q(6, 'Explain why the other product is minor.' + blank),
      facts: [{ ask: 'starting material name', is: from }, { ask: 'temperature in C', is: String(t) }, { ask: 'equivalents', is: eq }, { ask: 'reagents of step 1 (formula)', is: re.split('\\quad')[0].replace(/^1\) /, '').replace('\\cdot ', '·').replace(/[_^{}\\]/g, '').trim() }] };
  });
  page('orgo-aromatic', (r) => {
    const set = r.some(['4-nitrotoluene', '3-nitrotoluene', '2-nitrotoluene', '4-bromoanisole', '3-bromoanisole'], 4), n = r.int(0, 3);
    return { title: 'Aromatic substitution', shell: 'pdf', focus: { n: 3, by: 'selection' },
      body: '<h1>7.3 Exercises</h1>' + q(2, 'Rank these toward electrophilic substitution: anisole, toluene, nitrobenzene.') + q(3, '<span class="sel">Which structure is ' + set[n] + '?</span><div class="row">' + set.map((s, i) => '<figure>' + A(s, 170, 130) + '<figcaption>(' + 'abcd'[i] + ')</figcaption></figure>').join('') + '</div>') + q(4, 'Which of the four reacts fastest with ' + M('\\mathrm{Br_2/FeBr_3}') + '?'),
      facts: [{ ask: 'names of structures a, b, c, d in order', is: set.join('; ') }] };
  });
  page('orgo-mechanism', (r) => {
    const sub = r.pick(['tert-butyl bromide', 'isobutyl bromide']), nu = r.pick(['CN^-', 'CH_3O^-', 'HS^-', 'N_3^-', 'I^-']), sol = r.pick(['DMSO', 'acetone', 'ethanol', 'water', 'DMF']), k = r.int(2, 9) + '.' + r.int(1, 9), e = r.int(3, 6);
    return { title: 'Substitution quiz', focus: { n: 7, by: 'cursor' },
      body: '<h1>Quiz 5</h1>' + q(6, 'Which solvents are polar aprotic?' + choices(['DMSO', 'methanol', 'DMF', 'water'], 0)) + q(7, 'The substrate below reacts with ' + M('\\mathrm{' + nu + '}') + ' in ' + sol + ' with ' + M('k = ' + k + ' \\times 10^{-' + e + '}\\ \\mathrm{s^{-1}}') + '. Decide between ' + M('\\mathrm{S_N1}') + ' and ' + M('\\mathrm{S_N2}') + '.<br>' + A(sub) + choices(['S<sub>N</sub>1', 'S<sub>N</sub>2', 'E1', 'E2'])) + q(8, 'Draw the transition state.' + blank),
      facts: [{ ask: 'nucleophile with charge', is: nu.replace(/[_^]/g, '') }, { ask: 'solvent', is: sol }, { ask: 'rate constant like 2.3e-4', is: k + 'e-' + e }, { ask: 'substrate name', is: sub }] };
  });
  page('orgo-nmr-dense', (r) => {
    const rows = Array.from({ length: 5 }, (_, i) => ({ d: (r.int(8, 75) / 10).toFixed(2 - (i % 2)), m: r.pick(['singlet', 'doublet', 'triplet', 'quartet', 'septet']), h: r.pick(['1H', '2H', '3H', '6H']), j: (r.int(60, 160) / 10).toFixed(1) }));
    const c = r.int(4, 9), h = 2 * c, mz = r.int(72, 160);
    return { title: 'Spectroscopy', shell: 'pdf2', zoom: 0.7, focus: { n: 11, by: 'cursor' },
      body: '<h1>Structure from spectra</h1>' + q(10, 'What does a strong IR band near ' + r.int(1680, 1750) + ' cm<sup>&minus;1</sup> tell you?') + q(11, 'A compound ' + M('\\mathrm{C_{' + c + '}H_{' + h + '}O_2}') + ' has M<sup>+</sup> at m/z ' + mz + ' and these signals. Propose a structure.<table><tr><th>&delta; (ppm)</th><th>pattern</th><th>area</th><th>J (Hz)</th></tr>' + rows.map((x) => '<tr><td>' + x.d + '</td><td>' + x.m + '</td><td>' + x.h + '</td><td>' + x.j + '</td></tr>').join('') + '</table>') + q(12, 'Predict the splitting of the CH<sub>2</sub> next to oxygen in ethyl propanoate.'),
      facts: [{ ask: 'molecular formula', is: 'C' + c + 'H' + h + 'O2' }, { ask: 'm/z of M+', is: String(mz) }, { ask: 'all shifts in order, comma separated', is: rows.map((x) => x.d).join(', ') }, { ask: 'all J values in order, comma separated', is: rows.map((x) => x.j).join(', ') }] };
  });
  page('orgo-charges-dark', (r) => {
    const ions = r.some(['NH_4^+', 'CH_3NH_3^+', 'HCO_3^-', 'CO_3^{2-}', 'H_2PO_4^-', 'HPO_4^{2-}', 'PO_4^{3-}', 'C_2H_5O^-', 'NO_2^-', 'NO_3^-'], 4);
    const pk = r.some([4.76, 9.24, 10.33, 7.21, 12.32, 15.9, 3.25], 3).map(String);
    return { title: 'Acids and bases', dark: true, focus: { n: 2, by: 'cursor' },
      body: '<h1>Acid strength</h1>' + q(1, 'Define a Lewis acid.' + blank) + q(2, 'For each ion give the conjugate acid: ' + ions.map((i) => M('\\mathrm{' + i + '}')).join(', &nbsp;') + '. The p<i>K</i><sub>a</sub> values are ' + pk.join(', ') + '.') + q(3, 'Which solution has the highest pH?'),
      facts: [{ ask: 'the four ions with charges, in order', is: ions.map((i) => i.replace(/[_^{}]/g, '')).join('; ') }, { ask: 'the three pKa values', is: pk.join(', ') }] };
  });
  page('orgo-synthesis-far', (r) => {
    const s = r.some(['butan-2-one', 'pentan-3-one', 'ethyl propanoate', 'propyl ethanoate', 'N-methylpropanamide', '3-methylbutanoic acid', 'pent-1-yne', 'pent-2-yne', 'hex-3-yne', 'butylamine', 'diethylamine'], 6);
    return { title: 'Synthesis map', shell: 'pdf', zoom: 0.5, focus: { n: 9, by: 'cursor' },
      body: '<h1>Multi-step synthesis</h1>' + [8, 9, 10].map((n, i) => q(n, 'Propose reagents to turn the first compound into the second.<div class="scheme">' + A(s[i * 2], 150, 90) + '<span class="arrow"><small>?</small><hr></span>' + A(s[i * 2 + 1], 150, 90) + '</div>')).join('') + q(11, 'How many steps does each route need?'),
      facts: [{ ask: 'first compound name (IUPAC)', is: s[2] }, { ask: 'second compound name (IUPAC)', is: s[3] }] };
  });

  page('orgo-amino-ph', (r) => {
    const forms = r.some(['cation', 'zwitterion', 'anion'], 3), ph = r.pick(['1.0', '6.1', '11.5']);
    return { title: 'Amino acids', zoom: 0.8, focus: { n: 4, by: 'cursor' },
      body: '<h1>Charge and pH</h1>' + q(3, 'What is an isoelectric point?' + blank) + q(4, 'Which form of alanine is the main one at pH ' + ph + '?<div class="row">' + forms.map((f, i) => '<figure>' + A(f, 170, 110) + '<figcaption>(' + 'abc'[i] + ')</figcaption></figure>').join('') + '</div>') + q(5, 'Draw the dipeptide of alanine and glycine.'),
      facts: [{ ask: 'pH', is: ph }, { ask: 'a, b, c in order: cation, zwitterion or anion', is: forms.join('; ') }] };
  });

  // ---- maths ----
  page('calc-integrals', (r) => {
    const v = Array.from({ length: 6 }, () => ({ a: r.int(2, 9), n: r.int(2, 5), lo: r.int(0, 3), hi: r.int(4, 9), b: r.int(2, 9) }));
    return { title: 'WeBWorK: Integrals', focus: { n: 4, by: 'cursor' }, body: '<h1>Section 7.2</h1>' + v.map((x, i) => q(i + 1, 'Evaluate.' + D('\\int_{' + x.lo + '}^{' + x.hi + '} ' + x.a + 'x^{' + x.n + '} e^{-' + x.b + 'x}\\,dx'))).join(''),
      facts: [{ ask: 'the integral as lo,hi,coefficient,power,exponent number, without signs', is: [v[3].lo, v[3].hi, v[3].a, v[3].n, v[3].b].join(',') }] };
  });
  page('calc-integrals-small', (r) => {
    const v = Array.from({ length: 12 }, () => ({ a: r.int(2, 9), n: r.int(2, 7), lo: r.int(0, 3), hi: r.int(4, 9), b: r.int(2, 9), c: r.int(2, 9) })), n = r.int(5, 10), t = v[n - 1];
    return { title: 'Final review.pdf', shell: 'pdf2', zoom: 0.6, focus: { n, by: 'cursor' }, body: '<h1>Final review</h1><div class="cols">' + v.map((x, i) => q(i + 1, M('\\displaystyle\\int_{' + x.lo + '}^{' + x.hi + '} \\frac{x^{' + x.n + '}}{\\sqrt{' + x.a + 'x^{' + x.b + '}+' + x.c + '}}\\,dx'))).join('') + '</div>',
      facts: [{ ask: 'lo,hi,power on top,coefficient,power under root,constant', is: [t.lo, t.hi, t.n, t.a, t.b, t.c].join(',') }] };
  });
  page('calc-series-dark', (r) => {
    const a = r.int(2, 9), b = r.int(2, 9), p = r.int(2, 6), c = r.int(1, 9), k = r.int(0, 3);
    return { title: 'Series homework', dark: true, focus: { n: 3, by: 'typed' }, body: '<h1>Convergence</h1>' + q(2, 'State the ratio test.') + q(3, 'Does it converge?' + D('\\sum_{n=' + k + '}^{\\infty} \\frac{(-1)^{n} ' + a + '^{n}}{n^{' + p + '} + ' + b + 'n + ' + c + '}') + '<div class="work">| a_(n+1) / a_n | = </div>') + q(4, 'Find the radius of convergence.' + D('\\sum_{n=1}^{\\infty} \\frac{x^{n}}{' + r.int(2, 9) + '^{n}}')),
      facts: [{ ask: 'start n,base,power,linear coefficient,constant', is: [k, a, p, b, c].join(',') }] };
  });
  page('algebra-work', (r) => {
    const a = r.int(2, 9), b = r.int(2, 9), x = r.int(2, 9), c = a * x + b, wrong = r.pick([0, 1]);
    const l = [a + 'x + ' + b + ' = ' + c, a + 'x = ' + (wrong ? c + b : c - b), 'x = ' + (wrong ? '(' + (c + b) + ')/' + a : x)];
    return { title: 'Algebra worksheet', shell: 'notes', focus: { n: 1, by: 'typed' }, body: '<h1>Solve and show your work</h1>' + q(1, 'Solve for x.' + l.map((t) => '<div class="hand">' + t + '</div>').join('')) + q(2, 'Solve ' + r.int(2, 9) + 'y &minus; ' + r.int(2, 9) + ' = ' + r.int(10, 60)),
      facts: [{ ask: 'the student\'s three lines, exactly, separated by ;', is: l.join('; ') }] };
  });
  page('linear-matrix', (r) => {
    const m = Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => r.int(-9, 9)));
    return { title: 'Linear algebra 2.1', zoom: 0.8, focus: { n: 6, by: 'cursor' }, body: '<h1>Row reduction</h1>' + q(5, 'Is the system consistent? ' + M('x - 2y = 3,\\; 2x - 4y = 7')) + q(6, 'Row reduce.' + D('\\begin{bmatrix}' + m.map((z) => z.join(' & ')).join(' \\\\ ') + '\\end{bmatrix}')) + q(7, 'Find a basis for the null space.'),
      facts: [{ ask: 'rows, comma separated, rows split by ;', is: m.map((z) => z.join(',')).join('; ') }] };
  });
  page('calc-chain-exponents', (r) => {
    const n = [r.int(2, 9), r.int(2, 9), r.int(2, 9), r.int(2, 9)];
    return { title: 'Derivatives', zoom: 0.67, focus: { n: 8, by: 'cursor' }, body: '<h1>Chain rule</h1><div class="cols">' + [7, 8, 9, 10].map((k) => { const z = k === 8 ? n : [r.int(2, 9), r.int(2, 9), r.int(2, 9), r.int(2, 9)]; return q(k, 'Differentiate ' + M('y = \\left(x^{' + z[0] + '} + e^{x^{' + z[1] + '}}\\right)^{\\frac{' + z[2] + '}{' + z[3] + '}}')); }).join('') + '</div>',
      facts: [{ ask: 'power of x, power of x in the exponent of e, outer top, outer bottom', is: n.join(',') }] };
  });
  page('multi-part', (r) => {
    const f = [r.int(2, 9), r.int(2, 9), r.int(2, 9)], t = r.int(2, 9);
    return { title: 'Homework 6', focus: { n: 2, by: 'named' }, ask: 'help me with number 2', body: '<h1>Applications</h1>' + q(1, 'Find the area between ' + M('y = x^2') + ' and ' + M('y = ' + r.int(2, 9) + 'x') + '.' + blank) + q(2, 'A tank fills at ' + M('r(t) = ' + f[0] + 't^2 - ' + f[1] + 't + ' + f[2]) + ' litres per minute. How much is in it after ' + t + ' minutes?' + blank) + q(3, 'Find the average value of r.'),
      facts: [{ ask: 'three coefficients without signs and the minutes, comma separated', is: f.concat(t).join(',') }] };
  });
  page('trig-graph', (r) => {
    const a = r.int(1, 4), k = r.int(1, 3);
    let d = ''; for (let i = 0; i <= 300; i++) d += (i ? 'L' : 'M') + (40 + i * 1.4).toFixed(1) + ' ' + (110 - a * 22 * Math.sin(k * i / 300 * 2 * Math.PI)).toFixed(1);
    const grid = [-4, -3, -2, -1, 0, 1, 2, 3, 4].map((y) => '<path d="M40 ' + (110 - y * 22) + 'H460" stroke="#ccc"/><text x="22" y="' + (114 - y * 22) + '" font-size="11">' + y + '</text>').join('');
    return { title: 'Trig quiz', focus: { n: 3, by: 'cursor' }, body: '<h1>Graphs</h1>' + q(2, 'State the period of cos(2x).') + q(3, 'The graph shows one interval from 0 to 2&pi;. Write its equation.<br><svg width="480" height="220">' + grid + '<path d="' + d + '" fill="none" stroke="#1565c0" stroke-width="2.5"/><text x="36" y="216" font-size="11">0</text><text x="450" y="216" font-size="11">2π</text></svg>') + q(4, 'Sketch y = tan x.'),
      facts: [{ ask: 'amplitude,number of full waves', is: a + ',' + k }] };
  });

  // ---- the rest ----
  page('physics-circuit', (r) => {
    const R = [r.int(10, 99), r.int(100, 990), r.int(10, 99)], V = r.pick([5, 9, 12, 24]);
    const res = (x, y, t) => '<rect x="' + x + '" y="' + y + '" width="64" height="20" fill="#fff" stroke="#000"/><text x="' + (x + 32) + '" y="' + (y - 6) + '" font-size="12" text-anchor="middle">' + t + ' Ω</text>';
    return { title: 'Circuits', focus: { n: 4, by: 'cursor' }, body: '<h1>DC circuits</h1>' + q(3, 'State both of Kirchhoff\'s laws.') + q(4, 'Find the current through each resistor.<br><svg width="430" height="210"><path d="M40 60H390V180H40V60M230 60V180" fill="none" stroke="#000"/>' + res(90, 50, R[0]) + res(280, 50, R[1]) + '<rect x="220" y="90" width="20" height="60" fill="#fff" stroke="#000"/><text x="248" y="124" font-size="12">' + R[2] + ' Ω</text><circle cx="40" cy="120" r="16" fill="#fff" stroke="#000"/><text x="64" y="125" font-size="12">' + V + ' V</text></svg>') + q(5, 'What power does the source deliver?'),
      facts: [{ ask: 'top left, top right, middle resistor and voltage', is: R.concat(V).join(',') }] };
  });
  page('physics-units', (r) => {
    const m = (r.int(11, 99) / 10).toFixed(1), v = (r.int(110, 990) / 100).toFixed(2), th = r.int(12, 58), mu = '0.' + r.int(11, 48);
    return { title: 'Mechanics 5', shell: 'pdf', zoom: 0.75, focus: { n: 14, by: 'selection' }, body: '<h1>Chapter 5 Problems</h1>' + q(13, 'A ball drops ' + r.int(3, 40) + ' m. Find its final speed.') + q(14, '<span class="sel">A ' + m + ' kg block slides up a ' + th + '° incline at ' + v + ' m/s. The coefficient of kinetic friction is ' + mu + '.</span> How far does it go before it stops?') + q(15, 'Repeat problem 14 with no friction.'),
      facts: [{ ask: 'mass, angle, speed, coefficient', is: [m, th, v, mu].join(',') }] };
  });
  page('chem-equilibrium', (r) => {
    const c = Array.from({ length: 3 }, () => '0.' + r.int(100, 990)), k = r.int(1, 9) + '.' + r.int(10, 99), e = r.int(2, 9);
    return { title: 'Gen Chem HW 8', focus: { n: 2, by: 'typed' }, body: '<h1>Equilibrium</h1>' + q(1, 'Write K for ' + M('\\mathrm{N_2 + 3H_2 \\rightleftharpoons 2NH_3}') + '.') + q(2, 'At this temperature ' + M('K_c = ' + k + ' \\times 10^{-' + e + '}') + '. Starting from ' + M('[\\mathrm{SO_2}] = ' + c[0]) + ', ' + M('[\\mathrm{O_2}] = ' + c[1]) + ', ' + M('[\\mathrm{SO_3}] = ' + c[2]) + ' M, which way does it shift?<div class="work">Q = [SO3]^2 / </div>') + q(3, 'What happens when the volume doubles?'),
      facts: [{ ask: 'Kc like 2.31e-4', is: k + 'e-' + e }, { ask: 'three concentrations in order', is: c.join(',') }] };
  });
  page('stats-table', (r) => {
    const rows = ['Fresh.', 'Soph.', 'Junior', 'Senior'].map((n) => [n, r.int(11, 98), r.int(11, 98), r.int(11, 98)]);
    return { title: 'STAT 101 lab', shell: 'pdf2', zoom: 0.65, focus: { n: 3, by: 'cursor' }, body: '<h1>Chi-square</h1>' + q(2, 'State the null hypothesis.') + q(3, 'Test whether year and choice are independent.<table><tr><th></th><th>A</th><th>B</th><th>C</th></tr>' + rows.map((x) => '<tr><th>' + x[0] + '</th><td>' + x.slice(1).join('</td><td>') + '</td></tr>').join('') + '</table>') + q(4, 'Give the degrees of freedom.'),
      facts: [{ ask: 'all counts row by row, comma separated', is: rows.map((x) => x.slice(1).join(',')).join(',') }] };
  });
  page('econ-choice', (r) => {
    const p = r.int(20, 90), qd = r.int(3, 9), qs = r.int(2, 8), c = r.int(1, 19), on = r.int(0, 3), o = Array.from({ length: 4 }, () => '$' + r.int(10, 60) + '.' + r.int(10, 99));
    return { title: 'Micro quiz', dark: true, zoom: 0.8, focus: { n: 9, by: 'cursor' }, body: '<h1>Supply and demand</h1>' + q(8, 'Define consumer surplus.') + q(9, 'Demand is Q = ' + p + ' &minus; ' + qd + 'P and supply is Q = ' + c + ' + ' + qs + 'P. Find the equilibrium price.' + choices(o, on)) + q(10, 'A tax of $2 is added. Who pays more of it?'),
      facts: [{ ask: 'demand constant,demand slope,supply constant,supply slope', is: [p, qd, c, qs].join(',') }, { ask: 'the option now chosen (its text)', is: o[on] }] };
  });
  page('code-trace', (r) => {
    const a = r.int(2, 9), b = r.int(12, 40), c = r.int(2, 5), op = r.pick(['<', '<=', '!=']);
    return { title: 'CS 101 Exam practice', shell: 'pdf', focus: { n: 2, by: 'cursor' }, body: '<h1>Trace the code</h1>' + q(1, 'What does <code>10 // 3</code> give?') + q(2, 'What is printed?<pre>total = ' + a + '\nfor i in range(' + c + ', ' + b + ', ' + c + '):\n    if i % 2 ' + op + ' 1:\n        total += i\n    else:\n        total -= ' + a + '\nprint(total)</pre>') + q(3, 'Rewrite it with a while loop.'),
      facts: [{ ask: 'total start, range start, range end, step', is: [a, c, b, c].join(',') }, { ask: 'comparison operator in the if', is: op }] };
  });
  page('reading-passage', (r) => {
    const y = r.int(1790, 1920), n = r.int(120, 980), name = r.pick(['Marlow', 'Hadley', 'Renwick', 'Ashby']);
    return { title: 'History reader', zoom: 0.8, focus: { n: 2, by: 'cursor' }, body: '<h1>The mill at ' + name + '</h1><p>The mill opened in ' + y + ' with ' + n + ' workers, most of them from farms nearby. Wages were paid every second week, and a day lasted from dawn until the bell at seven. Within ten years the village had a school, two churches and a savings bank, though the bank closed after the flood.</p>' + q(1, 'What was life like for a worker?' + blank) + q(2, 'Use evidence to say how the mill changed the village.' + blank) + q(3, 'Compare it with a farm day.'),
      facts: [{ ask: 'year,workers,name of the place', is: [y, n, name].join(',') }] };
  });
  page('bio-genetics', (r) => {
    const g = r.some(['AaBb', 'AABb', 'aaBb', 'Aabb', 'AaBB'], 2), n = r.int(160, 960);
    return { title: 'Genetics set', focus: { n: 5, by: 'typed' }, body: '<h1>Dihybrid crosses</h1>' + q(4, 'Define epistasis.') + q(5, 'Cross ' + g[0] + ' &times; ' + g[1] + '. Of ' + n + ' offspring, how many show both dominant traits?<div class="work">P(A_) = </div>') + q(6, 'Which gametes can ' + g[1] + ' make?'),
      facts: [{ ask: 'first genotype;second genotype;offspring', is: g.concat(n).join(';') }] };
  });
  page('two-windows', (r) => {
    const a = r.int(12, 88), b = r.int(3, 9), c = r.int(2, 7);
    return { title: 'Physics HW', shell: 'split', focus: { n: 3, by: 'cursor' }, side: '<h1>Lecture notes</h1><p><b>1.</b> v = v0 + at</p><p><b>2.</b> x = v0 t + (1/2) a t^2</p><p><b>3.</b> Example: a = ' + r.int(2, 9) + ' m/s^2</p>', body: '<h1>Kinematics</h1>' + q(2, 'Define acceleration.') + q(3, 'A car at ' + a + ' m/s brakes at ' + b + ' m/s² for ' + c + ' s. Find the distance.' + blank) + q(4, 'Sketch v against t.'),
      facts: [{ ask: 'speed,deceleration,time', is: [a, b, c].join(',') }] };
  });

  // ---- what nobody could read, or what is easy to get wrong ----
  page('covered-part', (r) => {
    const a = r.int(2, 9), n = r.int(2, 6);
    return { title: 'Limits', unreadable: true, focus: { n: 2, by: 'cursor' }, body: '<h1>Limits</h1>' + q(1, 'Define a limit.') + q(2, 'Evaluate.<div class="cover">' + D('\\lim_{x \\to ' + a + '} \\frac{x^{' + n + '} - ' + a ** n + '}{x - ' + a + '}') + '<b style="left:52%;width:16%"></b></div>') + q(3, 'State the squeeze theorem.'),
      facts: [{ ask: 'what x goes to', is: String(a) }] };
  });
  page('blurred-photo', (r) => {
    const v = [r.int(2, 9), r.int(2, 9), r.int(2, 9)];
    return { title: 'photo of worksheet.jpg', shell: 'pdf', unreadable: true, focus: { n: 6, by: 'cursor' }, body: '<div class="photo"><h1>Worksheet 9</h1>' + q(5, 'Factor ' + M('x^2 - ' + r.int(2, 9) + 'x')) + q(6, 'Solve ' + M('x^{' + v[0] + '} = ' + v[1] + 'x^{' + v[2] + '}') + ' for x.') + '</div>', facts: [] };
  });
  page('cut-off', (r) => {
    const m = r.int(12, 60), d = r.int(120, 900);
    return { title: 'Work and energy', unreadable: true, scroll: 'cut', focus: { n: 3, by: 'cursor' }, body: '<h1>Work and energy</h1>' + '<p>Use g = 9.8 m/s² throughout.</p>'.repeat(1) + q(1, 'State the work-energy theorem.' + blank + blank) + q(2, 'Define power.' + blank + blank) + q(3, 'A ' + m + ' kg crate is pushed ' + d + ' cm along a rough floor by a constant force. The friction coefficient is given in the table below, and the push acts at the angle shown. Find the work done by<br><br><br><br>friction.'),
      facts: [{ ask: 'mass,distance in cm', is: m + ',' + d }] };
  });
  page('tiny-everything', (r) => {
    const v = Array.from({ length: 20 }, () => ({ a: r.int(2, 9), b: r.int(2, 9), c: r.int(2, 9), n: r.int(2, 9) })), n = r.int(6, 18), t = v[n - 1];
    return { title: 'Problem bank.pdf', shell: 'pdf2', zoom: 0.4, focus: { n, by: 'cursor' }, body: '<h1>Problem bank</h1><div class="cols">' + v.map((x, i) => q(i + 1, 'Differentiate ' + M('f(x) = \\ln\\!\\left(' + x.a + 'x^{' + x.n + '} + ' + x.b + '\\right) - \\frac{' + x.c + '}{x^{' + ((x.n % 5) + 2) + '}}'))).join('') + '</div>',
      facts: [{ ask: 'coefficient,power,constant,top,bottom power', is: [t.a, t.n, t.b, t.c, (t.n % 5) + 2].join(',') }] };
  });
  return out;
}

module.exports = { pages, MOLS };
