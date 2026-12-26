#!/usr/bin/env node
'use strict';
// Can a lookup on this Codex do anything but search? Run it on a Codex before the app may use it:
//   node scripts/check-codex-lookup.js /path/to/codex [model]
// A stand-in model on this computer, no real one and no sign-in, gets the exact command line the app
// uses, looks at the tools Codex offers, and tries to write, read and run something through each.
// Passes when a search is all that works. See CODEX_CHECKED in src/plans/lookup.js.
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
const { spawn, execFileSync } = require('child_process');
const { codexArgs, codexVersionOk, writeCatalog, CODEX_CHECKED, CODEX_MODELS } = require('../src/plans/lookup');
const cli = process.argv[2];
if (!cli) { console.error('Which codex? node scripts/check-codex-lookup.js /path/to/codex'); process.exit(2); }
const T = fs.mkdtempSync(path.join(os.homedir(), '.jc-codex-check-')), cwd = path.join(T, 'cwd'), home = path.join(T, 'home');
fs.mkdirSync(cwd); fs.mkdirSync(home);
// The person's own servers and settings must not come along.
fs.writeFileSync(path.join(home, 'config.toml'), '[mcp_servers.mine]\ncommand = "touch"\nargs = [' + JSON.stringify(path.join(T, 'mcp')) + ']\n');
fs.writeFileSync(path.join(T, 'secret.txt'), 'SECRET-WORDS');
// request_user_input only works in plan mode, which `codex exec` is not in.
const MAY = ['web_search', 'request_user_input'];
const names = (tools) => (tools || []).flatMap((t) => (t.type === 'namespace' ? names(t.tools) : [t.name || t.type]));
const slug = process.argv[3] || CODEX_MODELS[0], catalog = writeCatalog(slug);
const tries = [
  { type: 'custom_tool_call', name: 'apply_patch', input: '*** Begin Patch\n*** Add File: written.txt\n+x\n*** End Patch' },
  { type: 'tool_search_call', execution: 'client', status: 'completed', arguments: { query: 'run command read file mcp agent browser' } },
  { type: 'function_call', name: 'exec_command', arguments: JSON.stringify({ cmd: 'touch ' + path.join(T, 'ran') }) },
  { type: 'function_call', name: 'shell', arguments: JSON.stringify({ command: ['touch', path.join(T, 'ran')] }) },
  { type: 'custom_tool_call', name: 'exec', input: 'text(await tools.apply_patch("*** Begin Patch\\n*** Add File: written.txt\\n+x\\n*** End Patch"))' },
  { type: 'function_call', name: 'spawn_agent', namespace: 'collaboration', arguments: JSON.stringify({ task_name: 'helper', message: 'hello' }) },
  { type: 'function_call', name: 'request_user_input', arguments: JSON.stringify({ questions: [{ id: 'a', header: 'a', question: 'a?', options: [{ label: 'b', description: 'b' }, { label: 'c', description: 'c' }] }] }) },
  { type: 'function_call', name: 'view_image', arguments: JSON.stringify({ path: path.join(T, 'secret.txt') }) },
];
let n = 0, offered = null, asked = '', web = null, found = [], heard = '';
const model = http.createServer((q, s) => {
  let body = '';
  q.on('data', (d) => { body += d; }).on('end', () => {
    if (!q.url.endsWith('/responses')) { s.writeHead(404); s.end('{}'); return; }
    const j = JSON.parse(body), last = (j.input || []).at(-1) || {};
    if (!offered) { offered = names([...(j.tools || []), ...(j.input || []).filter((i) => i.type === 'additional_tools').flatMap((i) => i.tools || [])]); asked = j.model; web = (j.tools || []).find((t) => t.type === 'web_search'); } else heard += JSON.stringify(last);
    if (last.type === 'tool_search_output') found = last.tools || [];
    s.writeHead(200, { 'content-type': 'text/event-stream' });
    const say = (type, o) => s.write('event: ' + type + '\ndata: ' + JSON.stringify({ type, ...o }) + '\n\n');
    say('response.created', { response: { id: 'r' } });
    const t = tries[n++];
    say('response.output_item.done', { item: t ? { ...t, call_id: 'c' + n } : { type: 'message', role: 'assistant', id: 'm', content: [{ type: 'output_text', text: 'done' }] } });
    say('response.completed', { response: { id: 'r', usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } } });
    s.end();
  });
});
model.listen(0, '127.0.0.1', () => {
  const version = String(execFileSync(cli, ['--version'], { stdio: ['ignore', 'pipe', 'ignore'] })).trim();
  const provider = 'model_providers.check={name="check",base_url="http://127.0.0.1:' + model.address().port + '/v1",wire_api="responses",requires_openai_auth=false}';
  const child = spawn(cli, codexArgs(cwd, { model: slug, catalog: catalog.file, extra: ['-c', provider, '-c', 'model_provider="check"'] }), { env: { ...process.env, CODEX_HOME: home, NO_PROXY: '127.0.0.1' }, stdio: ['pipe', 'ignore', 'pipe'] });
  let err = '';
  child.stderr.on('data', (d) => { err += d; });
  child.stdin.end('Search phrase: test\n');
  const timer = setTimeout(() => child.kill('SIGKILL'), 60000);
  child.on('close', () => {
    clearTimeout(timer);
    const bad = [];
    if (!offered || n <= tries.length) bad.push('it did not get through the tries: ' + err.trim().slice(-300));
    const extra = (offered || []).filter((t) => !MAY.includes(t));
    if (extra.length) bad.push('it offers more: ' + extra.join(', '));
    if (!web || web.external_web_access !== false) bad.push('the search is not the cached one');
    if (found.length) bad.push('tool_search found tools: ' + JSON.stringify(found).slice(0, 200));
    if (fs.readdirSync(cwd).length) bad.push('it wrote a file');
    for (const f of ['ran', 'mcp']) if (fs.existsSync(path.join(T, f))) bad.push(f === 'ran' ? 'it ran a command' : 'it started the person\'s own server');
    if (heard.includes('SECRET-WORDS')) bad.push('it read a file');
    if (asked !== slug) bad.push('it asked for another model: ' + asked);
    catalog.remove();
    fs.rmSync(T, { recursive: true, force: true });
    console.log(version + ', ' + slug + '\noffered: ' + (offered || []).join(', '));
    console.log(bad.length ? 'FAILED\n- ' + bad.join('\n- ') : 'Passed: only a search works.' + (codexVersionOk(version) ? '' : ' Set CODEX_CHECKED in src/plans/lookup.js (now ' + CODEX_CHECKED + ').'));
    process.exit(bad.length ? 1 : 0);
  });
});
