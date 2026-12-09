'use strict';
// Speaking practice on the Knot, the card (renderer/coach.js mount) in a small fake
// DOM: nothing drawn before a coach:* message, "shown" only once it is really on
// screen, "timeout" after 45 seconds untouched, the fallback row, the presses and
// what they send, the practising state exactly while coach:mic is on, Esc, the
// hover panel tuck, and coach:clear.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const C = require('../renderer/coach');

function fakeDoc() {
  function node(tag) {
    const n = {
      tag, children: [], parent: null, dataset: {}, style: {}, attrs: {}, listeners: {}, hidden: false, disabled: false, className: '', id: '', _text: '', value: '', type: '',
      scrollWidth: 200, clientWidth: 240,
      classList: {
        add(c) { const s = new Set(n.className.split(' ').filter(Boolean)); s.add(c); n.className = [...s].join(' '); },
        remove(c) { n.className = n.className.split(' ').filter((x) => x && x !== c).join(' '); },
        toggle(c, on) { if (on) n.classList.add(c); else n.classList.remove(c); },
        contains(c) { return n.className.split(' ').includes(c); },
      },
      setAttribute(k, v) { n.attrs[k] = String(v); },
      appendChild(c) { if (c.parent) c.parent.children.splice(c.parent.children.indexOf(c), 1); c.parent = n; n.children.push(c); return c; },
      addEventListener(t, f) { (n.listeners[t] = n.listeners[t] || []).push(f); },
      fire(t, e) { for (const f of n.listeners[t] || []) f(Object.assign({ stopPropagation() {}, preventDefault() {} }, e)); },
      click() { if (!n.disabled) n.fire('click'); },
      focus() { doc.activeElement = n; },
      get textContent() { return n._text + n.children.map((c) => c.textContent).join(''); },
      set textContent(v) { n._text = String(v); for (const c of n.children) c.parent = null; n.children = []; },
      all() { return n.children.flatMap((c) => [c, ...c.all()]); },
      querySelector(sel) { return n.all().find((c) => sel.startsWith('.') && c.classList.contains(sel.slice(1))) || null; },
    };
    return n;
  }
  const doc = { createElement: node, activeElement: null, visibilityState: 'visible', listeners: {}, addEventListener(t, f) { (doc.listeners[t] = doc.listeners[t] || []).push(f); } };
  doc.body = node('body');
  return doc;
}

function rig(opts) {
  const doc = fakeDoc();
  let t = 1000000, seq = 0;
  const timers = new Map(), intervals = new Map(), frames = [];
  const sent = [], mic = [], visible = [], placed = [];
  let states = 0, released = 0;
  const coach = C.mount(Object.assign({
    doc,
    send: (p) => sent.push(p),
    now: () => t,
    setTimer: (fn, ms) => { const id = ++seq; timers.set(id, { fn, at: t + ms }); return id; },
    clearTimer: (id) => { timers.delete(id); },
    every: (fn, ms) => { const id = ++seq; intervals.set(id, { fn, ms, next: t + ms }); return id; },
    stopEvery: (id) => { intervals.delete(id); },
    frame: (fn) => { frames.push(fn); },
    place: (el) => placed.push(el.dataset.kind),
    onVisible: (el, on) => visible.push(on),
    onState: () => { states++; },
    onMic: (on) => mic.push(on),
    releaseKeys: () => { released++; },
  }, opts || {}));
  const r = {
    doc, coach, el: coach.el, sent, mic, visible, placed, timers, intervals,
    get states() { return states; }, get released() { return released; },
    flush() { let n = 0; while (frames.length && n++ < 20) frames.shift()(); },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        let next = null;
        for (const [id, x] of timers) if (x.at <= end && (!next || x.at < next[1].at)) next = [id, x];
        for (const [id, x] of intervals) if (x.next <= end && (!next || x.next < (next[1].at || next[1].next))) next = [id, x, 'i'];
        if (!next) break;
        if (next[2]) { t = next[1].next; next[1].next += next[1].ms; next[1].fn(); } else { t = next[1].at; timers.delete(next[0]); next[1].fn(); }
      }
      t = end;
    },
    get now() { return t; },
    buttons() { return r.el.all().filter((n) => n.tag === 'button'); },
    button(label) { return r.buttons().find((b) => b.textContent === label); },
    acts() { return sent.map((p) => p.action); },
  };
  return r;
}

const OFFER = { id: 'o1', cue: 'work', line: 'You have been at it for a while. Three minutes of speaking practice?', minutes: 3, lengths: [1, 3, 5, 10], trade: null, tip: null };

test('1. nothing is drawn, timed or sent until a coach message comes', () => {
  const r = rig();
  assert.equal(r.el.id, 'coach-card');
  assert.equal(r.el.hidden, true);
  assert.equal(r.el.children.length, 0);
  assert.equal(r.coach.practising(), false);
  assert.equal(r.coach.busy(), false);
  assert.equal(r.coach.shown(), false);
  assert.equal(r.coach.leftWords(), '');
  assert.equal(r.coach.panelNote(), '');
  assert.equal(r.coach.esc(), false, 'Esc is not taken');
  r.flush(); r.advance(120000);
  assert.deepEqual(r.sent, []);
  assert.equal(r.timers.size + r.intervals.size, 0);
  assert.deepEqual(r.mic, []);
});

test('2. an offer: drawn, "shown" once really on screen, and "timeout" after 45 seconds untouched', () => {
  const r = rig();
  r.coach.receive('coach:offer', OFFER);
  assert.equal(r.el.hidden, false);
  assert.equal(r.el.dataset.kind, 'offer');
  assert.match(r.el.textContent, /Three minutes of speaking practice\?/);
  assert.deepEqual(r.buttons().map((b) => b.textContent), ['1', '3', '5', '10', 'Start', 'Later', 'Not today', 'What can I change?']);
  assert.equal(r.buttons().find((b) => b.dataset.minutes === '3').attrs['aria-checked'], 'true');
  assert.ok(!r.buttons().some((b) => b.id === 'notnow'), 'never the bare notnow id');
  assert.deepEqual(r.sent, [], 'not shown until it has been laid out');
  r.flush();
  assert.deepEqual(r.sent, [{ id: 'o1', action: 'shown', value: null }]);
  r.advance(44999);
  assert.equal(r.sent.length, 1);
  r.advance(1);
  assert.deepEqual(r.sent[1], { id: 'o1', action: 'timeout', value: null });
  assert.equal(r.el.hidden, true, 'gone once it timed out');
  r.advance(100000);
  assert.equal(r.sent.length, 2, 'one timeout, once');
});

test('3. a touch restarts the 45 seconds; a hidden window reports shown only when it comes back', () => {
  const r = rig();
  r.coach.receive('coach:offer', OFFER);
  r.flush();
  r.advance(30000);
  r.el.fire('pointerenter');
  r.advance(30000);
  assert.deepEqual(r.acts(), ['shown'], 'still up 60 seconds in, 30 after the touch');
  r.advance(15000);
  assert.deepEqual(r.acts(), ['shown', 'timeout']);

  const h = rig();
  h.doc.visibilityState = 'hidden';
  h.coach.receive('coach:offer', OFFER);
  h.flush();
  assert.deepEqual(h.sent, [], 'not on screen: not shown, no timer');
  h.advance(60000);
  assert.deepEqual(h.sent, []);
  h.doc.visibilityState = 'visible';
  for (const f of h.doc.listeners.visibilitychange) f();
  h.flush();
  assert.deepEqual(h.acts(), ['shown']);
});

test('4. the length row, Start with the picked length, Later, Not today, and the change link', () => {
  const r = rig();
  r.coach.receive('coach:offer', OFFER);
  r.flush();
  r.buttons().find((b) => b.dataset.minutes === '10').click();
  assert.equal(r.buttons().find((b) => b.dataset.minutes === '10').attrs['aria-checked'], 'true');
  r.button('What can I change?').click();
  assert.deepEqual(r.sent[1], { id: 'o1', action: 'customize', value: null });
  assert.equal(r.el.hidden, false, 'the link keeps the offer up');
  r.button('Start').click();
  assert.deepEqual(r.sent[2], { id: 'o1', action: 'start', value: 10 });
  assert.equal(r.el.hidden, true);
  r.advance(60000);
  assert.ok(!r.acts().includes('timeout'), 'answered: no timeout');

  for (const [label, action] of [['Later', 'later'], ['Not today', 'not_today']]) {
    const q = rig();
    q.coach.receive('coach:offer', OFFER);
    q.flush();
    q.button(label).click();
    assert.deepEqual(q.sent[1], { id: 'o1', action, value: null });
    q.advance(60000);
    assert.equal(q.sent.length, 2);
  }
});

test('5. a row that will not fit falls back to Start 3 min, 1 min, Later, Not today before it is shown', () => {
  const r = rig();
  const make = r.doc.createElement;
  r.doc.createElement = (tag) => { const n = make(tag); n.scrollWidth = 300; n.clientWidth = 200; return n; };
  r.coach.receive('coach:offer', OFFER);
  r.flush();
  assert.equal(r.coach.state.fits, false);
  assert.deepEqual(r.buttons().map((b) => b.textContent), ['Start 3 min', '1 min', 'Later', 'Not today', 'What can I change?']);
  assert.deepEqual(r.acts(), ['shown'], 'shown once, after the fallback');
  r.button('1 min').click();
  assert.deepEqual(r.sent[1], { id: 'o1', action: 'start', value: 1 });
});

test('6. the trade sentence and a tip ride on the offer card', () => {
  const r = rig();
  r.coach.receive('coach:offer', Object.assign({}, OFFER, { trade: { feeds: ['Instagram', 'Reels'], minutes: 5, closesTab: true }, tip: { capId: 'coach.length', line: 'You can change the length by saying it.', examples: ['make it five minutes'] } }));
  assert.match(r.el.textContent, /Start keeps Instagram and Reels closed for 5 minutes: this tab will close; I'll open the site's home page after\./);
  assert.match(r.el.textContent, /You can change the length by saying it\./);
  r.button('No more tips like this').click();
  assert.deepEqual(r.sent.at(-1), { id: 'o1', action: 'tip_dismiss', value: 'coach.length' });
  assert.ok(r.button('What can I change?'), 'the change link is there with a tip too');
});

test('7. the session card: prompt, the length line, time left as words, Done, Cancel, Give it back, Esc', () => {
  const r = rig();
  r.coach.receive('coach:offer', OFFER);
  r.flush();
  r.button('Start').click();
  const s = { id: 's1', phase: 'prompt', round: 1, of: 2, prompt: 'Explain what Nūs does to someone who has never heard of it.', endsAt: r.now + 180000, paused: false, lines: [], tradeOn: true, ask: null, chips: null, tip: null };
  r.coach.receive('coach:session', s);
  assert.equal(r.el.dataset.kind, 'session');
  assert.match(r.el.textContent, /3 minutes, start to finish/, 'the length from the Start press');
  assert.match(r.el.textContent, /3 minutes left/);
  assert.deepEqual(r.buttons().map((b) => b.textContent), ['Done', 'Cancel', 'Give it back', 'What can I ask you?']);
  r.advance(61000);
  assert.equal(r.el.querySelector('.cc-left').textContent, '2 minutes left', 'the words move on their own');
  r.button('Give it back').click();
  r.button('Done').click();
  assert.deepEqual(r.sent.slice(-2), [{ id: 's1', action: 'give_back', value: null }, { id: 's1', action: 'done', value: null }]);
  assert.equal(r.coach.esc(), true);
  assert.deepEqual(r.sent.at(-1), { id: 's1', action: 'cancel', value: null });
  r.coach.receive('coach:session', Object.assign({}, s, { tradeOn: false }));
  assert.ok(!r.button('Give it back'), 'only while the trade is on');
  r.coach.receive('coach:session', Object.assign({}, s, { phase: 'ended', lines: ['That is your fifth session.'] }));
  assert.equal(r.coach.esc(), false, 'nothing to cancel once it ended');
  assert.equal(r.intervals.size, 0, 'the clock stops with the session');
  r.button('Close').click();
  assert.equal(r.el.hidden, true);
});

test('8. practising lasts from the first session message to ended, or while coach:mic is on; the talk key outranking it is the host\'s ladder', () => {
  const r = rig();
  r.coach.receive('coach:mic', { on: true });
  assert.equal(r.coach.practising(), true, 'the practice mic alone');
  r.coach.receive('coach:mic', { on: false });
  assert.equal(r.coach.practising(), false);
  r.mic.length = 0;
  r.coach.receive('coach:session', { id: 's1', phase: 'listening', round: 1, of: 1, prompt: 'p', endsAt: r.now + 125000, minutes: 3 });
  assert.equal(r.coach.practising(), true, 'version 2: the whole session is practice, the mic shut while Nūs talks included');
  r.coach.receive('coach:mic', { on: true });
  assert.equal(r.coach.practising(), true);
  assert.deepEqual(r.mic, [true]);
  assert.equal(r.coach.statusWords(), 'Practising, 2 minutes left');
  assert.equal(r.coach.panelNote(), 'Practising, 2 minutes left');
  r.coach.receive('coach:mic', { on: true });
  assert.deepEqual(r.mic, [true], 'no second open');
  r.coach.receive('coach:mic', { on: false });
  assert.equal(r.coach.practising(), true, 'still the session');
  assert.deepEqual(r.mic, [true, false]);
  r.coach.receive('coach:mic', { on: true });
  r.coach.micFailed('NotAllowedError');
  assert.deepEqual(r.sent.at(-1), { id: 's1', action: 'mic_error', value: 'NotAllowedError' });
  r.coach.receive('coach:mic', { on: false });
  const n = r.sent.length;
  r.coach.micFailed('ended');
  assert.equal(r.sent.length, n, 'a mic that is not the coach\'s is not reported');
});

test('9. feedback: "Was that useful?" when asked, chips after "Not really", Tell the maker separate', () => {
  const r = rig();
  const fb = { id: 's2', phase: 'feedback', round: 1, of: 1, prompt: 'p', endsAt: r.now + 30000, lines: ['You kept to one point.', 'Measured: 52 seconds spoken.', 'Try: start with the answer.'], ask: 'useful', chips: null };
  r.coach.receive('coach:session', fb);
  assert.ok(r.button('Yes') && r.button('Not really'));
  assert.ok(!r.button('Too generic'), 'no chips yet');
  assert.ok(r.button('Tell the maker'));
  r.button('Not really').click();
  assert.deepEqual(r.sent.at(-1), { id: 's2', action: 'useful_no', value: null });
  assert.ok(!r.button('Yes'), 'the question is answered');
  r.button('Misheard me').click();
  assert.deepEqual(r.sent.at(-1), { id: 's2', action: 'chip', value: 'misheard' });
  assert.ok(!r.button('Too generic'), 'one chip, then they go');
  r.button('Tell the maker').click();
  assert.deepEqual(r.sent.at(-1), { id: 's2', action: 'tell_maker', value: null });
  // The same session again: still answered. A new one asks again.
  r.coach.receive('coach:session', fb);
  assert.ok(!r.button('Yes'));
  r.coach.receive('coach:session', Object.assign({}, fb, { id: 's3' }));
  assert.ok(r.button('Yes'));
  r.coach.receive('coach:session', Object.assign({}, fb, { id: 's4', ask: null }));
  assert.ok(!r.button('Yes'), 'not asked: not shown');
});

test('10. set-up: chips fill the goal, Save sends it, the data text is there, the change link too', () => {
  const r = rig();
  r.coach.receive('coach:card', { kind: 'setup', text: '', buttons: [], examples: [] });
  assert.match(r.el.textContent, /What do you want to get better at\?/);
  assert.ok(r.el.textContent.includes(C.SETUP_DATA_TEXT));
  assert.equal(r.button('Save').disabled, true, 'nothing picked or typed: nothing to save');
  r.button('Storytelling').click();
  r.button('Pitching').click();
  assert.equal(r.button('Save').disabled, false);
  assert.match(r.el.textContent, /Main focus: Storytelling/, 'the first picked is the main one');
  assert.equal(r.button('Storytelling').attrs['aria-pressed'], 'true');
  r.button('Storytelling').click();
  assert.match(r.el.textContent, /Main focus: Pitching/, 'dropped: the next one is main');
  r.button('Storytelling').click();
  r.button('Save').click();
  assert.deepEqual(r.sent.at(-1), { id: null, action: 'setup_goals', value: { kinds: ['pitching', 'storytelling'], text: '' } });
  const box = r.el.querySelector('.cc-goal');
  box.value = '  explain my thesis to my parents  ';
  box.fire('input');
  box.fire('keydown', { key: 'Enter' });
  assert.deepEqual(r.sent.at(-1), { id: null, action: 'setup_goals', value: { kinds: ['pitching', 'storytelling'], text: 'explain my thesis to my parents' } });
  // Own words alone are enough.
  const w = rig();
  w.coach.receive('coach:card', { kind: 'setup' });
  const b2 = w.el.querySelector('.cc-goal');
  b2.value = 'small talk at work';
  b2.fire('input');
  assert.equal(w.button('Save').disabled, false);
  w.button('Save').click();
  assert.deepEqual(w.sent.at(-1), { id: null, action: 'setup_goals', value: { kinds: [], text: 'small talk at work' } });
  // Typed words survive a tap on a kind (the card repaints).
  b2.value = 'my own words';
  b2.fire('input');
  w.button('Interviews').click();
  assert.equal(w.el.querySelector('.cc-goal').value, 'my own words');
  // A version 1 Save (setup_goal from main) still sends text: the typed words, else the first kind's label.
  const v1 = rig();
  v1.coach.receive('coach:card', { kind: 'setup', buttons: [{ id: 'setup_goal', label: 'Next' }] });
  v1.button('Interviews').click();
  v1.button('Next').click();
  assert.deepEqual(v1.sent.at(-1), { id: null, action: 'setup_goal', value: 'Interviews' });
  r.button('What can I change?').click();
  assert.deepEqual(r.sent.at(-1), { id: null, action: 'customize', value: null });
  // The goal box had the keys: they go back when the card goes.
  box.focus();
  r.coach.receive('coach:clear', {});
  assert.equal(r.el.hidden, true);
  assert.equal(r.released, 1);
});

test('11. changed (Undo, View, a minute), criticism (a tap is the only change), list, say, confirm', () => {
  const r = rig();
  r.coach.receive('coach:card', { id: 'k1', kind: 'changed', text: 'Three-minute sessions from now on.', undoId: 'c9' });
  r.button('Undo').click();
  assert.deepEqual(r.sent.at(-1), { id: 'k1', action: 'undo', value: 'c9' });
  r.coach.receive('coach:card', { id: 'k2', kind: 'changed', text: 'Paused until Friday.', undoId: 'c10' });
  r.advance(59999);
  assert.equal(r.el.hidden, false);
  r.advance(1);
  assert.equal(r.el.hidden, true, 'Undo stays a minute');
  r.coach.receive('coach:card', { id: 'k3', kind: 'changed', text: 'x', undoId: 'c11' });
  r.button('View').click();
  assert.deepEqual(r.sent.at(-1), { id: 'k3', action: 'open_growth', value: null });

  const c = rig();
  c.coach.receive('coach:card', { id: 'k4', kind: 'criticism', text: 'Sorry it felt generic.', buttons: [{ id: 'x', label: 'Use my real work' }, { id: 'y', label: 'Pick a topic each time' }] });
  c.button('Close').click();
  assert.deepEqual(c.sent, [], 'closing changes nothing');
  c.coach.receive('coach:card', { id: 'k4', kind: 'criticism', text: 'Sorry it felt generic.', buttons: [{ id: 'x', label: 'Use my real work' }, { id: 'y', label: 'Pick a topic each time' }] });
  c.button('Pick a topic each time').click();
  assert.deepEqual(c.sent, [{ id: 'k4', action: 'pick', value: 1 }]);

  const l = rig();
  l.coach.receive('coach:card', { kind: 'list', text: 'You can ask me:', examples: [{ title: 'Change the length', examples: ['make it five minutes'] }] });
  assert.match(l.el.textContent, /What can I ask you\?/);
  assert.match(l.el.textContent, /make it five minutes/);
  l.coach.receive('coach:card', { kind: 'say', text: "I can't change that yet." });
  assert.match(l.el.textContent, /I can't change that yet\./);
  l.advance(C.SAY_MS);
  assert.equal(l.el.hidden, true, 'a line folds itself');
  l.coach.receive('coach:card', { id: 'k5', kind: 'confirm', text: 'Only offer when you ask?' });
  l.button('Yes').click();
  assert.deepEqual(l.sent.at(-1), { id: 'k5', action: 'confirm_yes', value: null });
});

test('12. coach:clear by id, the hover panel tuck, and the menu rows', () => {
  const r = rig();
  r.coach.receive('coach:offer', OFFER);
  r.coach.receive('coach:clear', { id: 'other' });
  assert.equal(r.el.hidden, false, 'another id leaves it');
  assert.equal(r.coach.blocksPanel(), true, 'an offer keeps the hover panel shut');
  r.coach.receive('coach:clear', { id: 'o1' });
  assert.equal(r.el.hidden, true);
  r.flush();
  assert.deepEqual(r.sent, [], 'cleared before it was on screen: never shown');

  r.coach.receive('coach:session', { id: 's1', phase: 'listening', prompt: 'p', endsAt: r.now + 60000 });
  assert.equal(r.coach.blocksPanel(), false, 'the session card lets the panel open');
  r.coach.tuck(true);
  assert.equal(r.el.hidden, true, 'tucked while the panel shows the time left');
  assert.equal(r.visible.at(-1), false);
  r.coach.tuck(false);
  assert.equal(r.el.hidden, false);
  assert.equal(r.visible.at(-1), true);

  assert.deepEqual(r.coach.menuRows(), [{ id: 'coach-ask-list', label: 'What can I ask you?' }, { id: 'coach-practice', label: 'Speaking practice' }]);
  assert.equal(r.coach.menuAction('menu-dashboard'), false, 'not ours');
  assert.equal(r.coach.menuAction('coach-ask-list'), true);
  assert.deepEqual(r.sent.at(-1), { id: null, action: 'ask_list', value: null, source: 'menu' });
  r.coach.menuAction('coach-practice');
  assert.deepEqual(r.sent.at(-1), { id: null, action: 'start', value: null, source: 'menu' });
});

test('14. an offer on screen that main replaces ends as a timeout carrying how long it was up (S4)', () => {
  for (const [channel, msg] of [['coach:card', { kind: 'say', text: 'x' }], ['coach:session', { id: 's1', phase: 'prompt', prompt: 'p', endsAt: 0 }], ['coach:offer', Object.assign({}, OFFER, { id: 'o2' })], ['coach:clear', { id: 'o1' }], ['coach:clear', {}]]) {
    const r = rig();
    r.coach.receive('coach:offer', OFFER);
    r.flush();
    r.advance(12000);
    r.coach.receive(channel, msg);
    assert.deepEqual(r.sent.filter((p) => p.id === 'o1').map((p) => [p.action, p.value]), [['shown', null], ['timeout', 12000]], channel);
    r.advance(60000);
    assert.equal(r.sent.filter((p) => p.id === 'o1' && p.action === 'timeout').length, 1, channel + ': once');
  }
  // Not yet on screen: nothing to report. The same offer again: not a replacement.
  const q = rig();
  q.coach.receive('coach:offer', OFFER);
  q.coach.receive('coach:card', { kind: 'say', text: 'x' });
  assert.deepEqual(q.sent, []);
  const same = rig();
  same.coach.receive('coach:offer', OFFER);
  same.flush();
  same.advance(5000);
  same.coach.receive('coach:offer', OFFER);
  same.flush();
  assert.deepEqual(same.acts(), ['shown', 'shown']);
  same.advance(40000);
  assert.deepEqual(same.acts(), ['shown', 'shown', 'timeout'], '45 seconds from the first time it showed');
  // A clear for some other card leaves the offer alone.
  const o = rig();
  o.coach.receive('coach:offer', OFFER);
  o.flush();
  o.coach.receive('coach:clear', { id: 'zzz' });
  assert.deepEqual(o.acts(), ['shown']);
  assert.equal(o.el.hidden, false);
});

test('15. the practice mic never outlives its session: off on ended and on clear (M6)', () => {
  const r = rig();
  r.coach.receive('coach:session', { id: 's1', phase: 'listening', prompt: 'p', endsAt: r.now + 60000 });
  r.coach.receive('coach:mic', { on: true });
  r.coach.receive('coach:session', { id: 's1', phase: 'ended', lines: [] });
  assert.equal(r.coach.practising(), false);
  assert.deepEqual(r.mic, [true, false]);
  r.coach.receive('coach:mic', { on: false });
  assert.deepEqual(r.mic, [true, false], 'main\'s own off later is no second close');
  assert.equal(r.intervals.size, 0);

  const c = rig();
  c.coach.receive('coach:session', { id: 's1', phase: 'listening', prompt: 'p', endsAt: c.now + 60000 });
  c.coach.receive('coach:mic', { on: true });
  c.coach.receive('coach:clear', { id: 'other' });
  assert.equal(c.coach.practising(), true, 'a clear for another card leaves the session');
  c.coach.receive('coach:clear', { id: 's1' });
  assert.equal(c.coach.practising(), false);
  assert.deepEqual(c.mic, [true, false]);
  assert.equal(c.el.hidden, true);

  const n = rig();
  n.coach.receive('coach:mic', { on: true });
  n.coach.receive('coach:clear', { id: 'anything' });
  assert.deepEqual(n.mic, [true, false], 'with no card up, a clear ends whatever is left');
  assert.equal(n.intervals.size, 0);
});

test('13. words from a message are text, never markup', () => {
  const r = rig();
  r.coach.receive('coach:session', { id: 's', phase: 'feedback', prompt: '<img src=x onerror=alert(1)>', lines: ['<b>bold</b>'], endsAt: r.now + 1000 });
  assert.ok(r.el.all().every((n) => n.tag !== 'img' && n.tag !== 'b'));
  assert.match(r.el.textContent, /<img src=x onerror=alert\(1\)>/);
});

// ---- round 2 (INTERFACES-V2 section 6) ----

const LIVE = { id: 's2', shape: 'conversation', objective: { id: 'o1', kind: 'pitching', label: 'Pitching' }, scenario: { role: 'a skeptical investor', setting: 'Late in the day.' }, phase: 'listening', turn: 1, of: 3, says: 'So what does it do?', heard: null, hint: null, mic: null, error: null, noAi: false, paused: false, lines: [], tradeOn: false, ask: null, chips: null, tip: null, minutes: 3 };

test('16. proof of hearing: the meter while the mic is on, "Hearing you" from the level, N words so far and the last words, never kept', () => {
  const r = rig();
  r.coach.receive('coach:session', Object.assign({}, LIVE, { endsAt: r.now + 150000 }));
  assert.equal(r.el.querySelector('.cc-kicker').textContent, 'Pitching, with a skeptical investor');
  assert.equal(r.el.querySelector('.cc-phase').textContent, 'Your turn');
  assert.equal(r.el.querySelector('.cc-meter'), null, 'no meter before the mic is on');
  r.coach.level(0.9);
  r.flush();
  assert.equal(r.el.querySelector('.cc-phase').textContent, 'Your turn', 'a level with the mic off is ignored');
  r.coach.receive('coach:mic', { on: true });
  assert.ok(r.el.querySelector('.cc-meter'), 'the meter comes with the mic');
  const before = r.states;
  r.coach.level(0.05);
  r.flush();
  assert.equal(r.el.querySelector('.cc-meter-fill').style.width, '5%');
  assert.equal(r.el.querySelector('.cc-phase').textContent, 'Your turn', 'a whisper of noise is not hearing');
  r.coach.level(0.4); r.coach.level(0.5); r.coach.level(0.6);
  r.flush();
  assert.equal(r.el.querySelector('.cc-meter-fill').style.width, '60%', 'one paint a frame, the latest level');
  assert.equal(r.el.querySelector('.cc-phase').textContent, 'Hearing you');
  assert.equal(r.el.dataset.hearing, 'true');
  assert.equal(r.coach.subtitle(), 'Hearing you, 3 minutes left');
  assert.ok(r.states > before, 'the Knot hears of the change');
  const flips = r.states;
  r.coach.level(0.7); r.flush();
  assert.equal(r.states, flips, 'no state report for every level, only for a change');
  // The words move in: a session update carries the count and the tail.
  r.coach.receive('coach:session', Object.assign({}, LIVE, { endsAt: r.now + 150000, heard: { words: 12, tail: 'it reads the screen for you' } }));
  assert.equal(r.el.querySelector('.cc-words').textContent, '12 words so far');
  assert.equal(r.el.querySelector('.cc-tail').textContent, 'it reads the screen for you');
  assert.equal(r.el.querySelector('.cc-phase').textContent, 'Hearing you', 'a repaint keeps the state');
  assert.equal(r.el.querySelector('.cc-meter-fill').style.width, '70%');
  // Quiet: back to "Your turn" within a second, on the clock even with no new level.
  r.advance(2000);
  assert.equal(r.el.querySelector('.cc-phase').textContent, 'Your turn');
  // Captions off: the count, not the words.
  r.coach.receive('coach:session', Object.assign({}, LIVE, { endsAt: r.now + 150000, caption: false, heard: { words: 14, tail: 'secret words' } }));
  assert.equal(r.el.querySelector('.cc-tail'), null);
  assert.ok(!r.el.textContent.includes('secret words'));
  // Never sent, never in the state, gone with the turn.
  r.coach.receive('coach:session', Object.assign({}, LIVE, { endsAt: r.now + 150000, heard: { words: 20, tail: 'the last few words' } }));
  r.coach.receive('coach:session', Object.assign({}, LIVE, { endsAt: r.now + 150000, phase: 'processing', heard: null }));
  assert.equal(r.el.querySelector('.cc-phase').textContent, 'Writing down what you said');
  assert.ok(!r.el.textContent.includes('the last few words'));
  assert.ok(!JSON.stringify(r.sent).includes('the last few words') && !JSON.stringify(r.sent).includes('secret words'), 'nothing heard goes back to main');
  assert.ok(!JSON.stringify(r.coach.state).includes('words'));
  r.coach.receive('coach:mic', { on: false });
  assert.equal(r.el.querySelector('.cc-meter'), null, 'the meter goes with the mic');
  assert.equal(r.coach.state.hearing, false);
});

test('17. the conversation buttons and the Knot body per state', () => {
  const r = rig();
  r.coach.receive('coach:session', Object.assign({}, LIVE, { phase: 'intro', turn: 0, endsAt: r.now + 150000 }));
  assert.match(r.el.textContent, /Setting the scene/);
  assert.match(r.el.textContent, /Late in the day\./);
  assert.equal(r.coach.knotBody(), 'ready');
  r.coach.receive('coach:session', Object.assign({}, LIVE, { endsAt: r.now + 150000 }));
  r.coach.receive('coach:mic', { on: true });
  assert.equal(r.coach.knotBody(), 'listening');
  assert.deepEqual(r.buttons().map((b) => b.textContent), ['Done talking', 'Say that again', 'Done', 'Cancel', 'What can I ask you?']);
  r.button('Say that again').click();
  r.button('Done talking').click();
  assert.deepEqual(r.sent.slice(-2), [{ id: 's2', action: 'repeat', value: null }, { id: 's2', action: 'turn_done', value: null }]);
  for (const [phase, body] of [['processing', 'working'], ['thinking', 'thinking'], ['replying', 'speaking']]) {
    r.coach.receive('coach:session', Object.assign({}, LIVE, { phase, endsAt: r.now + 150000 }));
    assert.equal(r.coach.knotBody(), body, phase);
    assert.equal(r.el.dataset.phase, phase);
  }
  r.coach.receive('coach:session', Object.assign({}, LIVE, { phase: 'thinking', noAi: true, endsAt: r.now + 150000 }));
  assert.match(r.el.textContent, /No AI reply that time/);
  r.coach.receive('coach:session', Object.assign({}, LIVE, { phase: 'listening', hint: 'no_sound', mic: 'Microphone Array (Realtek)', endsAt: r.now + 150000 }));
  assert.match(r.el.querySelector('.cc-hint').textContent, /Microphone Array \(Realtek\)/);
  r.coach.receive('coach:session', Object.assign({}, LIVE, { phase: 'error', error: { code: 'quiet', line: 'I heard nothing for 40 seconds.' }, endsAt: r.now + 150000 }));
  assert.equal(r.coach.knotBody(), 'error');
  assert.match(r.el.querySelector('.cc-error').textContent, /I heard nothing for 40 seconds\./);
  r.button('Try again').click();
  assert.deepEqual(r.sent.at(-1), { id: 's2', action: 'retry_turn', value: null });
  r.button('End').click();
  assert.deepEqual(r.sent.at(-1), { id: 's2', action: 'done', value: null });
});

test('18. coach:say: spoken through the page\'s voice, answered with "said" exactly once, cut by a new line, Cancel or a clear', () => {
  const spoken = [], hushes = [];
  const r = rig({ speak: (text, done) => spoken.push({ text, done }), hush: () => hushes.push(1) });
  r.coach.receive('coach:session', Object.assign({}, LIVE, { phase: 'replying', endsAt: r.now + 150000 }));
  r.coach.receive('coach:say', { id: 'y1', text: 'Fair. And who pays?' });
  assert.equal(spoken[0].text, 'Fair. And who pays?');
  assert.equal(r.coach.state.saying, true);
  assert.equal(r.coach.knotBody(), 'speaking');
  assert.equal(r.coach.busy(), true);
  spoken[0].done('ok');
  spoken[0].done('ok');
  assert.deepEqual(r.sent.filter((p) => p.action === 'said'), [{ id: 'y1', action: 'said', value: 'ok' }], 'once');
  assert.equal(r.coach.state.saying, false);
  // A new line while one sounds: the first is cut (and hushed), the second goes on.
  r.coach.receive('coach:say', { id: 'y2', text: 'One.' });
  r.coach.receive('coach:say', { id: 'y3', text: 'Two.' });
  assert.deepEqual(r.sent.filter((p) => p.action === 'said').slice(-1), [{ id: 'y2', action: 'said', value: 'cut' }]);
  assert.equal(hushes.length, 1);
  spoken[1].done('cut');
  spoken[2].done('ok');
  assert.deepEqual(r.sent.filter((p) => p.action === 'said').map((p) => [p.id, p.value]), [['y1', 'ok'], ['y2', 'cut'], ['y3', 'ok']], 'a late answer for a cut line is dropped');
  // Cancel mid-line: said cut first, then cancel.
  r.coach.receive('coach:say', { id: 'y4', text: 'Three.' });
  r.button('Cancel').click();
  assert.deepEqual(r.sent.slice(-2), [{ id: 'y4', action: 'said', value: 'cut' }, { id: 's2', action: 'cancel', value: null }]);
  // A clear ends it too.
  r.coach.receive('coach:say', { id: 'y5', text: 'Four.' });
  r.coach.receive('coach:clear', {});
  assert.deepEqual(r.sent.at(-1), { id: 'y5', action: 'said', value: 'cut' });
  // A voice that never answers: timed out, not left hanging.
  r.coach.receive('coach:say', { id: 'y6', text: 'Five.' });
  r.advance(C.SAY_LIMIT_MS);
  assert.deepEqual(r.sent.at(-1), { id: 'y6', action: 'said', value: 'timeout' });
  // Nothing to say, and no voice at all.
  r.coach.receive('coach:say', { id: 'y7', text: '   ' });
  assert.deepEqual(r.sent.at(-1), { id: 'y7', action: 'said', value: 'empty' });
  const q = rig();
  q.coach.receive('coach:say', { id: 'z1', text: 'Hello.' });
  assert.deepEqual(q.sent, [{ id: 'z1', action: 'said', value: 'no_voice' }], 'with no voice wired: answered at once');
  // The coach's words never land on the card from coach:say (the session's `says` does that).
  assert.ok(!r.el.textContent.includes('Four.'));
});

test('19. the pick card: chips with the recommended one picked, the reason, the length row, Start carries both', () => {
  const r = rig();
  r.coach.receive('coach:card', { id: 'p1', kind: 'pick', objectives: [{ id: 'a', label: 'Pitching' }, { id: 'b', label: 'Storytelling' }], objective: 'b', why: 'You have not done Storytelling since Thursday.', minutes: 3 });
  assert.equal(r.el.dataset.kind, 'pick');
  assert.deepEqual(r.buttons().map((b) => b.textContent), ['Pitching', 'Storytelling', '1', '3', '5', '10', 'Start', 'Later']);
  assert.equal(r.button('Storytelling').attrs['aria-checked'], 'true');
  assert.match(r.el.textContent, /since Thursday/);
  r.button('Pitching').click();
  assert.deepEqual(r.sent.at(-1), { id: 'p1', action: 'pick_objective', value: 'a' });
  assert.equal(r.button('Pitching').attrs['aria-checked'], 'true');
  r.buttons().find((b) => b.dataset.minutes === '5').click();
  r.button('Start').click();
  assert.deepEqual(r.sent.at(-1), { id: 'p1', action: 'start', value: 5, objective: 'a' });
  assert.equal(r.el.hidden, true);
  // The session that follows knows the length from the Start.
  r.coach.receive('coach:session', Object.assign({}, LIVE, { minutes: undefined, endsAt: r.now + 300000 }));
  assert.match(r.el.textContent, /5 minutes, start to finish/);
  // A new pick card starts from the recommendation again.
  const n = rig();
  n.coach.receive('coach:card', { id: 'p2', kind: 'pick', objectives: [{ id: 'a', label: 'Pitching' }, { id: 'b', label: 'Storytelling' }], objective: 'a' });
  n.button('Later').click();
  assert.deepEqual(n.sent.at(-1), { id: 'p2', action: 'later', value: null });
  assert.equal(n.el.hidden, true);
});

test('20. the offer: "Working on" with Switch; a switch is a touch and is sent; Start carries it', () => {
  const r = rig();
  r.coach.receive('coach:offer', Object.assign({}, OFFER, { objective: { id: 'a', label: 'Pitching' }, objectives: [{ id: 'a', label: 'Pitching' }, { id: 'b', label: 'Storytelling' }] }));
  r.flush();
  assert.match(r.el.textContent, /Working on: Pitching/);
  assert.equal(r.button('Pitching'), undefined, 'the chips wait for Switch');
  r.advance(30000);
  r.button('Switch').click();
  r.button('Storytelling').click();
  assert.deepEqual(r.sent.at(-1), { id: 'o1', action: 'pick_objective', value: 'b' });
  assert.match(r.el.textContent, /Working on: Storytelling/);
  r.advance(30000);
  assert.ok(!r.acts().includes('timeout'), 'switching counts as a touch');
  r.button('Start').click();
  assert.deepEqual(r.sent.at(-1), { id: 'o1', action: 'start', value: 3, objective: 'b' });
  // A version 1 offer: no line, and Start is as it was.
  const v1 = rig();
  v1.coach.receive('coach:offer', OFFER);
  v1.flush();
  assert.ok(!v1.el.textContent.includes('Working on'));
  v1.button('Start').click();
  assert.deepEqual(v1.sent.at(-1), { id: 'o1', action: 'start', value: 3 });
});

test('21. a card over a running session: the session keeps going, the mic stays, and its card comes back', () => {
  const r = rig();
  r.coach.receive('coach:session', Object.assign({}, LIVE, { endsAt: r.now + 150000 }));
  r.coach.receive('coach:mic', { on: true });
  r.coach.receive('coach:card', { id: 'k1', kind: 'say', text: 'Made it five minutes.' });
  assert.equal(r.el.dataset.kind, 'say');
  assert.equal(r.coach.practising(), true);
  assert.equal(r.coach.leftWords(), '3 minutes left');
  r.coach.receive('coach:clear', { id: 'k1' });
  assert.deepEqual(r.mic, [true], 'clearing the card above leaves the practice mic');
  assert.equal(r.el.dataset.kind, 'session', 'the session card is back');
  assert.equal(r.el.hidden, false);
  r.coach.receive('coach:card', { id: 'k2', kind: 'say', text: 'x' });
  assert.equal(r.coach.esc(), true, 'Esc still cancels the session under it');
  assert.deepEqual(r.sent.at(-1), { id: 's2', action: 'cancel', value: null });
  r.advance(C.SAY_MS);
  assert.equal(r.el.dataset.kind, 'session', 'a line that folds itself gives the place back too');
  r.coach.receive('coach:session', Object.assign({}, LIVE, { phase: 'ended', lines: ['Done.'] }));
  r.button('Close').click();
  assert.equal(r.el.hidden, true);
  assert.equal(r.coach.practising(), false);
  assert.deepEqual(r.mic, [true, false]);
});

test('22. the nothing-heard hint names the open mic from the page when main names none', () => {
  const r = rig({ micLabel: () => 'Headset Microphone (USB)' });
  r.coach.receive('coach:session', Object.assign({}, LIVE, { hint: 'no_sound', endsAt: r.now + 150000 }));
  r.coach.receive('coach:mic', { on: true });
  assert.match(r.el.querySelector('.cc-hint').textContent, /from Headset Microphone \(USB\)\./);
  r.coach.receive('coach:session', Object.assign({}, LIVE, { hint: 'no_sound', mic: 'Main says this one', endsAt: r.now + 150000 }));
  assert.match(r.el.querySelector('.cc-hint').textContent, /from Main says this one\./, 'main\'s name wins');
});

test('23. a line being said stops when the practice moves on: feedback, a problem, the end; never by its own session message', () => {
  for (const phase of ['feedback', 'ended', 'error', 'listening', 'processing', 'thinking', 'intro']) {
    const spoken = [], hushes = [];
    const r = rig({ speak: (text, done) => spoken.push({ text, done }), hush: () => hushes.push(1) });
    r.coach.receive('coach:session', Object.assign({}, LIVE, { phase: 'replying', endsAt: r.now + 150000 }));
    r.coach.receive('coach:say', { id: 'y1', text: 'Fair. And who pays for it today?' });
    assert.equal(r.coach.state.saying, true);
    // The practice moves on while the line sounds: the time is up, Done, the screen locks.
    r.coach.receive('coach:session', Object.assign({}, LIVE, { phase, error: phase === 'error' ? { code: 'mic', line: 'The microphone stopped.' } : null, lines: phase === 'ended' ? ['Done.'] : [] }));
    assert.equal(r.coach.state.saying, false, phase + ': the line is not left sounding');
    assert.equal(hushes.length, 1, phase + ': the voice is stopped');
    assert.deepEqual(r.sent.filter((p) => p.action === 'said'), [{ id: 'y1', action: 'said', value: 'cut' }], phase + ': answered once, as cut');
    // The voice reporting its own end afterwards adds nothing.
    spoken[0].done('cut');
    assert.equal(r.sent.filter((p) => p.action === 'said').length, 1);
  }
  // The line's own session message, and any other one of the same phase (the talk key down, the
  // time left moving), never cut it: the opener and every reply are said whole.
  const spoken = [], hushes = [];
  const r = rig({ speak: (text, done) => spoken.push({ text, done }), hush: () => hushes.push(1) });
  r.coach.receive('coach:session', Object.assign({}, LIVE, { phase: 'intro', says: null, endsAt: r.now + 150000 }));
  r.coach.receive('coach:session', Object.assign({}, LIVE, { phase: 'replying', endsAt: r.now + 150000 }));
  r.coach.receive('coach:say', { id: 'y1', text: 'So what does it do?' });
  r.coach.receive('coach:session', Object.assign({}, LIVE, { phase: 'replying', paused: true, endsAt: r.now + 150000 }));
  r.coach.receive('coach:session', Object.assign({}, LIVE, { phase: 'replying', endsAt: r.now + 149000 }));
  assert.equal(r.coach.state.saying, true);
  assert.equal(hushes.length, 0);
  spoken[0].done('ok');
  assert.deepEqual(r.sent.filter((p) => p.action === 'said'), [{ id: 'y1', action: 'said', value: 'ok' }]);
  // With no line sounding, a session message stops nothing (ordinary speech of Nūs is not touched).
  r.coach.receive('coach:session', Object.assign({}, LIVE, { phase: 'listening', endsAt: r.now + 149000 }));
  r.coach.receive('coach:session', Object.assign({}, LIVE, { phase: 'ended', lines: ['Done.'] }));
  assert.equal(hushes.length, 0);
});
