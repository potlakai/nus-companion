// The confirmed to-do list behind the morning rundown: corrections that stick,
// switches that hide, deletes that cascade, and a file that is never clobbered.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createTodo, calendarDay, addDays, addMonths, weekdayOf, longDate, shortDate } = require('../src/todo');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-todo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'todo.json');
  const clock = { t: Date.UTC(2026, 11, 1, 13) };
  const store = createTodo({ file, now: () => clock.t });
  const source = store.addSource('DB lab checklist');
  const task = store.confirmTask(source, 'lab-joins', 'Submit joins lab', '2026-12-01');
  return { dir, file, store, source, task, clock };
}

// The nine checks from the reference, on the synchronous API.

test('a correction survives restart and a stale re-import', (t) => {
  const { file, store, source, task } = fixture(t);
  store.correctDate(task, '2026-12-04');
  const restarted = createTodo({ file });
  assert.equal(restarted.confirmTask(source, 'lab-joins', 'Submit joins lab', '2026-12-01'), task);
  const [row] = restarted.list('2026-12-01');
  assert.equal(row.due, '2026-12-04');
  assert.equal(row.source, 'DB lab checklist');
  assert.equal(row.revisedByUser, true);
});

test('completion survives importing the same item again', (t) => {
  const { store, source, task } = fixture(t);
  store.markDone(task);
  store.confirmTask(source, 'lab-joins', 'Submit joins lab', '2026-12-01');
  assert.deepEqual(store.list('2026-12-01'), []);
});

test('source off hides rows and rejects writes, on restores them', (t) => {
  const { store, source, task } = fixture(t);
  store.setSourceEnabled(source, false);
  assert.deepEqual(store.list('2026-12-01'), []);
  assert.throws(() => store.correctDate(task, '2026-12-05'), /Source is off/);
  assert.throws(() => store.confirmTask(source, 'other', 'Other'), /Source is off/);
  store.setSourceEnabled(source, true);
  assert.equal(store.list('2026-12-01').length, 1);
});

test('turning the list off permits inspection and erasure', (t) => {
  const { store } = fixture(t);
  store.setEnabled(false);
  assert.deepEqual(store.list('2026-12-01'), []);
  assert.throws(() => store.addSource('New'), /off/);
  assert.equal(store.inspect().tasks.length, 1);
  store.clear();
  assert.equal(store.inspect().tasks.length, 0);
});

test('forgetting a source cascades across restart', (t) => {
  const { file, store, source } = fixture(t);
  assert.equal(store.forgetSource(source), true);
  const state = createTodo({ file }).inspect();
  assert.deepEqual(state.sources, []);
  assert.deepEqual(state.tasks, []);
});

test('repeated calls keep separate tasks and dedupe retries', (t) => {
  const { store, source } = fixture(t);
  const ids = ['a', 'b', 'a'].map((key) => store.confirmTask(source, key, key));
  assert.equal(ids[0], ids[2]);
  assert.notEqual(ids[0], ids[1]);
  assert.equal(store.inspect().tasks.length, 3);
});

test('ranking skips stale dates, includes only one upcoming item and caps output', (t) => {
  const { store, source } = fixture(t);
  for (const [key, date] of [['past', '2026-11-30'], ['far', '2027-01-01'], ['later', '2026-12-05'], ['next', '2026-12-03'], ['item', null]]) {
    store.confirmTask(source, key, key, date);
  }
  assert.deepEqual(store.list('2026-12-01').map((row) => row.label), ['Submit joins lab', 'next', 'item']);
});

test('rejects an impossible date and preserves the previous value', (t) => {
  const { store, task } = fixture(t);
  assert.throws(() => store.correctDate(task, '2026-02-31'), /Invalid/);
  assert.throws(() => store.correctDate(task, 'Dec 4'), /full local date/);
  assert.equal(store.list('2026-12-01')[0].due, '2026-12-01');
});

test('failed read does not silently replace a corrupt store', (t) => {
  const { store, file } = fixture(t);
  fs.writeFileSync(file, '{broken');
  assert.throws(() => store.addSource('Example'));
  assert.equal(fs.readFileSync(file, 'utf8'), '{broken');
});

// Beyond the reference.

test('a file in another shape is refused and left as it is', (t) => {
  const { store, file } = fixture(t);
  for (const body of ['{"version":2,"enabled":true,"sources":[],"tasks":[]}', '{"version":1,"enabled":true,"sources":[{"id":"x"}],"tasks":[]}', '[]']) {
    fs.writeFileSync(file, body);
    assert.throws(() => store.list('2026-12-01'), /Unrecognized/);
    assert.throws(() => store.clear(), /Unrecognized/);
    assert.equal(fs.readFileSync(file, 'utf8'), body);
  }
});

test('list rows carry the source line locator and the plain fields the rundown needs', (t) => {
  const { store, task } = fixture(t);
  assert.deepEqual(store.list('2026-12-01'), [{ id: task, label: 'Submit joins lab', due: '2026-12-01', source: 'DB lab checklist', locator: 'lab-joins', revisedByUser: false }]);
  assert.throws(() => store.list('12/1/2026'), /full local date/);
});

test('find: whole words, any case, plurals, every match, never by recency', (t) => {
  const { store, source, task } = fixture(t);
  const circuits = store.confirmTask(source, 'c', 'Circuits lab report', '2026-12-08');
  store.confirmTask(source, 'x', 'Collaborate on the label design');
  const classes = store.confirmTask(source, 'k', 'Email both classes');
  assert.deepEqual(store.find('lab').map((r) => r.id), [task, circuits], 'two labs: the caller asks which');
  assert.deepEqual(store.find('LABS').map((r) => r.id), [task, circuits]);
  assert.deepEqual(store.find('what about my joins lab').map((r) => r.id), [task]);
  assert.deepEqual(store.find(['circuits', 'lab']).map((r) => r.id), [circuits]);
  assert.deepEqual(store.find('class').map((r) => r.id), [classes]);
  assert.deepEqual(store.find('lab exam'), [], 'every word must be there');
  assert.deepEqual(store.find('my the'), [], 'filler alone finds nothing');
  store.markDone(task);
  assert.deepEqual(store.find('lab').map((r) => r.id), [circuits], 'done tasks are not found');
  store.setSourceEnabled(source, false);
  assert.deepEqual(store.find('lab'), []);
  store.setSourceEnabled(source, true);
  store.setEnabled(false);
  assert.deepEqual(store.find('lab'), []);
});

test('rename keeps the task, its date and its correction, and a re-import does not undo it', (t) => {
  const { store, source, task } = fixture(t);
  store.correctDate(task, '2026-12-04');
  store.rename(task, 'Submit the joins lab');
  store.confirmTask(source, 'lab-joins', 'Submit joins lab', '2026-12-01');
  const [row] = store.list('2026-12-01');
  assert.equal(row.id, task);
  assert.equal(row.label, 'Submit the joins lab');
  assert.equal(row.due, '2026-12-04');
  assert.equal(row.revisedByUser, true);
  assert.throws(() => store.rename(task, '   '), /nonempty/);
  assert.throws(() => store.rename('nope', 'x'), /Task missing/);
});

test('correctDate can clear a date, and forgetTask removes one task only', (t) => {
  const { store, source, task } = fixture(t);
  const other = store.confirmTask(source, 'b', 'Buy graph paper');
  store.correctDate(task, null);
  assert.equal(store.inspect().tasks.find((x) => x.id === task).due, null);
  assert.equal(store.forgetTask(other), true);
  assert.equal(store.forgetTask(other), false);
  assert.deepEqual(store.inspect().tasks.map((x) => x.id), [task]);
});

test('panel lists sources with their tasks, done ones marked, even when switched off', (t) => {
  const { store, source, task, clock } = fixture(t);
  clock.t += 1000;
  const goal = store.addSource('Your weekly goal', { kind: 'goal' });
  const g = store.confirmTask(goal, 'goal', 'Finish the practice set');
  const late = store.confirmTask(source, 'old', 'Read chapter 3', '2026-11-28');
  const soon = store.confirmTask(source, 'soon', 'Calc exam', '2026-12-04');
  store.correctDate(soon, '2026-12-03');
  store.markDone(late);
  store.setEnabled(false);
  const p = store.panel('2026-12-01');
  assert.equal(p.on, false);
  assert.equal(p.open, 3);
  assert.equal(p.done, 1);
  assert.deepEqual(p.sources.map((s) => [s.label, s.kind, s.enabled]), [['DB lab checklist', 'pasted', true], ['Your weekly goal', 'goal', true]]);
  assert.deepEqual(p.sources[0].tasks.map((x) => [x.id, x.when, x.done, x.note]), [
    [task, 'Due today', false, ''],
    [soon, 'Due Dec 3', false, 'Date updated by you'],
    [late, 'Done', true, ''],
  ]);
  assert.deepEqual(p.sources[1].tasks.map((x) => [x.id, x.when]), [[g, 'No date']]);
  store.setEnabled(true);
  store.correctDate(task, '2026-11-30');
  assert.equal(store.panel('2026-12-01').sources[0].tasks.find((x) => x.id === task).when, 'Was due Nov 30');
  assert.throws(() => store.addSource('x', { kind: 'Has Spaces' }), /source kind/);
});

test('a password, card number or ID written out is refused and nothing is written', (t) => {
  const { store, source, file } = fixture(t);
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => store.confirmTask(source, 'p', 'canvas password is hunter22'), /number or password/);
  assert.throws(() => store.confirmTask(source, 'c', 'pay with 4111 1111 1111 1111'), /number or password/);
  assert.throws(() => store.confirmTask(source, 'i', 'passport number X1234567'), /number or password/);
  assert.throws(() => store.confirmTask(source, 'k', 'door PIN: 4821'), /number or password/);
  const [task] = store.list('2026-12-01');
  assert.throws(() => store.rename(task.id, 'SSN 123-45-6789'), /number or password/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('a task that only names a document or an account is an ordinary task', (t) => {
  const { store, source } = fixture(t);
  const { holdsSecret } = require('../src/todo');
  for (const label of ['renew passport', 'change my bank password', 'find my SSN card', 'update credit card on file', 'get a new driver license', 'reset the wifi password by Friday', 'room 2110 lab', 'call 555 0142 about the lease']) {
    assert.equal(holdsSecret(label), false, label);
    assert.ok(store.confirmTask(source, 'k-' + label, label), label);
  }
  assert.ok(store.addSource('My passport scan'), 'a source may be named after a document');
  for (const secret of ['password: hunter22', 'my pin is 4821', 'card 4111 1111 1111 1111', 'SSN 123-45-6789', 'passport no. X1234567', 'verification code: 778201']) assert.equal(holdsSecret(secret), true, secret);
});

// ---- a secret written straight after its name (the review of 2026-11-30) ----
test('a password, PIN or code written with no "is" in front is refused too', (t) => {
  const { store, source, file } = fixture(t);
  const { holdsSecret } = require('../src/todo');
  const before = fs.readFileSync(file, 'utf8');
  const secrets = ['wifi password hunter22', 'bank pin 4821', 'door code 4471', 'the door code is now 4471', 'verification code 778201', 'bank code 90210 for the transfer',
    'my wi-fi passcode sunny2026', 'CVV 123', 'new otp 558201', 'Wifi Password: Hunter22', 'login code G-482913'];
  for (const label of secrets) {
    assert.equal(holdsSecret(label), true, label);
    assert.throws(() => store.confirmTask(source, 'k-' + label, label), /number or password/, label);
  }
  assert.equal(fs.readFileSync(file, 'utf8'), before, 'nothing was written');
});

test('naming a password, a PIN or a code is still an ordinary task, with a number or a date nearby or not', (t) => {
  const { store, source } = fixture(t);
  const { holdsSecret } = require('../src/todo');
  const fine = ['renew passport', 'change my bank password', 'reset the wifi password by Friday', 'find my SSN card', 'update credit card on file', 'room 2110 lab', 'call 555 0142 about the lease', 'get a new pin for my card',
    // A day, a date or a time after the word is when, not what.
    'change my bank password by Dec 4', 'reset the pin before 12/5', 'update the wifi password at 5pm', 'new door code by 2026-12-04', 'pin 3 photos to the board',
    // "code" alone is not a secret word.
    'course code 2110 notes', 'fix the code in lab 1104'];
  for (const label of fine) {
    assert.equal(holdsSecret(label), false, label);
    assert.ok(store.confirmTask(source, 'k-' + label, label), label);
  }
});

// ---- saying a finished thing again ----
test('again: a finished task said again is added as a new open one, and an open one is not doubled', (t) => {
  const { store, clock } = fixture(t);
  const mine = store.addSource('My list', { kind: 'spoken' });
  const first = store.confirmTask(mine, 'milk', 'Buy milk', null, { again: true });
  assert.equal(store.confirmTask(mine, 'milk', 'Buy milk', null, { again: true }), first, 'still open: the same task, no second copy');
  assert.equal(store.find('milk').length, 1);
  store.markDone(first);
  assert.deepEqual(store.find('milk'), [], 'bought');
  clock.t += 7 * 86400000;
  const second = store.confirmTask(mine, 'milk', 'Buy milk', '2026-12-08', { again: true });
  assert.notEqual(second, first, 'a week on, "Added" is true');
  const rows = store.find('milk');
  assert.deepEqual(rows.map((r) => [r.id, r.label, r.due, r.locator]), [[second, 'Buy milk', '2026-12-08', 'milk~2']]);
  assert.equal(store.inspect().tasks.find((x) => x.id === first).done, true, 'the finished one stays finished');
  assert.equal(store.confirmTask(mine, 'milk', 'Buy milk', null, { again: true }), second, 'said twice that week: the open one, unchanged');
  assert.equal(store.find('milk')[0].due, '2026-12-08');
  store.markDone(second);
  const third = store.confirmTask(mine, 'milk', 'Buy milk', null, { again: true });
  assert.equal(store.inspect().tasks.find((x) => x.id === third).key, 'milk~3');
  assert.equal(store.inspect().tasks.filter((x) => x.sourceId === mine).length, 3);
  // The first one deleted from the dashboard: the open copy is still the one found.
  store.forgetTask(first);
  assert.equal(store.confirmTask(mine, 'milk', 'Buy milk', null, { again: true }), third);
});

test('again: without the option a finished task stays as it was, as a re-import needs', (t) => {
  const { store, source, task } = fixture(t);
  store.markDone(task);
  for (const options of [undefined, null, {}, { again: false }, { again: 'yes' }]) {
    assert.equal(store.confirmTask(source, 'lab-joins', 'Submit joins lab', '2026-12-01', options), task);
  }
  assert.equal(store.inspect().tasks.length, 1);
  assert.deepEqual(store.list('2026-12-01'), []);
  // A copy made by saying it again does not change what a re-import finds.
  const copy = store.confirmTask(source, 'lab-joins', 'Submit joins lab', null, { again: true });
  assert.notEqual(copy, task);
  assert.equal(store.confirmTask(source, 'lab-joins', 'Submit joins lab', '2026-12-01'), task, 'the same note pasted again still finds the finished one');
  assert.equal(store.inspect().tasks.length, 2);
});

test('again: the new task goes through the same checks as any other', (t) => {
  const { store, source, task } = fixture(t);
  store.markDone(task);
  assert.throws(() => store.confirmTask(source, 'lab-joins', 'bank pin 4821', null, { again: true }), /number or password/);
  assert.throws(() => store.confirmTask(source, 'lab-joins', 'Submit joins lab', '2026-02-31', { again: true }), /Invalid/);
  store.setSourceEnabled(source, false);
  assert.throws(() => store.confirmTask(source, 'lab-joins', 'Submit joins lab', null, { again: true }), /Source is off/);
  assert.equal(store.inspect().tasks.length, 1);
});

test('writes go through a private temp file and a rename, leaving no temp file', (t) => {
  const { dir, file, store, source } = fixture(t);
  for (let i = 0; i < 5; i++) store.confirmTask(source, 'k' + i, 'Thing ' + i);
  assert.deepEqual(fs.readdirSync(dir), ['todo.json']);
  const state = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(state.version, 1);
  assert.equal(state.tasks.length, 6);
  // Windows has no Unix permission bits to read back.
  if (process.platform !== 'win32') assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('a missing folder is made on first write, and no file means an empty list', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-todo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createTodo({ file: path.join(dir, 'deep', 'todo.json') });
  assert.deepEqual(store.list('2026-12-01'), []);
  assert.equal(store.inspect().enabled, true);
  store.addSource('Pasted list');
  assert.equal(fs.existsSync(path.join(dir, 'deep', 'todo.json')), true);
  assert.throws(() => createTodo({}), /file path/);
});

test('bad input is refused with plain messages', (t) => {
  const { store, source } = fixture(t);
  assert.throws(() => store.setEnabled('yes'), /switch value/);
  assert.throws(() => store.setSourceEnabled(source, 1), /switch value/);
  assert.throws(() => store.setSourceEnabled('nope', true), /Source missing/);
  assert.throws(() => store.confirmTask('nope', 'k', 'x'), /Source missing/);
  assert.throws(() => store.confirmTask(source, '', 'x'), /nonempty/);
  assert.throws(() => store.confirmTask(source, 'k', 'x', '2026-13-01'), /Invalid/);
  assert.throws(() => store.confirmTask(source, 'k', 'x'.repeat(201)), /under 200/);
  assert.throws(() => store.markDone('nope'), /Task missing/);
});

test('date labels: plain arithmetic that ignores time zones and daylight saving', () => {
  assert.equal(addDays('2026-03-08', 1), '2026-03-09');
  assert.equal(addDays('2026-11-01', 7), '2026-11-08');
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addMonths('2026-08-31', 6), '2027-02-28');
  assert.equal(addMonths('2026-12-01', 6), '2027-06-01');
  assert.equal(weekdayOf('2026-12-01'), 2);
  assert.equal(longDate('2026-12-01'), 'Tuesday, December 1');
  assert.equal(shortDate('2026-12-03'), 'Dec 3');
  assert.equal(calendarDay('2028-02-29'), '2028-02-29');
  assert.throws(() => calendarDay('2027-02-29'), /Invalid/);
});
