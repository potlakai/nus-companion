#!/usr/bin/env node
'use strict';
// A stand-in for `claude -p` with stream-json in and out, as Claude Code 2.1.358 sends it.
const fs = require('fs');
const how = JSON.parse(process.env.FAKE || '{}');
const say = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const args = process.argv.slice(2), at = args.indexOf('--system-prompt-file');
const pieces = how.reply ? how.reply.match(/[\s\S]{1,7}/g) : ['w1 ', 'w2 ', 'w3 ', 'w4 ', 'w5 '];
let body = '';
process.stdin.on('data', (d) => { body += d; }).on('end', () => {
  if (!body) return;
  fs.appendFileSync(process.env.LOG, JSON.stringify({ args, system: at < 0 ? '' : fs.readFileSync(args[at + 1], 'utf8'), message: JSON.parse(body).message }) + '\n');
  say({ type: 'system', subtype: 'init' });
  let i = 0;
  const timer = setInterval(() => {
    if (i < pieces.length) { say({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: pieces[i++] } } }); return; }
    clearInterval(timer); say({ type: 'result', subtype: 'success', result: pieces.join('') });
  }, how.reply ? 1 : 15);
});
