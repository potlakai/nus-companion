// growth.json: the one writer. Corrupt files stay untouched, a failed check
// writes nothing, a nested update throws, the last-good copy follows every
// write (so a delete cannot come back), and older versions are brought forward.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createGrowthStore, freshState } = require('../src/growth/store');

function fixture(t, opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-growth-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'companion', 'growth.json');
  const clock = { t: Date.UTC(2026, 11, 7, 15) };
  const store = createGrowthStore({ file, now: () => clock.t, ...opts });
  return { dir, file, clock, store };
}

// Round 2: the current version is 2 (several objectives).
test('no file gives a fresh v2 state, deep-frozen', (t) => {
  const { store } = fixture(t);
  const state = store.read();
  assert.equal(state.v, 2);
  assert.equal(state.skills.speaking.on, false);
  assert.equal(state.skills.speaking.prefs.minutes, 3);
  assert.deepEqual(state.sessions, []);
  assert.ok(Object.isFrozen(state));
  assert.ok(Object.isFrozen(state.skills.speaking.prefs));
  assert.throws(() => { 'use strict'; state.skills.speaking.prefs.minutes = 5; });
  assert.deepEqual(store.status(), { ok: true });
});

test('update writes the file and the last-good copy, and returns what fn returned', (t) => {
  const { file, store } = fixture(t);
  const out = store.update((d) => { d.skills.speaking.on = true; return 'yes'; });
  assert.equal(out, 'yes');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).skills.speaking.on, true);
  assert.equal(JSON.parse(fs.readFileSync(store.lastGood, 'utf8')).skills.speaking.on, true);
  const again = createGrowthStore({ file });
  assert.equal(again.read().skills.speaking.on, true);
  // No temp file is left behind.
  assert.deepEqual(fs.readdirSync(path.dirname(file)).filter((n) => n.endsWith('.tmp')), []);
});

test('a failed check writes nothing and throws; the file stays as it was', (t) => {
  const { file, store } = fixture(t);
  store.update((d) => { d.skills.speaking.prefs.minutes = 5; });
  const before = fs.readFileSync(file, 'utf8');
  const beforeGood = fs.readFileSync(store.lastGood, 'utf8');
  assert.throws(() => store.update((d) => { d.skills.speaking.prefs.minutes = 7; }), /invalid/);
  assert.throws(() => store.update((d) => { d.sessions.push({ id: 'x' }); }), /invalid/);
  assert.throws(() => store.update((d) => { d.changes.push({ id: 'c', at: 1, day: '2026-12-07', kind: 'mood', by: 'you', temp: false, active: true, major: false, until: null }); }), /invalid/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  assert.equal(fs.readFileSync(store.lastGood, 'utf8'), beforeGood);
});

test('a change that throws writes nothing', (t) => {
  const { file, store } = fixture(t);
  store.update((d) => { d.skills.speaking.on = true; });
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => store.update((d) => { d.skills.speaking.on = false; throw Error('boom'); }), /boom/);
  assert.equal(fs.readFileSync(file, 'utf8'), before);
});

test('a nested update throws and the outer one still lands', (t) => {
  const { store } = fixture(t);
  let inner;
  store.update((d) => {
    d.skills.speaking.on = true;
    try { store.update((e) => { e.skills.speaking.prefs.minutes = 10; }); } catch (error) { inner = error; }
  });
  assert.ok(inner);
  assert.equal(inner.code, 'GROWTH_NESTED');
  assert.equal(store.read().skills.speaking.on, true);
  assert.equal(store.read().skills.speaking.prefs.minutes, 3);
  // The store is usable again afterwards.
  store.update((d) => { d.skills.speaking.prefs.minutes = 1; });
  assert.equal(store.read().skills.speaking.prefs.minutes, 1);
});

test('an async change is refused and writes nothing', (t) => {
  const { store } = fixture(t);
  assert.throws(() => store.update(async (d) => { d.skills.speaking.on = true; }), /synchronous/);
  assert.equal(store.read().skills.speaking.on, false);
});

test('a corrupt file is never overwritten; status says unrecognised; read serves last-good', (t) => {
  const { file, store } = fixture(t);
  store.update((d) => { d.skills.speaking.on = true; d.skills.speaking.prefs.minutes = 5; });
  fs.writeFileSync(file, '{ not json');
  assert.deepEqual(store.status(), { ok: false, reason: 'unrecognised' });
  assert.equal(store.read().skills.speaking.prefs.minutes, 5);
  assert.throws(() => store.update((d) => { d.skills.speaking.prefs.minutes = 1; }), /not recognised/);
  assert.equal(fs.readFileSync(file, 'utf8'), '{ not json');
});

test('a file from a newer version, or with a bad row, is left untouched', (t) => {
  const { file, store } = fixture(t);
  const newer = JSON.stringify({ ...freshState(), v: 3 });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, newer);
  assert.equal(store.status().ok, false);
  assert.throws(() => store.update(() => {}));
  assert.equal(fs.readFileSync(file, 'utf8'), newer);
  const badRow = freshState();
  badRow.sessions.push({ id: 's1', nonsense: true });
  fs.writeFileSync(file, JSON.stringify(badRow));
  assert.equal(store.status().ok, false);
  assert.equal(store.read().sessions.length, 0);
});

test('version hook: an older file is brought forward on read and written forward on update', (t) => {
  const upgrade = { 0: (old) => { const s = freshState(); s.skills.speaking.on = old.enabled === true; return s; } };
  const { file, store } = fixture(t, { upgrade });
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ v: 0, enabled: true }));
  assert.deepEqual(store.status(), { ok: true });
  assert.equal(store.read().v, 2);
  assert.equal(store.read().skills.speaking.on, true);
  store.update((d) => { d.skills.speaking.prefs.tone = 'gentle'; });
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).v, 2);
  // Without the hook, the same old file is unrecognised.
  fs.writeFileSync(file, JSON.stringify({ v: 0, enabled: true }));
  assert.equal(createGrowthStore({ file }).status().ok, false);
});

test('last-good is rewritten after a delete, so the deleted row cannot come back', (t) => {
  const { file, store } = fixture(t);
  const session = { id: 's1', skill: 'speaking', day: '2026-12-07', at: 1, tz: 0, start: 'manual', plan: 3, rounds: [], end: 'done', fail: 'none', credit: 'none', useful: null, why: null, cost: null };
  store.update((d) => { d.sessions.push(session); });
  assert.equal(JSON.parse(fs.readFileSync(store.lastGood, 'utf8')).sessions.length, 1);
  store.update((d) => { d.sessions = d.sessions.filter((s) => s.id !== 's1'); });
  assert.equal(JSON.parse(fs.readFileSync(store.lastGood, 'utf8')).sessions.length, 0);
  // Even if the main file is lost, the fallback does not restore it.
  fs.unlinkSync(file);
  assert.equal(store.read().sessions.length, 0);
});

test('offers older than 90 days are dropped on the next write', (t) => {
  const { store, clock } = fixture(t);
  const day = 86400000;
  store.update((d) => {
    d.offers.push({ id: 'old', at: clock.t - 91 * day, hour: 10, cue: 'work', minutes: 3, answer: 'later', upMs: 1000 });
    d.offers.push({ id: 'new', at: clock.t - 10 * day, hour: 10, cue: 'work', minutes: 3, answer: 'start', upMs: 1000 });
  });
  assert.deepEqual(store.read().offers.map((o) => o.id), ['new']);
});

test('exportAll is a plain copy; deleteAll removes the file, last-good and temp files', (t) => {
  const { file, store } = fixture(t);
  store.update((d) => { d.skills.speaking.on = true; });
  const out = store.exportAll();
  assert.equal(out.format, 'nus-growth');
  assert.equal(out.data.skills.speaking.on, true);
  out.data.skills.speaking.on = false;
  assert.equal(store.read().skills.speaking.on, true);
  fs.writeFileSync(file + '.abc123.tmp', 'x');
  assert.equal(store.deleteAll(), true);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), []);
  assert.equal(store.read().skills.speaking.on, false);
  // deleteAll also clears an unrecognised file, so nothing is trapped.
  fs.writeFileSync(file, 'garbage');
  store.deleteAll();
  assert.deepEqual(store.status(), { ok: true });
});

test('deleteAll inside an update throws', (t) => {
  const { store } = fixture(t);
  assert.throws(() => store.update(() => { store.deleteAll(); }), /inside update/);
});

// fs with one call made to fail, everything else real.
function failing(match) {
  const real = require('fs');
  return new Proxy(real, { get(target, key) {
    const fn = target[key];
    if (typeof fn !== 'function') return fn;
    return (...args) => {
      const err = match(key, args);
      if (err) { const e = Error(err + ' (test)'); e.code = err; throw e; }
      return fn.apply(target, args);
    };
  } });
}

test('Fix round 1 B3: a half-failed deleteAll leaves the data where a retry can delete it, never brings it back', (t) => {
  let busy = true;
  const fsx = failing((key, args) => (busy && key === 'unlinkSync' && /last-good\.json$/.test(String(args[0])) ? 'EBUSY' : null));
  const { file, store } = fixture(t, { fs: fsx });
  store.update((d) => { d.skills.speaking.goal = { text: 'my secret plan', at: 1 }; });
  assert.throws(() => store.deleteAll(), /EBUSY/);
  // The main file is still there (deleted last), so nothing is served from the copy as if it were new.
  assert.ok(fs.existsSync(file), 'main file kept until the copy is gone');
  busy = false;
  store.deleteAll();
  assert.equal(fs.existsSync(file), false);
  assert.equal(store.read().skills.speaking.goal, null);
  assert.deepEqual(store.status(), { ok: true });
});

test('Fix round 1 S5: a failed last-good write removes the old copy and the update counts as saved', (t) => {
  let fail = false;
  const fsx = failing((key, args) => (fail && key === 'renameSync' && /last-good\.json$/.test(String(args[1])) ? 'ENOSPC' : null));
  const logs = [];
  const { file, store } = fixture(t, { fs: fsx, log: (l) => logs.push(l) });
  store.update((d) => { d.skills.speaking.goal = { text: 'my secret plan', at: 1 }; });
  fail = true;
  assert.equal(store.update((d) => { d.skills.speaking.goal = null; return 'saved'; }), 'saved');
  assert.equal(fs.existsSync(store.lastGood), false, 'no old copy left holding the deleted goal');
  assert.equal(store.read().skills.speaking.goal, null);
  // Even if the main file is damaged now, the deleted goal cannot come back.
  fs.writeFileSync(file, 'garbage');
  assert.equal(store.read().skills.speaking.goal, null);
  assert.ok(logs.some((l) => /last-good/.test(l)));
});

// ---- Round 2: v1 to v2 ---------------------------------------------------------

// His file as round 1 wrote it: goal "Pitching", a baseline and one more
// session, a note with a revisit planned, the change lines.
function v1File() {
  const st = JSON.parse(JSON.stringify(freshState()));
  st.v = 1;
  const sp = st.skills.speaking;
  delete sp.objectives; delete sp.prefs.voice; delete sp.prefs.caption;
  Object.assign(sp, { on: true, since: Date.UTC(2026, 11, 6, 9), goal: { text: 'Pitching', at: Date.UTC(2026, 11, 6, 9) }, focus: 'shorter', topic: 'my startup', level: { point: 2, shorter: 1, steady: 1, story: 1 }, baseline: 's1' });
  const m = (speakSec, words) => ({ speakSec, pauses: 3, pauseSec: 2.5, longestPause: 1.2, words, pace: 120, fillers: 0, quality: 'ok' });
  const fb = { source: 'ai', well: 'You led with the point.', evidence: 'we help shops', try: 'Stop after one example.', met: 'partly', applied: null, tag: 'too_long' };
  const row = (id, day, at, rounds) => ({ id, skill: 'speaking', day, at, tz: 330, start: 'manual', plan: 3, rounds, end: 'done', fail: 'none', credit: 'full', useful: 'yes', why: null, cost: 'low', offer: null, sec: 150 });
  st.sessions = [
    row('s1', '2026-12-06', Date.UTC(2026, 11, 6, 9, 5), [{ exercise: 'explain', kind: 'baseline', focus: 'point', level: 1, prompt: 'In about 60 seconds, explain your startup.', context: false, heard: 'all', measures: m(58, 130), feedback: fb }]),
    row('s2', '2026-12-07', Date.UTC(2026, 11, 7, 10), [
      { exercise: 'point_first', kind: 'one_point', focus: 'shorter', level: 1, prompt: 'Say what your startup does in one sentence.', context: false, heard: 'all', measures: m(40, 90), feedback: { ...fb, tag: null, source: 'none', well: null, evidence: null, try: null, met: null } },
      { exercise: 'point_first', kind: 'again', focus: 'shorter', level: 1, prompt: 'Again, shorter.', context: false, heard: 'all', measures: m(35, 70), feedback: { ...fb, tag: null } }]),
  ];
  st.notes = [{ id: 'n1', kind: 'difficulty', tag: 'too_long', text: 'Answers run longer than they need to.', source: 'nus', evidence: ['s1'], seen: 1, first: Date.UTC(2026, 11, 6, 9, 8), last: Date.UTC(2026, 11, 6, 9, 8), status: 'active' }];
  st.plan = { speaking: { next: { exercise: 'shorter', level: 1 }, revisit: [{ exercise: 'explain', noteId: 'n1', due: '2026-12-07', step: 0, session: 's1' }], reassessDue: '2026-12-13' } };
  st.changes = [
    { id: 'c1', at: Date.UTC(2026, 11, 6, 9), day: '2026-12-06', kind: 'coach_on', from: false, to: true, by: 'you', temp: false, until: null, active: true, major: true },
    { id: 'c2', at: Date.UTC(2026, 11, 6, 9), day: '2026-12-06', kind: 'goal', from: null, to: 'Pitching', by: 'you', temp: false, until: null, active: true, major: true },
    { id: 'c3', at: Date.UTC(2026, 11, 6, 9, 9), day: '2026-12-06', kind: 'focus', from: 'point', to: 'shorter', by: 'nus', temp: false, until: null, active: true, major: true, session: 's1' },
  ];
  st.offers = [{ id: 'f1', at: Date.UTC(2026, 11, 7, 9), day: '2026-12-07', hour: 9, cue: 'morning', minutes: 3, answer: 'start', upMs: 4000 }];
  return st;
}

test('Round 2 migration: his v1 file (goal "Pitching", two sessions) keeps every session, note and change', (t) => {
  const { file, store } = fixture(t);
  const v1 = v1File();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(v1));
  fs.writeFileSync(store.lastGood, JSON.stringify(v1));
  const st = store.read();
  assert.deepEqual(store.status(), { ok: true });
  assert.equal(st.v, 2);
  const sp = st.skills.speaking;
  assert.equal(sp.objectives.length, 1);
  const o = sp.objectives[0];
  assert.deepEqual([o.id, o.kind, o.text, o.primary, o.status], ['o1', 'pitching', 'Pitching', true, 'active']);
  assert.deepEqual([o.focus, o.topic, o.baseline, o.since], ['shorter', 'my startup', 's1', Date.UTC(2026, 11, 6, 9)]);
  assert.deepEqual(o.level, v1.skills.speaking.level);
  // Every session, round by round, with its objective; nothing else about it changed.
  assert.deepEqual(st.sessions.map((s) => s.id), ['s1', 's2']);
  st.sessions.forEach((s, i) => {
    const was = v1.sessions[i];
    assert.deepEqual([s.objective, s.shape, s.turns], ['o1', 'solo', was.rounds.length]);
    const { objective, shape, turns, ...rest } = s;
    assert.deepEqual(JSON.parse(JSON.stringify(rest)), was);
  });
  assert.deepEqual(st.notes.map(({ objective, ...n }) => (assert.equal(objective, 'o1'), n)), v1.notes);
  assert.deepEqual(JSON.parse(JSON.stringify(st.changes)), v1.changes);
  assert.deepEqual(JSON.parse(JSON.stringify(st.offers)), v1.offers);
  assert.deepEqual(JSON.parse(JSON.stringify(st.plan)), { o1: v1.plan.speaking });
  assert.deepEqual([sp.on, sp.since, sp.prefs.minutes, sp.prefs.voice, sp.prefs.caption], [true, v1.skills.speaking.since, 3, true, true]);
  // The v1 copy of the goal is the person's words; "Pitching" is the kind's own label, so the objective carries it.
  assert.deepEqual([sp.focus, sp.topic, sp.baseline], ['shorter', 'my startup', 's1']);
  // Written forward on that first read, both copies; the old file kept once as it was.
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).v, 2);
  assert.equal(JSON.parse(fs.readFileSync(store.lastGood, 'utf8')).v, 2);
  const kept = file.replace(/\.json$/, '.before-upgrade.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(kept, 'utf8')), v1);
  // A second store on the same file reads v2 and leaves the kept copy alone.
  const again = createGrowthStore({ file });
  assert.deepEqual(JSON.parse(JSON.stringify(again.read())), JSON.parse(JSON.stringify(st)));
  assert.deepEqual(JSON.parse(fs.readFileSync(kept, 'utf8')), v1);
  // Delete all takes the kept copy too.
  assert.equal(store.deleteAll(), true);
  assert.equal(fs.existsSync(kept), false);
});

test('Round 2 migration: a v1 file with no goal and no sessions gets no objective; a legacy goal write makes one', (t) => {
  const { file, store } = fixture(t);
  const v1 = v1File();
  Object.assign(v1.skills.speaking, { goal: null, baseline: null });
  v1.sessions = []; v1.notes = []; v1.plan = { speaking: { next: null, revisit: [], reassessDue: null } };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(v1));
  assert.deepEqual(store.read().skills.speaking.objectives, []);
  assert.deepEqual(store.read().plan, {});
  // prefs.apply's goal sentence still writes skills.speaking.goal: it lands on a new primary objective.
  store.update((d) => { d.skills.speaking.goal = { text: 'Get better at interviews', at: 5 }; });
  const o = store.read().skills.speaking.objectives[0];
  assert.deepEqual([o.kind, o.text, o.primary], ['interviews', 'Get better at interviews', true]);
  assert.equal(store.read().skills.speaking.goal.text, 'Get better at interviews');
});
