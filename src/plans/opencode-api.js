'use strict';
// How to talk to `opencode serve`, OpenCode 2 (docs: https://opencode.ai/docs/build/).
// Checked on 2.6.7, 2026-12-25.
//
// OpenCode runs as it is: its own agent, its own instructions, its own tools. Its free
// service refuses a conversation that has the tools taken out ("free usage limit reached",
// seen on a Mac 2026-12-25; the same question with its normal setup was answered). So the
// lock-down is a no to every tool, not a list without tools:
//   permissions "ask" for everything: OpenCode does nothing until someone says yes, and
//   this app only ever says no (opencode.js). Nothing here may allow a tool.
// Never change what OpenCode says about itself, and never copy its words to look like it.
//
// read turns one event into { id, kind }, with
//   'text' (delta) | 'thinking' | 'asks' (request) | 'ran' | 'retry' (error, attempt) | 'failed' (error) | 'done'
//
// Pure: no Node, no Electron.

const RULES = 'You are answering inside another app, for a person who cannot see or approve tool use. Do not use any tools: every request is refused. ' +
  'Everything you need is in the message and its picture. Reply in exactly the format asked for below, and nothing else.';
const ASK = [{ action: '*', resource: '*', effect: 'ask' }];
const PICTURE = /^data:(image\/[a-z+]+);base64,/i;

const args = ['serve', '--hostname', '127.0.0.1', '--port', '0'];
const events = '/api/event';
const env = (password) => ({ OPENCODE_PASSWORD: password });
// One company, no sharing, no self-update, no servers of anyone's, and no copies kept of files
// (snapshots: it took the git project round its empty folder for its own, Mac test 2026-12-26).
function config(provider, allowed) {
  return { share: 'disabled', update: 'disable', snapshots: false, model: provider + '/' + allowed[0], permissions: ASK,
    policies: [{ action: 'provider.use', resource: '*', effect: 'deny' }, { action: 'provider.use', resource: provider, effect: 'allow' }, { action: 'mcp.use', resource: '*', effect: 'deny' }] };
}

// A model with no price given is not taken for a free one.
async function models(call, provider) {
  const r = await call('GET', '/api/model');
  return ((r && r.data) || []).filter((m) => m.providerID === provider && m.enabled !== false).map((m) => ({
    id: m.id, free: Boolean(m.cost && m.cost.length) && m.cost.every((c) => c.input === 0 && c.output === 0), sees: ((m.capabilities && m.capabilities.input) || []).includes('image') }));
}
const create = async (call, { provider, model }) => (await call('POST', '/api/session', { title: 'question', model: { providerID: provider, id: model }, permissions: ASK })).data.id;
async function send(call, id, { prompt, system, image, closeUp }) {
  await call('PUT', '/api/experimental/session/' + id + '/instructions/entries/just-click', { value: RULES + (system ? '\n\n' + system : '') });
  const files = [[image, 'screen'], [closeUp, 'close-up']].filter(([uri]) => PICTURE.test(uri || '')).map(([uri, name]) => ({ uri, name }));
  return call('POST', '/api/session/' + id + '/prompt', { text: prompt, ...(files.length ? { files } : {}) });
}
// The only answer this app ever gives a tool.
const refuse = (call, id, request) => call('POST', '/api/session/' + id + '/permission/' + request + '/reply', { decision: 'reject', message: 'No tools here. Answer in words, from the message and its picture.' });
const stop = (call, id) => call('POST', '/api/session/' + id + '/interrupt');
const remove = (call, id) => call('DELETE', '/api/session/' + id);

function read(ev) {
  const p = ev.data || {}, id = p.sessionID, type = String(ev.type || '');
  if (type === 'session.text.delta') return p.delta ? { id, kind: 'text', delta: p.delta } : null;
  if (type === 'permission.asked') return { id, kind: 'asks', request: p.id };
  if (type === 'session.tool.success' || type === 'form.created') return { id, kind: 'ran' };
  if (type === 'session.retry.scheduled') return { id, kind: 'retry', error: p.error, attempt: p.attempt };
  if (type === 'session.execution.failed') return { id, kind: 'failed', error: p.error };
  if (type === 'session.execution.interrupted') return { id, kind: 'failed', error: { message: 'interrupted: ' + p.reason } };
  if (type === 'session.execution.succeeded') return { id, kind: 'done' };
  if (/^session\.(reasoning|step|text|tool)\./.test(type) && type !== 'session.step.failed') return { id, kind: 'thinking' };
  return null;
}

// From what `opencode --version` says ("opencode v2.6.7") -> { version, old, newer }.
// Only 2.6 is used, because "ask" has to hold for every tool and that was checked there.
// old: 2.1.3 let code the model writes fetch a web page without asking (2.3.2 and later ask),
// and OpenCode 1 gets no free models (https://github.com/anomalyco/opencode/issues/59387).
// newer: not checked yet. scripts/check-opencode-lock.js is the check.
const CHECKED = 2006;
function readVersion(said) {
  const m = /(\d+)\.(\d+)\.\d+\S*/.exec(String(said || ''));
  const n = m ? Number(m[1]) * 1000 + Number(m[2]) : 0;
  return { version: m ? m[0] : '', old: n > 0 && n < CHECKED, newer: n > CHECKED };
}

module.exports = { args, events, env, config, models, create, send, refuse, stop, remove, read, readVersion };
