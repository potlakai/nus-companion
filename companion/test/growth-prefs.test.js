'use strict';
// Changing the speaking coach by talking (0.1.43, coach-prefs): the gate, the parser, the confirm
// rules, temporary against permanent, pause days, criticism, apply/undo/expire, and the promise that
// the reason a change came from is stored nowhere.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../src/growth/prefs');

// Monday, December 7 2026, 3 pm in New York (UTC-5). tz is minutes east of UTC.
const NOW = Date.UTC(2026, 11, 7, 20, 0);
const TZ = -300;
const MIN = 60 * 1000;
const parse = (s, o = {}) => P.parse(s, { now: NOW, tz: TZ, ...o });
const gate = (s, o = {}) => P.gate(s, { now: NOW, tz: TZ, ...o });
const inWindow = (s) => gate(s, { recentCoachCardAt: NOW - 30 * 1000 });

function fresh() {
  return {
    v: 1,
    skills: { speaking: { on: true, since: NOW - 86400000, goal: { text: 'explain my ideas clearly', at: NOW - 86400000 }, focus: 'point', topic: null,
      level: { point: 1, shorter: 1, steady: 1, story: 1 }, baseline: null,
      prefs: { minutes: 3, cues: { work: true, drift: true, morning: true }, maxPerDay: 2, moreThanOne: false, window: null, pauseUntil: null, tone: 'plain' } } },
    sessions: [], notes: [], plan: { speaking: { next: null, revisit: [], reassessDue: null } }, offers: [], changes: [],
    discovery: { tipsOff: false, caps: {} }, open: { session: null, trade: null },
  };
}
const roundTrip = (o) => JSON.parse(JSON.stringify(o)); // what store.read gives after a restart

// ---- two lists of sentences people say ---------------------------------------------------------
// [sentence, expected (partial), passes the gate with no coach card up]
const SAID = [
  ['make my speaking sessions shorter', { kind: 'change', setting: 'minutes', value: 1, confirm: false }, true],
  ['only approach me after 4 p.m.', { kind: 'change', setting: 'window', value: { from: '16:00', to: null }, temp: false, confirm: false }, false],
  ["I have exams this week, don't remind me until Friday", { kind: 'change', setting: 'pause', value: '2026-12-11', temp: true, until: '2026-12-11', confirm: false }, false],
  ['only coach me when I ask', { kind: 'change', setting: 'frequency', value: 'ask_only', confirm: true }, true],
  ['focus more on storytelling', { kind: 'change', setting: 'focus', value: 'story', confirm: true }, false],
  ['give me exercises about my actual business', { kind: 'change', setting: 'topic', value: 'my actual business', confirm: true }, false],
  ['give me more constructive feedback', { kind: 'change', setting: 'tone', value: 'direct', confirm: false }, false],
  ['what do you remember about my progress', { kind: 'question', which: 'remember' }, false],
  ['why are we working on this skill', { kind: 'question', which: 'why' }, false],
  ["show me what I've accomplished", { kind: 'question', which: 'done_so_far' }, false],
  ['forget that preference', { kind: 'forget', target: 'last_change' }, false],
];
function matches(got, want, label) {
  for (const [k, v] of Object.entries(want)) assert.deepEqual(got[k], v, label + ': ' + k + ' was ' + JSON.stringify(got[k]));
}
test("everyday sentences: each parses to the right intent, and every one passes the gate on a coach card", () => {
  for (const [s, want, alone] of SAID) {
    matches(parse(s, { current: fresh().skills.speaking.prefs }), want, s);
    assert.equal(inWindow(s), true, 'on a coach card: ' + s);
    assert.equal(gate(s), alone, 'no card: ' + s);
  }
});

// ---- everything supported in 0.1.43 ------------------------------------------------------------
const SUPPORTED = [
  // length
  ['make my practice 5 minutes', { setting: 'minutes', value: 5, confirm: false }],
  ['make my practice 1 minute', { setting: 'minutes', value: 1, confirm: false }],
  ['I want 10 minute speaking sessions', { setting: 'minutes', value: 10, confirm: false }],
  ['make my practice sessions three minutes long', { setting: 'minutes', value: 3, confirm: false }],
  ['make my practice 2 minutes', { setting: 'minutes', value: 1, confirm: true }],
  ['make my practice 30 minutes', { setting: 'minutes', value: 10, confirm: true }],
  ['shorter practice sessions please', { setting: 'minutes', value: 'down', confirm: false }],
  ['make my practice sessions longer', { setting: 'minutes', value: 'up', confirm: false }],
  ['the practice is too long', { setting: 'minutes', value: 'down', confirm: true }],
  // when
  ['only offer practice after 4 pm', { setting: 'window', value: { from: '16:00', to: null }, temp: false }],
  ['no practice offers before 10 am', { setting: 'window', value: { from: '10:00', to: null } }],
  ['no practice offers in the mornings', { setting: 'window', value: { from: '12:00', to: null } }],
  ["don't offer practice after 9 pm", { setting: 'window', value: { from: null, to: '21:00' } }],
  ['only offer practice between 2 and 6', { setting: 'window', value: { from: '14:00', to: '18:00' } }],
  ['only offer practice before noon', { setting: 'window', value: { from: null, to: '12:00' } }],
  ['offer practice any time', { setting: 'window', value: null }],
  ['only offer practice after 4 pm this week', { setting: 'window', value: { from: '16:00', to: null }, temp: true, until: '2026-12-14' }],
  // pause
  ['pause practice until Friday', { setting: 'pause', value: '2026-12-11', temp: true, until: '2026-12-11', confirm: false }],
  ['no practice this week', { setting: 'pause', value: '2026-12-14', temp: true }],
  ['no practice today', { setting: 'pause', value: '2026-12-08', temp: true }],
  ['pause practice', { setting: 'pause', value: '2026-12-08', temp: true }],
  ['pause practice for 3 days', { setting: 'pause', value: '2026-12-10' }],
  ['pause practice for two weeks', { setting: 'pause', value: '2026-12-21' }],
  ['pause practice until the 20th', { setting: 'pause', value: '2026-12-20' }],
  ['pause practice until January 5', { setting: 'pause', value: '2027-01-05' }],
  ['pause practice through Friday', { setting: 'pause', value: '2026-12-12' }],
  ['pause practice until next Monday', { setting: 'pause', value: '2026-12-14' }],
  ["don't remind me about practice until Monday", { setting: 'pause', value: '2026-12-14' }],
  ['resume practice', { setting: 'resume', value: true, confirm: false }],
  // how often
  ['offer practice less often', { setting: 'frequency', value: 'less', confirm: false }],
  ["don't offer me practice anymore", { setting: 'frequency', value: 'ask_only', confirm: true }],
  ['let me practise more than once a day', { setting: 'frequency', value: 'more_than_one', confirm: true }],
  ['offer practice twice a day', { setting: 'frequency', value: 'more', confirm: true }],
  // each cue by name
  ['turn off the morning practice line', { setting: 'cues', value: { morning: false }, confirm: true }],
  ['no practice offers when I open a feed', { setting: 'cues', value: { drift: false }, confirm: true }],
  ['no practice offers after long stretches', { setting: 'cues', value: { work: false }, confirm: true }],
  ['turn on the morning practice line again', { setting: 'cues', value: { morning: true }, confirm: true }],
  // tone
  ['make my practice feedback gentler', { setting: 'tone', value: 'gentle', confirm: false }],
  ['give me more direct feedback on my speaking', { setting: 'tone', value: 'direct', confirm: false }],
  ['keep my practice feedback plain', { setting: 'tone', value: 'plain', confirm: false }],
  // focus
  ['focus my practice on storytelling', { setting: 'focus', value: 'story', confirm: true }],
  ['focus my practice on being concise', { setting: 'focus', value: 'shorter', confirm: true }],
  ['work on my pace during practice', { setting: 'focus', value: 'steady', confirm: true }],
  ['focus my practice on one clear point', { setting: 'focus', value: 'point', confirm: true }],
  // topic
  ['make my practice about my business', { setting: 'topic', value: 'my business', confirm: true }],
  ['Use My Startup as the practice topic', { setting: 'topic', value: 'My Startup', confirm: true }],
  ['any topic for my practice', { setting: 'topic', value: null, confirm: true }],
  // goal
  ['my speaking goal is pitching my company to investors', { setting: 'goal', value: 'pitching my company to investors', confirm: true }],
  ['change my practice goal to job interviews', { setting: 'goal', value: 'job interviews', confirm: true }],
  // on and off, tips
  ['turn on speaking practice', { setting: 'coach_on', value: true, confirm: true }],
  ['coach me on my speaking', { setting: 'coach_on', value: true, confirm: true }],
  ['turn off speaking practice', { setting: 'coach_off', value: true, confirm: true }],
  ['stop coaching me', { setting: 'coach_off', value: true, confirm: true }],
  ['turn off practice tips', { setting: 'tips', value: false }],
  ['stop speaking practice for good', { setting: 'coach_off', value: true, confirm: true }],
  ['no more practice reminders', { setting: 'frequency', value: 'ask_only', confirm: true }],
  ['skip practice today', { setting: 'pause', value: '2026-12-08' }],
  ['pause coaching until monday', { setting: 'pause', value: '2026-12-14' }],
  ['set practice to 5 minutes', { setting: 'minutes', value: 5, confirm: false }],
].map(([s, w]) => [s, { kind: 'change', ...w }]);
const OTHER_KINDS = [
  ["let's practise", { kind: 'session', action: 'start', minutes: null }],
  ['start a 3 minute speaking practice', { kind: 'session', action: 'start', minutes: 3 }],
  ['Practise my pitch for Thursday', { kind: 'session', action: 'start', topic: 'my pitch for Thursday' }],
  ["I'm done practising", { kind: 'session', action: 'done' }],
  ['end the practice', { kind: 'session', action: 'done' }],
  ['stop speaking practice', { kind: 'session', action: 'done' }],
  ['cancel the practice', { kind: 'session', action: 'cancel' }],
  ['help me practise', { kind: 'session', action: 'start' }],
  ['can I practice now', { kind: 'session', action: 'start' }],
  ['let us practice our presentation for Monday', { kind: 'session', action: 'start', topic: 'our presentation for Monday' }],
  ['what do you remember about my speaking', { kind: 'question', which: 'remember' }],
  ['why am I practising this', { kind: 'question', which: 'why' }],
  ['what have I practised so far', { kind: 'question', which: 'done_so_far' }],
  ['open my growth', { kind: 'question', which: 'done_so_far' }],
  ['what can I change about practice', { kind: 'question', which: 'what_can_i_ask' }],
  ['forget my practice topic', { kind: 'forget', target: 'topic', confirm: true }],
  ['forget my speaking goal', { kind: 'forget', target: 'goal', confirm: true }],
  ['delete my last practice session', { kind: 'forget', target: 'last_session', confirm: true }],
  ['forget everything about my speaking', { kind: 'forget', target: 'all', confirm: true }],
  ['the practice is too generic', { kind: 'criticism', about: 'generic' }],
  ['these speaking exercises are boring', { kind: 'criticism', about: 'boring' }],
  ['the practice feedback is too harsh', { kind: 'criticism', about: 'harsh' }],
  ['you keep interrupting me with practice offers', { kind: 'criticism', about: 'timing' }],
  ['you misheard me during practice', { kind: 'criticism', about: 'misheard' }],
];
test('every supported sentence parses to the right intent and passes the gate with no card up', () => {
  for (const [s, want] of [...SUPPORTED, ...OTHER_KINDS]) {
    matches(parse(s), want, s);
    assert.equal(gate(s), true, 'gate: ' + s);
  }
});
test('bare forms count only on a coach card', () => {
  const bare = [
    ['make it 5 minutes', { setting: 'minutes', value: 5 }],
    ['not in the mornings', { setting: 'window', value: { from: '12:00', to: null } }],
    ['not today', { setting: 'pause', value: '2026-12-08' }],
    ['be gentler', { setting: 'tone', value: 'gentle' }],
    ['less often', { setting: 'frequency', value: 'less' }],
    ["I'm done", { kind: 'session', action: 'done' }],
    ["that's too generic", { kind: 'criticism', about: 'generic' }],
    ['you misheard me', { kind: 'criticism', about: 'misheard' }],
    ['undo that', { kind: 'forget', target: 'last_change' }],
  ];
  for (const [s, want] of bare) {
    assert.equal(gate(s), false, 'no card: ' + s);
    assert.equal(inWindow(s), true, 'card: ' + s);
    matches(parse(s), want, s);
  }
  // A card three minutes ago is no longer up.
  assert.equal(gate('make it 5 minutes', { recentCoachCardAt: NOW - 3 * MIN }), false);
  // A card time in the future (clock moved) does not open the window.
  assert.equal(gate('make it 5 minutes', { recentCoachCardAt: NOW + MIN }), false);
});

// ---- the gate: ordinary talk never becomes a setting ------------------------------------------
// Fix round 2: bad words about things that are not the coach. Never a criticism of the coach, with
// no card, in the asking window, or while a card is on screen.
const JUDGED_ELSEWHERE = [
  'this spreadsheet is useless', 'my practice exam was too hard', 'that meeting was a waste', 'the movie was too long', 'my soccer practice was terrible',
  'the bus was too slow', 'I hate Mondays', 'the lecture was pointless', 'my boss is so confusing', 'the wifi sucks today', 'do you think my essay is bad',
  'you know the weather app is useless', 'my piano practice session was awful', 'the coffee here is awful', 'that test was too easy', 'the new update is not helpful',
];
const MUST_NOT = [
  // reminders, timers, alarms (the app's own reminders feature)
  'remind me to call mom at 4', 'remind me at 4 to call mom', 'remind me to practice my speech at 5', 'remind me tomorrow at 9:30 am to submit lab 3',
  'remind me in 20 minutes to stretch', 'set a timer for 10 minutes', 'set a 5 minute timer', 'start a timer for 3 minutes', 'cancel the timer', 'what are my reminders',
  'can you remind me about soccer practice at 6', 'remind me to exercise after work', 'set an alarm for 7', 'stop reminding me to drink water',
  "don't remind me about the meeting until tomorrow", 'remind me every morning to take my meds', 'set a reminder for my practice exam on Friday',
  // rewrite and writing help
  'make this shorter', 'make this email shorter', 'make it shorter and friendlier', 'can you make my essay shorter', 'make my cover letter more direct',
  'be gentler with this message', 'rewrite this to be more concise', 'fix my grammar', 'make that paragraph less harsh', 'give me more constructive feedback on this essay',
  'this email is too long', 'keep your answers shorter', 'can you be more concise', 'make the summary 3 sentences', 'my essay is too generic',
  // done, finished
  "I'm done with this essay", "I'm finished with my homework", 'done', "I'm done for the day", 'that is it for the email',
  // quick commands and media
  'start Spotify', 'open Chrome', 'start a new document', 'launch zoom', 'play some music', 'pause', 'pause the music', 'skip this song', 'start my morning',
  'start practice mode in Valorant', 'open the practice folder', 'search for public speaking tips', 'go to youtube',
  // study
  'start a study session', 'quiz me on chapter 4', 'help me study for my exam', 'give me practice problems for calculus', 'make me a practice test',
  'give me exercises about fractions', 'I need more practice with derivatives', "let's practice Spanish vocabulary", 'practice questions for the SAT', 'do exercise 3 on this page',
  // practice that is not ours
  'I have soccer practice at 5', 'I have practice until 6', 'my practice got cancelled today', 'practice was moved to Friday', 'my piano practice is too long',
  'practice makes perfect', 'what are best practices for react', 'I practiced piano for an hour today', 'I want to practice guitar', 'I need to practice my presentation',
  'I have no practice until Friday', "it's not until Friday that I have practice", 'my coach said practice is at 5', 'email my coach that I am sick', 'book a coach ticket to London',
  'band practice runs late on Thursdays', 'is basketball practice still on today',
  // exercise, sessions
  'I need to exercise more', 'I did my exercises this morning', "what's a good exercise for back pain", 'my session expired', 'how long is my zoom session',
  'log out of all sessions', 'start a new chat session', 'the study sessions are too long',
  // memory, recall, the manual
  'what do you remember about me', 'forget that my dorm is Clark Hall', 'forget my work address', 'forget it', 'what did I do yesterday', 'where did I leave off',
  'what have I done today', 'what can I ask you', 'what can you do', 'how do I change the talk key', 'turn off speak replies', 'stop speaking', 'turn off hands',
  'is dictation on', 'remember that I prefer short answers', 'turn on focus guard', 'keep me off reels until friday', 'focus mode on',
  // chat and everything else
  'how do I get better at public speaking', 'give me tips for my interview', "what's the best way to tell a story", 'focus on the second paragraph',
  'my goal is to finish this essay tonight', 'my goal is to run a marathon', 'I want to get better at chess', 'be more direct', 'be gentler', 'only text me after 5',
  "I'll be free after 4 pm", 'no instagram until friday', "don't let me open tiktok until 5", 'pause the video until I am back', "I'm busy this week", 'no meetings this week',
  "don't ask me again", 'leave me alone', 'set my status to busy until friday', "what's on my calendar this week", 'my roommate annoys me', 'my professor is too harsh',
  'the movie was boring', 'I check my phone too often', 'you are so helpful', 'tell Pranav the voice is too slow', 'what time is it', 'where is the save button', 'summarize this page',
  'explain this error', "what's the weather tomorrow", 'add call the bank to my list', 'mark it done', 'lock the PC', 'volume up', 'shorter please',
  'the presentation is on Friday', 'how long should a pitch be', 'what is a good speaking pace', 'can you approach this problem differently',
  'make it five minutes long, the video I mean', 'my speech is in 5 minutes', 'I have 3 minutes before class', 'give me 10 minutes', 'wait 5 minutes',
  'I practice my speeches in Spanish', 'I hate practice', 'practice was great today', 'I want to practise more',
  'storytelling is my favorite part of the book', 'tell me a story', 'what is my goal for this week', 'is it too late to start my essay', 'only after you finish',
  // Review A (fix round 1): coach words in another sense.
  'Explain the speaking practice section of this PDF', 'Is speaking practice on the IELTS hard?', 'Can you find my speaking practice notes in Documents?',
  'Open my growth spreadsheet', 'I want to talk about my growth as a person', 'My growth this quarter was 20 percent', 'Search for speaking coach jobs near me',
  'Make the practice sessions on the calendar 5 minutes', 'Turn off coaching mode in VS Code', 'No more practice offers from Duolingo',
  // ten more in the same spirit
  'Show me my growth chart for the startup', 'What does speaking practice look like in Toastmasters?', 'Turn off practice mode in the game',
  'Set the coaching offers spreadsheet to read only', 'Find speaking coach reviews online', 'Is my speaking goal realistic for a TED talk?',
  'Stop the practice offers email from the gym', 'My growth mindset book says practice daily', 'Make the speaking practice section of my essay longer',
  'Can you explain why speaking practice helps anxiety?', 'Search my notes for speaking practice tips', 'Remove the coaching offers from my calendar',
  ...JUDGED_ELSEWHERE,
  '', '   ', null, undefined,
];
test('the gate: a long list of ordinary sentences never belongs to the coach', () => {
  const wrong = MUST_NOT.filter((s) => gate(s) !== false);
  assert.deepEqual(wrong, [], 'these became coach sentences');
  assert.ok(MUST_NOT.length >= 150, 'the list stays long: ' + MUST_NOT.length);
});
test('the gate: another feature\'s ask stays with that feature even right after a coach card', () => {
  const asks = ['remind me to call mom at 4', 'start Spotify', 'make this shorter', 'make this email shorter', 'set a timer for 5 minutes', 'open chrome', 'summarize this page',
    'keep me off reels for 20 minutes', 'turn off hands', 'pause the music', 'what do you remember about me', "I'm done with this essay", 'fix my grammar', 'where is the save button',
    "what's the weather", 'remind me to practise at 5', 'stop speaking', 'forget that my dorm is Clark Hall', 'give me exercises about fractions on this page', 'skip this song'];
  const wrong = asks.filter((s) => inWindow(s) !== false);
  assert.deepEqual(wrong, []);
});
test('the gate never throws on odd input', () => {
  for (const s of [123, {}, [], 'x'.repeat(2000), '???', '——', 'p.m. a.m.']) assert.equal(typeof gate(s), 'boolean');
});

// ---- temporary against permanent, and the local day -------------------------------------------
test('temporary against permanent: "until Friday" is temporary, "only after 4 pm" is not', () => {
  const p = parse('pause practice until Friday'), w = parse('only offer practice after 4 pm');
  assert.equal(p.temp, true); assert.equal(p.until, '2026-12-11');
  assert.equal(w.temp, false); assert.equal(w.until, null);
  const d = fresh();
  P.apply(d, p, { now: NOW, tz: TZ }); P.apply(d, w, { now: NOW, tz: TZ });
  const [lp, lw] = d.changes;
  assert.equal(lp.kind, 'pause'); assert.equal(lp.temp, true); assert.equal(lp.until, '2026-12-11');
  assert.equal(lw.kind, 'window'); assert.equal(lw.temp, false); assert.equal(lw.until, null);
});
test('days are local: 11 pm Sunday in New York is still Sunday', () => {
  const late = Date.UTC(2026, 11, 7, 4, 0); // Mon 04:00 UTC = Sun Dec 6, 11 pm in New York
  assert.equal(P.parse('no practice today', { now: late, tz: TZ }).value, '2026-12-07');
  assert.equal(P.parse('no practice this week', { now: late, tz: TZ }).value, '2026-12-07'); // Sunday: the new week starts tomorrow
  assert.equal(P.parse('no practice today', { now: late, tz: 0 }).value, '2026-12-08');
  assert.equal(P.parse('no practice today', { now: late, tz: 'America/New_York' }).value, '2026-12-07');
  // "until Friday" said on a Friday means next Friday.
  const fri = Date.UTC(2026, 11, 11, 15, 0);
  assert.equal(P.parse('pause practice until Friday', { now: fri, tz: TZ }).value, '2026-12-18');
});
test('a pause ends on the right local day, and writes a resume line by expiry', () => {
  const d = fresh();
  P.apply(d, parse('pause practice until Friday'), { now: NOW, tz: TZ });
  assert.equal(d.skills.speaking.prefs.pauseUntil, '2026-12-11');
  // Thursday 11:30 pm in New York, already Friday in UTC: still paused.
  assert.deepEqual(P.expire(d, Date.UTC(2026, 11, 11, 4, 30), { tz: TZ }), []);
  assert.equal(d.skills.speaking.prefs.pauseUntil, '2026-12-11');
  // Friday 12:30 am in New York: back.
  const out = P.expire(d, Date.UTC(2026, 11, 11, 5, 30), { tz: TZ });
  assert.equal(out.length, 1);
  assert.equal(d.skills.speaking.prefs.pauseUntil, null);
  const r = d.changes.at(-1);
  assert.equal(r.kind, 'resume'); assert.equal(r.by, 'expiry'); assert.equal(r.day, '2026-12-11'); assert.equal(r.major, true);
  assert.equal(d.changes[0].active, false);
  // Calling it again changes nothing.
  assert.deepEqual(P.expire(d, Date.UTC(2026, 11, 12, 15, 0), { tz: TZ }), []);
  // If the app was closed for days, the resume line still lands on the day the pause ended.
  const d2 = fresh();
  P.apply(d2, parse('pause practice until Friday'), { now: NOW, tz: TZ });
  P.expire(d2, Date.UTC(2026, 11, 15, 15, 0), { tz: TZ });
  assert.equal(d2.changes.at(-1).day, '2026-12-11');
});
test('a temporary window goes back to what it was on its day', () => {
  const d = fresh();
  P.apply(d, parse('only offer practice after 4 pm this week'), { now: NOW, tz: TZ });
  assert.deepEqual(d.skills.speaking.prefs.window, { from: '16:00', to: null });
  assert.deepEqual(P.expire(d, Date.UTC(2026, 11, 13, 20, 0), { tz: TZ }), []);
  const out = P.expire(d, Date.UTC(2026, 11, 14, 14, 0), { tz: TZ });
  assert.equal(out.length, 1);
  assert.equal(d.skills.speaking.prefs.window, null);
  assert.equal(out[0].kind, 'window'); assert.equal(out[0].by, 'expiry'); assert.equal(out[0].day, '2026-12-14');
  // A permanent change made since then is not undone by the old temporary one.
  const d2 = fresh();
  P.apply(d2, parse('offer practice less often this week'), { now: NOW, tz: TZ });
  P.apply(d2, parse('offer practice twice a day'), { now: NOW + MIN, tz: TZ });
  P.expire(d2, Date.UTC(2026, 11, 14, 14, 0), { tz: TZ });
  assert.equal(d2.skills.speaking.prefs.maxPerDay, 2);
});

// ---- confirm rules ----------------------------------------------------------------------------
test('confirm: only a pattern match on a small reversible setting is applied at once', () => {
  const now = ['make my practice 5 minutes', 'pause practice until Friday', 'only offer practice after 4 pm', 'offer practice less often', 'make my practice feedback gentler', 'no practice today', 'resume practice'];
  for (const s of now) assert.equal(parse(s).confirm, false, s);
  const ask = ['my speaking goal is pitching', 'only coach me when I ask', 'turn off speaking practice', 'turn on speaking practice', 'focus my practice on storytelling',
    'make my practice about my business', 'offer practice twice a day', 'let me practise more than once a day', 'turn off the morning practice line', 'make my practice 2 minutes', 'the practice is too long'];
  for (const s of ask) assert.equal(parse(s).confirm, true, s);
  // Everything the model read is confirmed.
  for (const j of [{ setting: 'minutes', value: 5 }, { setting: 'tone', value: 'gentle' }, { setting: 'pause', value: null, until: { weekday: 'friday' } }, { setting: 'window', value: { from: '16:00', to: null } }]) {
    const it = P.fromModel(JSON.stringify(j), { now: NOW, tz: TZ });
    assert.ok(it, JSON.stringify(j)); assert.equal(it.confirm, true);
  }
});

// ---- unsupported is honest ----------------------------------------------------------------------
test('a request we cannot do gets an honest answer, never a fake yes', () => {
  const cases = ['only offer practice on weekdays', 'pause practice for two hours', 'pause practice for 6 months', 'give me a score for my practice', 'coach me on Spanish',
    'focus my practice on eye contact', 'make my practice sessions shorter', 'only remind me about practice on my phone', 'no practice tomorrow', 'make the practice harder'];
  const d = fresh(); d.skills.speaking.prefs.minutes = 1;
  for (const s of cases) {
    const r = parse(s, { current: d.skills.speaking.prefs });
    assert.equal(r.kind, 'unsupported', s + ' -> ' + JSON.stringify(r));
    assert.ok(r.say && r.say.length < 140, s);
    assert.equal(gate(s), true, 'gate: ' + s);
  }
  assert.equal(P.CANT, "I can't change that yet.");
});

// ---- criticism ---------------------------------------------------------------------------------
test('a criticism changes nothing until the person taps an offer', () => {
  const d = fresh(); const before = roundTrip(d);
  for (const s of ['the practice is too generic', 'you keep interrupting me with practice offers', 'the practice feedback is too harsh', 'you misheard me during practice', 'these speaking exercises are boring']) {
    const r = parse(s);
    assert.equal(r.kind, 'criticism', s);
    assert.ok(Array.isArray(r.offers) && r.offers.length >= 1 && r.offers.length <= 3, s);
    for (const o of r.offers) assert.ok(o.label && o.intent, s);
  }
  assert.deepEqual(d, before);
  // Too harsh -> tap "Gentler feedback": now it changes, asked by Nūs and accepted.
  const offer = parse('the practice feedback is too harsh').offers[0];
  const res = P.apply(d, offer.intent, { now: NOW, by: 'nus_accepted', tz: TZ });
  assert.equal(d.skills.speaking.prefs.tone, 'gentle');
  assert.equal(res.change.by, 'nus_accepted');
  // "You interrupt too much" offers fewer offers, other times, or only when I ask.
  const t = parse('you keep interrupting me with practice offers');
  assert.deepEqual(t.offers.map((o) => o.intent.setting || o.intent.ask), ['frequency', 'window', 'frequency']);
  assert.equal(t.offers[2].intent.confirm, true);
  // "Too generic" offers exercises about real work.
  assert.equal(parse('the practice is too generic').offers[0].intent.ask, 'topic');
  // The answer to that question is read as the topic.
  const topic = parse('my bakery business', { expecting: 'topic' });
  assert.equal(topic.setting, 'topic'); assert.equal(topic.value, 'my bakery business'); assert.equal(topic.confirm, true);
});
test('"you misheard me" gives real steps and promises nothing', () => {
  const r = parse('you misheard me during practice');
  assert.equal(r.about, 'misheard');
  assert.equal(r.steps.length, 3);
  assert.match(r.steps.join(' '), /microphone/); assert.match(r.steps.join(' '), /speech model/);
  assert.ok(!/\b(?:will|promise|won'?t happen|never again)\b/i.test(r.say + r.steps.join(' ')));
  assert.equal(r.offers[0].intent.kind, 'open');
});

// ---- apply, restart, undo, change back ---------------------------------------------------------
test('apply then a restart-read gives the same preference and the same history', () => {
  const d = fresh();
  const res = P.apply(d, parse('make my practice 5 minutes'), { now: NOW, tz: TZ });
  assert.equal(res.say, 'Five-minute sessions from now on.');
  assert.equal(res.undoId, res.change.id);
  const back = roundTrip(d);
  assert.equal(back.skills.speaking.prefs.minutes, 5);
  assert.deepEqual(back.changes, [{ id: res.change.id, at: NOW, day: '2026-12-07', kind: 'minutes', from: 3, to: 5, by: 'you', temp: false, until: null, active: true, major: false }]);
  // The spoken change marks the length tip as used, for good.
  assert.equal(back.discovery.caps.coach_length.usedAt, NOW);
});
test('relative lengths resolve against the current one', () => {
  const d = fresh();
  assert.equal(P.apply(d, parse('make my speaking sessions shorter'), { now: NOW, tz: TZ }).change.to, 1);
  assert.equal(P.apply(d, parse('make my practice sessions longer'), { now: NOW + 1, tz: TZ }).change.to, 3);
  const r = P.apply(d, parse('make my practice 3 minutes'), { now: NOW + 2, tz: TZ });
  assert.equal(r.change, null); assert.match(r.say, /already 3 minutes/);
});
test('undo within a minute takes the line away; later, Change back adds a line', () => {
  const d = fresh();
  const a = P.apply(d, parse('make my practice 5 minutes'), { now: NOW, tz: TZ });
  const b = P.apply(d, parse('make my practice 10 minutes'), { now: NOW + 10000, tz: TZ });
  assert.equal(d.changes[0].active, false);
  const u = P.undo(d, b.undoId, NOW + 40000, { tz: TZ });
  assert.equal(u.removed, true);
  assert.equal(d.skills.speaking.prefs.minutes, 5);
  assert.equal(d.changes.length, 1);
  assert.equal(d.changes[0].active, true, 'the line it replaced is in effect again');
  // Two minutes later: Change back writes a new line.
  const c = P.undo(d, a.undoId, NOW + 2 * MIN, { tz: TZ });
  assert.equal(c.removed, false);
  assert.equal(d.skills.speaking.prefs.minutes, 3);
  assert.equal(d.changes.length, 2);
  assert.equal(d.changes[0].active, false);
  assert.deepEqual([d.changes[1].from, d.changes[1].to, d.changes[1].by], [5, 3, 'you']);
  assert.match(c.say, /^Changed back\./);
  // A line no longer in effect cannot be changed back; an unknown id is null.
  assert.equal(P.undo(d, a.undoId, NOW + 3 * MIN, { tz: TZ }).change, null);
  assert.equal(P.undo(d, 'nope', NOW, { tz: TZ }), null);
});
test('change back a pause: a resume line; change back "only when I ask": the cues come back', () => {
  const d = fresh();
  const p = P.apply(d, parse('pause practice until Friday'), { now: NOW, tz: TZ });
  const r = P.undo(d, p.undoId, NOW + 5 * MIN, { tz: TZ });
  assert.equal(d.skills.speaking.prefs.pauseUntil, null);
  assert.equal(r.change.kind, 'resume');
  const a = P.apply(d, parse('only coach me when I ask'), { now: NOW + 6 * MIN, tz: TZ });
  assert.equal(a.change.kind, 'cues');
  assert.deepEqual(d.skills.speaking.prefs.cues, { work: false, drift: false, morning: false });
  assert.equal(a.change.major, true);
  P.undo(d, a.undoId, NOW + 6 * MIN + 5000, { tz: TZ });
  assert.deepEqual(d.skills.speaking.prefs.cues, { work: true, drift: true, morning: true });
  // Within the minute, a pause undone is simply gone.
  const p2 = P.apply(d, parse('no practice today'), { now: NOW + 7 * MIN, tz: TZ });
  const r2 = P.undo(d, p2.undoId, NOW + 7 * MIN + 1000, { tz: TZ });
  assert.equal(r2.removed, true); assert.equal(d.skills.speaking.prefs.pauseUntil, null);
});
test('every setting applies to the right field', () => {
  const d = fresh(); const sp = d.skills.speaking;
  const go = (s, extra = {}) => P.apply(d, typeof s === 'string' ? parse(s) : s, { now: NOW, tz: TZ, ...extra });
  go('focus my practice on storytelling'); assert.equal(sp.focus, 'story');
  go('make my practice about my business'); assert.equal(sp.topic, 'my business');
  go('my speaking goal is pitching my company'); assert.deepEqual(sp.goal, { text: 'pitching my company', at: NOW });
  go('offer practice less often'); assert.equal(sp.prefs.maxPerDay, 1);
  go('let me practise more than once a day'); assert.equal(sp.prefs.moreThanOne, true);
  go('no practice offers when I open a feed'); assert.deepEqual(sp.prefs.cues, { work: true, drift: false, morning: true });
  go('give me more direct feedback on my speaking'); assert.equal(sp.prefs.tone, 'direct');
  go('turn off speaking practice'); assert.equal(sp.on, false);
  go('turn on speaking practice'); assert.equal(sp.on, true);
  const t = go('turn off practice tips'); assert.equal(d.discovery.tipsOff, true); assert.deepEqual([t.change.kind, t.change.from, t.change.to], ['tips', true, false]);
  P.undo(d, t.undoId, NOW + 1000, { tz: TZ }); assert.equal(d.discovery.tipsOff, false);
  go('turn off practice tips');
  const kinds = d.changes.map((l) => l.kind);
  assert.deepEqual(kinds, ['focus', 'topic', 'goal', 'frequency', 'frequency', 'cues', 'tone', 'coach_off', 'coach_on', 'tips']);
  assert.ok(d.changes.every((l) => typeof l.major === 'boolean'));
  assert.throws(() => P.apply(d, { kind: 'question', which: 'why' }, { now: NOW }));
  assert.throws(() => P.apply(d, { kind: 'change', setting: 'minutes', value: 'lots' }, { now: NOW }));
  // A pause for a day that has already come does nothing.
  assert.equal(P.apply(d, { kind: 'change', setting: 'pause', value: '2026-12-01', temp: true }, { now: NOW, tz: TZ }).change, null);
});

// ---- store the setting, never the reason --------------------------------------------------------
test('no reason text is stored anywhere, and no field holds the sentence', () => {
  const said = ["I have exams this week, don't remind me until Friday", 'I am so stressed about my thesis defense, pause practice until Friday',
    'because my boss yells at me, only offer practice after 4 pm', 'my therapist says I should go easy, make my practice feedback gentler'];
  const d = fresh();
  let t = NOW;
  for (const s of said) {
    const it = parse(s);
    assert.equal(it.kind, 'change', s);
    assert.ok(!JSON.stringify(it).toLowerCase().includes(s.toLowerCase().slice(0, 20)), 'intent holds the sentence: ' + s);
    P.apply(d, it, { now: t += MIN, tz: TZ });
  }
  const all = JSON.stringify(d).toLowerCase();
  for (const w of ['exam', 'stressed', 'thesis', 'boss', 'yells', 'therapist', 'because']) assert.ok(!all.includes(w), 'stored: ' + w);
  assert.equal(d.skills.speaking.prefs.pauseUntil, '2026-12-11');
});
test('scrub blanks old goal and topic words in the history', () => {
  const d = fresh();
  P.apply(d, parse('make my practice about my secret startup'), { now: NOW, tz: TZ });
  P.apply(d, parse('make my practice about my business'), { now: NOW + MIN, tz: TZ });
  const C = require('../src/growth/changes');
  assert.equal(C.scrub(d, 'my secret startup'), 2);
  assert.ok(!JSON.stringify(d.changes).includes('secret'));
  // Changing back to words that were removed cannot bring them back.
  const r = P.undo(d, d.changes[1].id, NOW + 10 * MIN, { tz: TZ });
  assert.match(r.say, /removed/);
  assert.equal(d.skills.speaking.topic, 'my business');
});

// ---- the one model call -------------------------------------------------------------------------
test('the model request holds the one sentence and nothing else', () => {
  const s = 'can my practice be in the evenings only';
  const r = P.modelRequest(s);
  assert.equal(r.user, s);
  assert.ok(!/\b(?:2026|december|goal|diary|memory|screen)\b/i.test(r.user));
  assert.ok(!/\d{4}-\d{2}-\d{2}/.test(r.system), 'no date in the request');
  assert.ok(r.system.length < 2500);
  assert.equal(P.modelRequest('x'.repeat(1000)).user.length, 300);
});
test('fromModel accepts only the fixed form, and confirms everything', () => {
  const o = { now: NOW, tz: TZ };
  assert.equal(P.fromModel('{"setting":"none"}', o), null);
  assert.equal(P.fromModel('not json', o), null);
  assert.equal(P.fromModel('{"setting":"minutes","value":7}', o), null);
  assert.equal(P.fromModel('{"setting":"tone","value":"angry"}', o), null);
  assert.equal(P.fromModel('{"setting":"volume","value":3}', o), null);
  assert.equal(P.fromModel('{"setting":"window","value":{"from":"25:00"}}', o), null);
  assert.equal(P.fromModel('{"setting":"cues","value":{"night":false}}', o), null);
  assert.equal(P.fromModel('{"setting":"tone","value":"plain","temp":true}', o), null, 'temporary with no end');
  const fenced = P.fromModel('Sure! ```json\n{"setting":"minutes","value":5}\n```', o);
  assert.equal(fenced.value, 5); assert.equal(fenced.confirm, true);
  const p = P.fromModel({ setting: 'pause', value: null, temp: true, until: { weekday: 'Friday' } }, o);
  assert.deepEqual([p.setting, p.value, p.temp, p.until], ['pause', '2026-12-11', true, '2026-12-11']);
  assert.equal(P.fromModel({ setting: 'pause', value: null, until: { days: 3 } }, o).value, '2026-12-10');
  // A goal or topic must be the person's own words.
  assert.equal(P.fromModel({ setting: 'topic', value: 'quantum physics' }, { ...o, text: 'use my bakery for the practice' }), null);
  assert.equal(P.fromModel({ setting: 'topic', value: 'my bakery' }, { ...o, text: 'use my bakery for the practice' }).value, 'my bakery');
  const w = P.fromModel({ setting: 'window', value: { from: '18:00', to: null } }, o);
  assert.deepEqual(w.value, { from: '18:00', to: null }); assert.equal(w.confirm, true);
});

// ---- copy ---------------------------------------------------------------------------------------
test('every line said back is plain: no em dashes, no game words', () => {
  const lines = [];
  const d = fresh();
  for (const [s] of [...SUPPORTED, ...OTHER_KINDS]) {
    const r = parse(s);
    if (r.say) lines.push(r.say);
    if (r.steps) lines.push(...r.steps);
    if (r.offers) for (const o of r.offers) lines.push(o.label, o.intent.say || '');
    if (r.kind === 'change') { const x = P.apply(roundTrip(d), r, { now: NOW, tz: TZ }); lines.push(x.say); }
  }
  for (const s of ['only offer practice on weekdays', 'pause practice for two hours', 'give me a score for my practice', 'coach me on Spanish']) lines.push(parse(s).say);
  for (const l of lines) {
    assert.ok(!/[—–]/.test(l), 'dash: ' + l);
    assert.ok(!/\b(?:xp|streak|level up|points|great job|amazing)\b/i.test(l), 'game or praise word: ' + l);
    assert.ok(l.length <= 160, 'short: ' + l);
  }
  assert.ok(lines.length > 80);
});

// ---- fix round 1 (review A) -----------------------------------------------------------------------
test('S2: a bare hour is confirmed first, and a negated "before" means the morning', () => {
  const cases = [
    ["Don't offer practice before 7", { from: '07:00', to: null }, true],
    ['No practice offers before 6', { from: '06:00', to: null }, true],
    ["Don't offer practice after 9", { from: null, to: '21:00' }, true],
    ['Only offer practice after 8', { from: '08:00', to: null }, true],
    ['Only offer practice between 2 and 6', { from: '14:00', to: '18:00' }, true],
    ['No practice offers before 10 am', { from: '10:00', to: null }, false],
    ['Only offer practice after 4 pm', { from: '16:00', to: null }, false],
    ['Only offer practice after noon', { from: '12:00', to: null }, false],
    ['Only offer practice before 19:00', { from: null, to: '19:00' }, false],
  ];
  for (const [said, value, confirm] of cases) {
    const it = parse(said);
    assert.equal(it.setting, 'window', said); assert.deepEqual(it.value, value, said); assert.equal(it.confirm, confirm, said);
    assert.equal(it.say.endsWith('?'), confirm, said + ': ' + it.say);
  }
});

test('M1: goal and topic keep the setting and drop the reason', () => {
  const t = parse('Make my practice about my startup because I have a demo day with investors next week');
  assert.equal(t.value, 'my startup');
  assert.equal(parse('use my thesis as the practice topic').value, 'my thesis');
  assert.equal(parse('change my practice topic to job interviews since I graduate in May').value, 'job interviews');
  assert.equal(parse('change my practice topic to my pitch so that investors understand').value, 'my pitch');
  const g = parse('I want to get better at speaking in meetings because my boss humiliated me in front of everyone');
  assert.equal(g.setting, 'objective_add'); assert.equal(g.value.kind, 'professional'); // round 2: an objective
  assert.equal(parse('my speaking goal is pitching cause I am raising money').value, 'pitching');
  assert.equal(parse('my startup Nūs because demo day', { expecting: 'topic' }).value, 'my startup Nūs');
  const m = P.fromModel({ setting: 'goal', value: 'pitching because my boss yells' }, { now: NOW, tz: TZ, text: 'my speaking goal should be pitching because my boss yells' });
  assert.equal(m.value, 'pitching');
  for (const it of [t, g, m]) assert.ok(!/because|boss|investors|demo day/i.test(JSON.stringify(it.value)), JSON.stringify(it.value));
});

test('M7: a day open to two readings is confirmed with its date', () => {
  const p = parse('Pause practice until next Friday'); // said on Monday Dec 7
  assert.equal(p.value, '2026-12-18'); assert.equal(p.confirm, true); assert.match(p.say, /Friday, December 18\?$/);
  assert.equal(parse('Pause practice until Friday').confirm, false);
  assert.equal(parse('Pause practice until next Monday').confirm, true);
  const sat = Date.UTC(2026, 11, 12, 15, 0);
  assert.equal(P.parse('pause practice until next Friday', { now: sat, tz: TZ }).value, '2026-12-18');
  const sunLate = Date.UTC(2026, 11, 7, 4, 30); // Sunday 11:30 pm in New York
  const w = P.parse('No practice this week', { now: sunLate, tz: TZ });
  assert.equal(w.value, '2026-12-07'); assert.equal(w.confirm, true); assert.match(w.say, /Monday, December 7\?$/);
  assert.equal(P.parse('No practice this weekend', { now: sunLate, tz: TZ }).confirm, true);
  const wed = Date.UTC(2026, 11, 9, 15, 0);
  assert.equal(P.parse('No practice this week', { now: wed, tz: TZ }).confirm, false);
  assert.equal(P.parse('Offer practice less often this week', { now: sunLate, tz: TZ }).confirm, true);
  assert.equal(P.parse('Only offer practice after 4 pm this week', { now: sunLate, tz: TZ }).confirm, true);
});

test('M8: on a card, a bare form applies at once only when the card asked that question', () => {
  for (const s of ['only after 8 pm', 'after lunch', 'not in the mornings', 'make it 5 minutes', 'be gentler', 'less often']) {
    assert.equal(inWindow(s), true, s);
    const it = parse(s);
    assert.equal(it.confirm, true, s); assert.ok(it.say.endsWith('?'), it.say);
  }
  assert.equal(parse('after lunch', { expecting: 'window' }).confirm, false);
  assert.equal(parse('only after 8 pm', { expecting: 'window' }).confirm, false);
  assert.equal(parse('make it 5 minutes', { expecting: 'minutes' }).confirm, false);
  assert.equal(parse('after lunch', { expecting: 'topic' }).confirm, true);
  // Still at once: declining an offer, a sentence that names practice, one said to the coach.
  assert.equal(parse('not today').confirm, false);
  assert.equal(parse('only offer practice after 4 pm').confirm, false);
  assert.equal(parse('only approach me after 4 p.m.').confirm, false);
});

test('B2: deleting the goal or topic blanks every line of that kind; editing keeps history', () => {
  const C = require('../src/growth/changes');
  const d = fresh();
  P.apply(d, parse('my speaking goal is pitch my secret startup'), { now: NOW, tz: TZ });
  P.apply(d, parse('my speaking goal is job interviews'), { now: NOW + MIN, tz: TZ });
  assert.ok(JSON.stringify(d.changes).includes('secret'), 'an edit keeps the old words');
  P.apply(d, parse('make my practice about my lab project'), { now: NOW + 2 * MIN, tz: TZ });
  P.apply(d, parse('make my practice about my thesis'), { now: NOW + 3 * MIN, tz: TZ });
  const r = P.forgetValue(d, 'goal', { now: NOW + 4 * MIN, tz: TZ });
  assert.equal(d.skills.speaking.goal, null);
  assert.ok(r.change && r.scrubbed >= 3);
  for (const l of d.changes.filter((x) => x.kind === 'goal')) for (const v of [l.from, l.to]) assert.ok(v == null || v === 'removed', JSON.stringify(l));
  assert.ok(!/secret|interviews|explain my ideas/.test(JSON.stringify(d)));
  assert.ok(JSON.stringify(d).includes('lab project'), 'topic lines untouched');
  // "any topic" deletes the topic: every topic line blanked too.
  P.apply(d, parse('any topic for my practice'), { now: NOW + 5 * MIN, tz: TZ });
  assert.equal(d.skills.speaking.topic, null);
  assert.ok(!/lab project|thesis/.test(JSON.stringify(d)));
  // Forgetting twice, or with nothing set, is harmless.
  assert.equal(P.forgetValue(d, 'topic', { now: NOW + 6 * MIN, tz: TZ }).change, null);
  assert.throws(() => P.forgetValue(d, 'minutes', { now: NOW }));
  assert.equal(typeof C.scrubKind, 'function');
});

// ---- fix round 2 (privacy review B1, B2) ------------------------------------------------------------
const CARD_UP = { cardUp: true }; // a card on screen, the asking window closed
test('round 2: a sixth criticism family, other, with four offers and nothing changed', () => {
  const said = ['your exercises are useless', 'I hate your feedback', 'the feedback did not help', 'this session was a waste of time', 'you are useless',
    'your practice prompts make no sense', 'the practice was too easy', 'your coaching sucks', 'that feedback was useless quixotic marmoset', 'your advice is confusing'];
  for (const x of said) {
    const c = parse(x);
    assert.equal(c.kind, 'criticism', x); assert.equal(c.about, 'other', x);
    assert.equal(c.say, 'Thanks for telling me. What should change?');
    assert.deepEqual(c.offers.map((o) => o.label), ['Shorter sessions', 'Gentler feedback', 'Use my real work', 'Fewer offers']);
    assert.deepEqual(c.offers.map((o) => o.intent.setting || o.intent.ask), ['minutes', 'tone', 'topic', 'frequency']);
    assert.ok(!JSON.stringify(c).toLowerCase().includes(x.toLowerCase().slice(0, 15)), 'the sentence is not in the intent');
  }
  // The five families and the settings still win.
  assert.equal(parse('your feedback is too harsh').about, 'harsh');
  assert.equal(parse('the practice is too long').setting, 'minutes');
  // A bare "that was ..." counts only on a card.
  assert.equal(parse('that was useless', { loose: false }).kind, 'unsure');
  assert.equal(parse('that was useless').about, 'other');
  assert.equal(parse("that's not bad").kind, 'unsure');
  for (const x of JUDGED_ELSEWHERE) {
    assert.notEqual(parse(x).kind, 'criticism', x);
    assert.equal(gate(x, CARD_UP), false, 'card up: ' + x);
    assert.equal(inWindow(x), false, 'window: ' + x);
  }
});

test('round 2: cardUp lets through a criticism and nothing else', () => {
  for (const x of ['your feedback is too harsh', 'you misheard me', 'that was useless', 'that feedback was useless quixotic marmoset', "that's too generic", 'this is boring']) {
    assert.equal(gate(x), false, 'no card: ' + x);
    assert.equal(gate(x, CARD_UP), true, 'card up: ' + x);
  }
  for (const x of ['cancel', 'not today', "don't remind me until friday", 'make it 5 minutes', "I'm done", 'be gentler', 'after lunch', 'undo that', 'start Spotify']) {
    assert.equal(gate(x, CARD_UP), false, 'card up: ' + x);
  }
  assert.equal(gate('your feedback is too harsh', { cardUp: 'yes' }), false, 'only true counts');
  // The asking window still reads everything a card can ask.
  assert.equal(gate('not today', { ...CARD_UP, recentCoachCardAt: NOW - 30 * 1000 }), true);
  // With a coach word, a criticism needs no card.
  assert.equal(gate('your practice feedback was useless quixotic marmoset'), true);
  assert.equal(parse('your practice feedback was useless quixotic marmoset').about, 'other');
});

test('round 2: "stop making my practice about my dad\'s cancer" goes back to the goal and keeps no words', () => {
  const x = "stop making my practice about my dad's cancer";
  assert.equal(gate(x), true);
  const it = parse(x);
  assert.deepEqual([it.kind, it.setting, it.value, it.confirm], ['change', 'topic', null, true]);
  assert.ok(!/cancer|dad/i.test(JSON.stringify(it)));
  for (const y of ['stop basing the exercises on my divorce', "don't make my practice about work", 'stop using my ex in my practice']) {
    const z = parse(y);
    assert.deepEqual([z.setting, z.value], ['topic', null], y);
  }
  const d = fresh();
  P.apply(d, parse('make my practice about my dad'), { now: NOW, tz: TZ });
  P.apply(d, it, { now: NOW + MIN, tz: TZ });
  assert.equal(d.skills.speaking.topic, null);
  assert.ok(!/dad/.test(JSON.stringify(d)), 'every topic line blanked');
});

test('round 2: the model can say criticism or unsupported; none means not about the coach', () => {
  const o = { now: NOW, tz: TZ };
  const c = P.fromModel('{"setting":"criticism"}', o);
  assert.equal(c.kind, 'criticism'); assert.equal(c.about, 'other'); assert.equal(c.offers.length, 4);
  assert.deepEqual(P.fromModel({ setting: 'unsupported', temp: true }, o), { kind: 'cant', say: P.CANT });
  assert.equal(P.fromModel('{"setting":"none"}', o), null);
  assert.match(P.SYSTEM, /"setting":"criticism"/);
  assert.match(P.SYSTEM, /"setting":"unsupported"/);
  assert.match(P.SYSTEM, /none"\} only when the sentence is not about the coach at all/);
  const r = P.modelRequest('x');
  assert.ok(r.form.setting.includes('criticism') && r.form.setting.includes('unsupported') && r.form.setting.includes('none'));
  assert.ok(!/[\u2013\u2014]/.test(P.SYSTEM));
});

// ---- round 2: several objectives, recommend, voice and caption (INTERFACES-V2 section 7) ----------
function fresh2() {
  const d = fresh();
  const sp = d.skills.speaking;
  delete sp.goal; delete sp.focus; delete sp.topic; delete sp.level; delete sp.baseline;
  sp.prefs.voice = true; sp.prefs.caption = true;
  sp.objectives = [
    { id: 'o1', kind: 'pitching', text: 'Pitching', status: 'active', pausedUntil: null, primary: true, since: NOW - 86400000, focus: 'point', topic: null, level: { point: 1, shorter: 1, steady: 1, story: 1 }, baseline: null },
    { id: 'o2', kind: 'interviews', text: 'Interviews', status: 'active', pausedUntil: null, primary: false, since: NOW - 86400000, focus: 'point', topic: null, level: { point: 1, shorter: 1, steady: 1, story: 1 }, baseline: null },
    { id: 'o3', kind: 'custom', text: 'Leading my robotics team', status: 'active', pausedUntil: null, primary: false, since: NOW - 86400000, focus: 'point', topic: null, level: { point: 1, shorter: 1, steady: 1, story: 1 }, baseline: null },
  ];
  return d;
}
const OBJS = () => fresh2().skills.speaking.objectives;
const parse2 = (s, o = {}) => parse(s, { objectives: OBJS(), ...o });
const ref = (it) => (it.kind === 'session' ? it.objective : it.value);

test('round 2: his five examples and every section 7 sentence parse, and pass the gate with no card', () => {
  const cases = [
    ["Let's work on pitching today", 'session', { id: 'o1', kind: 'pitching' }],
    ['practise storytelling', 'session', { id: null, kind: 'storytelling' }],
    ['I also want to get better at storytelling', 'objective_add', { kind: 'storytelling' }, false],
    ['Switch my main focus to public speaking', 'objective_primary', { id: null, kind: 'public_speaking' }, false],
    ['Make interviews my main objective', 'objective_primary', { id: 'o2', kind: 'interviews' }, false],
    ['Pause interview practice for now', 'objective_pause', { id: 'o2' }, false],
    ['Pause interview practice until Friday', 'objective_pause', { id: 'o2' }, false],
    ['Resume interviews', 'objective_resume', { id: 'o2' }, false],
    ['Stop working on interviews', 'objective_remove', { id: 'o2' }, true],
    ['remove pitching', 'objective_remove', { id: 'o1' }, true],
    ['Pause my robotics team practice', 'objective_pause', { id: 'o3', kind: 'custom' }, false],
    ['Speak to me in practice', 'voice', true, false],
    ["Don't speak in practice", 'voice', false, false],
    ['Hide what you heard in practice', 'caption', false, false],
    ['Show what you heard during practice', 'caption', true, false],
  ];
  for (const [said, what, want, confirm] of cases) {
    const it = parse2(said);
    assert.equal(gate(said, { objectives: OBJS() }), true, 'gate: ' + said);
    if (what === 'session') { assert.equal(it.kind, 'session', said); assert.equal(it.action, 'start'); }
    else { assert.equal(it.kind, 'change', said); assert.equal(it.setting, what, said); assert.equal(it.confirm, confirm, said); }
    if (want && typeof want === 'object') for (const [k, v] of Object.entries(want)) assert.equal(ref(it)[k], v, said + ': ' + k);
    else assert.equal(it.value, want, said);
    assert.ok(typeof (it.say || '') === 'string');
  }
  assert.equal(parse2('Pause interview practice until Friday').until, '2026-12-11');
  assert.equal(parse2('Pause interview practice for now').until, null);
  for (const q of ['What do you think I should practise today?', 'What should I practise today?', 'what should I work on', 'what do you recommend I practise']) {
    assert.deepEqual(parse(q), { kind: 'question', which: 'recommend' }, q);
  }
  assert.equal(gate('What should I practise today?'), true);
  assert.equal(gate('what should I work on'), false, 'no coach word: only on a card');
  assert.equal(inWindow('what should I work on'), true);
  // Every session start names an objective or null.
  assert.equal(parse("let's practise").objective, null);
  // A custom one by its words, only with a coach word or when it is theirs.
  const c = parse('I also want to practise leading my robotics team');
  assert.deepEqual([c.setting, c.value.kind, c.value.label, c.confirm], ['objective_add', 'custom', 'leading my robotics team', true]);
  assert.equal(parse('Pause my robotics team practice').kind === 'change' && parse('Pause my robotics team practice').setting === 'objective_pause', false, 'not one of theirs without the list');
});

test('round 2: kinds by label or a short fixed list; anything else is custom by its own words', () => {
  const cases = [['pitching', 'pitching'], ['my investor pitch', 'pitching'], ['storytelling', 'storytelling'], ['public speaking', 'public_speaking'], ['presentations', 'public_speaking'],
    ['job interviews', 'interviews'], ['small talk', 'conversation'], ['explaining ideas', 'ideas'], ['negotiating', 'professional'], ['speaking in meetings', 'professional'],
    ['thinking on my feet', 'on_your_feet'], ['interview practice', 'interviews']];
  for (const [said, kind] of cases) assert.equal(P.kindOf(said).kind, kind, said);
  assert.deepEqual(P.kindOf('Leading my robotics team'), { kind: 'custom', label: 'Leading my robotics team', text: 'Leading my robotics team' });
  assert.equal(P.kindOf('Leading my team because my boss left').text, 'Leading my team');
  assert.equal(P.kindOf(''), null);
  assert.equal(P.kindOf('pitching').label, 'Pitching');
  assert.deepEqual(P.KINDS_V2, ['pitching', 'storytelling', 'public_speaking', 'interviews', 'conversation', 'ideas', 'professional', 'on_your_feet', 'custom']);
});

const MUST_NOT_V2 = [
  "let's work on the deck today", 'pause the video', 'switch focus to the other window', 'I want to get better at chess', 'I also want to get better at cooking',
  'resume the download', 'remove the background', 'stop working on the essay', 'what should I eat today', 'what should I do today', 'switch my main monitor to the left',
  'add milk to my list', 'add pitching to my calendar', 'pause the music until friday', 'let\'s work on the slides', 'practise piano', 'I need to practise my lines for the play',
  'speak to me in Spanish', 'hide the sidebar', "don't speak so loud", 'show me what you heard on the radio', 'what should I work on next in this spreadsheet',
  'make the presentation my main tab', 'pause the download until tomorrow', 'remove my calendar event', "I'm done with the report", 'stop practising piano so loud',
  'resume the game', 'let\'s work on the budget today', 'drop the table', 'take a break from email', 'put my phone on hold', 'show the words on the page',
  'turn off the captions on this video', 'start the meeting', 'skip this song', 'what do you think I should eat',
];
test('round 2: ordinary talk with these words never becomes an objective or a switch', () => {
  const wrong = MUST_NOT_V2.filter((s) => gate(s, { objectives: OBJS() }) !== false);
  assert.deepEqual(wrong, [], 'these became coach sentences');
  assert.ok(MUST_NOT_V2.length >= 35);
  for (const s of MUST_NOT_V2) {
    const it = parse2(s, { loose: false });
    assert.ok(!(it.kind === 'change' && (/^objective_/.test(it.setting) || it.setting === 'voice' || it.setting === 'caption')), s + ' -> ' + JSON.stringify(it));
    assert.ok(!(it.kind === 'session' && it.objective), s);
  }
});

test('round 2: apply writes objectives and their lines; one main; at most 8', () => {
  const d = fresh2();
  const C = require('../src/growth/changes');
  let r = P.apply(d, parse2('I also want to get better at storytelling'), { now: NOW, tz: TZ });
  const st = d.skills.speaking.objectives.find((o) => o.kind === 'storytelling');
  assert.ok(st && st.status === 'active' && st.primary === false && st.text === 'Storytelling');
  assert.equal(r.change.kind, 'objective_added'); assert.equal(r.change.major, true); assert.equal(r.undoId, r.change.id);
  assert.match(r.say, /^Added Storytelling\./);
  assert.match(P.apply(d, parse2('I also want to get better at storytelling', { objectives: d.skills.speaking.objectives }), { now: NOW, tz: TZ }).say, /already/);
  r = P.apply(d, parse2('Switch my main focus to storytelling', { objectives: d.skills.speaking.objectives }), { now: NOW + MIN, tz: TZ });
  assert.deepEqual(d.skills.speaking.objectives.filter((o) => o.primary).map((o) => o.kind), ['storytelling']);
  assert.equal(r.change.from.id, 'o1'); assert.equal(C.describe(r.change), 'Main objective: Pitching to Storytelling');
  // A main one that is not there yet is added, then made main.
  P.apply(d, parse2('Switch my main focus to public speaking'), { now: NOW + 2 * MIN, tz: TZ });
  assert.equal(d.skills.speaking.objectives.find((o) => o.primary).kind, 'public_speaking');
  assert.deepEqual(d.changes.slice(-2).map((l) => l.kind), ['objective_added', 'objective_primary']);
  // At most 8 not removed.
  for (const k of ['conversation', 'ideas', 'professional', 'on_your_feet']) P.apply(d, { kind: 'change', setting: 'objective_add', value: { id: null, kind: k, label: k } }, { now: NOW + 3 * MIN, tz: TZ });
  assert.equal(d.skills.speaking.objectives.filter((o) => o.status !== 'removed').length, 8);
  const full = P.apply(d, { kind: 'change', setting: 'objective_add', value: { id: null, kind: 'custom', label: 'chess openings' } }, { now: NOW + 4 * MIN, tz: TZ });
  assert.equal(full.change, null); assert.match(full.say, /8 objectives/);
  // The first objective added to an empty list is the main one.
  const e = fresh2(); e.skills.speaking.objectives = [];
  P.apply(e, parse('I want to get better at interviews'), { now: NOW, tz: TZ });
  assert.equal(e.skills.speaking.objectives[0].primary, true);
});

test('round 2: an objective pause ends on its day like the v1 pause; resume and remove', () => {
  const d = fresh2();
  const C = require('../src/growth/changes');
  P.apply(d, parse2('Pause interview practice until Friday'), { now: NOW, tz: TZ });
  const iv = () => d.skills.speaking.objectives.find((o) => o.id === 'o2');
  assert.deepEqual([iv().status, iv().pausedUntil], ['paused', '2026-12-11']);
  assert.equal(C.describe(d.changes[0]), 'Interviews paused until Friday, December 11');
  assert.deepEqual(C.upcoming(d, '2026-12-07').map((u) => [u.day, u.kind]), [['2026-12-11', 'objective_back']]);
  assert.deepEqual(P.expire(d, Date.UTC(2026, 11, 11, 4, 0), { tz: TZ }), [], 'Thursday 11 pm in New York: still paused');
  const back = P.expire(d, Date.UTC(2026, 11, 11, 15, 0), { tz: TZ });
  assert.equal(back.length, 1); assert.equal(back[0].kind, 'objective_resumed'); assert.equal(back[0].by, 'expiry'); assert.equal(back[0].day, '2026-12-11');
  assert.deepEqual([iv().status, iv().pausedUntil], ['active', null]);
  assert.deepEqual(P.expire(d, Date.UTC(2026, 11, 11, 16, 0), { tz: TZ }), [], 'idempotent');
  // For now, then resume.
  P.apply(d, parse2('Pause interview practice for now'), { now: NOW + 5 * 86400000, tz: TZ });
  assert.deepEqual([iv().status, iv().pausedUntil], ['paused', null]);
  assert.match(P.apply(d, parse2('Resume interviews'), { now: NOW + 5 * 86400000 + MIN, tz: TZ }).say, /Interviews is back/);
  assert.equal(iv().status, 'active');
  // Removing the main one picks another main, keeps the sessions, and blanks a custom one's words.
  d.sessions = [{ id: 's1', objective: 'o3' }];
  P.apply(d, parse2('Make my robotics team practice my main objective'), { now: NOW + 6 * 86400000, tz: TZ });
  assert.equal(d.skills.speaking.objectives.find((o) => o.primary).id, 'o3');
  const rm = P.apply(d, { ...parse2('remove my robotics team practice'), confirm: false }, { now: NOW + 6 * 86400000 + MIN, tz: TZ });
  assert.equal(rm.change.kind, 'objective_removed');
  const o3 = d.skills.speaking.objectives.find((o) => o.id === 'o3');
  assert.deepEqual([o3.status, o3.primary, o3.text], ['removed', false, 'removed']);
  assert.equal(d.skills.speaking.objectives.filter((o) => o.primary && o.status !== 'removed').length, 1);
  assert.ok(!/robotics/i.test(JSON.stringify(d)), 'the words are gone from the objective and every line');
  assert.equal(d.sessions.length, 1, 'sessions stay');
  assert.match(rm.say, /sessions stay/);
});

test('round 2: undo and change back for objective lines', () => {
  const d = fresh2();
  let r = P.apply(d, parse2('I also want to get better at storytelling'), { now: NOW, tz: TZ });
  const u = P.undo(d, r.undoId, NOW + 10 * 1000, { tz: TZ });
  assert.equal(u.removed, true);
  assert.ok(!d.skills.speaking.objectives.some((o) => o.kind === 'storytelling'), 'an objective undone at once is gone');
  assert.equal(d.changes.length, 0);
  r = P.apply(d, parse2('Pause interview practice until Friday'), { now: NOW, tz: TZ });
  const later = P.undo(d, r.undoId, NOW + 10 * MIN, { tz: TZ });
  assert.equal(later.change.kind, 'objective_resumed');
  assert.equal(d.skills.speaking.objectives.find((o) => o.id === 'o2').status, 'active');
  r = P.apply(d, parse2('Make interviews my main objective'), { now: NOW + 20 * MIN, tz: TZ });
  P.undo(d, r.undoId, NOW + 20 * MIN + 5000, { tz: TZ });
  assert.equal(d.skills.speaking.objectives.find((o) => o.primary).id, 'o1');
  // "Forget that preference" finds the newest objective change too.
  r = P.apply(d, parse2('Resume interviews'), { now: NOW + 30 * MIN, tz: TZ });
  assert.equal(r.change, null, 'not paused');
  r = P.apply(d, { ...parse2('remove pitching'), confirm: false }, { now: NOW + 40 * MIN, tz: TZ });
  assert.equal(P.lastChange(d).id, r.change.id);
  P.undo(d, r.change.id, NOW + 40 * MIN + 5000, { tz: TZ });
  const pi = d.skills.speaking.objectives.find((o) => o.id === 'o1');
  assert.deepEqual([pi.status, pi.primary, pi.text], ['active', true, 'Pitching']);
  assert.equal(d.skills.speaking.objectives.filter((o) => o.primary).length, 1);
  // Edit keeps the old words in the history; removing blanks them.
  const e = P.apply(d, { kind: 'change', setting: 'objective_edit', value: { id: 'o3' }, text: 'Leading my robotics club' }, { now: NOW + 50 * MIN, tz: TZ });
  assert.equal(e.change.kind, 'objective_edited'); assert.equal(e.change.major, false);
  assert.match(require('../src/growth/changes').describe(e.change), /team to Leading my robotics club/);
  P.apply(d, { kind: 'change', setting: 'objective_remove', value: { id: 'o3' } }, { now: NOW + 60 * MIN, tz: TZ });
  assert.ok(!/robotics/i.test(JSON.stringify(d)));
  const back = P.undo(d, d.changes[d.changes.length - 1].id, NOW + 60 * MIN + 1000, { tz: TZ });
  assert.match(back.say, /removed/);
});

test('round 2: voice and caption by talking, with lines and undo; v2 focus and topic belong to the main objective', () => {
  const d = fresh2();
  const C = require('../src/growth/changes');
  let r = P.apply(d, parse("Don't speak in practice"), { now: NOW, tz: TZ });
  assert.equal(d.skills.speaking.prefs.voice, false); assert.equal(C.describe(r.change), 'Practice shown, not spoken');
  r = P.apply(d, parse('Hide what you heard in practice'), { now: NOW + 1, tz: TZ });
  assert.equal(d.skills.speaking.prefs.caption, false); assert.equal(r.change.kind, 'caption');
  P.undo(d, r.undoId, NOW + 1000, { tz: TZ });
  assert.equal(d.skills.speaking.prefs.caption, true);
  assert.match(P.apply(d, parse("Don't speak in practice"), { now: NOW + 2, tz: TZ }).say, /already/);
  P.apply(d, parse('focus my practice on storytelling'), { now: NOW + 3, tz: TZ });
  P.apply(d, parse('make my practice about my bakery'), { now: NOW + 4, tz: TZ });
  const main = d.skills.speaking.objectives.find((o) => o.primary);
  assert.deepEqual([main.focus, main.topic], ['story', 'my bakery']);
  assert.ok(!('goal' in d.skills.speaking) && !('focus' in d.skills.speaking) && !('topic' in d.skills.speaking), 'no v1 fields written into a v2 file');
  P.apply(d, parse('my speaking goal is interviews'), { now: NOW + 5, tz: TZ });
  assert.equal(d.skills.speaking.objectives.find((o) => o.primary).id, 'o2', 'a goal in v2 makes that objective the main one');
  P.forgetValue(d, 'topic', { now: NOW + 6, tz: TZ });
  assert.equal(main.topic, null);
  assert.ok(!/bakery/.test(JSON.stringify(d)));
});

test('round 2: the model reads the new settings, always asked first', () => {
  const o = { now: NOW, tz: TZ };
  const a = P.fromModel({ setting: 'objective_add', value: 'storytelling' }, { ...o, text: 'I reckon storytelling should be on my list' });
  assert.deepEqual([a.setting, a.value.kind, a.confirm], ['objective_add', 'storytelling', true]);
  assert.equal(P.fromModel({ setting: 'objective_add', value: 'quantum physics' }, { ...o, text: 'add my chess club to practice' }), null, 'custom words must be theirs');
  const p = P.fromModel({ setting: 'objective_pause', value: 'interviews', temp: true, until: { weekday: 'friday' } }, { ...o, text: 'hold the interview stuff till friday' });
  assert.deepEqual([p.setting, p.until, p.confirm], ['objective_pause', '2026-12-11', true]);
  assert.equal(P.fromModel({ setting: 'objective_pause', value: 'interviews' }, { ...o, text: 'interviews can wait' }).until, null);
  assert.equal(P.fromModel({ setting: 'voice', value: false }, o).confirm, true);
  assert.equal(P.fromModel({ setting: 'caption', value: 'yes' }, o), null);
  for (const s of ['objective_add', 'objective_primary', 'objective_pause', 'objective_resume', 'objective_remove', 'voice', 'caption']) {
    assert.ok(P.modelRequest('x').form.setting.includes(s), s);
    assert.match(P.SYSTEM, new RegExp(s + ':'));
  }
});

test('"add another practice" with nothing named asks for the list; a named one is still added', () => {
  for (const q of ['add another practice', 'Add another practice.', 'can I add another objective?', 'I want to add something else', 'add a new practice please', 'what else can I practise?', 'add one more', 'I also want to practise something else', 'add another one to my list']) {
    assert.deepEqual(parse2(q), { kind: 'question', which: 'add_list' }, q);
  }
  for (const q of ['add interviews', 'I also want to get better at storytelling', 'add public speaking to my practice']) assert.equal(parse2(q).setting, 'objective_add', q);
  for (const q of ['start another practice', 'add another minute', 'add a reminder', 'what should I practise today?']) assert.notEqual((parse2(q) || {}).which, 'add_list', q);
});

test('language practice is not built: asked for by name it gets the "coming soon" line and nothing is added', () => {
  for (const q of ['switch to language practice', 'I also want to get better at Spanish', 'add language practice', "let's practise Spanish", 'I want to learn French too', 'Spanish practice', 'coach me in German', 'do the practice in spanish', 'add another language']) {
    assert.deepEqual(parse2(q), { kind: 'unsupported', say: P.LANGUAGE_SOON }, q);
  }
  assert.match(P.LANGUAGE_SOON, /coming soon/);
  // A sentence that only mentions a language is not taken for it.
  for (const q of ["let's practise my pitch for the French investors", 'I also want to practise my English', 'add interviews', 'add another practice']) assert.notEqual((parse2(q) || {}).say, P.LANGUAGE_SOON, q);
  // Read by the model: the same line, never an objective called "Portuguese".
  const m = P.fromModel({ setting: 'objective_add', value: 'Portuguese', temporary: false, until: null }, { now: NOW, tz: TZ, text: 'I would love to pick up Portuguese for my trip' });
  assert.deepEqual(m, { kind: 'unsupported', say: P.LANGUAGE_SOON });
});
