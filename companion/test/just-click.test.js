'use strict';
// What makes this app Just Click: its own names everywhere people look, one door for answers with
// no keys or accounts behind it, and a stop and an off switch that hold.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const root = path.resolve(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');

function sources(dir, out = []) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    const f = path.join(dir, e.name);
    if (e.isDirectory()) { if (e.name !== 'test') sources(f, out); } else if (/\.(js|html)$/.test(f) && !/\.test\.js$/.test(f)) out.push(f);
  }
  return out;
}
// Comments may still name the original; words in strings and pages may not.
const words = (f) => {
  const s = read(f);
  return f.endsWith('.html') ? s.replace(/<!--[\s\S]*?-->/g, '')
    : s.replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !/^\s*\/\//.test(l)).map((l) => l.replace(/\s\/\/ .*$/, '')).join('\n');
};
const ALL = sources('companion').concat(sources('src'));

test('nobody reads the original\'s names, except in the credit', () => {
  const hits = [];
  for (const f of ALL) {
    const s = words(f).replace(/<article[^>]*id="credit-card"[\s\S]*?<\/article>/, '');
    for (const line of s.split('\n')) if (/Nūs|Nus Companion|\bthe Knot\b/.test(line)) hits.push(f + ': ' + line.trim().slice(0, 120));
  }
  assert.deepEqual(hits, []);
  const credit = /<article[^>]*id="credit-card"[\s\S]*?<\/article>/.exec(read('companion/home/index.html'))[0];
  assert.match(credit, /Pranav Desu/); assert.match(credit, /Apache License 2\.0/);
  assert.match(read('README.md'), /fork of \[Nūs Companion\]\(https:\/\/github\.com\/potlakai\/nus-companion\) by Pranav Desu/);
});

test('no server of the original\'s, no other AI service and no key store', () => {
  for (const f of ALL) {
    assert.ok(!/publikhq\.com|potlakai\.github\.io|supabase\.co|generativelanguage\.googleapis|api\.openai\.com|api\.anthropic\.com|integrate\.api\.nvidia/.test(words(f)), f);
  }
  const deps = Object.keys(JSON.parse(read('package.json')).dependencies).join(' ');
  assert.doesNotMatch(deps, /anthropic|openai|genai|supabase|updater/);
});

test('Stop ends everything that acts, speaks or asks', () => {
  const main = read('companion/index.js');
  const stop = main.slice(main.indexOf('function stopEverything(why)'), main.indexOf('function pttCancel()'));
  for (const part of ['stopSeq++', 'hooks.stopAnswers()', 'hushSpeech(', 'pttCancel()', 'dictStop(', 'stopHands(', 'tasks.cancel(', 'guide.dismiss(', 'assignmentOff(true)', 'reflex.stop()', 'setCapturing(false)']) assert.ok(stop.includes(part), part);
  assert.match(main, /born !== stopSeq \? \{ error: 'aborted' \}/, 'an ask from before the stop never reaches the plan');
  assert.match(read('src/main-companion.js'), /stopAnswers: \(\) => ai\.stopAll\(\)/);
});

test('an answer that ends late leaves the newer one alone', () => {
  assert.match(read('companion/index.js'), /release\(\);\s+if \(mine === answerSeq && !state\.busy && !ptt\.held\) restoreKnotState\(\);/);
  assert.match(read('companion/src/guide/session.js'), /if \(this\.session !== s\) return;/);
});

test('Pip has a picture for every state, and the poses that need a real success are asked for by name', () => {
  const spec = require('../renderer/knot-spec');
  const pip = (spec.character || globalThis.NusKnotSpec.character).pip;
  for (const s of ['idle', 'ready', 'listening', 'reading', 'thinking', 'working', 'speaking', 'error', 'sleeping']) assert.ok(pip.states[s], s);
  for (const name of new Set([...Object.values(pip.states), ...pip.moments, pip.asking, pip.pointing])) assert.ok(fs.existsSync(path.join(root, 'companion/renderer/pip', name + '.png')), name);
  assert.ok(!Object.values(pip.states).includes('celebrating'));
});

test('the Mac menu bar has a one-colour Pip at each size, with a slashed one for off and paused', () => {
  const main = read('companion/index.js');
  for (const name of ['pipTemplate', 'pipOffTemplate']) for (const at of ['', '@2x', '@3x']) assert.ok(fs.existsSync(path.join(root, 'companion/menubar', name + at + '.png')), name + at);
  assert.match(main, /if \(IS_MAC\) tray\.setImage\(menuBarIcon\(isOn\(\)\)\);/, 'it follows the switch');
  assert.match(main, /icon\.setTemplateImage\(true\);/);
});
