// The morning greeting, "where did I leave off", and the wiring that holds the
// helper layer together (2026-11-27): retention.js greeting and its own daily
// allowance, recall's leftoff and diary-backed recent asks, and the order the
// host routes the words in.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createRetention, DAY_MS } = require('../src/retention');
const { createDiary } = require('../src/diary');
const { createRecall } = require('../src/recall/recall');
const { parseRecallAsk } = require('../src/recall/asks');

function rig(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-greet-'));
  const clock = { t: opts.t || new Date(2026, 10, 10, 9, 0, 0).getTime() }; // Tue 10 Nov 2026, 9:00 local
  const group = { g: opts.group || 'on' };
  const r = createRetention({ file: path.join(dir, 'retention.json'), now: () => clock.t, nudgeGroup: () => group.g });
  const diary = createDiary({ file: path.join(dir, 'diary.jsonl'), now: () => clock.t });
  return { r, diary, clock, group, dir, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}
const HOUR = 3600000;
const ROUTINE = { name: 'Morning routine', savedAt: '2026-11-08T14:00:00.000Z', when: 'morning', auto: false, steps: [{ intent: 'open_app', appKey: 'excel', appName: 'Excel', label: 'Excel' }, { intent: 'open_site', url: 'https://mail.google.com', label: 'Gmail' }] };
const LEFT = { line: 'Yesterday you were in Excel. Your last ask: "how do I make a pivot table".', lastAsk: 'how do I make a pivot table', app: 'Excel', asks: ['how do I make a pivot table'] };

test('greeting: nothing of theirs to say means no greeting at all', () => {
  const { r, done } = rig();
  assert.equal(r.greeting({}), null, 'no generic good morning');
  done();
});

test('greeting: where they left off, with a Pick it up button, once a day', () => {
  const { r, clock, done } = rig();
  const g = r.greeting({ leftOff: LEFT });
  assert.equal(g.kind, 'left_off');
  assert.equal(g.hook, 'morning_greeting');
  assert.match(g.text, /^Morning\. Yesterday you were in Excel\./);
  assert.match(g.text, /Pick it up\?$/);
  assert.equal(g.actions[0].id, 'rt-pickup');
  assert.ok(!/—/.test(g.text), 'no em dash');
  r.greetingShown();
  assert.equal(r.greeting({ leftOff: LEFT }), null, 'not twice in a day');
  assert.equal(r.morningLine({ reminders: [{ at: clock.t + HOUR, what: 'x', kind: 'reminder' }] }), null, 'and the old morning line stays quiet that day');
  clock.t += DAY_MS;
  assert.ok(r.greeting({ leftOff: LEFT }), 'again the next day');
  done();
});

test('greeting: a morning routine comes first; asked with one button unless it is set to start by itself', () => {
  const { r, clock, done } = rig();
  const ask = r.greeting({ leftOff: LEFT, routine: ROUTINE, routineWords: 'Excel and Gmail' });
  assert.equal(ask.kind, 'routine_ask');
  assert.equal(ask.hook, 'morning_routine');
  assert.equal(ask.text, 'Morning. Run your morning routine: Excel and Gmail?');
  assert.equal(ask.actions[0].id, 'rt-routine-run');
  const auto = r.greeting({ routine: { ...ROUTINE, auto: true }, routineWords: 'Excel and Gmail', reminders: [{ at: clock.t + 7 * HOUR, what: 'email Professor Lee', kind: 'reminder' }] });
  assert.equal(auto.kind, 'routine_auto');
  assert.match(auto.text, /^Morning\. Starting your morning routine: Excel and Gmail\. At 4 PM you have: email Professor Lee\.$/);
  assert.equal(auto.actions[0].id, 'rt-routine-stop', 'it can be stopped before it starts');
  assert.equal(r.greeting({ routine: { ...ROUTINE, steps: [] } }), null, 'an empty routine is not offered');
  done();
});

test('greeting: a reminder alone, then a project, as the morning line did', () => {
  const { r, clock, done } = rig();
  const rem = r.greeting({ reminders: [{ at: clock.t + HOUR, what: 'submit lab 3', kind: 'reminder' }, { at: clock.t + HOUR, what: 'tea', kind: 'timer' }] });
  assert.equal(rem.kind, 'reminder');
  assert.equal(rem.text, 'Morning. At 10 AM you have: submit lab 3.');
  const proj = r.greeting({ projects: [{ name: 'Bio lab report', lastAt: clock.t - 2 * DAY_MS }] });
  assert.equal(proj.kind, 'project');
  assert.equal(proj.actions[0].id, 'rt-continue');
  done();
});

test('greeting allowance: every day, outside the weekly count, but never for the holdout or in a quiet spell', () => {
  const { r, clock, group, done } = rig();
  // Seven days in a row, with the weekly pop-up budget already spent.
  r.popped('knot_report'); clock.t += DAY_MS; r.popped('winback_d3'); clock.t += DAY_MS; r.popped('checkin');
  assert.equal(r.canPop('checkin'), false, 'the shared budget is spent');
  for (let i = 0; i < 7; i++) {
    assert.equal(r.canPop('morning_greeting'), true, 'day ' + i);
    r.popped('morning_greeting'); r.greetingShown();
    assert.equal(r.canPop('morning_greeting'), false, 'once that day');
    r.outcome('morning_greeting', 'used');
    clock.t += DAY_MS;
  }
  assert.equal((r.state().popups || []).filter((p) => p.hook === 'morning_greeting').length, 0, 'a greeting never spends the shared budget');
  group.g = 'off';
  assert.equal(r.canPop('morning_greeting'), false, 'the holdout gets none');
  assert.equal(r.canPop('morning_routine'), true, 'their own routine is theirs, holdout or not');
  assert.equal(r.canPop('watch_found'), true, 'and so is what a watch they made found');
  group.g = 'on';
  // Three greetings left untouched in a row: quiet until the Knot is called.
  assert.equal(r.outcome('morning_greeting', 'ignored').quiet, false);
  assert.equal(r.outcome('morning_greeting', 'ignored').quiet, false);
  assert.equal(r.outcome('morning_greeting', 'ignored').quiet, true);
  assert.equal(r.canPop('morning_greeting'), false, 'quiet');
  r.noteEngaged();
  assert.equal(r.canPop('morning_greeting'), true, 'calling the Knot ends the quiet spell');
  done();
});

test('a noticed routine is offered once a day at most', () => {
  const { r, clock, done } = rig();
  assert.equal(r.routineOfferDue(), true);
  r.routineOffered();
  assert.equal(r.routineOfferDue(), false);
  clock.t += DAY_MS;
  assert.equal(r.routineOfferDue(), true);
  done();
});

test('the diary feeds the greeting: yesterday in Excel becomes today\'s line', () => {
  const { r, diary, clock, done } = rig();
  clock.t -= DAY_MS;
  diary.note({ kind: 'ask', text: 'where is the pivot table button?', app: 'Excel' });
  clock.t += 5 * 60000;
  diary.note({ kind: 'ask', text: 'How do I sort by date.', app: 'Excel' });
  clock.t += DAY_MS;
  const l = diary.leftOff();
  assert.equal(l.when, 'Yesterday');
  assert.equal(l.app, 'Excel');
  const g = r.greeting({ leftOff: l });
  assert.equal(g.text, 'Morning. Yesterday you were in Excel. Your last ask: "How do I sort by date". Pick it up?');
  done();
});

// ---- "where did I leave off", by code ----
test('asks: left-off words are a memory ask; the older kinds are unchanged', () => {
  const NOW = new Date(2026, 10, 10, 9, 0, 0).getTime();
  const kind = (t) => (parseRecallAsk(t, { now: NOW }) || {}).kind || null;
  for (const t of ['where did I leave off', 'Where did I leave off yesterday?', 'where was I', 'ok so where was I?', 'pick up where I left off', 'continue what I was doing yesterday',
    'what did I ask you yesterday', 'what did I do last time']) assert.equal(kind(t), 'leftoff', t);
  assert.equal(kind('what was I working on last week'), 'recent', 'still the notes and chats read');
  assert.equal(kind('what was I doing last time'), 'recent', 'an older rule takes it; recall answers it from the diary all the same');
  assert.equal(kind('what did I ask Claude about FPL'), 'chats');
  assert.equal(kind("what's my brief"), 'brief');
  for (const t of ['where was I supposed to click', 'where is the export button', 'remember where I left off', 'what did I ask Claude yesterday', 'pick up milk', 'continue', 'where was the file saved']) {
    assert.notEqual(kind(t), 'leftoff', t);
  }
});

function fakeStores() {
  return {
    chats: { stats: () => ({ conversations: 0 }), recent: () => [], block: () => '', label: () => '' },
    vault: { ready: () => true, ensure: async () => {}, recent: async () => [], search: async () => [], block: () => '', context: async () => '' },
  };
}

test('recall: "where did I leave off" is read out with no model, from the diary', async () => {
  const { diary, clock, done } = rig();
  const { chats, vault } = fakeStores();
  const recall = createRecall({ chats, vault, vaultRoot: () => '', diary, now: () => clock.t });
  let r = await recall.prepare('where did I leave off');
  assert.equal(r.kind, 'leftoff');
  assert.equal(r.mode, 'say', 'no model, so it works with no allowance left');
  assert.match(r.say, /nothing from before yet/i);
  clock.t -= DAY_MS;
  diary.note({ kind: 'ask', text: 'how do I cite a website in APA', app: 'Word' });
  clock.t += DAY_MS;
  r = await recall.prepare('where did I leave off');
  assert.equal(r.say, 'Yesterday you were in Word. Your last ask: "how do I cite a website in APA".');
  assert.ok(r.leftOff && r.leftOff.app === 'Word');
  done();
});

test('recall: "what was I working on" answers from the diary for someone with no notes folder and no chats', async () => {
  const { diary, clock, done } = rig();
  const { chats, vault } = fakeStores();
  const bare = createRecall({ chats, vault, vaultRoot: () => '', now: () => clock.t });
  assert.match((await bare.prepare('what was I working on this week')).say, /No notes folder is set/, 'without a diary it is as it was');
  const recall = createRecall({ chats, vault, vaultRoot: () => '', diary, now: () => clock.t });
  assert.match((await recall.prepare('what was I working on this week')).say, /No notes folder is set/, 'an empty diary changes nothing');
  clock.t -= 2 * DAY_MS;
  diary.note({ kind: 'ask', text: 'explain eigenvalues simply', app: 'Chrome' });
  clock.t += 2 * DAY_MS;
  const r = await recall.prepare('what was I working on this week');
  assert.equal(r.mode, 'say');
  assert.match(r.say, /explain eigenvalues simply/);
  assert.match(r.show, /Chrome/);
  done();
});

// ---- the host: where the words go, and what never counts ----
const HOST = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
const REFLEX = fs.readFileSync(path.join(__dirname, '..', 'src', 'reflex', 'index.js'), 'utf8');

test('host: routine and watch words are read before the stop check and before the reflex layer', () => {
  const route = HOST.slice(HOST.indexOf('async function routeUtterance('));
  const routines = route.indexOf('routineFromWords(text, source, heardAt)');
  const watchesAt = route.indexOf('watchFromWords(text, source, heardAt)');
  const stop = route.indexOf("classifyUtterance(text).kind === 'dismiss'");
  const reflex = route.indexOf('getReflex()');
  assert.ok(routines > 0 && watchesAt > routines, 'both are routed');
  assert.ok(routines < stop, '"stop doing that every morning" is not a plain stop');
  assert.ok(watchesAt < reflex, '"remember how I did that" never reaches the remember-a-note rule');
});

test('host: a routine that starts by itself only opens things, can be stopped, and is never counted as use', () => {
  const run = HOST.slice(HOST.indexOf('async function runRoutineNow('), HOST.indexOf('function rtTryGreeting('));
  assert.match(run, /if \(opts\.counts && ran\) \{ noteAsk\(/, 'only a run the person started is an ask and a win');
  const greet = HOST.slice(HOST.indexOf('function rtTryGreeting('), HOST.indexOf('function appStepFor('));
  assert.match(greet, /runRoutineNow\(g\.routine, \{ only: Routines\.autoSteps/, 'started by itself: the safe steps only');
  assert.ok(!/counts: true/.test(greet), 'and never counted');
  assert.match(greet, /ROUTINE_AUTO_DELAY_MS/, 'after a pause');
  assert.match(HOST, /id === 'rt-routine-stop'[\s\S]{0,200}clearTimeout\(rtRoutineTimer\)/, '"Not today" stops it');
});

test('host: what a watch finds never becomes a memory fact and reaches a model only on a press', () => {
  const check = HOST.slice(HOST.indexOf('async function checkWatches('), HOST.indexOf('async function watchTick('));
  assert.ok(!/getMemory\(\)/.test(check), 'no memory fact from page text');
  assert.ok(!/answerPlain\(/.test(check), 'no model call when something is found');
  assert.match(HOST, /id === 'rt-watch-help'[\s\S]{0,400}helpPrompt\(finds\)/, 'the model sees it only on "Help me with this", inside the untrusted block');
  const tick = HOST.slice(HOST.indexOf('async function watchTick('), HOST.indexOf('async function watchFromWords('));
  assert.match(tick, /w\.where\.kind !== 'any'/, 'a watch on "any page" is never read unasked');
});

test('host and engine: the diary gets what was opened, never what was typed', () => {
  assert.match(HOST, /onStep: \(step\) => \{ try \{ if \(step && step\.intent === 'type_text'\) diaryTyped\(\); getDiary\(\)\.note\(\{ kind: 'action', step \}\)/);
  // And when it typed, the ask that led to it keeps no words.
  assert.match(HOST, /function diaryTyped\(withinMs\) \{\s*try \{ if \(lastDiaryAsk\) lastDiaryAsk\.typed = true; getDiary\(\)\.typedFor\(/);
  assert.match(REFLEX, /if \(onStep\) \{ try \{ onStep\(step\); \}/);
  const { stepOf } = require('../src/diary');
  assert.deepEqual(stepOf({ intent: 'type_text', text: 'my secret essay', label: 'type "my secret essay"' }), { intent: 'type_text' });
});

// ---- the morning set-up (storyboard 2026-11-30, after the first real try) ----
test('morning question: after a win, never with a morning routine, twice at most, and never after an answer', () => {
  const { r, clock, done } = rig();
  assert.equal(r.morningAskDue(), false, 'nothing has worked yet');
  r.noteWin('guide');
  assert.equal(r.morningAskDue({ hasMorningRoutine: true }), false, 'they have one already');
  assert.equal(r.morningAskDue(), true);
  r.morningAskShown();
  assert.equal(r.morningAskDue(), false, 'not twice in a day');
  clock.t += DAY_MS;
  assert.equal(r.morningAskDue(), true, 'once more on another day');
  r.morningAskShown();
  clock.t += DAY_MS;
  assert.equal(r.morningAskDue(), false, 'twice is the most');
  const b = rig();
  b.r.noteWin('guide'); b.r.morningAskShown(); b.r.morningAskAnswered('not now');
  b.clock.t += DAY_MS;
  assert.equal(b.r.morningAskDue(), false, 'any answer ends it');
  assert.equal(b.r.canPop('morning_ask'), true, 'it answers a win, so it is outside the pop-up budget');
  b.done(); done();
});

test('set-up news: once, only for an install that had Nus before this update', () => {
  // A new install: its first engaged day is not before the day this build first looked.
  const fresh = rig();
  assert.equal(fresh.r.morningNewsDue(), false, 'nothing yet');
  fresh.r.noteEngaged(); fresh.r.noteWin('guide');
  assert.equal(fresh.r.morningNewsDue(), false, 'a new install meets the set-up through the question');
  fresh.clock.t += 3 * DAY_MS;
  assert.equal(fresh.r.morningNewsDue(), false, 'and never gets the news later either');
  fresh.done();
  // An updater: engaged on earlier days, then this build looks for the first time.
  const old = rig();
  old.r.noteEngaged(); old.r.noteWin('guide');
  old.clock.t += 5 * DAY_MS;
  assert.equal(old.r.morningNewsDue({ hasMorningRoutine: true }), false, 'not with a morning routine already');
  assert.equal(old.r.morningNewsDue(), true);
  assert.equal(old.r.canPop('morning_news'), true);
  old.r.morningNewsShown();
  assert.equal(old.r.morningNewsDue(), false, 'once');
  assert.equal(old.r.morningAskDue(), false, 'and the question does not also come that day');
  old.clock.t += DAY_MS;
  assert.equal(old.r.morningNewsDue(), false, 'never again');
  assert.equal(old.r.morningAskDue(), true, 'the question may still come once, another day, after a win');
  const answered = rig();
  answered.r.noteEngaged(); answered.r.noteWin('guide'); answered.clock.t += 5 * DAY_MS;
  answered.r.morningAskAnswered('saved');
  assert.equal(answered.r.morningNewsDue(), false, 'not after they have set one up');
  answered.done(); old.done();
});

test('host: a described morning is shown as steps before anything runs', () => {
  const words = HOST.slice(HOST.indexOf('async function setupWords('), HOST.indexOf('async function morningAnswer('));
  assert.match(words, /P\.planMorning\(t, \{ apps, explicit: true \}\)/, 'after "Tell you" the words are the answer, however long');
  assert.ok(!/runSteps\(|runRoutine\(|\.handle\(/.test(words.slice(0, words.indexOf("S.stage === 'schedule'"))), 'nothing runs while the plan is being made or edited');
  const show = HOST.slice(HOST.indexOf('function setupShow('), HOST.indexOf('async function setupTry('));
  assert.match(show, /P\.nextQuestion\(S\.plan\)/, 'an unclear step is asked about first');
  assert.match(show, /rt-ms-try[\s\S]{0,120}rt-ms-edit[\s\S]{0,80}rt-ms-skip/, 'Try it, Edit, Skip');
  const tryIt = HOST.slice(HOST.indexOf('async function setupTry('), HOST.indexOf('function setupSave('));
  assert.match(tryIt, /runSteps\(steps, \{ auto: false \}\)/, 'the trial runs only on the press');
  const save = HOST.slice(HOST.indexOf('function setupSave('), HOST.indexOf('function setupSchedule('));
  assert.match(save, /S\.results\.filter\(\(r\) => r\.ok\)/, 'only what worked in the trial is kept');
  assert.match(save, /\{ name: 'morning', minSteps: 1 \}/, 'saved with no schedule: when it runs is asked next');
  assert.match(save, /routineSet\(\)/, 'and it first runs tomorrow');
  const sched = HOST.slice(HOST.indexOf('function setupSchedule('), HOST.indexOf('function setupAction('));
  assert.match(sched, /choice === 'manual' \? \{ when: null \} : \{ when: 'morning', auto: choice === 'every' \}/, 'by itself only on "Every morning"');
});

test('host: the examples are sensible starters, the set-up is offered to updaters, and "do my morning routine" with none starts it', () => {
  const ex = HOST.slice(HOST.indexOf('const MS_EXAMPLES = ['), HOST.indexOf('const SETUP_IDLE_MS'));
  assert.equal((ex.match(/\{ id: '/g) || []).length, 3, 'three, one per button');
  assert.ok(!/youtube|study music|notepad|good morning/i.test(ex), 'none of the founder\'s test lines');
  assert.match(ex, /show my list/, 'each ends with their list');
  assert.match(HOST, /if \(rtTryMorningNews\(\)\) return true;/, 'offered at a quiet moment');
  assert.match(HOST, /if \(!routine && \/\^morning\$\/i\.test\(a\.name\)\) \{ setupStart\(/, 'never "go and learn a command first"');
  const { parseRoutineAsk } = require('../src/reflex/routine-asks');
  for (const t of ['set up my morning', 'Set up my morning routine.', 'change my morning routine', 'make a morning routine', 'redo my morning setup please']) assert.deepEqual(parseRoutineAsk(t), { kind: 'setup' }, t);
  for (const t of ['set up my printer', 'change my password', 'make my morning coffee order', 'set that as my study setup']) assert.notDeepEqual(parseRoutineAsk(t), { kind: 'setup' }, t);
  const all = Object.values(new Function(HOST.slice(HOST.indexOf('const MS = {'), HOST.indexOf('// Starters that make sense')) + '; return MS;')()).join(' ') + ex;
  assert.ok(!/—/.test(all), 'no em dash in the words');
});

test('host: writing goes only into a fresh Notepad document the run opened, and a failed write is shown, never typed elsewhere', () => {
  const run = HOST.slice(HOST.indexOf('async function runSteps('), HOST.indexOf('async function writeFresh('));
  assert.match(run, /r = await writeFresh\(/, 'the careful writer, not the reflex layer\'s paste');
  assert.match(run, /if \(!r\.ok\) send\('guide:bubble', \{ text,/, 'shown by the Knot when it could not be written');
  assert.ok(!/keys\.text/.test(run), 'never a paste into whatever window is in front');
  const write = HOST.slice(HOST.indexOf('async function writeFresh('), HOST.indexOf('// -------- the person\'s list'));
  assert.match(write, /Hello\.run\(\{/, 'the first-run hello\'s rules');
  assert.ok(!/routeLog\([^)]*text\b[^)]*\)/.test(write.replace(/result\.typed/g, '')), 'the words are never logged');
  const R = require('../src/reflex/routines');
  const steps = [{ intent: 'open_site', url: 'https://mail.google.com', label: 'Gmail' }, { intent: 'write_fresh', text: 'Good morning.', label: 'note' }, { intent: 'show_list', where: 'notepad', label: 'list' }, { intent: 'type_text', text: 'x', label: 'type' }, { intent: 'maximize', label: 'max' }];
  assert.deepEqual(R.autoSteps({ steps }).map((s) => s.intent), ['open_site', 'write_fresh', 'show_list'], 'by itself: opens, the reviewed note, the list; never a paste or a window move');
  assert.equal(R.toDecision(steps[1], []), null, 'a host step is never handed to the reflex executor');
  assert.equal(R.toDecision({ intent: 'open_site', url: 'https://x.com', browser: 'Google Chrome', label: 'X' }, []).browserApp, 'Google Chrome', 'the browser they named is kept');
  assert.equal(R.stepNames(steps), 'Gmail, a note and your list');
});

test('list words: show, add, done and move are read by code, and ordinary asks are left alone', () => {
  const { parseListAsk } = require('../src/list-asks');
  for (const t of ['show my list', "what's on my list", 'whats on my to-do list today', 'my list', 'what do I need to do today?']) assert.deepEqual(parseListAsk(t), { kind: 'show' }, t);
  // "Tasks" is the name of another feature: those words have to reach it.
  for (const t of ['read me my tasks', 'show my tasks', 'open my tasks']) assert.equal(parseListAsk(t), null, t);
  assert.deepEqual(parseListAsk('add finish the joins lab by Friday to my list'), { kind: 'add', what: 'finish the joins lab by Friday' });
  assert.deepEqual(parseListAsk('put buy graph paper on my to-do list please'), { kind: 'add', what: 'buy graph paper' });
  assert.deepEqual(parseListAsk('add to my list: email Professor Lee'), { kind: 'add', what: 'email Professor Lee' });
  // sure: the list's own verb was used. Without it the host asks before it marks.
  assert.deepEqual(parseListAsk('mark the joins lab done'), { kind: 'done', words: 'joins lab', sure: true });
  assert.deepEqual(parseListAsk('I finished my lab'), { kind: 'done', words: 'lab', sure: false });
  for (const t of ['Did it send?', 'did it work', 'so did it save', 'mark this email as done', 'done with the report']) assert.equal(parseListAsk(t), null, t);
  assert.deepEqual(parseListAsk('move the joins lab to Friday'), { kind: 'move', words: 'joins lab', dateWords: 'Friday' });
  assert.deepEqual(parseListAsk('actually that lab moved to Dec 4'), { kind: 'move', words: 'lab', dateWords: 'Dec 4' });
  for (const t of ['where is the export button', 'show me this screen', 'add a column to this table', 'list the steps to cite a website', 'open my notes', 'how do I move a file to Drive?', '']) {
    const a = parseListAsk(t);
    assert.ok(!a || a.kind === 'move', t + ' -> ' + JSON.stringify(a));
  }
  const words = HOST.slice(HOST.indexOf('async function listFromWords('), HOST.indexOf('function listAction('));
  assert.match(words, /if \(!hits\.length\) \{ if \(a\.kind !== 'forget' \|\| a\.sure === false\) return false;/, '"I finished the essay" routes on when nothing on the list matches');
  assert.match(words, /if \(!c \|\| !c\.due\) return false;/, 'and so does a move with no date in it');
  assert.ok(!/answerPlain\(|llm\./.test(words), 'no model is asked');
});

// ---- what the stats see (from the data read of 2026-11-27) ----
test('host: a diary question counts as recall, and "OK" on a greeting is never sent as use', () => {
  const rec = HOST.slice(HOST.indexOf('async function answerRecall('), HOST.indexOf('function forgetFromWords('));
  assert.match(rec, /r\.kind === 'leftoff' \|\| \(r\.kind === 'recent' && !vaultRoot\(\)\) \? 'recall' : 'memory'/);
  assert.match(HOST, /noteAsk\('text', 'recall'\); noteWin\('recall'\);/, '"Pick it up" too');
  assert.match(HOST, /id === 'rt-ok'[\s\S]{0,420}if \(s && !s\.statsHook\) noteHook\('used', s\.hook\);/, 'a tap on OK cannot make a greeted day an engaged day');
});

test('host: "this page" is kept as the steady end of the title, so the watch still matches tomorrow', () => {
  const src = HOST.slice(HOST.indexOf('function titleTail('), HOST.indexOf('function diaryAsk('));
  const titleTail = new Function(src + '; return titleTail;')();
  assert.equal(titleTail('Inbox (3) - me@school.edu - Gmail - Google Chrome'), 'Gmail - Google Chrome');
  assert.equal(titleTail('Inbox (12) - me@school.edu - Gmail - Google Chrome'), 'Gmail - Google Chrome');
  assert.equal(titleTail('Book1 - Excel'), 'Book1 - Excel', 'one part and an app: kept whole');
  assert.equal(titleTail('Grades - Google Chrome'), 'Grades - Google Chrome', 'never cut to the browser alone, which would match every page in it');
  assert.equal(titleTail('Grades — Canvas — Mozilla Firefox'), 'Canvas — Mozilla Firefox');
  assert.equal(titleTail('Calculator'), 'Calculator');
  const { applies } = require('../src/watches');
  const watch = { where: { kind: 'here', title: titleTail('Inbox (3) - me@school.edu - Gmail - Google Chrome'), process: 'chrome' } };
  assert.equal(applies(watch, { title: 'Inbox (9) - me@school.edu - Gmail - Google Chrome', process: 'chrome' }), true);
  assert.equal(applies(watch, { title: 'YouTube - Google Chrome', process: 'chrome' }), false);
});

test('greeting: a morning routine never starts again in the same sitting, and starts when the person is back after a night away', () => {
  const { r, clock, done } = rig();
  r.routineSet();
  assert.equal(r.greeting({ routine: { ...ROUTINE, auto: true }, routineWords: 'Excel and Gmail' }), null, 'its apps were just opened');
  clock.t += 3 * HOUR + 60000;
  assert.equal(r.greeting({ routine: { ...ROUTINE, auto: true }, routineWords: 'Excel and Gmail' }), null, 'hours later at the same desk: not the start of a day');
  clock.t += 7 * HOUR;
  const g = r.greeting({ routine: { ...ROUTINE, auto: true }, routineWords: 'Excel and Gmail' });
  assert.equal(g.kind, 'routine_auto', 'back after seven hours away: it starts');
  r.greetingShown();
  clock.t += 20 * 60000;
  assert.equal(r.greeting({ routine: { ...ROUTINE, auto: true }, routineWords: 'Excel and Gmail' }), null, 'once per start of day');
  assert.equal((HOST.match(/routineSet\(\)/g) || []).length, 5, 'every way a morning routine is set, by words, a press or the dashboard, says so');
  done();
});

test('the start of a day is the first time back after four hours away, once a day, whatever the clock says', () => {
  // Bed at 4 am, back at 7 pm: by "before noon" this morning would never come.
  const { r, clock, done } = rig({ t: new Date(2026, 10, 30, 3, 30, 0).getTime() });
  r.noteEngaged();
  r.greetingShown();
  clock.t = new Date(2026, 10, 30, 19, 0, 0).getTime();
  const g = r.greeting({ routine: { ...ROUTINE, auto: true }, routineWords: 'YouTube and Notepad' });
  assert.equal(g.kind, 'routine_auto', '7 pm is this person\'s morning');
  assert.match(g.text, /^Evening\. Starting your morning routine: YouTube and Notepad\.$/);
  r.greetingShown();
  // The first ask of the day must not close the start of the day before the greeting gets its quiet moment.
  const b2 = rig({ t: new Date(2026, 10, 30, 9, 0, 0).getTime() });
  b2.r.noteEngaged();
  b2.clock.t += 10 * 60000;
  assert.equal(b2.r.dayStarted(), true, 'ten minutes and one ask in, it is still the start of the day');
  assert.ok(b2.r.greeting({ leftOff: LEFT }), 'so the greeting still comes');
  b2.clock.t += 50 * 60000;
  assert.equal(b2.r.dayStarted(), false, 'an hour in, it is not');
  // A short break is not a new day.
  const c = rig({ t: new Date(2026, 10, 30, 9, 0, 0).getTime() });
  c.r.greeting({ leftOff: LEFT }); c.r.greetingShown();
  c.clock.t += 2 * HOUR;
  assert.equal(c.r.greeting({ leftOff: LEFT }), null, 'back from lunch: no second greeting');
  c.clock.t += 13 * HOUR;
  assert.equal(c.r.greeting({ leftOff: LEFT }), null, 'midnight the same day, after an evening away: still the same day');
  c.clock.t += 9 * HOUR;
  assert.ok(c.r.greeting({ leftOff: LEFT }), 'the next morning: greeted again');
  c.done(); b2.done(); done();
});

// The second review (2026-12-01) ran these days against the old rule (six
// hours away, twelve hours apart): the routine ran at 8 am and 9 pm on day
// one, at 9 pm only ever after, and half an hour into an evening sitting.
test('one start a day: a day at class is not a night, and no greeting arrives minutes into a sitting', () => {
  const R = { routine: { ...ROUTINE, auto: true }, routineWords: 'Gmail' };
  const at = (day, h, m) => new Date(2026, 11, day, h, m || 0, 0).getTime();
  // Sits down at clock time t and stays for mins, the host looking every five minutes.
  const sit = (x, t, mins) => { const seen = []; for (let k = 0; k <= mins; k += 5) { x.clock.t = t + k * 60000; const g = x.r.greeting(R); if (g) { x.r.greetingShown(); seen.push(k); } } return seen; };
  // Morning 08:00 and evening 21:00, laptop closed between.
  const a = rig({ t: at(1, 8) });
  for (let day = 1; day <= 4; day++) {
    assert.deepEqual(sit(a, at(day, 8), 60), [0], 'day ' + day + ': greeted as the morning sitting starts');
    assert.deepEqual(sit(a, at(day, 21), 120), [], 'day ' + day + ': not again in the evening');
  }
  // Morning 07:30 and evening 19:00: the twelve-hour mark used to pass inside the evening sitting.
  const b = rig({ t: at(1, 7, 30) });
  for (let day = 1; day <= 3; day++) {
    assert.deepEqual(sit(b, at(day, 7, 30), 60), [0]);
    assert.deepEqual(sit(b, at(day, 19), 120), [], 'never thirty minutes into the evening');
  }
  // Shut at 01:00, opened at 06:50: under six hours, and still a new day.
  const c = rig({ t: at(1, 9) });
  assert.deepEqual(sit(c, at(1, 9), 30), [0]);
  sit(c, at(2, 0, 30), 30);
  assert.deepEqual(sit(c, at(2, 6, 50), 30), [0], 'a short night is still a night');
  // Up past midnight: a break at 1 am is not a new day, and the day turning at 4 am greets nobody mid-sitting.
  const d = rig({ t: at(1, 19) });
  assert.deepEqual(sit(d, at(1, 19), 60), [0]);
  assert.deepEqual(sit(d, at(2, 1), 240), [], 'back at 1 am after five hours away, there until 5 am: nothing');
  assert.deepEqual(sit(d, at(2, 19), 60), [0], 'and the next evening is the next day');
  a.done(); b.done(); c.done(); d.done();
});

test('an untouched greeting does not send a daily user into a quiet spell; three with no ask in between do', () => {
  const x = rig({ t: new Date(2026, 11, 1, 9, 0, 0).getTime() });
  for (let day = 0; day < 5; day++) {
    assert.equal(x.r.outcome('morning_greeting', 'ignored').quiet, false, 'day ' + day);
    x.r.noteEngaged();
    x.clock.t += 24 * HOUR;
  }
  assert.equal(x.r.quiet(), false);
  assert.equal(x.r.outcome('morning_greeting', 'ignored').quiet, false);
  assert.equal(x.r.outcome('morning_greeting', 'ignored').quiet, false);
  assert.equal(x.r.outcome('morning_greeting', 'ignored').quiet, true, 'three in a row with no ask: quiet');
  x.done();
});

test('the morning question is not shown to the holdout or in a quiet spell', () => {
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'retention.js'), 'utf8'), /if \(group\(\) === 'off' \|\| st\(\)\.quiet\) return false;\s*const m = st\(\)\.morningAsk/);
});

test('a routine set up under the build that kept only the day runs at the first start of day after the update', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-greet-old-'));
  const file = path.join(dir, 'retention.json');
  const clock = { t: new Date(2026, 10, 30, 22, 30, 0).getTime() };
  fs.writeFileSync(file, JSON.stringify({ routineSetDay: '2026-11-30', winsTotal: 3, days: ['2026-11-21', '2026-11-30'], firstDay: '2026-11-21' }));
  const r = createRetention({ file, now: () => clock.t });
  const g = r.greeting({ routine: { ...ROUTINE, auto: true }, routineWords: 'YouTube and Notepad' });
  assert.equal(g.kind, 'routine_auto', 'a real file, as it stood on 2026-11-30: it runs');
  r.greetingShown();
  clock.t += 5 * 60000;
  assert.equal(r.greeting({ routine: { ...ROUTINE, auto: true }, routineWords: 'YouTube and Notepad' }), null, 'and only once');
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- the careful writer, used for a morning's note ----
function fakePad(o = {}) {
  let looks = 0, clock = 0, typed = '';
  const doc = o.doc === undefined ? '' : o.doc;
  const slow = [];
  return {
    get typed() { return typed; }, slow,
    deps: {
      launch: () => {},
      front: async () => { looks++; return o.never ? { hwnd: 5, process: 'chrome' } : { hwnd: 77, process: 'Notepad', title: 'Untitled - Notepad' }; },
      slow: async (a) => {
        slow.push(a);
        if (a.requireEmpty) return doc.trim() && !o.cleared ? { ok: false, stopped: 'not_empty', typed: 0, empty: false } : { ok: true, typed: 0, empty: true };
        if (o.stopAt != null && typed.length >= o.stopAt) return { ok: false, stopped: 'input', typed: 0 };
        typed += a.text;
        return { ok: true, typed: a.text.length };
      },
      press: async () => { o.cleared = true; },
      nudge: async () => {},
      sleep: async (ms) => { clock += ms; },
      now: () => clock,
    },
  };
}

test('the writer types the person\'s own lines into a fresh Notepad document, and nothing when Notepad is not in front', async () => {
  const Hello = require('../src/hello');
  const pad = fakePad();
  const r = await Hello.run({ ...pad.deps, text: 'Good morning.\nMonday, November 30\n1. Submit the joins lab.\n', charMs: 12, linePauseMs: 60 });
  assert.equal(r.outcome, 'finished');
  assert.equal(pad.typed, 'Good morning.\nMonday, November 30\n1. Submit the joins lab.\n', 'their words, exactly, not the first-run note');
  assert.equal(pad.slow.filter((a) => a.text).every((a) => a.delayMs === 12), true, 'at the faster pace asked for');
  const used = fakePad({ doc: 'my own draft' });
  const r2 = await Hello.run({ ...used.deps, text: 'Good morning.\n' });
  assert.equal(r2.outcome, 'finished', 'a restored tab is left alone: a new one is opened first');
  assert.equal(used.typed, 'Good morning.\n');
  const away = fakePad({ never: true });
  const r3 = await Hello.run({ ...away.deps, text: 'Good morning.\n' });
  assert.equal(r3.outcome, 'skipped');
  assert.equal(away.typed, '', 'not one character goes anywhere else');
  const touched = fakePad({ stopAt: 14 });
  const r4 = await Hello.run({ ...touched.deps, text: 'Good morning.\nSecond line\n' });
  assert.equal(r4.outcome, 'interrupted', 'the person touched the keyboard: it stops');
  const first = fakePad();
  await Hello.run({ ...first.deps, pos: { fx: 0.9, fy: 0.9 } });
  assert.match(first.typed, /I'm N/, 'with no text given it is still the first-run note');
});

// ---- the whole path, on the sentence that failed (2026-11-30) ----
const FLOW_APPS = [
  { key: 'notepad', name: 'Notepad', appId: 'n', describe: 'Notepad (notepad, note pad, notes)' },
  { key: 'google_chrome', name: 'Google Chrome', appId: 'c', describe: 'Google Chrome (chrome, google chrome, the browser)' },
  { key: 'microsoft_edge', name: 'Microsoft Edge', appId: 'e', describe: 'Microsoft Edge (edge)' },
  { key: 'visual_studio_code', name: 'Visual Studio Code', appId: 'v', describe: 'Visual Studio Code (vs code, code editor)' },
];
const HIS_WORDS = 'Study music on Youtube on chrome, and then open notepad and greet me with "Good Morning! Heres your todo list, and then wrtie my todo list';

test('the sentence that failed becomes four reviewed steps, one question, and a routine that can start by itself', () => {
  const P = require('../src/reflex/morning-plan');
  const R = require('../src/reflex/routines');
  let plan = P.planMorning(HIS_WORDS, { apps: FLOW_APPS, explicit: true });
  assert.equal(plan.kind, 'plan', 'however long it is');
  assert.deepEqual(P.planLines(plan), ["1. Search YouTube for 'study music' in Chrome", '2. Open Notepad', "3. Write 'Good Morning! Heres your todo list' in a fresh Notepad document", "4. Add today's list there"]);
  const q = P.nextQuestion(plan);
  assert.equal(q.text, 'Is this the line you want me to write?', 'the unclosed quote is asked about, not guessed');
  assert.ok(q.actions.length <= 3 && q.actions.some((a) => a.id === 'keep'));
  plan = P.answer(plan, q.rowId, 'keep', { apps: FLOW_APPS });
  assert.equal(P.ready(plan), true);
  const steps = P.toSteps(plan);
  assert.deepEqual(steps.map((s) => s.intent), ['open_site', 'open_app', 'write_fresh', 'show_list']);
  assert.equal(steps[0].browser, 'Google Chrome');
  assert.equal(steps[2].text, 'Good Morning! Heres your todo list', 'his words, typo and all');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-flow-'));
  const file = path.join(dir, 'routines.json');
  const saved = R.save(file, steps, Date.now(), { name: 'morning', minSteps: 1 });
  assert.equal(R.find(file, 'morning').savedAt, saved.savedAt, '"do my morning routine" finds it');
  assert.equal(R.morning(file), null, 'saved with no schedule until he chooses one');
  const next = R.update(file, saved.savedAt, { when: 'morning', auto: true });
  assert.deepEqual(R.autoSteps(next).map((s) => s.intent), ['open_site', 'open_app', 'write_fresh', 'show_list'], 'all of it may start by itself');
  assert.equal(R.stepNames(next.steps, 4), 'YouTube, Notepad, a note and your list');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the three starters each make a ready plan with no question, and one step can be changed alone', () => {
  const P = require('../src/reflex/morning-plan');
  const ex = HOST.slice(HOST.indexOf('const MS_EXAMPLES = ['), HOST.indexOf('const SETUP_IDLE_MS'));
  const texts = Array.from(ex.matchAll(/text: '([^']+)'/g)).map((m) => m[1]);
  assert.equal(texts.length, 3);
  for (const t of texts) {
    const p = P.planMorning(t, { apps: FLOW_APPS, explicit: true });
    assert.equal(p.kind, 'plan', t);
    assert.equal(P.nextQuestion(p), null, t + ': nothing to ask');
    assert.equal(P.ready(p), true, t);
    assert.equal(P.planLines(p).length, 3, t);
    assert.match(P.planLines(p)[2], /Show my list/, t);
  }
  let plan = P.planMorning(HIS_WORDS, { apps: FLOW_APPS, explicit: true });
  plan = P.answer(plan, P.nextQuestion(plan).rowId, 'keep', { apps: FLOW_APPS });
  const edge = P.editPlan(plan, 'use Edge', { apps: FLOW_APPS });
  assert.equal(edge.ok, true);
  assert.equal(P.planLines(edge.plan)[0], "1. Search YouTube for 'study music' in Edge");
  assert.deepEqual(P.planLines(edge.plan).slice(1), P.planLines(plan).slice(1), 'the other steps are untouched');
  const gone = P.editPlan(plan, 'remove the music', { apps: FLOW_APPS });
  assert.equal(P.planLines(gone.plan).length, 3);
});

test('a list item said out loud is dated, corrected once, and shows once in the morning note', () => {
  const { createTodo } = require('../src/todo');
  const { extractLines } = require('../src/todo-lines');
  const { rundown, renderText } = require('../src/rundown');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-list-'));
  const T = createTodo({ file: path.join(dir, 'todo.json') });
  const today = '2026-11-30';
  const c = extractLines('finish the joins lab by Friday', { today })[0];
  assert.equal(c.label, 'finish the joins lab');
  assert.equal(c.due, '2026-12-04');
  assert.equal(c.needsConfirm, true, 'a weekday is said back in full before it is kept');
  const src = T.addSource('My list', { kind: 'spoken' });
  const id = T.confirmTask(src, c.key, c.label, c.due);
  assert.equal(T.find('lab').length, 1, '"the lab" finds it');
  const moved = extractLines('x ' + 'Dec 2', { today })[0];
  T.correctDate(T.find('joins lab')[0].id, moved.due);
  // The same line said again must not bring the old date back.
  assert.equal(T.confirmTask(src, c.key, c.label, c.due), id);
  const rows = rundown({ today: '2026-12-02', now: new Date(2026, 11, 2, 9, 0).getTime(), tasks: T.list('2026-12-02'), reminders: [], goal: null, leftOff: null });
  const text = renderText(rows, { today: '2026-12-02' });
  assert.equal((text.match(/joins lab/g) || []).length, 1, 'once');
  assert.match(text, /^Wednesday, December 2\n1\. Finish the joins lab\./);
  T.markDone(id);
  assert.equal(renderText(rundown({ today: '2026-12-02', now: new Date(2026, 11, 2, 9, 0).getTime(), tasks: T.list('2026-12-02'), reminders: [], goal: null, leftOff: null }), { today: '2026-12-02' }), '', 'and it is gone when it is done');
  fs.rmSync(dir, { recursive: true, force: true });
});

// ---- "add" heard as "I'd" (the try of 2026-11-30) ----
test('list words: "add" misheard, or not heard at all, is still an add when the sentence ends "to my list"', () => {
  const { parseListAsk } = require('../src/list-asks');
  const add = (t) => { const a = parseListAsk(t); return a && a.kind === 'add' ? a.what : a; };
  // The five tries in the log, exactly as the speech engine wrote them.
  assert.equal(add("I'd send the report by Friday to my list."), 'send the report by Friday');
  assert.equal(add('At send the report by Friday to my list'), 'send the report by Friday');
  assert.equal(add('and buy a charger to my list'), 'buy a charger');
  assert.equal(add('Had call the bank to my list'), 'call the bank');
  // With no verb and no sound-alike the words are a remark, not an add: "I
  // have too much on my list" used to become a task (review 2026-11-30).
  assert.equal(add('send the report by Friday to my list'), null, 'the verb lost altogether is no longer guessed');
  assert.equal(add('Had three things on my list'), null);
  assert.equal(add("I'd like to add milk to my list"), 'milk');
  assert.equal(add('I want to add renew passport to my to-do list please'), 'renew passport');
  assert.equal(add('add buy charger to my list'), 'buy charger', 'the plain form is unchanged');
  // A question about the list, or something done with it, is never an add.
  for (const t of ['what did I add to my list', 'did you add that to my list?', 'can you read what is on my list', 'I want to listen to my list', 'go to my list', 'is there anything on my list', 'how many things are on my list?']) {
    const a = parseListAsk(t);
    assert.ok(!a || a.kind !== 'add', t + ' -> ' + JSON.stringify(a));
  }
  assert.deepEqual(parseListAsk('remove the charger from my list'), { kind: 'forget', words: 'charger' });
  assert.deepEqual(parseListAsk('take send the report off my list'), { kind: 'forget', words: 'send the report' });
  const words = HOST.slice(HOST.indexOf('async function listFromWords('), HOST.indexOf('function listAction('));
  assert.match(words, /a\.kind !== 'forget' \|\| a\.sure === false\) return false; sayShort\('I do not see that on your list\.'/, 'a remove from "my list" that finds nothing says so; from "the list" it routes on');
  assert.ok(words.indexOf('listFromWords') >= 0 && HOST.indexOf('if (await listFromWords(text, source, heardAt)) return;') < HOST.indexOf('const r = getReflex();\n  const reading'), 'read before the reflex layer, which would keep it as a note');
});

// ---- greeted the moment they are back (asked for 2026-11-30) ----
test('greeting: said by name when Nus knows it, and never a name with odd characters', () => {
  const { r, done } = rig({ t: new Date(2026, 10, 30, 22, 30, 0).getTime() });
  const g = r.greeting({ routine: { ...ROUTINE, auto: true }, routineWords: 'YouTube and Notepad', name: 'Maya Chen' });
  assert.equal(g.text, 'Evening, Maya. Starting your morning routine: YouTube and Notepad.');
  const b = rig();
  assert.match(b.r.greeting({ leftOff: LEFT, name: '' }).text, /^Morning\. Yesterday/, 'no name, no comma');
  const c = rig();
  assert.match(c.r.greeting({ leftOff: LEFT, name: '<b>x</b>; drop' }).text, /^Morning, bxb\. /, 'only letters of the first word are said');
  c.done(); b.done(); done();
});

test('host: the greeting comes when the person is back, after the wait they chose, and is said out loud unless switched off', () => {
  const soon = HOST.slice(HOST.indexOf('function greetSoon('), HOST.indexOf('// A catalog app by the name on its title bar'));
  assert.match(soon, /\[120, 180\]\.includes\(Number\(s\.greetingDelay\)\)/, 'at once, or after 2 or 3 minutes');
  assert.match(soon, /setTimeout\(attempt, wait \+ GREET_SETTLE_MS\)/);
  assert.match(soon, /shown = rtTryGreeting\(\)/, 'the same rules decide whether there is anything to say');
  assert.match(soon, /if \(\+\+tries < 6\) greetTimer = setTimeout\(attempt, 10000\)/, 'a few more looks while the Knot comes up, then it stops');
  const MAIN = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'main-companion.js'), 'utf8');
  assert.match(MAIN, /greet\('start'\);/, 'at start-up');
  assert.match(MAIN, /powerMonitor\.on\('resume', \(\) => greet\('wake'\)\); powerMonitor\.on\('unlock-screen', \(\) => greet\('unlock'\)\);/, 'on wake and on unlock');
  assert.match(MAIN, /for \(const key of \['morningGreeting', 'greetingSpoken'\]\) if \(typeof patch\[key\] === 'boolean'\)/, 'both switches can be saved');
  assert.match(MAIN, /if \(\[0, 120, 180\]\.includes\(patch\.greetingDelay\)\) clean\.greetingDelay = patch\.greetingDelay;/, 'and only those three waits');
  const greet = HOST.slice(HOST.indexOf('function rtTryGreeting('), HOST.indexOf('async function reflexAppsReady('));
  assert.match(greet, /speak: s\.greetingSpoken !== false && \/\^routine_\/\.test\(g\.kind\) \? \(g\.say \|\| g\.text\) : ''/, 'a routine greeting is spoken unless switched off; one that quotes their last ask is only shown');
  assert.match(greet, /await reflexAppsReady\(20000\);\n      if \(run !== rtRoutineRun\) return;/, 'the start waits for the app list, and "Not today" still stops it');
  assert.match(HOST, /clearTimeout\(rtRoutineTimer\); rtRoutineTimer = null; rtRoutineRun\+\+; rtRoutineLiveUntil = 0;/);
  const HOME = fs.readFileSync(path.join(__dirname, '..', 'home', 'index.html'), 'utf8');
  for (const id of ['morning-greeting', 'greeting-delay', 'greeting-spoken']) assert.ok(HOME.includes('id="' + id + '"'), id + ' is on the Settings page');
  assert.match(HOME, /<option value="0">As soon as I am back<\/option><option value="120">After 2 minutes<\/option><option value="180">After 3 minutes<\/option>/);
  const { DEFAULTS_FOR_TEST } = { DEFAULTS_FOR_TEST: fs.readFileSync(path.join(__dirname, '..', 'src', 'store.js'), 'utf8') };
  assert.match(DEFAULTS_FOR_TEST, /greetingDelay: 0,\n  greetingSpoken: true,/, 'at once and spoken unless changed');
});

// ---- the independent review before release (2026-11-30) ----
test('review B1: nothing is acted on from a half-heard sentence meant for the set-up, the list, a routine or a watch', () => {
  const partial = HOST.slice(HOST.indexOf('onPartial: (text, meta) =>'), HOST.indexOf('// Names whisper should know'));
  assert.ok(partial.indexOf('if (morningAskPending() || layerWords(text)) return;') > 0 && partial.indexOf('if (morningAskPending() || layerWords(text)) return;') < partial.indexOf('getReflex().handle(text, { final: false'), 'checked before any early action');
  const src = HOST.slice(HOST.indexOf('const LAYER_OPEN = '), HOST.indexOf('// The words about routines (src/reflex/routine-asks.js)'));
  const layerWords = new Function(src + '; return layerWords;')();
  for (const s of ['set up my morning', 'do my morning routine', 'remember how I did that', 'watch my gmail for', 'tell me when an email', 'add send the report', "I'd send the report by", 'move the report to', 'show my list']) assert.equal(layerWords(s), true, s);
  for (const s of ['open chrome and gmail', 'where is the export button', 'search for lofi beats', 'how do I make a pivot table', 'turn it up', 'next tab']) assert.equal(layerWords(s), false, s);
  // The openers added with the second review's phrasings (2026-12-01).
  for (const s of ['open my to do list', 'pull up my list', 'run the morning routine', 'create a morning routine', 'play my study routine', 'tick off the', 'I finished the', "I'm done with", 'notify me when grades',
    'cancel the OA watch', 'turn off my morning', "don't do my morning", 'help me set up my', 'new task: email', 'reschedule the lab to', 'stop', 'not today']) assert.equal(layerWords(s), true, s);
  for (const s of ['open my email', 'play some music', 'what is the capital of France', 'scroll down', 'close this tab', 'open notepad']) assert.equal(layerWords(s), false, s);
});

test('review B2: only a whole short answer sets when the routine runs; "every" inside a question does not', () => {
  const words = HOST.slice(HOST.indexOf('async function setupWords('), HOST.indexOf('async function morningAnswer('));
  const m = /const c = (\/\^[\s\S]+?) \? 'every'\n\s+: (\/\^[\s\S]+?) \? 'askfirst'\n\s+: (\/\^[\s\S]+?) \? 'manual' : '';/.exec(words);
  assert.ok(m, 'three anchored answers');
  const re = m.slice(1, 4).map((s) => new Function('return ' + s.replace(/\.test\(said\)$/, ''))());
  assert.match(words, /const said = t\.replace\(\/\[\\s,\]\+\(\?:please\|pls\|thanks\|thank you\)\[\.!\]\*\$\/i, ''\)\.replace\(\/\[\.!\]\+\$\/, ''\);/, 'polite words and the full stop are taken off first');
  const pick = (t) => { const said = t.replace(/[\s,]+(?:please|pls|thanks|thank you)[.!]*$/i, '').replace(/[.!]+$/, ''); return re[0].test(said) ? 'every' : re[1].test(said) ? 'askfirst' : re[2].test(said) ? 'manual' : ''; };
  // The second review (2026-12-01): left to route on, "do it every morning"
  // replaced the morning that had just been saved.
  for (const s of ['do it every morning', 'run it every morning', 'start it every morning', 'every morning please', 'yes, every morning please', 'Ok, every day.']) assert.equal(pick(s), 'every', s);
  for (const s of ['ask me first please', 'yeah, ask me first', 'ask first']) assert.equal(pick(s), 'askfirst', s);
  for (const s of ['yes', 'ok', 'sure']) assert.equal(pick(s), '', s + ' does not say which');
  assert.match(words, /if \(!c && \/\^\(\?:yes\|yeah\|yep\|ok\|okay\|sure\)\$\/i\.test\(said\)\) \{ setupBubble\(MS\.scheduleAgain, SCHEDULE_BUTTONS\); return true; \}/, 'so the card asks again');
  assert.equal(pick('every morning'), 'every');
  assert.equal(pick('Yes, every morning.'), 'every');
  assert.equal(pick('ask me first'), 'askfirst');
  assert.equal(pick('only when I ask'), 'manual');
  assert.equal(pick('no'), 'manual');
  for (const q of ['how do I select every other row in Excel', 'ask Claude about this', 'it always crashes', 'no idea what this error means', 'can you do this automatically for each file']) assert.equal(pick(q), '', q);
  assert.match(words, /if \(!c\) return false;/, 'anything else routes on as an ordinary ask');
});

test('review S2, S3, S4: the greeting steps aside when the run begins, a run can be stopped, and nothing starts behind the lock screen', () => {
  const greet = HOST.slice(HOST.indexOf('function rtTryGreeting('), HOST.indexOf('async function reflexAppsReady('));
  assert.match(greet, /if \(rtShowing && rtShowing\.hook === 'morning_routine'\) \{ rtEnd\('used'\); guideDismiss\('retention'\); \}\n\s+runRoutineNow\(g\.routine, \{ only: Routines\.autoSteps, thenWatch: true, shouldStop: \(\) => run !== rtRoutineRun \}\)/);
  assert.ok(!/flash\('Starting your morning routine/.test(greet), 'with greetings off it is still a bubble with "Not today", never a bare line');
  const run = HOST.slice(HOST.indexOf('async function runSteps('), HOST.indexOf('async function writeFresh('));
  assert.match(run, /if \(opts\.shouldStop && opts\.shouldStop\(\)\) break;/, 'checked before every step');
  assert.match(HOST, /catch \(_\) \{ \/\* said below either way \*\/ \}\n\s+clearTimeout\(rtRoutineTimer\); rtRoutineTimer = null; rtRoutineRun\+\+;/, '"stop doing that every morning" also stops a start that is waiting');
  // The second review: only the button stopped it. Now the words do too.
  const rfw = HOST.slice(HOST.indexOf('async function routineFromWords('), HOST.indexOf('const a = parseRoutineAsk(text);'));
  const stopRe = new Function('return ' + /&& (\/\^\(\?:stop\|[^\n]+?\/i)\.test\(String\(text/.exec(rfw)[1])();
  for (const s of ['stop', 'Stop it.', 'not today', 'cancel', 'wait', 'no', "don't"]) assert.equal(stopRe.test(s), true, s);
  for (const s of ['stop my morning routine', 'not today, tomorrow maybe', 'cancel my subscription', 'no idea']) assert.equal(stopRe.test(s), false, s);
  assert.match(rfw, /if \(rtRoutineLiveUntil > Date\.now\(\) && /, 'only while a routine that started by itself is counting down or running');
  assert.match(rfw, /retentionAction\('rt-routine-stop'\);/, 'and it is the same as the button: the routine stays saved and stays on its mornings');
  assert.match(HOST, /pm\.getSystemIdleTime\(\) < 60 && pm\.getSystemIdleState\(60\) !== 'locked'/, 'typing a PIN on the lock screen is not being back');
  assert.match(HOST, /if \(!S \|\| !S\.plan \|\| S\.stage === 'trying'\) return;/, 'a second press of Try it does nothing');
});

test('review S6, S9 and the rest: an ordinary ask passes through a set-up, "no" ends it, and last night counts as where they left off', () => {
  const words = HOST.slice(HOST.indexOf('async function setupWords('), HOST.indexOf('async function morningAnswer('));
  assert.match(words, /if \(ordinary && S\.stage !== 'schedule'\) return false;/);
  assert.ok(words.indexOf("if (ordinary && S.stage !== 'schedule') return false;") < words.indexOf("if (S.stage === 'ask') {"), 'before any stage takes the words');
  assert.match(words, /S\.stage !== 'question' && S\.stage !== 'schedule' && \/\^\(\?:no\|nope\|nah\|no thanks\|no thank you\)/, '"no" ends the set-up unless it answers a question');
  assert.equal((HOST.match(/getDiary\(\)\.leftOff\(\{ includeToday: true \}\)/g) || []).length >= 3, true, 'the greeting and the list both count work done after midnight');
  assert.ok(!/else if \(!a\.name\) routine = Routines\.latest\(file\);/.test(HOST), '"do it every day" never picks some other saved routine');
  assert.equal((HOST.match(/\{ again: true \}\)/g) || []).length, 2, 'an item said again after it was done is added again');
  assert.match(HOST, /if \(!asked && \(knotBusyWithSomething\(\) \|\| tour \|\| !rtFree\(\)\)\) return 0;/, 'a watch is only read when its finds can be shown');
  const MAIN = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'main-companion.js'), 'utf8');
  assert.match(MAIN, /if \(patch\.when === 'morning' \|\| patch\.auto === true\) \{ try \{ companion\.routineSet\(\); \}/, 'switched on from the dashboard it waits for the next start of day');
});

// ---- the second independent review (2026-12-01) ----
test('second review B1: a guess that something is done asks first; only the list\'s own verbs mark at once', () => {
  const words = HOST.slice(HOST.indexOf('async function listFromWords('), HOST.indexOf('function listAction('));
  assert.match(words, /if \(hits\.length === 1 && a\.sure === true\) \{ try \{ T\.markDone\(hits\[0\]\.id\); \}/, 'marked at once only when the words left no doubt');
  assert.match(words, /text: 'Mark "' \+ hits\[0\]\.label \+ '" done on your list\?'/, 'otherwise one question with two buttons');
  assert.match(words, /actions: \[\{ id: 'rt-ls-pick:0', label: 'Mark done', primary: true \}, \{ id: 'rt-ls-no', label: 'No' \}\]/);
});

test('second review B2: a morning that is there is added to, never replaced', () => {
  const rfw = HOST.slice(HOST.indexOf('async function routineFromWords('), HOST.indexOf('async function frontText('));
  assert.match(rfw, /const have = steps\.length \? Routines\.find\(file, 'morning'\) : null;\n\s+if \(have\) \{ try \{ addedTo = Routines\.addSteps\(file, have\.savedAt, steps\); \}/, '"do that every morning"');
  assert.match(HOST, /if \(have\) saved = Routines\.addSteps\(routinesFile\(\), have\.savedAt, s\.candidate\.steps\) \? Routines\.update\(routinesFile\(\), have\.savedAt, \{ when: 'morning', auto \}\) : null;/, 'the routine Nus noticed');
  // Redoing the set-up keeps the schedule until the person picks again.
  const save = HOST.slice(HOST.indexOf('function setupSave('), HOST.indexOf('function setupSchedule('));
  assert.match(save, /Object\.assign\(\{ name: 'morning', minSteps: 1 \}, old \? \{ when: 'morning', auto: old\.auto === true \} : \{\}\)/);
  assert.match(save, /setupBubble\(old \? \(old\.auto === true \? MS\.keptEvery : MS\.keptAsk\) : MS\.schedule, SCHEDULE_BUTTONS\);/);
});

test('second review B3: when Hands types, the ask that led to it keeps no words', () => {
  assert.match(HOST, /hands: \{ request: \(op, p, ms\) => \{ if \(op === 'keys\.text'\) diaryTyped\(30 \* 60000\); /);
  assert.match(HOST, /getDiary\(\)\.typedFor\(\{ withinMs: withinMs \|\| 60000 \}\)/);
  const { diary, clock, done } = rig();
  diary.note({ kind: 'ask', text: 'reply to this email saying I cannot make it Friday' });
  clock.t += 8 * 60000;
  assert.equal(diary.typedFor({ withinMs: 30 * 60000 }), true, 'Hands may type minutes into the task');
  assert.deepEqual(diary.panel().rows.map((r) => r.text), ['(typed something for you)']);
  done();
});

test('second review S1, S8: an ordinary ask passes through every stage of a set-up, and a card left alone closes', () => {
  const src = HOST.slice(HOST.indexOf('const ASK_LED = '), HOST.indexOf('function setupBubble('));
  const { ASK_LED, EDIT_LED } = new Function(src + '; return { ASK_LED, EDIT_LED };')();
  for (const s of ['what time is it', 'what does this error mean', 'why is my wifi slow?', 'how do I center this div', 'remind me at 4 to call mom', 'summarize this page', 'turn on my tasks', 'take a screenshot', 'mute', 'what is the capital of France']) assert.equal(ASK_LED.test(s), true, s);
  for (const s of ['gmail and my calendar', 'open chrome', 'spotify', 'change step two to Calculator', 'Good morning, here is your list']) assert.equal(ASK_LED.test(s), false, s);
  for (const s of ['change step 2 to Calculator', 'remove step 1', 'no, remove the first one', 'add spotify', 'swap gmail for outlook', 'use edge instead', 'actually drop the list', 'the second one should be Word', 'not chrome, edge']) assert.equal(EDIT_LED.test(s), true, s);
  for (const s of ['open chrome', 'summarize this page', 'mute', 'take a screenshot', 'looks good', 'play some music', 'where is the export button']) assert.equal(EDIT_LED.test(s), false, s);
  const words = HOST.slice(HOST.indexOf('async function setupWords('), HOST.indexOf('async function morningAnswer('));
  assert.match(words, /if \(ASK_LED\.test\(t\) && \(!a \|\| a\.kind !== 'plan' \|\| a\.rows\.every\(\(x\) => x\.kind === 'unknown'\)\)\) return false;/, 'first card');
  assert.match(words, /if \(S\.stage === 'question' && S\.question\) \{\n(?:\s+\/\/[^\n]*\n)*\s+if \(ASK_LED\.test\(t\)\) return false;/, 'a step\'s question');
  assert.match(words, /if \(S\.stage === 'edit' \? ASK_LED\.test\(t\) : !EDIT_LED\.test\(t\)\) return false;/, 'the review and tried cards');
  assert.match(words, /const skipsStep = S\.stage === 'question' && S\.question && /, '"skip it" on one step removes that step only');
  const bubble = HOST.slice(HOST.indexOf('function setupBubble('), HOST.indexOf('function setupApps('));
  assert.match(bubble, /setupIdleTimer = setTimeout\(\(\) => \{ if \(morningSetup && Date\.now\(\) >= morningSetup\.until\) \{ routeLog\('morning set-up: left alone, closed'\); setupEnd\(''\); \} \}, SETUP_IDLE_MS \+ 1000\);/);
  assert.match(bubble, /clearTimeout\(setupIdleTimer\); setupIdleTimer = null;\n\s+morningSetup = null;/);
});

test('second review S3, S7, S11: a watch waits for the person, the switch says what it does, and a reminder is never read to the room', () => {
  const tick = HOST.slice(HOST.indexOf('async function watchTick('), HOST.indexOf('async function watchFromWords('));
  assert.ok(tick.indexOf('if (!rtPersonHere()) return;') > 0 && tick.indexOf('if (!rtPersonHere()) return;') < tick.indexOf('watchTickAt = Date.now();'), 'not counted as a look, so the next tick with the person here checks');
  const HOME = fs.readFileSync(path.join(__dirname, '..', 'home', 'index.html'), 'utf8');
  assert.match(HOME, /A routine set to Every morning starts either way: change that under Saved, Routines\./);
  const { r, clock, done } = rig({ t: new Date(2026, 11, 1, 9, 0, 0).getTime() });
  const g = r.greeting({ routine: { ...ROUTINE, auto: true }, routineWords: 'Gmail', reminders: [{ at: clock.t + 7 * HOUR, what: 'call the clinic about results', kind: 'reminder' }] });
  assert.match(g.text, /you have: call the clinic about results\./, 'shown');
  assert.ok(!/clinic/.test(g.say), 'not spoken');
  assert.match(g.say, /Starting your morning routine: Gmail\.$/);
  done();
});

// ---- what is new (0.1.41): an install that took an update is told what it gives them, first ----
const NEWS = '2026-12-quick';
// An install that was used on 20 Nov and starts this build eleven days later.
function updater() {
  const x = rig({ t: new Date(2026, 10, 20, 9, 0, 0).getTime() });
  x.r.noteEngaged();
  x.clock.t += 11 * DAY_MS;
  x.r.whatsNewLook(NEWS);
  return x;
}
const savedState = (g) => { try { return JSON.parse(fs.readFileSync(path.join(g.dir, 'retention.json'), 'utf8')); } catch (_) { return {}; } };

test('what is new: owed to an install that had Nus before, never to a new one, however late its first quiet moment comes', () => {
  const a = updater();
  assert.equal(a.r.whatsNewDue(NEWS), true, 'owed');
  assert.equal(a.r.whatsNewDue(''), false);
  assert.equal(a.r.whatsNewDue('some-other-words'), false, 'only the words this build looked for at start-up');
  // A new install: the look at start-up comes before anything counts as use.
  const b = rig({ t: new Date(2026, 11, 1, 23, 50, 0).getTime() });
  b.r.whatsNewLook(NEWS);
  b.r.noteEngaged();
  assert.equal(b.r.whatsNewDue(NEWS), false);
  // The review's case: used at 23:50, first quiet moment at 00:10, and again days later after restarts.
  b.clock.t += 20 * 60000;
  b.r.whatsNewLook(NEWS);
  assert.equal(b.r.whatsNewDue(NEWS), false, 'ten minutes past midnight it is still a new install');
  b.clock.t += 5 * DAY_MS; b.r.noteEngaged(); b.r.whatsNewLook(NEWS);
  assert.equal(b.r.whatsNewDue(NEWS), false, 'and days later too: the first look decided it for good');
  // Without the look at start-up nothing is owed to anyone (the host test pins that the look is made).
  const c = rig({ t: new Date(2026, 10, 20, 9, 0, 0).getTime() });
  c.r.noteEngaged(); c.clock.t += 11 * DAY_MS;
  assert.equal(c.r.whatsNewDue(NEWS), false);
  // New words later are news to the install that was new this time.
  b.r.whatsNewLook('2027-01-next');
  assert.equal(b.r.whatsNewDue('2027-01-next'), true);
  a.done(); b.done(); c.done();
});

test('what is new: a fix release with the same words does not show it again', () => {
  const x = updater();
  x.r.whatsNewShown(NEWS); x.r.whatsNewDone();
  // The next build starts: same words, so the same look.
  x.clock.t += 3 * DAY_MS;
  x.r.whatsNewLook(NEWS);
  assert.equal(x.r.whatsNewDue(NEWS), false);
  x.done();
});

test('what is new: up to twice, twelve hours apart, never again after a button, and it stands in for the morning news line', () => {
  const x = updater();
  assert.equal(x.r.morningNewsDue({}), true, 'before the card, the old one-line news was owed');
  x.r.whatsNewShown(NEWS);
  assert.equal(x.r.whatsNewDue(NEWS), false, 'not twice in a row');
  assert.equal(x.r.morningNewsDue({}), false, 'the card said it: the one line never follows');
  assert.equal(x.r.morningAskDue({}), false, 'and the morning question does not come the same day');
  x.clock.t += 11 * HOUR;
  assert.equal(x.r.whatsNewDue(NEWS), false, 'eleven hours on, across midnight or not, is too soon');
  x.clock.t += 2 * HOUR;
  assert.equal(x.r.whatsNewDue(NEWS), true, 'left untouched, it comes once more');
  x.r.whatsNewShown(NEWS);
  x.clock.t += 3 * DAY_MS;
  assert.equal(x.r.whatsNewDue(NEWS), false, 'twice is the most');
  // A button pressed on the first showing ends it.
  const y = updater();
  y.r.whatsNewShown(NEWS); y.r.whatsNewDone();
  y.clock.t += 2 * DAY_MS;
  assert.equal(y.r.whatsNewDue(NEWS), false);
  // An install that already saw the 0.1.40 news line still gets the card, and keeps that day.
  const z = rig({ t: new Date(2026, 10, 20, 9, 0, 0).getTime() });
  z.r.noteEngaged();
  z.clock.t += 11 * DAY_MS;
  z.r.morningNewsDue({}); z.r.morningNewsShown();
  const before = savedState(z).morningNews;
  assert.ok(before, 'the day the one line was shown');
  z.clock.t += DAY_MS;
  z.r.whatsNewLook(NEWS);
  assert.equal(z.r.whatsNewDue(NEWS), true);
  z.r.whatsNewShown(NEWS);
  assert.equal(savedState(z).morningNews, before);
  x.done(); y.done(); z.done();
});

test('what is new: outside the weekly count and the holdout, but never in a quiet spell', () => {
  const x = rig({ t: new Date(2026, 11, 1, 9, 0, 0).getTime(), group: 'off' });
  assert.equal(x.r.canPop('whats_new'), true, 'the holdout took the update too');
  assert.equal(x.r.canPop('knot_report'), false);
  x.r.popped('whats_new');
  assert.equal((savedState(x).popups || []).length, 0, 'it spends nothing of the week');
  for (let i = 0; i < 3; i++) assert.equal(x.r.outcome('whats_new', 'ignored').quiet, false, 'left untouched, it never starts a quiet spell');
  // Three other pop-ups left untouched start a quiet spell; the card waits until the Knot is called.
  const q = updater();
  for (let i = 0; i < 3; i++) q.r.outcome('knot_report', 'ignored');
  assert.equal(q.r.quiet(), true);
  assert.equal(q.r.whatsNewDue(NEWS), false, 'it comes unasked, so not now');
  q.r.noteEngaged();
  assert.equal(q.r.whatsNewDue(NEWS), true, 'after the person calls the Knot, it does');
  x.done(); q.done();
});

test('host: what is new is decided at start-up, comes first, keeps its lines, and its buttons do only what they say', () => {
  const init = HOST.slice(HOST.indexOf('function initCompanion('), HOST.indexOf('const allowMedia = '));
  assert.match(init, /try \{ getRetention\(\)\.whatsNewLook\(WHATS_NEW_ID\); \}/, 'the one look, before the tour and before any use');
  assert.equal((HOST.match(/whatsNewLook\(/g) || []).length, 1, 'and nowhere else');
  const order = ['if (rtTryGreeting()) return true;', "if (store.getSettings().proactive === false || !rtPersonHere()) return false;", 'if (rtTryWhatsNew()) return true;', 'R.knotReport()', 'if (rtTryDictationNews()) return true;', 'if (rtTryMorningNews()) return true;', 'if (rtTryRoutineOffer()) return true;'];
  const at = order.map((s) => HOST.indexOf(s, HOST.indexOf('function rtTryQuietMoment(')));
  assert.ok(at.every((n) => n > 0), 'every step is there');
  assert.deepEqual(at.slice().sort((a, b) => a - b), at, 'after the greeting and the speak-first switch, before every other offer');
  // The two offers that can come outside the quiet moment wait for it too.
  const ask = HOST.slice(HOST.indexOf('function rtTryMorningAsk('), HOST.indexOf('// What is new, for an install that took an update'));
  assert.match(ask, /if \(R\.whatsNewDue\(WHATS_NEW_ID\)\) return false;/, 'the morning question, which comes after a win');
  const offer = HOST.slice(HOST.indexOf('function rtTryRoutineOffer('), HOST.indexOf('function rtTryRoutineOffer(') + 600);
  assert.match(offer, /if \(R\.whatsNewDue\(WHATS_NEW_ID\)\) return false;/, 'the routine offer, which comes after a quick command');
  const src = HOST.slice(HOST.indexOf("const WHATS_NEW_ID = "), HOST.indexOf('function appVersion('));
  const W = new Function(src + '; return { WHATS_NEW_ID, WHATS_NEW_URL, WHATS_NEW_MS, WHATS_NEW_LEAD, WHATS_NEW_QUICK, WHATS_NEW_MORNING, WHATS_NEW_REST };')();
  assert.equal(W.WHATS_NEW_ID, NEWS);
  const all = [W.WHATS_NEW_LEAD, W.WHATS_NEW_QUICK, W.WHATS_NEW_MORNING].concat(W.WHATS_NEW_REST).join('\n');
  for (const w of ['morning', 'list', 'where did I leave off', 'drawing on your screen', 'check my work', 'open my downloads folder', 'is Hands on', 'While I run, no app or site opens by itself unless you choose it']) assert.ok(all.includes(w), w);
  assert.match(W.WHATS_NEW_QUICK, /^Quick commands now open folders and lock your PC: /, 'apps opened before this update too');
  assert.ok(!/open Spotify|cannot make out|nothing starts by itself|I open it all|your morning, ready/i.test(all), 'no line says more than the app does');
  assert.ok(!/morning|quick command|open my/i.test(W.WHATS_NEW_REST.join(' ')), 'the two lines that need quick commands are left out when they are off');
  assert.ok(!/click and type|hands free|study session|red pen|\bpen\b/i.test(all), 'nothing this build does not have, and Hands has its own offer');
  assert.ok(!/\u2014/.test(all), 'no long dash');
  assert.ok(all.length < 560, 'a card, not a page');
  assert.equal(W.WHATS_NEW_URL, 'https://potlakai.github.io/nus/new/');
  assert.ok(W.WHATS_NEW_MS >= 120000, 'long enough to read');
  const card = HOST.slice(HOST.indexOf('function rtTryWhatsNew('), HOST.indexOf('// Once, for an install that had Nus before this update'));
  assert.match(card, /if \(!R\.whatsNewDue\(WHATS_NEW_ID\)\) return false;/);
  assert.match(card, /concat\(quick \? \[WHATS_NEW_QUICK, WHATS_NEW_MORNING\] : \[\], WHATS_NEW_REST\)\.join\('\\n'\)/);
  assert.match(card, /const canSetUp = quick && !has;/, 'the set-up is one press away when there is no morning yet');
  assert.match(card, /\{ id: 'rt-new-open', label: 'See it all', primary: !canSetUp \}, \{ id: 'rt-ok', label: 'OK' \}/);
  assert.match(card, /rtShow\('whats_new', 'what is new', text, actions, \{ ms: WHATS_NEW_MS, style: 'recall' \}\);\n\s+if \(shown\) \{ R\.whatsNewShown\(WHATS_NEW_ID\);/);
  assert.match(HOST, /style: extra && extra\.style \? extra\.style : undefined/, 'the lines of the card are kept as lines');
  const CSS = fs.readFileSync(path.join(__dirname, '..', 'renderer', 'styles.css'), 'utf8');
  assert.match(CSS, /#guide-bubble\[data-style="recall"\] \.gb-text \{ white-space: pre-wrap; \}/);
  assert.match(HOST, /\} else if \(id === 'rt-new-open'\) \{\n(?:\s+\/\/[^\n]*\n)*\s+if \(!rtShowing \|\| rtShowing\.hook !== 'whats_new'\) return;\n\s+rtEnd\('used'\); guideDismiss\('retention'\);\n\s+shell\.openExternal\(WHATS_NEW_URL\)\.catch\(\(\) => \{\}\);/, 'the page is a fixed address held in the host');
  assert.match(HOST, /if \(s\.hook === 'whats_new' && how === 'used'\) \{ try \{ getRetention\(\)\.whatsNewDone\(\); \}/, 'only a button means it was read; an ask that closes it does not');
  assert.match(HOST, /setTimeout\(\(\) => rtEnd\('ignored'\), \(extra && extra\.ms\) \|\| RT_IGNORE_MS\)/);
});
