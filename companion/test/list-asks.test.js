// The words about the person's list (src/list-asks.js). This parser runs ahead
// of everything else, so a wrong yes is worse than a miss: a miss routes on as
// an ordinary ask, a wrong yes puts a remark on the list or swallows a command.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseListAsk } = require('../src/list-asks');

const add = (what) => ({ kind: 'add', what });

test('add: with the verb said', () => {
  assert.deepEqual(parseListAsk('add send the report by Friday to my list'), add('send the report by Friday'));
  assert.deepEqual(parseListAsk('add finish the joins lab by Friday to my list'), add('finish the joins lab by Friday'));
  assert.deepEqual(parseListAsk('put buy graph paper on my to-do list please'), add('buy graph paper'));
  assert.deepEqual(parseListAsk('add to my list: email Professor Lee'), add('email Professor Lee'));
  assert.deepEqual(parseListAsk("I'd like to add milk to my list"), add('milk'));
  assert.deepEqual(parseListAsk('I want to add renew passport to my to-do list please'), add('renew passport'));
  assert.deepEqual(parseListAsk('add buy charger to my list'), add('buy charger'));
  assert.deepEqual(parseListAsk('hey nus, can you add call the dentist to my todo list'), add('call the dentist'));
  assert.deepEqual(parseListAsk('and add milk to my list'), add('milk'));
  assert.deepEqual(parseListAsk("I'd add milk to my list"), add('milk'));
  assert.deepEqual(parseListAsk('add email the TA to my to-dos'), add('email the TA'));
  // With "add" said, a thing that starts with an everyday verb is still a thing.
  assert.deepEqual(parseListAsk('add read chapter 4 to my list'), add('read chapter 4'));
  assert.deepEqual(parseListAsk('add do laundry to my list'), add('do laundry'));
  assert.deepEqual(parseListAsk('add get groceries to my list'), add('get groceries'));
});

test('add: "add" heard as I\'d, at, and, had or ad, then two or more words, then "to my list"', () => {
  // This exact sentence is from a real log: speech wrote "add" as "I'd".
  assert.deepEqual(parseListAsk("I'd send the report by Friday to my list."), add('send the report by Friday'));
  assert.deepEqual(parseListAsk('and buy a charger to my list'), add('buy a charger'));
  assert.deepEqual(parseListAsk('At send the report by Friday to my list'), add('send the report by Friday'));
  assert.deepEqual(parseListAsk('Had call the bank to my list'), add('call the bank'));
  assert.deepEqual(parseListAsk('ad renew my passport to my to-do list'), add('renew my passport'));
  assert.deepEqual(parseListAsk('I' + String.fromCharCode(8217) + 'd send the report by Friday to my list'), add('send the report by Friday'), 'the curly apostrophe speech engines write');
});

test('never an add: a settings switch, a remark, or a sentence with no add verb', () => {
  const nulls = [
    // "My tasks" and "my task list" are the name of a settings switch.
    'turn on my tasks', 'turn on my task list', 'turn off my tasks', 'focus on my tasks', 'add a column to my task list', 'put this on my tasks',
    // Remarks and asks that end in "my list".
    'I have too much on my list', 'help me with the first thing on my list', 'and help me with the first thing on my list',
    // The verb lost altogether is no longer guessed at.
    'send the report by Friday to my list', 'buy a charger to my list',
    // A sound-alike counts only before "to my list", never "on my list".
    'Had call the bank on my list', 'had three things on my list', 'and focus on my list',
    // After a sound-alike, ordinary speech.
    "I'd like to go back to my list", "I'd have to add it to my list", 'had too much to add to my list', 'had one more thing to add to my list',
    'and then go back to my list', 'and scroll down to my list', 'and compare this to my list', 'at least add this to my list',
    'and what should I add to my list', 'and can I send that to my list?', 'and milk to my list',
    // Questions about the list.
    'what did I add to my list', 'can you read what is on my list', 'I want to listen to my list', 'go to my list', 'is there anything on my list',
    'how many things are on my list?', 'add what to my list', 'add something to my list',
  ];
  for (const t of nulls) assert.equal(parseListAsk(t), null, JSON.stringify(t));
  const a = parseListAsk('did you add that to my list?');
  assert.ok(!a || a.kind !== 'add', 'a question is never an add');
});

test('show: the list by name, or what to do today', () => {
  for (const t of ['show my list', "what's on my list", 'my list', 'what do I need to do today', 'what do I need to do today?', 'what do I have to do today',
    'whats on my to-do list today', 'read me my to-dos', 'show me my to-do list', 'open my list please', 'what is on my list for today', "I'd like to see what's on my list", 'I want to see my list',
    'show my todo list', 'show my todos', 'read me my list',
    // More ways to ask for it (the review of 2026-11-30).
    'pull up my list', 'can I see my list', 'let me see my list', 'what is left on my list', "what's left on my list", 'what do I have left on my list',
    'can you pull up my list please', 'Can I see my list?', 'what' + String.fromCharCode(8217) + 's left on my list']) {
    assert.deepEqual(parseListAsk(t), { kind: 'show' }, t);
  }
  // "Tasks" is the name of another feature: those words have to reach it.
  for (const t of ['my tasks', 'open my tasks', 'show my tasks', 'show my task list', 'read me my tasks', 'what is on my tasks', 'pull up my tasks', 'can I see my task list']) {
    assert.equal(parseListAsk(t), null, t);
  }
  // With no "today" this is asked about a dropped file or a selection.
  for (const t of ['what do I need to do', 'what do I have to do?', 'What do I need to do.', 'ok so what do I have to do', 'what do I need to do here', 'what do I need to do to fix this',
    'what do I have to do today to pass']) {
    assert.equal(parseListAsk(t), null, t);
  }
});

const done = (words, sure) => ({ kind: 'done', words, sure });
const move = (words, dateWords) => ({ kind: 'move', words, dateWords });

test('done, move and forget: the first shapes', () => {
  assert.deepEqual(parseListAsk('mark the joins lab done'), done('joins lab', true));
  assert.deepEqual(parseListAsk('I finished my lab'), done('lab', false));
  assert.deepEqual(parseListAsk('cross off the essay'), done('essay', true));
  assert.deepEqual(parseListAsk('move the joins lab to Friday'), move('joins lab', 'Friday'));
  assert.deepEqual(parseListAsk('actually that lab moved to Dec 4'), move('lab', 'Dec 4'));
  assert.deepEqual(parseListAsk('remove the charger from my list'), { kind: 'forget', words: 'charger' });
  assert.deepEqual(parseListAsk('take send the report off my list'), { kind: 'forget', words: 'send the report' });
});

// ---- the review of 2026-11-30 ----
test('done: a list verb is sure', () => {
  const sure = {
    'mark the lab done': 'lab', 'mark the lab as done': 'lab', 'mark the joins lab finished': 'joins lab', 'mark my essay as complete': 'essay', 'mark the lab completed': 'lab',
    'cross off the lab': 'lab', 'check off the lab': 'lab', 'tick off the lab': 'lab',
    'tick the lab off': 'lab', 'cross the lab off': 'lab', 'check the lab off': 'lab',
    'cross the lab off my list': 'lab', 'check off the lab on my list': 'lab', 'tick the lab off the list': 'lab',
    'hey nus, can you mark the lab done please': 'lab', 'Mark the lab done.': 'lab',
  };
  for (const [t, words] of Object.entries(sure)) assert.deepEqual(parseListAsk(t), done(words, true), t);
});

test('done: a remark after "I", or "the lab is done", is not sure', () => {
  const soft = {
    'I finished the lab': 'lab', "I've completed the lab": 'lab', 'I did the lab': 'lab', "I'm done with the lab": 'lab', 'I am done with the lab': 'lab',
    'I just finished the lab': 'lab', 'I have finished the joins lab': 'joins lab', 'ok so I finished my essay': 'essay',
    ['I' + String.fromCharCode(8217) + 'm done with the lab']: 'lab', ['I' + String.fromCharCode(8217) + 've completed the lab']: 'lab',
    'the lab is done': 'lab', 'the lab is finished': 'lab', 'my joins lab is done': 'joins lab', 'the lab is done now': 'lab',
  };
  for (const [t, words] of Object.entries(soft)) assert.deepEqual(parseListAsk(t), done(words, false), t);
});

test('never a done: no "I", a question, a thing on the screen, or a remark about something else', () => {
  const nulls = [
    // This one marked "send the report" done.
    'Did it send?', 'did it send', 'did it work?', 'did it work', 'so did it save', 'done with the report', 'finished the report', 'completed the form', 'did the lab',
    // Any question.
    'I finished the lab?', 'did I finish the lab?', 'is the lab done?', 'the lab is done?', 'can you mark the lab done?', 'mark the lab done?',
    // "This", "that" and "it" are about the screen.
    'mark this email as done', 'mark that done', 'mark it as read', 'mark it done', 'cross off this', 'check off that row', 'tick off these', 'cross that off', 'check it off',
    'I finished this', 'I did it', 'I did that', "I'm done with this", 'I am done with it', 'I finished that essay',
    // Nothing named.
    'I finished', 'I did', "I'm done", 'I am done', 'done', 'is it done', 'are we done', 'it is done', 'that is done', 'this is finished',
    // "Is done" said about the day, a meal, or too many words to be a task name.
    'everything is done', 'nothing is done', 'dinner is done', 'class is done', 'school is done', 'work is done', 'my work is done', 'the class is finished',
    'what is done', 'when is done', 'who is done', 'I think the lab is done', 'the lab for my joins class is done', 'the lab is not done', 'the lab is almost done',
    // "I did ..." that is not a finish, and a done that asks on.
    'I did not finish the lab', 'I did well on the lab', 'I finished most of the lab', 'I did everything', 'I finished the essay, what next', 'I finished the essay what next',
    'I did the lab, now what', 'mark the lab done, what is next',
    // Left for other asks.
    'complete the lab', 'remove the charger', 'mark as read',
  ];
  for (const t of nulls) assert.equal(parseListAsk(t), null, JSON.stringify(t));
});

test('move: ends in a date, and the thing is not on the screen', () => {
  const moves = {
    'move the meeting to Friday': ['meeting', 'Friday'], 'the meeting got moved to Monday': ['meeting', 'Monday'],
    'reschedule the lab to Friday': ['lab', 'Friday'], 'the lab is due Friday now': ['lab', 'Friday'], 'the lab is now due Friday': ['lab', 'Friday'],
    'push my lab to Dec 4': ['lab', 'Dec 4'], 'move the lab to tomorrow': ['lab', 'tomorrow'], 'move the lab to tonight': ['lab', 'tonight'], 'move the lab to today': ['lab', 'today'],
    'shift the essay to next week': ['essay', 'next week'], 'change the lab to next Tuesday': ['lab', 'next Tuesday'], 'move the lab to December 4th': ['lab', 'December 4th'],
    'move the lab to the 4th of December': ['lab', 'the 4th of December'], 'move the lab to 12/4': ['lab', '12/4'], 'move the lab to 2026-12-04': ['lab', '2026-12-04'],
    'move the lab to Friday at 5pm': ['lab', 'Friday at 5pm'], 'move the trip to Boston to Friday': ['trip to Boston', 'Friday'], 'the lab moved to Friday.': ['lab', 'Friday'],
  };
  for (const [t, [words, dateWords]] of Object.entries(moves)) assert.deepEqual(parseListAsk(t), move(words, dateWords), t);
  const nulls = [
    // The thing points at the screen.
    'move this window to the left', 'move that to the top', 'change this to bold', 'push it to main', 'shift this column to the right',
    'move this to Friday', 'move that lab to Friday', 'push it to Friday', 'this got moved to Monday', 'it moved to Friday', 'that moved to Friday',
    // The end is not a date.
    'move the lab to the top', 'change my wallpaper to blue', 'push my branch to origin', 'move the file to my desktop', 'change the font to Arial', 'shift the image to the right',
    'move the lab to March', 'change the title to Lab 3', 'move the meeting to the big room', 'reschedule the lab to later', 'the lab moved to room 4', 'the lab is due Friday',
    // A question is never a move.
    'can you move the lab to Friday?', 'did the lab get moved to Friday?',
  ];
  for (const t of nulls) assert.equal(parseListAsk(t), null, JSON.stringify(t));
});

test('add: "the list" with the verb said, "new task:", and never a bare "this"', () => {
  assert.deepEqual(parseListAsk('add buy a charger to the list'), add('buy a charger'));
  assert.deepEqual(parseListAsk('put call the dentist on the list'), add('call the dentist'));
  assert.deepEqual(parseListAsk('add email Lee to the to-do list please'), add('email Lee'));
  assert.deepEqual(parseListAsk('new task: email Lee'), add('email Lee'));
  assert.deepEqual(parseListAsk('new to-do: email Lee'), add('email Lee'));
  assert.deepEqual(parseListAsk('New todo: email Lee.'), add('email Lee'));
  const nulls = [
    // A bare "this", "that" or "it" is whatever is on the screen.
    'add this to my list', 'add that to my list', 'add it to my list', 'put these on my list', 'add those to my list', 'put them on my list', 'add this one to my list',
    'add this to the list', 'put it on the list',
    // "The list" never counts after a sound-alike, and not for a thing that reads like part of a document.
    "I'd send the report by Friday to the list", 'and buy a charger to the list', 'had call the bank to the list',
    'add a row to the list', 'add another bullet to the list', 'add 5 to the list', 'put my name on the list', 'add the total to the list', 'add two more items to the list',
    'add numbers into the list', 'how do I add an element to the list',
    // The colon is what makes "new task" an add.
    'new task email Lee', 'new task', 'new task:', 'new tasks: email Lee', 'a new task: email Lee', 'new task: what',
  ];
  for (const t of nulls) assert.equal(parseListAsk(t), null, JSON.stringify(t));
});

test('forget: "the list" after remove or take, marked not sure', () => {
  assert.deepEqual(parseListAsk('take the charger off the list'), { kind: 'forget', words: 'charger', sure: false });
  assert.deepEqual(parseListAsk('remove the charger from the list'), { kind: 'forget', words: 'charger', sure: false });
  assert.deepEqual(parseListAsk('remove the charger from my to-do list'), { kind: 'forget', words: 'charger' });
  const nulls = [
    'remove the charger', 'take the charger', 'remove this from the list', 'take that off the list', 'remove it from the list',
    'remove the duplicates from the list', 'take the first row off the list', 'remove all the blanks from the list', 'remove the last item from the list',
    'delete the charger from the list', 'drop the charger from the list', 'remove the background from this image', 'take the charger off the table',
  ];
  for (const t of nulls) assert.equal(parseListAsk(t), null, JSON.stringify(t));
});

test('null: 60 ordinary sentences stay ordinary', () => {
  const nulls = [
    'open chrome', 'remind me at 4 to call mom', 'what does this error mean', 'turn on my tasks', 'stop', 'add a column to this table', 'move this window to the left',
    'I finished the essay, what next', 'tell me when you are done', 'watch this video with me', 'remove the background from this image', 'did it send?', 'did it work',
    'is it done', 'are we done', 'done', 'I did it', 'I finished', 'mark as read', 'check my email', 'what am I looking at', 'watch out', 'run the tests', 'start the timer',
    'stop the music', 'set up my monitor', "what's my schedule", 'show my calendar',
    'check off', 'cross this out', 'tick', 'mark my words', 'mark this as spam', 'mark all as read', 'check the box', 'check this off for me',
    'move on', 'move to the next slide', 'move this up', 'change the subject', 'change it back', 'push this to github', 'shift everything down one row', 'reschedule this',
    'is the homework due Friday', 'when is the lab due', 'what is due tomorrow', 'the meeting is at 3', 'what is left', 'what do I have left', 'what is left to do here',
    'pull up my email', 'pull up the list of files', 'can I see my grades', 'let me see that', 'let me see the list', 'show me the list', 'open the list',
    'new tab', 'new task for the team', 'make a new list', 'take this off', 'take the day off', 'I am done for today', "I'm finished", 'I did my best',
  ];
  assert.ok(nulls.length >= 60);
  for (const t of nulls) assert.equal(parseListAsk(t), null, JSON.stringify(t));
});

test('null: what a student says about their work is left alone', () => {
  const nulls = [
    'how do I add a row to this table', 'open my downloads folder', 'what is on this slide', 'turn on dark mode', 'show me my grades', 'put this in a table',
    'add a title to my essay', 'add page numbers to my document', 'what do I have due this week', 'help me study for my exam', 'summarize my notes',
    'is my list of sources in APA format', 'make a list of the key terms', 'sort this list by date', 'I added too many things', 'at least tell me what to do first',
    'and what should I do next', 'had a long day', "I'd like to finish this tonight", 'put my name on the first page', 'add this to my calendar',
    'add this file to my project', 'what should I work on first', 'check my email', 'explain this to me', 'I have three things to do today', 'how long is my to-do list',
    'where is the export button', 'open settings', 'save this file', 'take a screenshot', 'how do I merge these cells', 'rename this file to lab 3', '',
  ];
  for (const t of nulls) assert.equal(parseListAsk(t), null, JSON.stringify(t));
  assert.equal(parseListAsk(null), null);
  assert.equal(parseListAsk('add ' + 'very '.repeat(60) + 'long thing to my list'), null, 'over 240 characters');
});
