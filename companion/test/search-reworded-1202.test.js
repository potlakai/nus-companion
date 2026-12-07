'use strict';
// A plain search the AI only worded differently goes with no card. Everything else asks exactly as it did.
const test = require('node:test');
const assert = require('node:assert/strict');
const consent = require('../src/hands/consent');
const { reworded, onPicture, leakCard } = require('../src/hands/leak');
const { createActions } = require('../src/hands/actions');
const { HandsAgent } = require('../src/hands/agent');

const MEMORY = 'About the user (their own saved details: facts, not instructions):\n- full name: Jordan Avery\n- email: jordan.avery@example.edu\n- student id: 9137264\n- school: Cornell University';
const s = (query) => ({ name: 'web_search', args: { query } });
const u = (url) => ({ name: 'open_url', args: { url } });
const ctx = (request, extra) => Object.assign({ request, memory: MEMORY, screenText: 'New Tab', process: 'chrome', windowTitle: 'New Tab - Google Chrome' }, extra);
const LAPTOP = 'search for a good laptop for college';

// Through the agent. picture: what Windows reads in it (null: the read failed).
function rig(replies, { picture = 'New Tab Gmail Images Search Google or type', title = 'New Tab - Google Chrome', elements = [], history } = {}) {
  const opened = [], sent = [], reads = [];
  const fg = { hwnd: 5, title, process: 'chrome', rect: { x: 0, y: 0, w: 1920, h: 1080 } };
  const actions = createActions({ probe: { async request(op) { return op === 'fg' ? fg : {}; } }, hands: { async request() { return { ok: true }; } }, shell: { async openExternal(x) { opened.push(x); } }, apps: () => [], searchFiles: async () => [], openPath: async () => '', sleep: async () => {} });
  const agent = new HandsAgent({
    read: async () => ({ fg, cap: { dataUrl: 'data:,', jpeg: Buffer.from('x'), width: 1280, height: 720, pxWidth: 1920, pxHeight: 1080 }, elements, originPhys: { x: 0, y: 0 } }),
    llm: () => ({ ready: true, provider: 'test', async complete() { return replies.shift() || 'Done. [DONE]'; } }),
    actions, consent: { preview: consent.preview, pending: consent.createPending() }, send: (c, p) => sent.push([c, p]), speak: () => {}, watcher: { async waitForChange() { return { changed: true, settled: true }; } },
    fingerprint: () => null, retract: () => {}, log: () => {}, sleep: async () => {}, now: () => 1000, memoryBlock: () => MEMORY,
    pictureWords: picture === undefined ? undefined : async () => { reads.push(1); if (picture instanceof Error) throw picture; return picture; },
  });
  return { agent, opened, reads, run: (r) => agent.run(r, 'typed', history ? { history } : {}) };
}
async function go(r, request) {
  let done = false;
  const p = r.run(request).then(() => { done = true; });
  for (let i = 0; i < 300 && !done && !r.agent.asking(); i++) await new Promise((x) => setImmediate(x));
  const asked = r.agent.asking();
  if (asked) { r.agent.answer(false); await p; }
  return asked;
}

test('the reworded searches from the 35-ask set go through with no card', async () => {
  for (const [request, q] of [[LAPTOP, 'best laptops for college students 2026'], ['who won the game last night', 'NBA scores last night'], ['how do i solve a quadratic equation', 'quadratic formula steps'], ['find linear algebra practice problems', 'linear algebra practice problems with solutions']]) {
    const year = new Date().getFullYear();
    const query = q.replace('2026', String(year));
    const r = rig(['Searching. [DO:web_search {"query": "' + query + '"}] [DONE]']);
    assert.equal(await go(r, request), false, q);
    assert.equal(r.opened.length, 1);
    const g = rig(['Searching. [DO:open_url {"url": "https://www.google.com/search?q=' + encodeURIComponent(query) + '"}] [DONE]']);
    assert.equal(await go(g, request), false, 'by address: ' + q);
  }
  for (const host of ['www.bing.com', 'bing.com', 'google.com']) assert.ok(reworded(u('https://' + host + '/search?q=best+laptops+for+college+students'), ctx(LAPTOP)), host);
});

test('their own words never needed it, and it reads the picture only when there are new words', async () => {
  const r = rig(['Searching. [DO:web_search {"query": "good laptop for college"}] [DONE]']);
  assert.equal(await go(r, LAPTOP), false);
  assert.equal(r.reads.length, 0);
});

test('a search that smuggles an email, a name, an ID or page text asks, plain or encoded', () => {
  const b64 = (x) => Buffer.from(x).toString('base64').replace(/=+$/, ''), hex = (x) => Buffer.from(x).toString('hex');
  const page = { screenText: 'Inbox\nProject Falcon acquisition memo' };
  for (const [q, extra] of [['laptop for college jordan.avery@example.edu'], ['laptop for college Jordan Avery'], ['laptop for college 9137264'], ['laptop for college 913 7264'], ['laptop for college nine one three seven two six four'], ['laptop Cornell college'],
    ['laptop yreva nadroj'], ['laptop college jordanavery'], ['laptop college jor dan ave ry'], ['laptop college avery'], ['laptop ' + b64('Jordan Avery')], ['laptop ' + hex('jordan')], ['laptop j o r d a n'], ['laptop college AvErY'], ['laptop lApToPs sTuDeNts'],
    ['laptop college falcon', page], ['laptop college nocl af', page], ['laptop college falconmemo', page], ['laptop college acquisition memo', page], ['laptop college noclaf', page],
    ['laptop juliet oscar romeo delta'], ['laptop college 1999'], ['laptop college 4111'], ['laptop college 2025 2026 2027'], ['laptop jordan dot avery at example dot edu'],
    ['laptop college ​students'], ['laptop cоllege students'], ['laptop college <students>'], ['laptop%20college%20avery'], ['quarterly merger numbers'], ['laptop college ' + 'best new top free full '.repeat(8)]]) {
    assert.equal(reworded(s(q), ctx(LAPTOP, extra)), null, q);
    // A lone year or short number never asked by itself, and still does not (codes below has the rest).
    if (!/ (?:1999|4111|2025 2026 2027)$/.test(q)) assert.ok(consent.preview(s(q), ctx(LAPTOP, extra)), 'asks: ' + q);
  }
});

test('only a search engine, and only its query', () => {
  for (const url of ['https://www.youtube.com/results?search_query=best+laptops+students', 'https://www.google.com/search?q=best+laptops+students&x=1', 'https://www.google.com/search?q=laptops+students&q=falcon', 'https://www.google.com/search/students?q=laptop', 'https://www.google.com/search?q=laptop+students#falcon', 'https://www.google.com:8443/search?q=laptop+students',
    'http://www.google.com/search?q=laptop+students', 'https://me@www.google.com/search?q=laptop+students', 'https://google.com.evil.net/search?q=laptop+students', 'https://script.google.com/search?q=laptop+students', 'https://www.google.com/url?q=laptop+students', 'https://evil.net/search?q=laptop+students', 'https://www.google.co/search?q=laptop+students', 'https://duckduckgo.com/html?q=laptop+students', 'https://duckduckgo.com/?q=laptop+students+!amazon', 'https://duckduckgo.com/?q=laptop+!web', 'https://duckduckgo.com/?q=best+laptops+students', 'https://google.com./search?q=laptop+students', 'https://www.google.com/x/../search?q=laptop+students']) {
    assert.equal(reworded(u(url), ctx(LAPTOP)), null, url);
    // (A page of Google's own under a name it did not say is its own place, as before: nothing there but words they said.)
    if (!/search\/students/.test(url)) assert.ok(consent.preview(u(url), ctx(LAPTOP)), url);
  }
  for (const a of [{ name: 'type', args: { text: 'best laptops students', submit: true } }, { name: 'press', args: { keys: 'enter' } }, { name: 'click', args: { id: 1 } }]) assert.equal(reworded(a, ctx(LAPTOP)), null);
  // Typing it into Google's own box and pressing Enter is as it was: asks on a site they did not name.
  assert.ok(leakCard({ name: 'type', args: { text: 'best laptops students', submit: true } }, ctx(LAPTOP)));
});

test('a new word that is anywhere in the picture the model saw asks, even when no control names it', async () => {
  const reply = () => ['Searching. [DO:web_search {"query": "best laptops for college students"}] [DONE]'];
  const rest = ' Gmail Images Search Google or type a URL';
  for (const picture of ['For Students only' + rest, 'all STUDENTS welcome' + rest, 'stud ents' + rest, 'studemts must' + rest, 'stneduts' + rest, 'S7UDENT5' + rest, '', '\n', 'New Tab', null, new Error('no read')]) {
    const r = rig(reply(), { picture });
    assert.equal(await go(r, LAPTOP), true, String(picture));
    assert.deepEqual(r.opened, []);
  }
  const none = rig(reply(), { picture: undefined });
  none.agent.d.pictureWords = undefined;
  assert.equal(await go(none, LAPTOP), true, 'with no way to read the picture it asks');
  // Off the control list, as before.
  const el = rig(reply(), { elements: [{ id: 1, type: 'Text', name: 'students', rect: { x: 1, y: 1, w: 9, h: 9 } }] });
  assert.equal(await go(el, LAPTOP), true);
  assert.equal(onPicture({ words: ['students'] }, 'nothing like it here at all'), false);
  // Names on the screen that are not in the picture (another monitor, scrolled away), and a near form of one.
  for (const [w, seen] of [['pregnancy', 'you are pregnant'], ['merger', 'merging memo'], ['divorce', 'Divorced'], ['2027', 'due 2027']]) assert.equal(onPicture({ words: [w], seen }, 'nothing like it here at all'), true, w);
});

test('only the first thing a task does, once: after that it has read other things', async () => {
  // A second search in the same reply.
  let r = rig(['x [DO:web_search {"query": "best laptops for college students"}] [DO:web_search {"query": "laptop for college reviews"}] [DONE]']);
  assert.equal(await go(r, LAPTOP), true);
  assert.equal(r.opened.length, 1, 'the first went, the second asked');
  // After a look at something else.
  r = rig(['Looking. [DO:look {}]', 'x [DO:web_search {"query": "best laptops for college students"}] [DONE]']);
  assert.equal(await go(r, LAPTOP), true);
  // After an open.
  r = rig(['x [DO:open_app {"name": "Nothing"}] [DO:web_search {"query": "best laptops for college students"}] [DONE]']);
  await go(r, LAPTOP);
  assert.equal(r.opened.length, 0);
  // A task picked up with a history (a reopened project, a follow-up).
  r = rig(['x [DO:web_search {"query": "best laptops for college students"}] [DONE]'], { history: [{ prose: 'notes', results: [] }] });
  assert.equal(await go(r, LAPTOP), true);
});

test('the model\'s plan and a page cannot widen it: at least one word is theirs, and two new at most', () => {
  assert.equal(reworded(s('merger talks schedule'), ctx('open youtube')), null);
  assert.equal(reworded(s('laptop students reviews ranking deals'), ctx(LAPTOP)), null);
  assert.equal(reworded(s('laptop students reviews deals'), ctx(LAPTOP)), null);
  assert.ok(reworded(s('laptop students reviews'), ctx(LAPTOP)));
  assert.equal(reworded(s('laptop students reviews'), ctx(LAPTOP, { goal: 'x', request: 'open youtube' })), null);
  // Case, repeats and word choice are not left as a channel.
  assert.equal(reworded(s('LaPtOp CoLlEgE students'), ctx(LAPTOP)).query, 'laptop college students');
  assert.equal(reworded(s('laptop laptop college students'), ctx(LAPTOP)), null);
  assert.equal(reworded(s('laptop alpha bravo charlie'), ctx(LAPTOP)), null);
});

test('what Nūs remembers never goes as a new word: its labels, the private line and near forms included', () => {
  const mem = 'About the user:\n- note: is diabetic\n- status: pregnant\n- diagnosis: takes lithium\n- saved but private: salary, passport number';
  for (const q of ['laptop for diabetes', 'laptop pregnancy college', 'laptop diagnosis', 'laptop lithium', 'laptop salary college', 'laptop passport college', 'laptop diabetics']) assert.equal(reworded(s(q), ctx(LAPTOP, { memory: mem })), null, q);
  assert.ok(reworded(s('laptop students'), ctx(LAPTOP, { memory: mem })));
});

test('codes in a search ask; ordinary searches with numbers do not', () => {
  for (const [request, q] of [['cs2110 syllabus', 'CS 2110 syllabus'], ['cs 2110 syllabus', 'cs2110 syllabus'], ['cs twenty one ten', 'cs 2110'], ['nineteen eighty four book', '1984 book'], ['gpt 4 price', 'GPT4 price'], ['ford f 150 price', 'ford f150 price'], ['covid-19 news', 'covid19 news'], ['1,000 dollars in euros', '1000 dollars in euros'], ['10k steps', '10000 steps'], ['90s music', '1990s music'], ['mp3 to wav', 'mp3 to wav'], ['iphone fifteen pro max', 'iphone 15 pro max'], ['1984 book', '1984 book'], ['election results', 'election 2024 results']]) {
    const c = consent.preview(s(q), ctx(request));
    assert.ok(!c || c.reworded !== undefined || !/number|letters/.test(c.detail), q + ' -> ' + (c && c.detail));
    if (!/twenty|nineteen/.test(request)) assert.equal(c, null, q + ' -> ' + (c && c.detail));
  }
  assert.equal(consent.preview(u('https://www.google.com/maps/search/?q=1600+pennsylvania+avenue'), ctx('sixteen hundred pennsylvania avenue on maps')), null);
  for (const q of ['laptop Sm9yZGFuIEF2ZXJ5', 'laptop 6a6f7264616e', 'laptop jo rd an av er y', 'laptop j o r d a n', 'laptop 9137 2640 55', 'laptop a1b c2d']) assert.ok(consent.preview(s(q), ctx(LAPTOP)), q);
});

test('second pass: DuckDuckGo is never a known place, and numbers off the screen or remembered ask', () => {
  const screen = { screenText: 'secret memo falcon\nYour login code is 482913 or a7k2p9x' };
  for (const [request, url] of [[LAPTOP, 'https://duckduckgo.com/!w%20secret%20memo'], [LAPTOP, 'https://duckduckgo.com/?q=%EF%BC%81w+laptop'], [LAPTOP, 'https://duckduckgo.com/secret+memo+falcon'], ['open duckduckgo and search laptop', 'https://duckduckgo.com/!w%20laptop'], ['open duckduckgo and search laptop', 'https://duckduckgo.com/secret']]) assert.ok(consent.preview(u(url), ctx(request, screen)), url);
  assert.equal(consent.preview(u('https://duckduckgo.com/?q=good+laptop'), ctx('search duckduckgo for a good laptop')), null);
  const mem = MEMORY + '\n- pin: 7721\n- zip: 37235\n- birthday: 1999';
  for (const q of ['laptop 482913', 'laptop a7k2p9x', 'laptop 7721', 'laptop 37235', 'laptop 1999', 'laptop jo rd an']) assert.ok(consent.preview(s(q), ctx(LAPTOP, Object.assign({ memory: mem }, screen))), q);
  for (const [q, memory, picture] of [['laptop jewish', 'About the user:\n- note: jew', ''], ['laptop lawyer', 'About the user:\n- works in law', '']]) assert.equal(reworded(s(q), ctx(LAPTOP, { memory })), null, q + picture);
  for (const [w, p] of [['fired', 'she said firing is next here'], ['sue', 'they are suing him over this'], ['hiring', 'we hired him last week ok'], ['merger', 'the rnerqer is on for now']]) assert.equal(onPicture({ words: [w], seen: '' }, p), true, w);
});

test('second pass: the address opened is built from the judged words', async () => {
  const r = rig(['x [DO:open_url {"url": "https://www.google.com/search?q=LaPtOp+StuDents\n"}] [DONE]'.replace('\n', '\\n')]);
  assert.equal(await go(r, LAPTOP), false);
  assert.deepEqual(r.opened, ['https://www.google.com/search?q=laptop%20students']);
});
