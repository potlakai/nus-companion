'use strict';

// A failed ask, in one sentence the person can act on. The raw text goes to
// the log; only this goes on the screen. Every answer comes from a plan the
// person already has (src/ai.js), so every fix is about that plan.
//
// Pure, no Electron: the guide, Hands, the assignment helper, Settings and
// index.js all call it.
const { PLANS } = require('../../src/plans/catalog');

const NO_AI_COPY = 'I need an AI plan to answer. Open Settings and pick Claude Code or ChatGPT Codex, then ask again.';

const NET = /ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ECONNRESET|ETIMEDOUT|fetch failed|getaddrinfo|socket hang up|no response from Claude/i;
const SIGNED_OUT = /cli_not_logged_in|not logged in|\/login|failed to authenticate|oauth|session expired|authentication|unauthori[sz]ed|\b401\b/i;

// A failed answer from src/ai.js as one line of text: the code first, then what
// the tool said, then which plan it was and when a limit comes back.
function failureText(r) {
  if (!r) return 'no answer';
  return r.error + (r.detail ? ': ' + r.detail : '') + (r.plan ? ' [plan:' + r.plan + ']' : '') + (r.resetsAt ? ' [resets:' + r.resetsAt + ']' : '');
}

// "It resets at 4:00 PM." from a time (Unix seconds), or from the tool's own words. '' when unknown.
function resetLine(resetsAt, text, now = new Date()) {
  if (resetsAt) {
    const at = new Date(resetsAt * 1000);
    const day = at.toDateString() === now.toDateString() ? '' : at - now < 6 * 86400000 ? at.toLocaleDateString('en-US', { weekday: 'long' }) + ' ' : at.toLocaleDateString('en-US', { month: 'long', day: 'numeric' }) + ' ';
    return 'It resets ' + day + 'at ' + at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(/\s/g, ' ') + '.';
  }
  const said = /resets ((?:[A-Z][a-z]{2}(?: \d{1,2},?)? )?(?:at )?\d{1,2}(?::\d{2})? ?[ap]m)/i.exec(String(text || ''));
  return said ? 'It resets ' + said[1] + '.' : '';
}

function plainAskError(raw) {
  const text = String((raw && raw.message) || raw || '');
  if (text === NO_AI_COPY) return text;
  if (/^off\b/i.test(text)) return 'Just Click is off. Turn it on from the menu bar icon to ask something.';
  if (/aborted|AbortError/i.test(text)) return 'Stopped.';
  const plan = PLANS[(/ \[plan:(\w+)\]/.exec(text) || [])[1]] || null;
  const free = plan && plan.free;
  const who = plan ? plan.short : 'Your plan', tool = plan ? plan.name : 'The tool your plan uses';
  const has = (code) => text.startsWith(code);
  if (/no_ai|not installed/i.test(text) || (has('cli_missing') && !plan)) return NO_AI_COPY;
  if (has('cli_missing')) return tool + ' is not on this computer. Open Settings to install it or pick another plan.';
  if (has('no_free_model')) return 'There is no free model I can use right now. Try later, or pick another plan in Settings.';
  if (has('cli_unsupported')) return tool + ' is too old for me. Open Settings to update it, then ask again.';
  if (has('cli_too_new')) return 'This version of ' + tool + ' is newer than I can use. Update Just Click, or pick another plan in Settings.';
  if (has('cli_spawn_failed')) return 'I could not start ' + (plan ? plan.name : 'the tool your plan uses') + '. Open Settings and press Test it.';
  if (has('cli_ran_tools')) return 'I stopped that answer because it tried to do more than answer. Ask again.';
  if (has('cli_too_many')) return who + ' is getting too many asks right now. Wait a minute and ask again.';
  if (has('cli_busy')) return who + ' is busy right now. Ask again in a few seconds.';
  if (has('cli_offline')) return 'I could not reach ' + (plan ? (free ? 'the free model' : plan.short) : 'your plan') + '. Check your internet and ask again.';
  if (has('cli_refused')) return who + ' would not answer that one. Try asking another way.';
  if (!has('cli_spend_limit') && !has('cli_timeout') && SIGNED_OUT.test(text)) return tool + ' is signed out. Open Settings, sign in with your plan, then ask again.';
  if (/cli_spend_limit|usage limit|spend limit|credit|billing|\b402\b/i.test(text)) {
    const when = resetLine(Number((/ \[resets:(\d+)\]/.exec(text) || [])[1]) || 0, text);
    return (free ? 'The free option is' : plan ? 'Your ' + plan.short + ' plan is' : 'Your plan is') + ' out of usage for now. ' + (when || 'It comes back when the limit resets.') + ' You can pick another plan in Settings.';
  }
  if (/\b429\b|quota|rate.?limit|too many requests/i.test(text)) return who + ' is getting too many asks right now. Wait a minute and ask again.';
  if (/\b50[234]\b|\b529\b|overloaded|high demand|temporarily/i.test(text)) return who + ' is busy right now. Ask again in a few seconds.';
  if (NET.test(text)) return 'I could not reach ' + (plan ? (free ? 'the free model' : plan.short) : 'your plan') + '. Check your internet and ask again.';
  if (/did not start (with)?in/i.test(text)) return tool + ' did not start in time. Ask again.';
  if (/timed? ?out|cli_timeout|deadline|kept retrying/i.test(text)) return who + ' took too long to answer. Ask again.';
  if (/SAFETY|blocked|content policy|refus/i.test(text)) return who + ' would not answer that one. Try asking another way.';
  if (/incomplete model reply|max_tokens/i.test(text)) return 'The answer got cut off. Ask again, or ask for less at once.';
  if (/empty reply|no answer/i.test(text)) return who + ' sent back nothing. Ask again.';
  if (plan) return plan.name + ' had a problem and did not answer. Ask again. If it keeps happening, open Settings and press Test it.';
  return 'Something went wrong getting an answer. Ask again.';
}

module.exports = { plainAskError, failureText, resetLine, NO_AI_COPY };
