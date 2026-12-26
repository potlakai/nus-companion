'use strict';
// A failed ask becomes one sentence the person can act on, never raw output (companion/src/ask-error.js).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { plainAskError, NO_AI_COPY } = require('../src/ask-error');

const CASES = [
  ['cli_failed: API Error: 402 This request requires more credits', /out of usage/],
  ['cli_spend_limit', /out of usage/],
  ['cli_failed: {"error":{"code":429,"message":"You exceeded your current quota"}}', /too many asks right now/],
  ['cli_failed: {"error":{"code":503,"message":"high demand"}}', /Your plan is busy right now/],
  ['cli_failed: Failed to authenticate: OAuth session expired', /signed out[\s\S]*sign in with your plan/],
  ['cli_not_logged_in', /signed out/],
  ['fetch failed', /could not reach your plan\. Check your internet/],
  ['cli_timeout: no answer started within 45 s', /took too long/],
  ['no_ai', /I need an AI plan to answer/],
  ['incomplete model reply: MAX_TOKENS', /cut off/],
  ['cli_spend_limit: x [plan:codex]', /^Your ChatGPT plan is out of usage/],
  ['cli_offline: fetch failed [plan:opencode]', /could not reach the free model/],
  ['cli_unsupported [plan:codex]', /^ChatGPT Codex is too old/],
  ['cli_missing [plan:claude]', /^Claude Code is not on this computer/],
  ['no_free_model [plan:opencode]', /no free model/],
  ['something odd', /Something went wrong/],
];

test('each kind of failure is one plain sentence with its own next step', () => {
  for (const [raw, line] of CASES) {
    const said = plainAskError(new Error(raw));
    assert.match(said, line, raw);
    assert.doesNotMatch(said, /[{}"\u2013\u2014]|\\n/, 'no raw output and no dashes: ' + said);
    assert.doesNotMatch(said, /Gemini|OpenAI|API key/, 'there are no keys to talk about: ' + said);
    assert.ok(said.length < 220);
  }
});

test('stopping and being switched off are not errors', () => {
  assert.equal(plainAskError('aborted'), 'Stopped.');
  assert.match(plainAskError('off'), /Just Click is off/);
});

test('our own sentence passes through unchanged', () => {
  assert.equal(plainAskError(new Error(NO_AI_COPY)), NO_AI_COPY);
});
