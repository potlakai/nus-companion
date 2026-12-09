'use strict';
// Changing the speaking coach by talking (0.1.43, coach-prefs). Pure: no disk, no Date.now(), no
// model call. The host passes the clock; store.update hands apply/undo/expire a draft to change.
//
//   gate(text, { recentCoachCardAt, now })  does this sentence belong to the coach at all?
//   parse(text, { now, tz, current })        what does it ask for? (see the kinds below)
//   modelRequest(text) / fromModel(json, { now, tz, text })   the one model call, for a sentence
//                                            that names practice but fits no pattern
//   apply(draft, intent, { now, by, tz })    change the preference and write the change line
//   undo(draft, changeId, now, { tz })       Undo within a minute, Change back later
//   expire(draft, now, { tz })               a pause or a temporary change whose day has come
//
// Two promises. Ordinary talk never becomes a setting: outside the two minutes after a coach card a
// sentence must name practice or coaching AND fit a coach pattern (or name the coach so plainly
// that only the model call can read it, and then it is confirmed first). And the setting is stored,
// never the reason: "I have exams this week, don't remind me until Friday" keeps a pause until
// Friday; the sentence and the word "exams" are kept nowhere. goal and topic keep the person's own
// words because those words are the setting.

const C = require('./changes');
const discovery = require('../discovery');

const LENGTHS = [1, 3, 5, 10];
const FOCI = ['point', 'shorter', 'steady', 'story'];
const TONES = ['gentle', 'plain', 'direct'];
const CUES = ['work', 'drift', 'morning'];
const CARD_WINDOW_MS = 2 * 60 * 1000;
const UNDO_MS = 60 * 1000;
const MAX_PAUSE_DAYS = 90;
const CANT = "I can't change that yet.";

// ---- cleaning ---------------------------------------------------------------------------------
const LEAD = /^(?:(?:hey|hi|hello|ok|okay|so|um|uh|er|well|please|nus|knot|the knot|and|also|actually|oh|sorry|alright|right|yeah|yes|wait|hmm|just|from now on|going forward)\s+)+/;
const POLITE = /^(?:(?:can|could|would|will) you (?:please )?(?:just )?|please |i want you to |i'?d like you to |i need you to |go ahead and |i'?d love it if you |i'?d like it if you )/;
const TRAIL = /\s+(?:please|thanks|thank you|thx|ok|okay|for me|from now on|going forward|in future|in the future|if you can|if possible|if that'?s ok)$/;
function clean(text) {
  let t = String(text == null ? '' : text).toLowerCase()
    .replace(/[\u2018\u2019\u02bc`\u00b4]/g, "'").replace(/[\u2013\u2014]/g, ' ')
    .replace(/\bp\.\s?m\b\.?/g, 'pm').replace(/\ba\.\s?m\b\.?/g, 'am')
    .replace(/ū/g, 'u')
    .replace(/(\d)\.(\d\d)\b/g, '$1:$2')
    .replace(/[^a-z0-9':\s]/g, ' ')
    .replace(/\s+/g, ' ').trim();
  let prev;
  do { prev = t; t = t.replace(LEAD, '').replace(POLITE, '').replace(TRAIL, '').trim(); } while (t !== prev);
  return t;
}
// The parts of a sentence, last first: "I have exams this week, so don't remind me until Friday".
function clauses(text) {
  return String(text == null ? '' : text).split(/[,;.!?]+|\s(?:but|because|since|so|and then)\s/i).map(clean).filter(Boolean).reverse();
}

// ---- words ------------------------------------------------------------------------------------
const R = (s, f = '') => new RegExp(s, f);
const PRAC = "practi[cs]e";
// A coach noun phrase, as the object of a change: "my speaking sessions", "practice", "the offers".
const DET = "(?:(?:my|the|our|your|these|those|this|that|all|all my|all the|all of my|future|each|every|any|today'?s|a|an|some|nus'?s?)\\s+)?";
const NOUNS = "(?:speaking (?:" + PRAC + "|sessions?|exercises?|drills?|rounds?|coaching|coach)|" + PRAC + " (?:sessions?|rounds?|exercises?|offers?|reminders?|nudges?|cards?)|coaching (?:sessions?|offers?|reminders?|nudges?)|" + PRAC + "|practi[cs]ing|coaching|sessions|exercises|drills|offers|nudges)";
const NP = DET + NOUNS;
// Things that look like a coach noun and are not: somebody's soccer practice, a practice test, best
// practice, a study session. Blanked out before the coach-noun check.
const NOT_OURS = R("\\b(?:soccer|football|basketball|baseball|softball|hockey|tennis|volleyball|cricket|rugby|lacrosse|golf|swim(?:ming)?|track|cross country|dance|cheer|gymnastics|wrestling|band|choir|orchestra|piano|guitar|violin|cello|drum|drums|singing|vocal|music|drama|theat(?:er|re)|team|squad|club|varsity|study|studying|focus|zoom|teams|meet|gaming|game|login|browser|work|therapy|tutoring|tutor|lab|gym|workout|medical|dental|law|legal|private|clinical|group|meditation|yoga|breathing|typing|driving|batting|shooting|target|rehearsal|math|maths|grammar|homework|coding|programming|python|java|calculus|algebra|physics|chemistry|biology|spanish|french|german|hindi|japanese|chinese|korean|vocab(?:ulary)?|sat|act|gre|gmat|lsat|mcat|leetcode|interview prep|exam|test) (?:" + PRAC + "s?|practi[cs]ing|sessions?|exercises?|drills?|coach(?:ing)?)\\b" +
  "|\\b" + PRAC + " (?:tests?|exams?|problems?|questions?|quiz(?:zes)?|sets?|papers?|mode|range|match(?:es)?|games?|squad|field|makes perfect|what you preach|of (?:law|medicine))\\b" +
  "|\\b(?:in|best|common|standard|good|bad|usual|normal|general|sharp) " + PRAC + "s?\\b" +
  "|\\b(?:my|the|his|her|our|their) coach (?:said|says|told|wants|yelled|is|was|will|gave|made)\\b|\\bcoach (?:bag|purse|flight|bus|class|seat|ticket|tour|trip)\\b", 'g');
const COACH_NOUN = R("\\b(?:" + PRAC + "[sd]?|practi[cs]ing|coaching|coach me|speaking (?:sessions?|exercises?|drills?|coach|goal|focus|topic|feedback|progress)|my speaking|my growth)\\b");
// Plain enough to belong to the coach even when no pattern fits (then the model call reads it, and
// the result is confirmed first).
const STRONG = R("\\bspeaking (?:" + PRAC + "|practi[cs]ing|sessions?|exercises?|coach(?:ing)?|drills?|lessons?|offers?|goal|progress)\\b|\\b(?:nus|your) (?:speaking )?coach(?:ing)?\\b|\\bcoach(?:ing)? (?:offers?|reminders?|nudges?|cards?|tips?)\\b|\\b" + PRAC + " (?:offers?|nudges?)\\b");
// Asks that belong to another feature, even right after a coach card.
const OTHER = [
  // reminders, timers, alarms being made (they win over the coach: "remind me to practise at 5" is a reminder)
  /^(?:remind me|set (?:a |an |my )?(?:reminder|timer|alarm)|add (?:a )?reminder|create (?:a )?reminder|make (?:a )?reminder|timer for|wake me)\b/,
  /\b(?:timers?|alarms?)\b/,
  // quick commands: "start Spotify", "open chrome"
  R("^(?:start|open|launch|run|play|close|quit|kill|go to|search(?: for)?|show me how)\\b(?!.*\\b(?:" + PRAC + "|practi[cs]ing|speaking|coach(?:ing)?)\\b)(?!.*\\bmy growth(?: page| tab| screen| panel)?$)"),
  /^(?:pause|resume|stop|skip|mute|unmute)(?: (?:it|this|that|the (?:music|song|video|track|podcast|movie|show)|music|spotify|youtube|netflix))?$/,
  // rewrite: something on the screen or in the person's own writing
  /\b(?:make|keep|cut|get|turn|rewrite|write|change) (?:this|that|it|these|those|the (?:email|text|message|paragraph|essay|post|caption|reply|sentence|answer|intro paragraph|summary|description|letter|bio|tweet|note|notes|draft|story|document|doc)|my (?:email|text|message|paragraph|essay|post|caption|reply|answer|resume|cv|cover letter|bio|tweet|summary|description|letter|response|draft|notes|story|paper|report|article|code))\b/,
  /\b(?:this|that) (?:email|text|message|essay|paragraph|post|reply|document|doc|page|article|code|function|file|tab|window|site|website|video)\b/,
  // study, quizzes, flash cards
  /\b(?:quiz me|flash ?cards?|study (?:session|mode|with me|for)|help me study)\b/,
  // focus guard
  /\b(?:keep me off|block (?:reels|tiktok|instagram|youtube|twitter|x)|focus (?:session|mode|guard))\b/,
  // the dashboard's own switches and the Knot's voice
  /\b(?:speak replies|stop speaking(?! practi)|stop talking|hands|dictation|island mode|talk key|open mic)\b/,
];
// "make it 5 minutes" on a coach card is a length, not a rewrite.
const NOT_OTHER = /^(?:make|set|keep|change) (?:it|them|that) (?:to |at )?(?:\d{1,2}|one|two|three|five|ten) ?-?(?:min|mins|minutes?)(?: long| each)?$/;
const isOther = (t) => !NOT_OTHER.test(t) && OTHER.some((re) => re.test(t));
const coachNoun = (t) => COACH_NOUN.test(t.replace(NOT_OURS, ' x '));
// A question or another feature's verb about a coach word is talk, not a request ("Is speaking
// practice on the IELTS hard?", "Search for speaking coach jobs near me"). So is a coach word tied to
// another app or thing ("practice offers from Duolingo", "coaching mode in VS Code", "the practice
// sessions on the calendar"). These only stop the looser checks; a full coach pattern still counts.
const ASKS_ABOUT = /^(?:explain|find|search|look(?: up| for)?|show me how|summari[sz]e|define|translate|read|what|what'?s|how|is|are|was|were|does|did|do you know|tell me about|talk about|who|where|when|why|which)\b|\b(?:talk|talking|think|thinking|write|writing|read|reading) about\b/;
const ELSEWHERE = R("\\b(?:on|in|from|of|with|inside|into|for) (?:the |my |this |that |a |an |our |your )?(?:calendar|spreadsheet|sheet|pdf|docs?|documents?|notion|vs ?code|code|editor|ide|duolingo|app|apps|website|site|ielts|toefl|exam|test|course|class|textbook|book|page|section|chapter|file|folder|drive|email|inbox|gmail|zoom|teams|slack|discord|youtube|browser|chrome|firefox|tutor|game|essay|report|paper|article|resume|cv)\\b|\\b(?:coaching|" + PRAC + ") mode\\b|\\b(?:spreadsheet|calendar|pdf|jobs?|near me|as a person|this (?:quarter|year)|percent|per cent)\\b|\\bfrom (?!now\\b|today\\b|tomorrow\\b|nus\\b|you\\b|the knot\\b|noon\\b|midday\\b|midnight\\b|lunch|dinner|work\\b|one\\b|two\\b|three\\b|four\\b|five\\b|six\\b|seven\\b|eight\\b|nine\\b|ten\\b|eleven\\b|twelve\\b|my (?:goal|work|business|job|startup|company)\\b)[a-z]+");
const talkAbout = (t) => ASKS_ABOUT.test(t) || ELSEWHERE.test(t);
const strong = (t) => STRONG.test(t.replace(NOT_OURS, ' x ')) && DIRECTIVE.test(t) && !talkAbout(t);
// Plain enough for the model call when no pattern fits. Bare "practice" is not ("I need more practice
// with derivatives").
const COACH_PLAIN = R("\\b(?:coaching|coach me|my " + PRAC + "|the " + PRAC + "|" + PRAC + " (?:sessions?|offers?|reminders?))\\b");
const coachNounPlain = (t) => COACH_PLAIN.test(t.replace(NOT_OURS, ' x '));
// A sentence with a coach noun and one of these, and no pattern, goes to the model call.
const DIRECTIVE = /\b(?:make|change|set|switch|turn|stop|start|only|don'?t|do not|never|less|more|i want|i'?d like|i prefer|let me|use|give me|instead|pause|skip|can you|could you|no more|anymore)\b|^no\b/;

// ---- numbers, times, days ---------------------------------------------------------------------
const NUMW = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, 'forty five': 45, sixty: 60, couple: 2, 'a couple': 2, 'a couple of': 2, few: 3, 'a few': 3 };
const NUM = "(\\d{1,3}|a couple of|a couple|a few|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty five|forty|sixty|a|an)";
const num = (s) => (s == null ? null : /^\d+$/.test(s) ? Number(s) : NUMW[s] != null ? NUMW[s] : null);
const HOURW = '(?:\\d{1,2}(?::\\d{2})?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)';
const TIME = "(noon|midday|midnight|lunch(?:time)?|dinner(?:time)?|work|" + HOURW + "(?:\\s*(?:am|pm|o'?clock))?)";
function parseTime(s, { pmBias = true } = {}) {
  s = String(s || '').trim();
  if (/^(?:noon|midday)$/.test(s)) return '12:00';
  if (s === 'midnight') return '00:00';
  if (/^lunch/.test(s)) return '13:00';
  if (/^dinner/.test(s)) return '19:00';
  if (s === 'work') return '17:00';
  const m = /^(\d{1,2}|[a-z]+)(?::(\d{2}))?\s*(am|pm|o'?clock)?$/.exec(s);
  if (!m) return null;
  let h = num(m[1]); const mi = m[2] ? Number(m[2]) : 0; const mer = m[3] && !/clock/.test(m[3]) ? m[3] : null;
  if (h == null || h > 23 || mi > 59) return null;
  if (mer === 'pm' && h < 12) h += 12;
  else if (mer === 'am' && h === 12) h = 0;
  else if (!mer && pmBias && h >= 1 && h <= 7) h += 12;
  if (mer && h > 23) return null;
  return String(h).padStart(2, '0') + ':' + String(mi).padStart(2, '0');
}
// An hour said with no am or pm ("before 7"): open to two readings, so the window is confirmed first.
function bareHour(s) {
  const m = /^(\d{1,2}|[a-z]+)(?::\d{2})?(?:\s*o'?clock)?$/.exec(String(s || '').trim());
  if (!m) return false;
  const h = num(m[1]);
  return h != null && h >= 1 && h <= 12;
}
const DAYNAMES = { sunday: 0, sun: 0, monday: 1, mon: 1, tuesday: 2, tue: 2, tues: 2, wednesday: 3, wed: 3, thursday: 4, thu: 4, thur: 4, thurs: 4, friday: 5, fri: 5, saturday: 6, sat: 6 };
const MONTHN = { january: 1, jan: 1, february: 2, feb: 2, march: 3, mar: 3, april: 4, apr: 4, may: 5, june: 6, jun: 6, july: 7, jul: 7, august: 8, aug: 8, september: 9, sep: 9, sept: 9, october: 10, oct: 10, november: 11, nov: 11, december: 12, dec: 12 };
const WD = '(sunday|monday|tuesday|wednesday|thursday|friday|saturday|sun|mon|tues|tue|wed|thurs|thur|thu|fri|sat)';
const MON = '(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)';
const ORD = '(\\d{1,2})(?:st|nd|rd|th)?';
function nextWeekday(today, wd) { let d = C.addDays(today, 1); while (C.weekdayOf(d) !== wd) d = C.addDays(d, 1); return d; }
function nextMonday(today) { return nextWeekday(today, 1); }
function dateFrom(today, mo, d) {
  const y = Number(today.slice(0, 4));
  const mk = (yy) => yy + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  let day = mk(y);
  if (C.addDays(day, 0) !== day) return null; // Feb 30
  if (day <= today) day = mk(y + 1);
  return day;
}
// -> { day } the first day offers are back, { hours: true } (we only pause whole days), or null.
function untilOf(t, today) {
  let m;
  if (/\bfor (?:an? |one |\d+ |a few |a couple of |two |three )?hours?\b|\buntil (?:tonight|this evening|this afternoon|later|lunch|dinner)\b|\b(?:until|till|til) (?:\d{1,2}(?::\d{2})? ?(?:am|pm)|noon)\b|\bfor (?:the )?(?:next )?(?:\d+|ten|twenty|thirty|a few) minutes\b/.test(t)) return { hours: true };
  if ((m = R('\\b(?:until|till|til|before|not until|through|thru|up to|after) (?:next )?' + WD + '\\b').exec(t))) {
    let d = nextWeekday(today, DAYNAMES[m[1]]);
    // "next Friday" said on a Monday is read as the Friday of next week; either way it is open to
    // two readings, so the person sees the date before it applies.
    const next = /\bnext\b/.test(m[0]);
    if (next && d < nextMonday(today)) d = C.addDays(d, 7);
    return { day: /\b(?:through|thru|after)\b/.test(m[0]) ? C.addDays(d, 1) : d, open: next };
  }
  if ((m = R('\\b(?:until|till|til|through|thru|up to|before) (?:the )?' + ORD + '(?: of ' + MON + ')?\\b').exec(t))) {
    const d = Number(m[1]); let mo;
    if (m[2]) mo = MONTHN[m[2]];
    else { mo = Number(today.slice(5, 7)); if (d <= Number(today.slice(8, 10))) mo = mo === 12 ? 1 : mo + 1; }
    let day = dateFrom(today, mo, d); if (!day) return null;
    if (/\b(?:through|thru)\b/.test(m[0])) day = C.addDays(day, 1);
    return { day };
  }
  if ((m = R('\\b(?:until|till|til|through|thru|up to|before) ' + MON + ' ' + ORD + '\\b').exec(t))) {
    let day = dateFrom(today, MONTHN[m[1]], Number(m[2])); if (!day) return null;
    if (/\b(?:through|thru)\b/.test(m[0])) day = C.addDays(day, 1);
    return { day };
  }
  if (/\b(?:until|till|til) tomorrow\b|\b(?:for )?(?:the rest of )?today\b|\bfor the (?:rest of the )?day\b|\btonight\b|\bnot today\b/.test(t)) return { day: C.addDays(today, 1) };
  if (/\b(?:until|till|til) (?:the )?weekend\b/.test(t)) return { day: nextWeekday(today, 6), open: [0, 6].includes(C.weekdayOf(today)) };
  if (/\b(?:until|till|til) next month\b|\bfor the rest of the month\b|\bthis month\b/.test(t)) {
    const y = Number(today.slice(0, 4)), mo = Number(today.slice(5, 7));
    return { day: (mo === 12 ? y + 1 : y) + '-' + String(mo === 12 ? 1 : mo + 1).padStart(2, '0') + '-01' };
  }
  // "this week" or "this weekend" said on a Sunday ends tomorrow, which may not be what was meant.
  if (/\bthis week\b|\bfor the rest of the week\b|\bthe rest of this week\b/.test(t)) return { day: nextMonday(today), open: C.weekdayOf(today) === 0 };
  if (/\b(?:until|till|til) (?:next week|monday)\b/.test(t)) return { day: nextMonday(today) };
  if (/\b(?:this )?weekend\b/.test(t)) return { day: nextMonday(today), open: C.weekdayOf(today) === 0 };
  if ((m = R('\\bfor (?:the next )?' + NUM + ' (days?|weeks?)\\b').exec(t)) || (m = R('\\bfor (?:the next )?(a|one) (week|day)\\b').exec(t))) {
    const n = num(m[1]); if (!n) return null;
    return { day: C.addDays(today, /week/.test(m[2]) ? n * 7 : n) };
  }
  if ((m = R('\\bfor (?:the next )?' + NUM + ' months?\\b').exec(t)) || (m = R('\\bfor (?:a|one) (month)\\b').exec(t))) {
    const n = m[1] === 'month' ? 1 : num(m[1]); if (!n) return null;
    return { day: C.addDays(today, n * 30) };
  }
  return null;
}

// ---- the parser -------------------------------------------------------------------------------
const intent = (setting, value, { temp = false, until = null, confirm = false, say = '' } = {}) => ({ kind: 'change', setting, value, temp: !!temp, until: temp ? until : null, confirm: !!confirm, say });
const SAYLEN = { 1: 'One-minute', 3: 'Three-minute', 5: 'Five-minute', 10: 'Ten-minute' };
const FOCUS_SAY = { point: 'one clear point', shorter: 'saying it shorter', steady: 'steady delivery', story: 'storytelling' };
const TONE_SAY = { gentle: 'Gentler feedback from now on.', plain: 'Plain feedback from now on.', direct: 'More direct feedback from now on.' };
// "my actual business" -> "your actual business", only in what is said back.
const yours = (s) => String(s).replace(/\bmy\b/gi, 'your').replace(/\bmine\b/gi, 'yours').replace(/\bi'?m\b/gi, "you're").replace(/\bme\b/gi, 'you').replace(/\bi\b/gi, 'you').replace(/\bour\b/gi, 'your').replace(/\bmyself\b/gi, 'yourself');
const words = (s, max = 80) => String(s || '').replace(/\s+/g, ' ').trim().replace(/^(?:about|on|around)\s+/, '').replace(/\s+(?:instead|please|now|from now on|for now)$/, '').slice(0, max).trim();
// The same words as typed or heard ("my startup Nūs"), found back in the raw sentence.
const esc = (x) => x.replace(/[.*+?^$(){}|[\]\\]/g, (c) => '\\' + c);
function orig(x, ctx) {
  if (!x || !ctx || !ctx.raw) return x;
  const parts = x.split(' ').filter(Boolean).map((w) => esc(w).replace(/u/g, '[uū]').replace(/'/g, "['’]?"));
  if (!parts.length) return x;
  const m = new RegExp(parts.join("[\\s,.;:!?'’\"-]*"), 'i').exec(ctx.raw);
  return m ? m[0].replace(/\s+/g, ' ').trim() : x;
}
// The reason is not the setting: "my startup because I have a demo day" keeps "my startup".
const REASON = /\s+(?:because|cause|'cause|since|so that|so i can|given that|seeing as|as i)\b.*$/i;
const noReason = (x) => String(x == null ? '' : x).replace(REASON, '').trim();
function snap(n) { let best = LENGTHS[0]; for (const l of LENGTHS) if (Math.abs(l - n) < Math.abs(best - n)) best = l; return best; }
function step(cur, dir) { const i = LENGTHS.indexOf(snap(cur || 3)); return LENGTHS[Math.max(0, Math.min(LENGTHS.length - 1, i + (dir === 'down' ? -1 : 1)))]; }

// Whose fault: the coach, its feedback, its offers, or "that"/"it" as the whole short sentence.
const US = /\b(?:you|you'?re|your|feedback|practi[cs]e|exercises?|sessions?|coach(?:ing)?|nus|offers?|the knot|prompts?|questions?)\b/;
const SHORT_THAT = /^(?:that|that'?s|this|this is|it|it'?s|that was|this was|it was|these are|those were)\b/;
function criticism(t) {
  if (!US.test(t) && !(SHORT_THAT.test(t) && t.split(' ').length <= 7)) return null;
  const harsh = /\b(?:too|so|very|really|a bit|a little|kind of|pretty|way too|super) (?:harsh|mean|blunt|critical|negative|strict|tough|rude|brutal|hard on me)\b|\b(?:that was|that'?s|you'?re|you are|the feedback is|feedback was|it'?s|it is) (?:harsh|mean|rude|brutal)\b/.test(t);
  if (harsh) return { kind: 'criticism', about: 'harsh', say: 'Thanks for saying so. Want me to soften it?', offers: [
    { label: 'Gentler feedback', intent: intent('tone', 'gentle', { say: TONE_SAY.gentle }) },
    { label: 'Plain feedback', intent: intent('tone', 'plain', { say: TONE_SAY.plain }) }] };
  if (/\b(?:misheard|mis heard|mishearing|didn'?t hear|did not hear|heard (?:me )?wrong|heard (?:it|that) wrong|got (?:what i said|my words|it) wrong|wrong words|not what i said|i didn'?t say that|i never said that)\b/.test(t)) return { kind: 'criticism', about: 'misheard', say: 'Sorry about that. These usually help:',
    steps: ['Check which microphone is picked in Settings, Voice. Test shows a level.', 'A quieter room, or a headset, helps a lot.', 'Try the larger speech model in Settings, Voice. It hears more accurately.'],
    offers: [{ label: 'Open voice settings', intent: { kind: 'open', where: 'settings:voice' } }] };
  if (/\b(?:too|so|very|really|a bit|kind of|pretty|way too) (?:generic|vague|general|random|bland|abstract|samey)\b|\bnot (?:relevant|specific|personal)(?: to me| enough)?\b|\bnothing to do with (?:me|my (?:work|life|job))\b|\birrelevant\b|\bcookie cutter\b/.test(t)) return { kind: 'criticism', about: 'generic', say: 'Fair. I can make it more about you.', offers: [
    { label: 'Use my real work', intent: { kind: 'prompt', ask: 'topic', say: 'What should the exercises be about? A few words is enough.' } },
    { label: 'Try another focus', intent: { kind: 'prompt', ask: 'focus', say: 'Which one: one clear point, say it shorter, steady delivery, or storytelling?' } }] };
  if (/\b(?:interrupt(?:s|ing)?|bother(?:s|ing)?|nag(?:s|ging)?|pester(?:s|ing)?|annoy(?:s|ing)?|disturb(?:s|ing)?|distract(?:s|ing)?) me\b|\btoo many (?:offers|nudges|reminders|pop ?ups|popups|interruptions|notifications|cards)\b|\b(?:offer|ask|remind|ping|nudge)(?:s|ing)? me (?:too (?:often|much)|all the time|constantly)\b|\btoo often\b|\bbad timing\b|\b(?:the )?wrong (?:time|moment)s?\b|\bat bad times\b/.test(t)) return { kind: 'criticism', about: 'timing', say: 'Sorry. You decide when I offer.', offers: [
    { label: 'Fewer offers', intent: intent('frequency', 'less', { say: 'One offer a day at most from now on.' }) },
    { label: 'Other times', intent: { kind: 'prompt', ask: 'window', say: 'When suits you? For example, only after 4 pm.' } },
    { label: 'Only when I ask', intent: intent('frequency', 'ask_only', { confirm: true, say: "Only when you ask? I'll stop offering practice." }) }] };
  if (/\b(?:boring|dull|tedious|repetitive|monotonous)\b|\bthe same (?:thing|exercise|one|stuff)(?: (?:every|each) time| again)?\b|\bsame old\b/.test(t)) return { kind: 'criticism', about: 'boring', say: 'Thanks. Let me change it up.', offers: [
    { label: 'Try another focus', intent: { kind: 'prompt', ask: 'focus', say: 'Which one: one clear point, say it shorter, steady delivery, or storytelling?' } },
    { label: 'Use my real work', intent: { kind: 'prompt', ask: 'topic', say: 'What should the exercises be about? A few words is enough.' } },
    { label: 'Shorter sessions', intent: intent('minutes', 'down', { say: 'Shorter sessions from now on.' }) }] };
  return null;
}

// The sixth family: a plain bad word about the coach that fits none of the five above and asks for no
// setting ("your exercises are useless", "I hate your feedback", on a card "that was pointless").
// Checked last, after every setting pattern, so "the practice is too long" stays a length. Aimed at
// the coach means a coach subject (you, your feedback, the exercises, this session...) once other
// people's practice is blanked, or, only right after or while a coach card is up, a bare "that was
// ..." / "this is ...". A question is not a criticism.
const JUDGE = "(?:useless|pointless|worthless|rubbish|garbage|trash|terrible|awful|horrible|bad|crap|crappy|lame|wrong|stupid|dumb|silly|confusing|unclear|unhelpful|annoying|cringe|cringey|not (?:very |that |really |at all |so )?(?:helpful|useful|good|great|clear|working|right)|no (?:help|use|good)|(?:didn'?t|doesn'?t|don'?t|does not|did not|do not) (?:help|work|make sense)|makes? no sense|made no sense|(?:a |such a |a total |a complete |total |complete )?waste(?: of (?:my )?time)?|too (?:easy|hard|difficult|long|short|fast|slow|quick|basic|simple|childish|wordy|complicated))";
const JUDGED = R("\\b" + JUDGE + "\\b|\\bi (?:really )?(?:don'?t|do not) like\\b|\\bi (?:really )?(?:hate|dislike|can'?t stand)\\b|\\b(?:sucks?|sucked|hated)\\b");
const NOT_JUDGED = /\bnot (?:too |that |so |half )?bad\b|\bnot (?:a )?waste\b/;
const COACH_SUBJ = R("\\b(?:you|you'?re|your (?:speaking )?(?:feedback|exercises?|sessions?|" + PRAC + "s?|coaching|questions?|prompts?|tips?|offers?|timing|advice|notes?|suggestions?|comments?|drills?)|(?:the|this|that|these|those|today'?s|my|our) (?:speaking )?(?:feedback|exercises?|coaching|prompts?|" + PRAC + "s?|sessions?|rounds?|drills?|advice)|feedback|coach(?:ing)?)\\b");
const YOU_FILLER = /\b(?:you know|you see|you guys|if you|do you|did you|can you|could you|would you|will you|have you|are you|thank you|you'?ll|you'?d|y'?all|you can'?t|you cannot|you never know|you have to|you need to|you should|you get)\b/g;
const SHORT_JUDGE = R("^(?:that|this|it|these|those)(?: one)?(?:'?s| is| was| were| are| feels| felt| seems| seemed)? (?:(?:so|really|very|pretty|kind of|kinda|a bit|totally|completely|just|honestly|super|way|a little) )*(?:" + JUDGE + "|sucks?|sucked)\\b|^i (?:really )?(?:hate|dislike|don'?t like|do not like|can'?t stand) (?:this|that|it)$");
const ASKING = /^(?:do|does|did|is|are|was|were|can|could|would|will|should|what|what'?s|how|why|who|where|when|which)\b/;
function otherCriticism() {
  return { kind: 'criticism', about: 'other', say: 'Thanks for telling me. What should change?', offers: [
    { label: 'Shorter sessions', intent: intent('minutes', 'down', { say: 'Shorter sessions from now on.' }) },
    { label: 'Gentler feedback', intent: intent('tone', 'gentle', { say: TONE_SAY.gentle }) },
    { label: 'Use my real work', intent: { kind: 'prompt', ask: 'topic', say: 'What should the exercises be about? A few words is enough.' } },
    { label: 'Fewer offers', intent: intent('frequency', 'less', { say: 'One offer a day at most from now on.' }) }] };
}
function criticismOther(t, ctx) {
  if (ASKING.test(t) || NOT_JUDGED.test(t)) return null;
  const mine = t.replace(NOT_OURS, ' x ').replace(YOU_FILLER, ' ');
  if (!JUDGED.test(mine)) return null;
  if (COACH_SUBJ.test(mine) || (ctx && ctx.loose && SHORT_JUDGE.test(t))) return otherCriticism();
  return null;
}

// Practising a language is not built yet: asked for by name, it gets one honest line, and nothing is
// added (it would otherwise become an objective in the person's own words, practised in English).
const LANGS = "(?:spanish|french|german|hindi|japanese|chinese|mandarin|cantonese|korean|arabic|portuguese|italian|russian|telugu|tamil|dutch|turkish|vietnamese|polish|greek|hebrew|swedish)";
const LANGUAGE_SOON = 'Language practice is coming soon. For now, practice is speaking in English: pitching, storytelling, interviews and more.';
function languageSoon(t) {
  if (R("(?:practi[cs]e|practi[cs]ing|learn|learning|study|studying|get better at|improve|work on|add|switch to|change to|start|do|try|coach me (?:on|in))(?: my| some| a| a new| another| a foreign| a second| the)? (?:" + LANGS + "|(?:foreign |second |new )?languages?)(?: (?:practi[cs]e|lessons?|learning|speaking|skills?|coaching))?(?: too| as well| also| today| now| please| instead)*$").test(t)
    || R("^(?:" + LANGS + "|languages?) (?:practi[cs]e|lessons?|learning|coaching)$").test(t)) return { kind: 'unsupported', say: LANGUAGE_SOON };
  return null;
}
function question(t) {
  // "Add another practice", with nothing named: the list of what can be added. Before the add rule,
  // which would take "another" as the name of the thing.
  if (/^(?:(?:can|could) (?:i|we) |i (?:also )?(?:want|would like|'?d like|need|wanna) to |let'?s |please )?(?:add|set up) (?:another|one more|a new|a second|something else|something new|a different|some other|more)(?: (?:one|practi[cs]es?|objectives?|skills?|goals?|things?|areas?|topics?|kinds? of practi[cs]e))?(?: to (?:practi[cs]e|work on|my (?:practi[cs]e|list)))?(?: please)?$|^what else (?:can|could) i (?:practi[cs]e|work on|add)$|^(?:what|which) (?:other )?(?:things|objectives|skills|practi[cs]es|kinds of practi[cs]e) (?:can|could) i (?:add|practi[cs]e|work on|pick)$|^i (?:also )?(?:want|would like|'?d like|need) to (?:practi[cs]e|work on|get better at) something else$/.test(t)) return { kind: 'question', which: 'add_list' };
  if (/^what (?:do you think |would you say |would you suggest |do you suggest |do you recommend )?(?:should i|should we|i should|we should|shall i|shall we|can i|could i) (?:practi[cs]e|work on|focus on|rehearse)(?: (?:today|now|next|first|right now|this time|this week))?$|^what (?:do|would) you (?:suggest|recommend)(?: (?:i|we) (?:practi[cs]e|work on))?(?: (?:today|now|next))?$|^what'?s (?:the )?(?:best|good|right) (?:thing )?(?:to|for me to) (?:practi[cs]e|work on)(?: (?:today|now|next))?$|^(?:which|what) (?:objective|skill|one) (?:should|shall) (?:i|we) (?:practi[cs]e|work on|do)(?: (?:today|now|next))?$|^(?:any )?(?:suggestions?|recommendations?) for (?:my |today'?s )?practi[cs]e$/.test(t)) return { kind: 'question', which: 'recommend' };
  if (/^(?:what|which) (?:else )?(?:can|could) i (?:change|ask(?: you)?|say|set|customi[sz]e|tell you|adjust)\b|^what are my options\b|^how (?:can|do) i (?:change|customi[sz]e|adjust) (?:my |the )?(?:speaking )?(?:practi[cs]e|coaching|sessions)\b|^what (?:can|could) you change\b|^what can you do\b.*\b(?:practi[cs]e|coach)/.test(t)) return { kind: 'question', which: 'what_can_i_ask' };
  if (/^what (?:do|did) you (?:remember|know|have|keep)(?: on file)? about (?:my |me and my )?(?:speaking|practi[cs]e|practi[cs]ing|progress|sessions|growth)\b|^what (?:have|did) you (?:noticed?|learned|learnt|seen|picked up) (?:about|in) my (?:speaking|practi[cs]e|progress|sessions)\b|^what does nus (?:remember|know) about my (?:speaking|practi[cs]e|progress)\b|^what do you remember\b.*\b(?:practi[cs]e|speaking|progress)\b/.test(t)) return { kind: 'question', which: 'remember' };
  if (/^why (?:are we|am i|do we|do i|are you having me|is nus having me|have we been|have i been) (?:working on|practi[cs]ing|doing|focusing on|learning|on)\b|^why (?:this|that|these) (?:skill|focus|exercises?|one|topic)\b|^why (?:speaking|this skill|practi[cs]e this)\b|^why (?:did you pick|did you choose|this) /.test(t)) return { kind: 'question', which: 'why' };
  if (/^(?:show me |tell me |list )?what (?:have i|i'?ve|i have) (?:done|accomplished|achieved|practi[cs]ed|worked on|managed)\b|^how (?:much|often|many times) have i practi[cs]ed\b|^how many (?:speaking |practi[cs]e )?sessions have i\b|^how am i (?:doing|progressing|getting on)(?: (?:with|at|in) (?:my )?(?:speaking|practi[cs]e))?$|^(?:show|open)(?: me)? my (?:growth|progress|practi[cs]e history)(?: page| tab| screen| panel)?$|^my progress(?: so far)?$|^what have we done so far\b/.test(t)) return { kind: 'question', which: 'done_so_far' };
  return null;
}

function forget(t) {
  let m;
  if (/^(?:undo|undo that|change (?:it|that) back|put (?:it|that) back|go back|revert(?: that| it)?)$/.test(t)) return { kind: 'forget', target: 'last_change', confirm: false };
  if ((m = /^(?:forget|delete|remove|erase|clear|drop)(?: about)? (.+)$/.exec(t))) {
    const what = m[1];
    if (/^(?:that|this)(?: (?:preference|setting|change|rule))?$|^(?:it|that|this) (?:preference|setting|change|rule)$|^(?:the |my )?(?:last |latest |new )?(?:preference|setting|change)$/.test(what)) return { kind: 'forget', target: 'last_change', confirm: false };
    if (/\b(?:everything|all)\b.*\b(?:practi[cs]e|speaking|coaching|growth|sessions?)\b|^everything$/.test(what)) return { kind: 'forget', target: 'all', confirm: true };
    if (/\b(?:last|latest|that|this|today'?s|my last)\b.*\b(?:session|practi[cs]e|round)\b/.test(what)) return { kind: 'forget', target: 'last_session', confirm: true };
    if (/^(?:the |my |that )?(?:practi[cs]e |speaking |exercise )?topic$|^(?:the |my )(?:practi[cs]e |speaking |exercise )topic\b|^(?:my )?(?:business|work|company|startup) topic$/.test(what)) return { kind: 'forget', target: 'topic', confirm: true };
    if (/^(?:the |my |that )?(?:practi[cs]e |speaking )?goal$/.test(what)) return { kind: 'forget', target: 'goal', confirm: true };
  }
  return null;
}

const START_NOUN = "(?:speaking " + PRAC + "(?: session)?|" + PRAC + " session|speaking session|speaking exercise|speaking drill|" + PRAC + "|session|round|speaking)";
function session(t, ctx) {
  let m;
  if ((m = R("^(?:let'?s|let us|can we|could we|i want to|i'?d like to|i wanna|time to)? ?(?:do (?:some |a |an |my )?|have (?:a |an )?)?" + PRAC + "(?: (?:speaking|now|my speaking|with me|right now|a bit))*$").exec(t))) return { kind: 'session', action: 'start', minutes: null, topic: null };
  if ((m = R("^(?:let'?s |can we |i want to |i'?d like to )?(?:start|begin|do|run|give me|have|i want|i'?d like|time for|let'?s do|let'?s have|one more|another) ?(?:a |an |my |some |the |one |another )?(?:quick |short |new )?(?:" + NUM + " ?-? ?(?:min|minute|mins|minutes) )?" + START_NOUN + "(?: session)?(?: (?:now|right now|please|again))?$").exec(t))) {
    if (!/\b(?:practi[cs]e|speaking)\b/.test(t) && !m[1]) return null; // "start a session" names nothing of ours
    return { kind: 'session', action: 'start', minutes: m[1] ? snap(num(m[1])) : null, topic: null };
  }
  if (R("^(?:help me|can i|could i|can we|could we|may i) (?:do (?:a |some )?)?" + PRAC + "(?: (?:speaking|my speaking|now|right now))*$").test(t)) return { kind: 'session', action: 'start', minutes: null, topic: null };
  if (/^coach me(?: now| right now)?$|^practi[cs]e speaking(?: now)?$|^(?:let'?s )?(?:start|begin)(?: practi[cs]ing| coaching)?$/.test(t) && /\b(?:coach|practi[cs]|start|begin)/.test(t)) {
    if (/^(?:let'?s )?(?:start|begin)$/.test(t)) return null;
    return { kind: 'session', action: 'start', minutes: null, topic: null };
  }
  if ((m = R("^(?:let'?s |let us |help me |can we |i want to |i'?d like to )?(?:" + PRAC + "|rehearse|run through) (my|our|the|a) ((?:elevator |sales |startup |investor |job |team |wedding |best man |class |conference |demo day )?(?:pitch|intro|introduction|presentation|talk|speech|interview(?: answers?)?|answer|story|demo|toast|update|stand ?up|lines?|keynote|elevator pitch)(?: (?:for|at|on|to|about) .{1,50})?)$").exec(t))) return { kind: 'session', action: 'start', minutes: null, topic: orig(words(noReason(m[1] + ' ' + m[2]), 80), ctx) };
  if (/^(?:i'?m|i am|we'?re|we are) (?:done|finished|through)(?: (?:with )?(?:the |my |this |today'?s )?(?:speaking )?(?:practi[cs]e|session|exercise|round)| practi[cs]ing)?(?: for (?:now|today))?$|^(?:end|finish|stop|wrap up|close) (?:the |my |this |today'?s )?(?:speaking )?(?:practi[cs]e|session|practi[cs]e session|round|exercise)(?: now)?$|^(?:that'?s|that is) (?:enough|it)(?: for (?:today|now))?$|^done(?: practi[cs]ing)?$|^(?:all )?done(?: for (?:now|today))?$/.test(t)) return { kind: 'session', action: 'done' };
  if (/^(?:cancel|abort|scrap|quit|ditch|drop) (?:the |my |this |today'?s )?(?:speaking )?(?:practi[cs]e|session|practi[cs]e session|round|exercise)(?: now)?$|^never ?mind(?: the (?:practi[cs]e|session))?$|^(?:cancel|cancel it|cancel that)$/.test(t)) return { kind: 'session', action: 'cancel' };
  return null;
}

function tips(t) {
  if (/^(?:no more|stop(?: the| showing(?: me)?| giving(?: me)?)?|turn off(?: the)?|switch off(?: the)?|disable(?: the)?|hide(?: the)?|i don'?t (?:want|need)(?: the| any)?) (?:practi[cs]e |coaching |nus |little )?tips(?: (?:from (?:you|nus)|about (?:practi[cs]e|coaching|nus|what i can (?:change|ask))|anymore|any more))*$/.test(t)) return intent('tips', false, { say: 'No more tips. You can turn them back on in My growth.' });
  if (/^(?:turn on(?: the)?|switch on(?: the)?|bring back(?: the)?|show(?: me)?(?: the)?|enable(?: the)?) (?:practi[cs]e |coaching |nus )?tips(?: again)?$|^(?:turn|switch) (?:the )?(?:practi[cs]e |coaching )?tips (?:back )?on$/.test(t)) return intent('tips', true, { say: 'Tips are back on.' });
  return null;
}

const OFFV = "(?:turn off|switch off|stop|disable|end|quit|cancel|pause)";
function onOff(t) {
  if (R("^(?:(?:turn|switch) on|enable|start|set up|i want|i'?d like|give me) (?:the |my |a |some )?(?:speaking )?(?:" + PRAC + "|coaching|coach)(?: again| back on)?$|^(?:turn|switch) (?:the |my )?(?:speaking )?(?:" + PRAC + "|coaching|coach) (?:back )?on$|^coach me (?:on|in|with) (?:my )?(?:speaking|talking|presenting|presentations|pitching|public speaking|interviews?|explaining)\\b|^(?:help me )?(?:get better at|improve) (?:my )?(?:public )?speaking$|^i want speaking " + PRAC + "$|^(?:start|begin) coaching me$").test(t)) return intent('coach_on', true, { confirm: true, say: 'Turn on speaking practice?' });
  if (R("^" + OFFV + " (?:the |my |all )?(?:speaking )?(?:coaching|coach)(?: me)?(?: for good| altogether| completely| entirely)?$|^(?:turn|switch) (?:the |my )?(?:speaking )?(?:" + PRAC + "|coaching|coach) off(?: for good)?$|^(?:turn|switch) off (?:the |my )?(?:speaking )?" + PRAC + "(?: for good| altogether| completely)?$|^(?:stop|quit|end) (?:speaking )?" + PRAC + " (?:for good|altogether|completely|entirely)$|^stop speaking " + PRAC + "$|^no more (?:speaking )?(?:" + PRAC + "|coaching)(?: ever| at all)?$|^i (?:don'?t|do not) want (?:to do |any )?(?:speaking )?(?:" + PRAC + "|coaching)(?: anymore| any more)$|^i'?m done with (?:speaking )?(?:" + PRAC + "|coaching)(?: for good)?$").test(t)) return intent('coach_off', true, { confirm: true, say: 'Turn speaking practice off? Your history stays in My growth.' });
  return null;
}

const NEG = "(?:don'?t|do not|never|no|stop|quit|pause|hold off(?: on)?|skip|leave me alone|give me a break|take a break|i need a break|i want a break|no more|not|snooze|mute|silence|without)";
function pauseOrResume(t, ctx) {
  if (R("^(?:resume|unpause|restart|turn back on|bring back) (?:the |my )?(?:speaking )?(?:" + PRAC + "|coaching|offers|" + PRAC + " offers)$|^(?:start|begin) (?:offering|suggesting|reminding me(?: about " + PRAC + ")?)(?: " + PRAC + ")? again$|^you can (?:offer|suggest|remind me(?: about)?) (?:" + PRAC + " )?again$|^(?:the )?(?:" + PRAC + "|offers|coaching) (?:can be )?back on$|^end (?:the )?pause$|^(?:i'?m|i am) (?:back|free again|ready again)\\b.*\\b(?:" + PRAC + "|offers?|coach)").test(t)) return intent('resume', true, { say: 'Practice offers are back on.' });
  if (/^not today$/.test(t)) return pauseIntent(C.addDays(ctx.today, 1), ctx);
  const neg = R('\\b' + NEG + '\\b').test(t);
  const pauseWord = R("\\b(?:pause|hold off|break|snooze|leave me alone|skip|stop|don'?t (?:remind|offer|ask|bother|nudge|ping|approach|coach)|no (?:" + PRAC + "|offers?|coaching|reminders?|sessions)|not until|until|till|without)\\b").test(t);
  if (!neg && !/\b(?:until|till)\b/.test(t)) return null;
  if (!pauseWord) return null;
  // Must be about being offered practice, not about something else being paused.
  const about = R("\\b(?:" + PRAC + "|practi[cs]ing|coach(?:ing)?|offers?|remind(?:ing|ers?)?|ask(?:ing)?|nudg(?:e|ing|es)|bother(?:ing)?|ping(?:ing)?|approach(?:ing)?|sessions|alone|a break)\\b").test(t);
  if (!about) return null;
  if (R("\\bremind(?:ing)? me (?:about|of|to) (?!" + PRAC + "|practi[cs]ing|speaking|coach)").test(t)) return null; // "don't remind me about the meeting"
  if (!/\b(?:pause|stop|don'?t|do not|never|hold off|skip|snooze|leave me alone|give me a break|take a break|no more|mute|silence|i need a break|i want a break|not today)\b|^no |^not until\b/.test(t)) return null; // "I have no practice until Friday" is news, not a request
  if (/\b(?:after|before|between|in the mornings?|in the evenings?|at night)\b/.test(t) && !/\b(?:until|till|til|for \w+ (?:days?|weeks?)|this week|today|tonight|weekend)\b/.test(t)) return null; // a time window
  const u = untilOf(t, ctx.today);
  if (u && u.hours) return { kind: 'unsupported', say: 'I can only pause practice for whole days for now. Say "no practice today" to stop offers until tomorrow.' };
  if (!u) {
    if (R("^(?:pause|stop|hold off(?: on)?|skip|snooze) (?:the |my )?(?:speaking )?(?:" + PRAC + "|coaching|offers|" + PRAC + " offers)$").test(t) || /^not today$/.test(t)) return pauseIntent(C.addDays(ctx.today, 1), ctx);
    if (/\bnot today\b|\btoday\b/.test(t)) return pauseIntent(C.addDays(ctx.today, 1), ctx);
    if (/\btomorrow\b|\bnext week\b|\bon (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/.test(t)) return { kind: 'unsupported', say: 'I can pause from today, not from a later day yet. Say "pause practice until Friday" and it starts now.' };
    return null;
  }
  if (u.day <= ctx.today) return null;
  if (C.addDays(ctx.today, MAX_PAUSE_DAYS) < u.day) return { kind: 'unsupported', say: 'I can pause practice for up to 90 days. To stop it for good, say "turn off speaking practice".' };
  return pauseIntent(u.day, ctx, !!u.open);
}
function pauseIntent(day, ctx, confirm = false) { return intent('pause', day, { temp: true, until: day, confirm, say: confirm ? 'No practice offers until ' + C.dayWords(day) + '?' : pauseSay(day, ctx.today) }); }
function pauseSay(day, today) {
  if (day === C.addDays(today, 1)) return 'No practice offers today. They come back tomorrow. You can still start one yourself.';
  return 'Practice offers are paused. They come back on ' + C.dayWords(day) + '. You can still start one yourself.';
}

const WHO = "(?:approach|offer|nudge|ask|bother|remind|ping|coach|message|suggest|pop up|show up|interrupt)";
function windowOf(t, ctx) {
  if (R("\\b(?:" + PRAC + "|coach(?:ing)?|offers?|sessions|" + WHO + "(?:s|ing)? me)\\b").test(t) && /\b(?:every|on) (?:monday|tuesday|wednesday|thursday|friday|saturday|sunday|weekdays?|weekends?)s?\b|\bexcept (?:on )?\w+\b|\bweekdays?\b|\bweekends? only\b/.test(t)) return { kind: 'unsupported', say: "I can't set a weekly schedule yet. I can keep to one time window, like only after 4 pm." };
  const coachy = R("\\b(?:" + PRAC + "|coach(?:ing)?|offers?|sessions|" + WHO + " me)\\b").test(t) || ctx.loose;
  if (!coachy) return null;
  let m, value = undefined, bare = false;
  const timeless = t.replace(R('\\b(?:only )?(?:after|before|between|from) ' + TIME + '(?: and ' + TIME + ')?'), ' ');
  const untilBit = untilOf(timeless, ctx.today);
  const neg = /\b(?:not|no|don'?t|do not|never|stop)\b/.test(t) && !/\bonly\b/.test(t);
  const asked = R("\\bonly\\b|^(?:after|before|between)\\b|\\b" + WHO + "(?:s|ing)?(?: me)?\\b").test(t);
  if (/\b(?:any ?time|whenever|at any time|all day)\b/.test(t) && R("\\b(?:offer|" + WHO + "|practi[cs]e|coach|fine|ok|okay)\\b").test(t) && !/\bnot\b/.test(t)) value = null;
  else if ((m = R('\\b(?:only )?between ' + TIME + ' and ' + TIME + '\\b').exec(t))) {
    let from = parseTime(m[1]), to = parseTime(m[2]); bare = bareHour(m[1]) || bareHour(m[2]);
    if (from && to && to <= from && !/(am|pm)/.test(m[2])) { const h = Number(to.slice(0, 2)); if (h < 12) to = String(h + 12).padStart(2, '0') + to.slice(2); }
    if (from && to && to > from) value = neg ? undefined : { from, to };
  } else if ((m = R('\\b(?:after|from) ' + TIME + '\\b').exec(t)) && (neg || asked)) {
    // "don't offer practice after 9" means the evening.
    let x = parseTime(m[1]); bare = bareHour(m[1]);
    if (x && neg && bare && Number(x.slice(0, 2)) < 12) x = String(Number(x.slice(0, 2)) + 12).padStart(2, '0') + x.slice(2);
    if (x) value = neg ? { from: null, to: x } : { from: x, to: null };
  } else if ((m = R('\\bbefore ' + TIME + '\\b').exec(t)) && (neg || asked)) {
    // "don't offer practice before 7" means the morning: offers from 7 am.
    const x = parseTime(m[1], { pmBias: !neg }); bare = bareHour(m[1]);
    if (x) value = neg ? { from: x, to: null } : { from: null, to: x };
  } else if (/\b(?:not|no|never|don'?t|stop)\b.*\b(?:in the mornings?|mornings)\b/.test(t) && !/\bmorning (?:line|offer|greeting|one|reminder|nudge)s?\b/.test(t)) value = { from: '12:00', to: null };
  else if (/\b(?:not|no|never|don'?t|stop)\b.*\b(?:in the evenings?|evenings|at night|late at night|in the night)\b/.test(t)) value = { from: null, to: '18:00' };
  else if (/\bonly (?:in the )?(?:mornings?)\b/.test(t)) value = { from: null, to: '12:00' };
  else if (/\bonly (?:in the )?afternoons?\b/.test(t)) value = { from: '12:00', to: '17:00' };
  else if (/\bonly (?:in the )?evenings?\b/.test(t)) value = { from: '17:00', to: null };
  if (value === undefined) return null;
  const temp = !!(untilBit && untilBit.day && untilBit.day > ctx.today);
  const confirm = bare || !!(temp && untilBit.open);
  const say = 'Practice offers ' + (value ? 'only ' + C.windowWords(value) : 'any time') + (temp ? ' until ' + C.dayWords(untilBit.day) : ' from now on') + (confirm ? '?' : '.');
  return intent('window', value, { temp, until: temp ? untilBit.day : null, confirm, say });
}

const CUE_RES = {
  drift: /\bwhen (?:i(?:'?m| am)? )?(?:open(?:ing)?|on|scroll(?:ing)?|go(?:ing)? (?:on|to)|watch(?:ing)?|in) (?:a |my )?(?:feeds?|instagram|reels|tiktok|youtube|shorts|twitter|social media|socials)\b|\bbefore (?:instagram|reels|tiktok|feeds?|social media|youtube)\b|\b(?:drift|feed) (?:offers?|cue|one|nudges?)\b|\bwhen i drift\b/,
  work: /\bafter (?:a )?long (?:stretch(?:es)?|sessions? at the computer|work sessions?|time)\b|\bwhen i'?ve been (?:working|at it|on the computer|at the computer)(?: for)?(?: a while| long| for hours| a long time)\b|\blong[- ]stretch(?:es)?(?: offers?| cue| one)?\b|\b(?:while|when) i'?m working\b|\bduring work\b/,
  morning: /\bmorning (?:line|offer|reminder|greeting|one|nudge|message|practi[cs]e line)s?\b|\bin (?:the|my) (?:morning )?greeting\b|\bwhen you (?:greet|say hello to) me\b/,
};
function frequencyOrCues(t, ctx) {
  const coachy = R("\\b(?:" + PRAC + "|coach(?:ing)?|offers?|sessions|" + WHO + "(?:s|ing)? me)\\b").test(t) || ctx.loose;
  if (!coachy) return null;
  if (R("\\bonly (?:" + WHO + " me|" + WHO + "|do it|do this|practi[cs]e|offer " + PRAC + ")(?: (?:about|with|to) " + PRAC + ")? (?:when|if) i (?:ask|say so|want)|^(?:only )?when i ask(?: for it)?$|\\bi'?ll ask (?:you )?(?:when|if) i (?:want|need)|^(?:don'?t|do not|never|stop) (?:offer(?:ing)?|suggest(?:ing)?)(?: me)? (?:" + PRAC + "|sessions)(?: anymore| any more| at all)?$|^no more (?:" + PRAC + " )?offers(?: at all)?$|^(?:no more|stop(?: the)?|turn off(?: the)?|disable(?: the)?|i don'?t want(?: the| any)?) (?:" + PRAC + "|coaching) (?:reminders|offers|nudges)(?: at all| anymore)?$|^i'?ll (?:start|ask for) (?:it|" + PRAC + "|them) myself$").test(t)) {
    return intent('frequency', 'ask_only', { confirm: true, say: "Only when you ask? I'll stop offering practice. You can still say \"let's practise\" any time." });
  }
  if (/\bmore than (?:one|once)(?: (?:session|practi[cs]e|time))?(?: a| per| each)? day\b|\b(?:several|multiple|a few) (?:times|sessions|practi[cs]es) a day\b|\bpracti[cs]e again (?:after|even after|on the same day)\b|\blet me practi[cs]e more\b/.test(t)) return intent('frequency', 'more_than_one', { confirm: true, say: 'Let you practise more than once a day?' });
  if (R("\\bless (?:often|frequently)\\b|\\bnot (?:so|as) (?:often|much)\\b|\\bfewer (?:offers|sessions|reminders|nudges|" + PRAC + "s?|times)\\b|\\b(?:only )?once a day\\b|\\b(?:only )?one (?:offer|" + PRAC + "|session|time) a day\\b|\\bless (?:" + PRAC + "|offers|coaching)\\b|\\b(?:offer|" + WHO + ")(?: me)? less\\b").test(t)) {
    const temp = untilOf(t, ctx.today); const tt = !!(temp && temp.day && temp.day > ctx.today);
    const open = !!(tt && temp.open);
    return intent('frequency', 'less', { temp: tt, until: tt ? temp.day : null, confirm: open, say: 'One offer a day at most' + (tt ? ' until ' + C.dayWords(temp.day) : ' from now on') + (open ? '?' : '.') });
  }
  if (R("\\bmore often\\b|\\b(?:up to )?twice a day\\b|\\btwo (?:offers|times|sessions) a day\\b|\\bmore offers\\b|\\b(?:offer|" + WHO + ")(?: me)? more\\b").test(t)) return intent('frequency', 'more', { confirm: true, say: 'Up to two offers a day?' });
  // one cue by name
  for (const cue of CUES) {
    if (!CUE_RES[cue].test(t)) continue;
    const off = /\b(?:no|stop|don'?t|do not|never|turn off|switch off|disable|skip|without|quit|not)\b/.test(t);
    const on = /\b(?:turn on|switch on|bring back|enable|start|you can|yes|do offer|please offer|again)\b/.test(t);
    if (!off && !on) continue;
    const value = { [cue]: !off };
    const names = { work: 'after a long stretch', drift: 'when you open a feed', morning: 'in the morning greeting' };
    return intent('cues', value, { confirm: true, say: (off ? 'Stop offering practice ' : 'Offer practice again ') + names[cue] + '?' });
  }
  return null;
}

function minutesOf(t, ctx) {
  let m;
  const noun = "(?:(?:speaking |" + PRAC + " |coaching )?(?:sessions?|" + PRAC + "s?|exercises?|rounds?)|them|it|they|each one|each|every session)";
  if ((m = R("^(?:(?:make|set|change|switch|keep|put|cut|turn|get)\\s+)?" + DET + "(?:speaking |" + PRAC + " |coaching )?(?:" + noun + ")?\\s*(?:(?:to|at|be|down to|up to|last|for|at most|only|just)\\s+)*" + NUM + "\\s*-?\\s*(?:min|mins|minutes?)(?:\\s+(?:long|each|sessions?|" + PRAC + "s?|instead|max|at most|tops|of speaking|only))*$").exec(t)) && R("\\b(?:make|set|change|switch|keep|put|cut|get|sessions?|" + PRAC + "s?|exercises?|rounds?|them|it|they|each|every)\\b").test(t)) {
    return minutesIntent(num(m[1]), ctx);
  }
  if ((m = R("^(?:i want|i'?d like|i prefer|give me|let'?s do|let'?s have|can i have|can we do|do|just|only)\\s+" + NUM + "\\s*-?\\s*(?:min|minute|mins|minutes)(?:\\s+(?:long))?\\s+(?:speaking\\s+)?(?:sessions|" + PRAC + "s|" + PRAC + " sessions|exercises|rounds)$").exec(t)) ||
      (m = R("^" + NUM + "\\s*-?\\s*(?:min|minute|mins|minutes)\\s+(?:speaking\\s+)?(?:sessions|" + PRAC + "s|" + PRAC + " sessions|exercises|rounds)(?: only| instead)?$").exec(t)) ||
      (m = R("^(?:i want|i'?d like|i prefer|let'?s do|make)\\s+(?:my |the )?(?:speaking )?(?:sessions|" + PRAC + "|" + PRAC + "s|" + PRAC + " sessions|exercises|rounds)\\s+(?:to be\\s+|be\\s+)?" + NUM + "\\s*-?\\s*(?:min|minute|mins|minutes)(?: long| each)?$").exec(t))) {
    return minutesIntent(num(m[1]), ctx);
  }
  const rel = R("^(?:(?:make|keep|cut|get|i want|i'?d like|i prefer|can we have|can we do)\\s+)?" + DET + "(?:" + noun + ")\\s+(?:a (?:bit|little|lot) )?(shorter|longer|quicker|briefer|less long)(?: please)?$|^(shorter|longer|quicker|briefer) " + DET + "(?:speaking )?(?:sessions|" + PRAC + "s?|" + PRAC + " sessions|exercises|rounds)$|^(?:" + DET + "(?:" + noun + ")) (?:are|is|feel|feels|seem|seems) (?:a bit |a little |way |much )?too (long|short)$|^(?:the )?" + PRAC + " (?:is )?too (long|short)$").exec(t);
  if (rel) {
    const w = rel[1] || rel[2] || rel[3] || rel[4];
    const dir = /^(?:longer|short)$/.test(w) ? 'up' : 'down';
    const inferred = !!(rel[3] || rel[4]); // "too long": a complaint we read as a wish
    const cur = ctx.current && ctx.current.minutes;
    if (cur != null) {
      const v = step(cur, dir);
      if (v === snap(cur)) return { kind: 'unsupported', say: dir === 'down' ? 'Sessions are already as short as they go: 1 minute.' : 'Sessions are already as long as they go: 10 minutes.' };
      return intent('minutes', v, { confirm: inferred, say: inferred ? SAYLEN[v] + ' sessions instead?' : SAYLEN[v] + ' sessions from now on.' });
    }
    return intent('minutes', dir, { confirm: inferred, say: inferred ? (dir === 'down' ? 'Shorter sessions instead?' : 'Longer sessions instead?') : (dir === 'down' ? 'Shorter sessions from now on.' : 'Longer sessions from now on.') });
  }
  return null;
}
function minutesIntent(n, ctx) {
  if (!n) return null;
  const v = snap(n);
  if (v !== n) return intent('minutes', v, { confirm: true, say: 'Sessions come in 1, 3, 5 or 10 minutes. Make them ' + v + ' minute' + (v === 1 ? '' : 's') + '?' });
  return intent('minutes', v, { say: SAYLEN[v] + ' sessions from now on.' });
}

function toneOf(t, ctx) {
  const ctxWord = /\b(?:feedback|tone|criticism|comments|notes|be|go|with me|on me|coach(?:ing)?|you)\b/.test(t) || ctx.loose;
  if (!ctxWord) return null;
  if (/\b(?:gentler|more gentle|be gentle|softer|kinder|be kind(?:er)?|nicer|less harsh|less blunt|less critical|less direct|more encouraging|more positive|more supportive|go easy|easier on me|go easier)\b/.test(t)) return intent('tone', 'gentle', { say: TONE_SAY.gentle });
  if (/\b(?:more direct|be direct|blunter|be blunt|more blunt|more honest|brutally honest|be honest|harsher|tougher|more critical|more constructive|constructive|don'?t sugar ?coat|no sugar ?coating|stricter|tell it straight|straight with me|tell me straight|more specific criticism)\b/.test(t)) return intent('tone', 'direct', { say: TONE_SAY.direct });
  if (/\b(?:plain(?:er)?|neutral|normal|matter of fact|just the facts|more plain|less fluffy|no fluff|skip the praise|less praise)\b/.test(t) && /\b(?:feedback|tone|be|keep it|just)\b/.test(t)) return intent('tone', 'plain', { say: TONE_SAY.plain });
  return null;
}

const FOCUS_RE = [
  ['story', /^(?:my )?(?:story ?telling|stories|telling stories|telling a story|narratives?|anecdotes?)$/],
  ['shorter', /^(?:my )?(?:being )?(?:concise(?:ness)?|brevity|brief|briefer|shorter answers|saying it shorter|say it shorter|getting to the point|cutting (?:it )?down|rambling less|not rambling|keeping it short|being short)$/],
  ['point', /^(?:my )?(?:one (?:clear )?point|a clear point|clear points?|structure|clarity|being clear|organi[sz]ing my thoughts|staying on (?:point|topic)|making a point|my point|the point)$/],
  ['steady', /^(?:my )?(?:pace|pacing|speed|slowing down|speaking slower|delivery|steady delivery|steadiness|fillers?|filler words|ums?|ums and uhs|um and uh|pauses|breathing|speaking steadily|being steady)$/],
];
function focusOf(t, ctx) {
  let m = R("^(?:let'?s |i want to |i'?d like to |can we |please )?(?:focus|work|concentrate)(?: (?:my|the|our) (?:speaking )?(?:" + PRAC + "|sessions|exercises|coaching))?(?: more| mostly| only| a bit more)? on (.+?)(?: (?:in|during|for) (?:my |the )?(?:speaking )?(?:" + PRAC + "|sessions|exercises|coaching))?(?: instead| now| next)?$").exec(t)
    || R("^(?:make|change|switch) (?:my |the )?(?:speaking )?(?:focus|" + PRAC + " focus) (?:to|on) (.+)$").exec(t)
    || R("^(?:more|less) (story ?telling|stories)(?: (?:in|please))?.*$").exec(t);
  if (!m) return null;
  const x = m[1].trim();
  for (const [f, re] of FOCUS_RE) if (re.test(x)) return intent('focus', f, { confirm: true, say: 'Work on ' + FOCUS_SAY[f] + ' next?' });
  if (!R("\\b(?:" + PRAC + "|sessions|exercises|coaching|speaking)\\b").test(t)) return null;
  if (/^my (?:pitch|intro|introduction|presentation|talk|speech|business|company|startup|work|job|interview|thesis|project|research|demo)\b/.test(x)) { const v = orig(words(noReason(x)), ctx); return intent('topic', v, { confirm: true, say: 'Make the exercises about ' + yours(v) + '?' }); }
  return { kind: 'unsupported', say: "I can't work on that yet. I can work on one clear point, saying it shorter, steady delivery or storytelling." };
}

function topicOf(t, ctx) {
  let m;
  const N = "(?:speaking )?(?:" + PRAC + "s?|exercises?|sessions|prompts|topics?|coaching|questions)";
  if ((m = R("^(?:give me|make|i want|i'?d like|use|base|set|can (?:i|we) (?:have|do)|let'?s do|do) (?:the |my |some |more |future )?" + N + " (?:about|on|around|based on|from|using|that use|with) (.+)$").exec(t))
    || (m = R("^(?:make|base|set) (?:the |my |future )?" + N + " (?:be )?(?:about|on|around|based on) (.+)$").exec(t))
    || (m = R("^(?:use|take) (.+?) as (?:the |my )?(?:" + PRAC + " |speaking |exercise )?(?:topic|subject|material|example)s?$").exec(t))
    || (m = R("^(?:change|set|switch) (?:the |my )?(?:" + PRAC + " |speaking |exercise )?topic to (.+)$").exec(t))) {
    const x = orig(words(noReason(m[1])), ctx);
    if (!x) return null;
    if (!R("\\b(?:" + PRAC + "|speaking|coaching|topic)\\b").test(t) && !ctx.loose) return null; // "exercises about fractions" is homework
    if (/^(?:any|random|anything|whatever|general)(?: topics?| thing)?$|^(?:no|without a) (?:specific )?topic$/.test(x)) return intent('topic', null, { confirm: true, say: 'Go back to topics from your goal?' });
    return intent('topic', x, { confirm: true, say: 'Make the exercises about ' + yours(x) + '?' });
  }
  if (R("^(?:stop|quit|no more) (?:making|basing|setting|giving me|doing) (?:my |the |these |those )?(?:speaking )?(?:" + PRAC + "s?|exercises?|sessions|prompts|topics?)(?: (?:about|on|around|based on|with))? .+$|^(?:don'?t|do not|never) (?:make|base) (?:my |the )?(?:" + PRAC + "s?|exercises?|sessions|prompts) (?:about|on|around|based on) .+$|^(?:stop|quit) (?:using|bringing up|mentioning|talking about) .+ (?:in|during|for) (?:my |the )?(?:speaking )?(?:" + PRAC + "s?|exercises|sessions|prompts)$").test(t)) return intent('topic', null, { confirm: true, say: 'Go back to topics from your goal?' });
  if (R("^(?:any|random) topics?(?: (?:for|in) (?:my )?(?:" + PRAC + "|sessions|exercises))?$|^stop using my (?:business|work|company|topic)(?: in (?:my )?(?:" + PRAC + "|sessions|exercises))?$").test(t) && (R("\\b(?:" + PRAC + "|topic)\\b").test(t) || ctx.loose)) return intent('topic', null, { confirm: true, say: 'Go back to topics from your goal?' });
  return null;
}

function goalOf(t, ctx) {
  const m = R("^(?:my (?:new )?(?:speaking |" + PRAC + " )?goal is(?: now)?(?: to)?|(?:change|set|update|switch) my (?:speaking |" + PRAC + " )?goal to|make my (?:speaking |" + PRAC + " )?goal|new (?:speaking |" + PRAC + " )?goal|i want to get better at|i'?d like to get better at|i want to work on getting better at|i want to improve (?:at )?|i want to be better at)(?: is)? (.+)$").exec(t);
  if (!m) return null;
  if (!R("\\b(?:speaking|" + PRAC + ")\\b").test(t) && !ctx.loose) return null; // "my goal is to finish this essay" is not ours
  const x = orig(words(noReason(m[1]), 120), ctx);
  if (!x || /^(?:speaking|practi[cs]e)$/i.test(x)) return null;
  // In v2 "I want to get better at X" adds an objective; "my speaking goal is X" stays a goal (apply makes it the main objective).
  if (/^(?:i want to get better at|i'?d like to get better at|i want to work on getting better at|i want to improve|i want to be better at)\b/.test(t)) {
    const k = kindOf(x, ctx); if (!k) return null;
    const r = objRef(k, ctx);
    return intent('objective_add', { id: r.id, kind: k.kind, label: k.label }, { confirm: k.kind === 'custom', say: k.kind === 'custom' ? 'Add "' + k.label + '" as something to practise?' : 'Added ' + k.label + '.' });
  }
  return intent('goal', x, { confirm: true, say: 'Make your goal: ' + yours(x) + '?' });
}

// Things people ask the coach for that 0.1.43 cannot do. Said honestly, never a fake yes.
function unsupported(t) {
  if (!DIRECTIVE.test(t) && !/^(?:can|could|will|would|is there|do you)\b/.test(t) && !coachNounPlain(t)) return null; // "I practise my speeches in Spanish" is news
  if (/\b(?:harder|easier|more difficult|less difficult|next level|higher level|lower level)\b/.test(t)) return { kind: 'unsupported', say: "I can't change the level by hand yet. It moves up once you meet the objective in two of three rounds." };
  if (/\b(?:in|into) (?:spanish|french|german|hindi|japanese|chinese|mandarin|korean|arabic|portuguese|italian|russian|another language|a different language)\b|\bdifferent language\b/.test(t)) return { kind: 'unsupported', say: LANGUAGE_SOON };
  if (/\b(?:score|scores|grade|grades|rate me|rating|points|xp|streak|leaderboard|level up|percent)\b/.test(t)) return { kind: 'unsupported', say: "I don't give scores. I show what you did and one thing to try next." };
  if (/\baccent\b/.test(t)) return { kind: 'unsupported', say: "I don't judge accents. I listen for a clear point, length and steady delivery." };
  if (/\b(?:email|text|sms|whatsapp|phone|notification|notify) me\b|\bon my phone\b/.test(t)) return { kind: 'unsupported', say: 'I can only offer practice here, on this computer.' };
  if (/\b(?:different|another|other|new|male|female|deeper) voice\b|\bchange (?:your|the) voice\b/.test(t)) return { kind: 'unsupported', say: CANT };
  if (R("\\bcoach(?:ing)? (?:me )?(?:on |with |at |in )?(?:my )?(?:spanish|french|math|maths|guitar|piano|writing|coding|chess|typing|singing|drawing)\\b").test(t)) return { kind: 'unsupported', say: 'Speaking is the only skill I coach for now.' };
  if (/\b(?:with|against) (?:a )?(?:friend|partner|someone|other people|a group)\b/.test(t)) return { kind: 'unsupported', say: CANT };
  return null;
}

// ---- several objectives (round 2) -------------------------------------------------------------
// A kind is matched by its label and a short fixed list of other words for it; anything else names a
// custom objective by the person's own words. The person's objectives (skills.speaking.objectives),
// when the host passes them as ctx.objectives, turn a named one into its id.
const KINDS_V2 = ['pitching', 'storytelling', 'public_speaking', 'interviews', 'conversation', 'ideas', 'professional', 'on_your_feet', 'custom'];
const KIND_LABEL = { pitching: 'Pitching', storytelling: 'Storytelling', public_speaking: 'Public speaking', interviews: 'Interviews', conversation: 'Everyday conversation', ideas: 'Explaining ideas', professional: 'Work conversations', on_your_feet: 'Thinking on your feet' };
const KIND_WORDS = [
  ['pitching', /^(?:pitch(?:ing|es)?|(?:sales|startup|investor|elevator|business) pitch(?:es|ing)?|selling(?: my idea| ideas)?)$/],
  ['storytelling', /^(?:story ?telling|stories|telling stories|telling (?:a )?story|anecdotes?)$/],
  ['public_speaking', /^(?:public speaking|speaking in public|presenting|presentations?|giving (?:a )?talks?|talks|speeches|giving (?:a )?speech(?:es)?)$/],
  ['interviews', /^(?:interviews?|interviewing|job interviews?|interview (?:answers?|questions?))$/],
  ['conversation', /^(?:everyday conversations?|conversations?|small talk|chatting|talking to people|making conversation|conversation skills)$/],
  ['ideas', /^(?:explaining(?: ideas| things| my ideas| stuff)?|teaching)$/],
  ['professional', /^(?:work conversations?|meetings|speaking (?:up )?in meetings|negotiat(?:ing|ions?)|giving feedback|hard conversations|difficult conversations|talking to my (?:boss|manager|team))$/],
  ['on_your_feet', /^(?:thinking on (?:my|your) feet|improv(?:i[sz]ation|i[sz]ing)?|impromptu speaking|quick thinking)$/],
];
const KIND_HEAD = /^(?:(?:my|the|a|an|some|more|doing|a bit of|some more)\s+)+/;
const KIND_TAIL = /(?:\s+(?:practi[cs]e|practi[cs]ing|skills?|sessions?|objective|goal|too|as well|also|today|now|again|for now|for a while|for a bit|right now|instead|please|first|next))+$/;
// kindOf(text) -> { kind, label, text } | null. For a custom objective label and text are the
// person's own words (original casing, no reason clause).
function kindOf(text, ctx) {
  const raw = String(text == null ? '' : text);
  const t = clean(raw).replace(KIND_HEAD, '').replace(KIND_TAIL, '').trim();
  if (!t) return null;
  for (const [k, re] of KIND_WORDS) if (re.test(t)) return { kind: k, label: KIND_LABEL[k], text: KIND_LABEL[k] };
  const own = orig(words(noReason(t), 80), { raw: ctx && ctx.raw ? ctx.raw : raw });
  return own ? { kind: 'custom', label: own, text: own } : null;
}
const squashT = (s) => String(s || '').toLowerCase().replace(/ū/g, 'u').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
const objLabel = (o) => (o.kind === 'custom' || !KIND_LABEL[o.kind] ? String(o.text == null ? '' : o.text) : KIND_LABEL[o.kind]);
// The objective a sentence names: { id, kind, label }. id is null when the host passed no list or
// the person has no such objective yet.
function findObjective(list, k) {
  const live = (Array.isArray(list) ? list : []).filter((o) => o && o.status !== 'removed');
  if (!k) return null;
  if (k.id) return live.find((o) => o.id === k.id) || null;
  if (k.kind && k.kind !== 'custom') return live.find((o) => o.kind === k.kind) || null;
  const want = squashT(k.text || k.label);
  if (!want) return null;
  return live.find((o) => squashT(o.text) === want) || live.find((o) => o.kind === 'custom' && squashT(o.text) && (squashT(o.text).includes(want) || want.includes(squashT(o.text)))) || null;
}
function objRef(k, ctx) {
  if (!k) return null;
  const o = findObjective(ctx && ctx.objectives, k);
  return o ? { id: o.id, kind: o.kind, label: objLabel(o) } : { id: null, kind: k.kind, label: k.label };
}
// Words that name the coach as a whole, never one objective: "pause practice" stays the v1 pause.
const NOT_AN_OBJECTIVE = R("^(?:speaking|coaching|the coach|coach|offers?|reminders?|nudges?|tips|all|everything|it|this|that|them|" + PRAC + "s?|practi[cs]ing|sessions?|exercises?|speaking " + PRAC + "|" + PRAC + " offers|" + PRAC + " reminders|a session|my session|the session|today'?s session)$");
const OBJ_TAIL = "(?: (?:today|now|right now|next|first|for a bit|for a while|instead|please|again|too|as well|also))*";
const OBJ_NOUN = "(?: (?:" + PRAC + "|practi[cs]ing|sessions?|objective|goal|drills?|rounds?))?";
function objectiveOf(t, ctx) {
  let m, k;
  const coachWord = R("\\b(?:" + PRAC + "|practi[cs]ing|coaching|coach me|objectives?)\\b").test(t);
  // custom: 'word' (a coach word in the sentence), 'known' (one of the person's objectives), 'never'.
  const place = (x, custom) => {
    const bare = clean(String(x || '')).replace(KIND_HEAD, '').replace(KIND_TAIL, '').trim();
    if (!bare || NOT_AN_OBJECTIVE.test(bare)) return null;
    const kk = kindOf(x, ctx);
    if (!kk) return null;
    if (kk.kind === 'custom') {
      if (custom === 'never') return null;
      if (custom === 'word' && !coachWord && !findObjective(ctx.objectives, kk)) return null;
      if (custom === 'known' && !findObjective(ctx.objectives, kk)) return null;
    }
    return kk;
  };
  // Remove: always asked first.
  if ((m = R("^(?:stop working on|stop practi[cs]ing|i want to stop (?:working on|practi[cs]ing)|remove|delete|drop|i'?m done with|i am done with|forget about|i don'?t want to (?:work on|practi[cs]e)|i do not want to (?:work on|practi[cs]e)) (.+?)" + OBJ_NOUN + "(?: (?:anymore|any more|for good|altogether|from my (?:objectives|goals|" + PRAC + ")))*$").exec(t)) && (k = place(m[1], 'known'))) {
    const r = objRef(k, ctx);
    return intent('objective_remove', r, { confirm: true, say: 'Stop working on ' + r.label + '? Its sessions stay in My growth.' });
  }
  // Pause one objective, for now or until a day.
  if ((m = R("^(?:pause|hold off on|take a break from|put|park|skip) (.+?)" + OBJ_NOUN + "(?: on hold)?(?: (?:for now|for a while|for the moment|for the time being|until .+|till .+|through .+|thru .+|for (?:the next )?\\S+ (?:days?|weeks?|months?)|for (?:a|one) (?:day|week|month)|this week|this weekend|today|tonight|for the rest of (?:the|this) week))?$").exec(t)) && (k = place(m[1], 'known'))) {
    const r = objRef(k, ctx);
    const u = untilOf(t, ctx.today);
    if (u && u.hours) return { kind: 'unsupported', say: 'I can pause ' + r.label + ' for whole days for now. Say "pause ' + r.label.toLowerCase() + ' until Friday".' };
    if (u && u.day <= ctx.today) return null;
    if (u && C.addDays(ctx.today, MAX_PAUSE_DAYS) < u.day) return { kind: 'unsupported', say: 'I can pause it for up to 90 days. To stop it for good, say "stop working on ' + r.label.toLowerCase() + '".' };
    const day = u ? u.day : null;
    const confirm = !!(u && u.open);
    const say = confirm ? 'Pause ' + r.label + ' until ' + C.dayWords(day) + '?' : r.label + ' is paused' + (day ? '. It comes back on ' + C.dayWords(day) + '.' : '. Say "resume ' + r.label.toLowerCase() + '" to bring it back.');
    return intent('objective_pause', r, { temp: !!day, until: day, confirm, say });
  }
  // Resume one.
  if (((m = R("^(?:resume|unpause|bring back|pick up) (.+?)" + OBJ_NOUN + "(?: (?:again|now|today))*$").exec(t)) || (m = R("^(?:start )?(?:working on|practi[cs]ing) (.+?)" + OBJ_NOUN + " again$").exec(t))) && (k = place(m[1], 'known'))) {
    const r = objRef(k, ctx);
    return intent('objective_resume', r, { say: r.label + ' is back.' });
  }
  // The main objective.
  if (((m = R("^(?:switch|change|make|set|move|put) (?:my )?(?:main|primary|top|first|number one) (?:focus|objective|goal|priority|thing|skill)(?: (?:to|on|as))? (.+?)" + OBJ_TAIL + "$").exec(t))
    || (m = R("^make (.+?) my (?:main|primary|top|first|number one) (?:focus|objective|goal|priority|thing|skill)(?: now| from now on)?$").exec(t))
    || (m = R("^(?:i want )?(.+?) (?:to be|is|should be) my (?:main|primary|top|number one) (?:focus|objective|goal|priority)(?: now| from now on)?$").exec(t))
    || (m = R("^focus mainly on (.+?)" + OBJ_TAIL + "$").exec(t))) && (k = place(m[1], 'word'))) {
    const r = objRef(k, ctx);
    const confirm = k.kind === 'custom' && !r.id;
    return intent('objective_primary', r, { confirm, say: confirm ? 'Make "' + r.label + '" your main objective?' : 'Your main objective is now ' + r.label + '.' });
  }
  // Add one. A marker ("also", "too", "add", "get better at") tells it from starting a session.
  if ((m = R("^(?:i (?:also |now )?(?:want|would like|'?d like|need|wanna) to (?:also )?(?:get better at|improve(?: at)?|be better at|learn|work on|practi[cs]e)|i also (?:want|need) to (?:get better at|improve|work on|practi[cs]e)|(?:can|could) (?:we|i) also (?:work on|practi[cs]e)|let'?s also (?:work on|practi[cs]e)|also (?:work on|practi[cs]e)|(?:also )?add|i want to add|help me (?:get better at|improve(?: at)?)) (.+?)(?: (?:too|as well|also|as (?:an? |another )?(?:new )?(?:objective|goal|skill)|to my (?:objectives|goals|" + PRAC + ")))*$").exec(t))
    && /\b(?:also|too|as well|add|another|get better at|improve|be better at|learn)\b/.test(t) && (k = place(m[1], 'word'))) {
    const r = objRef(k, ctx);
    const confirm = k.kind === 'custom';
    return intent('objective_add', { id: r.id, kind: k.kind, label: k.label }, { confirm, say: confirm ? 'Add "' + k.label + '" as something to practise?' : 'Added ' + k.label + '. Say "let\'s work on ' + k.label.toLowerCase() + '" to practise it.' });
  }
  // Start a session on one: "let's work on pitching today", "practise storytelling".
  if ((m = R("^(?:let'?s|let us|can we|could we|i want to|i'?d like to|i wanna|time to|help me)? ?(?:work on|practi[cs]e|rehearse|do some|do a bit of|start) (.+?)" + OBJ_NOUN + OBJ_TAIL + "$").exec(t)) && (k = place(m[1], 'known'))) {
    return { kind: 'session', action: 'start', minutes: null, topic: null, objective: objRef(k, ctx) };
  }
  return null;
}

// Spoken or shown, and the words heard on the card.
function switchesOf(t) {
  const IN1 = "(?: (?:in|during|for) (?:my |the )?(?:speaking )?(?:" + PRAC + "|sessions?|coaching|exercises?))";
  const IN = IN1 + "?";
  if (R("^(?:speak|talk) (?:to me )?(?:out loud |aloud )?(?:in|during) (?:my |the )?(?:speaking )?(?:" + PRAC + "|sessions?|coaching|exercises?)$|^(?:turn on|switch on|enable|use) (?:the |your )?(?:" + PRAC + " |coach(?:ing)? )?voice" + IN + "$|^(?:say|read) (?:the questions|your questions|it|them) (?:out loud|aloud)" + IN + "$|^speak (?:the questions |your questions )?(?:out loud|aloud)" + IN + "$|^(?:you can )?(?:speak|talk) (?:to me )?again" + IN1 + "$").test(t)) return intent('voice', true, { say: 'I will say the practice out loud, and show it too.' });
  // A bare "don't speak" is not enough ("don't speak so loud"): it needs practice named or "just show it".
  const SHOW = " just (?:show|write) (?:it|them|the questions)(?: on the card)?";
  if (R("^(?:don'?t|do not|no need to|you don'?t have to) (?:speak|talk|say it|read it out)(?: out loud| aloud)?(?:" + IN1 + "(?:" + SHOW + ")?|" + SHOW + ")$|^just (?:show|write) (?:it|them|the questions)(?: on the card)?(?: (?:don'?t|do not) (?:speak|talk|say it)" + IN + "|" + IN1 + ")$|^(?:turn off|switch off|disable|mute) (?:the |your )?(?:" + PRAC + " |coach(?:ing)? )?voice" + IN + "$|^(?:no|without) (?:voice|speaking out loud)" + IN1 + "$|^(?:silent|quiet) (?:" + PRAC + "|sessions?|coaching)$").test(t)) return intent('voice', false, { say: 'I will only show the practice on the card, without speaking.' });
  const HEARD = "(?:what (?:you|nus) (?:heard|hear|hears)|the (?:words|caption|captions|live words|words you heard|words heard)|my words|the words i say|what i say)";
  if (R("^(?:hide|don'?t show(?: me)?|do not show(?: me)?|stop showing(?: me)?|turn off|switch off) " + HEARD + IN + "$").test(t)) return intent('caption', false, { say: 'I will hide the words I hear. The level and the count stay.' });
  if (R("^(?:show(?: me)?|turn on|switch on|bring back) " + HEARD + "(?: again)?" + IN + "$").test(t)) return intent('caption', true, { say: 'I will show the last few words I hear.' });
  return null;
}

// -> one intent. ctx.loose: the sentence came in the two minutes after a coach card, so bare
// forms ("make it 5 minutes", "not in the mornings") are read too.
function parseOne(t, ctx) {
  if (!t) return null;
  return criticism(t) || languageSoon(t) || question(t) || forget(t) || tips(t) || session(t, ctx) || objectiveOf(t, ctx) || switchesOf(t) || onOff(t) || pauseOrResume(t, ctx) || frequencyOrCues(t, ctx)
    || windowOf(t, ctx) || minutesOf(t, ctx) || toneOf(t, ctx) || focusOf(t, ctx) || topicOf(t, ctx) || goalOf(t, ctx) || criticismOther(t, ctx) || null;
}
function parse(text, { now = 0, tz, current = null, loose = true, expecting = null, objectives = null } = {}) {
  const ctx = { today: C.localDay(now, tz), tz, current: current || null, loose: loose !== false, raw: String(text == null ? '' : text), objectives: Array.isArray(objectives) ? objectives : null };
  const whole = clean(text);
  if (!whole) return { kind: 'unsure' };
  if (isOther(whole)) return { kind: 'unsure' };
  // A bare answer to an offer's question ("What should the exercises be about?").
  if (expecting === 'topic' && whole.length <= 80) { const v = orig(words(noReason(whole)), ctx); if (!v) return { kind: 'unsure' }; return intent('topic', v, { confirm: true, say: 'Make the exercises about ' + yours(v) + '?' }); }
  if (expecting === 'focus') { for (const [f, re] of FOCUS_RE) if (re.test(whole)) return intent('focus', f, { confirm: true, say: 'Work on ' + FOCUS_SAY[f] + ' next?' }); }
  if (expecting === 'window') { const w = windowOf('only ' + whole.replace(/^only /, ''), { ...ctx, loose: true }); if (w) return w; }
  const hit = parseOne(whole, ctx) || pauseOrResume(whole, ctx);
  if (hit) return withObjective(bareAsk(hit, whole, ctx, expecting));
  for (const c of clauses(text)) { if (c === whole || isOther(c)) continue; const h = parseOne(c, ctx); if (h) return withObjective(bareAsk(h, whole, ctx, expecting)); }
  return unsupported(whole) || { kind: 'unsure' };
}

// A sentence with no coach word ("after lunch", "only after 8", "make it 5 minutes") only reaches the
// coach because a coach card was up. It applies at once only when that card asked this very question
// (expecting: 'window', 'focus', 'topic', or any setting name such as 'minutes'); otherwise it is
// confirmed first. A sentence that speaks to the coach ("only approach me after 4 pm") counts as
// naming it. "not today" (no offers until tomorrow) stays at once: it is how an offer is declined.
const withObjective = (it) => (it && it.kind === 'session' && it.action === 'start' && !('objective' in it) ? { ...it, objective: null } : it);
// voice and caption name practice with "in practice", which other sentences use as an idiom.
const isSwitchIntent = (it, t) => !!it && it.kind === 'change' && (it.setting === 'voice' || it.setting === 'caption') && /\b(?:practi[cs]e|practi[cs]ing|sessions?|coaching)\b/.test(t);
const isObjIntent = (it) => !!it && ((it.kind === 'change' && /^objective_/.test(it.setting)) || (it.kind === 'session' && !!it.objective));
function bareAsk(it, whole, ctx, expecting) {
  if (!it || it.kind !== 'change' || it.confirm || coachNoun(whole)) return it;
  if (isObjIntent(it) && it.value && (it.value.kind !== 'custom' || it.value.id)) return it;
  if (isSwitchIntent(it, whole)) return it; // names one of the kinds, or one of theirs
  if (R('\\b' + WHO + '(?:s|ing)? me\\b').test(whole)) return it; // "only approach me after 4 pm" speaks to the coach
  if (it.setting === 'tone' && /\b(?:feedback|tone)\b/.test(whole)) return it; // "give me more constructive feedback"
  if (expecting && expecting === it.setting) return it;
  if (it.setting === 'pause' && it.value === C.addDays(ctx.today, 1)) return it;
  const first = String(it.say || '').split(/(?<=\.)\s+/)[0] || 'Change that?';
  const say = it.setting === 'pause' && C.isDay(it.value) ? 'No practice offers until ' + C.dayWords(it.value) + '?' : first.replace(/\.$/, '?');
  return { ...it, confirm: true, say };
}

// ---- the gate ---------------------------------------------------------------------------------
function inCardWindow({ recentCoachCardAt, now }) {
  const at = Number(recentCoachCardAt), t = C.nowMs(now);
  return Number.isFinite(at) && at > 0 && t - at >= 0 && t - at <= CARD_WINDOW_MS;
}
// gate(text, { recentCoachCardAt, cardUp, now, tz, objectives }) -> bool
// objectives: skills.speaking.objectives, so "pause robotics" counts when Robotics is one of theirs.
// True when the sentence names practice or coaching and fits a coach pattern (or names the coach so
// plainly that only the model can read it), or when a coach card was sent in the last two minutes
// (recentCoachCardAt, the asking window) and the sentence fits a coach pattern.
// cardUp: true while any coach card is on screen, the last card of a finished practice included,
// however long ago it was sent. With the asking window closed, a card on screen lets through one
// thing only: a criticism of the coach ("your feedback is too harsh", "you misheard me", "that was
// useless"), so it is never logged as an ordinary ask. Nothing else passes on cardUp alone: not
// "cancel", "not today", "don't remind me until Friday" or "make it 5 minutes".
// Never for another feature's ask.
function gate(text, opts = {}) {
  const t = clean(text);
  if (!t || t.length > 300) return false;
  if (isOther(t)) return false;
  const now = opts.now != null ? opts.now : 0;
  const objs = Array.isArray(opts.objectives) ? opts.objectives : null;
  const strict = parse(text, { now, tz: opts.tz, loose: false, objectives: objs });
  const matched = strict.kind !== 'unsure' && strict.kind !== 'unsupported';
  if (matched && (coachNoun(t) || isObjIntent(strict) || isSwitchIntent(strict, t))) return true; // a kind by name, or one of their objectives
  if (strict.kind === 'unsupported' && !talkAbout(t) && (coachNounPlain(t) || (coachNoun(t) && DIRECTIVE.test(t)))) return true; // said honestly
  if (strong(t)) return true;
  if (coachNounPlain(t) && DIRECTIVE.test(t) && !talkAbout(t)) return true; // fits no pattern: the model call reads it, confirmed
  if (inCardWindow({ recentCoachCardAt: opts.recentCoachCardAt, now })) return parse(text, { now, tz: opts.tz, loose: true, objectives: objs }).kind !== 'unsure';
  if (opts.cardUp === true) return parse(text, { now, tz: opts.tz, loose: true, objectives: objs }).kind === 'criticism';
  return false;
}

// ---- the one model call -----------------------------------------------------------------------
const SYSTEM = [
  'You read one sentence a person said to the speaking-practice coach in a desktop app.',
  'Decide whether it asks to change one coach setting. Reply with JSON only, no other text, in this form:',
  '{"setting":"...","value":...,"temp":false,"until":{"weekday":null,"days":null}}',
  'Settings and values:',
  'minutes: 1, 3, 5 or 10 (session length).',
  'focus: "point" (one clear point), "shorter" (say it shorter), "steady" (steady delivery), "story" (storytelling).',
  'topic: what the exercises are about, a few words copied from the sentence, or null for no topic.',
  'pause: no offers for a while. value null; put when offers come back in until (weekday name, or days from today).',
  'resume: offers back on. value true.',
  'window: {"from":"HH:MM" or null,"to":"HH:MM" or null}, 24 hour clock, when offers may come. null means any time.',
  'frequency: "less" (one offer a day), "more" (two a day), "ask_only" (only when the person asks), "more_than_one" (practice more than once a day).',
  'cues: {"work":bool,"drift":bool,"morning":bool}, only the ones named. work is after a long stretch at the computer, drift is when a feed opens, morning is the morning greeting.',
  'tone: "gentle", "plain" or "direct" feedback.',
  'goal: what the person wants to get better at, copied from the sentence.',
  'coach_on, coach_off: value true.',
  'objective_add: the person wants to work on one more thing. value: that thing, a few words copied from the sentence.',
  'objective_primary: make one thing the main one. value: that thing, copied from the sentence.',
  'objective_pause: stop practising one thing for a while. value: that thing; put when it comes back in until, or leave until empty for "for now".',
  'objective_resume: bring one paused thing back. value: that thing.',
  'objective_remove: stop working on one thing for good. value: that thing.',
  'voice: true to say the practice out loud, false to only show it on the card.',
  'caption: true to show the words heard during practice, false to hide them.',
  'temp is true only when the sentence says the change is for a while; then fill until.',
  'If it complains about the coach, its feedback, its exercises or its timing without asking for one setting, reply {"setting":"criticism"}.',
  'If it is about the coach but asks for something that is not one of these settings, reply {"setting":"unsupported"}.',
  'Reply {"setting":"none"} only when the sentence is not about the coach at all.',
  'Never invent a value the sentence does not say.',
].join('\n');
const FORM = { setting: ['minutes', 'focus', 'topic', 'pause', 'resume', 'window', 'frequency', 'cues', 'tone', 'goal', 'coach_on', 'coach_off', 'objective_add', 'objective_primary', 'objective_pause', 'objective_resume', 'objective_remove', 'voice', 'caption', 'criticism', 'unsupported', 'none'], value: 'see system', temp: 'boolean', until: { weekday: 'monday..sunday or null', days: 'number or null' } };
// The request holds that one sentence and nothing else: no memory, no diary, no screen, no date.
function modelRequest(text) {
  return { system: SYSTEM, user: String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, 300), form: FORM, maxTokens: 120, temperature: 0 };
}
function readJson(raw) {
  if (raw && typeof raw === 'object') return raw;
  const s = String(raw || '');
  const a = s.indexOf('{'), b = s.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(s.slice(a, b + 1)); } catch { return null; }
}
const HHMM = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
function sharesWords(value, text) {
  if (!text) return true;
  const have = new Set(clean(text).split(' '));
  const want = clean(value).split(' ').filter((w) => w.length >= 3);
  if (!want.length) return false;
  return want.filter((w) => have.has(w)).length >= Math.ceil(want.length / 2);
}
// -> a change intent with confirm: true; or { kind: 'criticism', about: 'other', ... } when the model
// says the sentence complains about the coach; or { kind: 'cant', say: CANT } when it is about the
// coach but asks for no setting; or null, which only means "not about the coach at all" (none, or a
// reply that does not fit the form). text (optional) is the sentence, to check that a goal or topic
// really is the person's words. The date for until is worked out here, not by the model.
function fromModel(raw, { now = 0, tz, text = null } = {}) {
  const j = readJson(raw);
  if (!j || typeof j.setting !== 'string') return null;
  if (j.setting === 'criticism') return otherCriticism();
  if (j.setting === 'unsupported') return { kind: 'cant', say: CANT };
  const today = C.localDay(now, tz);
  const s = j.setting, v = j.value;
  let until = null;
  if (j.until && typeof j.until === 'object') {
    const wd = typeof j.until.weekday === 'string' ? DAYNAMES[j.until.weekday.toLowerCase()] : undefined;
    const days = Number(j.until.days);
    if (wd != null) until = nextWeekday(today, wd);
    else if (Number.isInteger(days) && days >= 1 && days <= MAX_PAUSE_DAYS) until = C.addDays(today, days);
  }
  const temp = j.temp === true;
  if (temp && !until && s !== 'pause' && s !== 'objective_pause') return null;
  const ok = (setting, value, say) => intent(setting, value, { temp: setting === 'pause' ? true : temp, until: setting === 'pause' ? until : temp ? until : null, confirm: true, say });
  switch (s) {
    case 'minutes': { const n = Number(v); return LENGTHS.includes(n) ? ok('minutes', n, SAYLEN[n] + ' sessions from now on?') : null; }
    case 'focus': return FOCI.includes(v) ? ok('focus', v, 'Work on ' + FOCUS_SAY[v] + ' next?') : null;
    case 'tone': return TONES.includes(v) ? ok('tone', v, TONE_SAY[v].replace(' from now on.', '?')) : null;
    case 'topic': {
      if (v === null) return ok('topic', null, 'Go back to topics from your goal?');
      const w = typeof v === 'string' ? words(noReason(v)) : '';
      if (!w || !sharesWords(w, text)) return null;
      return ok('topic', w, 'Make the exercises about ' + yours(w) + '?');
    }
    case 'goal': {
      const w = typeof v === 'string' ? words(noReason(v), 120) : '';
      if (!w || !sharesWords(w, text)) return null;
      return ok('goal', w, 'Make your goal: ' + yours(w) + '?');
    }
    case 'pause': return until ? ok('pause', until, 'Pause practice offers until ' + C.dayWords(until) + '?') : null;
    case 'resume': return ok('resume', true, 'Turn practice offers back on?');
    case 'window': {
      if (v === null) return ok('window', null, 'Offer practice any time?');
      if (!v || typeof v !== 'object') return null;
      const from = v.from == null ? null : String(v.from), to = v.to == null ? null : String(v.to);
      if ((from && !HHMM.test(from)) || (to && !HHMM.test(to)) || (!from && !to) || (from && to && to <= from)) return null;
      return ok('window', { from, to }, 'Practice offers only ' + C.windowWords({ from, to }) + '?');
    }
    case 'frequency': return ['less', 'more', 'ask_only', 'more_than_one'].includes(v) ? ok('frequency', v, { less: 'One offer a day at most?', more: 'Up to two offers a day?', ask_only: 'Only when you ask?', more_than_one: 'Let you practise more than once a day?' }[v]) : null;
    case 'cues': {
      if (!v || typeof v !== 'object') return null;
      const out = {}; for (const k of CUES) if (typeof v[k] === 'boolean') out[k] = v[k];
      if (!Object.keys(out).length || Object.keys(v).some((k) => !CUES.includes(k))) return null;
      return ok('cues', out, 'Change when I offer practice?');
    }
    case 'objective_add': case 'objective_primary': case 'objective_pause': case 'objective_resume': case 'objective_remove': {
      if (typeof v !== 'string' || !words(v)) return null;
      const k = kindOf(noReason(v), { raw: text || v });
      if (!k) return null;
      if (k.kind === 'custom' && !sharesWords(k.text, text)) return null;
      // A language, read by the model: the same honest line, and nothing is added.
      if (k.kind === 'custom' && (s === 'objective_add' || s === 'objective_primary') && R("^(?:(?:my|some|a|a new|another|a foreign|a second) )?(?:" + LANGS + "|(?:foreign |second |new )?languages?)(?: (?:practi[cs]e|lessons?|learning|speaking|skills?))?$").test(String(k.label).toLowerCase())) return { kind: 'unsupported', say: LANGUAGE_SOON };
      const r = { id: null, kind: k.kind, label: k.label };
      if (s === 'objective_pause') {
        const day = until && until > today ? until : null;
        return intent('objective_pause', r, { temp: !!day, until: day, confirm: true, say: 'Pause ' + r.label + (day ? ' until ' + C.dayWords(day) : ' for now') + '?' });
      }
      const ask = { objective_add: 'Add ' + r.label + ' as something to practise?', objective_primary: 'Make ' + r.label + ' your main objective?', objective_resume: 'Bring back ' + r.label + '?', objective_remove: 'Stop working on ' + r.label + '? Its sessions stay in My growth.' }[s];
      return intent(s, r, { confirm: true, say: ask });
    }
    case 'voice': return typeof v === 'boolean' ? ok('voice', v, v ? 'Say the practice out loud?' : 'Only show the practice, without speaking?') : null;
    case 'caption': return typeof v === 'boolean' ? ok('caption', v, v ? 'Show the words I hear during practice?' : 'Hide the words I hear during practice?') : null;
    case 'coach_on': return ok('coach_on', true, 'Turn on speaking practice?');
    case 'coach_off': return ok('coach_off', true, 'Turn speaking practice off? Your history stays in My growth.');
    default: return null;
  }
}

// ---- applying ---------------------------------------------------------------------------------
const DEFAULT_PREFS = () => ({ minutes: 3, cues: { work: true, drift: true, morning: true }, maxPerDay: 2, moreThanOne: false, window: null, pauseUntil: null, tone: 'plain', voice: true, caption: true });
// In a v2 file (skills.speaking.objectives) focus and topic belong to the main objective; there is no goal.
const isV2 = (draft) => !!(draft && draft.skills && draft.skills.speaking && Array.isArray(draft.skills.speaking.objectives));
function mainObjective(draft) { const live = draft.skills.speaking.objectives.filter((o) => o && o.status !== 'removed'); return live.find((o) => o.primary) || live.find((o) => o.status === 'active') || null; }
function speaking(draft) {
  if (!draft.skills || typeof draft.skills !== 'object') draft.skills = {};
  if (!draft.skills.speaking) draft.skills.speaking = { on: false, since: null, goal: null, focus: 'point', topic: null, level: { point: 1, shorter: 1, steady: 1, story: 1 }, baseline: null, prefs: DEFAULT_PREFS() };
  const sp = draft.skills.speaking;
  if (!sp.prefs) sp.prefs = DEFAULT_PREFS();
  if (!sp.prefs.cues) sp.prefs.cues = { work: true, drift: true, morning: true };
  return sp;
}
const same = (a, b) => JSON.stringify(a == null ? null : a) === JSON.stringify(b == null ? null : b);
// What is stored for a kind, as written into from/to.
function getValue(draft, kind) {
  const sp = speaking(draft), p = sp.prefs;
  switch (kind) {
    case 'minutes': return p.minutes;
    case 'focus': if (isV2(draft)) { const o = mainObjective(draft); return o ? o.focus || null : null; } return sp.focus;
    case 'topic': if (isV2(draft)) { const o = mainObjective(draft); return o && o.topic != null ? o.topic : null; } return sp.topic == null ? null : sp.topic;
    case 'goal': if (isV2(draft)) return null; return sp.goal && sp.goal.text != null ? sp.goal.text : null;
    case 'voice': return p.voice !== false;
    case 'caption': return p.caption !== false;
    case 'pause': case 'resume': return p.pauseUntil || null;
    case 'window': return p.window ? { from: p.window.from || null, to: p.window.to || null } : null;
    case 'frequency': return { maxPerDay: p.maxPerDay, moreThanOne: !!p.moreThanOne };
    case 'cues': return { work: !!p.cues.work, drift: !!p.cues.drift, morning: !!p.cues.morning };
    case 'tone': return p.tone;
    case 'coach_on': case 'coach_off': return !!sp.on;
    case 'tips': return !(draft.discovery && draft.discovery.tipsOff);
    default: return undefined;
  }
}
function setValue(draft, kind, v, at) {
  const sp = speaking(draft), p = sp.prefs;
  switch (kind) {
    case 'minutes': p.minutes = v; break;
    case 'focus': if (isV2(draft)) { const o = mainObjective(draft); if (o) o.focus = v; break; } sp.focus = v; break;
    case 'topic': if (isV2(draft)) { const o = mainObjective(draft); if (o) o.topic = v == null || v === 'removed' ? null : v; break; } sp.topic = v == null || v === 'removed' ? null : v; break;
    case 'goal': if (isV2(draft)) break; sp.goal = v == null || v === 'removed' ? null : { text: v, at }; break;
    case 'voice': p.voice = !!v; break;
    case 'caption': p.caption = !!v; break;
    case 'pause': case 'resume': p.pauseUntil = v || null; break;
    case 'window': p.window = v ? { from: v.from || null, to: v.to || null } : null; break;
    case 'frequency': p.maxPerDay = v.maxPerDay === 1 ? 1 : 2; p.moreThanOne = !!v.moreThanOne; break;
    case 'cues': p.cues = { work: !!v.work, drift: !!v.drift, morning: !!v.morning }; break;
    case 'tone': p.tone = v; break;
    case 'coach_on': case 'coach_off': sp.on = !!v; if (v && !sp.since) sp.since = at; break;
    case 'tips': if (!draft.discovery || typeof draft.discovery !== 'object') draft.discovery = { tipsOff: false, caps: {} }; if (!draft.discovery.caps) draft.discovery.caps = {}; draft.discovery.tipsOff = !v; break;
    default: break;
  }
}
const FAMILY = { pause: ['pause', 'resume'], resume: ['pause', 'resume'], coach_on: ['coach_on', 'coach_off'], coach_off: ['coach_on', 'coach_off'] };
const family = (k) => FAMILY[k] || [k];
function settle(draft, kind) { for (const l of draft.changes || []) if (family(kind).includes(l.kind) && l.active) l.active = false; }
const CAP_FOR = { minutes: 'coach_length', pause: 'coach_pause', resume: 'coach_pause', window: 'coach_window', frequency: 'coach_frequency', cues: 'coach_cues', focus: 'coach_focus', topic: 'coach_topic', tone: 'coach_tone', voice: 'coach_voice', caption: 'coach_voice' };
function doneSay(kind, to, ctx) {
  switch (kind) {
    case 'minutes': return SAYLEN[to] + ' sessions from now on.';
    case 'focus': return "We'll work on " + FOCUS_SAY[to] + ' next.';
    case 'topic': return to ? 'Exercises will be about ' + yours(to) + '.' : 'Exercises come from your goal again.';
    case 'goal': return to ? 'Your goal is now: ' + yours(to) + '.' : 'Your goal is cleared.';
    case 'pause': return pauseSay(to, ctx.today);
    case 'resume': return 'Practice offers are back on.';
    case 'window': return 'Practice offers ' + (to ? 'only ' + C.windowWords(to) : 'any time') + (ctx.until ? ' until ' + C.dayWords(ctx.until) : ' from now on') + '.';
    case 'frequency': return to.maxPerDay === 1 && !to.moreThanOne ? 'One offer a day at most' + (ctx.until ? ' until ' + C.dayWords(ctx.until) : ' from now on') + '.' : to.moreThanOne ? 'You can practise more than once a day now.' : 'Up to two offers a day from now on.';
    case 'cues': return Object.values(to).every((x) => !x) ? 'I\'ll only coach you when you ask. Say "let\'s practise" any time.' : 'Practice is offered ' + C.valueWords('cues', to) + ' from now on.';
    case 'tone': return TONE_SAY[to];
    case 'coach_on': return 'Speaking practice is on.';
    case 'coach_off': return 'Speaking practice is off. Your history stays in My growth.';
    case 'tips': return to ? 'Tips are back on.' : 'No more tips. You can turn them back on in My growth.';
    case 'voice': return to ? 'I will say the practice out loud, and show it too.' : 'I will only show the practice on the card, without speaking.';
    case 'caption': return to ? 'I will show the last few words I hear.' : 'I will hide the words I hear. The level and the count stay.';
    default: return 'Done.';
  }
}
// Changes the preference and writes the change line in the same draft. by: 'you' (said or typed by
// the person, model-read ones included once they confirmed) or 'nus_accepted' (an offer they tapped).
// -> { change, say, undoId }. change is null when nothing changed.
function apply(draft, it, { now = 0, by = 'you', tz } = {}) {
  if (!draft || !it || it.kind !== 'change') throw new Error('prefs.apply: not a change');
  const at = C.nowMs(now), today = C.localDay(at, tz);
  const sp = speaking(draft), p = sp.prefs;
  if (isObjSetting(it.setting)) {
    const r = applyObjective(draft, it, { at, today, by });
    if (r.change && (it.setting === 'objective_add' || it.setting === 'objective_primary')) discovery.mark(draft, 'coach_objectives', 'used', at);
    return r;
  }
  if (it.setting === 'goal' && isV2(draft)) {
    if (it.value == null) return { change: null, say: 'Say which objective to stop, for example "stop working on pitching".', undoId: null };
    const k = kindOf(String(it.value)); if (!k) throw new Error('prefs.apply: bad goal');
    return applyObjective(draft, { setting: 'objective_primary', value: { id: null, kind: k.kind, label: k.label } }, { at, today, by });
  }
  if ((it.setting === 'focus' || it.setting === 'topic') && isV2(draft) && !mainObjective(draft)) return { change: null, say: 'Add something to practise first. For example, say "I want to get better at pitching".', undoId: null };
  let kind = it.setting, to;
  switch (it.setting) {
    case 'minutes': {
      const n = Number(it.value);
      if (it.value !== 'down' && it.value !== 'up' && !(Number.isFinite(n) && n > 0)) throw new Error('prefs.apply: bad minutes');
      const v = it.value === 'down' || it.value === 'up' ? step(p.minutes, it.value) : snap(n);
      if (!LENGTHS.includes(v)) throw new Error('prefs.apply: bad minutes');
      to = v; break;
    }
    case 'focus': if (!FOCI.includes(it.value)) throw new Error('prefs.apply: bad focus'); to = it.value; break;
    case 'tone': if (!TONES.includes(it.value)) throw new Error('prefs.apply: bad tone'); to = it.value; break;
    case 'topic': to = it.value == null ? null : words(it.value, 80) || null; break;
    case 'goal': to = it.value == null ? null : words(it.value, 120) || null; break;
    case 'pause':
      if (!C.isDay(it.value) || it.value <= today) return { change: null, say: 'That day has already come, so nothing is paused.', undoId: null };
      to = it.value; break;
    case 'resume': if (!p.pauseUntil) return { change: null, say: 'Practice offers are already on.', undoId: null }; to = null; break;
    case 'window': {
      const v = it.value;
      if (v != null && (typeof v !== 'object' || (v.from && !HHMM.test(v.from)) || (v.to && !HHMM.test(v.to)))) throw new Error('prefs.apply: bad window');
      to = v && (v.from || v.to) ? { from: v.from || null, to: v.to || null } : null; break;
    }
    case 'frequency': {
      if (it.value === 'ask_only') { kind = 'cues'; to = { work: false, drift: false, morning: false }; break; }
      const cur = getValue(draft, 'frequency');
      if (it.value === 'less') to = { maxPerDay: 1, moreThanOne: cur.moreThanOne };
      else if (it.value === 'more') to = { maxPerDay: 2, moreThanOne: cur.moreThanOne };
      else if (it.value === 'more_than_one') to = { maxPerDay: cur.maxPerDay, moreThanOne: true };
      else if (it.value === 'one_a_day') to = { maxPerDay: cur.maxPerDay, moreThanOne: false };
      else throw new Error('prefs.apply: bad frequency');
      break;
    }
    case 'cues': {
      if (!it.value || typeof it.value !== 'object') throw new Error('prefs.apply: bad cues');
      to = { ...getValue(draft, 'cues') }; for (const k of CUES) if (typeof it.value[k] === 'boolean') to[k] = it.value[k];
      break;
    }
    case 'coach_on': to = true; break;
    case 'coach_off': to = false; break;
    case 'tips': to = it.value !== false; break;
    case 'voice': case 'caption': to = it.value !== false; break;
    default: throw new Error('prefs.apply: unknown setting');
  }
  const from = getValue(draft, kind);
  const temp = kind === 'pause' ? true : !!(it.temp && C.isDay(it.until) && it.until > today);
  const until = kind === 'pause' ? to : temp ? it.until : null;
  if (same(from, to) && !(kind === 'pause' && temp)) return { change: null, say: sameSay(kind, to), undoId: null };
  setValue(draft, kind, to, at);
  settle(draft, kind);
  const change = C.add(draft, { at, day: today, kind, from, to, by: by === 'nus_accepted' ? 'nus_accepted' : 'you', temp, until, active: true });
  // Deleting the goal or topic (set to none) blanks every line of that kind, earlier values included.
  // Editing it to new words keeps the old words in the history.
  if ((kind === 'goal' || kind === 'topic') && to == null && from != null) C.scrubKind(draft, [kind]);
  if (CAP_FOR[kind] || (kind === 'cues' && it.value === 'ask_only')) discovery.mark(draft, CAP_FOR[it.setting] || CAP_FOR[kind], 'used', at);
  return { change, say: doneSay(kind, to, { today, until: temp && kind !== 'pause' ? until : null }), undoId: change.id };
}
function sameSay(kind, to) {
  switch (kind) {
    case 'minutes': return 'Sessions are already ' + to + ' minute' + (to === 1 ? '' : 's') + '.';
    case 'tone': return 'The feedback is already ' + to + '.';
    case 'focus': return "That's already the focus.";
    case 'coach_on': return 'Speaking practice is already on.';
    case 'coach_off': return 'Speaking practice is already off.';
    case 'tips': return to ? 'Tips are already on.' : 'Tips are already off.';
    case 'voice': return to ? 'Practice is already spoken out loud.' : 'Practice is already shown only.';
    case 'caption': return to ? 'The words I hear are already shown.' : 'The words I hear are already hidden.';
    default: return 'That is already how it is.';
  }
}

// ---- objectives: apply, undo, expire (round 2) -------------------------------------------------
// Written straight into the v2 draft (INTERFACES-V2 section 3): skills.speaking.objectives[]. A line's
// from and to hold a snapshot of the objective: { id, kind, label, text, status, pausedUntil, primary }.
// objective_primary holds the old and new main one; objective_removed's `to` also names the objective
// that became the main one because of it (newPrimary).
const MAX_OBJECTIVES = 8;
const OBJ_SETTINGS = ['objective_add', 'objective_primary', 'objective_pause', 'objective_resume', 'objective_remove', 'objective_edit'];
const isObjSetting = (s) => OBJ_SETTINGS.includes(s);
function objectives(draft) {
  const sp = speaking(draft);
  if (!Array.isArray(sp.objectives)) sp.objectives = [];
  return sp.objectives;
}
const liveObjectives = (draft) => objectives(draft).filter((o) => o.status !== 'removed');
const snapOf = (o) => (o ? { id: o.id, kind: o.kind, label: objLabel(o), text: o.text == null ? null : o.text, status: o.status, pausedUntil: o.pausedUntil || null, primary: !!o.primary } : null);
function newObjective(draft, k, at) {
  const list = objectives(draft);
  const ids = new Set(list.map((o) => o.id));
  let n = list.length, id;
  do { id = 'o' + Number(at).toString(36) + '-' + n++; } while (ids.has(id));
  const o = { id, kind: KINDS_V2.includes(k.kind) ? k.kind : 'custom', text: k.kind === 'custom' ? String(k.label || k.text || '').slice(0, 80) : KIND_LABEL[k.kind],
    status: 'active', pausedUntil: null, primary: false, since: at, focus: 'point', topic: null, level: { point: 1, shorter: 1, steady: 1, story: 1 }, baseline: null };
  list.push(o);
  return o;
}
function settleObj(draft, kinds, id) {
  for (const l of draft.changes || []) if (l.active && kinds.includes(l.kind) && (l.objective === id || (l.to && l.to.id === id) || (l.from && l.from.id === id))) l.active = false;
}
function objLine(draft, kind, from, to, { at, today, by = 'you', temp = false, until = null }) {
  return C.add(draft, { at, day: today, kind, from, to, by: by === 'nus_accepted' ? 'nus_accepted' : by === 'expiry' ? 'expiry' : 'you', temp, until, active: true });
}
const OBJ_SAY_MISSING = (label) => (label ? 'I could not find ' + label + ' in your objectives.' : 'I could not find that objective.');
function applyObjective(draft, it, { at, today, by }) {
  const list = objectives(draft);
  const ref = it.value || {};
  const o = findObjective(list, ref);
  const label = ref.label || (o && objLabel(o)) || '';
  const done = (change, say) => ({ change, say, undoId: change ? change.id : null });
  switch (it.setting) {
    case 'objective_add': {
      if (o) return done(null, o.status === 'paused' ? objLabel(o) + ' is already one of your objectives. It is paused; say "resume ' + objLabel(o).toLowerCase() + '".' : objLabel(o) + ' is already one of your objectives.');
      if (!ref.kind || (ref.kind === 'custom' && !String(ref.label || ref.text || '').trim())) throw new Error('prefs.apply: bad objective');
      if (liveObjectives(draft).length >= MAX_OBJECTIVES) return done(null, 'You have 8 objectives, the most I keep. Remove one first.');
      const first = !liveObjectives(draft).some((x) => x.primary);
      const n = newObjective(draft, { kind: ref.kind, label: noReason(ref.label || ref.text) }, at);
      if (first) n.primary = true;
      const change = objLine(draft, 'objective_added', null, snapOf(n), { at, today, by });
      return done(change, 'Added ' + objLabel(n) + '.' + (n.primary ? ' It is your main objective.' : ''));
    }
    case 'objective_primary': {
      let target = o;
      if (!target) {
        if (!ref.kind) return done(null, OBJ_SAY_MISSING(label));
        const r = applyObjective(draft, { setting: 'objective_add', value: ref }, { at, today, by });
        target = findObjective(list, ref);
        if (!target) return r;
      }
      if (target.primary) return done(null, objLabel(target) + ' is already your main objective.');
      const old = list.find((x) => x.primary && x.status !== 'removed') || null;
      const from = old ? snapOf(old) : null;
      for (const x of list) x.primary = false;
      target.primary = true;
      settleObj(draft, ['objective_primary'], from ? from.id : target.id);
      const change = objLine(draft, 'objective_primary', from, snapOf(target), { at, today, by });
      return done(change, 'Your main objective is now ' + objLabel(target) + '.' + (target.status === 'paused' ? ' It is paused; say "resume ' + objLabel(target).toLowerCase() + '" to practise it.' : ''));
    }
    case 'objective_pause': {
      if (!o) return done(null, OBJ_SAY_MISSING(label));
      const until = it.temp && C.isDay(it.until) && it.until > today ? it.until : null;
      if (o.status === 'paused' && (o.pausedUntil || null) === until) return done(null, objLabel(o) + ' is already paused.');
      const from = snapOf(o);
      o.status = 'paused'; o.pausedUntil = until;
      settleObj(draft, ['objective_paused', 'objective_resumed'], o.id);
      const change = objLine(draft, 'objective_paused', from, snapOf(o), { at, today, by, temp: !!until, until });
      return done(change, objLabel(o) + ' is paused' + (until ? '. It comes back on ' + C.dayWords(until) + '.' : '. Say "resume ' + objLabel(o).toLowerCase() + '" to bring it back.'));
    }
    case 'objective_resume': {
      if (!o) return done(null, OBJ_SAY_MISSING(label));
      if (o.status !== 'paused') return done(null, objLabel(o) + ' is not paused.');
      const from = snapOf(o);
      o.status = 'active'; o.pausedUntil = null;
      settleObj(draft, ['objective_paused', 'objective_resumed'], o.id);
      const change = objLine(draft, 'objective_resumed', from, snapOf(o), { at, today, by });
      return done(change, objLabel(o) + ' is back.');
    }
    case 'objective_remove': {
      if (!o) return done(null, OBJ_SAY_MISSING(label));
      const from = snapOf(o);
      const wasPrimary = !!o.primary;
      o.status = 'removed'; o.primary = false; o.pausedUntil = null;
      let next = null;
      if (wasPrimary) {
        next = liveObjectives(draft).find((x) => x.status === 'active') || liveObjectives(draft)[0] || null;
        if (next) next.primary = true;
      }
      // The person's own words for it go from the objective and from every line about it.
      blankObjectiveWords(draft, o);
      const to = { ...snapOf(o), newPrimary: next ? next.id : null };
      settleObj(draft, OBJ_KINDS, o.id);
      const change = objLine(draft, 'objective_removed', { ...from, text: o.kind === 'custom' ? 'removed' : from.text, label: o.kind === 'custom' ? 'removed' : from.label }, to, { at, today, by });
      return done(change, 'Removed ' + from.label + '. Its sessions stay in My growth.' + (next ? ' Your main objective is now ' + objLabel(next) + '.' : liveObjectives(draft).length ? '' : ' Add something new to practise when you like.'));
    }
    case 'objective_edit': {
      if (!o) return done(null, OBJ_SAY_MISSING(label));
      const text = words(noReason(it.text != null ? it.text : ref.text), 80);
      if (!text) throw new Error('prefs.apply: bad objective text');
      if (text === o.text) return done(null, 'That is already its name.');
      const from = snapOf(o);
      o.text = text;
      const change = objLine(draft, 'objective_edited', from, snapOf(o), { at, today, by });
      return done(change, 'Renamed to ' + text + '.');
    }
    default: throw new Error('prefs.apply: unknown setting');
  }
}
const OBJ_KINDS = ['objective_added', 'objective_removed', 'objective_paused', 'objective_resumed', 'objective_primary', 'objective_edited'];
// Removing an objective takes the person's words for it out of the objective and out of every line
// about it (an edit before kept them; deleting does not). A kind's own label is not personal.
function blankObjectiveWords(draft, o) {
  const custom = o.kind === 'custom';
  if (custom) o.text = 'removed';
  for (const l of draft.changes || []) for (const f of ['from', 'to']) {
    const v = l[f];
    if (!v || typeof v !== 'object' || v.id !== o.id) continue;
    if (custom || (v.text && v.text !== KIND_LABEL[o.kind])) v.text = 'removed';
    if (custom) v.label = 'removed';
  }
}
// Puts an objective back as a snapshot says (undo). -> false when the words were removed.
function restoreObjective(draft, snap, { at, wipe = false }) {
  const list = objectives(draft);
  let o = list.find((x) => x.id === snap.id);
  if (wipe) { if (o) { const i = list.indexOf(o); list.splice(i, 1); } return true; }
  if (!o) return false;
  if (snap.kind === 'custom' && (snap.text === 'removed' || o.text === 'removed')) return false;
  if (o.text === 'removed' && snap.kind !== 'custom') o.text = KIND_LABEL[o.kind];
  if (snap.text != null && snap.text !== 'removed') o.text = snap.text;
  o.status = snap.status; o.pausedUntil = snap.pausedUntil || null;
  if (snap.primary) { for (const x of list) x.primary = false; o.primary = true; } else o.primary = false;
  void at;
  return true;
}
const OBJ_INVERSE = { objective_added: 'objective_removed', objective_removed: 'objective_added', objective_paused: 'objective_resumed', objective_resumed: 'objective_paused', objective_primary: 'objective_primary', objective_edited: 'objective_edited' };
function undoObjective(draft, i, line, at, today) {
  const list = objectives(draft);
  const recent = at - line.at <= UNDO_MS && line.by !== 'expiry';
  const asSnap = (v) => (v && typeof v === 'object' ? v : null);
  const id = (asSnap(line.to) && line.to.id) || (asSnap(line.from) && line.from.id) || line.objective;
  const o = list.find((x) => x.id === id);
  if (!o && line.kind !== 'objective_primary') return { change: null, removed: false, say: 'That objective is not there any more.' };
  const before = o ? snapOf(o) : null;
  // Lines from the page in an earlier build wrote plain names instead of
  // copies: rebuild what the change started from out of the objective as it is.
  let from = asSnap(line.from);
  const to = asSnap(line.to);
  if (!from && o && line.kind !== 'objective_added') {
    const plain = typeof line.from === 'string' && line.from !== 'removed' ? line.from : null;
    if (line.kind === 'objective_paused') from = { ...before, status: 'active', pausedUntil: null };
    else if (line.kind === 'objective_resumed') from = { ...before, status: 'paused', pausedUntil: null };
    else if (line.kind === 'objective_edited') from = { ...before, text: plain || before.text, label: o.kind === 'custom' ? (plain || before.label) : before.label };
    else if (line.kind === 'objective_removed') from = { ...before, status: 'active', text: o.kind === 'custom' ? (plain || 'removed') : before.text };
  }
  if (!from && line.kind === 'objective_primary' && typeof line.from === 'string') {
    const was = list.find((x) => x.status !== 'removed' && objLabel(x) === line.from);
    if (was) from = snapOf(was);
  }
  let ok = true;
  if (line.kind === 'objective_added') {
    const used = (draft.sessions || []).some((s) => s && s.objective === id);
    if (recent && !used) ok = restoreObjective(draft, { id }, { at, wipe: true });
    else { o.status = 'removed'; o.pausedUntil = null; if (o.primary) { o.primary = false; const nx = liveObjectives(draft).find((x) => x.status === 'active'); if (nx) nx.primary = true; } }
  } else if (line.kind === 'objective_primary') {
    const back = from && list.find((x) => x.id === from.id && x.status !== 'removed');
    for (const x of list) x.primary = false;
    if (back) back.primary = true;
  } else if (!from) {
    ok = false;
  } else if (line.kind === 'objective_removed') {
    ok = restoreObjective(draft, from, { at });
    if (ok && to && to.newPrimary) { const nx = list.find((x) => x.id === to.newPrimary); if (nx && nx.id !== id) nx.primary = false; }
  } else if (line.kind === 'objective_resumed') {
    const back = C.isDay(from.pausedUntil) && from.pausedUntil <= today ? { ...from, status: 'active', pausedUntil: null } : from;
    ok = restoreObjective(draft, back, { at });
  } else {
    ok = restoreObjective(draft, from, { at });
  }
  if (!ok) return { change: null, removed: false, say: 'The old words were removed, so I cannot put them back.' };
  const after = list.find((x) => x.id === id);
  const named = (v) => (v && typeof v.label === 'string' && v.label !== 'removed' ? v.label : '');
  const name = named(from) || named(to) || (typeof line.label === 'string' && line.label !== 'removed' ? line.label : '');
  if (recent) {
    draft.changes.splice(i, 1);
    return { change: null, removed: true, say: 'Undone.' };
  }
  line.active = false;
  const kind = OBJ_INVERSE[line.kind];
  const lineFrom = line.kind === 'objective_primary' ? to : before;
  const lineTo = line.kind === 'objective_primary' ? (from || null) : snapOf(after) || { ...before, status: 'removed' };
  const change = objLine(draft, kind, lineFrom, lineTo, { at, today, by: 'you' });
  return { change, removed: false, say: 'Changed back.' + (name ? ' ' + name + ' is as it was.' : '') };
}
// An objective paused until a day is back that day, with a line by expiry.
function expireObjectives(draft, at, today) {
  const out = [];
  const sp = draft.skills && draft.skills.speaking;
  if (!sp || !Array.isArray(sp.objectives)) return out;
  for (const o of sp.objectives) {
    if (o.status !== 'paused' || !C.isDay(o.pausedUntil) || o.pausedUntil > today) continue;
    const from = snapOf(o), day = o.pausedUntil;
    o.status = 'active'; o.pausedUntil = null;
    settleObj(draft, ['objective_paused', 'objective_resumed'], o.id);
    out.push(objLine(draft, 'objective_resumed', from, snapOf(o), { at, today: day, by: 'expiry' }));
  }
  return out;
}

const UNDOABLE = new Set(['minutes', 'focus', 'topic', 'goal', 'pause', 'resume', 'window', 'frequency', 'cues', 'tone', 'coach_on', 'coach_off', 'tips', 'voice', 'caption', ...OBJ_KINDS]);
// Undo within a minute removes the line; later, Change back writes a new line. -> { change, removed,
// say } or null when the line cannot be changed back.
function undo(draft, changeId, now = 0, { tz } = {}) {
  if (!draft || !Array.isArray(draft.changes)) return null;
  const i = draft.changes.findIndex((l) => l.id === changeId);
  if (i < 0) return null;
  const line = draft.changes[i];
  if (!UNDOABLE.has(line.kind)) return null;
  const at = C.nowMs(now), today = C.localDay(at, tz);
  if (!line.active) return { change: null, removed: false, say: 'That change is not in effect any more.' };
  if (OBJ_KINDS.includes(line.kind)) return undoObjective(draft, i, line, at, today);
  if ((line.kind === 'goal' || line.kind === 'topic') && line.from === 'removed') return { change: null, removed: false, say: 'The old words were removed, so I cannot put them back.' };
  let back = line.from;
  // A pause changed back to a pause whose day has passed is just "no pause".
  if ((line.kind === 'pause' || line.kind === 'resume') && back && back <= today) back = null;
  setValue(draft, line.kind, back, at);
  if (at - line.at <= UNDO_MS && line.by !== 'expiry') {
    draft.changes.splice(i, 1);
    // The line it had replaced is in effect again.
    for (let j = draft.changes.length - 1; j >= 0; j--) {
      const l = draft.changes[j];
      if (!family(line.kind).includes(l.kind)) continue;
      const stillValid = !(l.temp && C.isDay(l.until) && l.until <= today) && !(l.kind === 'pause' && (!getValue(draft, 'pause')));
      if (stillValid) l.active = true;
      break;
    }
    return { change: null, removed: true, say: 'Undone. ' + doneSay(line.kind === 'pause' && !back ? 'resume' : line.kind === 'resume' && back ? 'pause' : line.kind, back, { today }).replace(' from now on', '') };
  }
  line.active = false;
  let kind = line.kind;
  if (kind === 'pause') kind = back ? 'pause' : 'resume';
  else if (kind === 'resume') kind = back ? 'pause' : 'resume';
  else if (kind === 'coach_on') kind = 'coach_off';
  else if (kind === 'coach_off') kind = 'coach_on';
  settle(draft, kind);
  const change = C.add(draft, { at, day: today, kind, from: line.to, to: back, by: 'you', temp: kind === 'pause', until: kind === 'pause' ? back : null, active: true });
  return { change, removed: false, say: 'Changed back. ' + doneSay(kind, back, { today }) };
}

// A pause whose day has come is cleared and a resume line written (by: 'expiry', day: the pause's
// last day + 1, the day offers came back). A temporary change whose day has come goes back to what it
// was. Safe to call on every tick. -> the lines written.
function expire(draft, now = 0, { tz } = {}) {
  const out = [];
  if (!draft || !draft.skills || !draft.skills.speaking) return out;
  const at = C.nowMs(now), today = C.localDay(at, tz);
  const p = speaking(draft).prefs;
  if (C.isDay(p.pauseUntil) && p.pauseUntil <= today) {
    const from = p.pauseUntil;
    p.pauseUntil = null;
    settle(draft, 'pause');
    out.push(C.add(draft, { at, day: from, kind: 'resume', from, to: null, by: 'expiry', active: true }));
  } else if (p.pauseUntil != null && !C.isDay(p.pauseUntil)) p.pauseUntil = null;
  for (const l of (draft.changes || []).slice()) {
    if (!l.active || !l.temp || l.kind === 'pause' || OBJ_KINDS.includes(l.kind) || !C.isDay(l.until) || l.until > today) continue;
    const cur = getValue(draft, l.kind);
    l.active = false;
    if (same(cur, l.to)) {
      setValue(draft, l.kind, l.from, at);
      out.push(C.add(draft, { at, day: l.until, kind: l.kind, from: l.to, to: l.from, by: 'expiry', active: true }));
    }
  }
  out.push(...expireObjectives(draft, at, today));
  return out;
}

// "Forget my speaking goal" / "forget my practice topic": the value is cleared (one change line,
// its old words blanked) and every earlier line of that kind is blanked too. -> { change, scrubbed, say }
function forgetValue(draft, target, { now = 0, tz } = {}) {
  if (target !== 'goal' && target !== 'topic') throw new Error('prefs.forgetValue: goal or topic');
  const at = C.nowMs(now), today = C.localDay(at, tz);
  const from = getValue(draft, target);
  let change = null;
  if (isV2(draft) && target === 'topic') {
    // Several objectives: forgetting the topic forgets it on every one of them.
    const had = draft.skills.speaking.objectives.filter((o) => o && o.topic != null);
    if (had.length) {
      for (const o of had) o.topic = null;
      settle(draft, 'topic');
      change = C.add(draft, { at, day: today, kind: 'topic', from: 'removed', to: null, by: 'you', active: true });
    }
  } else if (from != null && !(isV2(draft) && target === 'goal')) {
    setValue(draft, target, null, at);
    settle(draft, target);
    change = C.add(draft, { at, day: today, kind: target, from, to: null, by: 'you', active: true });
  }
  const scrubbed = C.scrubKind(draft, [target]);
  return { change, scrubbed, say: target === 'goal' ? 'Your goal is forgotten.' : 'The practice topic is forgotten.' };
}

// The newest change the person can take back ("forget that preference").
function lastChange(state) {
  const rows = (state && state.changes) || [];
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].active && rows[i].by !== 'expiry' && UNDOABLE.has(rows[i].kind)) return rows[i];
  return null;
}

module.exports = { LANGUAGE_SOON, kindOf, KIND_LABEL, KINDS_V2, MAX_OBJECTIVES, gate, parse, modelRequest, fromModel, apply, undo, expire, lastChange, forgetValue, clean, parseTime, CANT, LENGTHS, FOCI, TONES, CARD_WINDOW_MS, SYSTEM };
