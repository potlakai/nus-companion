'use strict';
// My growth (0.1.43): the page wired to the dashboard. Every call in section 7 of
// the design notes is in the preload, the page is a view reached
// from My Nūs, and each press on it sends the call it names, against the fixture.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../home/growth.js');

const home = (f) => fs.readFileSync(path.join(__dirname, '..', 'home', f), 'utf8');
const fixture = (f) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', f), 'utf8'));
const FULL = fixture('growth-view.json'), EMPTY = fixture('growth-view-empty.json'), DAYS = fixture('growth-day.json');
const html = home('index.html'), js = home('home.js'), preload = home('preload.js'), page = home('growth.js');

// ---- static wiring ------------------------------------------------------------

const CALLS = {
  'growth:view': /growthView: q => invoke\('growth:view', q\)/,
  'growth:day': /growthDay: day => invoke\('growth:day', day\)/,
  'growth:setup': /growthSetup: p => invoke\('growth:setup', p\)/,
  'growth:prefs:set': /growthPrefsSet: patch => invoke\('growth:prefs:set', patch\)/,
  'growth:say': /growthSay: text => invoke\('growth:say', text\)/,
  'growth:start': /growthStart: p => invoke\('growth:start', p\)/,
  'growth:note:wrong': /growthNoteWrong: id => invoke\('growth:note:wrong', id\)/,
  'growth:note:delete': /growthNoteDelete: id => invoke\('growth:note:delete', id\)/,
  'growth:session:delete': /growthSessionDelete: id => invoke\('growth:session:delete', id\)/,
  'growth:change:back': /growthChangeBack: id => invoke\('growth:change:back', id\)/,
  'growth:export': /growthExport: \(\) => invoke\('growth:export'\)/,
  'growth:reset': /growthReset: \(\) => invoke\('growth:reset'\)/,
  'growth:delete-all': /growthDeleteAll: \(\) => invoke\('growth:delete-all'\)/,
  'growth:set': /growthSet: on => invoke\('growth:set', on\)/,
  'growth:ask-list': /growthAskList: \(\) => invoke\('growth:ask-list'\)/,
  'growth:tips': /growthTips: on => invoke\('growth:tips', on\)/,
  'growth:objective:add': /growthObjectiveAdd: p => invoke\('growth:objective:add', p\)/,
  'growth:objective:edit': /growthObjectiveEdit: p => invoke\('growth:objective:edit', p\)/,
  'growth:objective:primary': /growthObjectivePrimary: id => invoke\('growth:objective:primary', id\)/,
  'growth:objective:pause': /growthObjectivePause: p => invoke\('growth:objective:pause', p\)/,
  'growth:objective:resume': /growthObjectiveResume: id => invoke\('growth:objective:resume', id\)/,
  'growth:objective:remove': /growthObjectiveRemove: id => invoke\('growth:objective:remove', id\)/,
  'growth:recommend': /growthRecommend: \(\) => invoke\('growth:recommend'\)/,
  'growth:useful': /growthUseful: \(id, answer, chip\) => invoke\('growth:useful', id, answer, chip\)/,
};

test('every call in section 7 and INTERFACES-V2 section 8 is in the preload, and home:growth may be heard', () => {
  for (const [ch, re] of Object.entries(CALLS)) assert.match(preload, re, ch);
  // Before home:reminders, which reminders.test.js pins as the end of the list.
  assert.match(preload, /'home:growth','home:reminders'\]\.includes\(channel\)/);
  assert.doesNotMatch(preload, /—/);
});

test('My growth is a view reached from its card on My Nūs; the rail is unchanged', () => {
  const rail = html.slice(html.indexOf('<nav'), html.indexOf('</nav>'));
  assert.deepEqual([...rail.matchAll(/data-view="(\w+)"/g)].map((m) => m[1]), ['start', 'mynus', 'saved', 'map', 'folders', 'settings', 'feedback']);
  const mynus = html.slice(html.indexOf('id="view-mynus"'), html.indexOf('id="view-growth"'));
  assert.match(mynus, /<section class="glass card g-entry" id="g-entry" aria-label="Speaking practice"><\/section>/);
  assert.match(html, /<section id="view-growth" class="view" aria-label="My growth">/);
  assert.match(html, /<link rel="stylesheet" href="growth\.css" \/>/);
  assert.match(html, /<script src="growth\.js"><\/script><script src="home\.js"><\/script>/);
  assert.match(js, /titles\.growth = 'My growth';/);
  assert.match(js, /else if\(next==='growth'\)await growthPage\.render\(\);/);
  assert.match(js, /p\.view==='mynus'\|\|p\.view==='growth'\)\?p\.view:view/, 'the Knot\'s "see your growth" opens it');
  assert.match(js, /api\.on\('home:growth',\(\)=>growthPage\.onGrowth\(\)\);/);
  assert.match(js, /growthPage\.paintEntry\(\)\.catch\(/);
  // Every element the page reaches by id is in the page, or in markup growth.js draws itself.
  for (const m of page.matchAll(/\$\('#([\w-]+)'\)/g)) assert.ok(html.includes('id="' + m[1] + '"') || page.includes('id="' + m[1] + '"'), m[1]);
  const growth = html.slice(html.indexOf('id="view-growth"'), html.indexOf('id="view-start"'));
  assert.doesNotMatch(growth, /—/);
  assert.match(growth, /aria-controls="g-ask-list" aria-expanded="false">What can I change\?<\/button>/);
  assert.match(growth, /<input type="checkbox" id="g-show-changes">Show changes<\/label>/);
  assert.match(growth, /<label for="g-say">Or type a change in plain words<\/label>/);
  for (const id of ['g-export', 'g-reset', 'g-delete-all', 'g-on', 'g-tips', 'g-change-filter']) assert.match(growth, new RegExp('id="' + id + '"'), id);
});

test('nothing on the page logs or sends what a person typed', () => {
  assert.doesNotMatch(page, /console\./);
  assert.doesNotMatch(page, /localStorage|fetch\(|XMLHttpRequest/);
});

// ---- the page, pressed -----------------------------------------------------------

function fakePage() {
  const els = new Map();
  const el = (id) => {
    if (!els.has(id)) els.set(id, { id, innerHTML: '', textContent: '', hidden: id === 'g-ask-list', checked: false, disabled: false, value: '', dataset: {}, attrs: {}, listeners: {},
      addEventListener(t, f) { (this.listeners[t] = this.listeners[t] || []).push(f); }, contains() { return false; }, querySelector() { return null; },
      getAttribute(k) { return this.attrs[k]; }, setAttribute(k, v) { this.attrs[k] = String(v); }, focus() {} });
    return els.get(id);
  };
  const doc = { activeElement: null, querySelector: (s) => (s.startsWith('#') ? el(s.slice(1)) : null) };
  return { doc, el };
}
function fakeApi(over) {
  const calls = [];
  const rec = (name, fn) => (...a) => { calls.push([name, ...a]); return Promise.resolve(fn ? fn(...a) : { ok: true }); };
  const api = {};
  for (const name of ['growthSetup', 'growthPrefsSet', 'growthSay', 'growthStart', 'growthNoteWrong', 'growthNoteDelete', 'growthSessionDelete', 'growthChangeBack', 'growthExport', 'growthReset', 'growthDeleteAll', 'growthSet', 'growthAskList', 'growthTips', 'growthUseful',
    'growthObjectiveAdd', 'growthObjectiveEdit', 'growthObjectivePrimary', 'growthObjectivePause', 'growthObjectiveResume', 'growthObjectiveRemove', 'growthRecommend']) api[name] = rec(name);
  api.growthView = rec('growthView', () => FULL);
  api.growthDay = rec('growthDay', (d) => DAYS[d] || { day: d, sessions: [], changes: [], upcoming: [] });
  Object.assign(api, over || {});
  for (const [k, v] of Object.entries(over || {})) api[k] = rec(k, v);
  return { api, calls, names: () => calls.map((c) => c[0]) };
}
function mount(opts) {
  const p = fakePage(), a = fakeApi(opts && opts.api), notes = [];
  let shown = (opts && opts.shown) || 'growth';
  const g = G.create({ doc: p.doc, api: a.api, run: (fn) => fn(), notice: (t) => notes.push(t), confirm: (opts && opts.confirm) || (() => true), now: () => new Date(2026, 11, 16, 10).getTime(), shown: () => shown, openGrowth: () => notes.push('open growth') });
  const fire = (type, target) => Promise.resolve(p.el('view-growth').listeners[type][0]({ target, preventDefault() {}, submitter: null }));
  const button = (dataset, id) => { const b = { tagName: 'BUTTON', id: id || '', dataset, attrs: {}, getAttribute(k) { return this.attrs[k]; }, setAttribute(k, v) { this.attrs[k] = String(v); }, closest: (s) => (s === 'button' ? b : null) }; return b; };
  const press = (dataset, id) => fire('click', button(dataset, id));
  return { g, el: p.el, api: a, notes, fire, press, button, setShown: (v) => { shown = v; } };
}

test('the page paints the fixture: stats, calendar, trend, switches', async () => {
  const m = mount();
  await m.g.render();
  assert.deepEqual(m.api.calls[0], ['growthView', { month: null, objective: null }]);
  assert.equal(m.el('g-main').hidden, false);
  assert.equal(m.el('g-setup').hidden, true);
  assert.equal(m.el('g-status').hidden, true);
  assert.match(m.el('g-stats').innerHTML, /<b>34<\/b><span>minutes of practice/);
  assert.equal(m.el('g-cal-h').textContent, 'December 2026');
  assert.match(m.el('g-cal').innerHTML, /aria-label="Wednesday, December 16: today, 1 practice session"/);
  assert.match(m.el('g-trend').innerHTML, /<svg class="g-chart"/);
  assert.match(m.el('g-prefs').innerHTML, /data-cue="drift"/);
  assert.match(m.el('g-changes').innerHTML, /Change back/);
  assert.equal(m.el('g-on').checked, true);
  assert.equal(m.el('g-tips').checked, true);
  assert.match(m.el('g-day').innerHTML, /Press a day/);
});

test('coaching off with nothing kept: the set-up, and a goal sent to growth:setup', async () => {
  const off = Object.assign(JSON.parse(JSON.stringify(EMPTY)), { on: false, changes: [] });
  const m = mount({ api: { growthView: () => off } });
  await m.g.render();
  assert.equal(m.el('g-setup').hidden, false);
  assert.equal(m.el('g-main').hidden, true);
  assert.ok(m.el('g-setup').innerHTML.includes(G.DATA_TEXT));
  m.el('g-goal').value = '  Tell a story well ';
  await m.fire('submit', { id: 'g-setup-form', dataset: {} });
  assert.deepEqual(m.api.calls.find((c) => c[0] === 'growthSetup'), ['growthSetup', { goal: 'Tell a story well' }]);
});

test('press a day: growth:day, its panel, and the day marked on the grid', async () => {
  const m = mount();
  await m.g.render();
  await m.press({ gDay: '2026-12-03' });
  assert.deepEqual(m.api.calls.at(-1), ['growthDay', '2026-12-03']);
  assert.match(m.el('g-day').innerHTML, /<h4>Sessions<\/h4>.*<h4>Changes<\/h4>/s);
  assert.match(m.el('g-cal').innerHTML, /data-g-day="2026-12-03"[^>]*aria-pressed="true"/);
  // Was it useful: Not really records no, then the optional chips.
  await m.press({ gUseful: 'no', gSession: 's4' });
  assert.ok(m.api.calls.some((c) => c[0] === 'growthUseful' && c[1] === 's4' && c[2] === 'no' && c[3] === null));
  assert.match(m.el('g-day').innerHTML, /data-g-chip="misheard"/);
  await m.press({ gChip: 'misheard', gSession: 's4' });
  assert.ok(m.api.calls.some((c) => c[0] === 'growthUseful' && c[3] === 'misheard'));
});

test('"Show changes" redraws the grid without asking main again', async () => {
  const m = mount();
  await m.g.render();
  const before = m.api.calls.length;
  assert.doesNotMatch(m.el('g-cal').innerHTML, /g-mk minor/);
  await m.fire('change', { id: 'g-show-changes', checked: true, dataset: {} });
  assert.equal((m.el('g-cal').innerHTML.match(/g-mk minor/g) || []).length, 2);
  assert.match(m.el('g-legend').innerHTML, /Small change/);
  await m.fire('change', { id: 'g-show-changes', checked: false, dataset: {} });
  assert.doesNotMatch(m.el('g-cal').innerHTML, /g-mk minor/);
  assert.equal(m.api.calls.length, before);
});

test('the months step back and forward through growth:view', async () => {
  const m = mount();
  await m.g.render();
  await m.press({}, 'g-next');
  assert.deepEqual(m.api.calls.at(-1), ['growthView', { month: '2027-01', objective: null }]);
  await m.press({}, 'g-prev');
  assert.deepEqual(m.api.calls.at(-1), ['growthView', { month: '2026-12', objective: null }]);
});

test('a preference control sends its patch, then the page asks for the view again', async () => {
  const m = mount();
  await m.g.render();
  await m.fire('change', { dataset: { cue: 'drift' }, checked: true });
  assert.deepEqual(m.api.calls.at(-2), ['growthPrefsSet', { cues: { work: true, drift: true, morning: true } }]);
  assert.deepEqual(m.api.calls.at(-1), ['growthView', { month: null, objective: null }]);
  await m.fire('change', { dataset: { pref: 'minutes' }, value: '10' });
  assert.ok(m.api.calls.some((c) => c[0] === 'growthPrefsSet' && c[1].minutes === 10));
  assert.ok(m.notes.includes('Saved.'));
});

test('a typed change: said back with Undo, or asked first and only then saved', async () => {
  let reply = { say: 'Three-minute sessions from now on.', changed: true, undoId: 'c9' };
  const m = mount({ api: { growthSay: () => reply } });
  await m.g.render();
  m.el('g-say').value = 'make sessions 3 minutes';
  await m.fire('submit', { id: 'g-say-form', dataset: {} });
  assert.ok(m.api.calls.some((c) => c[0] === 'growthSay' && c[1] === 'make sessions 3 minutes'));
  assert.equal(m.el('g-say-note').textContent, 'Three-minute sessions from now on.');
  assert.match(m.el('g-say-acts').innerHTML, /data-g-undo="c9">Undo/);
  assert.equal(m.el('g-say').value, '', 'the box clears once it is applied');
  await m.press({ gUndo: 'c9' });
  assert.ok(m.api.calls.some((c) => c[0] === 'growthChangeBack' && c[1] === 'c9'));
  // A goal change is asked first; nothing is saved until Yes.
  reply = { say: 'Change your goal to "Speak up in class"?', confirm: { patch: { goal: 'Speak up in class' } } };
  m.el('g-say').value = 'my goal is to speak up in class';
  await m.fire('submit', { id: 'g-say-form', dataset: {} });
  assert.ok(!m.api.calls.some((c) => c[0] === 'growthPrefsSet'));
  assert.match(m.el('g-say-acts').innerHTML, /data-g-confirm="yes">Yes, change it/);
  await m.press({ gConfirm: 'yes' });
  assert.ok(m.api.calls.some((c) => c[0] === 'growthPrefsSet' && c[1].goal === 'Speak up in class'));
  // "No" saves nothing; coaching off goes through growth:set.
  reply = { say: 'Switch speaking practice off?', confirm: { patch: { on: false } } };
  await m.fire('submit', { id: 'g-say-form', dataset: {} });
  await m.press({ gConfirm: 'no' });
  assert.ok(!m.api.calls.some((c) => c[0] === 'growthSet'));
  assert.equal(m.el('g-say-note').textContent, 'Nothing changed.');
  await m.fire('submit', { id: 'g-say-form', dataset: {} });
  await m.press({ gConfirm: 'yes' });
  assert.ok(m.api.calls.some((c) => c[0] === 'growthSet' && c[1] === false));
});

test('practise something of your own: 20 to 1,500 characters, one growth:say, the box emptied', async () => {
  const growth = html.slice(html.indexOf('id="view-growth"'), html.indexOf('id="view-start"'));
  assert.match(growth, /<label for="g-own">Practise something of your own<\/label><textarea id="g-own" rows="3" minlength="20" maxlength="1500"/);
  assert.match(growth, /This text is used for this one practice and is not kept\./);
  assert.deepEqual(G.ownMaterial('  too short  '), { ok: false, say: 'A little more, please: at least 20 characters.' });
  assert.equal(G.ownMaterial('x'.repeat(1501)).ok, false);
  assert.equal(G.ownMaterial('x'.repeat(1500)).ok, true);
  assert.deepEqual(G.ownMaterial('  ' + 'y'.repeat(20) + ' '), { ok: true, request: 'practise this: ' + 'y'.repeat(20) });
  const m = mount({ api: { growthSay: () => ({ say: 'Starting your own practice.' }) } });
  await m.g.render();
  m.el('g-own').value = 'short';
  await m.fire('submit', { id: 'g-own-form', dataset: {} });
  assert.ok(!m.api.names().includes('growthSay'), 'too short: nothing sent');
  assert.match(m.el('g-own-note').textContent, /at least 20 characters/);
  const text = 'Hi, I am the founder of a small shop tool. We help shops price faster.';
  m.el('g-own').value = text;
  await m.fire('submit', { id: 'g-own-form', dataset: {} });
  assert.deepEqual(m.api.calls.filter((c) => c[0] === 'growthSay'), [['growthSay', 'practise this: ' + text]]);
  assert.equal(m.el('g-own').value, '', 'the page does not hold on to it');
  assert.equal(m.el('g-own-note').textContent, 'Starting your own practice.');
});

test('notes, changes, practice and the controls each send their own call', async () => {
  const m = mount();
  await m.g.render();
  await m.press({ gNoteWrong: 'n1' });
  await m.press({ gNoteDelete: 'n2' });
  await m.press({ gChangeBack: 'c3' });
  await m.press({ gStart: '5' });
  await m.press({}, 'g-export');
  await m.press({}, 'g-reset');
  await m.fire('change', { id: 'g-on', checked: false, dataset: {} });
  await m.fire('change', { id: 'g-tips', checked: false, dataset: {} });
  const sent = m.api.calls.filter((c) => c[0] !== 'growthView' && c[0] !== 'growthDay');
  assert.deepEqual(sent, [['growthNoteWrong', 'n1'], ['growthNoteDelete', 'n2'], ['growthChangeBack', 'c3'], ['growthStart', { minutes: 5, objective: null }], ['growthExport'], ['growthReset'], ['growthSet', false], ['growthTips', false]]);
  assert.ok(m.notes.includes('Speaking practice is off. Your history is kept.'));
});

test('delete all asks first, and a No sends nothing', async () => {
  let answer = false;
  const asked = [];
  const m = mount({ confirm: (t) => { asked.push(t); return answer; } });
  await m.g.render();
  await m.press({}, 'g-delete-all');
  assert.ok(!m.api.names().includes('growthDeleteAll'));
  assert.match(asked[0], /Every session, note, preference and change line is removed from this computer, backup copy included/);
  assert.match(asked[0], /This cannot be undone\./);
  answer = true;
  await m.press({}, 'g-delete-all');
  assert.ok(m.api.names().includes('growthDeleteAll'));
});

test('"What can I change?" opens the list and tells main it was opened', async () => {
  const m = mount({ api: { growthAskList: () => FULL.canAsk.slice(0, 2) } });
  await m.g.render();
  const b = m.button({}, 'g-ask');
  b.attrs['aria-controls'] = 'g-ask-list';
  await m.fire('click', b);
  assert.equal(m.el('g-ask-list').hidden, false);
  assert.equal(b.attrs['aria-expanded'], 'true');
  assert.ok(m.api.names().includes('growthAskList'));
  await new Promise((r) => setImmediate(r));
  assert.equal((m.el('g-ask-list').innerHTML.match(/<li>/g) || []).length, 2);
  await m.fire('click', b);
  assert.equal(m.el('g-ask-list').hidden, true);
});

test('home:growth repaints whichever of the page or the My Nūs card is up', async () => {
  const m = mount();
  await m.g.render();
  const n = m.api.calls.length;
  await m.g.onGrowth();
  assert.equal(m.api.calls.length, n + 1);
  m.setShown('mynus');
  await m.g.onGrowth();
  assert.match(m.el('g-entry').innerHTML, /<h3>My growth<\/h3>/);
  assert.match(m.el('g-entry').innerHTML, /34 minutes over 9 sessions/);
  m.setShown('settings');
  const k = m.api.calls.length;
  await m.g.onGrowth();
  assert.equal(m.api.calls.length, k, 'nothing asked while neither is up');
  // The card opens the page.
  await m.el('g-entry').listeners.click[0]({ target: { closest: () => ({ dataset: { gOpen: '' }, id: '' }) } });
  assert.ok(m.notes.includes('open growth'));
});

// ---- Round 2: objectives (INTERFACES-V2 section 8) --------------------------------

const form = (dataset, value) => ({ id: '', dataset, querySelector: () => ({ value }) });

test('round 2 boxes are on the page and painted from the fixture', async () => {
  const growth = html.slice(html.indexOf('id="view-growth"'), html.indexOf('id="view-start"'));
  for (const id of ['g-rec-card', 'g-recommend', 'g-last', 'g-objectives', 'g-obj-add', 'g-objfilter']) assert.match(growth, new RegExp('id="' + id + '"'), id);
  assert.match(growth, /<h3 class="card-label" id="g-objs-h">What you are working on<\/h3>/);
  const m = mount();
  await m.g.render();
  assert.equal(m.el('g-rec-card').hidden, false);
  assert.match(m.el('g-recommend').innerHTML, /data-g-rec-start="o1">Start/);
  assert.equal(m.el('g-last').hidden, false);
  assert.match(m.el('g-last').innerHTML, /Heard 73 seconds in 10 pieces, 4 turns, feedback in 2\.0 s\./);
  assert.equal((m.el('g-objectives').innerHTML.match(/<li class="g-objc/g) || []).length, 3);
  assert.match(m.el('g-obj-add').innerHTML, /id="g-obj-add-form"/);
  assert.match(m.el('g-objfilter').innerHTML, /data-g-filter="o2"/);
  assert.match(m.el('g-changes').innerHTML, /Added Storytelling/);
  // No last check yet: the line stays hidden.
  const e = mount({ api: { growthView: () => EMPTY } });
  await e.g.render();
  assert.equal(e.el('g-last').hidden, true);
});

test('Practise and the suggestion’s Start send growth:start with the objective; a length button names none', async () => {
  const m = mount();
  await m.g.render();
  await m.press({ gPractise: 'o2' });
  await m.press({ gRecStart: 'o1' });
  await m.press({ gStart: '10' });
  assert.deepEqual(m.api.calls.filter((c) => c[0] === 'growthStart'), [
    ['growthStart', { minutes: 5, objective: 'o2' }], ['growthStart', { minutes: 5, objective: 'o1' }], ['growthStart', { minutes: 10, objective: null }]]);
});

test('a filter chip changes the calendar and asks growth:view for that objective', async () => {
  const m = mount();
  await m.g.render();
  const dots = () => (m.el('g-cal').innerHTML.match(/g-mk practice/g) || []).length;
  assert.equal(dots(), 8);
  await m.press({ gFilter: 'o2' });
  assert.deepEqual(m.api.calls.at(-1), ['growthView', { month: null, objective: 'o2' }]);
  assert.equal(dots(), 2, 'only Storytelling days, even when main sends the whole month');
  assert.match(m.el('g-objfilter').innerHTML, /data-g-filter="o2" aria-pressed="true"/);
  await m.press({}, 'g-next');
  assert.deepEqual(m.api.calls.at(-1), ['growthView', { month: '2027-01', objective: 'o2' }], 'the filter stays across months');
  await m.press({ gFilter: '' });
  assert.deepEqual(m.api.calls.at(-1), ['growthView', { month: '2027-01', objective: null }]);
  assert.equal(dots(), 8);
  // A filter on an objective that is gone falls back to everything.
  const v = JSON.parse(JSON.stringify(FULL)); v.objectives[1].status = 'removed';
  const r = mount({ api: { growthView: () => v } });
  await r.g.render();
  await r.press({ gFilter: 'o2' });
  assert.equal(r.g.state.objective, null);
  assert.equal((r.el('g-cal').innerHTML.match(/g-mk practice/g) || []).length, 8);
});

test('pause, resume, main, edit: each its own call, then the view again', async () => {
  const m = mount();
  await m.g.render();
  await m.press({ gObjPause: 'o1' });
  assert.match(m.el('g-objectives').innerHTML, /data-g-obj-pause-form="o1"/);
  assert.ok(!m.api.names().includes('growthObjectivePause'), 'the button only opens the form');
  await m.fire('submit', form({ gObjPauseForm: 'o1' }, '2026-12-24'));
  await m.press({ gObjResume: 'o3' });
  await m.press({ gObjPrimary: 'o2' });
  await m.press({ gObjEdit: 'o2' });
  assert.match(m.el('g-objectives').innerHTML, /data-g-obj-edit-form="o2"/);
  await m.press({ gObjCancel: '' });
  assert.doesNotMatch(m.el('g-objectives').innerHTML, /<form/);
  await m.press({ gObjEdit: 'o2' });
  await m.fire('submit', form({ gObjEditForm: 'o2' }, '  Stories at dinner '));
  await m.fire('submit', form({ gObjEditForm: 'o2' }, '   '));
  await m.press({ gObjPause: 'o2' });
  await m.fire('submit', form({ gObjPauseForm: 'o2' }, ''));
  const sent = m.api.calls.filter((c) => c[0].startsWith('growthObjective'));
  assert.deepEqual(sent, [['growthObjectivePause', { id: 'o1', until: '2026-12-24' }], ['growthObjectiveResume', 'o3'], ['growthObjectivePrimary', 'o2'],
    ['growthObjectiveEdit', { id: 'o2', text: 'Stories at dinner' }], ['growthObjectivePause', { id: 'o2', until: null }]]);
  assert.ok(m.notes.includes('Paused until Thursday, December 24.'));
  assert.ok(m.notes.includes('Paused until you resume it.'));
  assert.ok(m.notes.includes('That is your main objective now.'));
  assert.equal(m.api.calls.at(-1)[0], 'growthView');
});

test('remove asks first, names the objective, and a No sends nothing', async () => {
  let answer = false;
  const asked = [];
  const m = mount({ confirm: (t) => { asked.push(t); return answer; } });
  await m.g.render();
  await m.press({ gObjRemove: 'o2' });
  assert.ok(!m.api.names().includes('growthObjectiveRemove'));
  assert.match(asked[0], /^Remove Storytelling\? .*Its sessions stay in your history as a removed objective until you delete them\./);
  answer = true;
  await m.press({ gFilter: 'o2' });
  await m.press({ gObjRemove: 'o2' });
  assert.deepEqual(m.api.calls.find((c) => c[0] === 'growthObjectiveRemove'), ['growthObjectiveRemove', 'o2']);
  assert.deepEqual(m.api.calls.at(-1), ['growthView', { month: null, objective: null }], 'a filter on what was removed is dropped');
});

test('add an objective: a kind, your own words, or a note when neither', async () => {
  const m = mount();
  await m.g.render();
  m.el('g-obj-kind').value = ''; m.el('g-obj-text').value = '';
  await m.fire('submit', { id: 'g-obj-add-form', dataset: {} });
  assert.match(m.el('g-obj-add-note').textContent, /Pick one from the list, or write it in your own words\./);
  m.el('g-obj-kind').value = 'ideas';
  await m.fire('submit', { id: 'g-obj-add-form', dataset: {} });
  m.el('g-obj-kind').value = ''; m.el('g-obj-text').value = 'Toasts at weddings';
  await m.fire('submit', { id: 'g-obj-add-form', dataset: {} });
  assert.deepEqual(m.api.calls.filter((c) => c[0] === 'growthObjectiveAdd'), [['growthObjectiveAdd', { kind: 'ideas', text: null }], ['growthObjectiveAdd', { kind: 'custom', text: 'Toasts at weddings' }]]);
  assert.ok(m.notes.includes('Added.'));
});

test('an older host with no recommend in its view is asked through growth:recommend', async () => {
  const old = JSON.parse(JSON.stringify(FULL)); delete old.recommend;
  const m = mount({ api: { growthView: () => old, growthRecommend: () => ({ objective: 'o2', label: 'Storytelling', line: 'Make a dull story land', why: 'You have not done Storytelling since Wednesday.' }) } });
  await m.g.render();
  assert.ok(m.api.names().includes('growthRecommend'));
  assert.match(m.el('g-recommend').innerHTML, /data-g-rec-start="o2"/);
  const n = mount();
  await n.g.render();
  assert.ok(!n.api.names().includes('growthRecommend'), 'not asked when the view has it');
});
