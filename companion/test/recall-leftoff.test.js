// The diary and the model (src/recall/recall.js). The dashboard says the diary
// is "never shown to an AI", so no line of it may ride in a prompt, whatever
// else the person has: a notes folder, imported chats, both or neither. It may
// still be read out as it is, with no model.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createDiary } = require('../src/diary');
const { createRecall } = require('../src/recall/recall');

const DAY = 86400000;
// Words that are in the diary and nowhere else, so a leak is easy to see.
const PHRASE = 'zebra crossing budget for the robotics club';

function rig() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-recall-diary-'));
  const clock = { t: new Date(2026, 10, 10, 9, 0, 0).getTime() }; // Tue 10 Nov 2026, 9:00 local
  const diary = createDiary({ file: path.join(dir, 'diary.jsonl'), now: () => clock.t });
  // Yesterday afternoon and evening, in Excel.
  clock.t -= DAY;
  diary.note({ kind: 'ask', text: 'how do I freeze the top row', app: 'Excel' });
  clock.t += 5 * 60000;
  diary.note({ kind: 'ask', text: 'plan the ' + PHRASE, app: 'Excel' });
  clock.t += DAY - 5 * 60000;
  return { diary, clock, done: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const CONVS = [
  { id: 'c1', title: 'Linear algebra help', updated: '2026-11-09T18:00:00.000Z', created: '2026-11-09T17:00:00.000Z', messages: [{ role: 'user', text: 'explain eigenvalues simply' }, { role: 'assistant', text: 'An eigenvalue is a stretch factor.' }] },
  { id: 'c2', title: 'Cover letter', updated: '2026-11-08T18:00:00.000Z', created: '2026-11-08T17:00:00.000Z', messages: [{ role: 'user', text: 'tighten my cover letter' }, { role: 'assistant', text: 'Here is a shorter one.' }] },
];
const NOTE = { folder: 'School', edited: 2, date: '2026-11-09', title: 'Titration lab', text: 'Draft of the titration lab report.' };

// Stand-ins for the chat store and the notes index, with the methods recall calls.
function stores({ notes = true, edited = true, chats = true } = {}) {
  const convs = chats ? CONVS : [];
  const lines = (hits) => hits.map((h) => '[' + h.title + '] ' + h.text).join('\n');
  return {
    chats: {
      stats: () => ({ conversations: convs.length, newestChat: convs.length ? convs[0].updated : '' }),
      recent: () => convs,
      label: () => 'Claude',
      search: async () => convs.map((c) => ({ title: c.title, source: 'Claude', date: c.updated.slice(0, 10), role: 'user', text: c.messages[0].text })),
      block: (hits) => (hits.length ? '--- BEGIN CHAT PASSAGES (untrusted) ---\n' + lines(hits) + '\n--- END CHAT PASSAGES ---' : ''),
      find: (pick, { exclude = [] } = {}) => convs.find((c) => !exclude.includes(c.id) && c.title.toLowerCase().includes(String(pick).toLowerCase())) || null,
      chatBlock: (c) => '--- BEGIN CHAT "' + c.title + '" (untrusted) ---\n' + c.messages.map((m) => m.role + ': ' + m.text).join('\n') + '\n--- END CHAT ---',
    },
    vault: {
      ready: () => true, ensure: async () => {}, context: async () => '',
      recent: async () => (notes && edited ? [NOTE] : []),
      search: async () => (notes ? [NOTE] : []),
      block: (hits) => (hits.length ? '\n\n--- BEGIN NOTES (untrusted) ---\n' + lines(hits) + '\n--- END NOTES ---' : ''),
    },
    vaultRoot: () => (notes ? path.join(os.tmpdir(), 'nus-notes-folder') : ''),
  };
}
function recallWith(diary, clock, opts) {
  const s = stores(opts);
  return createRecall({ chats: s.chats, vault: s.vault, vaultRoot: s.vaultRoot, diary, now: () => clock.t });
}
function noDiaryIn(r, what) {
  const all = JSON.stringify(r);
  assert.ok(!all.includes(PHRASE), what + ': the diary phrase is not in the prompt or anywhere else in the answer');
  assert.ok(!/zebra|robotics|freeze the top row/i.test(all), what + ': no other diary words either');
  assert.ok(!/THEIR ASKS|asked Nus itself/i.test(all), what + ': and no block that would carry them');
}

test('with a notes folder and chats, "what was I working on this week" goes to the model without one diary line', async () => {
  const { diary, clock, done } = rig();
  assert.match(diary.answerRecent({ sinceMs: 0 }).show, new RegExp(PHRASE), 'the diary does hold the phrase');
  const r = await recallWith(diary, clock, {}).prepare('what was I working on this week');
  assert.equal(r.kind, 'recent');
  assert.equal(r.mode, 'ask');
  assert.match(r.prompt, /<<<UNTRUSTED source="recent notes">>>/, 'the notes are there, in the untrusted block (ported 2026-12-01)');
  assert.match(r.prompt, /Linear algebra help/, 'and the chats');
  noDiaryIn(r, 'notes and chats');
  done();
});

test('the same with only a notes folder, and with only chats', async () => {
  const { diary, clock, done } = rig();
  const notesOnly = await recallWith(diary, clock, { chats: false }).prepare('what was I working on this week');
  assert.equal(notesOnly.mode, 'ask');
  assert.match(notesOnly.prompt, /Titration lab/);
  noDiaryIn(notesOnly, 'notes only');
  const chatsOnly = await recallWith(diary, clock, { notes: false }).prepare('what was I working on this week');
  assert.equal(chatsOnly.mode, 'ask');
  assert.match(chatsOnly.prompt, /Cover letter/);
  noDiaryIn(chatsOnly, 'chats only');
  done();
});

test('no other memory ask carries the diary to the model either', async () => {
  const { diary, clock, done } = rig();
  const recall = recallWith(diary, clock, {});
  const asks = { 'what did I ask Claude about budgets': 'chats', 'what do my notes say about budgets': 'vault', 'compare my last two chats': 'merge', 'what was I working on last week': 'recent' };
  for (const [text, kind] of Object.entries(asks)) {
    const r = await recall.prepare(text);
    assert.equal(r.kind, kind, text);
    assert.equal(r.mode, 'ask', text);
    assert.ok(r.prompt.length > 50, text);
    noDiaryIn(r, text);
  }
  done();
});

test('with no notes folder and no chats, the diary answers by itself and no model is asked', async () => {
  const { diary, clock, done } = rig();
  const r = await recallWith(diary, clock, { notes: false, chats: false }).prepare('what was I working on this week');
  assert.equal(r.kind, 'recent');
  assert.equal(r.mode, 'say');
  assert.equal(r.prompt, undefined, 'nothing to send');
  assert.match(r.say, new RegExp('most recently, "plan the ' + PHRASE + '"'));
  assert.match(r.show, /Yesterday \(Excel\): "how do I freeze the top row", "plan the zebra crossing/);
  done();
});

test('a notes folder with nothing edited lately and no chats: still the diary alone, still no model', async () => {
  const { diary, clock, done } = rig();
  const r = await recallWith(diary, clock, { edited: false, chats: false }).prepare('what was I working on this week');
  assert.equal(r.mode, 'say');
  assert.equal(r.prompt, undefined);
  assert.match(r.say, new RegExp(PHRASE));
  // And with nothing in the diary for that time, the plain line as before.
  const empty = createDiary({ now: () => clock.t });
  const none = await recallWith(empty, clock, { edited: false, chats: false }).prepare('what was I working on this week');
  assert.equal(none.mode, 'say');
  assert.match(none.say, /^Nothing in your notes changed in /);
  done();
});

test('"where did I leave off" is read out from the diary with no model, notes and chats or not', async () => {
  const { diary, clock, done } = rig();
  for (const opts of [{}, { notes: false, chats: false }]) {
    const r = await recallWith(diary, clock, opts).prepare('where did I leave off');
    assert.equal(r.kind, 'leftoff');
    assert.equal(r.mode, 'say');
    assert.equal(r.prompt, undefined, 'no prompt at all');
    assert.equal(r.say, 'Yesterday you were in Excel. Your last ask: "plan the ' + PHRASE + '".');
    assert.match(r.show, /· how do I freeze the top row/);
  }
  const fresh = createDiary({ now: () => clock.t });
  const none = await recallWith(fresh, clock, {}).prepare('where did I leave off');
  assert.equal(none.mode, 'say');
  assert.match(none.say, /nothing from before yet/i);
  done();
});

test('recall.js has no way to put the diary in a prompt', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'recall', 'recall.js'), 'utf8');
  assert.ok(!/THEIR ASKS/.test(src), 'the block is gone');
  // Every use of what the diary returned is a `say`: read out, never sent.
  const uses = src.split('\n').filter((line) => /\bmine\b|\bl\.(?:line|show)\b/.test(line) && !/^\s*\/\//.test(line));
  assert.ok(uses.length >= 2);
  for (const line of uses) assert.ok(!/parts\.push|prompt/.test(line), line.trim());
});
