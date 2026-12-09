'use strict';
// The coach's two model calls (Companion 0.1.43): the feedback for one round, and the one-sentence
// preference fallback. Both go straight to createLLM(settings).complete with their own time limit.
// Never answerPlain or guideLlm: those add memory, the screen, the folders, the diary and the
// ledger's ask rows, and a round's words must reach none of them.
//
// Nothing here logs. A failure is a code: 'no_ai', 'timeout', 'failed'. The reply is returned to the
// caller and to nobody else.

// llmFor: () => the object createLLM(settings) returns ({ ready, complete, provider }).
// -> { text: string | null, code: 'ok' | 'no_ai' | 'timeout' | 'failed', ms, chars }
async function callModel(llmFor, req, { timeoutMs = 8000, now = () => Date.now(), setTimer = setTimeout, clearTimer = clearTimeout } = {}) {
  const t0 = now();
  const done = (text, code) => ({ text, code, ms: now() - t0, chars: (req && req.system ? req.system.length : 0) + (req && req.user ? req.user.length : 0) + (text ? text.length : 0) });
  let llm = null;
  try { llm = llmFor(); } catch (_) { llm = null; }
  // Nothing was sent, so nothing was spent: the length counts only from here on.
  if (!llm || !llm.ready || typeof llm.complete !== 'function' || !req) return { text: null, code: 'no_ai', ms: now() - t0, chars: 0 };
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  let timer = null;
  const late = new Promise((res) => { timer = setTimer(() => { timer = null; try { if (ctl) ctl.abort(); } catch (_) { /* gone */ } res({ late: true }); }, Math.max(500, Number(req.timeoutMs) || timeoutMs)); });
  const call = (async () => {
    try {
      const params = { system: String(req.system || ''), turns: [{ role: 'user', text: String(req.user || '') }], json: req.form === 'json' || (req.form && typeof req.form === 'object') || undefined, maxTokens: Number(req.maxTokens) || 300, noFolders: true };
      if (req.temperature != null) params.temperature = req.temperature;
      if (ctl) params.signal = ctl.signal;
      const r = await llm.complete(params);
      return { text: typeof r === 'string' ? r : r && typeof r.text === 'string' ? r.text : null };
    } catch (_) { return { failed: true }; }
  })();
  const r = await Promise.race([call, late]);
  if (timer) clearTimer(timer);
  if (r.late) return done(null, 'timeout');
  if (r.failed || !r.text || !String(r.text).trim()) return done(null, 'failed');
  return done(String(r.text), 'ok');
}

// The cost band for coach_session: an estimate from the length of what was sent and returned
// (about four characters a token; the hosted brain reports no counts). Labelled an estimate.
function costBand(chars) {
  const n = Number(chars) || 0;
  return n <= 0 ? 'none' : n < 4000 ? 'low' : n < 12000 ? 'mid' : 'high';
}

module.exports = { callModel, costBand };
