'use strict';
// The agent's streamed reply: spoken prose first, then tags.
//
//   [GOAL: find remote design jobs on indeed]   opens a task that runs until [DONE]
//   [DO:click {"id": 12}]                       an action; several may follow each other
//   [ASK:type {"text": "hi", "id": 7}]          the same action, behind a Yes / Not now card that names it
//   [DONE]                                      the goal is met (checked before it is believed)
//
// One rule since 0.1.42 (reviews kept finding faults in the code that guessed what a badly written
// reply meant): ONLY A CORRECTLY WRITTEN
// ACTION RUNS. A reply is prose plus exact tags and nothing else. When anything in it looks like an
// action and is not exact, nothing in that reply runs: parseTags returns `error`, one line the agent
// sends back to the model (agent.js, twice at most). Nothing is repaired or read out of a near miss.
//
//   Looks like an action and is not exact: a square bracket, a curly brace, a backtick, a < mark or DO: / ASK:
//   outside the exact tags (prose is spoken, and none of the 286 logged replies has one in its
//   prose, bar the wrapper below), an action name that does not exist, a type with no text.
//
//   One wrapper is unwrapped, because publik's AI is known to write it round correct actions (8 of its
//   34 logged replies; no other wrapper of exact tags appears there): <function_calls> [DO:...] </function_calls>.
//   A wrapper holds exact tags and nothing else. The first block runs. Later blocks and prose are a screen
//   the model has not seen and do not run, but one inexact thing in them still fails the whole reply.
//   When exact actions came before it, it must repeat them word for word and they run once.
//
// The errors name what kind of thing was wrong and never quote the reply: they are our words, sent
// outside the untrusted blocks, and the reply may carry a page's.

const SENTENCE_END = /[.!?…]+["'”’)\]]*\s+/;
const ACTIONS = ['click', 'type', 'press', 'scroll', 'drag', 'open_app', 'open_url', 'web_search', 'find_files', 'open_file', 'wait', 'look'];
const FORM = 'Write each action exactly like [DO:click {"id": 12}] or [DO:press {"keys": "ctrl+a"}], each on its own line with nothing round it, then stop and wait for the real result. Reply again now for the same step.';
const ERRORS = {
  tag: 'Nothing in your last reply ran: an action tag was not written exactly (its JSON was incomplete or not valid, a line break inside a text was not written as \\n, or its closing ] was missing). ' + FORM,
  markup: 'Nothing in your last reply ran: it put <function_calls> round something that is not one exact action after another. ' + FORM,
  unknown: 'Nothing in your last reply ran: it used an action that does not exist. The only actions are ' + ACTIONS.join(', ') + '. A double click is click with "double": true. To replace what is in a box: click it, press ctrl+a, then type. ' + FORM,
  empty: 'Nothing in your last reply ran: it had a type action with no text. If you do not know what the user wants typed, ask them in one sentence, with no action.',
};
// Prose never has one of these (nor the full-width ones).
const STOP = /[\[\]{}`<［］｛｝＜]|\b(?:DO|ASK):\S/i;
const MARKS = { '[': 'a square bracket', ']': 'a square bracket', '{': 'a curly brace', '}': 'a curly brace', '`': 'a backtick', '<': 'a < mark (tool-call markup such as <invoke> does nothing: you have no tools here)' };
// Names the first such mark: '' when there is none.
function stray(p) {
  const m = STOP.exec(p);
  return m ? 'Nothing in your last reply ran: it had ' + (MARKS[m[0]] || 'DO: or ASK: or a full-width bracket') + ' that is not part of an exact action tag. Use none in your sentences. ' + FORM : '';
}
const GOAL_RE = /\[GOAL:([^\[\]{}]{1,200})\]/;
const GOAL_PART = /^\[(?:G(?:O(?:A(?:L(?::[^\[\]{}]{0,200})?)?)?)?)?$/;
const HEAD = /^\[(DO|ASK):([a-z_]{1,40})\s*/;
const WRAPPER = /<(\/?)function_calls>/;
const MIN_CHUNK = 24;

function jsonEnd(raw, start) {
  let depth = 0, inString = false, escape = false;
  for (let i = start; i < raw.length; i++) {
    const c = raw[i];
    if (inString) { if (escape) escape = false; else if (c === '\\') escape = true; else if (c === '"') inString = false; continue; }
    if (c === '"') inString = true; else if (c === '{') depth++; else if (c === '}') { depth--; if (depth === 0) return i + 1; }
  }
  return -1;
}

// -> { goal, done, actions, wrapped } when every tag is exact, or { error } and nothing to run.
function parseTags(raw) {
  const text = String(raw || '');
  const out = { goal: null, done: false, actions: [] };
  const wrapped = [];
  let blocks = 0, open = false, error = '';
  // Prose between tags: the wrapper's own two marks are taken off, and nothing else may look like markup.
  const prose = (p) => {
    for (let m; (m = WRAPPER.exec(p)); p = p.slice(m.index + m[0].length)) {
      const before = p.slice(0, m.index), closes = m[1] === '/';
      error = error || stray(before) || (closes !== open || (open && before.trim()) ? ERRORS.markup : '');
      open = !closes;
      if (open) { blocks++; wrapped.push([]); }
    }
    error = error || stray(p) || (open && p.trim() ? ERRORS.markup : '');
  };
  for (let i = 0; i < text.length && !error;) {
    const at = text.indexOf('[', i);
    prose(at < 0 ? text.slice(i) : text.slice(i, at));
    if (at < 0 || error) break;
    const tail = text.slice(at);
    if (tail.startsWith('[DONE]')) { if (!blocks || (blocks === 1 && open)) out.done = true; i = at + 6; continue; }
    const g = GOAL_RE.exec(tail);
    if (g && g.index === 0) { if (!out.goal) out.goal = g[1].replace(/\s+/g, ' ').trim(); i = at + g[0].length; continue; }
    const m = HEAD.exec(tail);
    if (!m) return { error: stray(tail) };
    let j = m[0].length, args = {};
    if (tail[j] === '{') {
      const end = jsonEnd(tail, j);
      if (end < 0) return { error: ERRORS.tag };
      try { args = JSON.parse(tail.slice(j, end)); } catch (_) { args = null; }
      if (!args || typeof args !== 'object' || Array.isArray(args)) return { error: ERRORS.tag };
      j = end + /^\s*/.exec(tail.slice(end))[0].length;
    }
    if (tail[j] !== ']') return { error: ERRORS.tag };
    if (!ACTIONS.includes(m[2])) return { error: ERRORS.unknown };
    // A type with nothing to type is the model not knowing what the user wants said (live 2026-10-11).
    if (m[2] === 'type' && !String(args.text == null ? '' : args.text).trim()) return { error: ERRORS.empty };
    const action = m[1] === 'ASK' ? { name: m[2], args, ask: true } : { name: m[2], args };
    if (open) wrapped[blocks - 1].push(action); else if (!blocks) out.actions.push(action);
    i = at + j + 1;
  }
  if (error || open) return { error: error || ERRORS.markup };
  if (!blocks) return out;
  if (out.actions.length) return JSON.stringify(wrapped.flat()) === JSON.stringify(out.actions) ? out : { error: ERRORS.markup };
  if (!wrapped[0].length) return { error: ERRORS.markup };
  return Object.assign(out, { actions: wrapped[0], wrapped: true });
}

// Streams the prose that comes before the first tag, sentence by sentence.
class AgentStream {
  constructor() { this.buf = ''; this.raw = ''; this.pending = ''; this.spoken = []; this.tagged = false; this.ended = false; this.leaked = false; }
  feed(piece) {
    if (this.ended || !piece) return [];
    this.raw += piece;
    if (this.tagged) return [];
    this.buf += piece;
    // The goal tag is bookkeeping, not speech: once it is complete it is cut out and the prose after it
    // keeps streaming.
    const g = GOAL_RE.exec(this.buf);
    if (g) this.buf = this.buf.slice(0, g.index) + this.buf.slice(g.index + g[0].length);
    // Prose ends at the first bracket or brace. One at the tail may be a goal tag still arriving: it waits.
    const at = this.buf.search(STOP);
    if (at < 0) { this.pending += this.buf; this.buf = ''; return this.release(false); }
    this.pending += this.buf.slice(0, at); this.buf = this.buf.slice(at);
    if (GOAL_PART.test(this.buf)) return this.release(false);
    this.buf = ''; this.tagged = true;
    return this.release(true);
  }
  end() {
    if (this.ended) return [];
    this.ended = true;
    if (!this.tagged) { this.pending += this.buf; this.buf = ''; }
    return this.release(true);
  }
  release(final) {
    const out = [];
    let chunk = '';
    for (;;) {
      const m = SENTENCE_END.exec(this.pending);
      if (!m) break;
      chunk += this.pending.slice(0, m.index + m[0].length);
      this.pending = this.pending.slice(m.index + m[0].length);
      if (chunk.trim().length >= MIN_CHUNK) { out.push(...this.emit(chunk)); chunk = ''; }
    }
    if (chunk) this.pending = chunk + this.pending;
    if (final) { out.push(...this.emit(this.pending)); this.pending = ''; }
    return out;
  }
  emit(text) {
    // Markup in it: what came before is the model talking; what comes after is not, and tends to be a
    // result it made up. Nothing more of this reply is spoken or shown (review 2026-12-02).
    if (this.leaked) return [];
    let t = String(text).replace(/\s+/g, ' ').trim();
    // A tag that came in broken over two pieces is cut off the same way.
    const stop = STOP.exec(t);
    if (stop) { this.leaked = true; t = t.slice(0, stop.index).trim(); }
    if (!t) return [];
    this.spoken.push(t);
    return [t];
  }
  tags() { return parseTags(this.raw); }
  prose() { return this.spoken.join(' ').trim(); }
}

module.exports = { AgentStream, parseTags, jsonEnd, ACTIONS, ERRORS };
