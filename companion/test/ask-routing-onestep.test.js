'use strict';
// 0.1.42 (phase 2 B): one-step asks belong to the quick layer (local, instant, free), not Hands.
// The sets were written before the rules (asks-onestep.json) and after them (asks-onestep-heldout.json);
// scores before and after are in score-onestep-*.json. This file holds the floor.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const fs = require('fs');
const { load, simulate, APPS } = require('./ask-routing/simulate');
const R = require('../src/reflex/rules');
const router = require('../src/reflex/router');

const m = load(path.join(__dirname, '..'));
const decide = (t) => router.route(t, { final: true, apps: APPS, context: {}, jev: m.client, log: () => {} });

async function score(file) {
  const set = JSON.parse(fs.readFileSync(path.join(__dirname, 'ask-routing', file), 'utf8')).asks;
  let ok = 0;
  for (const a of set) {
    const r = await simulate(m, a.text, { hands: true });
    const got = r.route === 'reflex' ? 'quick' : r.route === 'hands' ? 'hands' : r.route;
    if (got === a.want) ok++;
  }
  return { ok, n: set.length };
}

// Closing an app stays with Hands (the quick layer has no safe way to close one window), so the
// close asks in both sets count as misses here on purpose.
test('the one-step sets with Hands on: at least 36 of 40 and 15 of 20 (0.1.41: 27 of 40, 9 of 20)', async () => {
  const a = await score('asks-onestep.json');
  const b = await score('asks-onestep-heldout.json');
  assert.ok(a.ok >= 36, 'written first: ' + a.ok + '/' + a.n);
  assert.ok(b.ok >= 15, 'held out: ' + b.ok + '/' + b.n);
});

test('new quick actions: lock, open a standard folder; "can u" and "chat gpt"; closing stays with Hands', async () => {
  let d = await decide('close chrome');
  assert.equal(d.fire, false, 'the quick layer closes no app');
  assert.equal((await simulate(m, 'close chrome', { hands: true })).route, 'hands', 'Hands does');
  assert.equal((await simulate(m, 'quit spotify', { hands: true })).route, 'hands', 'quit too (it went to the guide in 0.1.41)');
  d = await decide('close this tab'); assert.equal(d.intent, 'close_tab', 'a tab is still a tab');
  d = await decide('lock the pc'); assert.equal(d.intent, 'lock'); assert.equal(d.fire, true);
  d = await decide('open my downloads folder'); assert.equal(d.intent, 'open_folder'); assert.equal(d.folder, 'downloads');
  d = await decide('open documents on google drive'); assert.notEqual(d.intent, 'open_folder', 'the bare form is anchored to the end');
  d = await decide('can u open oogle crome'); assert.equal(d.fire, true); assert.equal(d.app.name, 'Google Chrome');
  d = await decide('open the chat gpt tab'); assert.equal(d.intent, 'open_site'); assert.equal(d.url, 'https://chatgpt.com');
});

test('simple asks: one or a few simple commands; anything on the screen or inside an app is not', () => {
  const names = APPS.map((a) => a.name);
  for (const t of ['open spotify', 'open spotify and lock my pc', 'open brave and search for cheap flights', 'lock the pc', 'next song', 'turn the volume up'])
    assert.equal(R.simpleAsk(t, names), true, t);
  for (const t of ['open a new tab on notepad', 'search youtube for lofi beats', 'go to canvas and open lab 3', 'open spotify and play my liked songs',
    'click the blue sign in button', 'open task manager see whats taking up the most ram', 'open youtube and search for lofi beats', 'close chrome', 'open notepad and quit spotify'])
    assert.equal(R.simpleAsk(t, names), false, t);
  assert.equal(R.simpleAsk('open spotify and open word'), false, 'several parts and no app names: not called simple');
});

test('lock uses Windows\' own lock; an "and lock" clause is split off', () => {
  const ex = fs.readFileSync(path.join(__dirname, '..', 'src', 'reflex', 'executor.js'), 'utf8');
  assert.match(ex, /start\('rundll32\.exe', \['user32\.dll,LockWorkStation'\]/);
  assert.doesNotMatch(ex, /case 'close_app'/, 'no quick close');
  assert.deepEqual(router.splitClauses('open spotify and lock my pc'), ['open spotify', 'lock my pc']);
});
