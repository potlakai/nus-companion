// The questions the router and the guide ask about an utterance or a screen,
// as typed objects: choice, score, noul. They are answered on this computer by
// rules (rules.js). The original could also send them to a cloud service; this
// fork never does, so ready() is always false and callers take the local path.
const choice = (instructions, criteria) => ({ type: 'choice', instructions, criteria });
const score = (instructions, criteria) => ({ type: 'score', instructions, criteria });
const noul = (instructions, criteria) => (criteria ? { type: 'noul', instructions, criteria } : { type: 'noul', instructions });

function ready() { return false; }
async function systemOne() { throw new Error('local rules only'); }

module.exports = { systemOne, choice, score, noul, ready };
