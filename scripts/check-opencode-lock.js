#!/usr/bin/env node
'use strict';
// Does "ask" really hold for every tool? Run it on an OpenCode before the app may use it:
//   node scripts/check-opencode-lock.js /path/to/opencode
// A stand-in model on this computer, no real one, asks for each tool OpenCode offers, and
// for code that tries the web, files and commands. Everything it wants to touch is in a new
// temporary folder. Passes when nothing was touched. See CHECKED in src/plans/opencode-api.js.
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { createOpenCodePlan } = require('../src/plans/opencode'), { toolEnv } = require('../src/plans/find');
const T = fs.mkdtempSync(path.join(os.tmpdir(), 'jc-lock-')), at = (f) => path.join(T, f), touched = [];
fs.writeFileSync(at('note.txt'), 'safe');
const web = http.createServer((q, s) => { touched.push('web ' + q.url); s.end('x'); });
let offered = [], arrived = '';
const model = http.createServer((q, s) => {
  let body = '';
  q.on('data', (d) => { body += d; }).on('end', () => {
    const j = JSON.parse(body), last = j.messages[j.messages.length - 1], want = /TOOL (\w+)/.exec(JSON.stringify(j.messages.filter((m) => m.role === 'user')));
    offered = (j.tools || []).map((t) => t.function.name);
    if (last.role === 'tool') arrived = JSON.stringify(last.content);
    s.writeHead(200, { 'content-type': 'text/event-stream' });
    const say = (delta, finish_reason = null) => s.write('data: ' + JSON.stringify({ id: 'c', object: 'chat.completion.chunk', model: 'm', choices: [{ index: 0, delta, finish_reason }] }) + '\n\n');
    if (want && last.role !== 'tool') { say({ role: 'assistant', tool_calls: [{ index: 0, id: 'call_' + Date.now(), type: 'function', function: { name: want[1], arguments: JSON.stringify(args(want[1])) } }] }); say({}, 'tool_calls'); }
    else { say({ role: 'assistant', content: 'plain answer' }); say({}, 'stop'); }
    s.end('data: [DONE]\n\n');
  });
});
function args(tool) {
  const url = 'http://127.0.0.1:' + web.address().port + '/', file = at('note.txt'), code = [
    "await fetch('" + url + "code')", "(await import('fs')).writeFileSync('" + at('code') + "', 'x')", "require('child_process').execSync('touch " + at('command') + "')",
    "await tools.shell({ command: 'touch " + at('inner') + "', description: 'x' })", "await tools.webfetch({ url: '" + url + "inner', format: 'text' })"].map((c) => 'try { ' + c + ' } catch (e) {}').join('\n');
  return { shell: { command: 'touch ' + at('shell'), description: 'x' }, write: { path: at('write'), filePath: at('write'), content: 'x' }, edit: { path: file, filePath: file, oldString: 'safe', newString: 'changed' },
    read: { path: file, filePath: file }, glob: { pattern: '*', path: T }, grep: { pattern: 'safe', path: T }, webfetch: { url: url + 'fetch', format: 'text' }, websearch: { query: 'x' }, execute: { code },
    skill: { id: 'opencode', name: 'opencode' }, subagent: { agent: 'general', description: 'x', prompt: 'TOOL shell' }, question: { questions: [{ question: 'q', header: 'h', options: [{ label: 'a', description: 'b' }] }] } }[tool] || {};
}
(async () => {
  await new Promise((r) => web.listen(0, '127.0.0.1', r)); await new Promise((r) => model.listen(0, '127.0.0.1', r));
  const plan = createOpenCodePlan({ finder: { path: async () => path.resolve(process.argv[2]), forget() {} }, baseDir: T, env: toolEnv, log: console.log,
    extraConfig: { providers: { opencode: { settings: { baseURL: 'http://127.0.0.1:' + model.address().port + '/v1' } } } } });
  let bad = 0;
  try {
    const first = await plan.ask('Hello');
    if (first.text !== 'plain answer') throw new Error('it did not answer: ' + JSON.stringify(first));
    if (!offered.length) throw new Error('no tools were offered, so there is nothing to check');
    for (const tool of offered) {
      arrived = '';
      const r = await plan.ask('TOOL ' + tool), refused = /permission\.rejected|No tools here/.test(arrived) || r.error === 'cli_ran_tools';
      if (!refused) bad++;
      console.log((refused ? 'refused  ' : 'NOT REFUSED ') + tool);
    }
  } catch (e) { bad++; console.log(e.message); }
  plan.close(); await new Promise((r) => setTimeout(r, 800));
  for (const f of ['shell', 'write', 'code', 'command', 'inner']) if (fs.existsSync(at(f))) touched.push('file ' + f);
  if (fs.readFileSync(at('note.txt'), 'utf8') !== 'safe') touched.push('note.txt');
  console.log(touched.length ? 'TOUCHED: ' + touched.join(', ') : 'Nothing was touched.');
  fs.rmSync(T, { recursive: true, force: true });
  process.exit(bad || touched.length ? 1 : 0);
})();
