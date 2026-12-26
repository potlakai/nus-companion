'use strict';
// "What buttons do I press to insert a chart", "tell me how to make a graph with this data",
// "search this sheet for pens": an ask to be shown something in the app in front, told by code.
//
// From a real Mac (2026-12-25), five asks about one Excel sheet went five wrong ways: a web search
// ("can you search this excel sheet and tell me ..."), nothing at all, "still on the last one", a
// plain answer with no look at the screen, and the homework tutor ("make this excel worksheet work").
// These asks belong to the guide, which looks at the screen and shows the next step.
//
// howTo(text) -> 'app' (it names an app, a control or a spreadsheet), 'maybe' (it only asks how to
// make a thing such as a chart, which can also be a lesson's own question), or null.

const HOW = /\b(?:how (?:do|can|could|would|should|to|did|does)\b|how'd (?:i|you)\b|show me (?:how|where|which|what)|(?:tell|teach) me (?:how|where|which|what (?:to|buttons?|keys?|menus?|steps?))|walk me through|guide me|(?:what|which) (?:\w+ )?(?:buttons?|keys?|menus?|tabs?|steps?|options?|shortcuts?|formulas?|functions?)\b|where (?:do|can|should) i|what (?:do|should) i (?:click|press|do|type)|help me (?:make|insert|add|create|build|do|with|use|get|put|set|sort|fill|format)|(?:can|could) you help)/i;
// Things that are plainly an app or a part of one.
const APP = /\b(?:excel|spread ?sheets?|work ?books?|google sheets?|numbers app|(?:this|the|my|excel) sheet|cells?|pivot(?: ?tables?)?|formula bar|ribbon|tool ?bar|menu bar|drop ?down|check ?box|buttons?|click|press|shortcut|microsoft word|power ?point|keynote|google docs?|finder|safari|chrome|system settings|v ?lookup|x ?lookup|auto ?sum|conditional formatting|freeze panes?|merge (?:and|&) cent(?:er|re))\b/i;
// Things made in an app, and sometimes by hand on paper.
const MADE = /\b(?:(?:insert|make|create|add|build|draw|put in|turn .{1,30} into)\b.{0,40}\b(?:charts?|graphs?|diagrams?|tables?|columns?|rows?|histograms?|scatter ?plots?|trend ?lines?|headers?|footers?)|(?:sort|filter|sum|average|format) .{0,30}\b(?:columns?|rows?|data|table|list|numbers))\b/i;
// "Search this sheet for pens": the sheet in front, never the web.
const SEARCH_HERE = /\b(?:search|look (?:through|in|at)|go through|check|read|scan) (?:in |through )?(?:this|the|my) (?:excel |google )?(?:sheet|spread ?sheet|work ?book|work ?sheet|table|document|file|window)\b/i;
const EXCEL_WORK = /\bexcel (?:work ?)?sheet\b|\bexcel\b.{0,40}\b(?:chart|graph|table|formula|column|row|cell|sum|average|total)s?\b|\b(?:chart|graph|table|formula|column|row|cell|sum|average|total)s?\b.{0,40}\bexcel\b/i;
// Homework words with no app named: the tutor's.
const PROBLEM = /\b(?:problem|question|exercise|equation|integral|derivative|proof|theorem|homework|pset)\b/i;

function howTo(text) {
  const t = String(text || '').replace(/[’‘]/g, "'").trim();
  if (!t || t.length > 400) return null;
  const app = APP.test(t);
  if (SEARCH_HERE.test(t) && (app || /\b(?:sheet|work ?sheet|table)\b/i.test(t)) && !PROBLEM.test(t)) return 'app';
  if (!HOW.test(t)) return null;
  if (app || EXCEL_WORK.test(t)) return PROBLEM.test(t) && !/\bexcel|sheet|button|click|press\b/i.test(t) ? null : 'app';
  return MADE.test(t) && !PROBLEM.test(t) ? 'maybe' : null;
}

// Said while a step is pointed at: that step did not work out. The guide looks again and tries
// another way, and keeps the goal.
const STUCK = /^\s*(?:(?:ok|okay|um+|uh+|no|nope|well|but|hey|pip|wait|so)[\s,]+)*(?:i (?:can'?t|cannot|don'?t|do not|couldn'?t) (?:find|see|click|press|do) (?:it|that|this|the \w+|that \w+|anything|one)|i don'?t have (?:it|that|one|that \w+)|(?:it|that|this)(?:'s| is| was)? (?:not (?:there|working|it|right)|n't (?:there|working|it|right)|gr[ae]yed out|the wrong (?:one|thing|button|cell))|(?:it|that|this) (?:didn'?t|did not|doesn'?t|does not|isn'?t|won'?t) (?:work(?:ing)?|do anything|there|open|change anything|right)|(?:that'?s|it'?s) (?:not (?:there|it|right|working)|wrong|gr[ae]yed out)|nothing (?:happened|changed|happens)|there(?:'s| is) no (?:such )?[\w ]{1,30}|where is (?:it|that)|try (?:another|a different|something else)(?: way)?|(?:is there )?another way|what now|now what)(?: (?:here|there|anywhere|though|on (?:my|the) screen))?[\s.!?]*$/i;
function stuckWords(text) { return STUCK.test(String(text || '').replace(/[’‘]/g, "'")); }

module.exports = { howTo, stuckWords };
