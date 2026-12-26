'use strict';
// Which saved notes fit a question: word against word, on this computer, with
// no model and nothing to load, so an answer does not wait for it. Pure.
const { tokenize, queryTerms } = require('./recall/bm25');

// "studying" fits "study", "bio" fits "biology", "calc" fits "calculus": one word begins the other.
// 1 for the same word, less for a shared start, 0 for none.
const ENDINGS = /(?:ing|ed|es|er|s|y|ies)$/;
function fit(a, b) {
  if (a === b) return 1;
  const [short, long] = a.length < b.length ? [a, b] : [b, a];
  if (/\d/.test(short + long)) return 0;
  if (short.length >= 3 && long.startsWith(short) && (short.length >= 4 || long.length >= 6)) return short.length >= 4 ? 0.7 : 0.4;
  const stem = short.replace(ENDINGS, '');
  return stem.length >= 4 && stem === long.replace(ENDINGS, '') ? 0.7 : 0;
}

// Words that half the notes are written with ("You like ...", "You want ..."), so they tell nothing apart.
const LOOSE = new Set(['like', 'want', 'need', 'prefer', 'preference', 'help', 'use', 'using', 'user', 'good', 'best', 'more', 'some', 'open', 'person']);

// notes: [{ text, ... }] in their usual order -> all of them, those that fit first,
// best first. A word few notes hold counts for more. Ties, and the rest, keep their order.
function pickNotes(question, notes) {
  const terms = queryTerms(question).filter((t) => !LOOSE.has(t)).slice(0, 40);
  if (!terms.length || !notes.length) return notes.slice();
  const words = notes.map((n) => Array.from(new Set(tokenize(n.text))));
  const score = new Array(notes.length).fill(0);
  for (const t of terms) {
    const fits = words.map((list) => { let best = 0; for (const w of list) { const f = fit(t, w); if (f > best) best = f; } return best; });
    const holding = fits.filter(Boolean).length;
    if (!holding) continue;
    const rare = Math.log(1 + notes.length / holding);
    fits.forEach((f, i) => { score[i] += f * rare; });
  }
  return notes.map((n, i) => ({ n, i })).sort((a, b) => score[b.i] - score[a.i] || a.i - b.i).map((x) => x.n);
}

module.exports = { pickNotes };
