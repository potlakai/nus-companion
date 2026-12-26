'use strict';
// The words about routines, read by code (no model), like the focus guard's:
//
//   save   "remember how I did that", "save that as my study setup",
//          "remember how I did that as my morning routine"
//   run    "do my morning routine", "run my study setup", "start my usual morning routine",
//          "run my morning", "start my day"
//   every  "do that every morning", "run my study routine every morning"
//   stop   "stop doing that every morning", "stop my morning routine", "turn off my morning routine"
//   list   "what are my routines", "what's my morning routine"
//   setup  "set up my morning", "change my morning routine", "help me set up my morning"
//
// -> { kind, name, when, auto } or null. Anything else routes as before:
// "remember that my exam is Friday" is a memory fact and "run my routine"
// with no name is still the reflex layer's replay of the latest one.
// The apostrophe, straight or curly (speech engines write the curly one).
const AP = '[\'' + String.fromCharCode(8217) + ']';
const LEAD = '^\\s*(?:(?:hey|ok|okay|so|um|uh|please|nus|pip|just click|can you|could you|would you|will you|lets|let\'s|now|just|and|then)[\\s,]+)*';
// "... please", "... for me": polite words at the end are not part of a name.
const END = '(?:[\\s,]+(?:please|thanks|thank\\s+you|now|for\\s+me))*\\s*[.!?]*\\s*$';
// The morning words. Only these can turn "that" (the last few steps) into a
// morning routine: "do that every time" or "stop doing that automatically" is
// as often a remark about something else the Knot did.
const MORNING_EVERY = '(?:every\\s+(?:morning|day|weekday)|each\\s+(?:morning|day)|in\\s+the\\s+mornings?|when\\s+i\\s+(?:start|log\\s?in|sign\\s?in|turn\\s+on)(?:\\s+(?:my\\s+)?(?:pc|computer|laptop|day))?|when\\s+(?:my\\s+)?(?:pc|computer|laptop)\\s+starts)';
const EVERY = '(?:' + MORNING_EVERY + '|every\\s+time|automatically|by\\s+itself)';

const SAVE_HOW = new RegExp(LEAD + '(?:remember|save|keep|learn)\\s+how\\s+i\\s+(?:did|do|just\\s+did)\\s+(?:that|this|it)(?:\\s+(?:as|for)\\s+(.+?))?(?:\\s+' + MORNING_EVERY + ')?' + END, 'i');
// "save that as my study setup", "make that my morning routine". The verbs
// that also make memory facts (remember, save, keep) need "as" or "for", so
// "remember that I like my coffee routine" stays a fact.
const SAVE_AS = new RegExp(LEAD + '(?:(?:remember|save|keep|learn|set)\\s+(?:that|this|those|these|it)(?:\\s+steps?)?\\s+(?:as|for|to\\s+be)\\s+|(?:make|call|name)\\s+(?:that|this|those|these|it)(?:\\s+steps?)?\\s+(?:as\\s+|for\\s+|to\\s+be\\s+)?)((?:my|the|an?)\\s+.+?|.+?\\s+(?:routine|setup|set\\s+up))' + END, 'i');
const RUN = new RegExp(LEAD + '(?:run|do|start|play|launch|begin|kick\\s+off|replay)\\s+(my|the)\\s+(?:usual\\s+)?(.+?)' + END, 'i');
// "... anymore" at the end is not part of a name: "don't do my morning routine anymore".
const STOP = new RegExp(LEAD + '(?:stop|cancel|quit|turn\\s+off|disable|do\\s+not|don' + AP + '?t)\\s+(?:doing\\s+|do\\s+|running\\s+|run\\s+|starting\\s+|start\\s+)?(?:that|this|it|(my|the)\\s+(.+?))(?:\\s+(' + EVERY + '))?(?:\\s+(?:anymore|any\\s+more|any\\s+longer))?' + END, 'i');
// "run my morning", "start my day": the morning routine, in these exact
// shapes only. "Start my morning with coffee" and "do my morning reading" are
// something else.
const RUN_MORNING = new RegExp(LEAD + '(?:(?:run|start|do)\\s+my\\s+morning|start\\s+my\\s+day)' + END, 'i');
const RUN_EVERY = new RegExp(LEAD + '(?:run|do|start|play|launch)\\s+(?:that|this|it|(my|the)\\s+(.+?))\\s+(' + EVERY + ')' + END, 'i');
const EVERY_RE = new RegExp('\\b' + EVERY + '\\b', 'i');
const MORNING_EVERY_RE = new RegExp('\\b' + MORNING_EVERY + '\\b', 'i');
// "what are my routines", and "what's my morning routine": the one that is
// asked about is in the list that is read back.
const LIST = new RegExp(LEAD + '(?:what(?:' + AP + 's|\\s+are|\\s+is)?\\s+(?:in\\s+)?my\\s+(?:morning\\s+)?routines?|(?:list|show)(?:\\s+me)?\\s+my\\s+(?:morning\\s+)?routines?|which\\s+routines\\s+do\\s+i\\s+have)' + END, 'i');
const NAME_END = /\b(routine|ritual|setup|set up|flow)$/;
// "set up my morning", "change my morning routine", "make a morning routine":
// the morning is described again from the start (src/reflex/morning-plan.js).
// Never "plan my morning": that is asked of a chat assistant.
const MORNING = '(?:morning|start\\s+of\\s+(?:the\\s+|my\\s+)?day)';
// "I want to set up my morning", "help me set up my morning": the same ask.
const ASKING = '(?:(?:i\\s+(?:want|need|would\\s+like)|i' + AP + 'd\\s+like)\\s+to\\s+|help\\s+me\\s+(?:to\\s+)?)?';
const SETUP = new RegExp(LEAD + ASKING + '(?:(?:set\\s?up|change|redo|edit|update|fix|make|create|build)\\s+(?:my|a|the|me\\s+a)\\s+(?:new\\s+)?' + MORNING + '(?:\\s+(?:routine|setup|set\\s+up))?'
  + '|set\\s+my\\s+' + MORNING + '(?:\\s+routine)?\\s+up)' + END, 'i');

// "my morning routine" -> "morning"; "a routine" -> "". Never longer than 40.
function cleanName(raw) {
  let n = String(raw || '').toLowerCase().replace(EVERY_RE, ' ').replace(/[.!?"]+/g, ' ');
  n = n.replace(/\b(my|the|an?|usual|new|own|called|named)\b/g, ' ').replace(/\b(routine|ritual|flow)\b/g, ' ').replace(/\s+/g, ' ').trim();
  return n.slice(0, 40);
}
function morningName(name) { return /\b(morning|start of (?:the |my )?day|startup|start up|wake ?up|daily)\b/i.test(String(name || '')); }

// The name when the words name a routine, else null. The words must end in
// "routine" (or ritual, setup, flow): "run my code" and "run my setup wizard"
// are not routines. A bare "the setup" or "the flow" is an installer or
// anything else, so those two need a word before them ("study setup").
function routineName(raw) {
  const r = String(raw || '').toLowerCase().replace(EVERY_RE, ' ').replace(/[.!?",]+/g, ' ').replace(/\s+/g, ' ').trim();
  const m = NAME_END.exec(r);
  if (!m) return null;
  if (!/^(routine|ritual)$/.test(m[1]) && !cleanName(r.slice(0, m.index))) return null;
  return cleanName(r);
}

// The name in "run my ..." or "stop the ...", else null. "run the python
// setup" and "start the user flow" are about software, so only "my" makes a
// setup or a flow the person's own. After "the" the words must end in
// "routine" itself, or be the morning one ("run the morning flow").
function ownName(det, raw) {
  const name = routineName(raw);
  if (name == null || /^my$/i.test(det || '')) return name;
  const r = String(raw || '').toLowerCase().replace(EVERY_RE, ' ').replace(/[.!?",]+/g, ' ').replace(/\s+/g, ' ').trim();
  return /\b(?:routine|ritual)$/.test(r) || name === 'morning' ? name : null;
}

function parseRoutineAsk(text) {
  const t = String(text || '').trim();
  if (!t || t.length > 200) return null;
  if (LIST.test(t)) return { kind: 'list' };
  if (SETUP.test(t)) return { kind: 'setup' };
  const every = EVERY_RE.test(t);
  let m = SAVE_HOW.exec(t);
  if (m) {
    let name = '';
    if (m[1]) {
      name = routineName(m[1]);
      // "as my morning one", "for the morning": the morning routine.
      if (name == null && /^(?:(?:my|the|a)\s+)?(?:morning|daily|start of (?:the |my )?day)(?:\s+one)?$/i.test(m[1].trim())) name = 'morning';
      // "remember how I did that for the essay" is not naming a routine.
      if (name == null) return null;
    }
    const when = every || morningName(m[1]) ? 'morning' : null;
    return { kind: 'save', name, when, auto: every };
  }
  m = SAVE_AS.exec(t);
  if (m) {
    const name = routineName(m[1]);
    if (name != null) {
      const when = every || morningName(m[1]) ? 'morning' : null;
      return { kind: 'save', name, when, auto: every };
    }
  }
  m = STOP.exec(t);
  if (m) {
    // "stop doing that every morning": only the morning words make "that" a routine.
    if (!m[2] && m[3] && MORNING_EVERY_RE.test(m[3])) return { kind: 'stop', name: '', when: 'morning' };
    const name = m[2] ? ownName(m[1], m[2]) : null;
    // A bare "stop my routine" is as likely "stop the one running now": no.
    if (name) return { kind: 'stop', name, when: every || morningName(m[2]) ? 'morning' : null };
    if (name === '' && m[3] && MORNING_EVERY_RE.test(m[3])) return { kind: 'stop', name: '', when: 'morning' };
  }
  // "Do that every morning", "run my study routine every morning".
  if (every) {
    const e = RUN_EVERY.exec(t);
    if (e && !e[2] && MORNING_EVERY_RE.test(e[3])) return { kind: 'every', name: '', when: 'morning', auto: true };
    // A named one must be a routine: "do my hair every morning" is not.
    const name = e && e[2] ? ownName(e[1], e[2]) : null;
    if (name != null) return { kind: 'every', name, when: 'morning', auto: true };
  }
  if (RUN_MORNING.test(t)) return { kind: 'run', name: 'morning' };
  m = RUN.exec(t);
  if (m) {
    const name = ownName(m[1], m[2]);
    // "Run my routine", "do the routine again": the reflex layer replays the latest.
    if (!name || /^(again|last|latest|saved)$/.test(name)) return null;
    return { kind: 'run', name };
  }
  return null;
}

module.exports = { parseRoutineAsk, cleanName, morningName };
