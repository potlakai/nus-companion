// The words about routines (src/reflex/routine-asks.js). A false positive is
// worse than a miss: a miss just routes on as before, a false positive eats
// the ask and says something about routines instead.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { parseRoutineAsk, cleanName, morningName } = require('../src/reflex/routine-asks');

test('save: "remember how I did that" and named saves', () => {
  assert.deepEqual(parseRoutineAsk('remember how I did that'), { kind: 'save', name: '', when: null, auto: false });
  assert.deepEqual(parseRoutineAsk('remember how I did that as my morning routine'), { kind: 'save', name: 'morning', when: 'morning', auto: false });
  assert.deepEqual(parseRoutineAsk('save that as my study setup'), { kind: 'save', name: 'study setup', when: null, auto: false });
  assert.deepEqual(parseRoutineAsk('Remember how I just did that.'), { kind: 'save', name: '', when: null, auto: false });
  assert.deepEqual(parseRoutineAsk('hey nus, save how I did this as my gym routine please'), { kind: 'save', name: 'gym', when: null, auto: false });
  assert.deepEqual(parseRoutineAsk('call this my gym routine'), { kind: 'save', name: 'gym', when: null, auto: false });
  assert.deepEqual(parseRoutineAsk('make that my morning routine'), { kind: 'save', name: 'morning', when: 'morning', auto: false });
  assert.deepEqual(parseRoutineAsk('save those steps as my study routine'), { kind: 'save', name: 'study', when: null, auto: false });
  assert.deepEqual(parseRoutineAsk('save that as a routine'), { kind: 'save', name: '', when: null, auto: false });
  assert.deepEqual(parseRoutineAsk('remember how I did that as my morning one'), { kind: 'save', name: 'morning', when: 'morning', auto: false });
  // Said with the morning words: kept as the morning routine, started by itself.
  assert.deepEqual(parseRoutineAsk('remember how I did that every morning'), { kind: 'save', name: '', when: 'morning', auto: true });
});

test('run: a named routine', () => {
  assert.deepEqual(parseRoutineAsk('do my morning routine'), { kind: 'run', name: 'morning' });
  assert.deepEqual(parseRoutineAsk('run my study setup'), { kind: 'run', name: 'study setup' });
  assert.deepEqual(parseRoutineAsk('start my usual morning routine'), { kind: 'run', name: 'morning' });
  assert.deepEqual(parseRoutineAsk('can you kick off my study routine'), { kind: 'run', name: 'study' });
  assert.deepEqual(parseRoutineAsk('hey nus, do my morning routine please'), { kind: 'run', name: 'morning' }, 'please is not part of the name');
  assert.deepEqual(parseRoutineAsk('Run the morning flow!'), { kind: 'run', name: 'morning' });
  assert.deepEqual(parseRoutineAsk('start my morning workout routine'), { kind: 'run', name: 'morning workout' });
});

test('run: "my" makes it the person\'s own; after "the" the words must say "routine"', () => {
  assert.deepEqual(parseRoutineAsk('run my study setup'), { kind: 'run', name: 'study setup' });
  assert.deepEqual(parseRoutineAsk('run the morning routine'), { kind: 'run', name: 'morning' });
  assert.deepEqual(parseRoutineAsk('do the gym routine'), { kind: 'run', name: 'gym' });
  assert.deepEqual(parseRoutineAsk('start my coding flow'), { kind: 'run', name: 'coding' });
  assert.deepEqual(parseRoutineAsk('run the study routine every morning'), { kind: 'every', name: 'study', when: 'morning', auto: true });
  assert.deepEqual(parseRoutineAsk('stop the morning routine'), { kind: 'stop', name: 'morning', when: 'morning' });
  // About software, not a saved routine.
  const nulls = [
    'run the python setup', 'start the user flow', 'launch the onboarding flow', 'begin the checkout flow', 'start the docker setup', 'kick off the deploy flow',
    'run the morning setup', 'run the python setup every time', 'start the user flow automatically', 'run the build setup every morning',
    'stop the python setup', 'cancel the user flow', 'cancel the install setup',
  ];
  for (const t of nulls) assert.equal(parseRoutineAsk(t), null, JSON.stringify(t));
});

test('null: what a student says about their work is left alone', () => {
  const nulls = [
    'run the test suite', 'start the server', 'run the installer', 'do the reading for bio', 'start the zoom meeting', 'launch the game', 'play my liked songs',
    'run my python script', 'start my essay', 'do my taxes', 'replay the last clip', 'stop the video', 'cancel my subscription', 'quit the app',
    'how do I set up a routine in Excel', 'what is a flow chart', 'open my setup guide', 'where is the export button', 'save this file', 'turn on dark mode',
    'explain this slide', 'check my grammar', 'summarize my notes', 'make this bigger',
  ];
  for (const t of nulls) assert.equal(parseRoutineAsk(t), null, JSON.stringify(t));
});

test('every: that, or a named routine, every morning', () => {
  assert.deepEqual(parseRoutineAsk('do that every morning'), { kind: 'every', name: '', when: 'morning', auto: true });
  assert.deepEqual(parseRoutineAsk('do this every day'), { kind: 'every', name: '', when: 'morning', auto: true });
  assert.deepEqual(parseRoutineAsk('do that when I start my computer'), { kind: 'every', name: '', when: 'morning', auto: true });
  assert.deepEqual(parseRoutineAsk('run my study routine every morning'), { kind: 'every', name: 'study', when: 'morning', auto: true });
  assert.deepEqual(parseRoutineAsk('run my study routine automatically'), { kind: 'every', name: 'study', when: 'morning', auto: true });
});

test('stop: the morning routine', () => {
  assert.deepEqual(parseRoutineAsk('stop doing that every morning'), { kind: 'stop', name: '', when: 'morning' });
  assert.deepEqual(parseRoutineAsk("don't do that every morning"), { kind: 'stop', name: '', when: 'morning' });
  assert.deepEqual(parseRoutineAsk('stop my morning routine'), { kind: 'stop', name: 'morning', when: 'morning' });
  assert.deepEqual(parseRoutineAsk('cancel my study setup'), { kind: 'stop', name: 'study setup', when: null });
  assert.deepEqual(parseRoutineAsk('stop my routine every morning'), { kind: 'stop', name: '', when: 'morning' });
});

test('list', () => {
  for (const t of ['what are my routines', 'What are my routines?', 'show me my routines', 'list my routines', 'which routines do I have', "what's in my routines"]) {
    assert.deepEqual(parseRoutineAsk(t), { kind: 'list' }, t);
  }
});

test('null: memory facts, the bare replay, and everyday commands', () => {
  const nulls = [
    // From the brief.
    'remember that my exam is Friday', 'remember this', 'save that', 'run my routine', 'do that again', 'stop',
    'do my homework', 'run my code', 'start the timer', 'save this as a draft',
    // Memory facts that say "routine".
    'remember that I like my coffee routine', 'remember my routine', 'remember that my morning routine starts at 7',
    // "Run my routine" with no name stays the reflex layer's replay.
    'run the routine', 'do my routine again', 'replay my routine', 'stop my routine',
    // Things that are not routines.
    'do my laundry', 'stop the music', 'stop doing that', 'stop it', 'quit doing that', 'play my morning playlist',
    'run the setup', 'run my setup wizard', 'stop the setup', 'run the flow chart', 'stop the flow', 'run my setup',
    'do the dishes every morning', 'do my hair every morning', 'make it every day', 'do it automatically', 'do that every time',
    'stop doing that every time', 'stop doing that automatically',
    'save this as a new file', 'save that for later', 'remember how I did this in excel',
    'remember how I did that for the essay', 'remember how i did that as a draft', 'what is my routine for the gym',
    'open my morning routine doc', '',
  ];
  for (const t of nulls) assert.equal(parseRoutineAsk(t), null, JSON.stringify(t));
  assert.equal(parseRoutineAsk(null), null);
  assert.equal(parseRoutineAsk('do my ' + 'very '.repeat(50) + 'long routine'), null, 'over 200 characters');
});

// ---- the review of 2026-11-30 ----
test('setup: the morning by name, asked plainly or politely, and never "plan my morning"', () => {
  for (const t of ['set up my morning', 'setup my morning', 'change my morning routine', 'make a morning routine', 'redo my morning', 'set up my start of the day',
    'I want to set up my morning', 'help me set up my morning', 'help me set up my morning routine', 'set my morning up', 'set my morning routine up',
    'hey nus, can you help me set up my morning please', 'I' + String.fromCharCode(8217) + 'd like to set up my morning routine', 'I need to change my morning routine', 'Set my morning up.']) {
    assert.deepEqual(parseRoutineAsk(t), { kind: 'setup' }, t);
  }
  const nulls = [
    'plan my morning', 'Plan my morning.', 'can you plan my morning', 'help me plan my morning', 'plan my morning routine', 'plan a morning routine', 'I want to plan my morning',
    'set up my monitor', 'set my alarm up', 'set my morning alarm', 'set my morning up for success', 'help me set up my printer', 'help me with my morning', 'I want a better morning',
    'set up my morning meeting', 'change my morning class', 'help me set up', 'set it up', 'set my status up',
  ];
  for (const t of nulls) assert.equal(parseRoutineAsk(t), null, JSON.stringify(t));
});

test('run: "run my morning" and "start my day", in those shapes only', () => {
  for (const t of ['run my morning', 'start my morning', 'do my morning', 'start my day', 'Start my day.', 'hey nus, can you start my day please', 'ok run my morning now', 'do my morning for me']) {
    assert.deepEqual(parseRoutineAsk(t), { kind: 'run', name: 'morning' }, t);
  }
  const nulls = [
    'start my morning with coffee', 'do my morning reading', 'start my day with a workout', 'start my day off right', 'run my morning report', 'do my morning pages',
    'start the day', 'start my week', 'run my day', 'do my day', 'begin my morning', 'my morning', 'how do I start my day', 'I want to start my day earlier', 'start my morning meeting',
    'run my evening', 'start my night',
  ];
  for (const t of nulls) assert.equal(parseRoutineAsk(t), null, JSON.stringify(t));
});

test('stop: "turn off", "disable" and "don\'t ... anymore"', () => {
  const stop = { kind: 'stop', name: 'morning', when: 'morning' };
  for (const t of ['turn off my morning routine', 'disable my morning routine', "don't do my morning routine anymore", 'do not run my morning routine anymore',
    'don' + String.fromCharCode(8217) + 't do my morning routine anymore', 'please turn off my morning routine', 'stop my morning routine', "don't start my morning routine any more", 'Disable my morning routine.']) {
    assert.deepEqual(parseRoutineAsk(t), stop, t);
  }
  const nulls = [
    'turn off my tasks', 'turn off the lights', 'turn off my morning alarm', 'disable my account', 'disable the python setup', 'turn off the user flow', 'turn off that', 'disable it',
    "don't do that anymore", 'do not run my code anymore', "don't do my homework anymore", 'turn off my routine', 'disable notifications', 'turn off my computer every morning',
    'do not run the tests anymore', "don't do that",
  ];
  for (const t of nulls) assert.equal(parseRoutineAsk(t), null, JSON.stringify(t));
});

test('list: the morning routine asked about by name', () => {
  for (const t of ["what's my morning routine", 'what is my morning routine', 'what is in my morning routine', 'show my morning routine', 'What' + String.fromCharCode(8217) + 's my morning routine?', 'show me my morning routine please']) {
    assert.deepEqual(parseRoutineAsk(t), { kind: 'list' }, t);
  }
  const nulls = [
    'what is a morning routine', 'what is a good morning routine', 'what should my morning routine be', 'show my morning', 'show my morning routine doc', 'what is my morning like',
    'what is my routine for the gym', 'open my morning routine', 'what is in my morning smoothie', 'show me a morning routine', 'what are routines',
  ];
  for (const t of nulls) assert.equal(parseRoutineAsk(t), null, JSON.stringify(t));
});

test('null: 60 ordinary sentences stay ordinary', () => {
  const nulls = [
    'open chrome', 'remind me at 4 to call mom', 'what does this error mean', 'turn on my tasks', 'stop', 'add a column to this table', 'move this window to the left',
    'I finished the essay, what next', 'tell me when you are done', 'watch this video with me', 'remove the background from this image', 'did it send?', 'did it work',
    'is it done', 'are we done', 'done', 'I did it', 'I finished', 'mark as read', 'check my email', 'what am I looking at', 'watch out', 'run the tests', 'start the timer',
    'stop the music', 'set up my monitor', "what's my schedule", 'show my calendar',
    'run', 'run this', 'run it again', 'do it', 'do this for me', 'start', 'start over', 'start a new doc', 'start my timer', 'do my part', 'run my numbers',
    'good morning', 'this morning was rough', 'what did I do this morning', 'every morning I check canvas', 'remind me every morning to stretch', 'what is on my list this morning',
    'turn off wifi', 'turn it off', 'disable dark mode', 'cancel', 'cancel that', 'quit', "don't", 'do not disturb',
    'help me', 'help me set up my resume', 'I want to set up a meeting', 'set up a call with Lee', 'make my morning better', 'make a to-do list', 'create a new folder', 'build my resume',
    'show my files', 'show me my grades', 'list my tabs', 'what are my grades', "what's in my downloads",
  ];
  assert.ok(nulls.length >= 60);
  for (const t of nulls) assert.equal(parseRoutineAsk(t), null, JSON.stringify(t));
});

test('cleanName and morningName', () => {
  assert.equal(cleanName('my morning routine'), 'morning');
  assert.equal(cleanName('a routine'), '');
  assert.equal(cleanName('the usual study setup'), 'study setup');
  assert.equal(cleanName('my study routine every morning'), 'study');
  assert.equal(cleanName('x'.repeat(60)).length, 40);
  assert.equal(morningName('my morning routine'), true);
  assert.equal(morningName('start of the day'), true);
  assert.equal(morningName('daily'), true);
  assert.equal(morningName('study setup'), false);
  assert.equal(morningName(''), false);
});
