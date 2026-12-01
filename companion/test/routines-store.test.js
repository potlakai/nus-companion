// Saved routines (src/reflex/routines.js): the old two-argument save, named
// and morning routines, and the declined list that every writer keeps.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const R = require('../src/reflex/routines');

const T0 = Date.UTC(2026, 10, 25, 14, 0, 0);
const excel = { intent: 'open_app', appKey: 'excel', appName: 'Excel', url: null, text: null, label: 'Excel' };
const gmail = { intent: 'open_site', appKey: null, appName: null, url: 'https://www.mail.google.com/mail/u/0', text: null, label: 'Gmail' };
const spotify = { intent: 'open_app', appKey: 'spotify', appName: 'Spotify', url: null, text: null, label: 'Spotify' };
const typed = { intent: 'type_text', appKey: null, appName: null, url: null, text: 'hello', label: 'type_text' };
const snap = { intent: 'snap_left', appKey: null, appName: null, url: null, text: null, label: 'snap_left' };

function rig() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-routines-'));
  const file = path.join(dir, 'routines.json');
  return { file, json: () => JSON.parse(fs.readFileSync(file, 'utf8')), done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('the old two-argument save still works as the reflex layer expects', () => {
  const { file, json, done } = rig();
  assert.equal(R.save(file, [excel]), null, 'one step is not a routine');
  assert.equal(R.save(null, [excel, gmail]), null);
  const r = R.save(file, [excel, typed, null]);
  assert.equal(r.name, 'Excel routine');
  assert.deepEqual(r.steps, [excel, typed]);
  assert.equal(r.when, undefined);
  assert.equal(r.auto, undefined);
  const saved = json().routines;
  assert.equal(saved.length, 1);
  assert.deepEqual(saved[0].steps.map((s) => s.intent), ['open_app', 'type_text']);
  assert.equal(saved[0].steps[1].text, 'hello');
  // Unnamed saves pile up; the newest is the one "run my routine" replays.
  R.save(file, [gmail, snap], T0);
  assert.equal(R.load(file).length, 2);
  assert.equal(R.latest(file).steps[0].label, 'Gmail');
  assert.equal(R.latest(file).name, 'Gmail routine');
  assert.equal(R.latest(file).savedAt, new Date(T0).toISOString());
  done();
});

test('save caps steps and routines', () => {
  const { file, done } = rig();
  const many = Array.from({ length: 12 }, (_, i) => Object.assign({}, excel, { label: 'Step ' + i }));
  assert.equal(R.save(file, many, T0).steps.length, R.MAX_STEPS);
  for (let i = 0; i < 25; i++) R.save(file, [excel, gmail], T0 + i);
  assert.equal(R.load(file).length, 20);
  done();
});

test('minSteps: one step can be saved when the person asked for it in words', () => {
  const { file, done } = rig();
  assert.equal(R.save(file, [excel], T0, { name: 'study setup', minSteps: 1 }).name, 'Study setup');
  done();
});

test('a named save replaces the same name, said either way', () => {
  const { file, done } = rig();
  R.save(file, [excel, gmail], T0, { name: 'study' });
  R.save(file, [spotify, gmail], T0 + 1, { name: 'other' });
  const again = R.save(file, [spotify, excel], T0 + 2, { name: 'Study routine' });
  assert.equal(again.name, 'Study routine');
  const all = R.load(file);
  assert.deepEqual(all.map((r) => r.name), ['Other routine', 'Study routine']);
  assert.deepEqual(all[1].steps, [spotify, excel]);
  done();
});

test('only one morning routine at a time', () => {
  const { file, json, done } = rig();
  R.save(file, [excel, gmail], T0, { name: 'study', when: 'morning', auto: true });
  assert.equal(R.morning(file).name, 'Study routine');
  assert.equal(R.morning(file).auto, true);
  R.save(file, [spotify, gmail], T0 + 1, { name: 'chill', when: 'morning' });
  assert.equal(R.morning(file).name, 'Chill routine');
  assert.equal(R.morning(file).auto, false, 'auto only when said');
  const study = json().routines.find((r) => r.name === 'Study routine');
  assert.ok(!('when' in study) && !('auto' in study), 'the old one is just a routine now');
  done();
});

test('learned routines are marked', () => {
  const { file, done } = rig();
  assert.equal(R.save(file, [excel, gmail], T0, { name: 'morning', when: 'morning', learned: true }).learned, true);
  done();
});

test('find by the spoken name', () => {
  const { file, done } = rig();
  R.save(file, [excel, gmail], T0, { name: 'study setup' });
  R.save(file, [spotify, gmail], T0 + 1, { name: 'Start up', when: 'morning' });
  R.save(file, [excel, spotify], T0 + 2);
  assert.equal(R.find(file, 'study setup').name, 'Study setup');
  assert.equal(R.find(file, 'study').name, 'Study setup', 'a word of the name');
  assert.equal(R.find(file, 'my study setup routine').name, 'Study setup');
  assert.equal(R.find(file, 'morning').name, 'Start up routine', 'the morning one, whatever it is called');
  assert.equal(R.find(file, 'start up').name, 'Start up routine');
  assert.equal(R.find(file, 'art'), null, 'whole words, not part of one');
  assert.equal(R.find(file, 'gym'), null);
  assert.equal(R.find(file, ''), null);
  assert.equal(R.find(file, 'routine'), null, 'no name left once routine is dropped');
  done();
});

test('find prefers the exact name, newest first', () => {
  const { file, done } = rig();
  R.save(file, [excel, gmail], T0, { name: 'study late' });
  R.save(file, [spotify, gmail], T0 + 1, { name: 'study' });
  R.save(file, [spotify, excel], T0 + 2, { name: 'study early' });
  assert.equal(R.find(file, 'study').name, 'Study routine');
  done();
});

test('update: morning on and off, auto, and a new name, keeping the declined list', () => {
  const { file, json, done } = rig();
  const a = R.save(file, [excel, gmail], T0, { name: 'study' });
  const b = R.save(file, [spotify, gmail], T0 + 1, { name: 'chill', when: 'morning' });
  R.decline(file, 'open_app:excel');
  assert.equal(R.update(file, 'no such time', { when: 'morning' }), null);
  const up = R.update(file, a.savedAt, { when: 'morning', auto: true });
  assert.equal(up.when, 'morning');
  assert.equal(up.auto, true);
  assert.equal(R.morning(file).name, 'Study routine');
  assert.ok(!('when' in json().routines.find((r) => r.savedAt === b.savedAt)), 'one morning routine');
  assert.equal(R.update(file, a.savedAt, { auto: false }).auto, false);
  assert.equal(R.update(file, b.savedAt, { auto: true }).auto, undefined, 'auto means nothing off the morning');
  const off = R.update(file, a.savedAt, { when: null });
  assert.ok(!('when' in off) && !('auto' in off));
  assert.equal(R.morning(file), null);
  assert.equal(R.update(file, a.savedAt, { name: 'deep work' }).name, 'Deep work routine');
  assert.deepEqual(R.declined(file), ['open_app:excel']);
  done();
});

test('remove keeps the declined list and the other routines', () => {
  const { file, done } = rig();
  const a = R.save(file, [excel, gmail], T0, { name: 'study' });
  R.save(file, [spotify, gmail], T0 + 1, { name: 'chill' });
  R.decline(file, 'sig-1');
  const left = R.remove(file, a.savedAt);
  assert.deepEqual(left.map((r) => r.name), ['Chill routine']);
  assert.deepEqual(R.load(file).map((r) => r.name), ['Chill routine']);
  assert.deepEqual(R.declined(file), ['sig-1']);
  done();
});

test('decline then declined: once each, capped, and saves keep it', () => {
  const { file, done } = rig();
  assert.deepEqual(R.declined(file), []);
  R.decline(file, 'a');
  R.decline(file, 'a');
  R.decline(file, '');
  R.decline(null, 'b');
  assert.deepEqual(R.declined(file), ['a']);
  R.save(file, [excel, gmail], T0);
  assert.deepEqual(R.declined(file), ['a'], 'a save does not drop it');
  assert.equal(R.load(file).length, 1, 'and a decline did not drop the routine');
  for (let i = 0; i < 50; i++) R.decline(file, 'sig' + i);
  const list = R.declined(file);
  assert.equal(list.length, 40);
  assert.equal(list[list.length - 1], 'sig49');
  done();
});

test('autoSteps keeps opening and searching, the reviewed note and the list; never a paste or a window move', () => {
  const search = { intent: 'web_search', label: 'x' };
  const note = { intent: 'write_fresh', text: 'Good morning.', label: 'note' };
  const mine = { intent: 'show_list', where: 'nus', label: 'Show my list' };
  assert.deepEqual(R.autoSteps({ steps: [excel, typed, gmail, snap, search, note, mine, null] }), [excel, gmail, search, note, mine]);
  assert.deepEqual(R.autoSteps({ steps: [typed, snap] }), []);
  assert.deepEqual(R.autoSteps(null), []);
  assert.deepEqual(R.autoSteps({}), []);
});

test('an old file with only { routines: [...] } still loads, and is kept on write', () => {
  const { file, json, done } = rig();
  fs.writeFileSync(file, JSON.stringify({ routines: [{ name: 'Notepad routine', savedAt: '2026-11-01T10:00:00.000Z', steps: [excel, typed] }] }));
  assert.equal(R.load(file).length, 1);
  assert.equal(R.latest(file).name, 'Notepad routine');
  assert.equal(R.morning(file), null);
  assert.deepEqual(R.declined(file), []);
  R.decline(file, 'x');
  assert.deepEqual(json(), { routines: [{ name: 'Notepad routine', savedAt: '2026-11-01T10:00:00.000Z', steps: [excel, typed] }], declined: ['x'] });
  done();
});

test('a missing, broken or odd file reads as empty', () => {
  const { file, done } = rig();
  assert.deepEqual(R.load(file), []);
  assert.equal(R.latest(file), null);
  fs.writeFileSync(file, '{ not json');
  assert.deepEqual(R.load(file), []);
  fs.writeFileSync(file, '[1,2]');
  assert.deepEqual(R.load(file), []);
  fs.writeFileSync(file, '{"routines":"nope","declined":"nope"}');
  assert.deepEqual(R.load(file), []);
  assert.deepEqual(R.declined(file), []);
  done();
});

test('stepNames, stepKey and signature', () => {
  assert.equal(R.stepNames([excel, gmail, spotify]), 'Excel, Gmail and Spotify');
  assert.equal(R.stepNames([excel, gmail]), 'Excel and Gmail');
  assert.equal(R.stepNames([excel]), 'Excel');
  assert.equal(R.stepNames([]), '');
  assert.equal(R.stepNames([excel, gmail, spotify, snap], 2), 'Excel and Gmail');
  assert.equal(R.stepKey(excel), 'open_app:excel');
  assert.equal(R.stepKey(gmail), 'open_site:mail.google.com');
  assert.equal(R.stepKey({ intent: 'open_site', url: 'not a url' }), 'open_site:not a url');
  assert.equal(R.stepKey(null), '');
  assert.equal(R.signature([gmail, excel]), R.signature([excel, gmail]), 'order does not matter');
  assert.equal(R.signature([excel, gmail]), 'open_app:excel|open_site:mail.google.com');
  assert.equal(R.signature(null), '');
});

test('toStep and toDecision: only replayable steps, apps looked up again', () => {
  assert.equal(R.toStep({ intent: 'volume_down' }), null);
  assert.equal(R.toStep(null), null);
  assert.deepEqual(R.toStep({ intent: 'open_app', app: { key: 'excel', name: 'Excel' }, label: 'Excel' }), { ...excel, browser: null });
  assert.equal(R.toStep({ intent: 'open_site', url: 'https://x.com', browserApp: 'Google Chrome', label: 'X' }).browser, 'Google Chrome', 'the browser they named is kept with the step');
  const apps = [{ key: 'excel', name: 'Excel', path: 'x' }];
  assert.deepEqual(R.toDecision(excel, apps).app, apps[0]);
  assert.equal(R.toDecision(excel, apps).replay, true);
  assert.equal(R.toDecision(spotify, apps), null, 'uninstalled: skipped, not guessed');
  assert.equal(R.toDecision(gmail, []).url, gmail.url);
  assert.equal(R.toDecision(typed, []).text, 'hello');
});

// ---- the second review, 2026-12-01 ----
test('addSteps: steps are added to the routine that is there, never in place of it', () => {
  const { file, json, done } = rig();
  const m = R.save(file, [excel, gmail], T0, { name: 'morning', when: 'morning', auto: false, minSteps: 1 });
  const a = R.addSteps(file, m.savedAt, [spotify, gmail]);
  assert.equal(a.added, 1, 'Gmail was already in it');
  assert.deepEqual(a.routine.steps, [excel, gmail, spotify]);
  assert.equal(a.routine.when, 'morning'); assert.equal(a.routine.auto, false, 'the schedule is not touched');
  assert.equal(json().routines.length, 1);
  assert.deepEqual(json().routines[0].steps, [excel, gmail, spotify]);
  assert.equal(R.addSteps(file, 'no-such-routine', [spotify]), null);
  // Never more than a routine holds: the rest is counted, not silently lost.
  const many = Array.from({ length: 9 }, (_, i) => ({ intent: 'open_app', appKey: 'app' + i, appName: 'App ' + i, url: null, text: null, label: 'App ' + i }));
  const b = R.addSteps(file, m.savedAt, many);
  assert.equal(b.routine.steps.length, 8); assert.equal(b.added, 5); assert.equal(b.dropped, 4);
  done();
});

test('a routines file that cannot be read is kept aside before anything is written over it', () => {
  const { file, json, done } = rig();
  fs.writeFileSync(file, '{"routines": [{"name": "Morning routine", "steps": [');
  R.decline(file, 'open_app:excel');
  assert.equal(fs.readFileSync(file + '.unreadable', 'utf8'), '{"routines": [{"name": "Morning routine", "steps": [', 'the person can get it back');
  assert.deepEqual(json().declined, ['open_app:excel']);
  // A hand-edited entry with no list of steps is never run and never throws.
  fs.writeFileSync(file, JSON.stringify({ routines: [{ name: 'Broken routine', savedAt: 'x', when: 'morning', auto: true, steps: 'oops' }, null, 7] }));
  assert.equal(R.morning(file), null);
  assert.equal(R.find(file, 'broken'), null);
  assert.deepEqual(R.autoSteps({ steps: 'oops' }), []);
  done();
});
