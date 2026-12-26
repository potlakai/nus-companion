#!/usr/bin/env node
'use strict';
// A stand-in for `opencode serve`: the routes and events the app relies on, as opencode 2.6.7 sends
// them. Like the real one, it does not end when asked politely, and it does a tool's work only
// after a yes. FAKE.down: { model: error }, a model that fails. FAKE.asks: how many tools it asks for before it answers. FAKE.ran: one that ran.
const fs = require('fs');
const how = JSON.parse(process.env.FAKE || '{}');
if (process.argv.includes('--version')) { console.log(how.version === undefined ? 'opencode v2.6.7' : how.version); process.exit(); }
if (how.flag) { console.error('Unrecognized flag: ' + how.flag + ' in command opencode serve'); process.exit(1); }
if (how.quits) { console.error('bad settings'); process.exit(1); }
process.on('SIGTERM', () => {});
const log = (o) => fs.appendFileSync(process.env.LOG, JSON.stringify(o) + '\n');
log({ env: { HOME: process.env.HOME, CONFIG: JSON.parse(process.env.OPENCODE_CONFIG_CONTENT), KEY: process.env.OPENCODE_API_KEY || '' }, args: process.argv.slice(2) });
const auth = 'Basic ' + Buffer.from('opencode:' + process.env.OPENCODE_PASSWORD).toString('base64');
const pieces = how.reply ? how.reply.match(/[\s\S]{1,7}/g) : ['w1 ', 'w2 ', 'w3 ', 'w4 ', 'w5 '];
const gone = new Set(), modelOf = {};
let events = null, n = 0, looks = 0, asked = 0;
const say = (type, data) => events && events.write('data: ' + JSON.stringify({ type, data }) + '\n\n');

function answer(sessionID) {
  if (asked < (how.asks || 0)) { say('session.tool.input.started', { sessionID, name: 'shell' }); say('permission.asked', { sessionID, id: 'per_' + ++asked, action: 'shell' }); return; }
  if (how.ran) { say('session.tool.success', { sessionID, name: 'shell' }); return; }
  let i = 0;
  const timer = setInterval(() => {
    if (i < pieces.length) { say('session.text.delta', { sessionID, delta: pieces[i++] }); return; }
    clearInterval(timer); say('session.execution.succeeded', { sessionID });
  }, how.reply ? 1 : 15);
}
require('http').createServer((q, s) => {
  let body = '';
  q.on('data', (d) => { body += d; }).on('end', () => {
    if (q.headers.authorization !== auth) { s.writeHead(401).end(); return; }
    const json = (o) => s.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(o));
    const sessionID = (/session\/([^/]+)/.exec(q.url) || [])[1], sent = body ? JSON.parse(body) : null;
    log({ call: q.method + ' ' + q.url, body: sent });
    if (q.url === '/api/event') { s.writeHead(200, { 'content-type': 'text/event-stream' }); events = s; say('server.connected', {}); return; }
    if (q.url === '/api/model') { // empty at first
      const m = (id) => ({ id, providerID: 'opencode', enabled: true, cost: [{ input: 0, output: 0 }], capabilities: { input: ['text', 'image'] } });
      json({ data: looks++ ? (how.models || ['trains-on-you-free', 'hy4-flash-free']).map(m) : [] }); return;
    }
    if (q.url === '/api/session') { modelOf['ses_' + ++n] = sent.model.id; json({ data: { id: 'ses_' + n } }); return; }
    // Deleted: the real one says 404 to anything more about it.
    if (gone.has(sessionID)) { s.writeHead(404, { 'content-type': 'application/json' }).end('{}'); return; }
    if (/interrupt$/.test(q.url)) { json({ interrupted: true }); say('session.execution.interrupted', { sessionID, reason: 'user' }); return; }
    if (q.method === 'DELETE') gone.add(sessionID);
    if (q.method !== 'POST') { s.writeHead(204).end(); return; }
    // FAKE.slow: the answer is there before the question's own reply, as with a big picture.
    if (how.slow && /prompt$/.test(q.url)) { answer(sessionID); setTimeout(() => json({ data: {} }), 250); return; }
    json({ data: {} });
    if (/permission\/per_\d+\/reply$/.test(q.url)) { if (sent.decision !== 'reject') say('session.tool.success', { sessionID, name: 'shell' }); answer(sessionID); return; }
    const down = (how.down || {})[modelOf[sessionID]];
    if (down) { say('session.execution.failed', { sessionID, error: down }); return; }
    if (how.error) { say('session.execution.failed', { sessionID, error: how.error }); return; }
    if (how.retry) { say('session.retry.scheduled', { sessionID, attempt: 1, error: { type: 'provider', message: how.retry } }); return; }
    say('session.reasoning.delta', { sessionID, delta: 'thinking' });
    answer(sessionID);
  });
}).listen(0, '127.0.0.1', function () { console.log('opencode server listening on http://127.0.0.1:' + this.address().port); });
