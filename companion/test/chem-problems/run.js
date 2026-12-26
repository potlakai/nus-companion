'use strict';
// Tries the tutor on the organic chemistry problems with a real AI plan, and marks the answers
// against the keys. It uses the plan signed in on this computer: 12 asks, plus a second look at
// each one whose chemistry does not hold, so it only runs with --yes.
//
//   node companion/test/chem-problems/run.js --yes [--plan claude|codex|opencode] [--model a-free-model] [--only sn2,rs] [--once] [--out file.json]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Tutor } = require('../../src/tutor/session');
const { checkChem } = require('../../src/chem/check');
const { load } = require('../../src/chem/kit');
const problems = require('./problems');

// lesson: what the tutor ended with. -> { right, why }
async function mark(p, lesson) {
  if (!lesson) return { right: false, why: 'no lesson' };
  const kit = await load(), key = (s) => { const r = kit.read(s); return r.ok ? kit.canon(r.graph) : ''; };
  const why = [];
  if (p.answer.length) {
    const got = lesson.chem ? (await checkChem(lesson.chem, { verdict: lesson.verdict })).answers.flatMap((a) => a.smiles.split('.')) : [];
    if (!p.answer.map(key).some((k) => got.includes(k))) why.push('answer structure ' + (got.join(' / ') || 'missing') + ', wanted ' + p.answer.join(' or '));
  }
  if (p.says && !new RegExp(p.says, /\\bS\\b/.test(p.says) ? '' : 'i').test(lesson.answer)) why.push('answer says "' + lesson.answer + '"');
  if (p.verdict && lesson.verdict !== p.verdict) why.push('verdict ' + lesson.verdict + ', wanted ' + p.verdict);
  if (p.mechanism && !(lesson.chem && lesson.chem.mechanism.length)) why.push('no mechanism');
  return { right: !why.length, why: why.join('; ') };
}

// ask: ({ system, text, image, effort, signal }) -> the reply text
// once: no second look, so one ask for each problem.
async function runAll({ ask, only = null, once = false, log = () => {} }) {
  const rows = [];
  for (const p of problems.filter((x) => !only || only.includes(x.id))) {
    const image = 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, 'shots', p.id + '.png')).toString('base64');
    const close = 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, 'shots', p.id + '-close.png')).toString('base64');
    const row = { id: p.id, asks: 0, found: [] }, started = Date.now();
    const t = new Tutor({
      settings: () => ({ level: 'college' }), front: async () => ({ title: 'Problem Set 6' }), capture: async () => ({ dataUrl: image, closeUp: close, cursor: null }),
      // When there is first something to read on the card.
      send: (channel, v) => { if (channel === 'tutor:view' && v && (v.body.length || v.lines) && row.first == null) row.first = Math.round((Date.now() - started) / 1000); },
      complete: async (r) => { if (once && r.careful) throw new Error('no second look in this run'); row.asks++; return ask({ system: r.system, text: r.text, image: r.image, closeUp: r.closeUp, onDelta: (d) => { if (row.began == null) row.began = Math.round((Date.now() - started) / 1000); if (r.onDelta) r.onDelta(d); }, effort: r.careful ? 'high' : 'medium', signal: r.signal }); },
      checkChem: async (chem, o) => { const c = await checkChem(chem, o); row.found.push(c.problems); return c; }, log: (m) => { row.log = (row.log || []).concat(m); },
    });
    await (p.work ? t.check() : t.help());
    Object.assign(row, await mark(p, t.lesson), { seconds: Math.round((Date.now() - started) / 1000), answer: t.lesson && t.lesson.answer, verdict: t.lesson && t.lesson.verdict, unsure: Boolean(t.lesson && /could not confirm/.test(t.lesson.check)), note: t.note && t.note.text, lesson: t.lesson });
    log((row.right ? 'right  ' : 'WRONG  ') + p.id + '  ' + row.seconds + ' s (began writing ' + row.began + ' s, first hint ' + row.first + ' s), ' + row.asks + ' ask' + (row.asks > 1 ? 's' : '') + (row.found[0] && row.found[0].length ? ', first look: ' + row.found[0].join('; ') : '') + (row.why ? '  ' + row.why : ''));
    rows.push(row);
  }
  return rows;
}

async function main() {
  const arg = (n) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : ''; };
  if (!process.argv.includes('--yes')) { console.error('This uses the AI plan signed in on this computer. Add --yes to go ahead.'); process.exit(2); }
  const id = ['codex', 'opencode'].includes(arg('--plan')) ? arg('--plan') : 'claude';
  const { createFinder, toolEnv } = require('../../../src/plans/find');
  const make = id === 'opencode' ? require('../../../src/plans/opencode').createOpenCodePlan : id === 'codex' ? require('../../../src/plans/codex').createCodexPlan : require('../../../src/plans/claude').createClaudePlan;
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-chem-'));
  const plan = make({ finder: createFinder(id), baseDir, env: toolEnv, version: '0', log: () => {}, prewarm: false, ...(arg('--model') ? { allowed: [arg('--model')] } : {}) });
  const ask = async (r) => {
    const a = await plan.ask(r.text, { system: r.system, image: r.image, closeUp: r.closeUp, onDelta: r.onDelta, model: 'careful', effort: r.effort, signal: r.signal });
    if (!a || a.error) throw new Error((a && a.error) || 'no reply');
    return a.text;
  };
  try {
    const rows = await runAll({ ask, only: arg('--only') ? arg('--only').split(',') : null, once: process.argv.includes('--once'), log: console.log });
    console.log(rows.filter((r) => r.right).length + ' of ' + rows.length + ' right, ' + rows.filter((r) => r.asks > 1).length + ' needed a second look, ' + rows.filter((r) => r.unsure).length + ' said unsure');
    if (arg('--out')) fs.writeFileSync(arg('--out'), JSON.stringify(rows, null, 1));
  } finally { plan.close(); fs.rmSync(baseDir, { recursive: true, force: true }); }
}
if (require.main === module) main().then(() => process.exit(0), (e) => { console.error(e.message); process.exit(1); });
module.exports = { runAll, mark };
