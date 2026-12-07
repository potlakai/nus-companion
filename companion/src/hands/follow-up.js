'use strict';
// "Fix the error you just made" went to the guide, which said it
// needed more context. Words that point back at what Hands just did go back to Hands with what it did, as a
// new ask. Only while the run is fresh (the agent's own follow-up window) and never from the open mic: the
// host checks both. Nothing here skips a card: a follow-up is a run like any other.
// Nothing here is an answer. Hands waits on a question only as a card (consent.js), and the code that used to
// guess whether its last sentence was a question is gone (2026-12-02).

// Pointing back at what Hands just did. "this" is left out: "fix this" is about the screen. Whole
// sentences only: "that's wrong, the answer is 42" and "fix the typo in this paragraph" are not about Hands.
const DID = '(?:did|made|typed|wrote|put|opened|clicked|entered|pressed|filled|added|pasted|deleted|changed|searched)';
const BACK = /^\s*(?:(?:no|hey|ok|okay|oh|wait|actually|please|um+|uh+)[\s,]+)*/i;
const REFERS = [
  // "fix the error you just made", "delete what you typed", "close the tab you opened"
  new RegExp('\\b(?:fix|undo|redo|correct|change|delete|remove|retry|revert|clear|erase|close|move|replace)\\b.{0,60}\\byou (?:just |already )?' + DID + '\\b', 'i'),
  // "fix it", "undo that", "correct the mistake"
  /^(?:(?:can|could|would) you |now |then )*(?:fix|undo|correct|revert|delete|remove) (?:it|that|the (?:error|mistake|typo)s?)(?:[\s,]+(?:please|now|again))*[\s.!?]*$/i,
  // "that's wrong", "that is not what I asked for, try again"
  /^(?:that|it)(?:'s| is| was) (?:wrong|not right|incorrect|not what i (?:asked|wanted|meant)(?: for| you to do)?)(?:[\s,.]+(?:please|try (?:it |that )?again|fix (?:it|that)|undo (?:it|that)|do it again))*[\s.!]*$/i,
  /^not what i (?:asked|wanted|meant|said)(?: for| you to do)?[\s.!]*$/i,
  // "you made a mistake", "you typed it in the wrong box"
  /^you (?:just )?(?:made|did) (?:a|an|the) ?(?:\w+ )?(?:mistake|error|typo)\b/i,
  /^you (?:just )?(?:typed|put|clicked|wrote|entered|opened|pasted)\b.{0,40}\bwrong (?:box|field|place|one|line|tab|window|app|page|spot)\b/i,
  /^try (?:that |it )?again[\s.!]*$/i,
];
// A question about it is a question ("why is that wrong", "did you make a mistake?").
const QUESTION = /^\s*(?:(?:hey|ok|okay|so|um+|uh+)[\s,]+)*(?:how|why|what|where|when|who|which|is|are|was|were|does|do|did|should|will|tell me)\b/i;
const MAX_WORDS = 14;

function refersBack(text) {
  const t = String(text || '').replace(/[‘’]/g, "'").trim();
  if (!t || t.split(/\s+/).length > MAX_WORDS || QUESTION.test(t)) return false;
  const bare = t.replace(BACK, '');
  return REFERS.some((re, i) => re.test(i === 0 ? t : bare));
}

module.exports = { refersBack, REFERS };
