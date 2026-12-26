// The morning planner (storyboard 2026-11-30, section 2): a description of the
// person's morning becomes a preview of steps, questions and "not yet" rows,
// and nothing runs. The sentence from the first real try is the main case.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { buildCatalog } = require('../src/reflex/catalog');
const mp = require('../src/reflex/morning-plan');
const { planMorning, nextQuestion, answer, editPlan, ready, planLines, toSteps, WORDS, WHY } = mp;

const APPS = buildCatalog(['Notepad', 'Calculator', 'Google Chrome', 'Microsoft Edge', 'Firefox', 'Spotify', 'Excel', 'Notion']
  .map((name, i) => ({ name, appId: 'app' + i })));
const opts = { apps: APPS };
const told = (text) => planMorning(text, { apps: APPS, explicit: true });
const kinds = (plan) => plan.rows.map((r) => r.kind);
const labels = (plan) => plan.rows.map((r) => r.label);

const FIRST_TRY = 'Study music on Youtube on chrome, and then open notepad and greet me with "Good Morning! Heres your todo list, and then wrtie my todo list';
const YT = 'https://www.youtube.com/results?search_query=study%20music';

// Every label and line a test produced, checked for dashes and emoji at the end.
const seen = [];
const keep = (plan) => { if (plan && plan.rows) { seen.push(...labels(plan), ...planLines(plan)); const q = nextQuestion(plan); if (q) seen.push(q.text, ...q.actions.map((a) => a.label)); } return plan; };

// Everything except the named rows stays exactly as it was.
function onlyChanged(before, after, ids) {
  const was = new Map(before.rows.map((r) => [r.id, r]));
  for (const r of after.rows) if (!ids.includes(r.id) && was.has(r.id)) assert.deepEqual(r, was.get(r.id), 'row ' + r.id + ' was not aimed at');
}

// ---- the 19 rows of the storyboard table ------------------------------------------

test('storyboard 1: "notepad" is one row, nothing added', () => {
  const p = keep(told('notepad'));
  assert.deepEqual(p.rows, [{ id: 'r1', kind: 'open_app', label: 'Open Notepad', appKey: 'notepad', appName: 'Notepad' }]);
  assert.equal(nextQuestion(p), null);
  assert.equal(ready(p), true);
});

test('storyboard 2: "canvas" asks for the address and never guesses a URL', () => {
  const p = keep(told('canvas'));
  assert.deepEqual(kinds(p), ['unknown']);
  assert.equal(p.rows[0].said, 'canvas');
  assert.equal(p.rows[0].suggest, null);
  assert.equal(p.rows[0].label, 'Open \'canvas\'?');
  const q = nextQuestion(p);
  assert.equal(q.text, 'Which Canvas address should I open?');
  assert.deepEqual(q.actions, [{ id: 'remove', label: 'Remove step' }]);
  assert.equal(ready(p), false);
  const fixed = keep(answer(p, 'r1', 'https://canvas.example.edu', opts));
  assert.deepEqual(fixed.rows, [{ id: 'r1', kind: 'open_site', label: 'Open canvas.example.edu', url: 'https://canvas.example.edu', site: 'canvas.example.edu', browser: null }]);
  assert.equal(ready(fixed), true);
});

test('storyboard 3: "chrome then calc pls" keeps the order', () => {
  const p = keep(told('chrome then calc pls'));
  assert.deepEqual(labels(p), ['Open Chrome', 'Open Calculator']);
  assert.equal(p.rows[0].appKey, 'google_chrome');
  assert.equal(p.rows[0].appName, 'Google Chrome');
  assert.equal(p.rows[1].appKey, 'calculator');
});

test('storyboard 4: "study music on youtube on chrome" is labelled a search', () => {
  const p = keep(told('study music on youtube on chrome'));
  assert.deepEqual(p.rows, [{ id: 'r1', kind: 'search', label: 'Search YouTube for \'study music\' in Chrome', url: YT, site: 'YouTube', query: 'study music', browser: 'Google Chrome' }]);
});

test('storyboard 5: a playlist link the person gave opens as written, and the step shows where it goes', () => {
  const link = 'https://www.youtube.com/playlist?list=PLabc123';
  const p = keep(told('play this when i get on ' + link));
  assert.deepEqual(p.rows, [{ id: 'r1', kind: 'open_site', label: 'Open youtube.com/playlist?list=PLabc123', url: link, site: 'YouTube', browser: null }]);
  const inChrome = keep(told('play this in chrome when i get on ' + link));
  assert.equal(inChrome.rows[0].browser, 'Google Chrome');
  assert.equal(inChrome.rows[0].label, 'Open youtube.com/playlist?list=PLabc123 in Chrome');
});

test('storyboard 6: "spotfy and my todo" asks about Spotify and keeps the list', () => {
  const p = keep(told('spotfy and my todo'));
  assert.deepEqual(kinds(p), ['unknown', 'list']);
  assert.deepEqual(p.rows[0], { id: 'r1', kind: 'unknown', label: 'Open \'spotfy\'?', said: 'spotfy', suggest: { appKey: 'spotify', appName: 'Spotify' } });
  assert.deepEqual(p.rows[1], { id: 'r2', kind: 'list', label: 'Show my list', where: 'nus' });
  const q = nextQuestion(p);
  assert.deepEqual(q, { rowId: 'r1', text: 'Did you mean Spotify?', actions: [{ id: 'use', label: 'Use Spotify' }, { id: 'remove', label: 'Remove step' }] });
  const used = keep(answer(p, 'r1', 'use', opts));
  assert.deepEqual(used.rows[0], { id: 'r1', kind: 'open_app', label: 'Open Spotify', appKey: 'spotify', appName: 'Spotify' });
  assert.deepEqual(used.rows[1], p.rows[1]);
  assert.equal(ready(used), true);
  const gone = keep(answer(p, 'r1', 'remove', opts));
  assert.deepEqual(gone.rows, [p.rows[1]]);
});

test('storyboard 7: "open notepad n wrtie good morning maya" writes the words as typed', () => {
  const p = keep(told('open notepad n wrtie good morning maya'));
  assert.deepEqual(p.rows, [
    { id: 'r1', kind: 'open_app', label: 'Open Notepad', appKey: 'notepad', appName: 'Notepad' },
    { id: 'r2', kind: 'write', label: 'Write \'good morning maya\' in a fresh Notepad document', text: 'good morning maya' },
  ]);
  assert.equal(nextQuestion(p), null);
});

test('storyboard 8: a greeting with no words is the fixed line, with no question', () => {
  const p = keep(told('greet me then give me my list'));
  assert.deepEqual(kinds(p), ['open_app', 'write', 'list']);
  assert.equal(p.rows[0].appKey, 'notepad', 'Notepad is put in front of the write');
  assert.equal(p.rows[1].text, 'Good morning.');
  assert.equal(p.rows[1].label, 'Write \'Good morning.\' in a fresh Notepad document');
  assert.equal(p.rows[2].where, 'notepad');
  assert.equal(p.rows[2].label, 'Add today\'s list there');
  assert.equal(nextQuestion(p), null);
  assert.equal(ready(p), true);
});

test('storyboard 9: "just show what\'s due today. no music" shows the list and adds no audio', () => {
  const p = keep(told('just show what\'s due today. no music'));
  assert.deepEqual(p.rows, [{ id: 'r1', kind: 'list', label: 'Show what is due today', dueToday: true, where: 'nus' }]);
  assert.deepEqual(p.left, ['no music']);
});

test('storyboard 10: "don\'t read my email" never becomes a step', () => {
  const p = keep(told('gmail n my classes but don\'t read my email'));
  assert.deepEqual(kinds(p), ['open_site', 'unknown']);
  assert.deepEqual(p.rows[0], { id: 'r1', kind: 'open_site', label: 'Open Gmail', url: 'https://mail.google.com', site: 'Gmail', browser: null });
  assert.equal(p.rows[1].said, 'my classes');
  assert.equal(nextQuestion(p).text, 'Which site has your classes?');
  assert.ok(!p.rows.some((r) => /read|email/i.test(r.label) && r.kind !== 'open_site'));
});

test('storyboard 11: "open my notes" asks which notes, never Notepad', () => {
  const p = keep(told('open my notes'));
  assert.deepEqual(p.rows, [{ id: 'r1', kind: 'unknown', label: 'Open \'my notes\'?', said: 'my notes', suggest: null }]);
  assert.deepEqual(nextQuestion(p), { rowId: 'r1', text: 'What is \'my notes\'?', actions: [{ id: 'remove', label: 'Remove step' }] });
  const typed = keep(answer(p, 'r1', 'Notion', opts));
  assert.deepEqual(typed.rows, [{ id: 'r1', kind: 'open_app', label: 'Open Notion', appKey: 'notion', appName: 'Notion' }]);
});

test('storyboard 12: a later correction wins ("chrome actually edge")', () => {
  const p = keep(told('open chrome actually edge and go to youtube'));
  assert.deepEqual(p.rows, [{ id: 'r1', kind: 'open_site', label: 'Open YouTube in Edge', url: 'https://www.youtube.com', site: 'YouTube', browser: 'Microsoft Edge' }]);
});

test('storyboard 13: a time and a condition are shown as not yet, Excel still opens', () => {
  const p = keep(told('at 8 open excel unless i have class'));
  assert.deepEqual(kinds(p), ['unsupported', 'open_app', 'unsupported']);
  assert.deepEqual(p.rows[0], { id: 'r1', kind: 'unsupported', label: 'At 8', said: 'at 8', why: WHY.time });
  assert.equal(p.rows[1].label, 'Open Excel');
  assert.equal(p.rows[2].said, 'unless i have class');
  assert.equal(p.rows[2].why, WHY.classes);
  assert.deepEqual(planLines(p), ['1. At 8 (not yet)', '2. Open Excel', '3. Unless I have class (not yet)']);
  assert.equal(ready(p), true, 'not-yet rows do not block a trial');
  assert.deepEqual(toSteps(p), [{ intent: 'open_app', appKey: 'excel', appName: 'Excel', label: 'Open Excel' }]);
});

test('storyboard 14: typing into an email reply is not yet', () => {
  const p = keep(told('open gmail and type good morning in a reply'));
  assert.deepEqual(kinds(p), ['open_site', 'unsupported']);
  assert.equal(p.rows[0].label, 'Open Gmail');
  assert.equal(p.rows[1].said, 'type good morning in a reply');
  assert.equal(p.rows[1].why, WHY.reply);
  assert.equal(toSteps(p).length, 1);
});

test('storyboard 15: "same stuff as yesterday" asks what to open first', () => {
  const p = keep(told('same stuff as yesterday'));
  assert.deepEqual(kinds(p), ['unknown']);
  assert.equal(nextQuestion(p).text, 'What should I open first?');
  assert.equal(ready(p), false);
});

test('storyboard 16: "um do my chem prep or whatever" asks what to open for it', () => {
  const p = keep(told('um do my chem prep or whatever'));
  assert.deepEqual(kinds(p), ['unknown']);
  assert.equal(p.rows[0].said, 'my chem prep');
  assert.equal(nextQuestion(p).text, 'What should I open for \'my chem prep\'?');
});

test('storyboard 17: the first try\'s exact sentence is four rows and one question', () => {
  const p = keep(told(FIRST_TRY));
  assert.deepEqual(p.rows, [
    { id: 'r1', kind: 'search', label: 'Search YouTube for \'study music\' in Chrome', url: YT, site: 'YouTube', query: 'study music', browser: 'Google Chrome' },
    { id: 'r2', kind: 'open_app', label: 'Open Notepad', appKey: 'notepad', appName: 'Notepad' },
    { id: 'r3', kind: 'write', label: 'Write \'Good Morning! Heres your todo list\' in a fresh Notepad document', text: 'Good Morning! Heres your todo list', unclosed: true },
    { id: 'r4', kind: 'list', label: 'Add today\'s list there', where: 'notepad' },
  ]);
  assert.deepEqual(nextQuestion(p), { rowId: 'r3', text: 'Is this the line you want me to write?', actions: [{ id: 'keep', label: 'Use this line' }, { id: 'remove', label: 'Remove line' }] });
  assert.equal(ready(p), false);
});

test('storyboard 18: a list "there" in Notion asks about the fresh Notepad document', () => {
  const p = keep(told('open notion and write my todo there and also notepad i guess'));
  assert.deepEqual(labels(p), ['Open Notion', 'Show my list', 'Open Notepad']);
  assert.deepEqual(nextQuestion(p), { rowId: 'r2', text: 'I can put your list in the fresh Notepad document. Use that?', actions: [{ id: 'notepad', label: 'Use Notepad' }, { id: 'nus', label: 'Show list in Just Click' }, { id: 'remove', label: 'Remove list' }] });
  const pad = keep(answer(p, 'r2', 'notepad', opts));
  assert.deepEqual(pad.rows.map((r) => r.id), ['r1', 'r3', 'r2']);
  assert.equal(pad.rows[2].where, 'notepad');
  assert.equal(pad.rows[2].label, 'Add today\'s list there');
  assert.equal(ready(pad), true);
  const nus = keep(answer(p, 'r2', 'nus', opts));
  assert.deepEqual(nus.rows.map((r) => r.id), ['r1', 'r2', 'r3']);
  assert.equal(nus.rows[1].where, 'nus');
  assert.equal(nextQuestion(nus), null);
});

test('storyboard 19: "idk can we do this later" is a later', () => {
  assert.deepEqual(told('idk can we do this later'), { kind: 'later' });
  assert.deepEqual(planMorning('not now', opts), { kind: 'later' });
  for (const no of ['no', 'nothing', 'skip', 'nope']) assert.deepEqual(planMorning(no, opts), { kind: 'no' }, no);
});

// ---- the first try's sentence: answers, edits, steps ----------------------------------------

test('his line can be kept, retyped or removed', () => {
  const p = told(FIRST_TRY);
  const kept = keep(answer(p, 'r3', 'keep', opts));
  assert.equal(kept.rows[2].unclosed, undefined);
  assert.equal(kept.rows[2].text, 'Good Morning! Heres your todo list');
  assert.equal(ready(kept), true);
  onlyChanged(p, kept, ['r3']);
  const typed = keep(answer(p, 'r3', 'Good morning! Here\'s your todo list', opts));
  assert.equal(typed.rows[2].text, 'Good morning! Here\'s your todo list');
  assert.equal(ready(typed), true);
  const gone = keep(answer(p, 'r3', 'remove', opts));
  assert.deepEqual(gone.rows.map((r) => r.id), ['r1', 'r2', 'r4']);
  assert.equal(gone.rows[2].where, 'notepad', 'Notepad still comes before the list');
});

test('toSteps and planLines for his sentence', () => {
  const p = answer(told(FIRST_TRY), 'r3', 'keep', opts);
  assert.deepEqual(toSteps(p), [
    { intent: 'open_site', url: YT, browser: 'Google Chrome', label: 'Search YouTube for \'study music\' in Chrome' },
    { intent: 'open_app', appKey: 'notepad', appName: 'Notepad', label: 'Open Notepad' },
    { intent: 'write_fresh', text: 'Good Morning! Heres your todo list', label: 'Write \'Good Morning! Heres your todo list\' in a fresh Notepad document' },
    { intent: 'show_list', where: 'notepad', label: 'Add today\'s list there' },
  ]);
  assert.deepEqual(planLines(p), [
    '1. Search YouTube for \'study music\' in Chrome',
    '2. Open Notepad',
    '3. Write \'Good Morning! Heres your todo list\' in a fresh Notepad document',
    '4. Add today\'s list there',
  ]);
});

test('planLines marks unknown rows with a question mark', () => {
  assert.deepEqual(planLines(told('spotfy and my todo')), ['1. Open \'spotfy\'?', '2. Show my list']);
});

test('edit: change the greeting changes row 3 only', () => {
  const p = told(FIRST_TRY);
  const r = editPlan(p, 'change the greeting to \'Morning, Maya.\'', opts);
  assert.equal(r.ok, true);
  keep(r.plan);
  assert.equal(r.plan.rows[2].text, 'Morning, Maya.');
  assert.equal(r.plan.rows[2].label, 'Write \'Morning, Maya.\' in a fresh Notepad document');
  assert.equal(nextQuestion(r.plan), null, 'a new line settles the broken quote');
  onlyChanged(p, r.plan, ['r3']);
  assert.equal(typeof r.say, 'string');
});

test('edit: "use Edge" changes the browser on the search only', () => {
  const p = told(FIRST_TRY);
  const r = editPlan(p, 'use Edge', opts);
  assert.equal(r.ok, true);
  keep(r.plan);
  assert.equal(r.plan.rows[0].browser, 'Microsoft Edge');
  assert.equal(r.plan.rows[0].label, 'Search YouTube for \'study music\' in Edge');
  assert.equal(r.plan.rows[0].url, YT);
  onlyChanged(p, r.plan, ['r1']);
});

test('edit: "remove the music", "remove step 1" and "no music" remove row 1 only', () => {
  const p = told(FIRST_TRY);
  for (const words of ['remove the music', 'remove step 1', 'no music']) {
    const r = editPlan(p, words, opts);
    assert.equal(r.ok, true, words);
    keep(r.plan);
    assert.deepEqual(r.plan.rows.map((x) => x.id), ['r2', 'r3', 'r4'], words);
    onlyChanged(p, r.plan, []);
  }
});

test('edit: "change step two to Calculator" changes row 2 only', () => {
  const p = planMorning('Excel, Gmail and Spotify', opts);
  const r = editPlan(p, 'change step two to Calculator', opts);
  assert.equal(r.ok, true);
  keep(r.plan);
  assert.deepEqual(r.plan.rows[1], { id: 'r2', kind: 'open_app', label: 'Open Calculator', appKey: 'calculator', appName: 'Calculator' });
  onlyChanged(p, r.plan, ['r2']);
  // In his plan step two is the Notepad the writing needs: it is not swapped away.
  const his = editPlan(told(FIRST_TRY), 'change step two to Calculator', opts);
  assert.equal(his.ok, false);
  assert.match(his.ask, /Step 3 writes in Notepad/);
});

test('edit: "add Spotify at the end" adds one row with a new id', () => {
  const p = told(FIRST_TRY);
  const r = editPlan(p, 'add Spotify at the end', opts);
  assert.equal(r.ok, true);
  keep(r.plan);
  assert.deepEqual(r.plan.rows.map((x) => x.id), ['r1', 'r2', 'r3', 'r4', 'r5']);
  assert.deepEqual(r.plan.rows[4], { id: 'r5', kind: 'open_app', label: 'Open Spotify', appKey: 'spotify', appName: 'Spotify' });
  onlyChanged(p, r.plan, []);
});

test('edit: "move notepad first" reorders and changes nothing else', () => {
  const p = told(FIRST_TRY);
  const r = editPlan(p, 'move notepad first', opts);
  assert.equal(r.ok, true);
  keep(r.plan);
  assert.deepEqual(r.plan.rows.map((x) => x.id), ['r2', 'r1', 'r3', 'r4']);
  onlyChanged(p, r.plan, []);
  // The writing cannot move ahead of the Notepad it goes into.
  assert.deepEqual(editPlan(p, 'move step 3 first', opts), { ok: false, ask: WORDS.padFirst });
});

test('edit: "change that" with more than one row asks which step', () => {
  assert.deepEqual(editPlan(told(FIRST_TRY), 'change that', opts), { ok: false, ask: 'Which step?' });
  assert.deepEqual(editPlan(told(FIRST_TRY), 'change that to Calculator', opts), { ok: false, ask: 'Which step?' });
});

test('edit: "I said Notion" repairs the one row it sounds like', () => {
  const p = told('open notepad and gmail');
  const r = editPlan(p, 'I said Notion', opts);
  assert.equal(r.ok, true);
  keep(r.plan);
  assert.deepEqual(r.plan.rows[0], { id: 'r1', kind: 'open_app', label: 'Open Notion', appKey: 'notion', appName: 'Notion' });
  onlyChanged(p, r.plan, ['r1']);
});

test('edit: words it cannot place ask instead of guessing', () => {
  const r = editPlan(told(FIRST_TRY), 'make it nicer', opts);
  assert.equal(r.ok, false);
  assert.equal(typeof r.ask, 'string');
});

// ---- the boundaries ---------------------------------------------------------------------

test('not explicit: ordinary asks are not answers; a list of apps is', () => {
  for (const ask of ['where is the export button', 'remind me at 4 to email Lee', 'what do you mean', 'open the export settings']) {
    assert.equal(planMorning(ask, opts), null, ask);
  }
  const p = keep(planMorning('Excel, Gmail and Spotify', opts));
  assert.equal(p.kind, 'plan');
  assert.deepEqual(labels(p), ['Open Excel', 'Open Gmail', 'Open Spotify']);
  assert.equal(planMorning('', opts), null);
});

test('not explicit: one plain command is the ordinary command it looks like', () => {
  // The 90 seconds after an uninvited question, nothing pressed: these must
  // run as the commands they are, not open a morning set-up.
  for (const ask of ['open spotify', 'spotify', 'search for lofi beats', 'open chrome', 'youtube', 'go to gmail', 'play lofi on youtube', 'open notepad', 'calculator',
    'open excel', 'write hello', 'type my name']) {
    assert.equal(planMorning(ask, opts), null, ask);
  }
  // What a student says about their work.
  for (const ask of ['turn up the volume', 'close this window', 'how do I cite a website', 'open my essay', 'save this file', 'what is due this week', 'explain this slide',
    'summarize this page', 'make this bigger', 'take a screenshot', 'open settings', 'mute', 'change the font to Arial', 'rename this file to lab 3', 'switch to Excel',
    'how do I merge these cells', 'salt and pepper']) {
    assert.equal(planMorning(ask, opts), null, ask);
  }
});

test('not explicit: two steps, a morning word, or a bare list of names is a morning', () => {
  // Two or more steps that can run.
  assert.deepEqual(labels(keep(planMorning('open spotify and search for lofi beats', opts))), ['Open Spotify', 'Search Google for \'lofi beats\'']);
  assert.deepEqual(labels(keep(planMorning('notepad then calculator', opts))), ['Open Notepad', 'Open Calculator']);
  assert.deepEqual(labels(keep(planMorning('open notepad and write hello', opts))), ['Open Notepad', 'Write \'hello\' in a fresh Notepad document']);
  // One step, with the words that say it is a morning.
  for (const said of ['open spotify every morning', 'spotify each morning', 'open spotify when I start', 'open spotify in the morning', 'open spotify to start my day']) {
    assert.deepEqual(labels(keep(planMorning(said, opts))), ['Open Spotify'], said);
  }
  // A bare list of names, even when one of them has to be asked about.
  assert.deepEqual(labels(keep(planMorning('Excel, Gmail and Spotify', opts))), ['Open Excel', 'Open Gmail', 'Open Spotify']);
  assert.deepEqual(labels(keep(planMorning('excel and notion', opts))), ['Open Excel', 'Open Notion']);
  assert.deepEqual(kinds(keep(planMorning('canvas and gmail', opts))), ['unknown', 'open_site']);
  // Explicit is as it was: one word is an answer.
  assert.deepEqual(labels(told('spotify')), ['Open Spotify']);
  assert.deepEqual(labels(told('search for lofi beats')), ['Search Google for \'lofi beats\'']);
});

test('answer: a typed or spoken yes is the question\'s first button, never new words for the step', () => {
  const his = told(FIRST_TRY);
  for (const yes of ['yes', 'Yes.', 'yeah', 'yep', 'sure', 'ok', 'okay', 'that\'s right', 'correct', 'yes please']) {
    const kept = keep(answer(his, 'r3', yes, opts));
    assert.equal(kept.rows[2].text, 'Good Morning! Heres your todo list', yes + ': the line is kept, not replaced by the word');
    assert.equal(kept.rows[2].unclosed, undefined, yes);
    assert.equal(ready(kept), true, yes);
    assert.deepEqual(kept, answer(his, 'r3', 'keep', opts), yes + ' is a press on "Use this line"');
  }
  const sp = told('spotfy and my todo');
  for (const yes of ['yes', 'yeah', 'yep', 'sure', 'ok', 'that\'s right', 'correct']) {
    const used = keep(answer(sp, 'r1', yes, opts));
    assert.deepEqual(used, answer(sp, 'r1', 'use', opts), yes + ' is a press on "Use Spotify"');
    assert.equal(used.rows[0].label, 'Open Spotify', yes);
    assert.equal(nextQuestion(used), null, yes + ': never "What is \'yes\'?"');
  }
  const list = told('open notion and write my todo there and also notepad i guess');
  assert.deepEqual(answer(list, 'r2', 'yes', opts), answer(list, 'r2', 'notepad', opts), '"Use that?" yes is "Use Notepad"');
  // A question whose only button is the remove is not answered by a yes.
  const notes = told('open my notes');
  assert.deepEqual(answer(notes, 'r1', 'yes', opts), notes, 'the step stays and is asked about again');
  assert.equal(nextQuestion(answer(notes, 'r1', 'ok', opts)).text, 'What is \'my notes\'?');
});

test('answer: a typed or spoken no is the question\'s remove button', () => {
  const his = told(FIRST_TRY);
  for (const no of ['no', 'No.', 'nope', 'nah', 'remove it', 'skip it', 'wrong', 'no thanks']) {
    const gone = keep(answer(his, 'r3', no, opts));
    assert.deepEqual(gone, answer(his, 'r3', 'remove', opts), no + ' is a press on "Remove line"');
    assert.deepEqual(gone.rows.map((r) => r.id), ['r1', 'r2', 'r4'], no);
    assert.ok(!JSON.stringify(gone).includes('\'' + no + '\''), no + ' is never written');
  }
  const sp = told('spotfy and my todo');
  for (const no of ['no', 'nope', 'nah', 'remove it', 'skip it', 'wrong']) assert.deepEqual(answer(sp, 'r1', no, opts).rows.map((r) => r.id), ['r2'], no);
  const notes = told('open my notes');
  assert.deepEqual(answer(notes, 'r1', 'no', opts).rows, []);
  const list = told('open notion and write my todo there and also notepad i guess');
  assert.deepEqual(answer(list, 'r2', 'no', opts), answer(list, 'r2', 'nus', opts), 'no to Notepad still shows the list, in Just Click');
  assert.deepEqual(answer(list, 'r2', 'skip it', opts), answer(list, 'r2', 'remove', opts));
  // Any other words are still the new line, or the name of what to open.
  assert.equal(answer(his, 'r3', 'Good morning, me', opts).rows[2].text, 'Good morning, me');
  assert.equal(answer(his, 'r3', 'yes chef', opts).rows[2].text, 'yes chef');
  assert.equal(answer(notes, 'r1', 'Notion', opts).rows[0].label, 'Open Notion');
});

test('an http address is never kept as typed, and a typed address shows its host and path', () => {
  const p = keep(told('open http://canvas.example.edu/courses/123'));
  assert.deepEqual(p.rows, [{ id: 'r1', kind: 'open_site', label: 'Open canvas.example.edu/courses/123', url: 'https://canvas.example.edu/courses/123', site: 'canvas.example.edu', browser: null }]);
  assert.deepEqual(toSteps(p), [{ intent: 'open_site', url: 'https://canvas.example.edu/courses/123', browser: null, label: 'Open canvas.example.edu/courses/123' }]);
  for (const typed of ['http://example.com', 'HTTP://example.com', 'open http://example.com in firefox', 'go to http://www.example.com/a?b=1', 'play this http://example.com/playlist?list=1']) {
    const plan = keep(told(typed));
    for (const s of toSteps(plan)) assert.match(s.url, /^https:\/\//, typed);
    assert.ok(!/http:\/\//i.test(JSON.stringify(plan)), typed + ': no http address anywhere in the plan');
  }
  // The same through an answer and through an edit.
  const asked = keep(answer(told('canvas'), 'r1', 'http://canvas.example.edu/login', opts));
  assert.equal(asked.rows[0].url, 'https://canvas.example.edu/login');
  assert.equal(asked.rows[0].label, 'Open canvas.example.edu/login');
  const edited = editPlan(told('notepad'), 'add http://example.com/start at the end', opts);
  assert.equal(edited.plan.rows[1].url, 'https://example.com/start');
  assert.equal(edited.plan.rows[1].label, 'Open example.com/start');
  // A long address is cut to about 60 characters, host first.
  const long = keep(told('open https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit?usp=sharing'));
  assert.equal(long.rows[0].label, 'Open docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz012...');
  assert.ok(long.rows[0].label.length <= 'Open '.length + 60);
  assert.equal(long.rows[0].url, 'https://docs.google.com/document/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit?usp=sharing', 'the address itself is whole');
  // A path on a site with a known name still shows the path, not the name alone.
  assert.equal(told('open https://www.youtube.com/watch?v=abc123').rows[0].label, 'Open youtube.com/watch?v=abc123');
  assert.equal(told('open github.com/someone/project in edge').rows[0].label, 'Open github.com/someone/project in Edge');
  // A site opened by its name keeps its name; so does its own front page.
  assert.equal(told('gmail').rows[0].label, 'Open Gmail');
  assert.equal(told('open youtube').rows[0].label, 'Open YouTube');
  assert.equal(told('open https://www.youtube.com').rows[0].label, 'Open YouTube');
  assert.equal(told('open https://canvas.example.edu').rows[0].label, 'Open canvas.example.edu');
});

test('control characters in the words never throw', () => {
  const c1 = String.fromCharCode(1), c2 = String.fromCharCode(2), c3 = String.fromCharCode(3);
  for (const text of [c1, c1 + '0' + c1, 'open ' + c1 + ' notepad', 'open notepad ' + c2 + '0' + c2 + ' and ' + c3 + ' gmail', c1 + '9' + c1 + ' and ' + c2 + '7' + c2, 'write "' + c1 + '3' + c1 + '"']) {
    for (const explicit of [true, false]) assert.doesNotThrow(() => keep(planMorning(text, { apps: APPS, explicit })), JSON.stringify(text));
  }
  assert.deepEqual(labels(told('open ' + c1 + ' notepad')), ['Open Notepad']);
  const notes = told('open my notes');
  assert.doesNotThrow(() => answer(notes, 'r1', c1 + '5' + c1, opts));
  assert.doesNotThrow(() => editPlan(notes, 'change step 1 to ' + c1 + '0' + c1, opts));
  const his = told(FIRST_TRY);
  const line = answer(his, 'r3', 'Good' + c1 + 'morning', opts).rows[2].text;
  assert.equal(line, 'Good morning', 'and none is ever written into the note');
});

test('explicit: any words give a plan, even when nothing is known', () => {
  const p = keep(told('what do you mean'));
  assert.equal(p.kind, 'plan');
  assert.equal(ready(p), false);
});

test('nothing the person wrote goes into a URL except a search they asked for', () => {
  const p = keep(told('open my secret project tracker and canvas'));
  for (const r of p.rows) assert.ok(!r.url, r.label);
  const s = keep(told('search for organic chem notes in firefox'));
  assert.deepEqual(s.rows, [{ id: 'r1', kind: 'search', label: 'Search Google for \'organic chem notes\' in Firefox', url: 'https://www.google.com/search?q=organic%20chem%20notes', site: 'Google', query: 'organic chem notes', browser: 'Firefox' }]);
});

test('one-letter slips of the verbs are read; real words are not', () => {
  assert.deepEqual(kinds(told('opn notepad')), ['open_app']);
  assert.equal(told('tpye "hello" in notepad').rows[1].text, 'hello');
  assert.equal(told('serch youtube for lofi').rows[0].query, 'lofi');
  assert.equal(told('white noise on youtube').rows[0].query, 'white noise');
});

test('a free line keeps its commas and "and"', () => {
  const p = told('open notepad and write salt and pepper');
  assert.equal(p.rows[1].text, 'salt and pepper');
});

test('sensitive words are never written', () => {
  const p = keep(told('open notepad and write "my password is hunter2"'));
  assert.deepEqual(kinds(p), ['open_app', 'unsupported']);
  assert.equal(p.rows[1].why, WHY.sensitive);
  assert.ok(!JSON.stringify(p).includes('hunter2'));
});

test('a closed quote is not flagged and keeps its spelling', () => {
  const p = told('open notepad and write "Gm, heres teh plan"');
  assert.equal(p.rows[1].text, 'Gm, heres teh plan');
  assert.equal(p.rows[1].unclosed, undefined);
  assert.equal(nextQuestion(p), null);
});

test('row ids stay put when other rows change', () => {
  const p = told(FIRST_TRY);
  const a = editPlan(p, 'remove step 1', opts).plan;
  const b = editPlan(a, 'add Excel at the start', opts).plan;
  assert.deepEqual(b.rows.map((r) => r.id), ['r5', 'r2', 'r3', 'r4']);
});

test('no em dash and no emoji in any fixed line or label', () => {
  const strings = Object.values(WORDS).concat(Object.values(WHY), seen);
  assert.ok(strings.length > 50);
  for (const s of strings) {
    assert.equal(typeof s, 'string');
    assert.ok(!/[—–]/.test(s), 'dash in: ' + s);
    assert.ok(!/\p{Extended_Pictographic}/u.test(s), 'emoji in: ' + s);
  }
  assert.equal(WORDS.question, 'What do you want ready when you start your day?');
  assert.equal(WORDS.review, 'Here is the morning I heard. Try it once?');
  assert.equal(WORDS.which, 'Which step?');
});
