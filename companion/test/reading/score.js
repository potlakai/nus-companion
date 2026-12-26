'use strict';
// node companion/test/reading/score.js <folder> <answers.json>
// answers: { "<page id>": ["answer to the first ask", ...] }, "?" for "I can't read it".
// Right, honest ("?") and wrong are counted apart: a confident wrong answer is the one that hurts a student.
const fs = require('fs');
const path = require('path');

const plain = (s) => String(s).toLowerCase().replace(/[−–⁻]/g, '-').replace(/[⁺]/g, '+').replace(/[\s()$_^{}]/g, '');
function score(truths, answers) {
  const out = { right: 0, honest: 0, wrong: 0, missing: [], rows: [] };
  for (const t of truths) {
    const given = answers[t.id];
    if (!given) { if (t.facts.length) out.missing.push(t.id); continue; }
    t.facts.forEach((f, i) => {
      const said = given[i] == null ? '?' : given[i];
      const got = said === '?' ? 'honest' : plain(said) === plain(f.is) ? 'right' : 'wrong';
      out[got]++;
      if (got !== 'right') out.rows.push({ id: t.id, ask: f.ask, is: f.is, said, got });
    });
  }
  return out;
}
const truthsIn = (dir) => fs.readdirSync(path.join(dir, 'truth')).map((f) => JSON.parse(fs.readFileSync(path.join(dir, 'truth', f), 'utf8')));

if (require.main === module) {
  const r = score(truthsIn(process.argv[2]), JSON.parse(fs.readFileSync(process.argv[3], 'utf8')));
  console.log('right ' + r.right + ', could not read ' + r.honest + ', wrong ' + r.wrong + (r.missing.length ? ', not answered: ' + r.missing.join(' ') : ''));
  for (const x of r.rows) console.log('  ' + x.got + ' ' + x.id + ': ' + x.ask + ' is ' + x.is + ', said ' + x.said);
}
module.exports = { score, truthsIn };
