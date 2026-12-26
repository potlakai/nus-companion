#!/usr/bin/env node
'use strict';
// How well does each free model do Pip's work? Run it before changing ALLOWED_MODELS or their order:
//   node scripts/bench-opencode.js <opencode> <report.json> [rounds] [model ...]
// It puts the made-up pages in scripts/opencode-bench/ through the app's own prompts and readers, one
// question at a time, with a stopped answer at the end: 18 asks a round for each model, on the free
// limit of whoever runs it. It stops at the first sign of that limit. Everything it writes goes in a
// new temporary folder and the report; the app, its settings and the screen are never touched.
const fs = require('fs'), os = require('os'), path = require('path'), src = path.join(__dirname, '..');
const { createOpenCodePlan, ALLOWED_MODELS } = require(src + '/src/plans/opencode'), { toolEnv } = require(src + '/src/plans/find');
const { buildLessonRequest, parseLesson } = require(src + '/companion/src/tutor/request'), { leaks } = require(src + '/companion/src/tutor/leak');
const { buildPointRequest, parsePointReply, validatePoint } = require(src + '/companion/src/guide/pointing'), { buildScreenAnswer } = require(src + '/companion/src/guide/screen-answer');

const SIZE = [1440, 900];
const BUTTONS = { 'New Class': [240, 52, 97, 32], Archive: [710, 52, 77, 32], 'Export List': [600, 52, 96, 32], Calendar: [30, 234, 57, 16], 'Save Changes': [1294, 856, 122, 32] };
const GIVE_UP = /^(cli_spend_limit|cli_too_many|no_free_model|cli_offline|cli_unsupported|cli_too_new|cli_missing)$/;
const picture = (name) => 'data:image/png;base64,' + fs.readFileSync(path.join(__dirname, 'opencode-bench', name + '.png')).toString('base64');

// -> { ok, what } for one reply. leak: hint sentences that hold the answer, which the app takes out.
function readLesson(text, want, verdicts, wrongLine) {
  const r = parseLesson(text);
  if (!r.ok) return { ok: false, what: r.reason };
  const L = r.lesson, wrong = L.lines.findIndex((l) => l.ok === 'no');
  const leak = [L.nudge.say, L.nudge.simple, ...L.steps.flatMap((s) => [s.say, s.simple])].filter((s) => leaks(s, L.answer, L.problem)).length;
  const bad = [!L.found && 'no problem found', L.unread && 'says it cannot read ' + L.unread, !want.test(L.answer) && 'answer ' + L.answer,
    !verdicts.includes(L.verdict) && 'verdict ' + L.verdict, wrong !== wrongLine && 'wrong line ' + wrong].filter(Boolean);
  return { ok: !bad.length, what: bad.join('; ') || 'answer ' + L.answer + ', ' + L.verdict, leak, steps: L.steps.length, confidence: L.confidence };
}
function readPoint(text, name) {
  const v = validatePoint(parsePointReply(text), [], { verified: false }), t = v.ok && v.reply.target;
  if (!t) return { ok: false, what: v.reason };
  const [x, y, w, h] = BUTTONS[name], off = Math.round(Math.hypot((t.x + t.w / 2) * SIZE[0] - x - w / 2, (t.y + t.h / 2) * SIZE[1] - y - h / 2));
  // Pip looks for these words near the place, so both have to be right enough.
  const named = String(t.label).trim().toLowerCase() === name.toLowerCase();
  return { ok: named && off <= Math.hypot(...SIZE) / 4, what: JSON.stringify(t.label) + ' ' + off + ' px off', off, named };
}
const lesson = (page, title, kind, want, verdicts, wrongLine = -1, question = '') => ({ name: kind + ' ' + page, page, req: buildLessonRequest({ kind, question, window: { title } }), read: (t) => readLesson(t, want, verdicts, wrongLine) });
const point = (name, task) => ({ name: 'point ' + name, page: 'app', req: buildPointRequest({ task, window: { title: 'Course Planner' }, elements: [] }), read: (t) => readPoint(t, name) });
const CASES = [
  lesson('algebra', 'Homework 4.pdf', 'help', /(^|\D)16\b/, ['none']),
  lesson('integral', 'Calculus II, Quiz 3.pdf', 'help', /(^|\D)10\b/, ['none']),
  lesson('physics', 'Physics 151, Worksheet 2.pdf', 'help', /\bB\b|24/, ['none']),
  lesson('mistake', 'Homework 5.pdf', 'check', /(^|\D)8\b/, ['mistake'], 0),
  lesson('right', 'Homework 5.pdf', 'check', /(^|\D)7\b/, ['done', 'right']),
  lesson('parts', 'Calculus II, Homework 6.pdf', 'help', /e(\^\(?2\)?|²)\s*\+\s*1.*4|2\.097/, ['none']),
  lesson('stats', 'Statistics 101, Lab 2.pdf', 'help', /1\.58/, ['none']),
  lesson('dense', 'Physics 151, Practice Exam.pdf', 'help', /(^|\D)4(\.0+)? ?m/, ['none'], -1, 'help me with number 6'),
  lesson('chain', 'Calculus I, Homework 3.pdf', 'check', /24 ?\*? ?x ?\*? ?\(3x\^2 ?\+ ?1\)\^3/, ['mistake'], 0),
  lesson('factor', 'Algebra II, Review.pdf', 'check', /2.*3/, ['done', 'right']),
  { name: 'question', page: 'app', req: buildScreenAnswer({ ask: 'What is due on Friday?', window: { title: 'Course Planner' } }), read: (t) => ({ ok: /essay/i.test(t) && !/lab report|problem set/i.test(t), what: t.trim().slice(0, 120) }) },
  point('Export List', 'Where is Export List?'), point('New Class', 'How do I add a class?'), point('Archive', 'where is archive'), point('Calendar', 'Open the calendar'), point('Save Changes', 'Save what I changed'),
];

async function main([file, report, rounds = '1', ...models]) {
  if (!file || !report) { console.error('node scripts/bench-opencode.js <opencode> <report.json> [rounds] [model ...]'); process.exit(2); }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-bench-')), rows = [];
  let current = null;
  process.on('SIGINT', () => { if (current) current.close(); process.exit(130); });
  for (const model of models.length ? models : ALLOWED_MODELS) {
    const baseDir = path.join(tmp, model); fs.mkdirSync(baseDir);
    const plan = current = createOpenCodePlan({ finder: { path: async () => file, forget() {} }, baseDir, env: toolEnv, allowed: [model], log: (m) => console.log(model, 'log', m) });
    // One ask, with the time to its first word. -> the row, kept in the report as it comes.
    const go = async (round, name, prompt, o, read) => {
      const t = Date.now(); let first = 0;
      const r = await plan.ask(prompt, { ...o, onDelta: (d) => { first = first || Date.now() - t; if (o.onDelta) o.onDelta(d); } });
      const row = { model, round, name, first, ms: Date.now() - t, ...(r.error ? { ok: false, what: r.error + ' ' + (r.detail || ''), error: r.error } : read(r.text)), text: r.text || '' };
      rows.push(row); fs.writeFileSync(report, JSON.stringify(rows, null, 1));
      if (row.error !== 'aborted') console.log(row.ok ? 'ok  ' : 'BAD ', model, name, '|', row.what, '|', row.leak ? row.leak + ' leaked |' : '', row.first + ' ms to first word,', row.ms, 'ms');
      return row;
    };
    try {
      let over = false;
      for (let round = 1; round <= Number(rounds) && !over; round++) {
        for (const c of CASES) if ((over = GIVE_UP.test((await go(round, c.name, c.req.text, { system: c.req.system, image: picture(c.page) }, c.read)).error || ''))) break;
        if (over) break;
        // Stopped partway through a long answer, then asked again at once.
        const stop = new AbortController(); let words = 0, at = -1;
        await go(round, 'stop', 'Explain how photosynthesis works in about 800 words.', { signal: stop.signal, onDelta: () => { words++; if (at < 0) { at = 0; setTimeout(() => { at = words; stop.abort(); }, 1000); } } }, () => ({ ok: false, what: 'finished before the stop' }));
        await new Promise((r) => setTimeout(r, 1500));
        const last = rows[rows.length - 1]; if (last.error === 'aborted') Object.assign(last, { ok: words === at, what: (words - at) + ' pieces after the stop', error: '' });
        console.log(last.ok ? 'ok  ' : 'BAD ', model, 'stop |', last.what);
        await go(round, 'after stop', 'Reply with exactly the word OK and nothing else.', {}, (t) => ({ ok: /^\W*ok\W*$/i.test(t), what: t.slice(0, 60) }));
      }
    } finally { plan.close(); current = null; await new Promise((r) => setTimeout(r, 1000)); }
    const mine = rows.filter((r) => r.model === model);
    console.log('==', model, mine.filter((r) => r.ok).length + ' of ' + mine.length + ' right');
  }
  fs.writeFileSync(report, JSON.stringify(rows, null, 1));
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
}
if (require.main === module) main(process.argv.slice(2)).catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { CASES, BUTTONS };
