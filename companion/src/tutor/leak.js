// The model is told not to put the answer in a hint. This is the check that it
// did not: a sentence of a hint that gives the final answer away is taken out
// before the hint reaches the card.
'use strict';

// "x = 9", "X=9." and "x = 9" with a real minus sign or odd spaces all compare equal.
function norm(s) {
  return String(s == null ? '' : s).normalize('NFKC').toLowerCase()
    .replace(/[−–—]/g, '-').replace(/[×·]/g, '*').replace(/\s*([-+*/^=<>(),])\s*/g, '$1').replace(/\s+/g, ' ').trim();
}
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The value on its own: "27" is not in "127", "27.5" or "27x".
// An answer that starts or ends with a bracket has its own edge ("is(1/2)x", spaces gone).
const alone = (v) => (/^[\p{L}\p{N}]/u.test(v) ? '(?<![\\p{L}\\p{N}]|\\d\\.)' : '') + escape(v) + (/[\p{L}\p{N}]$/u.test(v) ? '(?![\\p{L}\\p{N}^]|\\.\\d)' : '');
const tight = (s) => s.replace(/[\s*{}]/g, '');
// "it's 9", but not "there's 5 on both sides"
const GIVES = '(?:=|\\b(?:it|that|x|y|answer|result)[\'’]s[: ]*|\\b(?:is|are|be|equals|get|gets|gives|makes|leaves|to|answer|result|total)[: ]*)';

function sentences(text) {
  return String(text || '').split(/(?<=[.!?])\s+(?=["'(]?[\p{Lu}\d])/u).map((s) => s.trim()).filter(Boolean);
}

// The things that would give the answer away, from how the answer is written.
function secrets(answer) {
  const whole = norm(answer).replace(/\.$/, '');
  if (!whole) return [];
  const out = new Set([whole]);
  for (const part of whole.split(/;| and | or |,(?![^(]*\))/)) {
    const p = part.trim();
    if (!p) continue;
    out.add(p);
    const eq = p.lastIndexOf('=');
    if (eq >= 0) out.add(p.slice(eq + 1).trim());
  }
  out.delete('');
  return [...out];
}

// also: other names of the answer, such as a compound's ("2-methyl-2-butene").
function leaks(sentence, answer, problem, also = []) {
  const s = norm(sentence), given = norm(problem);
  for (const name of also) { const n = tight(norm(name)); if (n.length >= 5 && !tight(given).includes(n) && tight(s).includes(n)) return true;
    // A short formula, "CO2": only as a word of its own.
    if (/^[A-Z][A-Za-z]*\d[A-Za-z0-9]*$/.test(name) && n.length < 5 && !new RegExp(alone(n), 'u').test(given) && new RegExp(alone(n), 'u').test(s)) return true; }
  // Multiple choice: "B", "(b) mitochondria", "choice c".
  const choice = /^(?:choice |option )?\(?([a-h])\)?(?:[).:]|\s|$)/.exec(norm(answer));
  if (choice && new RegExp('\\b(?:answer|choice|option|choose|pick|select)\\b[^.]{0,16}(?<![a-z])\\(?' + choice[1] + '(?![a-z\'])').test(s)) return true;
  // "B is correct", "it's B".
  if (choice && new RegExp('(?<![a-z])\\(?' + choice[1] + '\\)? ?(?:is|would be) (?:the )?(?:correct|right|answer|best)|\\b(?:it|that)(?:[\'’]s| is) ?\\(?' + choice[1] + '\\)?(?=[.!,]|$)').test(s)) return true;
  for (const v of secrets(answer)) {
    // A formula is the same however it is spaced: "(1/2)xe^(2x)".
    if (tight(v).length >= 6 && /[-+/^()=]/.test(v) && !tight(given).includes(tight(v)) && tight(s).includes(tight(v))) return true;
    if (/^[a-h]$/.test(v)) continue;                                    // a bare choice letter, handled above
    if (!new RegExp(alone(v), 'u').test(s)) continue;
    if (v.includes('=')) { if (!given.includes(v)) return true; continue; }
    // A small whole number, or a value the problem itself mentions, turns up in
    // honest hints ("take 5 from both sides"): it counts only as a result.
    const ordinary = /^-?\d{1,2}$/.test(v) || new RegExp(alone(v), 'u').test(given);
    if (!ordinary || new RegExp(GIVES + alone(v) + '|' + alone(v) + ' (?:is|are|must be) (?:the|your) (?:final |right |correct )?(?:answer|result|solution)', 'u').test(s)) return true;
  }
  return false;
}

// The hint without the sentences that give the answer away; `instead` when none is left.
function withoutAnswer(text, { answer, problem, also }, instead) {
  const kept = sentences(text).filter((s) => !leaks(s, answer, problem, also));
  return kept.length ? kept.join(' ') : instead;
}

module.exports = { withoutAnswer, leaks, sentences };
