'use strict';
// Every feature that asks the AI something must work the same whichever tool answers. Each
// feature has its own prompt and its own reply format (a sentence with a [POINT] tag, [DO]
// actions, JSON, marks). Here each one goes through every tool's real connection, against a
// stand-in that speaks the tool's protocol and sends the reply in small pieces, and comes out
// of the feature's own reader. What this cannot show is how well a given model follows the format.
//
// A new tool: add it to RIGS. Everything below then applies to it.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { PLANS } = require('../../src/plans/catalog');
const { toolEnv } = require('../../src/plans/find');
const { buildPointRequest, parsePointReply, validatePoint } = require('../src/guide/pointing');
const { ReplyStream } = require('../src/guide/reply-stream');
const { buildSolveRequest, parseSolveReply } = require('../src/guide/solve');
const { FAST_SYSTEM, parseFast, partialReply } = require('../src/guide/solve-stream');
const { systemFor, userTurn } = require('../src/hands/prompt');
const { AgentStream } = require('../src/hands/reply');

const SKIP = process.platform === 'win32' ? 'the stand-ins are Unix scripts' : false;
const IMAGE = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';

// make: the connection. seen(log): what reached the tool, as { system, text, image }.
const RIGS = {
  claude: { make: require('../../src/plans/claude').createClaudePlan, seen: (log) => {
    const m = log[0], image = m.message.content.find((c) => c.type === 'image');
    return { system: m.system, text: m.message.content.find((c) => c.type === 'text').text, image: image && 'data:' + image.source.media_type + ';base64,' + image.source.data };
  } },
  codex: { make: require('../../src/plans/codex').createCodexPlan, seen: (log) => {
    const input = log.find((m) => m.method === 'turn/start').params.input, image = input.find((c) => c.type === 'image');
    return { system: log.find((m) => m.method === 'thread/start').params.baseInstructions, text: input.find((c) => c.type === 'text').text, image: image && image.url };
  } },
  opencode: { make: require('../../src/plans/opencode').createOpenCodePlan, seen: (log) => {
    const { text, files } = log.find((m) => /\/prompt$/.test(m.call)).body, { value } = log.find((m) => /instructions/.test(m.call)).body;
    return { system: value.slice(value.indexOf('\n\n') + 2), text, image: files && files[0].uri };
  } },
};

async function through(id, reply, use) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-same-')), file = path.join(dir, 'log'), script = path.join(__dirname, 'fake-' + id + '.js');
  fs.writeFileSync(file, '');
  const plan = RIGS[id].make({ baseDir: dir, finder: { path: async () => script, forget() {} }, prewarm: false,
    env: () => ({ ...toolEnv(), FAKE: JSON.stringify({ reply }), LOG: file }), spawn: (cmd, args, o) => spawn(process.execPath, [cmd, ...args], o) });
  const log = () => fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l));
  try { return await use(plan, () => RIGS[id].seen(log()), log); } finally { plan.close(); }
}

const controls = [{ id: 12, type: 'Button', name: 'Insert', box: [0.1, 0.02, 0.05, 0.03] }];
const point = buildPointRequest({ task: 'add a table', window: { title: 'Résumé' }, elements: controls });
const solve = buildSolveRequest({ window: { title: 'Homework' }, ocrText: '2x + 3 = 11' });
const solved = { found: true, problem: 'Solve 2x + 3 = 11', steps: [{ title: 'Subtract 3', body: '2x = 8' }, { title: 'Divide by 2', body: 'x = 4' }], answer: 'x = 4', check: '2 × 4 + 3 = 11', confidence: 0.95 };

const FEATURES = {
  'a spoken answer': { system: 'You are Pip.', text: 'What is the capital of Peru?', reply: 'Lima. It sits on the coast, and café is a word there too.',
    check: (text, pieces) => { const rs = new ReplyStream(), said = []; for (const p of pieces) for (const e of rs.feed(p)) said.push(e); for (const e of rs.end()) said.push(e); assert.ok(said.length >= 1); assert.match(said.map((e) => e.text).join(' '), /^Lima\./); assert.match(text, /café/); } },
  'pointing, and each step of a walkthrough': { ...point, image: IMAGE, reply: 'Click Insert, top left. [POINT:12] [CONF:0.9]',
    check: (text) => { const v = validatePoint(parsePointReply(text), controls); assert.equal(v.ok, true); assert.deepEqual([v.reply.target.id, v.reply.instruction], [12, 'Click Insert, top left.']); } },
  'pointing at something not in the list': { ...point, image: IMAGE, reply: 'Click Export. [POINT:0.8,0.1,0.1,0.05:Export] [CONF:0.8]',
    check: (text) => { const v = validatePoint(parsePointReply(text), []); assert.equal(v.ok, true); assert.equal(v.reply.target.label, 'Export'); assert.equal(v.reply.target.x, 0.8); } },
  'a homework walkthrough': { system: solve.system, text: solve.text, image: IMAGE, reply: JSON.stringify(solved),
    check: (text) => { const v = parseSolveReply(text); assert.equal(v.reason, 'solved'); assert.equal(v.reply.steps.length, 2); assert.equal(v.reply.answer, 'x = 4'); assert.equal(partialReply(text.slice(0, 120)).problem, solved.problem); } },
  'a homework walkthrough wrapped in a code fence': { system: solve.system, text: solve.text, image: IMAGE, reply: 'Here it is:\n```json\n' + JSON.stringify(solved, null, 2) + '\n```',
    check: (text) => { assert.equal(parseSolveReply(text).reason, 'solved'); assert.equal(partialReply(text).steps.length, 2); } },
  'the quick homework answer': { system: FAST_SYSTEM, text: 'Reply with the JSON object only.', image: IMAGE, reply: '{"found":true,"problem":"2x + 3 = 11","answer":"x = 4","confidence":0.9}',
    check: (text) => assert.equal(parseFast(text).answer, 'x = 4') },
  'Pip clicking and typing for you': { system: systemFor('darwin'), text: userTurn({ goal: 'write hello', elements: [], window: { title: 'TextEdit' } }), image: IMAGE,
    reply: '[GOAL: write hello] Writing it now. [DO:click {"x": 0.42, "y": 0.31, "label": "Page"}] [DO:type {"text": "Hello [you], \\"friend\\"\\nBye"}] Done, it says hello. [DONE]',
    check: (text, pieces) => {
      const rs = new AgentStream(), said = [];
      for (const p of pieces) said.push(...rs.feed(p)); said.push(...rs.end());
      const t = rs.tags();
      assert.deepEqual(t.actions, [{ name: 'click', args: { x: 0.42, y: 0.31, label: 'Page' } }, { name: 'type', args: { text: 'Hello [you], "friend"\nBye' } }]);
      assert.equal(t.done, true); assert.equal(t.goal, 'write hello'); assert.ok(!/\[|DO:/.test(said.join(' ')), 'no tag is read out loud');
    } },
};

test('every tool in the catalog is held to this', () => {
  assert.deepEqual(Object.keys(RIGS), Object.keys(PLANS));
  for (const p of Object.values(PLANS)) for (const key of ['name', 'title', 'tool', 'short', 'command', 'company', 'needs', 'install', 'update', 'help']) assert.ok(p[key], p.id + ' has no ' + key);
});

// The pictures of one question, as each tool gets them.
const pictures = {
  claude: (log) => log[0].message.content.filter((c) => c.type === 'image').map((c) => c.source.data),
  codex: (log) => log.find((m) => m.method === 'turn/start').params.input.filter((c) => c.type === 'image').map((c) => c.url.split(',')[1]),
  opencode: (log) => log.find((m) => /\/prompt$/.test(m.call)).body.files.map((f) => f.uri.split(',')[1]),
};
const title = (id) => PLANS[id].name;
for (const id of Object.keys(RIGS)) test(title(id) + ': a close-up goes after the picture of the window', { skip: SKIP }, async () => {
  await through(id, 'ok then', async (plan, _seen, log) => {
    await plan.ask('What is the exponent?', { system: 'Answer.', image: IMAGE, closeUp: 'data:image/jpeg;base64,/9j/BBBB', fast: true, model: 'quick', onDelta: () => {} });
    assert.deepEqual(pictures[id](log()), [IMAGE.split(',')[1], '/9j/BBBB']);
    assert.match(JSON.stringify(log()), /What is the exponent\?/);
  });
});
for (const id of Object.keys(RIGS)) {
  for (const [name, f] of Object.entries(FEATURES)) {
    test(title(id) + ': ' + name, { skip: SKIP }, async () => {
      await through(id, f.reply, async (plan, seen) => {
        const pieces = [];
        const r = await plan.ask(f.text, { system: f.system, image: f.image, fast: true, model: 'quick', onDelta: (t) => pieces.push(t) });
        assert.equal(r.text, f.reply, 'the whole reply, unchanged');
        assert.equal(pieces.join(''), f.reply, 'the same words, as they came');
        assert.ok(pieces.length > 1, 'it streamed');
        f.check(r.text, pieces);
        const got = seen();
        assert.equal(got.system, f.system, 'the instructions arrive unchanged');
        assert.equal(got.text, f.text, 'the question arrives unchanged');
        assert.equal(got.image, f.image, 'and the screenshot');
      });
    });
  }
  test(title(id) + ': two asks at once do not mix, and stopping one leaves the other', { skip: SKIP }, async () => {
    await through(id, undefined, async (plan) => {
      const ctl = new AbortController(), a = [], b = [];
      const [ra, rb] = await Promise.all([plan.ask('first', { signal: ctl.signal, onDelta: (t) => { a.push(t); if (a.length === 2) ctl.abort(); } }), plan.ask('second', { onDelta: (t) => b.push(t) })]);
      assert.equal(ra.error, 'aborted'); assert.equal(a.length, 2);
      assert.equal(rb.text, 'w1 w2 w3 w4 w5 '); assert.equal(b.join(''), rb.text);
    });
  });
}
