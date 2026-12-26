// What a student says or types to the tutor, read by code so it is instant.
'use strict';
const { howTo } = require('../guide/how-to');

const LEAD = '^\\s*(?:(?:hey|hi|ok|okay|so|um+|uh+|please|pip|just click|just|now|well|alright|and|can you|could you|would you|will you|can i|could i|i want you to|i want to|i want|i need you to|i need|let\'s|go ahead and)[\\s,]+)*';
const END = '(?:\\s+(?:please|now|for me|again|too|thanks))*[\\s.!?]*$';
const whole = (body) => new RegExp(LEAD + '(?:' + body + ')' + END, 'i');

// Only while a lesson is on the card.
const ON_CARD = [
  ['check', whole('i(?:\'ve| have)? (?:fixed|did|corrected|changed|redid|finished|solved) (?:it|that|this|the step)|i(?:\'m| am) done|done|check (?:it|that|this|again)|is (?:it|that|this) right(?: now)?|how about now|did i (?:get|do) (?:it|that|this)(?: right)?')],
  ['simpler', whole('(?:explain|say|put) (?:it|that|this) (?:(?:more )?simply|simpler|(?:in )?(?:a )?(?:simpler|easier)(?: way| words| terms)?|differently|another way)|simpler|explain simpler|i don\'?t (?:get|understand)(?: it| that| this)?|i\'?m (?:lost|confused)')],
  ['full', whole('(?:(?:show|give|tell)(?: me)? )?(?:the )?(?:full|whole|complete) (?:working|solution|answer)|(?:show|give|tell)(?: me)? the (?:answer|solution)|(?:just )?(?:solve it|the answer)|what(?:\'s| is) the (?:final )?answer|answers? only')],
  ['nextproblem', whole('(?:(?:the )?next|do the next|on to the next) (?:problem|question|one|exercise)|(?:move on|new problem)')],
  ['next', whole('(?:(?:give|show|tell)(?: me)? )?(?:the |a |another )?(?:next )?(?:hint|step)|next|(?:what(?:\'s| is) )?(?:the )?next step|what(?:\'s| is| do i do)? next|keep going|continue|go on|another(?: one| hint)?|i\'?m stuck')],
  ['back', whole('(?:go )?back(?: to the hint)?')],
  ['close', whole('close(?: (?:it|this|the card|the lesson))?|(?:put it|go) away|got it|thanks|thank you')],
];

// Checking their own work. Mail, spelling and the like are not schoolwork lines:
// those stay with the answers that already handle them.
const CHECK = [
  whole('(?:double[- ]?check|check|grade|mark|go over|look over|review|correct)(?: over)? (?:my|this|the|these) (?:[\\w\']+ ){0,2}?(?:work|working|answers?|math|maths|homework|solution|proof|steps?|calculations?|assignment|problems?|problem set|pset|equations?|derivation|integral|derivative)'),
  whole('(?:where|what) did i (?:go|get|do|mess up)(?: it)?(?: wrong)?(?: here)?|(?:find|spot|show me|where(?:\'s| is| are)) (?:my|the|any) mistakes?|is my (?:answer|work|solution|proof|working) (?:right|correct|ok|okay)|did i (?:get|do|solve) (?:this|it|that|these) (?:right|correctly)'),
];

// The same with the problem or their answer said along: "check my answer for problem 1: I got 6x - 4".
// The words go to the check with it, because that answer may not be written on the screen.
const PLACE = '(?:\\s+(?:for|on|to|in|of) (?:(?:the |this |that )?(?:problem|question|exercise|number|part|step)(?:\\s*#?(?:\\d+[a-z]?|[a-z]))?|#?\\d+[a-z]?|this(?: one)?|that(?: one)?))';
const GOT = '(?:i (?:got|have|put|said|wrote|think it(?:\'s| is))|it(?:\'s| is)|is it) .+';
const CHECK_SAID = [
  new RegExp(LEAD + '(?:double[- ]?check|check|grade|mark|go over|look over|review|correct) (?:my|this|the|these) (?:[\\w\']+ )?(?:work|working|answers?|math|maths|solution|proof|steps?|calculations?)(?:' + PLACE + '(?:[\\s,:;.-]+' + GOT + ')?|[\\s,:;.-]+' + GOT + ')' + END, 'i'),
  new RegExp(LEAD + '(?:is|are) my (?:answers?|work|solution|proof|working)' + PLACE + '?(?:[\\s,:;.-]+.{1,80}?)?\\s+(?:right|correct|ok|okay)' + END, 'i'),
];
// With a lesson up, an answer said on its own is one to check: "I got 6x - 4", "is 6x - 4 right?".
const SAID_ANSWER = [
  new RegExp(LEAD + '(?:for (?:problem|question|number) ?#?\\d+[\\s,:]+)?i (?:got|have|put|think it(?:\'s| is)) (?!(?:it|them|that|this|\\d+ (?:wrong|right|minutes?|questions?|problems?|more|left))\\b)(?=[^?]*[\\d=^+*/])[^?]{1,80}' + END, 'i'),
  new RegExp(LEAD + '(?:is|would) (?:(?:it|the answer) )?(?=[^?]*[\\d=^+*/])(?!(?:problem|question|exercise|number|step|line)\\b)[^?]{1,80}?(?: be)? (?:right|correct)' + END, 'i'),
];

const HELP = whole('help(?: me)?(?: (?:with|on|out with|solve|do|start|understand))? (?:this|my|the|these)(?: [\\w\']+)? (?:problem|question|exercise|homework|proof|equation|integral|assignment|problem set|pset|worksheet)(?: \\d+)?|(?:give me )?a (?:hint|nudge)(?: (?:on|for|with) (?:this|it)(?: (?:one|problem|question))?)?|i\'?m stuck(?: (?:on|with) (?:this|it)(?: (?:one|problem|question))?)?|how do i (?:solve|do|start|approach|prove) this(?: (?:one|problem|question|proof))?|tutor me|help me study this');
// "Solve question 4", "walk me through this problem", "explain this proof".
const PROBLEM = /\b(?:solve|answer|explain|do|start|prove|understand|work (?:through|out)|walk me through|help (?:me )?(?:with|on)|hint (?:for|on)|stuck on)\b.{0,20}\b(?:(?:this|the|that|next|current|my) (?:\w+ )?(?:problem|question|exercise|equation|integral|derivative|proof|theorem|worksheet|homework|pset|problem set)|(?:question|problem|exercise|number)\s*#?\d+|solve this)\b|^\W*(?:please )?solve (?:this|it)\b/i;
const REOPEN = whole('(?:bring back|reopen|open|show(?: me)?) (?:my |the )?(?:last )?(?:lesson|lesson card|tutor card)');

// Asked outright for the answer to what is on the screen, with no lesson up.
const WANTS_ANSWER = /\b(?:give|show|tell) me the (?:full )?(?:answer|solution|working)|\bjust (?:the answer|solve|answer)\b|\bwhat(?:'s| is) the answer\b|\bfull (?:working|solution)\b/i;
// Reads like a question about the lesson, not a task or a place on the screen.
const QUESTION = /^\s*(?:(?:ok|okay|so|but|wait|and|pip|um+|hmm+)[\s,]+)*(?:why|how come|what (?:does|do|is|are|if|about|did|was)|what'?s|how (?:does|do i|do you|did|is|can|would)|is (?:it|this|that|the)|are|does|do (?:i|you|we)|can (?:i|you explain)|could (?:i|you explain)|should i|would|explain|i (?:thought|got|think|don'?t|tried)|where (?:does|did)|when|which)\b/i;
const NOT_LESSON = /\b(?:click|button|menu|settings?|weather|email|calendar|remind|timer|open|window|tab|app|my (?:list|week|routine)|where(?:'s| is| are) (?:the|my))\b/i;

// -> { act, text? } or null when it is not for the tutor.
// showing: a lesson is on the card. kept: one was, and can be opened again.
function tutorWords(text, { showing = false, kept = false } = {}) {
  const t = String(text || '').replace(/[’‘]/g, "'").trim();
  if (!t || t.length > 500) return null;
  if (showing) for (const [act, re] of ON_CARD) if (re.test(t)) return { act };
  if (CHECK.some((re) => re.test(t))) return { act: 'check' };
  if (CHECK_SAID.some((re) => re.test(t)) || (showing && SAID_ANSWER.some((re) => re.test(t)))) return { act: 'check', text: t };
  if (kept && REOPEN.test(t)) return { act: 'reopen' };
  // "What buttons do I press to make a chart in Excel" is about the app, not the homework.
  const how = howTo(t);
  if (how === 'app' || (how && !showing)) return null;
  if (HELP.test(t) || (PROBLEM.test(t) && !NOT_LESSON.test(t))) return { act: 'help', text: t };
  // Another problem by number starts a new lesson; a question is about this one.
  if (showing && /\b(?:problem|question|exercise|number)\s*#?\d+/i.test(t)) return { act: 'help', text: t };
  if (showing && t.length > 3 && QUESTION.test(t) && !NOT_LESSON.test(t)) return { act: 'ask', text: t };
  return null;
}

module.exports = { tutorWords, wantsAnswer: (text) => WANTS_ANSWER.test(String(text || '').replace(/[’‘]/g, "'")) };
