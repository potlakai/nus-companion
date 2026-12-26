#!/usr/bin/env node
'use strict';
// A stand-in for `codex app-server`: the messages the app relies on, as codex 0.180.0 sends them.
// FAKE: a JSON object of what to do differently. LOG: where each message received is written.
const fs = require('fs');
const how = JSON.parse(process.env.FAKE || '{}');
const say = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const pieces = how.reply ? how.reply.match(/[\s\S]{1,7}/g) : ['w1 ', 'w2 ', 'w3 ', 'w4 ', 'w5 '];
let turns = 0;
require('readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const m = JSON.parse(line), p = m.params || {}, ok = (result) => say({ id: m.id, result });
  fs.appendFileSync(process.env.LOG, line + '\n');
  if (m.method === 'initialize') ok({ userAgent: 'just_click/' + (how.old ? '0.178.0' : '0.180.0') + ' (Mac OS 26.6.2; arm64)' });
  else if (m.method === 'account/read') ok({ account: how.account === undefined ? { type: 'chatgpt', email: null, planType: 'plus' } : how.account });
  else if (m.method === 'account/rateLimits/read') ok({ rateLimits: { primary: { usedPercent: 100, resetsAt: 1900000000 }, secondary: { usedPercent: 40, resetsAt: 1990000000 } } });
  else if (m.method === 'account/login/start') { ok({ type: 'chatgpt', loginId: 'L', authUrl: how.authUrl || 'https://auth.openai.com/oauth' }); if (how.login) setTimeout(() => say({ method: 'account/login/completed', params: { loginId: 'L', success: true } }), 20); }
  else if (m.method === 'model/list') ok({ data: [{ id: 'words', model: 'words', hidden: false, isDefault: true, inputModalities: ['text'], supportedReasoningEfforts: [] }, { id: 'eyes', model: 'eyes', hidden: false, isDefault: false, inputModalities: ['text', 'image'], supportedReasoningEfforts: [{ reasoningEffort: 'low' }] }] });
  else if (m.method === 'thread/start') ok({ thread: { id: 'T' + ++turns }, ...(how.old ? {} : { isolatedDynamicTools: true }) });
  else if (m.method === 'turn/interrupt') { ok({}); if (!how.deaf) say({ method: 'turn/completed', params: { threadId: p.threadId, turn: { id: p.turnId, status: 'interrupted' } } }); }
  else if (m.method === 'turn/start') {
    const threadId = p.threadId, turnId = 'U' + turns;
    ok({ turn: { id: turnId } });
    say({ method: 'turn/started', params: { threadId, turn: { id: turnId } } });
    if (how.error) { say({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'failed', error: how.error } } }); return; }
    if (how.tool) { say({ method: 'item/started', params: { threadId, turnId, item: { type: 'commandExecution', id: 'c' } } }); return; }
    say({ id: 'ask-1', method: 'item/commandExecution/requestApproval', params: { threadId } });
    let i = 0;
    const timer = setInterval(() => {
      if (i < pieces.length || how.deaf) { say({ method: 'item/agentMessage/delta', params: { threadId, turnId, itemId: 'i', delta: pieces[i++ % pieces.length] } }); return; }
      clearInterval(timer);
      say({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } });
    }, how.reply ? 1 : 15);
  } else if (m.id && m.method) ok({});
});
