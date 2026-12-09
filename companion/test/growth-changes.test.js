'use strict';
// The change log of the growth file (0.1.43, coach-prefs): the major rule, list and its filter,
// one day's changes, what is upcoming, scrub, ids, and local days.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../src/growth/changes');

const NOW = Date.UTC(2026, 11, 7, 20, 0); // Mon Dec 7 2026, 3 pm New York
const TZ = -300;
const MIN = 60000;
const draft = () => ({ v: 1, skills: { speaking: { prefs: { pauseUntil: null } } }, plan: { speaking: { reassessDue: null } }, changes: [] });

test('major: the kinds always on the calendar, and only those', () => {
  const major = ['goal', 'focus', 'pause', 'resume', 'cues', 'coach_on', 'coach_off', 'objective_met',
    'objective_added', 'objective_removed', 'objective_paused', 'objective_resumed', 'objective_primary'];
  const minor = ['minutes', 'frequency', 'window', 'tone', 'topic', 'note_corrected', 'reassess_due', 'tips', 'voice', 'caption', 'objective_edited'];
  for (const k of major) assert.equal(C.major(k), true, k);
  for (const k of minor) assert.equal(C.major(k), false, k);
  assert.deepEqual([...major, ...minor].sort(), [...C.KINDS].sort());
});

test('add writes a full line with a unique id and refuses unknown kinds', () => {
  const d = draft();
  const a = C.add(d, { at: NOW, day: '2026-12-07', kind: 'minutes', from: 3, to: 5 });
  const b = C.add(d, { at: NOW, day: '2026-12-07', kind: 'minutes', from: 5, to: 1 });
  assert.notEqual(a.id, b.id);
  assert.deepEqual(Object.keys(a).sort(), ['active', 'at', 'by', 'day', 'from', 'id', 'kind', 'major', 'temp', 'to', 'until'].sort());
  assert.equal(a.by, 'you'); assert.equal(a.temp, false); assert.equal(a.until, null); assert.equal(a.major, false);
  const p = C.add(d, { at: NOW, day: '2026-12-07', kind: 'pause', from: null, to: '2026-12-11', temp: true, until: '2026-12-11' });
  assert.equal(p.temp, true); assert.equal(p.until, '2026-12-11'); assert.equal(p.major, true);
  assert.throws(() => C.add(d, { at: NOW, day: '2026-12-07', kind: 'reason', from: null, to: 'exams' }), /unknown kind/);
  // Values are copied, so changing the prefs later cannot change the history.
  const w = { from: '16:00', to: null };
  const l = C.add(d, { at: NOW, day: '2026-12-07', kind: 'window', from: null, to: w });
  w.from = '09:00';
  assert.equal(l.to.from, '16:00');
});

test('list: newest first, with words, filtered by major, minor, a kind or kinds', () => {
  const d = draft();
  C.add(d, { at: NOW, day: '2026-12-07', kind: 'minutes', from: 3, to: 5 });
  C.add(d, { at: NOW + MIN, day: '2026-12-07', kind: 'pause', from: null, to: '2026-12-11', temp: true, until: '2026-12-11' });
  C.add(d, { at: NOW + 2 * MIN, day: '2026-12-07', kind: 'tone', from: 'plain', to: 'gentle' });
  C.add(d, { at: NOW + 3 * MIN, day: '2026-12-08', kind: 'goal', from: 'old goal', to: 'pitching' });
  const all = C.list(d);
  assert.deepEqual(all.map((l) => l.kind), ['goal', 'tone', 'pause', 'minutes']);
  assert.ok(all.every((l) => typeof l.text === 'string' && l.text.length > 3));
  assert.deepEqual(C.list(d, { filter: 'major' }).map((l) => l.kind), ['goal', 'pause']);
  assert.deepEqual(C.list(d, { filter: 'minor' }).map((l) => l.kind), ['tone', 'minutes']);
  assert.deepEqual(C.list(d, { filter: 'tone' }).map((l) => l.kind), ['tone']);
  assert.deepEqual(C.list(d, { filter: ['minutes', 'goal'] }).map((l) => l.kind), ['goal', 'minutes']);
  assert.deepEqual(C.list({}), []);
  assert.deepEqual(C.list(null), []);
  // A copy: changing the list does not change the file.
  C.list(d)[0].to = 'changed';
  assert.equal(d.changes[3].to, 'pitching');
});

test('forDay: one local day, oldest first', () => {
  const d = draft();
  C.add(d, { at: NOW + MIN, day: '2026-12-07', kind: 'tone', from: 'plain', to: 'direct' });
  C.add(d, { at: NOW, day: '2026-12-07', kind: 'minutes', from: 3, to: 1 });
  C.add(d, { at: NOW + 86400000, day: '2026-12-08', kind: 'focus', from: 'point', to: 'story' });
  assert.deepEqual(C.forDay(d, '2026-12-07').map((l) => l.kind), ['minutes', 'tone']);
  assert.deepEqual(C.forDay(d, '2026-12-08').map((l) => l.kind), ['focus']);
  assert.deepEqual(C.forDay(d, '2026-12-09'), []);
});

test('upcoming: a pause ending, a temporary change ending, a reassessment; never anything past', () => {
  const d = draft();
  d.skills.speaking.prefs.pauseUntil = '2026-12-11';
  d.plan.speaking.reassessDue = '2026-12-14';
  C.add(d, { at: NOW, day: '2026-12-07', kind: 'window', from: null, to: { from: '16:00', to: null }, temp: true, until: '2026-12-10' });
  C.add(d, { at: NOW, day: '2026-12-01', kind: 'tone', from: 'plain', to: 'gentle', temp: true, until: '2026-12-03', active: false });
  const up = C.upcoming(d, '2026-12-07');
  assert.deepEqual(up.map((u) => [u.day, u.kind]), [['2026-12-10', 'temp_end'], ['2026-12-11', 'pause_end'], ['2026-12-14', 'reassess']]);
  assert.match(up[0].text, /any time/);
  assert.deepEqual(C.upcoming(d, '2026-12-15'), []);
});

test('scrub: blanks a deleted goal or topic in every old line, and nothing else', () => {
  const d = draft();
  C.add(d, { at: NOW, day: '2026-12-07', kind: 'goal', from: null, to: 'Pitch my  startup Lumen' });
  C.add(d, { at: NOW + 1, day: '2026-12-07', kind: 'goal', from: 'pitch my startup lumen', to: 'job interviews' });
  C.add(d, { at: NOW + 2, day: '2026-12-07', kind: 'topic', from: null, to: 'my startup Lumen deck' });
  C.add(d, { at: NOW + 3, day: '2026-12-07', kind: 'minutes', from: 3, to: 5 });
  assert.equal(C.scrub(d, 'startup lumen'), 3);
  assert.deepEqual(d.changes.map((l) => [l.from, l.to]), [[null, 'removed'], ['removed', 'job interviews'], [null, 'removed'], [3, 5]]);
  assert.ok(!JSON.stringify(d).toLowerCase().includes('lumen'));
  assert.equal(C.scrub(d, 'startup lumen'), 0, 'twice is harmless');
  assert.equal(C.scrub(d, ''), 0);
  assert.equal(C.scrub({}, 'x'), 0);
  assert.equal(C.list(d)[1].text.includes('removed'), true);
});

test('scrubKind: forgetting the goal blanks every goal line, earlier values included', () => {
  const d = draft();
  C.add(d, { at: NOW, day: '2026-12-07', kind: 'goal', from: null, to: 'pitch Lumen' });
  C.add(d, { at: NOW + 1, day: '2026-12-07', kind: 'goal', from: 'pitch Lumen', to: 'job interviews' });
  C.add(d, { at: NOW + 2, day: '2026-12-07', kind: 'topic', from: null, to: 'my deck' });
  assert.equal(C.scrubKind(d, ['goal']), 3);
  assert.deepEqual(d.changes.map((l) => [l.from, l.to]), [[null, 'removed'], ['removed', 'removed'], [null, 'my deck']]);
  assert.equal(C.scrubKind(d, 'topic'), 1);
  assert.equal(C.scrubKind(d, ['goal', 'topic']), 0, 'twice is harmless');
  assert.equal(C.scrubKind({}, ['goal']), 0);
});

test('describe: plain words for every kind, no dashes', () => {
  const lines = [
    { kind: 'minutes', from: 3, to: 5 }, { kind: 'focus', from: 'point', to: 'story' }, { kind: 'topic', from: null, to: 'my business' },
    { kind: 'goal', from: 'a', to: 'b' }, { kind: 'pause', to: '2026-12-11' }, { kind: 'resume', by: 'expiry' }, { kind: 'resume', by: 'you' },
    { kind: 'window', from: null, to: { from: '16:00', to: null } }, { kind: 'window', from: null, to: { from: '14:00', to: '18:30' } },
    { kind: 'frequency', from: { maxPerDay: 2, moreThanOne: false }, to: { maxPerDay: 1, moreThanOne: false } },
    { kind: 'cues', from: { work: true, drift: true, morning: true }, to: { work: false, drift: false, morning: false } },
    { kind: 'cues', from: { work: true, drift: true, morning: true }, to: { work: true, drift: false, morning: true } },
    { kind: 'tone', from: 'plain', to: 'gentle' }, { kind: 'coach_on' }, { kind: 'coach_off' }, { kind: 'note_corrected' }, { kind: 'objective_met' }, { kind: 'reassess_due' }, { kind: 'tips', to: false },
    { kind: 'tone', from: 'plain', to: 'gentle', temp: true, until: '2026-12-11' },
  ];
  const text = lines.map(C.describe);
  assert.equal(text[0], 'Session length: 3 min to 5 min');
  assert.equal(text[4], 'Offers paused until Friday, December 11');
  assert.equal(text[5], 'Pause ended, offers back');
  assert.equal(text[7], 'Times: any time to after 4 pm');
  assert.equal(text[8], 'Times: any time to between 2 pm and 6:30 pm');
  assert.equal(text[10], 'When Nūs offers: all moments to only when you ask');
  assert.match(text[19], /until Friday, December 11$/);
  assert.equal(text[18], 'Tips turned off');
  for (const t of text) { assert.ok(t.length > 3); assert.ok(!/[—–]/.test(t), t); assert.ok(!/undefined|null|\[object/.test(t), t); }
});

test('local days from an injected clock: number offsets, IANA zones, the computer\'s own', () => {
  const late = Date.UTC(2026, 11, 7, 4, 30); // Sun 11:30 pm in New York, Mon in UTC
  assert.equal(C.localDay(late, TZ), '2026-12-06');
  assert.equal(C.localDay(late, 0), '2026-12-07');
  assert.equal(C.localDay(late, 'America/New_York'), '2026-12-06');
  assert.equal(C.localDay(late, 'Asia/Kolkata'), '2026-12-07');
  assert.equal(C.localDay(() => late, TZ), '2026-12-06');
  assert.match(C.localDay(late), /^\d{4}-\d{2}-\d{2}$/);
  assert.equal(C.localDay(late, 'Not/AZone').length, 10);
  assert.equal(C.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(C.addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(C.weekdayOf('2026-12-07'), 1);
  assert.equal(C.dayWords('2026-12-11'), 'Friday, December 11');
});
