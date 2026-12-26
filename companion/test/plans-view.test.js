'use strict';
// What each plan's tile in Settings says and offers (companion/home/plans.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { view } = require('../home/plans');
const { PLANS } = require('../../src/plans/catalog');

const p = (id, state, more = {}) => ({ id, state, error: '', planName: '', resetLine: '', message: '', company: PLANS[id].company, short: PLANS[id].short, needs: PLANS[id].needs, size: PLANS[id].size, tool: PLANS[id].tool, title: PLANS[id].title, free: PLANS[id].free, ...more });
const labels = (v) => v.buttons.map((b) => b.label), main = (v) => v.buttons.filter((b) => b.main).map((b) => b.label);

test('each state has a word, a sentence and the button that fixes it', () => {
  const at = (state, more, o) => view(p('claude', state, more), { current: 'claude', ...o });
  assert.deepEqual([at('not_installed').word, main(at('not_installed'))], ['Not installed', ['Install Claude Code']]);
  assert.deepEqual([at('signed_out').word, main(at('signed_out'))], ['Not signed in', ['Sign in']]);
  const out = at('signed_out', { error: 'cli_not_logged_in' });
  assert.deepEqual([out.word, main(out)], ['Signed out', ['Sign in again']]);
  assert.deepEqual([at('needs_update').word, main(at('needs_update'))], ['Needs an update', ['Update Claude Code']]);
  assert.equal(at('ready', { planName: 'max' }).text, 'Pip is using your Claude Max plan.');
  assert.equal(at('ready').text, 'Pip is using your Claude plan.', 'an unknown plan name is left out');
});

test('not working says what is wrong and what to do, and offers an update only when that could help', () => {
  const at = (error, o) => view(p('opencode', 'failed', { error }), { current: 'opencode', ...o });
  const start = at('cli_spawn_failed');
  assert.match(start.text, /^OpenCode is installed, but it did not start\. Try again\./);
  assert.deepEqual([labels(start), main(start)], [['Try again', 'Update OpenCode'], ['Try again']]);
  assert.match(at('cli_too_new').text, /newer than this Just Click can use\. Update Just Click/);
  assert.deepEqual(labels(at('cli_too_new', { others: [p('claude', 'ready')] })), ['Try again', 'Use another plan']);
  assert.match(at('no_free_model').text, /free models.*Try again later/); assert.match(at('cli_offline').text, /Check your connection/);
});

test('a broken OpenCode of their own is answered with a copy that works; the download is said before the press', () => {
  const at = (state, error, more) => view(p('opencode', state, { managed: true, private: false, error, ...more }), { current: 'opencode' });
  for (const v of [at('needs_update', 'cli_unsupported'), at('failed', 'cli_too_new'), at('failed', 'cli_spawn_failed')]) {
    assert.equal(v.word, 'Not working'); assert.match(v.text, /download a copy of OpenCode just for Just Click \(114 MB to download, 235 MB on your Mac\)/); assert.deepEqual(v.buttons.map((x) => x.do), ['download']);
  }
  const net = at('failed', 'cli_offline');
  assert.doesNotMatch(net.text, /download/); assert.deepEqual(net.buttons.map((x) => x.do), ['test'], 'nothing is downloaded for a lost connection');
  assert.doesNotMatch(at('failed', 'cli_spawn_failed', { private: true }).text, /download/);
  for (const error of ['no_free_model', 'cli_offline']) assert.deepEqual(at('failed', error, { own: { version: '2.6.7', fits: '' } }).buttons.map((x) => x.do), ['setup'], 'trying again uses their own copy');
  assert.equal(at('ready', '').word, 'Ready', 'their own copy that works is left alone');
});

test('an OpenCode they already have is used, one that cannot be is explained, and Terminal gets its own on request', () => {
  const at = (state, more, o) => view(p('opencode', state, { managed: true, private: false, ...more }), { current: 'claude', ...o });
  const theirs = at('installed', { own: { version: '2.6.7', fits: '' } });
  assert.match(theirs.text, /You already have OpenCode, so there is nothing to download/);
  assert.deepEqual(theirs.buttons.map((x) => x.do), ['setup']);
  for (const [fits, says] of [['old', /Your OpenCode 9\.9\.9 is too old/], ['newer', /Your OpenCode 9\.9\.9 is newer/], ['unknown', /didn’t say which version/]]) {
    const v = at('not_installed', { own: { version: fits === 'unknown' ? '' : '9.9.9', fits } });
    assert.match(v.text, says); assert.match(v.text, /114 MB to download, 235 MB on your Mac.*Yours stays as it is/);
    assert.deepEqual(v.buttons.map((x) => x.do), ['download']);
  }
  const none = at('not_installed', { own: null });
  assert.match(none.text, /114 MB to download, 235 MB/); assert.deepEqual(none.buttons.map((x) => x.label), ['Download and use OpenCode']);
  const ready = (more, o) => at('ready', { private: true, own: null, ...more }, { current: 'opencode', ...o });
  assert.deepEqual(labels(ready()), ['Test it', 'Also use OpenCode in Terminal']);
  assert.deepEqual(labels(ready({ own: { version: '2.6.7', fits: '' } })), ['Test it'], 'they have it in Terminal already');
  const waiting = ready({}, { busy: 'install' });
  assert.match(waiting.text, /Press Return in Terminal.*235 MB on your Mac/); assert.deepEqual(waiting.buttons.map((x) => x.do), ['install', 'cancel']);
});

test('a limit says when it resets, if known, and offers another plan only when one is ready', () => {
  const at = (o, others) => view(p('claude', 'limit', o), { current: 'claude', others });
  assert.match(at({ resetLine: 'It resets at 4:00 PM.' }, []).text, /for now\. It resets at 4:00 PM\./);
  assert.deepEqual(labels(at({}, [])), ['Try again']);
  for (const current of ['opencode', 'claude']) for (const [o, says] of [[{ resetLine: 'It resets Sunday at 8:00 AM.' }, /used up for now\. It resets Sunday at 8:00 AM\. Everyone/], [{}, /used up for now\. Try again later\. Everyone/]]) assert.match(view(p('opencode', 'limit', { managed: true, private: true, ...o }), { current }).text, says);
  assert.deepEqual(labels(at({}, [p('codex', 'ready')])), ['Use another plan', 'Try again']);
});

test('a plan not in use names the company that would get the screenshot, and gold stays off it', () => {
  for (const [id, who] of [['codex', /go to OpenAI/], ['opencode', /through OpenCode to the company running the free model/]]) {
    for (const state of ['ready', 'not_installed']) assert.match(view(p(id, state), { current: 'claude' }).text, who);
    assert.deepEqual(main(view(p(id, 'not_installed'), { current: 'claude' })), []);
  }
  assert.deepEqual(labels(view(p('codex', 'ready'), { current: 'claude' })), ['Test it', 'Use this']);
});

test('waiting states can be cancelled, and end when the tool turns up', () => {
  assert.deepEqual(labels(view(p('codex', 'signed_out'), { busy: 'signing' })), ['Open Terminal instead', 'Cancel']);
  assert.equal(view(p('codex', 'not_installed'), { busy: 'install' }).word, 'Waiting');
  assert.equal(view(p('codex', 'signed_out'), { busy: 'install' }).word, 'Not signed in');
});
