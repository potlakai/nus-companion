'use strict';
// Practice scenes, picked by rule (never by the model): a fixed table, at
// least six scenes for each of the nine kinds across three levels, plus a 60
// second baseline for each kind. The model only words lines in role; when it
// cannot, the set opener and follow-ups below are used as they are.
//
// shape 'conversation': Nūs plays `role`, opens with `opener`, reacts and asks
// a follow-up after each turn. shape 'solo': one longer turn (solo.seconds),
// then one reaction and one question, then the answer.
//
// {t} is the subject in the person's own words, turned to face them ("your
// startup"), or a plain fallback.
const { topicPhrase, toYou } = require('./speaking');

const S = (id, kind, level, shape, role, setting, opener, followups, soloSec = null) =>
  Object.freeze({ id, kind, level, shape, role, setting, opener, followups: Object.freeze(followups), solo: soloSec ? { seconds: soloSec } : null });

const TABLE = Object.freeze([
  // ---- pitching
  S('pitch_customer', 'pitching', 1, 'conversation', 'a customer who does not see the need yet', 'A potential customer has two minutes for you.',
    'So what is it, and why would I need it?', ['What do people do today instead?', 'Who is it really for?', 'What does it cost me?', 'Why now?', 'What would make me try it this week?']),
  S('pitch_partner', 'pitching', 1, 'conversation', 'a possible partner weighing it up', 'Coffee with someone who might work with you.',
    'Tell me what you are building, in plain words.', ['Why are you the one to build it?', 'What is the hardest part?', 'What would you need from me?', 'Where will it be in a year?', 'What worries you most about it?']),
  S('pitch_investor', 'pitching', 2, 'conversation', 'an investor who has heard ten pitches today', 'A first meeting with an investor, late in the afternoon.',
    'I have a few minutes. What are you working on?', ['How big can this get?', 'Who else is doing this?', 'Why will people pay?', 'What have you learned from your first users?', 'What would you do with the money?']),
  S('pitch_60', 'pitching', 2, 'solo', 'someone hearing the pitch for the first time', 'You have one minute to pitch, start to finish.',
    'Pitch {t} in about a minute. Go when you are ready.', ['What is the one thing you want me to remember?', 'Who would buy it first?', 'Why is it better than what they use now?', 'What proof do you have?', 'What happens next if I say yes?'], 60),
  S('pitch_skeptic', 'pitching', 3, 'conversation', 'a skeptical investor who doubts the market', 'The investor leans back and looks unconvinced.',
    'Honestly, I do not see why this is a big business. Convince me.', ['That sounds small. Why is it not?', 'What if a big company copies you?', 'Why has nobody done this already?', 'Your numbers seem early. Why should I trust them?', 'Give me one reason to say yes today.']),
  S('pitch_objection', 'pitching', 3, 'conversation', 'a buyer who raises an objection out of nowhere', 'The meeting was going well, then a sudden doubt.',
    'Wait, I heard something like this failed last year. Why would yours work?', ['What is different this time?', 'What happens if it does not work for us?', 'Who has tried it and stayed?', 'What is the risk for me?', 'Why should I not wait a year?']),
  // ---- storytelling
  S('story_happened', 'storytelling', 1, 'conversation', 'a friend who wants to hear what happened', 'Catching up with a friend.',
    'You said something happened this week. Go on, what happened?', ['Where were you when it started?', 'What did you do next?', 'How did you feel right then?', 'What happened in the end?', 'Would you do it the same way again?']),
  S('story_first_time', 'storytelling', 1, 'solo', 'a friend who is listening', 'A short story about a first time.',
    'Tell me about a first time you did something that mattered to you. About a minute.', ['Where and when was it?', 'What surprised you?', 'Who else was there?', 'What changed after that?', 'What would you tell yourself back then?'], 60),
  S('story_dull', 'storytelling', 2, 'conversation', 'a listener who gets bored easily', 'Someone who will drift off unless the story moves.',
    'Tell me about an ordinary day at work or school, but make me want to hear the end.', ['What was the one moment that stood out?', 'What was at stake?', 'Where did it turn?', 'What did you not expect?', 'What is the point of it, in one line?']),
  S('story_turn', 'storytelling', 2, 'solo', 'an audience of one', 'A story with a beginning, a turn and an end.',
    'Tell a short story where something went wrong and then turned around. About a minute.', ['What was the turn, exactly?', 'Who helped?', 'What did you learn?', 'How did it end?', 'Why does it still stick with you?'], 60),
  S('story_point', 'storytelling', 3, 'conversation', 'a colleague who asks why it matters', 'You want a story to make a point.',
    'Tell me a story that shows why you care about the work you do.', ['So what is the point?', 'Why that story and not another?', 'What would someone else take from it?', 'How does it end for you now?', 'Can you say the point in one sentence?']),
  S('story_stranger', 'storytelling', 3, 'solo', 'a stranger at a dinner table', 'A stranger asks what you are about.',
    'A stranger asks what you are about. Answer with one short story. About a minute.', ['Why that story?', 'What does it say about you?', 'What happened just after?', 'Who was the hardest person in it?', 'What would you change about it?'], 60),
  // ---- public speaking
  S('talk_short', 'public_speaking', 1, 'solo', 'an audience at a small meetup', 'A short talk, then questions from the room.',
    'Give a short talk on something you know well. About a minute, then I will ask a question.', ['What is the one idea you want people to leave with?', 'Can you give an example?', 'Who is this most useful for?', 'What do people get wrong about it?', 'Where can someone start?'], 60),
  S('talk_intro', 'public_speaking', 1, 'conversation', 'the host of an event introducing you', 'You are about to speak and the host turns to you.',
    'Before you start, tell the room who you are and what you will talk about.', ['Why this topic?', 'What should they listen for?', 'How long have you worked on it?', 'What is one thing that surprised you?', 'What do you hope they do afterwards?']),
  S('talk_questions', 'public_speaking', 2, 'conversation', 'someone in the audience with a question', 'Question time after your talk.',
    'Thanks for the talk. I did not quite follow your main point. Can you say it again, simply?', ['Can you give a real example?', 'How does that apply to someone like me?', 'What is the evidence for that?', 'What would you say to someone who disagrees?', 'What is the first step?']),
  S('talk_update', 'public_speaking', 2, 'solo', 'a room of people from other teams', 'A two minute update to people who do not know your work.',
    'Give the room a short update on something you are working on. About a minute.', ['Why should they care?', 'What do you need from them?', 'What changed since last time?', 'What is the biggest risk?', 'When will it be done?'], 60),
  S('talk_interrupt', 'public_speaking', 3, 'conversation', 'an audience member who interrupts', 'Halfway through your talk, a hand goes up.',
    'Sorry to cut in, but that does not match what I have seen. Can you back that up?', ['Fair, but what about the cases where it fails?', 'Can you get back to your main point?', 'Why should we believe that?', 'What would change your mind?', 'Can you sum up where you were?']),
  S('talk_hostile', 'public_speaking', 3, 'conversation', 'a tough panel moderator', 'A panel, and the moderator pushes.',
    'Let me push back: is this not just a trend that will pass?', ['What is your best evidence?', 'What would you say to the critics?', 'Where do you think you are wrong?', 'Give us one practical takeaway.', 'Say it in one sentence for the people at the back.']),
  // ---- interviews
  S('interview_about', 'interviews', 1, 'conversation', 'a friendly interviewer', 'The start of a job interview.',
    'Thanks for coming in. Tell me a bit about yourself.', ['Why this role?', 'What are you best at?', 'What is something you are working to improve?', 'Why are you looking now?', 'What do you want to learn here?']),
  S('interview_behaviour', 'interviews', 1, 'conversation', 'an interviewer asking about your past', 'A behavioural interview question.',
    'Tell me about a time you had to solve a problem with little help.', ['What exactly did you do?', 'What was the result?', 'What would you do differently?', 'Who else was involved?', 'How did you know it worked?']),
  S('interview_followup', 'interviews', 2, 'conversation', 'an interviewer who digs into details', 'The interviewer wants more than the headline.',
    'Tell me about a project you are proud of. I will want details.', ['What was your part, not the team\'s?', 'What went wrong along the way?', 'How did you measure it?', 'What did you decide that others did not?', 'What did it teach you?']),
  S('interview_conflict', 'interviews', 2, 'conversation', 'an interviewer asking about conflict', 'A question about working with others.',
    'Tell me about a time you disagreed with someone you worked with.', ['How did you raise it?', 'What did they say?', 'How did it end?', 'Would you handle it the same way?', 'What did you learn about yourself?']),
  S('interview_hard', 'interviews', 3, 'conversation', 'a sharp interviewer who pushes back', 'The interviewer is not convinced yet.',
    'Your background looks a bit different from what we need. Why should we hire you?', ['What would you do in your first month?', 'What is your biggest weakness, honestly?', 'Why did you leave your last thing?', 'What would your last manager say about you?', 'What is one thing you would change here?']),
  S('interview_curveball', 'interviews', 3, 'conversation', 'an interviewer with a curveball', 'An odd question to see how you think.',
    'Here is an odd one: how would you explain what you do to someone from a hundred years ago?', ['How would you check you got it right?', 'What would surprise them most?', 'What would you leave out?', 'Why that example?', 'Now say it in one sentence.']),
  // ---- everyday conversation
  S('chat_small', 'conversation', 1, 'conversation', 'someone you just met at a party', 'Small talk with a stranger.',
    'Hi, I do not think we have met. How do you know the host?', ['What do you do when you are not working?', 'Have you been anywhere good lately?', 'What are you looking forward to?', 'How was your week?', 'What got you into that?']),
  S('chat_plan', 'conversation', 1, 'conversation', 'a friend making weekend plans', 'Making a plan with a friend.',
    'We should do something this weekend. What are you thinking?', ['What time works for you?', 'Who else should come?', 'What if it rains?', 'Have you been there before?', 'What would make it a good day?']),
  S('chat_unfamiliar', 'conversation', 2, 'conversation', 'a curious neighbour', 'A neighbour asks about something you know and they do not.',
    'I keep hearing about the thing you work on. What is it, actually?', ['Why do people care about it?', 'How did you get into it?', 'What is the hardest part?', 'Would I like it?', 'What is a good way to start?']),
  S('chat_catchup', 'conversation', 2, 'conversation', 'an old friend you have not seen in a year', 'Catching up after a long time.',
    'It has been ages! What has changed for you?', ['What was the best part of the year?', 'And the hardest?', 'Who are you spending time with these days?', 'What are you excited about?', 'What should we do next time?']),
  S('chat_awkward', 'conversation', 3, 'conversation', 'someone who gives short answers', 'A conversation that keeps stalling.',
    'Yeah. Fine, I guess.', ['Hm, maybe.', 'Not really.', 'Why do you ask?', 'I do not know much about that.', 'What about you?']),
  S('chat_disagree', 'conversation', 3, 'conversation', 'a friend with a different view', 'A friendly disagreement over dinner.',
    'I think working from home makes people lazy. Change my mind.', ['But what about people who need structure?', 'Is that true for everyone?', 'What would you do if you ran the company?', 'Where do we actually agree?', 'So what is your bottom line?']),
  // ---- explaining ideas
  S('idea_kid', 'ideas', 1, 'conversation', 'a curious ten year old', 'A ten year old wants to understand.',
    'What do you do? Explain it like I am ten.', ['Why?', 'Can you give me an example?', 'Is it hard?', 'What happens if it breaks?', 'Can I do it too?']),
  S('idea_plain', 'ideas', 1, 'solo', 'someone new to the subject', 'Explain one idea in plain words.',
    'Explain {t} to someone who has never heard of it. About a minute.', ['What is the one word that sums it up?', 'What is a common mistake about it?', 'Where would I see it in daily life?', 'What should I read first?', 'Why does it matter to you?'], 60),
  S('idea_defend', 'ideas', 2, 'conversation', 'a thoughtful listener who questions your reasoning', 'Defend your reasoning.',
    'Pick an idea you believe in and explain why you think it is right.', ['What is the strongest argument against it?', 'How do you know?', 'Where might it not hold?', 'What would change your mind?', 'Can you give a concrete case?']),
  S('idea_listener', 'ideas', 2, 'conversation', 'an expert in a hurry', 'Same idea for a different listener.',
    'I know the field well and I have one minute. What is your idea?', ['What is new about it?', 'What does it rule out?', 'What is the evidence?', 'How would you test it?', 'What would you do next?']),
  S('idea_complex', 'ideas', 3, 'conversation', 'a smart friend outside your field', 'Make a hard idea simple without making it wrong.',
    'Explain the hardest part of what you do, and do not dumb it down.', ['Can you use a picture or comparison?', 'Where does the comparison break?', 'What do beginners get wrong?', 'Why is it hard?', 'Say it again in two sentences.']),
  S('idea_two', 'ideas', 3, 'solo', 'two listeners, a beginner and an expert', 'One explanation that works for both.',
    'Explain {t} in a way that works for a beginner and an expert at once. About a minute.', ['What would the expert want more of?', 'What would the beginner miss?', 'Which example works for both?', 'What would you cut?', 'What is the one line to remember?'], 60),
  // ---- work conversations
  S('work_update', 'professional', 1, 'conversation', 'your manager in a quick check-in', 'A five minute check-in.',
    'Quick one: where are you on your main project?', ['What is blocking you?', 'When will it be done?', 'What do you need from me?', 'What did you learn this week?', 'What is next?']),
  S('work_ask', 'professional', 1, 'conversation', 'a busy colleague you need help from', 'Asking a colleague for help.',
    'I have a minute. What do you need?', ['Why me?', 'How long would it take?', 'What happens if I cannot?', 'When do you need it?', 'What is in it for my team?']),
  S('work_feedback', 'professional', 2, 'conversation', 'a teammate whose work had problems', 'Giving feedback that is honest and kind.',
    'You wanted to talk about my last piece of work?', ['What exactly was wrong with it?', 'Was any of it good?', 'What should I do differently?', 'Why did nobody say this earlier?', 'How will we know it is better?']),
  S('work_negotiate', 'professional', 2, 'conversation', 'someone across the table in a negotiation', 'A negotiation over time or money.',
    'That is more than we planned for. What can you do on the price?', ['What would you give up for that?', 'Why is it worth that much?', 'What if we wait a quarter?', 'Can you do it faster for the same?', 'What is your final offer?']),
  S('work_hard', 'professional', 3, 'conversation', 'a colleague who is upset', 'A hard conversation that cannot wait.',
    'I heard you went over my head on this. Why?', ['Why did you not talk to me first?', 'How do you think that made me look?', 'What would you do differently?', 'How do we fix it?', 'Can I trust you on the next one?']),
  S('work_no', 'professional', 3, 'conversation', 'a senior person asking for more', 'Saying no to someone senior.',
    'I need you to take this on as well, by Friday.', ['Why not? Everyone is busy.', 'What would you drop instead?', 'What if I insist?', 'When could you do it?', 'Who else could?']),
  // ---- thinking on your feet
  S('feet_unexpected', 'on_your_feet', 1, 'conversation', 'someone with an unexpected question', 'A question you did not see coming.',
    'Quick question: what is the best decision you made this year?', ['Why that one?', 'What almost made you decide the other way?', 'What did it cost?', 'Would you make it again?', 'What is the next one?']),
  S('feet_whatif', 'on_your_feet', 1, 'conversation', 'a curious friend with what-if questions', 'A string of what-if questions.',
    'What if you had to do your work with no computer for a month?', ['What would you miss most?', 'What would get better?', 'Who would you call first?', 'What would you stop doing?', 'What if it were a year?']),
  S('feet_disagree', 'on_your_feet', 2, 'conversation', 'someone who disagrees with you on the spot', 'A disagreement you did not plan for.',
    'I think the way you work is a mistake. Why do you do it that way?', ['But is that not slower?', 'What if you are wrong?', 'Who else does it like you?', 'What would make you change?', 'So what is your answer in one line?']),
  S('feet_one_minute', 'on_your_feet', 2, 'solo', 'a host who hands you the microphone', 'Surprise: you have to say a few words.',
    'The host hands you the microphone: say a few words about why you are here today. About a minute.', ['What should people remember?', 'Who do you want to thank?', 'What is next for you?', 'What surprised you today?', 'What is one thing you would ask the room?'], 60),
  S('feet_rapid', 'on_your_feet', 3, 'conversation', 'a rapid-fire interviewer', 'Short questions, fast.',
    'Rapid fire. First: what are you working on, in one sentence?', ['Why that?', 'Biggest risk?', 'Best advice you got?', 'What would you cut?', 'One word for this year?']),
  S('feet_trap', 'on_your_feet', 3, 'conversation', 'someone who asks a loaded question', 'A question that tries to trap you.',
    'So you admit your idea does not really work yet?', ['That sounds like a yes.', 'Then why should anyone care now?', 'What is the evidence it ever will?', 'What would you say to someone who lost money on it?', 'Give me a straight answer.']),
  // ---- custom: the person's own words are the subject
  S('custom_explain', 'custom', 1, 'conversation', 'someone who wants to understand', 'A conversation about what you want to work on.',
    'Tell me about {t}. Where would you start?', ['What matters most about it?', 'Can you give an example?', 'What is hard about it?', 'What would you like to get better at?', 'What would good look like?']),
  S('custom_solo', 'custom', 1, 'solo', 'someone listening closely', 'One minute on your subject.',
    'Talk about {t} for about a minute, as you would for real.', ['What is the one thing to remember?', 'Who is it for?', 'What would you add with more time?', 'What part felt hardest?', 'What would you change?'], 60),
  S('custom_question', 'custom', 2, 'conversation', 'someone with a follow-up question', 'Questions about your subject.',
    'I have heard a little about {t}. Why does it matter to you?', ['How did you get into it?', 'What do people misunderstand?', 'What is the next step?', 'What would you tell a beginner?', 'Where could it go wrong?']),
  S('custom_listener', 'custom', 2, 'solo', 'a listener who knows nothing about it', 'Same subject, a new listener.',
    'Explain {t} to someone who knows nothing about it. About a minute.', ['What would they get wrong?', 'What example works best?', 'What did you leave out?', 'Why that order?', 'What is the one line?'], 60),
  S('custom_doubt', 'custom', 3, 'conversation', 'someone who doubts it', 'A listener who is not convinced.',
    'I am not sure {t} is worth the effort. Why is it?', ['What is the strongest reason?', 'What would change my mind?', 'What does it cost?', 'Who has done it well?', 'Give me your answer in one sentence.']),
  S('custom_unexpected', 'custom', 3, 'conversation', 'someone with an unexpected question', 'A question you did not expect.',
    'Here is one you did not expect: what is the hardest part of {t}?', ['Why is that the hardest?', 'What have you tried?', 'Who could help?', 'What would you do with more time?', 'What would you say to someone stuck there?']),
]);
const BY_ID = Object.freeze(Object.fromEntries(TABLE.map((s) => [s.id, s])));

// The first session of an objective: one 60 second turn, no help, no reply.
// A reassessment reuses the baseline's stored opener word for word.
const BASELINE_SEC = 60;
const BASELINE_OPENER = Object.freeze({
  pitching: 'In about 60 seconds, pitch {t} to someone hearing it for the first time.',
  storytelling: 'In about 60 seconds, tell me about something that happened to you recently.',
  public_speaking: 'In about 60 seconds, give a short talk on something you know well.',
  interviews: 'In about 60 seconds, tell me about yourself, as you would in an interview.',
  conversation: 'In about 60 seconds, tell me how your week has been, as you would to a friend.',
  ideas: 'In about 60 seconds, explain {t} to someone who has never heard of it.',
  professional: 'In about 60 seconds, explain what you are working on to a new colleague.',
  on_your_feet: 'Here is a question you did not expect: what would you change about where you live? Take about 60 seconds.',
  custom: 'In about 60 seconds, talk about {t} to someone new to it.',
});
const KINDS = Object.keys(BASELINE_OPENER);
function baseline(kind) {
  const k = KINDS.includes(kind) ? kind : 'custom';
  return Object.freeze({ id: k + '_baseline', kind: k, level: null, shape: 'solo', role: 'someone listening', setting: 'Your first practice: one minute, no help, so later ones can be compared.',
    opener: BASELINE_OPENER[k], followups: Object.freeze([]), solo: { seconds: BASELINE_SEC } });
}
function byId(id) {
  if (BY_ID[id]) return BY_ID[id];
  const m = /^(\w+)_baseline$/.exec(String(id || ''));
  if (m && KINDS.includes(m[1])) return baseline(m[1]);
  if (id === 'context') return CONTEXT;
  return null;
}
const CONTEXT = Object.freeze({ id: 'context', kind: 'custom', level: null, shape: 'solo', role: 'someone hearing it for real', setting: 'Practising your own material.',
  opener: 'Practice {t}, as you would for real.', followups: Object.freeze(['What is the one thing you want them to remember?', 'What part felt hardest?', 'What would you say if they pushed back?', 'How would you open it differently?', 'What would you cut?']),
  solo: { seconds: 90 } });

// The subject in the person's words: the objective's topic, else what its text
// is about, else a plain fallback.
function subject(objective) {
  if (!objective) return topicPhrase({});
  return topicPhrase({ topic: objective.topic, goal: { text: objective.text } });
}
const fill = (line, subj) => String(line || '').replace(/\{t\}/g, subj);

// Exchanges (person's turns) by session length; the clock still rules.
const EXCHANGES = Object.freeze({ 1: 1, 3: 3, 5: 5, 10: 8 });
function turnsFor(scene, minutes, kind) {
  if (kind === 'baseline' || kind === 'reassess') return 1;
  if (scene.shape === 'solo') return minutes <= 1 ? 1 : 2;
  return EXCHANGES[minutes] || 3;
}

const RECENT = 3;
const REASSESS_DAYS = 7;
const REASSESS_AFTER = 5;
// ctx: { objective (the row), sessions (this objective's ended ones, oldest
// first), plan (this objective's), notes (active, this objective's), today,
// context: { topic, text } | null }
// -> { scene, kind: 'baseline'|'reassess'|'revisit'|'scenario'|'context', opener, revisitNoteId, material }
function pick(ctx = {}) {
  const o = ctx.objective || { kind: 'custom', focus: 'point', level: { point: 1, shorter: 1, steady: 1, story: 1 } };
  const subj = subject(o);
  const sessions = ctx.sessions || [];
  const plan = ctx.plan || {};
  if (ctx.context && (ctx.context.topic || ctx.context.text)) {
    const named = String(ctx.context.topic || '').replace(/\s+/g, ' ').trim().slice(0, 80)
      .replace(/^(?:(?:can you |let me |i want to |i need to |help me |let's )?(?:practi[cs]e|rehearse|run through|work on|prepare(?: for)?)\s+)/i, '');
    const material = typeof ctx.context.text === 'string' && ctx.context.text.trim() ? ctx.context.text.trim().slice(0, 1500) : null;
    const opener = named ? 'Practice ' + toYou(named) + (material ? ', using what you pasted.' : ', as you would for real.') : 'Say what you pasted in your own words, as you would for real.';
    return { scene: CONTEXT, kind: 'context', opener: opener.slice(0, 160), revisitNoteId: null, material };
  }
  const base = sessions.find((s) => s.id === o.baseline) || null;
  if (!o.baseline || !base) {
    const scene = baseline(o.kind);
    return { scene, kind: 'baseline', opener: fill(scene.opener, subj), revisitNoteId: null, material: null };
  }
  const sinceCheck = sessions.filter((s) => s.at > base.at).length - lastCheckIndex(sessions, base);
  if ((plan.reassessDue && ctx.today && ctx.today >= plan.reassessDue) || sinceCheck >= REASSESS_AFTER) {
    const first = (base.rounds || [])[0];
    const scene = baseline(o.kind);
    return { scene, kind: 'reassess', opener: first && first.prompt ? first.prompt : fill(scene.opener, subj), revisitNoteId: null, material: null };
  }
  const level = (o.level && o.level[o.focus]) || 1;
  const recent = new Set(sessions.slice(-RECENT).map((s) => s.scenario).filter(Boolean));
  const mine = TABLE.filter((s) => s.kind === o.kind);
  const order = [...mine.filter((s) => s.level === level), ...mine.filter((s) => s.level < level).sort((a, b) => b.level - a.level), ...mine.filter((s) => s.level > level)];
  const scene = order.find((s) => !recent.has(s.id)) || order[0];
  const live = new Set((ctx.notes || []).filter((n) => n.status === 'active').map((n) => n.id));
  const due = (plan.revisit || []).filter((r) => ctx.today && r.due <= ctx.today && live.has(r.noteId))
    .sort((a, b) => (a.due < b.due ? -1 : a.due > b.due ? 1 : 0))[0];
  return { scene, kind: due ? 'revisit' : 'scenario', opener: fill(scene.opener, subj), revisitNoteId: due ? due.noteId : null, material: null };
}
// Sessions after the baseline up to and including the last reassessment.
function lastCheckIndex(sessions, base) {
  const after = sessions.filter((s) => s.at > base.at);
  let n = 0;
  after.forEach((s, i) => { if ((s.rounds || []).some((r) => r.kind === 'reassess')) n = i + 1; });
  return n;
}
// The set question for the step after `turn` (1-based), used when there is no AI.
function setQuestion(scene, turn, subj) {
  const list = scene.followups || [];
  if (!list.length) return null;
  return fill(list[(turn - 1) % list.length], subj);
}

// ---- the model's lines in role ------------------------------------------------------
const TONE = { gentle: 'Be warm and encouraging.', plain: 'Be plain and friendly.', direct: 'Be direct and brief.' };
const TURN_MAX = 1500;
const REPLY_FORM = Object.freeze({ react: 'one or two short sentences reacting to what they just said, in role, or null', ask: 'one short question, in role' });
// ctx: { scene, objective: { label, text }, subject, tone, notes: [text], turns: [{ who: 'nus'|'you', text }], opening }
function replyPrompt(ctx = {}) {
  const sc = ctx.scene || {};
  const system = [
    'You are playing a part in a speaking practice inside Nūs. Stay in role: ' + (sc.role || 'someone who wants to understand') + '.',
    'Setting: ' + (sc.setting || 'a conversation') + '.',
    ctx.opening ? 'Open the scene with one short question to start them talking. "react" is null.' : 'React briefly to what they just said, then ask one follow-up question that moves the scene on.',
    'Every line is meant to be spoken aloud: one or two short sentences each, plain words, no lists, no stage directions.',
    'Never coach, score or correct them here; that comes at the end. Never repeat their words back at length.',
    TONE[ctx.tone] || TONE.plain,
    'Reply with JSON only, with exactly these keys: react, ask.',
  ].join('\n');
  const turns = (ctx.turns || []).map((t) => (t.who === 'nus' ? 'You said: ' : 'They said: ') + String(t.text || '').slice(0, TURN_MAX));
  const user = [
    ctx.objective ? 'What they are practising: ' + String(ctx.objective.label || '') + (ctx.objective.text && ctx.objective.text !== ctx.objective.label ? ' (in their words: ' + String(ctx.objective.text).slice(0, 200) + ')' : '') : null,
    ctx.subject ? 'Subject: ' + ctx.subject : null,
    sc.opener ? 'The scene\'s usual first question: ' + fill(sc.opener, ctx.subject || '') : null,
    ...(ctx.notes || []).slice(0, 2).map((n) => 'Noticed before (do not mention it): ' + String(n).slice(0, 160)),
    turns.length ? 'The conversation so far:\n' + turns.join('\n') : 'Nothing has been said yet.',
  ].filter(Boolean).join('\n');
  return { system, user, form: REPLY_FORM, maxTokens: 160 };
}
const clipLine = (v, max) => {
  if (typeof v !== 'string') return null;
  const t = v.replace(/\s+/g, ' ').trim().replace(/^["'“”]+|["'“”]+$/g, '');
  if (!t || /^null$/i.test(t)) return null;
  const sentences = t.match(/[^.!?]+[.!?]*/g) || [t];
  const two = sentences.slice(0, 2).map((x) => x.trim()).join(' ').trim();
  return two.length <= max ? two : two.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
};
const norm = (s) => String(s || '').toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, ' ').replace(/\s+/g, ' ').trim();
// True when the line repeats `run` or more of the person's words in a row.
function echoes(line, words, run = 8) {
  const l = norm(line).split(' ').filter(Boolean);
  if (l.length < run || typeof words !== 'string' || !words.trim()) return false;
  const hay = ' ' + norm(words) + ' ';
  for (let i = 0; i + run <= l.length; i++) if (hay.includes(' ' + l.slice(i, i + run).join(' ') + ' ')) return true;
  return false;
}
// The model's { react, ask }, checked; null when it cannot be used.
function readReply(reply, { words = null, opening = false } = {}) {
  let r = reply;
  if (typeof r === 'string') {
    const a = r.indexOf('{'), b = r.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    try { r = JSON.parse(r.slice(a, b + 1)); } catch (_) { return null; }
  }
  if (!r || typeof r !== 'object') return null;
  const ask = clipLine(r.ask, 220);
  if (!ask) return null;
  let react = opening ? null : clipLine(r.react, 220);
  if (react && echoes(react, words)) react = null;
  if (echoes(ask, words)) return null;
  return { react, ask };
}

module.exports = {
  TABLE, BY_ID, KINDS, EXCHANGES, BASELINE_SEC, RECENT, REASSESS_DAYS, REASSESS_AFTER, TURN_MAX,
  byId, baseline, pick, subject, fill, setQuestion, turnsFor, replyPrompt, readReply, echoes,
};
