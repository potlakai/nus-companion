'use strict';
// My growth (0.1.43, the design notes, section 7): the page's
// logic, run in Node against the fixture growth:view must match. The month
// grid, which markers a day gets with "Show changes" on and off, the day panel's
// sections, the chart's points, the empty and set-up states, the changes list.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../home/growth.js');

const fixture = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8'));
const FULL = fixture('growth-view.json'), EMPTY = fixture('growth-view-empty.json'), DAYS = fixture('growth-day.json');
const TODAY = '2026-12-16';
const cellOf = (grid, day) => grid.weeks.flat().find((c) => c && c.day === day);
const clone = (x) => JSON.parse(JSON.stringify(x));

// ---- the fixture is the contract ----------------------------------------------

test('both fixtures follow the growth:view shape, section 7 plus INTERFACES-V2 section 8, key for key', () => {
  for (const v of [FULL, EMPTY]) {
    assert.deepEqual(Object.keys(v), ['on', 'status', 'goal', 'focus', 'topic', 'prefs', 'totals', 'month', 'objective', 'noticed', 'milestones', 'baseline', 'trend', 'changes', 'discovery', 'canAsk', 'objectives', 'recommend', 'last']);
    assert.deepEqual(Object.keys(v.prefs), ['minutes', 'cues', 'maxPerDay', 'moreThanOne', 'window', 'pauseUntil', 'tone']);
    assert.deepEqual(Object.keys(v.prefs.cues), ['work', 'drift', 'morning']);
    assert.deepEqual(Object.keys(v.totals), ['minutes', 'sessions', 'days']);
    assert.deepEqual(Object.keys(v.month), ['label', 'days']);
    for (const d of v.month.days) assert.deepEqual(Object.keys(d), ['day', 'inMonth', 'practice', 'change', 'minorChange', 'paused', 'upcoming', 'today', 'byObjective']);
    assert.deepEqual(Object.keys(v.objective), ['text', 'level', 'focus']);
    for (const n of v.noticed) assert.deepEqual(Object.keys(n), ['id', 'text', 'source', 'evidence', 'status', 'recurring']);
    for (const m of v.milestones) assert.deepEqual(Object.keys(m), ['text', 'day']);
    assert.deepEqual(Object.keys(v.baseline), ['first', 'latest']);
    assert.deepEqual(Object.keys(v.trend), ['show', 'why', 'metric', 'points', 'caption']);
    for (const c of v.changes) assert.deepEqual(Object.keys(c), ['id', 'day', 'kind', 'text', 'temp', 'until', 'active', 'major']);
    assert.deepEqual(Object.keys(v.discovery), ['tipsOff']);
    for (const a of v.canAsk) assert.deepEqual(Object.keys(a), ['id', 'title', 'examples']);
    for (const o of v.objectives) assert.deepEqual(Object.keys(o), ['id', 'kind', 'label', 'text', 'status', 'pausedUntil', 'primary', 'focusLabel', 'level', 'sessions', 'minutes', 'lastDay', 'lastTry', 'next']);
    assert.deepEqual(Object.keys(v.recommend), ['objective', 'label', 'line', 'why']);
    if (v.last) assert.deepEqual(Object.keys(v.last), ['day', 'audioSec', 'pieces', 'turns', 'fb', 'fbMs', 'fail']);
  }
  for (const day of Object.values(DAYS)) for (const x of day.sessions) assert.deepEqual(Object.keys(x).slice(-3), ['objectiveLabel', 'scenario', 'turns']);
  // v2: several objectives, one main, one paused, one removed; byObjective adds up to practice.
  assert.deepEqual(FULL.objectives.map((o) => o.status), ['active', 'active', 'paused', 'removed']);
  assert.equal(FULL.objectives.filter((o) => o.primary).length, 1);
  for (const d of FULL.month.days) assert.equal(Object.values(d.byObjective).reduce((a, b) => a + b, 0), d.practice, d.day);
  assert.equal(EMPTY.last, null);
  // What the full one has to carry for the page to be tried against it.
  const days = FULL.month.days;
  assert.ok(days.filter((d) => d.practice > 0).length >= 5, 'a month with practice days');
  assert.ok(days.filter((d) => d.paused).length >= 3, 'a pause across several days');
  assert.ok(days.some((d) => d.change) && days.some((d) => d.minorChange) && days.some((d) => d.upcoming));
  assert.equal(FULL.noticed.length, 3);
  assert.equal(FULL.trend.show, true);
  assert.equal(EMPTY.totals.sessions, 0);
});

// ---- the month grid -----------------------------------------------------------

test('the grid is weeks of seven, Monday first, December 1 2026 on a Tuesday', () => {
  const g = G.monthGrid(FULL.month, { today: TODAY });
  assert.equal(g.key, '2026-12');
  assert.equal(g.label, 'December 2026');
  assert.equal(g.weeks.length, 5);
  for (const w of g.weeks) assert.equal(w.length, 7);
  assert.equal(g.weeks[0][0].day, '2026-11-30');
  assert.equal(g.weeks[0][0].inMonth, false);
  assert.deepEqual(g.weeks[0][0].marks, [], 'a day outside the month carries no markers');
  assert.equal(g.weeks[0][1].day, '2026-12-01');
  assert.equal(G.weekdayIndex('2026-12-01'), 1);
  assert.equal(cellOf(g, TODAY).today, true);
});

test('a month list that does not start on a Monday is padded, never shifted', () => {
  const month = { label: 'December 2026', days: [{ day: '2026-12-01', inMonth: true, practice: 1, change: false, minorChange: false, paused: false, upcoming: false, today: false }] };
  const g = G.monthGrid(month, { today: TODAY });
  assert.equal(g.weeks.length, 1);
  assert.equal(g.weeks[0][0], null);
  assert.equal(g.weeks[0][1].day, '2026-12-01');
  assert.equal(g.weeks[0][6], null);
});

test('markers: practice, an important change, the pause bar, the hollow planned marker', () => {
  const g = G.monthGrid(FULL.month, { today: TODAY });
  assert.deepEqual(cellOf(g, '2026-12-01').marks, ['practice', 'change']);
  assert.deepEqual(cellOf(g, '2026-12-07').marks, ['practice', 'change']);
  assert.deepEqual(cellOf(g, '2026-12-09').marks, ['paused']);
  assert.deepEqual(cellOf(g, '2026-12-19').marks, ['upcoming']);
  assert.deepEqual(cellOf(g, '2026-12-05').marks, [], 'an empty day is just empty');
  // The bar runs across the paused days in the row: starts on the 8th, ends on the 11th.
  assert.equal(cellOf(g, '2026-12-08').pauseStart, true);
  assert.equal(cellOf(g, '2026-12-08').pauseEnd, false);
  assert.equal(cellOf(g, '2026-12-11').pauseEnd, true);
  const html = G.renderCalendar(g);
  assert.match(html, /class="g-cell m-change m-paused p-start"/);
  assert.equal((html.match(/g-mk upcoming/g) || []).length, 1);
  assert.equal((html.match(/g-mk practice/g) || []).length, 8);
});

test('a planned thing is never drawn as done', () => {
  // A day after today keeps only the hollow marker, whatever else the view says.
  const month = clone(FULL.month);
  const d = month.days.find((x) => x.day === '2026-12-19');
  Object.assign(d, { practice: 2, change: true, minorChange: true });
  const g = G.monthGrid(month, { today: TODAY, showChanges: true });
  assert.deepEqual(cellOf(g, '2026-12-19').marks, ['upcoming']);
  assert.equal(cellOf(g, '2026-12-19').future, true);
  assert.doesNotMatch(cellOf(g, '2026-12-19').label, /practice/);
  assert.match(cellOf(g, '2026-12-19').label, /something planned/);
  // The same rule straight on dayMarks, and today itself still counts as done.
  assert.deepEqual(G.dayMarks({ day: '2026-12-20', practice: 1, upcoming: true }, { today: TODAY }), ['upcoming']);
  assert.deepEqual(G.dayMarks({ day: TODAY, practice: 1, upcoming: true }, { today: TODAY }), ['practice', 'upcoming']);
  // Today comes from the month when the caller gives none.
  assert.equal(G.monthGrid(month).today, TODAY);
  // Planned items are listed under Upcoming only, never under Sessions.
  const p = G.dayPanel({ day: '2026-12-19', sessions: [{ id: 'x', exercise: 'Explain it' }], changes: [{ id: 'c', text: 'Something' }], upcoming: [{ kind: 'reassess_due', text: 'Your check-in' }] }, { today: TODAY });
  assert.deepEqual(p.sections.map((s) => s.id), ['upcoming']);
  assert.equal(p.future, true);
});

test('"Show changes" adds the small markers and takes them away again', () => {
  const off = G.monthGrid(FULL.month, { today: TODAY, showChanges: false });
  const on = G.monthGrid(FULL.month, { today: TODAY, showChanges: true });
  assert.deepEqual(cellOf(off, '2026-12-03').marks, ['practice']);
  assert.deepEqual(cellOf(on, '2026-12-03').marks, ['practice', 'minor']);
  assert.deepEqual(cellOf(on, '2026-12-14').marks, ['practice', 'minor']);
  assert.equal((G.renderCalendar(off).match(/g-mk minor/g) || []).length, 0);
  assert.equal((G.renderCalendar(on).match(/g-mk minor/g) || []).length, 2);
  // Important changes stay either way.
  assert.equal((G.renderCalendar(off).match(/g-mk change/g) || []).length, (G.renderCalendar(on).match(/g-mk change/g) || []).length);
  assert.doesNotMatch(G.legend(false), /Small change/);
  assert.match(G.legend(true), /Small change/);
  const again = G.monthGrid(FULL.month, { today: TODAY, showChanges: false });
  assert.deepEqual(cellOf(again, '2026-12-03').marks, ['practice']);
});

test('every day has a label a screen reader can read', () => {
  const g = G.monthGrid(FULL.month, { today: TODAY, showChanges: true });
  assert.equal(cellOf(g, '2026-12-03').label, 'Thursday, December 3: 2 practice sessions, a small change');
  assert.equal(cellOf(g, '2026-12-08').label, 'Tuesday, December 8: an important change, offers paused');
  assert.equal(cellOf(g, TODAY).label, 'Wednesday, December 16: today, 1 practice session');
  assert.equal(cellOf(g, '2026-12-05').label, 'Saturday, December 5: nothing recorded');
  const html = G.renderCalendar(g, '2026-12-03');
  assert.match(html, /role="grid" aria-label="December 2026"/);
  assert.match(html, /data-g-day="2026-12-03" aria-label="Thursday, December 3: 2 practice sessions, a small change" aria-pressed="true"/);
  assert.equal((html.match(/<button/g) || []).length, 31, 'one button per day of the month');
});

test('month keys step across the year', () => {
  assert.equal(G.monthKey(FULL.month), '2026-12');
  assert.equal(G.shiftMonth('2026-12', 1), '2027-01');
  assert.equal(G.shiftMonth('2026-01', -1), '2025-12');
  assert.equal(G.shiftMonth('nonsense', 1), null);
  assert.equal(G.parseDay('2026-02-30'), null);
  assert.equal(G.localDay(new Date(2026, 11, 7, 23, 59).getTime()), '2026-12-07');
});

// ---- press a day ---------------------------------------------------------------

test('a pressed day shows Sessions, then Changes, then Upcoming, each under its own heading', () => {
  const v = { day: '2026-12-16', upcoming: [{ kind: 'reassess_due', text: 'Check-in tomorrow' }], changes: [{ id: 'c9', kind: 'tone', text: 'Gentler tone' }], sessions: [{ id: 's9', exercise: 'Explain it', minutes: 3, plan: 3 }] };
  const p = G.dayPanel(v, { today: TODAY });
  assert.deepEqual(p.sections.map((s) => s.heading), ['Sessions', 'Changes', 'Upcoming']);
  const html = G.renderDayPanel(p);
  const at = (s) => html.indexOf('<h4>' + s + '</h4>');
  assert.ok(at('Sessions') > 0 && at('Sessions') < at('Changes') && at('Changes') < at('Upcoming'));
  assert.equal(p.title, 'Wednesday, December 16');
  // Only the headings with something under them.
  const one = G.dayPanel(DAYS['2026-12-03'], { today: TODAY });
  assert.deepEqual(one.sections.map((s) => s.id), ['sessions', 'changes']);
  const none = G.dayPanel({ day: '2026-12-05', sessions: [], changes: [], upcoming: [] }, { today: TODAY });
  assert.equal(none.sections.length, 0);
  assert.equal(none.emptyLine, 'No practice and no changes on this day.');
  assert.equal(G.dayPanel({ day: '2026-12-28' }, { today: TODAY }).emptyLine, 'Nothing planned for this day.');
  assert.match(G.renderDayPanel(G.dayPanel(DAYS['2026-12-10'], { today: TODAY })), /Offers were paused on this day\./);
});

test('a session row: Nūs’s read on AI feedback, measured numbers, a noisy round not measured', () => {
  const html = G.renderDayPanel(G.dayPanel(DAYS['2026-12-03'], { today: TODAY }));
  assert.match(html, /Explain it in one minute/);
  assert.match(html, /10:12 am · 3 minutes/);
  assert.match(html, /3:40 pm · 2 of 3 minutes, ended early/);
  assert.match(html, /<span class="g-tag read">Nūs’s read<\/span><p>You opened with your main point\.<\/p>/);
  assert.match(html, /“we help small shops price faster”/);
  assert.match(html, /231 words <span class="g-tag">measured<\/span>/);
  assert.doesNotMatch(html, /s spoken|Not measured, noisy room/);
  assert.match(html, /No feedback from your AI this time/);
  // Useful: answered on s3, asked on s4, chips only after "Not really".
  assert.match(html, /You said this was useful\./);
  assert.match(html, /data-g-useful="no" data-g-session="s4">Not really/);
  assert.doesNotMatch(html, /data-g-chip/);
  const open = G.renderDayPanel(G.dayPanel(DAYS['2026-12-03'], { today: TODAY }), { usefulOpen: 's4' });
  assert.equal((open.match(/data-g-chip=/g) || []).length, 6);
  assert.match(open, /data-g-chip="misheard" data-g-session="s4">Misheard me/);
  assert.match(html, /data-g-session-delete="s3"/);
});

test('a session with no credit is listed, says "not counted", can be deleted, and is never drawn as practice', () => {
  const v = DAYS['2026-12-05'];
  assert.equal(v.sessions[0].credit, 'none');
  const html = G.renderDayPanel(G.dayPanel(v, { today: TODAY }));
  assert.match(html, /<h4>Sessions<\/h4>/);
  assert.match(html, /11:02 am · planned 3 minutes, not counted/);
  assert.match(html, /Under 30 seconds were spoken, so this was not counted as practice\./);
  assert.match(html, /data-g-session-delete="s5">Delete/);
  assert.doesNotMatch(html, /Was this useful\?/, 'nothing to rate');
  assert.doesNotMatch(html, /g-tag read/, 'no feedback drawn for it');
  assert.match(G.renderDayPanel(G.dayPanel({ day: '2026-12-05', sessions: [Object.assign({}, v.sessions[0], { fail: 'mic' })] }, { today: TODAY })), /The microphone stopped/);
  // The calendar counts practice only (full or partial credit): the day stays empty.
  const g = G.monthGrid(FULL.month, { today: TODAY, showChanges: true });
  assert.deepEqual(cellOf(g, '2026-12-05').marks, []);
  assert.match(cellOf(g, '2026-12-05').label, /nothing recorded/);
});

// ---- the trend --------------------------------------------------------------------

test('the trend line: points by date, zero at the bottom, drawn only when show is true', () => {
  const c = G.trendChart(FULL.trend);
  assert.equal(c.points.length, 3);
  assert.ok(c.points[0].x < c.points[1].x && c.points[1].x < c.points[2].x);
  assert.ok(c.points[0].y < c.points[2].y, 'more pauses is drawn higher');
  assert.equal(c.points[0].x, c.pad);
  assert.equal(c.points[2].x, c.width - c.pad);
  assert.match(c.d, /^M16 [\d.]+ L[\d.]+ [\d.]+ L304 [\d.]+$/);
  assert.equal(c.label, 'Pauses per minute, measured: Dec 1, 6.2; Dec 7, 5.1; Dec 15, 4.4.');
  const html = G.renderTrend(FULL.trend);
  assert.match(html, /<svg class="g-chart" viewBox="0 0 320 120" role="img" aria-label="Pauses per minute, measured: Dec 1, 6\.2; Dec 7, 5\.1; Dec 15, 4\.4\.">/);
  assert.match(html, /A rough guide, not a score\./);
  assert.equal((html.match(/<path/g) || []).length, 1, 'one line');
  // show false: no chart, the caption still there.
  const hidden = G.renderTrend(Object.assign({}, FULL.trend, { show: false, caption: 'Your trend shows after three sessions.' }));
  assert.doesNotMatch(hidden, /<svg/);
  assert.match(hidden, /Your trend shows after three sessions\./);
  assert.equal(G.trendChart({ show: true, points: [{ day: '2026-12-01', value: 4 }] }), null);
  assert.match(G.renderTrend({ show: false }), /Your trend shows after three sessions\./);
});

// ---- states ---------------------------------------------------------------------

test('an empty state shows with no sessions, and says what comes and when', () => {
  assert.equal(G.pageState(EMPTY), 'on');
  const g = G.monthGrid(EMPTY.month);
  assert.equal(g.weeks.flat().filter((c) => c && c.marks.includes('practice')).length, 0);
  assert.match(G.renderStats(EMPTY.totals), /<b>0<\/b><span>sessions<\/span><small>your first is one press away<\/small>/);
  assert.match(G.renderTrend(EMPTY.trend), /^<p class="g-caption">Your trend shows after three sessions\.<\/p>$/);
  assert.match(G.renderRemembers(EMPTY), /Nothing noticed yet\./);
  assert.match(G.renderBaseline(EMPTY.baseline), /Your first session is your starting point/);
  assert.match(G.renderMilestones(EMPTY.milestones), /Your first one comes with your first session\./);
  assert.match(G.renderEntry(EMPTY), /Set up\. Your first session shows here\./);
  assert.match(G.renderChanges([], 'all'), /Nothing changed yet\./);
});

test('set-up when coaching is off and nothing is kept; history kept when it is switched off', () => {
  const off = Object.assign(clone(EMPTY), { on: false, changes: [] });
  assert.equal(G.pageState(off), 'setup');
  const setup = G.renderSetup(off);
  assert.ok(setup.includes(G.DATA_TEXT), 'the data text word for word');
  assert.equal(G.DATA_TEXT, 'Your voice is turned into text on this computer and the sound is not saved. The text of each round, with what you said you want to work on, goes to the AI service your Nūs uses (the built-in one, or your own key) for feedback; what they keep follows their rules, not ours. Nūs keeps your numbers, the feedback and one short quote from you, on this computer only. You can see and delete all of it in My Nūs.');
  assert.match(setup, /What can I change\?/);
  assert.match(setup, /id="g-setup-form"/);
  assert.match(G.renderEntry(off), /Set it up/);
  const kept = Object.assign(clone(FULL), { on: false });
  assert.equal(G.pageState(kept), 'off');
  assert.match(G.statusLine(kept), /Your history is kept here\./);
  assert.equal(G.pageState(Object.assign(clone(FULL), { status: 'off' })), 'blocked');
  assert.equal(G.pageState(Object.assign(clone(FULL), { status: 'unrecognised' })), 'blocked');
  assert.match(G.statusLine({ status: 'unrecognised' }), /left it exactly as it is/);
  assert.equal(G.statusLine(FULL), '');
  assert.match(G.renderEntry(FULL), /34 minutes over 9 sessions, on 8 days\./);
});

// ---- preferences, what Nūs remembers, changes -------------------------------------

test('current preferences: every setting editable, each cue its own switch', () => {
  const html = G.renderPrefs(FULL);
  for (const k of ['minutes', 'focus', 'tone', 'maxPerDay', 'topic', 'from', 'to', 'pauseUntil', 'moreThanOne']) assert.match(html, new RegExp('data-pref="' + k + '"'), k);
  assert.match(html, /<input type="checkbox" data-cue="work" checked>After a long stretch at the computer/);
  assert.match(html, /<input type="checkbox" data-cue="drift">When I drift to a feed/);
  assert.match(html, /<input type="checkbox" data-cue="morning" checked>In the morning/);
  assert.match(html, /<option value="5" selected>5 minutes<\/option>/);
  assert.match(html, /<option value="shorter" selected>Saying it shorter<\/option>/);
  assert.match(html, /<option value="gentle" selected>Gentle<\/option>/);
  assert.match(html, /value="my actual business"/);
  assert.doesNotMatch(html, /Resume now/);
  const paused = G.renderPrefs(Object.assign(clone(FULL), { prefs: Object.assign(clone(FULL.prefs), { pauseUntil: '2026-12-18' }) }));
  assert.match(paused, /Paused\. Offers come back on Friday, December 18\./);
  assert.match(paused, /data-g-resume/);
});

test('each control sends one plain patch', () => {
  const el = (dataset, extra) => Object.assign({ dataset, value: '', checked: false }, extra);
  const p = FULL.prefs;
  assert.deepEqual(G.prefPatch(el({ pref: 'minutes' }, { value: '3' }), p), { minutes: 3 });
  assert.deepEqual(G.prefPatch(el({ pref: 'maxPerDay' }, { value: '1' }), p), { maxPerDay: 1 });
  assert.deepEqual(G.prefPatch(el({ pref: 'tone' }, { value: 'direct' }), p), { tone: 'direct' });
  assert.deepEqual(G.prefPatch(el({ pref: 'focus' }, { value: 'story' }), p), { focus: 'story' });
  assert.deepEqual(G.prefPatch(el({ pref: 'topic' }, { value: '  ' }), p), { topic: null });
  assert.deepEqual(G.prefPatch(el({ pref: 'moreThanOne' }, { checked: true }), p), { moreThanOne: true });
  assert.deepEqual(G.prefPatch(el({ pref: 'pauseUntil' }, { value: '' }), p), { pauseUntil: null });
  assert.deepEqual(G.prefPatch(el({ cue: 'drift' }, { checked: true }), p), { cues: { work: true, drift: true, morning: true } });
  assert.deepEqual(G.prefPatch(el({ cue: 'work' }, { checked: false }), p), { cues: { work: false, drift: false, morning: true } });
  assert.deepEqual(G.prefPatch(el({ pref: 'from' }, { value: '16:00' }), p), { window: { from: '16:00', to: null } });
  assert.deepEqual(G.prefPatch(el({ pref: 'from' }, { value: '' }), Object.assign({}, p, { window: { from: '16:00', to: null } })), { window: null });
  assert.equal(G.prefPatch(el({}), p), null);
});

test('"What can I change?" lists what this version can do, with examples', () => {
  const html = G.renderAskList(FULL.canAsk);
  assert.equal((html.match(/<li>/g) || []).length, FULL.canAsk.length);
  assert.match(html, /<b>Pause practice<\/b><br><small class="muted">“No practice until Friday” or “Pause coaching this week”<\/small>/);
  assert.match(G.renderAskList([]), /Nothing to list/);
});

test('what Nūs remembers: each note with its source and the sessions behind it', () => {
  const rows = G.noticedRows(FULL.noticed);
  assert.deepEqual(rows.map((r) => r.source), ['Nūs’s read', 'From you', 'Measured']);
  assert.deepEqual(rows.map((r) => r.behind), ['3 sessions behind it, recurring', 'You told Nūs', '3 sessions behind it']);
  const html = G.renderRemembers(FULL);
  // v2: the objective cards hold what you work on, so the v1 goal row is gone.
  assert.doesNotMatch(html, /Your goal|data-g-goal-edit/);
  const v1 = G.renderRemembers(Object.assign(clone(FULL), { objectives: undefined }));
  assert.match(v1, /<b>Your goal<\/b><br>Explain my startup clearly in investor meetings/);
  assert.match(v1, /data-g-goal-edit/);
  assert.equal((html.match(/data-g-note-wrong=/g) || []).length, 2, 'not on what the person said');
  assert.equal((html.match(/data-g-note-delete=/g) || []).length, 3);
  // Corrected stays visible and says so; removed and evidence-free reads never show.
  const more = G.noticedRows([
    { id: 'a', text: 'Once', source: 'nus', evidence: 1, status: 'active', recurring: false },
    { id: 'b', text: 'Wrong', source: 'nus', evidence: 2, status: 'corrected', recurring: false },
    { id: 'c', text: 'Gone', source: 'nus', evidence: 2, status: 'removed', recurring: false },
    { id: 'd', text: 'Nothing behind it', source: 'nus', evidence: 0, status: 'active', recurring: false },
    { id: 'e', text: 'Old', source: 'nus', evidence: 2, status: 'stale', recurring: false },
  ]);
  assert.deepEqual(more.map((r) => r.id), ['a', 'b', 'e']);
  assert.equal(more[0].behind, 'Noticed once, in 1 session');
  assert.equal(more[1].canWrong, false);
  assert.match(more[1].state, /not right/);
  assert.match(more[2].state, /Not seen lately/);
});

test('development: objective, milestones, starting point beside the latest check-in', () => {
  assert.match(G.renderObjective(FULL.objective), /Say your main point in one sentence, then give one example\.<\/p><small class="muted">Saying it shorter · step 2 of 3/);
  const ms = G.renderMilestones(FULL.milestones);
  assert.match(ms, /First session<\/span><span>Dec 1/);
  const base = G.renderBaseline(FULL.baseline);
  assert.ok(base.indexOf('Starting point · Dec 1') < base.indexOf('Latest check-in · Dec 15'));
  assert.match(base, /142 words <span class="g-tag">measured<\/span>/);
  assert.match(base, /118 words <span class="g-tag">measured<\/span>/);
  assert.equal((base.match(/g-tag read/g) || []).length, 2);
  assert.match(G.renderBaseline({ first: FULL.baseline.first, latest: null }), /Nūs asks the same prompt again/);
});

test('the changes list: newest first, a filter, Change back on each line that can change back', () => {
  assert.deepEqual(G.filterChanges(FULL.changes, 'all').map((c) => c.id), ['c8', 'c6', 'c5', 'c7', 'c4', 'c3', 'c2', 'c1']);
  assert.deepEqual(G.filterChanges(FULL.changes, 'important').map((c) => c.id), ['c8', 'c5', 'c7', 'c4', 'c3', 'c1']);
  assert.deepEqual(G.filterChanges(FULL.changes, 'small').map((c) => c.id), ['c6', 'c2']);
  assert.deepEqual(G.filterChanges(FULL.changes, 'temporary').map((c) => c.id), ['c8', 'c4']);
  const html = G.renderChanges(FULL.changes, 'all');
  assert.deepEqual([...html.matchAll(/data-g-change-back="(\w+)"/g)].map((m) => m[1]), ['c6', 'c3', 'c2']);
  assert.doesNotMatch(html, /data-g-change-back="c4"/, 'a pause that already ended');
  assert.doesNotMatch(html, /data-g-change-back="c1"/, 'coaching on belongs to the switch');
  assert.doesNotMatch(html, /data-g-change-back="c5"/, 'back from a pause belongs to the pause box');
  assert.match(html, /Dec 8 · Pause · until Dec 12 · no longer in effect/);
  // Objective lines show, and the objective cards own them: no Change back.
  assert.match(html, /Added Storytelling<br><small class="muted">Dec 12 · Objective added<\/small>/);
  assert.match(html, /Interviews paused until Monday, December 21<br><small class="muted">Dec 15 · Objective paused · until Dec 21<\/small>/);
  for (const k of ['objective_added', 'objective_removed', 'objective_paused', 'objective_resumed', 'objective_primary', 'objective_edited']) {
    assert.equal(G.canChangeBack({ id: 'x', kind: k, active: true }), false, k);
    assert.ok(G.KIND[k], k + ' has a label');
  }
  assert.equal(G.canChangeBack({ id: 'x', kind: 'objective_met', active: true }), false);
  assert.match(G.renderChanges(FULL.changes.filter((c) => c.major), 'small'), /No changes of this kind\./);
});

test('starting a practice offers the four lengths with the usual one picked', () => {
  const html = G.renderPractice(FULL.prefs);
  assert.deepEqual([...html.matchAll(/data-g-start="(\d+)"/g)].map((m) => +m[1]), [1, 3, 5, 10]);
  assert.match(html, /data-g-start="5" class="primary"/);
  assert.match(html, /Start to finish, feedback included\./);
});

// ---- words --------------------------------------------------------------------------

test('no scores, no percentages, no streaks, no game words in what the page says', () => {
  const g = G.monthGrid(FULL.month, { today: TODAY, showChanges: true });
  const page = [G.renderStats(FULL.totals), G.renderPractice(FULL.prefs), G.renderCalendar(g), G.legend(true), G.renderPrefs(FULL), G.renderAskList(FULL.canAsk),
    G.renderObjective(FULL.objective), G.renderRemembers(FULL), G.renderMilestones(FULL.milestones), G.renderBaseline(FULL.baseline),
    G.renderTrend(Object.assign({}, FULL.trend, { caption: '' })), G.renderChanges(FULL.changes, 'all'), G.renderSetup(FULL), G.renderEntry(FULL),
    G.renderDayPanel(G.dayPanel(DAYS['2026-12-03'], { today: TODAY }), { usefulOpen: 's4' })].join('\n');
  assert.doesNotMatch(page, /%/);
  // The plan's own chart caption says "not a score"; nothing else names one.
  assert.doesNotMatch(page.replace(/not a score/g, ''), /\b(score|streak|XP|level|points)\b/i);
  assert.doesNotMatch(page, /—/, 'no em dashes');
  for (const f of ['growth.js', 'growth.css']) assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'home', f), 'utf8'), /—/, f);
});

test('every word from the view is escaped', () => {
  const bad = '<img src=x onerror=alert(1)>';
  const v = clone(FULL);
  v.goal = bad; v.noticed[0].text = bad; v.changes[0].text = bad; v.objective.text = bad; v.milestones[0].text = bad; v.canAsk[0].title = bad; v.topic = bad;
  const out = [G.renderRemembers(v), G.renderChanges(v.changes, 'all'), G.renderObjective(v.objective), G.renderMilestones(v.milestones), G.renderAskList(v.canAsk), G.renderPrefs(v),
    G.renderDayPanel(G.dayPanel({ day: '2026-12-03', sessions: [{ id: bad, exercise: bad, objective: bad, feedback: { source: 'ai', well: bad, evidence: bad, try: bad } }], changes: [{ id: 'q', text: bad }], upcoming: [] }, { today: TODAY }))].join('');
  assert.doesNotMatch(out, /<img/);
  assert.match(out, /&lt;img src=x onerror=alert\(1\)&gt;/);
});

// ---- Round 2: several objectives (INTERFACES-V2 section 8) ---------------------------

const cards = (html) => html.split('<li class="g-objc').slice(1);

test('a card per objective that is not removed, the main one first, with what it has done', () => {
  const html = G.renderObjectives(FULL, { today: TODAY });
  const c = cards(html);
  assert.equal(c.length, 3, 'the removed one has no card');
  assert.doesNotMatch(html, /Speak up in class/);
  assert.match(c[0], /^ is-main" data-g-obj="o1"><div class="g-objc-head"><h4>Pitching<\/h4><span class="g-badge main">Main objective<\/span>/);
  assert.match(c[0], /“Explain my startup clearly in investor meetings”/, 'the person’s own words under the kind');
  assert.match(c[0], /Focus: Saying it shorter · step 2 of 3/);
  assert.match(c[0], /Last practised Dec 15 · 7 sessions, 26 minutes/);
  assert.match(c[0], /Last thing to try: Stop after one example\./);
  assert.match(c[0], /Next: A customer who does not see the need/);
  assert.match(c[0], /data-g-practise="o1">Practise<\/button>/);
  assert.doesNotMatch(c[0], /data-g-obj-primary/, 'already the main one');
  for (const k of ['data-g-obj-pause="o1"', 'data-g-obj-edit="o1"', 'data-g-obj-remove="o1"']) assert.ok(c[0].includes(k), k);
  assert.match(c[1], /<h4>Storytelling<\/h4>/);
  assert.doesNotMatch(c[1], /“Storytelling”/, 'no words line when the words are the label');
  assert.match(c[1], /data-g-obj-primary="o2">Make main<\/button>/);
  assert.match(c[2], /<h4>Interviews<\/h4><span class="g-badge paused">Paused until Dec 21<\/span>/);
  assert.match(c[2], /Not practised yet/);
});

test('a paused objective offers Resume, never Practise', () => {
  const c = cards(G.renderObjectives(FULL, { today: TODAY }))[2];
  assert.match(c, /data-g-obj-resume="o3">Resume<\/button>/);
  assert.doesNotMatch(c, /data-g-practise|data-g-obj-pause=|data-g-obj-primary|Next:/);
  // Paused with no end date, and the suggestion never points at a paused one.
  const v = clone(FULL); v.objectives[2].pausedUntil = null;
  assert.match(G.renderObjectives(v), /<span class="g-badge paused">Paused<\/span>/);
  assert.equal(G.renderRecommend({ objective: 'o3', label: 'Interviews', line: 'x', why: 'y' }, FULL), '');
  // Every Practise in the whole list belongs to an active objective.
  const ids = [...G.renderObjectives(FULL).matchAll(/data-g-practise="(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual(ids, ['o1', 'o2']);
});

test('the edit and pause forms open on their own card only', () => {
  const edit = cards(G.renderObjectives(FULL, { edit: 'o2', today: TODAY }));
  assert.match(edit[1], /<form class="g-say g-objc-form" data-g-obj-edit-form="o2"><label for="g-obj-edit">In your own words<\/label>.*value="Storytelling"/);
  assert.doesNotMatch(edit[0] + edit[2], /<form/);
  const pause = cards(G.renderObjectives(FULL, { pause: 'o1', today: TODAY }));
  assert.match(pause[0], /data-g-obj-pause-form="o1">.*<input type="date" id="g-obj-until" min="2026-12-16">/);
  assert.match(pause[0], /leave empty to pause until you resume it/);
});

test('with no objectives left, the page says what to do; removing the last one is allowed', () => {
  const v = clone(FULL); v.objectives.forEach((o) => { o.status = 'removed'; });
  assert.match(G.renderObjectives(v), /Nothing to practise yet\. Add an objective below/);
  assert.match(G.renderAddObjective(v), /id="g-obj-add-form"/);
});

test('add an objective: the kinds not already there, or your own words', () => {
  const html = G.renderAddObjective(FULL);
  const kinds = [...html.matchAll(/<option value="(\w*)"/g)].map((m) => m[1]);
  assert.deepEqual(kinds, ['', 'public_speaking', 'conversation', 'ideas', 'professional', 'on_your_feet', 'custom', ''], 'pitching, storytelling and interviews are there; a removed custom one does not block');
  assert.ok(html.includes('<option value="custom">In my own words</option>'));
  assert.ok(html.includes('<option value="" disabled>Language practice (coming soon)</option></select>'), 'language practice is shown as not built yet, and cannot be picked');
  assert.match(html, /<option value="ideas">Explaining ideas<\/option>/);
  assert.equal(G.KINDS.length, 8);
  assert.deepEqual(G.addRequest('storytelling', ''), { ok: true, request: { kind: 'storytelling', text: null } });
  assert.deepEqual(G.addRequest('', '  Toasts at my sister’s wedding '), { ok: true, request: { kind: 'custom', text: 'Toasts at my sister’s wedding' } });
  assert.deepEqual(G.addRequest('pitching', 'Pitch to my landlord'), { ok: true, request: { kind: 'pitching', text: 'Pitch to my landlord' } });
  assert.equal(G.addRequest('', '').ok, false);
  assert.equal(G.addRequest('custom', ' ').ok, false);
  // Eight at once is the most.
  const v = clone(FULL); v.objectives = Array.from({ length: 8 }, (_, i) => ({ id: 'x' + i, kind: 'custom', label: 'L' + i, text: 'L' + i, status: i % 2 ? 'paused' : 'active' }));
  assert.match(G.renderAddObjective(v), /Eight objectives is the most at once\. Remove one to add another\./);
});

test('the suggestion: what, the scene, why, and a Start that names the objective', () => {
  const html = G.renderRecommend(FULL.recommend, FULL);
  assert.match(html, /<h3 class="g-rec-what">Pitching<\/h3><p>Pitching, with an investor who has heard ten pitches today<\/p>/);
  assert.match(html, /Why: Pitching is your main objective and you have not practised it today\./);
  assert.match(html, /data-g-rec-start="o1">Start<\/button>/);
  assert.equal(G.renderRecommend(null, FULL), '');
});

test('filter chips over the one calendar change what it draws', () => {
  const chips = G.renderObjectiveFilter(FULL, 'o2');
  assert.deepEqual([...chips.matchAll(/data-g-filter="(\w*)" aria-pressed="(\w+)">([^<]+)</g)].map((m) => m.slice(1).join(' ')),
    [' false All', 'o1 false Pitching', 'o2 true Storytelling', 'o3 false Interviews']);
  assert.equal(G.renderObjectiveFilter(EMPTY, null), '', 'one objective needs no filter');
  const all = G.monthGrid(FULL.month, { today: TODAY });
  const story = G.monthGrid(FULL.month, { today: TODAY, objective: 'o2' });
  const pitch = G.monthGrid(FULL.month, { today: TODAY, objective: 'o1' });
  const practised = (g) => g.weeks.flat().filter((c) => c && c.marks.includes('practice')).map((c) => c.day.slice(8));
  assert.deepEqual(practised(all), ['01', '02', '03', '04', '07', '14', '15', '16']);
  assert.deepEqual(practised(story), ['14', '16']);
  assert.deepEqual(practised(pitch), ['01', '02', '03', '04', '07', '15']);
  assert.match(cellOf(pitch, '2026-12-03').label, /2 practice sessions/);
  assert.doesNotMatch(cellOf(story, '2026-12-03').label, /practice/);
  // Changes, pauses and what is planned are for everything, whatever the filter.
  assert.ok(cellOf(story, '2026-12-08').marks.includes('paused'));
  assert.ok(cellOf(story, '2026-12-19').marks.includes('upcoming'));
});

test('the day list names each session’s objective and scene, and a removed objective as such', () => {
  const html = G.renderDayPanel(G.dayPanel(DAYS['2026-12-03'], { today: TODAY }));
  assert.match(html, /<p class="g-which">Pitching, with an investor who has heard ten pitches today<\/p>/);
  assert.match(html, /<p class="g-which">Pitching, with a customer who does not see the need<\/p>/);
  assert.match(html, /10:12 am · 3 minutes · 3 turns/);
  assert.match(html, /Aim this time: Say your main point in the first sentence\./);
  const gone = G.renderDayPanel(G.dayPanel(DAYS['2026-12-05'], { today: TODAY }));
  assert.match(gone, /<p class="g-which"><span class="muted">Removed objective<\/span><\/p>/);
  assert.doesNotMatch(gone, /\bturns?\b/, 'no turns, no turn count');
});

test('the last practice check, in plain numbers', () => {
  assert.equal(G.lastCheck(FULL.last), 'Heard 73 seconds in 10 pieces, 4 turns, feedback in 2.0 s.');
  assert.equal(G.lastCheck({ day: '2026-12-16', audioSec: 1, pieces: 1, turns: 1, fb: 'local', fbMs: null, fail: null }), 'Heard 1 second in 1 piece, 1 turn, feedback from the measures only.');
  assert.equal(G.lastCheck({ day: '2026-12-16', audioSec: 0, pieces: 0, turns: 0, fb: 'none', fbMs: null, fail: 'mic' }), 'Heard nothing, no feedback, the microphone stopped.');
  assert.equal(G.lastCheck(null), null);
  assert.equal(G.renderLast(EMPTY.last), '');
  assert.match(G.renderLast(FULL.last), /^<span class="card-label">Last practice check · Dec 16<\/span> Heard 73 seconds.*<span class="g-tag">measured<\/span>$/);
});

test('round 2 words: no scores, no game words, and escaped', () => {
  const page = [G.renderObjectives(FULL, { pause: 'o1' }), G.renderAddObjective(FULL), G.renderRecommend(FULL.recommend, FULL), G.renderObjectiveFilter(FULL, null), G.renderLast(FULL.last),
    G.renderChanges(FULL.changes, 'all'), G.renderDayPanel(G.dayPanel(DAYS['2026-12-03'], { today: TODAY }))].join('\n');
  assert.doesNotMatch(page, /%|—/);
  assert.doesNotMatch(page, /\b(score|streak|XP|level|points)\b/i);
  const bad = '<img src=x onerror=alert(1)>';
  const v = clone(FULL);
  Object.assign(v.objectives[0], { id: bad, label: bad, text: bad, focusLabel: bad, lastTry: bad, next: bad });
  const out = [G.renderObjectives(v, { edit: bad }), G.renderObjectiveFilter(v, null), G.renderRecommend({ objective: bad, label: bad, line: bad, why: bad }, v),
    G.renderDayPanel(G.dayPanel({ day: '2026-12-03', sessions: [{ id: 'q', objectiveLabel: bad, scenario: bad, feedback: {} }], changes: [], upcoming: [] }, { today: TODAY }))].join('');
  assert.doesNotMatch(out, /<img/);
});

test('the main objective card does not carry the class "primary": the page styles that one as a light button, hover included', () => {
  const fs = require('node:fs'), path = require('node:path');
  const home = path.join(__dirname, '..', 'home');
  const js = fs.readFileSync(path.join(home, 'growth.js'), 'utf8');
  const css = fs.readFileSync(path.join(home, 'growth.css'), 'utf8');
  assert.ok(js.includes("'<li class=\"g-objc' + (x.primary ? ' is-main' : '')"));
  assert.ok(css.includes('.g-objc.is-main { border-color: var(--accent); }'));
  assert.equal(css.includes('.g-objc.primary'), false);
});
