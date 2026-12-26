#!/usr/bin/env node
'use strict';
// Does the free option really work on this computer? Run it after changing the
// OpenCode version in src/plans/opencode-install.js, or when a new OpenCode comes out:
//   node scripts/check-opencode.js
// It installs the app's own copy into a new temporary folder, asks a real free model
// a few small questions (no screen, nothing personal), stops one answer, then does the
// same with the OpenCode already here. The app and its settings are never touched.
// The app's own copy runs only on a Mac with Apple Silicon.
const fs = require('fs'), os = require('os'), path = require('path'), src = path.join(__dirname, '..');
const { installer } = require(src + '/src/plans/opencode-install'), { createOpenCodePlan } = require(src + '/src/plans/opencode'), { createFinder, toolEnv } = require(src + '/src/plans/find');
const RED = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAT0lEQVR42u3PQQkAAAgEsItw/dMZxQi+hcEKLNO+FgEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQGBywLQTQDx3uY1cQAAAABJRU5ErkJggg==';
// "Solve for x:  2x + 3 = 11", black on white.
const SUM = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAaQAAABuAQAAAABAM1r+AAACEElEQVR42u2XsW4TQRCGvztbjiWs2BINSJFzeQKgS4GUfRQewR0uQrKESFAgxbwA8CgnFIkgUaSmOtlp0qA7K4WNzvtT7MV2HCdSaNlp/r25/XZ3Zmel3Ug83IqYf7FABSpQgQpUoAL1f1PnAJw+gIqAFAAz9886VaPu7yUMV6jZovPW3H91VdGzO6jyILv+ShaXnspX9i3A16VleGr6FugALN2p4s2qcQzAQMmtbNjb8dYBZJnG1SJuzIVUSKmeavudJhupe6GT0XdJxclI7lByh5JUaKSF5X4oY4TeAMbk7PrhKnEUkSGucrlYoVA3Q92+bbzuZr/hwv+6uHe/moYd4OUxjh06JGe7wDg581tg20rJyVao+pkzvcRNY3Cml1AOADIvPL5jrtoUVMf6+jC0E4DTdsLRETfjWc58tm+hHAP71oEzAB+88GsdVQe2UiCaxYfe1bTA7HnTciBoV92aq3PF0KEPlNCBCUBpJtUYAGRVed88KdaMa7KAteQWuLT5dcUUkVkT12DF1QAYern/VHbji/lZyVLgpxfOoa10DTVxCJr8IULAD4CBFybTKrrOMhWJb88+QvxpyOb4kS3fk0BGkiVkwJAuwKCXLBVHgZThKN32pKbCMZXb+7wnR2PviyTlNUnKecVKzT/ZiGpAvQVRDZzJYS6t1rpsROFNFKhABSpQgQpUoAIVqCX7C9Tt5Mu/rzKtAAAAAElFTkSuQmCC';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-opencode-')), alive = (p) => { try { process.kill(p, 0); return true; } catch { return false; } };
const { buildPointRequest, parsePointReply, validatePoint } = require(src + '/companion/src/guide/pointing'), { buildSolveRequest, parseSolveReply } = require(src + '/companion/src/guide/solve');
const MENU = [{ id: 11, type: 'Button', name: 'Home', box: [0.05, 0.02, 0.05, 0.03] }, { id: 12, type: 'Button', name: 'Insert', box: [0.1, 0.02, 0.05, 0.03] }];
async function run(name, file) {
  const base = path.join(tmp, name); fs.mkdirSync(base);
  const p = createOpenCodePlan({ finder: { path: async () => file, forget() {} }, baseDir: base, env: toolEnv, log: (m) => console.log(name, 'log', m) });
  const say = async (what, f) => { const t = Date.now(); console.log(name, what, JSON.stringify(await f()), Date.now() - t + 'ms'); };
  let pid = 0;
  try {
    await say('status', () => p.status());
    try { pid = Number(fs.readFileSync(path.join(base, 'opencode.pid'), 'utf8')); } catch {}
    await say('one word', () => p.ask('Reply with exactly the word OK and nothing else.', { fast: true }));
    await say('picture', () => p.ask('What color fills this picture? One word.', { image: RED, system: 'You are Pip. Answer in plain words.' }));
    for (const [what, q, image, parse] of [
      ['pointing', buildPointRequest({ task: 'add a table', window: { title: 'Letter' }, elements: MENU }), RED, (t) => { const v = validatePoint(parsePointReply(t), MENU); return v.ok && v.reply.target ? 'read as ' + v.reply.target.name : 'NOT READ'; }],
      ['homework', buildSolveRequest({ window: { title: 'Homework' } }), SUM, (t) => { const v = parseSolveReply(t); return v.reason + ', answer ' + (v.reply && v.reply.answer); }],
    ]) await say(what, async () => { const r = await p.ask(q.text, { system: q.system, image }); return { ...r, app: r.text ? parse(r.text) : 'no text' }; });
    const c = new AbortController(); let n = 0;
    await say('stop', () => p.ask('Count from 1 to 200, one number per line.', { signal: c.signal, onDelta: () => { if (++n === 3) c.abort(); } }));
    const at = n; await new Promise((r) => setTimeout(r, 1500)); console.log(name, 'words after stop', n - at);
  } finally { p.close(); await new Promise((r) => setTimeout(r, 1000)); console.log(name, 'still running after Off', pid ? alive(pid) : 'never started'); }
}
(async () => {
  let last = '';
  try { const t = Date.now(), file = await installer(tmp).install(new AbortController().signal, (m) => { last = m; }); console.log('download ok', last, Date.now() - t + 'ms'); await run('private', file); } catch (e) { console.log('private FAILED', last, e.message); }
  const own = await createFinder('opencode').path(); console.log('own copy', own); if (own) await run('own', own);
  fs.rmSync(tmp, { recursive: true, force: true });
})();
