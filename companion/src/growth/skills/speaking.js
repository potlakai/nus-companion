'use strict';
// Speaking, the first skill. Exercises are picked by rule from a fixed ladder;
// the model only gives feedback in a fixed form. Nothing here touches the disk,
// the clock or the network.
//
// The five functions every skill gives the engine: exercises, pick(ctx),
// measure(attempt), feedbackPrompt(ctx), focusAreas. Plus the helpers the
// engine needs to keep the rules in one place: followUp, readFeedback,
// nextLevel, measuredLine, topicPhrase, TAGS.
const { measure: measureLoudness } = require('../measure');

const ID = 'speaking';
const BASELINE_SEC = 60;
const PASTE_MAX = 1500;
const LINE_MAX = 120;
const RECENT_SESSIONS = 3;

const focusAreas = Object.freeze([
  { id: 'point', name: 'One clear point', label: 'getting to the point',
    objectives: ['Say your main point in the first sentence.', 'Give one point and one reason, nothing else.', 'Answer a question you did not expect with one point, straight away.'] },
  { id: 'shorter', name: 'Say it shorter', label: 'saying it shorter',
    objectives: ['Finish inside the time.', 'Say your main point in one sentence, then give one example.', 'Say it in one sentence, then stop.'] },
  { id: 'steady', name: 'Steady delivery', label: 'steady delivery',
    objectives: ['Leave short pauses between ideas, not inside them.', 'Keep an even pace through three steps.', 'Keep an even pace for someone new to it, with no rush at the end.'] },
  { id: 'story', name: 'Tell it as a story', label: 'telling it as a story',
    objectives: ['Say where and when first.', 'Give it a beginning, a turn and an end.', 'Make the point through one short story.'] },
]);
const FOCUS_IDS = focusAreas.map((f) => f.id);

// The fixed list of eight difficulty tags the model may return, each tied to
// the focus area that works on it. text is what "What Nūs remembers" shows.
const TAGS = Object.freeze({
  no_main_point: { focus: 'point', text: 'The main point is hard to find.' },
  buried_point: { focus: 'point', text: 'The main point comes late.' },
  too_long: { focus: 'shorter', text: 'Answers run longer than they need to.' },
  repeats: { focus: 'shorter', text: 'Some ideas are said twice.' },
  rushed: { focus: 'steady', text: 'The pace speeds up, often near the end.' },
  long_pauses: { focus: 'steady', text: 'Long pauses come in the middle of ideas.' },
  filler_heavy: { focus: 'steady', text: 'Filler words come often.' },
  no_example: { focus: 'story', text: 'Points come without an example.' },
});
const TAG_IDS = Object.keys(TAGS);

// {t} is the topic phrase ("your startup").
const E = (id, kind, focus, level, title, template, seconds = null) => ({ id, kind, focus, level, title, template, seconds });
const exercises = Object.freeze({
  explain: E('explain', 'explain', null, null, 'Explain it', 'Explain {t} to someone who has never heard of it.', BASELINE_SEC),
  point_first: E('point_first', 'one_point', 'point', 1, 'Point first', 'Explain {t}. Say your main point in the first sentence.'),
  one_point: E('one_point', 'one_point', 'point', 1, 'One point only', 'Tell me the one thing about {t} that matters most. Only that one.'),
  point_reason: E('point_reason', 'one_point', 'point', 2, 'One point, one reason', 'Give one point about {t} and one reason for it.'),
  point_friend: E('point_friend', 'listener', 'point', 2, 'Same point, new listener', 'Explain {t} to a friend who works in a different field. One point.'),
  unexpected: E('unexpected', 'unexpected', 'point', 3, 'A question you did not expect', 'Someone asks you out of nowhere: why does {t} matter? Answer with one point.'),
  point_doubt: E('point_doubt', 'unexpected', 'point', 3, 'Answer a doubt', 'Someone says {t} will not work. Give your one best answer.'),
  shorter_time: E('shorter_time', 'shorter', 'shorter', 1, 'Inside the time', 'Explain {t} in about 40 seconds.'),
  shorter_cut: E('shorter_cut', 'shorter', 'shorter', 1, 'Cut it down', 'Explain {t}, then say it again in half the words.'),
  pitch60: E('pitch60', 'pitch', 'shorter', 2, 'The 60 second pitch', 'Pitch {t} in under 60 seconds.', 60),
  point_example: E('point_example', 'shorter', 'shorter', 2, 'Point and one example', 'Say your main point about {t} in one sentence, then give one example.'),
  one_sentence: E('one_sentence', 'shorter', 'shorter', 3, 'One sentence', 'Say what {t} is in one sentence, then stop.'),
  twenty: E('twenty', 'pitch', 'shorter', 3, 'Twenty seconds', 'You have twenty seconds with someone important. Tell them about {t}.', 20),
  steady_pauses: E('steady_pauses', 'steady', 'steady', 1, 'Pause between ideas', 'Explain {t}, leaving a short pause between ideas.'),
  steady_easy: E('steady_easy', 'steady', 'steady', 1, 'An easy pace', 'Explain {t} at an easy pace, as if to someone taking notes.'),
  steady_steps: E('steady_steps', 'steady', 'steady', 2, 'Three steps', 'Walk through three steps of {t} at an even pace.'),
  steady_parts: E('steady_parts', 'steady', 'steady', 2, 'Three parts', 'Name three parts of {t} and say one line about each.'),
  steady_new: E('steady_new', 'listener', 'steady', 3, 'For someone new', 'Explain {t} to someone new to it, at an even pace and with no rush at the end.'),
  steady_how: E('steady_how', 'unexpected', 'steady', 3, 'Take a question', 'Someone asks how {t} works. Answer at an even pace.'),
  story_moment: E('story_moment', 'story', 'story', 1, 'One moment', 'Tell a short story of one moment with {t}. Start with where and when.'),
  story_first: E('story_first', 'story', 'story', 1, 'The first time', 'Tell the story of the first time you worked on {t}. Start with where and when.'),
  story_turn: E('story_turn', 'story', 'story', 2, 'A turn', 'Tell a story about {t} with a beginning, a turn and an end.'),
  story_problem: E('story_problem', 'story', 'story', 2, 'A problem solved', 'Tell a story about a problem {t} solved.'),
  story_case: E('story_case', 'story', 'story', 3, 'Make the case with a story', 'Make the case for {t} through one short story.'),
  story_stranger: E('story_stranger', 'story', 'story', 3, 'A story for a stranger', 'Tell a stranger a short story that shows why {t} matters.'),
  // The shared pool a ladder falls back on, so no exercise repeats within three sessions.
  listener_kid: E('listener_kid', 'listener', null, null, 'Same idea, different listener', 'Explain {t} to a twelve year old.'),
  listener_expert: E('listener_expert', 'listener', null, null, 'For an expert in a hurry', 'Explain {t} to an expert who has one minute.'),
  // Rounds 2 and 3 of a session, and the exercise built from what the person named or pasted.
  again: E('again', 'again', null, null, 'Second try', 'Once more, the same prompt.'),
  follow_up: E('follow_up', 'follow_up', null, null, 'A follow-up question', 'Someone asks a follow-up: what is the hardest part of {t}? Answer it.'),
  context: E('context', 'context', null, null, 'Your own material', 'Practice {t}, as you would for real.'),
});
const LADDER = Object.freeze({
  point: [['point_first', 'one_point'], ['point_reason', 'point_friend'], ['unexpected', 'point_doubt']],
  shorter: [['shorter_time', 'shorter_cut'], ['pitch60', 'point_example'], ['one_sentence', 'twenty']],
  steady: [['steady_pauses', 'steady_easy'], ['steady_steps', 'steady_parts'], ['steady_new', 'steady_how']],
  story: [['story_moment', 'story_first'], ['story_turn', 'story_problem'], ['story_case', 'story_stranger']],
});
const POOL = ['listener_kid', 'listener_expert'];
// Seconds of speaking for one round, by the session's length (start to finish,
// feedback included): 1 min about 40 s; 3 min 60 then 40; 5 min 90 then 60;
// 10 min three rounds of 90 to 120.
const ROUNDS = Object.freeze({ 1: [40], 3: [60, 40], 5: [90, 60], 10: [105, 105, 105] });
const ROUND_MAX = Object.freeze({ 1: [50], 3: [70, 50], 5: [100, 70], 10: [120, 120, 120] });

// ---- words ----------------------------------------------------------------------

function clip(text, max) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  return t.length <= max ? t : t.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
}
// "my startup" -> "your startup": the person's words, turned to face them.
function toYou(text) {
  return String(text || '')
    .replace(/\bI'm\b/gi, "you're").replace(/\bI am\b/gi, 'you are')
    .replace(/\bmyself\b/gi, 'yourself').replace(/\bmine\b/gi, 'yours')
    .replace(/\bmy\b/gi, 'your').replace(/\bme\b/gi, 'you').replace(/\bI\b/g, 'you');
}
const FALLBACK_TOPIC = 'something you work on';
const GOAL_VERB = /\b(?:explain(?:ing)?|pitch(?:ing)?|present(?:ing)?|describ(?:e|ing)|talk(?:ing)? about|introduc(?:e|ing)|sell(?:ing)?)\s+(.+)/i;
const GOAL_CUT = /\s+(?:clearly|better|well|more|in|at|to|for|and|so|when|during|without|with|like)\b|[,.;!?]/i;
// What exercises are about: the topic the person named, else what the goal
// is about ("Explain my startup clearly in investor meetings" -> "your
// startup"), else a plain fallback. No model.
function topicPhrase(skill) {
  const topic = skill && typeof skill.topic === 'string' ? clip(skill.topic, 60) : '';
  if (topic) return toYou(topic);
  const goal = skill && skill.goal && typeof skill.goal.text === 'string' ? skill.goal.text : '';
  const m = goal.match(GOAL_VERB);
  if (m) {
    const cut = m[1].split(GOAL_CUT)[0].trim();
    if (cut.length >= 2 && cut.length <= 60 && !/^(?:it|things|stuff|myself)$/i.test(cut)) return toYou(cut);
  }
  return FALLBACK_TOPIC;
}
function fill(template, topic) {
  return template.replace(/\{t\}/g, topic);
}
function objectiveOf(focus, level) {
  const f = focusAreas.find((x) => x.id === focus) || focusAreas[0];
  return f.objectives[Math.min(3, Math.max(1, level || 1)) - 1];
}

// ---- picking ---------------------------------------------------------------------

function exerciseRound(ex, { topic, focus, level, kind, context = false, prompt }) {
  return {
    exercise: ex.id, kind: kind || ex.kind, focus: focus || ex.focus || null, level: level || ex.level || null,
    title: ex.title, prompt: prompt || fill(ex.template, topic), context,
    objective: focus ? objectiveOf(focus, level) : null,
  };
}
function usedRecently(sessions, n = RECENT_SESSIONS) {
  const recent = (sessions || []).slice(-n);
  const used = new Set();
  for (const s of recent) for (const r of s.rounds || []) used.add(r.exercise);
  return used;
}
function baselineSession(ctx) {
  const id = ctx.skill && ctx.skill.baseline;
  return id ? (ctx.sessions || []).find((s) => s.id === id) || null : null;
}
// Credited sessions since the last explain-it round (the baseline or a reassessment).
function sessionsSinceExplain(sessions) {
  let n = 0;
  for (let i = (sessions || []).length - 1; i >= 0; i--) {
    const s = sessions[i];
    if ((s.rounds || []).some((r) => r.exercise === 'explain')) return n;
    if (s.credit === 'full' || s.credit === 'partial') n++;
  }
  return n;
}
const REASSESS_AFTER = 5;

// ctx: { skill, sessions (ended, oldest first), plan (plan.speaking), notes,
//        today 'YYYY-MM-DD', context: { topic, text } | null }
// Returns the first round of a session. material (pasted text) is returned
// for the one feedback prompt and must not be stored.
function pick(ctx = {}) {
  const skill = ctx.skill || {};
  const focus = FOCUS_IDS.includes(skill.focus) ? skill.focus : 'point';
  const level = (skill.level && skill.level[focus]) || 1;
  const topic = topicPhrase(skill);
  const plan = ctx.plan || {};

  if (ctx.context && (ctx.context.topic || ctx.context.text)) {
    const named = clip(ctx.context.topic || '', 80)
      .replace(/^(?:(?:can you |let me |i want to |i need to |help me |let's )?(?:practi[cs]e|rehearse|run through|work on|prepare(?: for)?)\s+)/i, '');
    const pasted = typeof ctx.context.text === 'string' && ctx.context.text.trim() ? ctx.context.text.trim().slice(0, PASTE_MAX) : null;
    let prompt;
    if (named) prompt = 'Practice ' + toYou(named) + (pasted ? ', using what you pasted.' : ', as you would for real.');
    else prompt = 'Say what you pasted in your own words, as you would for real.';
    const round = exerciseRound(exercises.context, { topic, focus, level, prompt: clip(prompt, LINE_MAX), context: true });
    if (pasted) round.material = pasted;
    return round;
  }

  const base = baselineSession(ctx);
  if (!base) {
    return { ...exerciseRound(exercises.explain, { topic, kind: 'baseline' }), seconds: BASELINE_SEC, help: false };
  }
  const dueByDate = plan.reassessDue && ctx.today && ctx.today >= plan.reassessDue;
  if (dueByDate || sessionsSinceExplain(ctx.sessions) >= REASSESS_AFTER) {
    // The exact prompt the baseline used, so the two can be compared.
    const first = (base.rounds || []).find((r) => r.exercise === 'explain');
    const prompt = first ? first.prompt : fill(exercises.explain.template, topic);
    return { ...exerciseRound(exercises.explain, { topic, kind: 'reassess', prompt }), seconds: BASELINE_SEC, help: false };
  }

  const live = new Set((ctx.notes || []).filter((n) => n.status === 'active').map((n) => n.id));
  const due = (plan.revisit || []).filter((r) => ctx.today && r.due <= ctx.today && live.has(r.noteId) && exercises[r.exercise])
    .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0))[0];
  if (due) {
    const ex = exercises[due.exercise];
    const round = exerciseRound(ex, { topic, focus: ex.focus || focus, level: ex.level || level, kind: 'revisit' });
    round.revisitNoteId = due.noteId;
    return round;
  }

  const used = usedRecently(ctx.sessions);
  const candidates = [...LADDER[focus][level - 1]];
  for (let l = level - 1; l >= 1; l--) candidates.push(...LADDER[focus][l - 1]);
  candidates.push(...POOL);
  const id = candidates.find((c) => !used.has(c)) || candidates[0];
  return exerciseRound(exercises[id], { topic, focus, level });
}

// Round n (2 or 3) of a session: a second try with the last thing to try, or
// a follow-up question in a ten minute session.
function followUp(first, n, { lastTry = null, skill = null } = {}) {
  const topic = topicPhrase(skill);
  if (n === 2) {
    const prompt = lastTry ? clip('Once more, and this time: ' + lastTry.replace(/^[A-Z]/, (c) => c.toLowerCase()), LINE_MAX) : 'Once more, the same prompt: ' + first.prompt;
    return { exercise: first.exercise, kind: 'again', focus: first.focus, level: first.level, title: exercises.again.title,
      prompt: clip(prompt, 240), context: first.context, objective: first.objective };
  }
  return { exercise: 'follow_up', kind: 'follow_up', focus: first.focus, level: first.level, title: exercises.follow_up.title,
    prompt: fill(exercises.follow_up.template, topic), context: false, objective: first.objective };
}

// Up a level once the objective is met in 2 of the last 3 rounds at that
// level; no move after a miss; never down. rounds: AI-feedback rounds, oldest
// first, each { focus, level, met }.
function nextLevel(rounds, focus, level) {
  const at = (rounds || []).filter((r) => r.focus === focus && r.level === level && r.met);
  const last3 = at.slice(-3);
  if (!last3.length || level >= 3) return level;
  if (last3[last3.length - 1].met === 'no') return level;
  return last3.filter((r) => r.met === 'yes').length >= 2 ? level + 1 : level;
}

// ---- measuring ----------------------------------------------------------------------

const FILLER = /\b(?:u+m+|u+h+|e+r+m+|uhm|hmm+)\b/gi;
function countWords(text) {
  return String(text || '').split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}
// attempt: { frames, frameMs, words (text, used here and dropped), measures? }
// Returns the stored measures: words is a COUNT.
function measure(attempt = {}) {
  const loud = attempt.measures || measureLoudness(attempt.frames || [], { frameMs: attempt.frameMs || 20 });
  const text = typeof attempt.words === 'string' ? attempt.words : '';
  const words = text ? countWords(text) : (Number.isFinite(attempt.wordCount) ? attempt.wordCount : null);
  const speakSec = Number.isFinite(loud.speakSec) ? loud.speakSec : null;
  const pace = words !== null && speakSec >= 5 ? Math.round(words / (speakSec / 60)) : null;
  const fillers = text ? (text.match(FILLER) || []).length : null;
  return {
    speakSec, pauses: num(loud.pauses), pauseSec: num(loud.pauseSec), longestPause: num(loud.longestPause),
    words, pace, fillers, quality: ['ok', 'noisy', 'unknown'].includes(loud.quality) ? loud.quality : 'unknown',
  };
}
const num = (v) => (Number.isFinite(v) ? v : null);

// 0.1.43 shows the word count only. The bench, after tuning, found speaking time
// and pauses right in a quiet room and up to half off under ordinary music while the round still read
// ok. They are stored with every round and stay hidden until a check on real voices says otherwise.
const SHOW_SPEECH_MEASURES = false;
function measuredLine(m, { speech = SHOW_SPEECH_MEASURES } = {}) {
  if (!speech) return m && m.words ? 'Measured: ' + m.words + (m.words === 1 ? ' word.' : ' words.') : 'Not measured this time.';
  if (!m || m.quality === 'noisy') return 'Not measured, noisy room.';
  if (m.quality !== 'ok' || !m.speakSec) return 'Not measured this time.';
  const parts = [Math.round(m.speakSec) + ' seconds spoken', m.pauses + (m.pauses === 1 ? ' pause' : ' pauses')];
  if (m.pace) parts.push(m.pace + ' words a minute');
  return 'Measured: ' + parts.join(', ') + '.';
}

// ---- feedback -----------------------------------------------------------------------

const TONE = {
  gentle: 'Tone: warm and gentle. Start with what worked. Phrase the thing to try as an invitation.',
  plain: 'Tone: plain and friendly. Short sentences.',
  direct: 'Tone: direct. No softening words. Still kind, never harsh.',
};
const FORM = Object.freeze({
  well: 'one thing that went well, or null',
  evidence: 'a short exact quote of the person\'s words (under 15 words), or "none"',
  try: 'one thing to try next time, one sentence',
  met: 'yes | partly | no',
  applied: 'yes | partly | no | null',
  tag: TAG_IDS.join(' | ') + ' | null',
});
const WORDS_MAX = 6000;

// ctx: { goal, focus, level, objective, exercise: { title, prompt }, notes: [text] (at
// most two), words (this round's text), measures, heard ('all'|'part'), check (the
// last thing to try, or null), tone, material (pasted text, sent once, or null) }
function feedbackPrompt(ctx = {}) {
  const tone = TONE[ctx.tone] || TONE.plain;
  const system = [
    'You are the speaking coach inside Nūs. You give short, specific feedback on one practice round.',
    'Judge only the words and the measures given. Never judge confidence, emotion, intelligence or accent.',
    'The words were written down by a speech model and may hold misheard words. Never call a word that may have been misheard a mistake.',
    'No praise without a quote: if you cannot quote the person\'s own words for "well", set "well" to null and "evidence" to "none".',
    '"try" is one concrete thing for next time, in one sentence.',
    '"met": did this round meet the objective, "yes", "partly" or "no".',
    ctx.check ? '"applied": did they apply the check below, "yes", "partly" or "no".' : '"applied": null (there is no check this round).',
    '"tag": the one main thing to work on, from this list only: ' + TAG_IDS.join(', ') + '. Or null.',
    tone,
    'Reply with JSON only, with exactly these keys: well, evidence, try, met, applied, tag. Nothing else.',
  ].join('\n');
  const f = focusAreas.find((x) => x.id === ctx.focus);
  const m = ctx.measures || {};
  const user = [
    ctx.goal ? 'Goal, in their words: ' + clip(ctx.goal, 200) : null,
    f ? 'Focus: ' + f.name : null,
    ctx.objective ? 'Objective: ' + ctx.objective : null,
    ctx.exercise ? 'Exercise: ' + clip(ctx.exercise.prompt || ctx.exercise.title || '', 300) : null,
    ...(ctx.notes || []).slice(0, 2).map((n) => 'Noticed before: ' + clip(n, 160)),
    ctx.check ? 'Check (the last thing to try): ' + clip(ctx.check, 240) : null,
    ctx.heard === 'part' ? 'Part of this round was not heard; judge only what is here.' : null,
    'Measured, roughly (these can be off in a noisy room; never quote a number from this line): ' + [m.speakSec != null ? m.speakSec + ' s spoken' : null, m.pauses != null ? m.pauses + ' pauses' : null,
      m.pace ? m.pace + ' words a minute' : null].filter(Boolean).join(', '),
    ctx.material ? 'Material they are practising from:\n' + String(ctx.material).slice(0, PASTE_MAX) : null,
    'Their words:\n' + clip(ctx.words || '', WORDS_MAX),
  ].filter(Boolean).join('\n');
  return { system, user, form: FORM, maxTokens: 300 };
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').replace(/\s+/g, ' ').trim();
function parseLoose(reply) {
  if (reply && typeof reply === 'object') return reply;
  if (typeof reply !== 'string') return null;
  const a = reply.indexOf('{'), b = reply.lastIndexOf('}');
  if (a < 0 || b <= a) return null;
  try { return JSON.parse(reply.slice(a, b + 1)); } catch (_) { return null; }
}
// The model's reply, checked. Anything off is null, which the engine treats
// as "no AI feedback this time", never as a guess. A quote that is not in the
// person's words is dropped, and with it the praise it was meant to back.
// True when a line the model wrote repeats six or more of the person's words in a row (from the
// round, or from material they pasted). The evidence quote is the one place their words are kept.
const ECHO_RUN = 6;
function echoes(line, sources) {
  const l = norm(line).split(' ').filter(Boolean);
  if (l.length < ECHO_RUN) return false;
  for (const src of sources) {
    if (typeof src !== 'string' || !src.trim()) continue;
    const hay = ' ' + norm(src) + ' ';
    for (let i = 0; i + ECHO_RUN <= l.length; i++) if (hay.includes(' ' + l.slice(i, i + ECHO_RUN).join(' ') + ' ')) return true;
  }
  return false;
}
function readFeedback(reply, { words = null, check = null, material = null } = {}) {
  const r = parseLoose(reply);
  if (!r || typeof r !== 'object') return null;
  const met = ['yes', 'partly', 'no'].includes(r.met) ? r.met : null;
  const tryLine = typeof r.try === 'string' && r.try.trim() ? clip(r.try, 240) : null;
  if (!met || !tryLine) return null;
  // A thing to try that repeats the person's own words back is not kept: the round gets measured lines only.
  if (echoes(tryLine, [words, material])) return null;
  let evidence = typeof r.evidence === 'string' ? clip(r.evidence.replace(/^["'“”]+|["'“”]+$/g, ''), 160) : null;
  if (evidence && /^none$/i.test(evidence)) evidence = null;
  if (evidence && typeof words === 'string' && !norm(words).includes(norm(evidence))) evidence = null;
  let well = evidence && typeof r.well === 'string' && r.well.trim() ? clip(r.well, 200) : null;
  if (well && echoes(well, [words, material])) well = null;
  const applied = check && ['yes', 'partly', 'no'].includes(r.applied) ? r.applied : null;
  const tag = TAG_IDS.includes(r.tag) ? r.tag : null;
  return { source: 'ai', well, evidence, try: tryLine, met, applied, tag };
}

module.exports = {
  id: ID, exercises, focusAreas, pick, measure, feedbackPrompt,
  followUp, readFeedback, nextLevel, measuredLine, topicPhrase, objectiveOf, toYou, countWords,
  sessionsSinceExplain,
  TAGS, TAG_IDS, LADDER, POOL, ROUNDS, ROUND_MAX, FOCUS_IDS, BASELINE_SEC, PASTE_MAX, REASSESS_AFTER, RECENT_SESSIONS,
};
