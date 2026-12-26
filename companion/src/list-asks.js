'use strict';
// The words about the person's own list, read by code (no model):
//
//   show   "show my list", "what's on my list", "what do I need to do today"
//   add    "add finish the joins lab by Friday to my list", "new task: email Lee"
//   done   "mark the joins lab done", "cross off the lab", "I finished the lab"
//   move   "move the joins lab to Friday", "push my lab to Dec 4"
//   forget "remove the charger from my list"
//
// -> { kind, what, words, dateWords, sure } or null. "done" and "move" are only
// a guess at this point: the host looks the words up in the list (src/todo.js
// find) and lets them route on as an ordinary ask when nothing matches, so
// "I finished the essay, what next" is never swallowed.
//
// A done says how sure it is. sure: true is a list verb ("mark ... done",
// "cross off", "check off", "tick off"). sure: false is a remark that may be
// about the list ("I finished the lab", "the lab is done"): the host asks
// before it acts on one. A forget that only said "the list" is sure: false too.
//
// This runs ahead of everything else, so a wrong yes is worse than a miss: a
// miss routes on as an ordinary ask, a wrong yes puts a remark on the list.
// The apostrophe, straight or curly (speech engines write the curly one).
const AP = '[\'' + String.fromCharCode(8217) + ']';
const LEAD = '^\\s*(?:(?:hey|ok|okay|so|um|uh|please|nus|pip|just click|can you|could you|would you|will you|just|now|and|then)[\\s,]+)*';
const END = '(?:[\\s,]+(?:please|thanks|thank\\s+you|now|for\\s+me))*\\s*[.!?]*\\s*$';
// The list by name. Never "my tasks" or "my task list": Tasks is the name of
// another feature ("open my tasks", "turn on my tasks"), and those words have
// to reach it.
const LIST = 'my\\s+(?:to[- ]?do\\s+list|to[- ]?dos?|list)';
// Where an add goes.
const ADD_LIST = 'my\\s+(?:to[- ]?do\\s+list|to[- ]?dos|list)';
// "The list" is the person's own only right after a list verb ("add ... to the
// list", "take ... off the list"), never after a sound-alike.
const THE_LIST = 'the\\s+(?:to[- ]?do\\s+)?list';
// A forget may still say "from my tasks", as it always could.
const FORGET_LIST = 'my\\s+(?:to[- ]?do\\s+list|to[- ]?dos?|list|task\\s*list|tasks)';

// A bare "what do I need to do" is asked about a dropped file or a selection,
// so only the one that says "today" is about the list.
const SHOW = new RegExp(LEAD + '(?:(?:show|open|read|give|tell)\\s+(?:me\\s+)?' + LIST
  + '|pull\\s+up\\s+' + LIST
  + '|(?:(?:can|could|may)\\s+i|let\\s+me)\\s+(?:see|hear|read)\\s+' + LIST
  + '|what(?:' + AP + 's|\\s+is)\\s+(?:(?:left\\s+)?on\\s+)?' + LIST + '|whats\\s+(?:left\\s+)?on\\s+' + LIST
  + '|what\\s+do\\s+i\\s+have\\s+left\\s+on\\s+' + LIST
  + '|(?:i(?:' + AP + 'd|\\s+would)\\s+like|i\\s+want|i\\s+need)\\s+to\\s+(?:see|hear|read|check)\\s+(?:what(?:' + AP + 's|\\s+is)\\s+on\\s+|whats\\s+on\\s+)?' + LIST
  + '|' + LIST + ')(?:\\s+(?:for\\s+)?today)?' + END
  + '|' + LEAD + 'what\\s+do\\s+i\\s+(?:need|have)\\s+to\\s+do\\s+today' + END, 'i');

// An add needs an add verb. With none, "turn on my tasks" became a task called
// "turn" and "I have too much on my list" became one called "I have too much".
// "I'd like to add ...", "I want to put ..." are the same verb, said politely.
const WANT = '(?:i(?:' + AP + 'd|\\s+would)\\s+(?:(?:like|love)\\s+to\\s+)?|i\\s+(?:want|need)\\s+to\\s+)?(?:please\\s+)?';
const ADD = new RegExp(LEAD + WANT + '(?:add|put)\\s+(.+?)\\s+(?:to|on|onto|in|into)\\s+' + ADD_LIST + END, 'i');
const ADD_LEAD = new RegExp(LEAD + WANT + '(?:add|put)\\s+(?:to|on|onto|in)\\s+' + ADD_LIST + '\\s*[:,]?\\s+(.+?)' + END, 'i');
// "add buy a charger to the list": the verb said, and "the list" for "my list".
const ADD_THE = new RegExp(LEAD + WANT + '(?:add|put)\\s+(.+?)\\s+(?:to|on|onto)\\s+' + THE_LIST + END, 'i');
// "new task: email Lee". The colon is what makes it an add.
const ADD_NEW = new RegExp(LEAD + 'new\\s+(?:task|to[- ]?do)\\s*:\\s*(.+?)' + END, 'i');
// With the verb said, only a question is not a thing to add ("add what to my list").
const NOT_A_THING = /^(?:what|which|who|whom|whose|when|where|why|how|anything|something|nothing|back)\b/i;
// A bare "this", "that" or "it" is whatever is on the screen: "add this to my list".
const BARE_POINT = /^(?:this|that|it|these|those|them)(?:\s+ones?)?$/i;
// "This email", "that row", "it": a thing on the screen, not one on the list.
const POINTING = /^(?:this|that|these|those|it)\b/i;
// After "the list" the thing has to read like a task. "Add a row to the list",
// "add 5 to the list" and "put my name on the list" are about a document.
const NOT_A_TASK = /^(?:(?:an?|another|the|this|that|these|those|it|them|my|your|our|his|her|their|its|one|two|three|four|five|six|seven|eight|nine|ten|more|some|any|each|every|all|both|new|extra)\b|\d)/i;

// Speech often hears "add" as "I'd", "at", "and", "had" or "ad" (live
// 2026-11-30: five tries of "add send the report by Friday to my list" were
// heard as "I'd send the report ..." and the reflex layer kept each one as a
// note). The sound-alikes count only in the plainest shape: the sound-alike,
// two or more words, then "to my list" and nothing after it.
const SOFT_LEAD = '^\\s*(?:(?:hey|ok|okay|so|um|uh|please|nus|pip|just click|can you|could you|would you|will you|just|now)[\\s,]+)*';
const ADD_HEARD = new RegExp(SOFT_LEAD + '(?:i' + AP + 'd|at|and|had|ad)\\s+(\\S+(?:\\s+\\S+)+?)\\s+to\\s+' + ADD_LIST + END, 'i');
// Not a thing to add: a question about the list, or something to do with it.
const NOT_ADD = /^(?:what|which|who|when|where|why|how|did|do|does|is|are|was|were|can|could|should|would|show|read|open|tell|give|list|go|get|look|listen|anything|something|nothing|i\s+(?:want|need|would like)\s+to\s+(?:see|hear|look|listen|go|get)|take me|back)\b/i;
// After a sound-alike these are ordinary speech, where the word really was
// "I'd", "and", "at" or "had": "I'd like to see ...", "had too much ...",
// "and then go back ...", "at least ...".
const NOT_HEARD = /^(?:like|love|want|need|have|has|had|hate|prefer|rather|better|been|be|got|going|gone|to|too|a|an|the|my|your|our|this|that|these|those|it|its|i|you|we|they|he|she|there|here|then|also|so|but|or|if|when|while|because|not|no|never|just|now|maybe|least|most|all|some|any|much|many|more|enough|plenty|lots|one|another|everything|first|last|next|once|up|down|over|scroll|switch|jump|navigate|return|come|head|skip|bring|stick|compare|compared|according|thanks|welcome)\b/i;
// "had one more thing to add to my list" already has its verb: it is a remark.
const HAS_VERB = /\b(?:add(?:s|ed|ing)?|put(?:s|ting)?)\b/i;

// "remove the charger from my list", "take the report off my list".
const FORGET = new RegExp(LEAD + '(?:remove|delete|take|drop|scratch|erase)\\s+(.+?)\\s+(?:from|off|off\\s+of)\\s+' + FORGET_LIST + END, 'i');
// "remove the charger from the list", "take the charger off the list".
const FORGET_THE = new RegExp(LEAD + '(?:remove|take)\\s+(.+?)\\s+(?:from|off|off\\s+of)\\s+' + THE_LIST + END, 'i');
// "Remove the duplicates from the list" and "take the first row off the list"
// are about a list in a document.
const NOT_ON_IT = /^(?:(?:them|all|every|each|any|some|both|everything|anything|something|first|last|second|third|next|previous|top|bottom|duplicates?|blanks?|empty|extra|items?|rows?|columns?|bullets?|numbers?|entry|entries|elements?|lines?|names?|one)\b|\d)/i;

// The list verbs. "... off my list" may follow any of them.
const ON_LIST = '(?:\\s+(?:on|from)\\s+(?:' + LIST + '|' + THE_LIST + '))?';
const OFF_LIST = '(?:\\s+(?:of\\s+)?(?:' + LIST + '|' + THE_LIST + '))?';
const DONE_SURE = new RegExp(LEAD + '(?:mark\\s+(.+?)\\s+(?:as\\s+)?(?:done|finished|completed?)' + ON_LIST
  + '|(?:cross|check|tick)\\s+off\\s+(.+?)' + ON_LIST
  + '|(?:cross|check|tick)\\s+(.+?)\\s+off' + OFF_LIST + ')' + END, 'i');
// A remark, and only after "I": "did it send" and "done with the report" are
// not the person saying they finished something.
const DONE_I = new RegExp(LEAD + 'i(?:(?:' + AP + '?ve|\\s+have)?\\s+(?:(?:just|already|finally)\\s+)?(?:finished|completed|did)|(?:' + AP + '?m|\\s+am)\\s+(?:(?:all|finally|already)\\s+)?done\\s+with)\\s+(.+?)' + END, 'i');
// "the lab is done": three words or fewer before "is".
const DONE_IS = new RegExp(LEAD + '(\\S+(?:\\s+\\S+){0,2})\\s+is\\s+(?:done|finished)' + END, 'i');
// What "is done" is as often said about: the page, the day, a meal.
const NOT_MINE = /^(?:this|that|these|those|it|what|when|who|which|where|why|how|if|once|after|until|everything|nothing|something|anything|dinner|lunch|breakfast|class|school|work|he|she|we|they|you|i)\b/i;
// "I did not ...", "I did well on ...", "I did my best", "I finished most of
// ...": not a done.
const NOT_DONE = /^(?:not|never|well|good|great|bad|badly|poorly|ok|okay|fine|nothing|everything|something|anything|too|so|all|most|some|half|part|my\s+(?:best|part))\b/i;
// "I finished the essay, what next": the rest of the sentence is an ask.
const THEN_ASKS = /,\s*(?:(?:so|and|but|now)\s+)*(?:what|which|who|whom|whose|when|where|why|how|can|could|should|would|will|do|does|did|is|are|am)\b/i;
const ASKS = /\b(?:what|why|how|which|who|where|when)\b/i;

// A move ends in a date: a weekday, today, tomorrow, tonight, next week, a
// month with a day, or a date in numbers. "Move the lab to the top" and
// "change my wallpaper to blue" end in something else.
const WEEKDAY = '(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|mon|tues?|weds?|thu(?:rs?)?|fri)\\.?';
const MONTH = '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\\.?';
const NTH = '\\d{1,2}(?:st|nd|rd|th)?';
const DATE = new RegExp('^(?:(?:on\\s+)?(?:(?:(?:this|next)\\s+)?' + WEEKDAY + '|today|tonight|tomorrow'
  + '|(?:the\\s+)?' + MONTH + '\\s+' + NTH + '(?:,?\\s+\\d{4})?'
  + '|(?:the\\s+)?' + NTH + '\\s+(?:of\\s+)?' + MONTH + '(?:,?\\s+\\d{4})?'
  + '|\\d{1,2}[/.-]\\d{1,2}(?:[/.-]\\d{2,4})?|\\d{4}-\\d{1,2}-\\d{1,2})'
  + '(?:\\s+(?:morning|afternoon|evening|night))?(?:\\s+(?:at|by)\\s+\\d{1,2}(?::\\d{2})?\\s*(?:am|pm)?)?'
  + '|next\\s+week)$', 'i');
// "move the lab to Friday". The last "to" is the one before the date.
const MOVE = new RegExp(LEAD + '(?:move|change|push|shift|reschedule)\\s+(.+)\\s+to\\s+(.+?)' + END, 'i');
// "the lab moved to Dec 4", "the lab is now due Friday", "the lab is due Friday now".
const MOVED = new RegExp(LEAD + '(?:actually[\\s,]+)?(.+?)\\s+(?:got\\s+)?moved\\s+to\\s+(.+?)' + END, 'i');
const NOW_DUE = new RegExp(LEAD + '(?:actually[\\s,]+)?(.+?)\\s+is\\s+now\\s+due\\s+(?:to\\s+|on\\s+)?(.+?)' + END, 'i');
const DUE_NOW = new RegExp(LEAD + '(?:actually[\\s,]+)?(.+?)\\s+is\\s+due\\s+(?:on\\s+)?(.+?)[\\s,]+now' + END, 'i');
// The small words in front of a task name: "the lab", "my joins lab", "that lab".
const ARTICLE = /^(?:(?:the|my|that|this|a|an)\s+)+/i;

function tidy(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }
function name(s) { return tidy(String(s || '').replace(ARTICLE, '')); }

// The thing after an add verb, or null when it is a question or a bare "this".
function added(raw) {
  const what = tidy(raw);
  return what.length >= 2 && !NOT_A_THING.test(what) && !BARE_POINT.test(what) ? { kind: 'add', what } : null;
}

// The thing after a sound-alike, or null when the words are ordinary speech.
function heardThing(t) {
  // A question is never an add: "and can I send that to my list?"
  if (/\?\s*$/.test(t)) return null;
  const m = ADD_HEARD.exec(t);
  if (!m) return null;
  const raw = tidy(m[1]);
  if (NOT_ADD.test(raw) || NOT_HEARD.test(raw)) return null;
  // "at add milk": the verb came through after all, and is not part of the thing.
  const what = tidy(raw.replace(/^(?:add|put)\s+/i, ''));
  if (what.length < 2 || HAS_VERB.test(what)) return null;
  return what;
}

// A move, or null. "Move this window to the left" points at the screen and
// does not end in a date, so it is null twice over.
function moved(t) {
  let m = MOVE.exec(t);
  if (m) {
    const thing = tidy(m[1]), dateWords = tidy(m[2]);
    if (!DATE.test(dateWords) || POINTING.test(thing)) return null;
    const words = name(thing);
    return words ? { kind: 'move', words, dateWords } : null;
  }
  m = MOVED.exec(t) || NOW_DUE.exec(t) || DUE_NOW.exec(t);
  if (!m) return null;
  const thing = tidy(m[1]), dateWords = tidy(m[2]);
  // "That lab moved to Dec 4" names a lab; a bare "that" or "this one" does not.
  if (!DATE.test(dateWords) || BARE_POINT.test(thing) || /^(?:this|these|those|it)\b/i.test(thing)) return null;
  const words = name(thing);
  return words ? { kind: 'move', words, dateWords } : null;
}

// The task a done names, or null when it points at the screen or asks on.
function doneWith(raw, sure) {
  const thing = tidy(raw);
  if (POINTING.test(thing) || THEN_ASKS.test(thing)) return null;
  const words = name(thing);
  return words && words.split(' ').length <= 8 ? { kind: 'done', words, sure } : null;
}
function finished(t) {
  let m = DONE_SURE.exec(t);
  if (m) return doneWith(m[1] || m[2] || m[3], true);
  m = DONE_I.exec(t);
  if (m) { const thing = tidy(m[1]); return NOT_DONE.test(thing) || ASKS.test(thing) ? null : doneWith(thing, false); }
  m = DONE_IS.exec(t);
  if (m && !NOT_MINE.test(tidy(m[1])) && !NOT_MINE.test(name(m[1]))) return doneWith(m[1], false);
  return null;
}

function parseListAsk(text) {
  const t = tidy(text);
  if (!t || t.length > 240) return null;
  if (SHOW.test(t)) return { kind: 'show' };
  let m = FORGET.exec(t);
  if (m) { const words = name(m[1]); if (words) return { kind: 'forget', words }; }
  m = FORGET_THE.exec(t);
  if (m) { const words = name(m[1]); if (words && !POINTING.test(tidy(m[1])) && !NOT_ON_IT.test(words)) return { kind: 'forget', words, sure: false }; }
  m = ADD_LEAD.exec(t) || ADD.exec(t);
  if (m) return added(m[1]);
  m = ADD_THE.exec(t);
  if (m) { const a = added(m[1]); return a && !NOT_A_TASK.test(a.what) ? a : null; }
  m = ADD_NEW.exec(t);
  if (m) return added(m[1]);
  const heard = heardThing(t);
  if (heard) return { kind: 'add', what: heard };
  // A question is never a done or a move: "did it send?", "is the lab done?"
  if (/\?\s*$/.test(t)) return null;
  return moved(t) || finished(t);
}

module.exports = { parseListAsk };
