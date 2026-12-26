// A drawing asked for -> shapes for the card, or the reason there are none.
//
// Nothing is drawn that code could check and found wrong: a structure that cannot
// exist, or arrows that do not lead to the next one, gives a reason and no picture.
'use strict';

const { readDraw, CHEM } = require('./spec');
const { molecule, reaction } = require('./molecule');
const { newman, chair, energy } = require('./organic');
const { graph } = require('./graph');
const { diagram } = require('./diagram');
const chem = require('../chem/kit');
const { checkStep } = require('../chem/arrows');

const MOST = { w: 720, h: 760 };

function altFor(d) {
  const names = { molecule: 'A structure', reaction: 'A reaction', mechanism: 'A mechanism step with curly arrows', newman: 'A Newman projection', chair: 'A chair conformation', energy: 'An energy diagram', graph: 'A graph', diagram: 'A diagram' };
  const says = { molecule: d.smiles, reaction: d.from + ' to ' + d.to, graph: d.curves && d.curves.map((c) => c.f || c.r || '').filter(Boolean).join(', '), diagram: d.shapes && d.shapes.map((s) => s.label).filter(Boolean).join(', '),
    energy: d.levels && d.levels.map((l) => l.label).filter(Boolean).join(', '), chair: d.groups && d.groups.map((g) => g.text + ' ' + (g.up ? 'up' : 'down') + ' on carbon ' + g.at).join(', ') };
  return d.caption || names[d.kind] + (says[d.kind] ? ': ' + says[d.kind] : '');
}

// -> { ok, scene } or { ok: false, why }. why is written for the model that is asked to put it right.
async function drawIt(raw, { load = chem.load } = {}) {
  const d = readDraw(raw);
  if (!d) return { ok: false, why: 'the drawing is not one of the kinds, or a field in it is missing or wrong' };
  let why = '', s = null;
  try {
    if (CHEM.has(d.kind)) {
      const kit = await load();
      for (const smiles of [d.smiles, d.from, d.to]) if (smiles) { const r = kit.read(smiles); if (!r.ok) return { ok: false, why: smiles + ': ' + r.why }; }
      if (d.kind === 'mechanism') { const r = checkStep(kit, d); if (!r.ok) return { ok: false, why: r.why }; }
      const layout = (x) => { const r = kit.layout(x); if (!r.ok) why = r.why; return r.ok ? r : null; };
      s = d.kind === 'molecule' ? molecule(d, layout) : reaction(d, layout);
      if (!s) why = why || 'a mark or an arrow names an atom that is not there';
    } else {
      s = { newman, chair, energy, graph, diagram }[d.kind](d);
      if (!s) why = { graph: 'a formula in the graph cannot be read', diagram: 'a shape in the diagram has no size, or an angle marked right is not 90 degrees' }[d.kind] || 'the levels do not make a picture';
    }
  } catch (e) { return { ok: false, why: 'it could not be drawn (' + e.message + ')' }; }
  const scene = s && s.done(altFor(d));
  if (!scene) return { ok: false, why: why || 'there was nothing to draw' };
  if (scene.w > MOST.w || scene.h > MOST.h) return { ok: false, why: 'it is too big for the card: show only the part that matters' };
  return { ok: true, scene: { ...scene, caption: d.caption } };
}

module.exports = { drawIt, readDraw };
