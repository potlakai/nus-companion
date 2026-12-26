#!/usr/bin/env node
'use strict';
// A stand-in for the two tools while they look something up: Claude Code 2.1.358 (it asks before each
// tool use) and `codex exec --json` 0.180.0. FAKE.steps is what the model does, in order.
const fs = require('fs');
const how = JSON.parse(process.env.FAKE || '{}'), args = process.argv.slice(2);
const say = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const log = (m) => fs.appendFileSync(process.env.LOG, JSON.stringify(m) + '\n');
if (args[0] === '--version') { console.log('codex-cli ' + (how.version || '0.180.0')); process.exit(0); }
log({ args, key: process.env.ANTHROPIC_API_KEY || '' });
if (args[0] === 'exec') {
  let body = '';
  process.stdin.on('data', (d) => { body += d; }).on('end', () => {
    log({ asked: body });
    // A plan that no longer takes this model says so before anything else.
    if ((how.refuses || []).includes(args[args.indexOf('-m') + 1])) { say({ type: 'turn.failed', error: { message: "The 'x' model is not supported when using Codex with a ChatGPT account." } }); return; }
    for (const item of how.steps || []) say({ type: 'item.completed', item });
    if (!how.hang) say({ type: 'turn.completed' });
  });
  if (how.hang) setInterval(() => {}, 1000);
} else {
  const steps = (how.steps || []).slice();
  const next = () => {
    const s = steps.shift();
    if (!s) { if (!how.hang) say({ type: 'result', subtype: 'success', result: how.reply }); return; }
    say({ type: 'control_request', request_id: 'r' + steps.length, request: { subtype: 'can_use_tool', tool_name: s.tool, input: s.input } });
    current = s;
  };
  let current = null, buf = '';
  say({ type: 'system', subtype: 'init', tools: how.tools || ['WebFetch', 'WebSearch'] });
  process.stdin.on('data', (d) => {
    buf += d;
    const lines = buf.split('\n'); buf = lines.pop();
    for (const line of lines) {
      const m = JSON.parse(line);
      if (m.type === 'user') { log({ asked: m.message.content }); next(); continue; }
      log({ tool: current.tool, url: current.input.url, said: m.response.response.behavior });
      if (current.results) say({ type: 'user', tool_use_result: { results: [{ content: current.results.map((url) => ({ title: 't', url })) }] } });
      next();
    }
  });
}
