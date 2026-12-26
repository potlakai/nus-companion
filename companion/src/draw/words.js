// "Draw the SN2 mechanism", "graph y = x^2 - 1", "show me an example of integration by
// parts": asks for a drawing or a worked example, told by code so they start at once.
'use strict';
const { howTo } = require('../guide/how-to');

const LEAD = '^\\s*(?:(?:hey|hi|ok|okay|so|um+|uh+|please|pip|just click|just|now|well|alright|and|can you|could you|would you|will you|can i (?:see|get|have)|i want you to|i want to see|i want|i\'d like(?: to see)?|i need(?: to see)?|let\'s(?: see)?|go ahead and)[\\s,]+)*';
const re = (body) => new RegExp(LEAD + '(?:' + body + ')', 'i');

const DRAW = re('(?:draw|sketch|graph|plot|diagram|illustrate)(?: me| out)?\\s+(?=\\S)');
const PICTURE = '(?:mechanism|(?:lewis |skeletal |chemical |3d )?structure|newman projections?|chair (?:conformations?|forms?|flip)|(?:potential )?energy (?:diagram|profile)|reaction coordinate(?: diagram)?|free[- ]body diagram|graph|plot|sketch|drawing|picture|diagram)';
const SHOW = re('(?:show|give|draw)(?: me)? (?:a |an |the |its )?(?:\\w+ ){0,3}?' + PICTURE + '\\b(?: (?:of|for|with|showing|where|between)\\b.+)?[\\s.?!]*$|what (?:does|do|would) (?:a |an |the )?(?:\\w+ ){0,4}?' + PICTURE + '\\b.* looks? like');
const EXAMPLE = re('(?:(?:show|give|teach|walk|take|do|try|work)(?: me)?(?: through)? )?(?:a|an|another|one more|some)?\\s*(?:(?:worked|different|similar|simple|quick|full|step[- ]by[- ]step|new|harder|easier) )*examples?(?: problems?)? (?:of|for|on|about|where|using|like|with)\\b.+');
const ANOTHER = re('(?:(?:show|give|do)(?: me)? )?(?:another|one more|a (?:different|new|second)) example[\\s.?!]*$');
// With a homework problem on the card, "give me an example" is one like it.
const BARE = re('(?:show|give)(?: me)? (?:an?|some|a (?:worked|similar)) examples?[\\s.?!]*$');
const THIS_DRAWN = re('(?:draw|sketch|graph|plot|diagram|illustrate) (?:it|this|that|this one|(?:this|the) (?:step|part|idea|problem|question|mechanism|function|reaction|molecule))(?: (?:out|for me|please))*[\\s.?!]*$|(?:show|give)(?: me)? (?:a |the )?(?:picture|drawing|sketch|diagram)[\\s.?!]*$');

// Marking what is on the screen, drawing in an app, or an ordinary use of the word.
const NOT_OURS = /\b(?:on|over) (?:my|the) (?:screen|page|document|pdf|window)\b|\b(?:circle|box|ring|line|arrow|square) (?:a?round|on|over|under|through|to|at|next to) (?:the|this|that|it|my)\b|\b(?:excel|spread ?sheets?|work ?sheet|google (?:sheets?|docs?|slides)|power ?point|keynote|word doc\w*|figma|photoshop|procreate|canva|paint|geogebra|desmos)\b|\b(?:from|with|using|of) (?:this|my|these|the) (?:data|table|columns?|rows?|numbers|csv|file)\b|\b(?:draw|plot) (?:attention|conclusions?|a conclusion|a blank|the line|a bath|a route|the curtains?|against)\b|\b(?:drawing mode|draw mode)\b/i;
// An example of a piece of writing or code is an answer in words, given where every other answer is.
const WRITTEN = /\bexamples?\b.*\b(?:e-?mails?|letters?|resumes?|cvs?|essays?|sentences?|paragraphs?|code|scripts?|commands?|prompts?|repl(?:y|ies)|messages?|websites?|companies|songs?|movies?|people|words?)\b/i;
// Points at something they are looking at.
const HERE = /\b(?:this|that|these|those|here|on (?:my|the) screen|problem|question|exercise|number) ?#?\d*[a-z]?\b/i;

// -> { act: 'example', text, screen } | { act: 'another' } | null.
// showing: an example is on the card. lesson: a homework problem is.
function drawWords(text, { showing = false, lesson = false } = {}) {
  const t = String(text || '').replace(/[’‘]/g, "'").trim();
  if (!t || t.length > 500) return null;
  if (showing && ANOTHER.test(t)) return { act: 'another' };
  if (NOT_OURS.test(t) || howTo(t) === 'app') return null;
  if (THIS_DRAWN.test(t) || (lesson && BARE.test(t))) return { act: 'example', text: t, screen: true };
  if (DRAW.test(t) || SHOW.test(t) || (EXAMPLE.test(t) && !WRITTEN.test(t))) return { act: 'example', text: t, screen: HERE.test(t) };
  return null;
}

module.exports = { drawWords };
