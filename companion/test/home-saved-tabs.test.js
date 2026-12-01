'use strict';
// The dashboard side of the diary, morning routines, watches and My list
// (0.1.41): the tabs in Saved, every channel in both the preload and main, and
// every value that reaches innerHTML goes through esc().
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '../..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
const html = read('companion/home/index.html');
const home = read('companion/home/home.js');
const preload = read('companion/home/preload.js');
const main = read('src/main-companion.js');

// The part of home.js this work added: the paint helpers above renderSaved().
const start = home.indexOf('// A time or date from the file');
const end = home.indexOf('async function renderSaved()');
const block = home.slice(start, end);

test('Saved has Diary and Watches tabs and views next to Routines', () => {
  for (const tab of ['routines', 'diary', 'watches']) {
    assert.match(html, new RegExp('<button data-saved="' + tab + '" role="tab">'), tab + ' tab');
    assert.match(html, new RegExp('id="saved-' + tab + '" class="saved-view"'), tab + ' view');
  }
  assert.match(html, /<input id="diary-on" type="checkbox">Keep a diary of what I ask<\/label>/);
  assert.match(html, /<button id="diary-clear" class="quiet">Delete all<\/button>/);
  assert.match(html, /Kept on this computer only\. It is never sent to us and never put in front of an AI\. When Nūs types for you, the words it typed are not kept\./);
  assert.match(html, /A watch reads a page you already have open\. It never signs in anywhere\. What it finds is kept on this computer, and goes to the AI only when you press Help me with this\./);
  assert.match(home, /else if\(saved==='diary'\) \{\s*paintDiary\(await api\.diaryPanel\(\)\);/);
  assert.match(home, /else if\(saved==='watches'\) \{\s*paintWatches\(await api\.watches\(\)\);/);
});

const CHANNELS = {
  'diary:panel': /diaryPanel: \(\) => invoke\('diary:panel'\)/,
  'diary:remove': /diaryRemove: id => invoke\('diary:remove', id\)/,
  'diary:clear': /diaryClear: \(\) => invoke\('diary:clear'\)/,
  'diary:set': /diarySet: on => invoke\('diary:set', on\)/,
  'watches:list': /watches: \(\) => invoke\('watches:list'\)/,
  'watches:remove': /removeWatch: id => invoke\('watches:remove', id\)/,
  'routines:update': /updateRoutine: \(at, patch\) => invoke\('routines:update', at, patch\)/,
};

test('every new channel is in the preload and has a main handler', () => {
  for (const [ch, re] of Object.entries(CHANNELS)) {
    assert.match(preload, re, 'preload ' + ch);
    assert.match(main, new RegExp("handle\\('home:" + ch.replace(':', '\\:') + "',"), 'main ' + ch);
  }
});

test('main validates every argument and keeps the routines file whole', () => {
  assert.match(main, /handle\('home:routines:delete', savedAt => routines\.remove\(routinesFile, String\(savedAt \|\| ''\)\.slice\(0, 40\)\)\)/);
  assert.doesNotMatch(main, /JSON\.stringify\(\{ routines: rows \}/, 'the old rewrite dropped the declined list');
  assert.match(main, /handle\('home:diary:remove', id => companion\.diaryRemove\(String\(id \|\| ''\)\.slice\(0, 80\)\)\)/);
  assert.match(main, /handle\('home:diary:set', on => companion\.diarySetOn\(on === true\)\)/);
  assert.match(main, /handle\('home:diary:clear', \(\) => companion\.diaryClear\(\)\)/);
  assert.match(main, /handle\('home:watches:remove', id => companion\.watchRemove\(String\(id \|\| ''\)\.slice\(0, 80\)\)\)/);
  assert.match(main, /if \(src\.when === 'morning' \|\| src\.when === null\) patch\.when = src\.when;/);
  assert.match(main, /patch\.auto = src\.auto === true/);
  assert.match(main, /patch\.name = src\.name\.trim\(\)\.slice\(0, 40\)/);
});

// Run the paint helpers against a tiny page and hostile values.
function page() {
  const els = {};
  const el = () => ({ innerHTML: '', checked: false, disabled: false, hidden: false });
  const $ = (s) => (els[s] = els[s] || el());
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const ctx = vm.createContext({ $, esc, Map, Array, String, Date, isNaN });
  vm.runInContext(block + ';this.paintRoutines=paintRoutines;this.paintDiary=paintDiary;this.paintWatches=paintWatches;this.runPhrase=runPhrase;this.paintList=paintList;this.paintListPreview=paintListPreview;this.fullDay=fullDay;', ctx);
  return { ctx, $ };
}
const EVIL = '<img src=x onerror=alert(1)>"\'&';

test('no value reaches innerHTML unescaped', () => {
  const { ctx, $ } = page();
  ctx.paintRoutines([{ name: EVIL, savedAt: EVIL, when: 'morning', auto: true, learned: true, steps: [{ intent: 'open_app', label: EVIL }] }]);
  ctx.paintDiary({ on: true, count: 1, rows: [{ id: EVIL, at: 1, day: EVIL, when: EVIL, kind: 'found', app: EVIL, text: EVIL }] });
  ctx.paintWatches([{ id: EVIL, words: [EVIL], whereWords: EVIL, describe: EVIL, createdAt: 1, lastAt: 2, found: [{ at: 3, text: EVIL, word: EVIL }] }]);
  ctx.paintList({ on: true, open: 1, done: 1, sources: [{ id: EVIL, label: EVIL, kind: EVIL, enabled: true, tasks: [
    { id: EVIL, label: EVIL, due: EVIL, done: false, revisedByUser: true, when: EVIL, note: EVIL },
    { id: EVIL, label: EVIL, due: null, done: true, revisedByUser: false, when: EVIL, note: EVIL },
  ] }] });
  ctx.paintListPreview([{ key: EVIL, line: EVIL, label: EVIL, due: EVIL, dueWords: EVIL, needsConfirm: true }], true);
  for (const id of ['#saved-routines', '#diary-list', '#watch-list', '#list-sources', '#list-preview']) {
    const out = $(id).innerHTML;
    assert.ok(out.length > 0, id);
    assert.doesNotMatch(out, /<img/, id);
    assert.ok(!out.includes('"\'&'), id + ' carries the raw quotes');
  }
  // Statically: inside the new helpers, a row value is only ever joined in
  // through esc() (a field used only as a true/false test is fine).
  assert.doesNotMatch(block, /'\+\(?(r|w|f|d|p|c|s|t)\.[a-z]+(\|\|[^)]*\))?\)?\+'/i, 'a raw row value in an HTML string');
});

test('routines: morning badge, the auto switch only when morning, rename, delete, the run phrase', () => {
  const { ctx, $ } = page();
  ctx.paintRoutines([
    { name: 'Morning routine', savedAt: 'a', when: 'morning', auto: false, steps: [{ intent: 'open_app', label: 'Open Gmail' }] },
    { name: 'Study routine', savedAt: 'b', steps: [{ intent: 'open_site', label: 'Open Canvas' }] },
  ]);
  const out = $('#saved-routines').innerHTML;
  assert.equal((out.match(/>Morning<\/span>/g) || []).length, 1);
  assert.equal((out.match(/Offer this at the start of my day/g) || []).length, 2);
  assert.equal((out.match(/Start it without asking/g) || []).length, 1);
  assert.match(out, /Started by itself, it only opens apps and sites\./);
  assert.match(out, /data-rename-routine="a"/);
  assert.match(out, /data-delete-routine="b"/);
  assert.match(out, /Say “do my morning routine” to run it\./);
  assert.equal(ctx.runPhrase('Gym routine routine'), 'do my gym routine');
  assert.equal(ctx.runPhrase('Morning setup'), 'do my morning setup');
  ctx.paintRoutines([]);
  assert.match($('#saved-routines').innerHTML, /Do a few things by voice, then say: remember how I did that\./);
});

test('diary: grouped by day, Delete on each line, the switch and Delete all follow the panel', () => {
  const { ctx, $ } = page();
  ctx.paintDiary({ on: true, count: 3, rows: [
    { id: '1', at: Date.now(), day: '2026-11-27', when: 'Earlier today', kind: 'ask', app: 'Chrome', text: 'what is due this week' },
    { id: '2', at: Date.now(), day: '2026-11-27', when: 'Earlier today', kind: 'action', app: '', text: 'opened Spotify' },
    { id: '3', at: Date.now(), day: '2026-11-26', when: 'Yesterday', kind: 'routine', app: '', text: 'ran Morning routine' },
  ] });
  const out = $('#diary-list').innerHTML;
  assert.equal((out.match(/class="card-label"/g) || []).length, 2);
  assert.ok(out.indexOf('Earlier today') < out.indexOf('Yesterday'));
  assert.equal((out.match(/data-diary-remove=/g) || []).length, 3);
  assert.match(out, /Chrome/);
  assert.equal($('#diary-on').checked, true);
  assert.equal($('#diary-clear').disabled, false);
  ctx.paintDiary({ on: true, count: 0, rows: [] });
  assert.match($('#diary-list').innerHTML, /Nothing yet\. What you ask Nūs shows up here, so it can pick up where you left off\./);
  assert.equal($('#diary-clear').disabled, true);
  ctx.paintDiary({ on: false, count: 0, rows: [] });
  assert.equal($('#diary-on').checked, false);
  assert.match(home, /if\(!confirm\('Delete the whole diary\?/, 'Delete all asks once');
});

test('watches: what and where, last checked, finds newest first, Remove, the empty how-to', () => {
  const { ctx, $ } = page();
  ctx.paintWatches([{ id: 'w1', words: ['OA'], whereWords: 'Gmail', describe: 'OA in Gmail', createdAt: 1, lastAt: null, found: [
    { at: '2026-11-20T10:00:00Z', text: 'older find', word: 'OA' },
    { at: '2026-11-26T10:00:00Z', text: 'newer find', word: 'OA' },
  ] }]);
  const out = $('#watch-list').innerHTML;
  assert.match(out, /OA in Gmail/);
  assert.match(out, /Not checked yet/);
  assert.ok(out.indexOf('newer find') < out.indexOf('older find'));
  assert.match(out, /data-remove-watch="w1"/);
  ctx.paintWatches([]);
  const empty = $('#watch-list').innerHTML;
  assert.match(empty, /Watch my Gmail for OA or online assessment/);
  assert.match(empty, /Tell me when anything mentions internship/);
});

// ---- My list ----------------------------------------------------------------

test('Saved has a My list tab, first among the new tabs, with its view and fixed words', () => {
  assert.match(html, /<button data-saved="list" role="tab">My list<\/button>/);
  assert.match(html, /id="saved-list" class="saved-view"/);
  const at = (tab) => html.indexOf('data-saved="' + tab + '"');
  assert.ok(at('list') > 0 && at('list') < at('routines') && at('routines') < at('diary') && at('diary') < at('watches'), 'tab order');
  assert.match(html, /<input id="list-on" type="checkbox">Use my list<\/label>/);
  assert.match(html, /<button id="morning-setup">Set up my morning<\/button>/);
  assert.match(html, /<p id="morning-setup-note" class="muted" role="status" hidden>Look at the Knot\./);
  assert.match(html, /<label for="list-paste">Paste a to-do list or a few lines from your notes\.<\/label><textarea id="list-paste" rows="4" maxlength="8000"><\/textarea>/);
  assert.match(html, /<button id="list-find" type="submit">Find tasks<\/button>/);
  assert.match(html, /Kept on this computer only\. Nothing here is sent anywhere or shown to an AI\./);
  assert.match(home, /else if\(saved==='list'\) \{\s*showList\(await api\.listPanel\(\)\);/);
});

const LIST_CHANNELS = {
  'list:panel': /listPanel: \(\) => invoke\('list:panel'\)/,
  'list:preview': /listPreview: text => invoke\('list:preview', text\)/,
  'list:add': /listAdd: \(label, picks\) => invoke\('list:add', label, picks\)/,
  'list:done': /listDone: id => invoke\('list:done', id\)/,
  'list:move': /listMove: \(id, due\) => invoke\('list:move', id, due\)/,
  'list:forget-task': /listForgetTask: id => invoke\('list:forget-task', id\)/,
  'list:forget-source': /listForgetSource: id => invoke\('list:forget-source', id\)/,
  'list:source': /listSource: \(id, on\) => invoke\('list:source', id, on\)/,
  'list:set': /listSet: on => invoke\('list:set', on\)/,
  'morning:setup': /morningSetup: \(\) => invoke\('morning:setup'\)/,
};

test('every My list channel is in the preload and has a main handler', () => {
  for (const [ch, re] of Object.entries(LIST_CHANNELS)) {
    assert.match(preload, re, 'preload ' + ch);
    assert.ok(main.includes("handle('home:" + ch + "',"), 'main ' + ch);
  }
});

test('main validates every My list argument', () => {
  assert.ok(main.includes("const listId = v => String(v || '').slice(0, 80);"));
  assert.ok(main.includes("if (typeof v !== 'string' || !/^\\d{4}-\\d{2}-\\d{2}$/.test(v)) throw new Error("), 'a date is a calendar day or nothing');
  assert.ok(main.includes("handle('home:list:panel', () => companion.listPanel());"));
  assert.ok(main.includes("handle('home:list:preview', text => companion.listPreview(String(text || '').slice(0, 8000)));"));
  assert.ok(main.includes("handle('home:list:done', id => companion.listDone(listId(id)));"));
  assert.ok(main.includes("handle('home:list:move', (id, due) => companion.listMove(listId(id), listDue(due)));"));
  assert.ok(main.includes("handle('home:list:forget-task', id => companion.listForgetTask(listId(id)));"));
  assert.ok(main.includes("handle('home:list:forget-source', id => companion.listForgetSource(listId(id)));"));
  assert.ok(main.includes("handle('home:list:source', (id, on) => companion.listSourceOn(listId(id), on === true));"));
  assert.ok(main.includes("handle('home:list:set', on => companion.listSetOn(on === true));"));
  assert.ok(main.includes("handle('home:morning:setup', () => companion.morningSetup());"));

  // Run the handlers as written, with a stand-in for the companion.
  const from = main.indexOf('const listId = v =>');
  const to = main.indexOf('// The morning set-up starts beside the Knot');
  assert.ok(from > 0 && to > from);
  const handlers = {}, calls = [], moves = [];
  const ctx = vm.createContext({
    String, Array, Error,
    handle: (ch, fn) => { handlers[ch] = fn; },
    companion: {
      listPanel: () => 'panel', listPreview: (t) => t,
      listAddPasted: (label, picks) => { calls.push({ label, picks }); return 'panel'; },
      listMove: (id, due) => { moves.push([id, due]); return 'panel'; },
      listDone: (id) => id, listForgetTask: (id) => id, listForgetSource: (id) => id,
      listSourceOn: (id, on) => [id, on], listSetOn: (on) => on,
    },
  });
  vm.runInContext(main.slice(from, to), ctx);
  const add = handlers['home:list:add'];
  const many = Array.from({ length: 60 }, (_, i) => ({ key: 'k' + i, label: 'task ' + i, due: null }));
  add('x'.repeat(200), many);
  assert.equal(calls[0].label.length, 60);
  assert.equal(calls[0].picks.length, 40);
  add('', [
    { key: 'a'.repeat(200), label: ' read chapter 4 ', due: '2026-12-04', done: true, extra: 'x' },
    null, 'text', 7, ['k', 'l'], { key: '', label: 'no key' }, { key: 'k', label: '   ' },
    { key: 'b', label: 'no date', due: '' },
  ]);
  assert.equal(calls[1].label, 'Pasted list');
  assert.equal(JSON.stringify(calls[1].picks), JSON.stringify([
    { key: 'a'.repeat(80), label: 'read chapter 4', due: '2026-12-04' },
    { key: 'b', label: 'no date', due: null },
  ]), 'only key, label and due are kept');
  for (const bad of ['Friday', '2026-12-4', '12/04/2026', '2026-12-04T00:00', 20261204, {}, true]) {
    assert.throws(() => add('x', [{ key: 'k', label: 'l', due: bad }]), /That date is not one I can read\./, String(bad));
    assert.throws(() => handlers['home:list:move']('t1', bad), /That date is not one I can read\./, String(bad));
  }
  assert.equal(calls.length, 2, 'a bad date saves nothing');
  add('x', 'not a list');
  assert.equal(JSON.stringify(calls[2].picks), '[]');
  assert.equal(handlers['home:list:preview']('y'.repeat(9000)).length, 8000);
  handlers['home:list:move']('t'.repeat(200), '2026-12-04');
  handlers['home:list:move']('t1', null);
  handlers['home:list:move']('t1', '');
  assert.equal(JSON.stringify(moves), JSON.stringify([['t'.repeat(80), '2026-12-04'], ['t1', null], ['t1', null]]));
  assert.equal(JSON.stringify(handlers['home:list:source']({}, 'yes')), JSON.stringify(['[object Object]', false]));
  assert.equal(handlers['home:list:set'](1), false, 'only true switches it on');
  assert.equal(handlers['home:list:set'](true), true);
  assert.equal(handlers['home:list:done']('d'.repeat(200)).length, 80);
});

test('paste preview: a row per line, the exact line under it, an unsure date written out and unticked', () => {
  const { ctx, $ } = page();
  const y = new Date().getFullYear();
  const day = y + '-12-04';
  const words = new Date(y, 11, 4).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  assert.equal(ctx.fullDay(day), words);
  assert.equal(ctx.fullDay('2026-12-04'), new Date(2026, 11, 4).getFullYear() === y ? 'Friday, December 4' : 'Friday, December 4, 2026');
  assert.equal(ctx.fullDay((y + 2) + '-12-04'), new Date(y + 2, 11, 4).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }), 'another year says its year');
  assert.equal(ctx.fullDay(y + '-02-31'), '', 'a day that does not exist has no words');
  assert.equal(ctx.fullDay('Friday'), '');
  ctx.paintListPreview([
    { key: 'k1', line: 'Dec 1: submit DB lab', label: 'submit DB lab', due: y + '-12-01', dueWords: 'Dec 1', needsConfirm: false },
    { key: 'k2', line: '- calc exam Friday', label: 'calc exam', due: day, dueWords: 'Friday', needsConfirm: true },
    { key: 'k3', line: 'buy graph paper', label: 'buy graph paper', due: null, dueWords: null, needsConfirm: false },
    { key: 'k4', line: 'essay Dec 1 or Dec 4', label: 'essay or', due: null, dueWords: 'Dec 1 / Dec 4', needsConfirm: true },
  ], true);
  const out = $('#list-preview').innerHTML;
  assert.equal($('#list-preview').hidden, false);
  const rows = out.split('<div class="list-cand" ').slice(1);
  assert.equal(rows.length, 4);
  assert.match(rows[0], /data-cand-pick aria-label="Add this task" checked>/);
  assert.match(rows[0], /<input type="text" data-cand-label maxlength="200" aria-label="Task" value="submit DB lab">/);
  assert.ok(rows[0].includes('<input type="date" data-cand-due aria-label="Due date" value="' + y + '-12-01">'));
  assert.match(rows[0], /<small class="muted list-line">Dec 1: submit DB lab<\/small>/);
  assert.doesNotMatch(rows[0], /Check this date/);
  assert.doesNotMatch(rows[1], / checked>/, 'an unsure date starts unticked');
  assert.ok(rows[1].includes('<strong>Check this date</strong><span data-cand-full>' + words + '</span>'));
  assert.match(rows[2], /data-cand-due aria-label="Due date" value="">/, 'no date, an empty box');
  assert.match(rows[2], / checked>/);
  assert.doesNotMatch(rows[3], / checked>/);
  assert.match(rows[3], /Check this date<\/strong><span data-cand-full>You wrote Dec 1 \/ Dec 4\. Pick the day it is due, or leave the date empty\./);
  assert.match(out, /<input id="list-source-name" type="text" maxlength="60" value="Pasted list"><button type="submit" class="primary">Add to my list<\/button>/);
  // The page keeps the keys: none is written into the boxes.
  assert.doesNotMatch(out, /k1|k2|k3|k4/);
  ctx.paintListPreview([], true);
  assert.equal($('#list-preview').innerHTML, '<p class="empty list-empty">I did not find a task in that. Type one line the way you would write it on a to-do list.</p>');
  assert.equal($('#list-preview').hidden, false);
  ctx.paintListPreview([], false);
  assert.equal($('#list-preview').innerHTML, '');
  assert.equal($('#list-preview').hidden, true);
});

test('my list: by source, each item with its date, Done and Forget, done ones folded, off means read and forget only', () => {
  const { ctx, $ } = page();
  const panel = (on, enabled) => ({ on, open: 2, done: 1, sources: [
    { id: 's1', label: 'DB lab checklist', kind: 'pasted', enabled, tasks: [
      { id: 't1', label: 'Submit joins lab', due: '2026-12-04', done: false, revisedByUser: true, when: 'Due Dec 4', note: 'Date updated by you' },
      { id: 't2', label: 'buy graph paper', due: null, done: false, revisedByUser: false, when: 'No date', note: '' },
      { id: 't3', label: 'email partner', due: null, done: true, revisedByUser: false, when: 'Done', note: '' },
    ] },
    { id: 's2', label: 'Typed', kind: 'typed', enabled: true, tasks: [] },
  ] });
  ctx.paintList(panel(true, true));
  let out = $('#list-sources').innerHTML;
  assert.equal($('#list-on').checked, true);
  assert.equal($('#list-off-note').hidden, true);
  assert.equal($('#list-find').disabled, false);
  assert.equal((out.match(/<article class="card glass list-source"/g) || []).length, 2);
  assert.match(out, /<h3>DB lab checklist<\/h3><button data-source-forget="s1">Forget this source<\/button>/);
  assert.match(out, /<input type="checkbox" data-source-on="s1" checked>Use this source<\/label>/);
  assert.match(out, /<p>Submit joins lab<br><small class="muted">Due Dec 4 · Date updated by you<\/small><\/p>/);
  assert.match(out, /<input type="date" data-task-due="t1" data-was="2026-12-04" aria-label="Due date" value="2026-12-04"><button data-task-done="t1">Done<\/button><button data-task-forget="t1" class="quiet">Forget<\/button>/);
  assert.match(out, /<small class="muted">No date<\/small>/);
  assert.match(out, /data-task-due="t2" data-was="" aria-label="Due date" value="">/);
  // The done item sits in a folded group, with Forget and nothing to change.
  const folded = out.slice(out.indexOf('<details class="list-done" data-done-of="s1">'), out.indexOf('</details>'));
  assert.match(folded, /<summary>Done \(1\)<\/summary>/);
  assert.match(folded, /email partner/);
  assert.match(folded, /data-task-forget="t3"/);
  assert.doesNotMatch(folded, /data-task-due|data-task-done/);
  assert.doesNotMatch(out, /<details[^>]* open/);
  assert.match(out, /<h3>Typed<\/h3>[\s\S]*<p class="muted">Nothing open here\.<\/p>/);

  // A source switched off: still readable and forgettable, not changeable.
  ctx.paintList(panel(true, false));
  out = $('#list-sources').innerHTML;
  assert.match(out, /<article class="card glass list-source off" data-source="s1">/);
  assert.match(out, /<input type="checkbox" data-source-on="s1">Use this source/);
  assert.match(out, /data-task-due="t1"[^>]* disabled><button data-task-done="t1" disabled>Done/);
  assert.match(out, /<button data-task-forget="t1" class="quiet">Forget/);

  // The whole list off: the switch, the note, and nothing can be added.
  ctx.paintList(panel(false, true));
  out = $('#list-sources').innerHTML;
  assert.equal($('#list-on').checked, false);
  assert.equal($('#list-off-note').hidden, false);
  assert.equal($('#list-find').disabled, true);
  assert.match(out, /data-task-done="t1" disabled>/);
  assert.match(out, /data-source-forget="s1"/);

  ctx.paintList({ on: true, open: 0, done: 0, sources: [] });
  assert.equal($('#list-sources').innerHTML, '<p class="empty">Nothing yet. Paste a list above, or tell the Knot: add send the report by Friday to my list.</p>');
  ctx.paintList(null);
  assert.equal($('#list-on').checked, false);
});

test('my list wiring: each control calls its channel, forgetting a source asks once, errors use the page notice', () => {
  const from = home.indexOf('  // My list.\n');
  const to = home.indexOf('  // What Nūs knows: add, forget one');
  assert.ok(from > 0 && to > from);
  const wiring = home.slice(from, to);
  for (const call of ['api.listSet(on)', 'api.morningSetup()', 'api.listPreview(text)', "api.listAdd($('#list-source-name').value,picks)", 'api.listMove(input.dataset.taskDue,due)', 'api.listSource(s.dataset.sourceOn,s.checked)', 'api.listDone(done.dataset.taskDone)', 'api.listForgetTask(forget.dataset.taskForget)', 'api.listForgetSource(id)']) {
    assert.ok(wiring.includes(call), call);
  }
  assert.equal((wiring.match(/confirm\(/g) || []).length, 1, 'only forgetting a source asks');
  assert.ok(wiring.includes("if(!confirm('Forget \"'+(row.label||'this source')+'\" and its '"));
  assert.doesNotMatch(wiring, /alert\(/);
  assert.doesNotMatch(wiring, /innerHTML/, 'the wiring only paints through the helpers');
  // Only ticked rows are sent, with the key the page kept for that row.
  assert.ok(wiring.includes("if(!c||!row.querySelector('[data-cand-pick]').checked)continue;"));
  assert.ok(wiring.includes('picks.push({key:c.key,label,due:due.value||null});'));
  // Every call goes through run(), which shows a thrown message on the row or in the notice.
  const calls = (wiring.match(/await api\.[A-Za-z]+\(/g) || []).length;
  assert.equal(calls, 9);
  assert.equal((wiring.match(/run\(async\(\)=>/g) || []).length, calls);
  assert.ok(wiring.includes("$('#morning-setup-note').hidden=false"));
});

test('routines: a note step and a list step read as words, and the auto line stays true', () => {
  const { ctx, $ } = page();
  ctx.paintRoutines([{ name: 'Morning routine', savedAt: 'a', when: 'morning', auto: true, steps: [
    { intent: 'open_site', url: 'https://mail.google.com', label: 'Open Gmail' },
    { intent: 'write_fresh', text: 'Good morning.', label: "Write 'Good morning.' in a fresh Notepad document" },
    { intent: 'show_list', where: 'notepad', label: "Add today's list there" },
  ] }]);
  let out = $('#saved-routines').innerHTML;
  assert.match(out, /<li>Write &#39;Good morning\.&#39; in a fresh Notepad document<\/li><li>Add today&#39;s list there<\/li>/);
  assert.match(out, /Started by itself, it opens apps and sites, writes only in a fresh Notepad document, and shows your list\./);
  assert.doesNotMatch(out, /it only opens apps and sites/);
  // A step saved without its own words never shows its code name.
  ctx.paintRoutines([{ name: 'Morning routine', savedAt: 'a', steps: [{ intent: 'write_fresh', text: 'x' }, { intent: 'show_list', where: 'notepad' }, { intent: 'show_list', where: 'nus' }, { intent: 'close_tab' }] }]);
  out = $('#saved-routines').innerHTML;
  assert.match(out, /<li>Write your note in a fresh Notepad document<\/li><li>Add your list to that note<\/li><li>Show your list<\/li><li>close tab<\/li>/);
  assert.doesNotMatch(out, /write fresh|show list|write_fresh|show_list/);
});

test('no em dashes in the new words', () => {
  const css = read('companion/home/home.css');
  for (const s of [
    block,
    html.slice(html.indexOf('id="saved-list"'), html.indexOf('id="saved-notes"')),
    home.slice(home.indexOf('  // My list.\n'), home.indexOf('  // What Nūs knows: add, forget one')),
    main.slice(main.indexOf('// My list: the tasks the person confirmed'), main.indexOf("handle('home:notes:list'")),
    css.slice(css.indexOf('/* Saved, My list')),
    preload,
  ]) { assert.ok(s.length > 0); assert.doesNotMatch(s, /—/); }
});
