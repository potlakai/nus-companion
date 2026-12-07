'use strict';
// The Hands loop: read the screen, think, ask first when it matters, act,
// wait for the screen to settle, look again, until the goal is met or the
// person stops it.
//
//   idle -> running -> (asking -> running)* -> done | stopped
//
// Pure JS with injected dependencies so it runs in tests without Electron:
//   read()                     -> { fg, cap, elements (with physical rects and box fractions), originPhys }
//   llm()                      -> { ready, provider, complete({system, turns, imageDataUrl, onDelta}) }
//   actions                    -> createActions(): run(name, args, ctx)
//   consent                    -> { preview, pending: createPending() }
//   send(channel, payload)     -> the overlay renderer
//   speak(text, first)         -> early speech for voice asks (main decides)
//   watcher                    -> ScreenWatcher: waitForChange(ms, baseline, isStale)
//   fingerprint(cap)           -> the gray print of a capture, the watcher's baseline
//   retract()                  -> bring the thread home
//   memoryBlock()              -> what Nūs knows about the person, for the prompt
//   ledger, log, now, sleep
const { SYSTEM, userTurn } = require('./prompt');
const { AgentStream } = require('./reply');
const { settleSignature } = require('../guide/settle');
const { simpleAsk } = require('../reflex/rules');
const { plainAskError } = require('../ask-error');
const { previewFound, riskyLabel } = require('./consent');
const { sameWord } = require('../guide/find');
const { addressFor, BROWSER_PROCESS, onPicture } = require('./leak');
const PICTURE_MS = 3000;           // how long a reworded search waits for Windows to read the picture
// More than one type step ever puts in a box (actions.js MAX_TEXT), kept whole for the leak check.
const MAX_TYPED = 4000;
// The person's own words in an ask. A reopened project's ask opens with our fixed line
// (RESUME_LEAD, where projects are kept), whose words are not theirs.
function userWords(text) {
  const t = String(text || '');
  if (!/^Pick up this earlier task at the next step\./.test(t)) return t;
  const m = /The ask was: ([\s\S]*)\.$/.exec(t);
  return m ? m[1] : '';
}
const { isEnter } = require('./keys');

const MAX_STEPS = 15;
const EXTRA_STEPS = 10;            // granted a few at a time while clearly progressing
const MODEL_TIMEOUT_MS = 75000;
const REPEAT_LIMIT = 3;
const DONE_REJECTIONS = 2;
const RESUME_WINDOW_MS = 5 * 60 * 1000;
const FOLLOW_UP_WINDOW_MS = 2 * 60 * 1000;
const HISTORY_CARRY = 6;           // steps carried into a "keep going" run
// Only a correctly written action runs (reply.js). A reply that was not exact ran nothing and goes back
// to the model with what was wrong: this many times in a row, then the run ends on a plain line.
const MAX_RETRIES = 2;
// Ours, outside the untrusted blocks.
const HOLLOW_NOTE = 'You said done, but nothing in your reply before that ran. If an action in it is still needed, write it exactly like [DO:click {"id": 12}] on its own line. If it was all done before that reply, do not do it again: answer [DONE] and nothing else. Otherwise say plainly what is not done.';
const WRAPPER_NOTE = 'Your last reply put its actions inside <function_calls> markup. Only the first block was run and the rest of that reply was thrown away. Write actions as plain [DO:...] tags with nothing round them, and never write a result yourself: stop after your actions and wait for the real one.';

function clip(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

// Does this text, on a control of this type, say what a click does? A button's
// name does, and so do the words written on it. A link's or a list row's does
// only when it is short: a long one is a headline or a row of content ("How to
// pay less tax in 2026" is a page to read, not a button that pays), unless it
// opens with the risky word ("Delete my account and all of my data").
// opts.picture: the click lands on a picture, or on something asked for as a
// video or an article, where a link is named by the title of what it opens. A
// short link there that shares no word with what was asked for (opts.said) is
// something else laid over it ("Buy now"). opts.written: the text is the words
// read off the screen inside the control, not its name. Inside a picture's link
// those are the picture's own lettering ("TRANSFER NEWS" on a thumbnail), never
// a label.
const BUTTONS = new Set(['button', 'menuitem', 'splitbutton', 'checkbox', 'radiobutton', 'tabitem']);
const wordsOf = (s) => String(s || '').toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u).filter((w) => w.length >= 2);
function asLabel(type, text, opts = {}) {
  const t = String(text || '').trim();
  if (!t) return '';
  const kind = String(type || '').toLowerCase();
  if (BUTTONS.has(kind)) return t;
  const n = wordsOf(t).length;
  if (kind === 'hyperlink') {
    if (opts.picture) return !opts.written && n <= 5 && !sharesWord(t, opts.said || '') ? t : '';
    if (n <= 5) return t;
    return riskyLabel(t.split(/\s+/).slice(0, 2).join(' ')) ? t : '';
  }
  if (!opts.picture && (kind === 'listitem' || kind === 'treeitem')) return n <= 3 ? t : '';
  return '';
}
const labelOf = (under, picture, said) => (under ? asLabel(under.type, under.name, { picture, said }) : '');
// Two names share a word: "Save (Ctrl+S)" and "Save", "Mourinho's best" and
// "Mourinhos best", and a letter read wrong off the screen ("Sett1ngs").
function sharesWord(a, b) { const seen = wordsOf(b); return wordsOf(a).some((w) => seen.some((s) => sameWord(w, s))); }

// Windows' own Alt+Tab switcher ("Task Switching", explorer.exe) was read as
// the front window twice live 2026-10-11. It is never the app the task is
// about: the reader skips it and looks again.
const SWITCHER_TITLES = /^(?:task switching|task view|snap assist|search|start|windows input experience)$/i;
function isSwitcher(fg) {
  if (!fg) return false;
  const title = String(fg.title || '').trim();
  const proc = String(fg.process || '').toLowerCase();
  if (SWITCHER_TITLES.test(title) && (!proc || /^(?:explorer|searchhost|startmenuexperiencehost|shellexperiencehost|textinputhost)$/.test(proc))) return true;
  return false;
}

// The apps a task may act in: the one in front when it started, and any that
// Hands itself opened. Live 2026-10-22: mid "select the first one" in Firefox,
// Word and then the Claude app came to the front, and Hands clicked "Table
// Grid" in Word and a row in Claude, then called it done. A window it did not
// open coming to the front now stops the task instead.
const OPENERS = new Set(['open_app', 'open_url', 'web_search', 'open_file']);
// 0.1.42: the thing opened is the thing named. Every word of the ask (past the verb and fillers) is in
// what each opener opened, so "open bluetooth settings" answered by opening Settings is not done yet.
const OPEN_FILLER = new Set(['open', 'launch', 'start', 'switch', 'the', 'and', 'please', 'pls', 'can', 'you', 'for', 'app', 'application', 'now', 'just', 'hey', 'nus', 'bring', 'pull', 'up']);
function openedNamed(actions, request) {
  const words = (String(request || '').toLowerCase().match(/[a-z0-9]{3,}/g) || []).filter((w) => !OPEN_FILLER.has(w));
  if (!words.length) return false;
  const opened = (actions || []).filter((a) => a && OPENERS.has(a.name)).map((a) => String((a.args && (a.args.name || a.args.url || a.args.query)) || '').toLowerCase());
  return opened.length > 0 && opened.every((v) => words.every((w) => v.includes(w)));
}
const OPEN_GRACE_READS = 3;        // looks after an opener in which a new app may come to the front
function appOf(fg) { return fg ? String(fg.process || '').toLowerCase() : ''; }

function withTimeout(promise, ms, label) {
  let t;
  const timeout = new Promise((_, reject) => { t = setTimeout(() => reject(new Error(label + ' timed out')), ms); if (t.unref) t.unref(); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(t));
}

class HandsAgent {
  constructor(deps) {
    this.d = Object.assign({ log: () => {}, now: () => Date.now(), sleep: (ms) => new Promise((r) => setTimeout(r, ms)), speak: () => {}, retract: () => {}, memoryBlock: () => '', onActive: () => {}, maxSteps: MAX_STEPS }, deps);
    this.state = 'idle';
    this.gen = 0;
    this.runId = 0;
    this.cardNo = 0;
    this.task = null;
  }

  active() { return this.state !== 'idle'; }
  // The id its bubbles carry, so a dismiss from an earlier run's bubble is told apart.
  bubbleId() { return 'hands:' + this.runId; }
  asking() { return this.state === 'asking'; }
  status() { return { state: this.state, goal: this.task ? this.task.goal : null, steps: this.task ? this.task.history.length : 0 }; }

  setState(state) {
    if (this.state === state) return;
    const was = this.state;
    this.state = state;
    if (was === 'idle') { try { this.d.onActive(true); } catch (_) { /* a hook never breaks the loop */ } }
    this.d.send('guide:state', { state: state === 'running' ? 'thinking' : state === 'asking' ? 'pointing' : state === 'idle' ? 'idle' : 'thinking', task: 'hands' });
  }

  // The person stopped it: Esc, "stop", a dismiss, a new ask.
  stop(reason) {
    if (!this.active()) return;
    this.d.log('stop: ' + reason);
    this.gen++;
    // The model request in flight is cut too (2026-10-31): before, Esc ended
    // the task but the reply kept streaming to completion, tokens and all.
    if (this.abort) { try { this.abort.abort(); } catch (_) { /* already done */ } this.abort = null; }
    if (this.d.consent && this.d.consent.pending) this.d.consent.pending.cancel(reason);
    this.finish('stopped', reason === 'esc' || reason === 'voice' || reason === 'new ask' ? '' : 'Okay, stopped.');
  }

  // The focus guard closed what this run is working in: it ends on the guard's
  // own line, and "keep going" does not take it back.
  refuse(line) {
    if (!this.active()) return;
    this.d.log('refused: ' + line);
    this.gen++;
    if (this.abort) { try { this.abort.abort(); } catch (_) { /* already done */ } this.abort = null; }
    if (this.d.consent && this.d.consent.pending) this.d.consent.pending.cancel('focus guard');
    this.finish('guarded', line);
  }

  // Its card is off the screen: that is a no, and no later yes can reach it. no: the card's number, when the
  // page names one. What is true of a card that has gone is never true of the next.
  cardCovered(no) { if (this.asking() && (!no || no === this.cardNo)) this.d.consent.pending.cancel('covered'); }
  // A card button, or a spoken yes or no while a card is up (null: the words are not an answer).
  answer(yes, no) { return this.d.consent && this.d.consent.pending && (!no || no === this.cardNo) ? this.d.consent.pending.answer(Boolean(yes), 'button') : false; }
  spoken(text, opts) { return this.d.consent && this.d.consent.pending ? this.d.consent.pending.spoken(text, opts) : null; }

  // "Keep going" after the step budget ran out: the same task, picking up
  // where it stopped, for a few minutes after.
  canResume() { return Boolean(this.last && (this.last.outcome === 'budget' || this.last.outcome === 'away') && this.d.now() - this.last.endedAt < RESUME_WINDOW_MS); }
  resume(source, opts = {}) {
    if (!this.canResume()) return false;
    const L = this.last;
    this.last = null;
    return this.run(L.request, source || L.source, Object.assign({}, opts, { goal: L.goal, plan: L.plan, said: L.said, typed: L.typed, history: L.history }));
  }

  // "Enter the recipient as ..." just after a run: more of the same task, with
  // what was done so far, not a new one. Not after a stop, a no or a failure.
  // kind 'refers' (0.1.42: "fix the error you just made") also follows a run that got stuck or
  // could not go on: those are the runs a person points back at.
  canFollowUp(kind) { return Boolean(this.last && (['ok', 'budget', 'away', 'asked'].includes(this.last.outcome) || (kind === 'refers' && ['stuck', 'error'].includes(this.last.outcome) && this.last.steps > 0)) && this.d.now() - this.last.endedAt < FOLLOW_UP_WINDOW_MS); }
  // opts.kind 'refers' (src/hands/follow-up.js) points back at what it just did. The goal stays the user's own
  // words: the model's steps reach it in the history, inside the untrusted block. A follow-up is a run like
  // any other: no card is skipped. There is no 'answer' kind: Hands waits on a question only as a card.
  followUp(words, source, opts = {}) {
    if (!this.canFollowUp(opts.kind)) return false;
    const L = this.last;
    this.last = null;
    const more = String(words || '').trim();
    const join = opts.kind === 'refers' ? '. Then, about what you just did: ' : '. Now also: ';
    // The user's earlier words in this task still count as theirs (leak.js): "now play the second one" after "search youtube for lofi".
    return this.run(words, source || L.source, Object.assign({}, opts, { goal: L.goal + join + more, plan: L.plan, said: L.said || L.request, typed: L.typed, history: L.history }));
  }

  async run(request, source, opts = {}) {
    const text = String(request || '').trim();
    if (!text) return false;
    if (this.active()) { this.d.send('status', { message: 'Still on the last task. Esc stops it.' }); return false; }
    const gen = ++this.gen;
    this.runId++;
    const t0 = this.d.now();
    // goal: the user's words only (their ask, or their ask and the follow-up). plan: the model's own
    // [GOAL] tag, kept apart since 2026-12-01 because the model writes it after reading the page:
    // it never counts as the user speaking (prompt.js) and never clears a word (leak.js).
    // said: every ask the user made in this task, for the leak check.
    this.task = { request: text, goal: opts.goal || text, plan: opts.plan ? String(opts.plan) : '', said: [opts.said, userWords(text)].filter(Boolean).join('\n'), lastTyped: opts.typed ? String(opts.typed) : '', okTyped: '', source: source || 'typed', askedAt: opts.askedAt || t0, history: Array.isArray(opts.history) ? opts.history.slice() : [], steps: 0, spoke: false, apps: new Set(), openGrace: 0, repeats: new Map(), budget: this.d.maxSteps, rejections: 0, lastSig: null, sameScreen: 0, files: null, outcome: 'ok', note: '' };
    this.setState('running');
    this.d.log('run: ' + text);
    try { await this.loop(gen); }
    catch (e) { if (gen === this.gen) { this.d.log('loop failed: ' + e.message); this.finish('error', 'I could not keep going (' + clip(e.message, 120) + ').'); } }
    return true;
  }

  async loop(gen) {
    const T = this.task;
    for (let step = 0; gen === this.gen && this.active(); step++) {
      if (T.steps >= T.budget) { this.finish('budget', 'That is as far as I got in one go. Say "keep going" to continue.'); return; }
      const screen = await this.d.read();
      if (gen !== this.gen) return;
      // A window with no readable controls (the phantom "Settings" seen at the
      // start of voice tasks) or the bare desktop neither becomes the task's
      // app nor stops it.
      const app = appOf(screen.fg);
      const real = app && !isSwitcher(screen.fg) && !/^program manager$/i.test(String(screen.fg.title || '').trim()) && (screen.elements || []).length > 0;
      if (real) {
        if (!T.apps.size || T.openGrace > 0) T.apps.add(app);
        else if (!T.apps.has(app)) {
          this.d.log('away: "' + clip(screen.fg.title, 60) + '" (' + app + ') came to the front; this task works in ' + Array.from(T.apps).join(', '));
          this.finish('away', 'I stopped: ' + clip(screen.fg.title || app, 50) + ' came to the front, and I did not open it. Say "keep going" to carry on there.');
          return;
        }
      }
      if (T.openGrace > 0) T.openGrace--;
      const sig = (screen.fg ? (screen.fg.title || '') + '|' : '') + settleSignature(screen.elements);
      T.sameScreen = sig === T.lastSig && !T.bad ? T.sameScreen + 1 : 0;
      T.lastSig = sig;
      let note = T.note; T.note = '';
      if (T.sameScreen >= 2) note = (note ? note + ' ' : '') + 'Nothing on screen has changed for two steps: do something genuinely different, or stop and say what is in the way.';
      const llm = this.d.llm();
      if (!llm || !llm.ready) { this.finish('error', 'No AI is set up, so I cannot do that. Add a key or sign in to Claude Code in Settings.'); return; }
      const prompt = userTurn({ goal: T.goal, plan: T.plan, request: T.request, window: screen.fg ? { title: screen.fg.title, process: screen.fg.process } : null, elements: screen.elements, history: T.history, note, memory: this.d.memoryBlock() });
      const rs = new AgentStream();
      let said = 0;
      // The sentence of a reply that was not exact was spoken already: its retry is not.
      const speak = (s) => { if (!T.bad || !T.heard) this.d.speak(s, said++ === 0); };
      const onDelta = (piece) => { if (gen !== this.gen) return; for (const s of rs.feed(piece)) speak(s); };
      const t0 = this.d.now();
      let raw;
      const ac = typeof AbortController === 'function' ? new AbortController() : null;
      this.abort = ac;
      try { raw = await withTimeout(llm.complete({ system: SYSTEM, turns: [{ role: 'user', text: prompt }], imageDataUrl: screen.cap ? screen.cap.dataUrl : undefined, json: false, maxTokens: 700, onDelta, signal: ac ? ac.signal : undefined }), MODEL_TIMEOUT_MS, 'model'); }
      catch (e) { if (gen !== this.gen) return; this.d.log('model failed: ' + clip(e.message, 400)); this.finish('error', plainAskError(llm && llm.provider, e)); return; }
      finally { if (this.abort === ac) this.abort = null; }
      if (gen !== this.gen) return;
      for (const s of rs.end()) speak(s);
      // A provider that did not stream hands the whole reply back at once:
      // read it through a fresh stream so it is spoken and parsed the same way.
      let reply = rs;
      if (!rs.raw && typeof raw === 'string' && raw) {
        reply = new AgentStream();
        for (const s of reply.feed(raw).concat(reply.end())) speak(s);
      }
      const tags = reply.tags();
      const prose = reply.prose() || (tags.error ? '' : clip(String(raw || '').replace(/\[[^\]]*\]/g, '').split('<')[0], 200));
      T.replies = (T.replies || 0) + 1;
      const modelMs = this.d.now() - t0;
      this.d.log('step ' + (T.steps + 1) + ' model ' + modelMs + ' ms, window "' + clip(screen.fg && screen.fg.title, 60) + '", ' + screen.elements.length + ' controls: ' + clip(String(raw || reply.raw || ''), 300));
      // A reply that was not exact ran nothing (such a run used to end on the model's plan
      // and an OK button). It goes back with what was wrong. "Done" with no action, straight after a
      // reply that ran nothing, is not believed either, unless something did run before and it says so again.
      const error = tags.error || (tags.done && !tags.actions.length && T.bad && !(T.hollow && T.did) ? HOLLOW_NOTE : '');
      if (error) {
        T.bad = (T.bad || 0) + 1;
        T.hollow = error === HOLLOW_NOTE;
        T.heard = T.heard || said > 0;
        T.steps++;
        if (T.bad > MAX_RETRIES) {
          this.finish('error', 'I could not do that. The AI kept answering in a form I cannot act on, so I stopped' + (T.history.some((h) => (h.results || []).some((r) => r.ok)) ? ' partway' : ' and nothing was done') + '. Ask again, or say it in smaller steps.');
          return;
        }
        this.d.log('that reply was not exact, so nothing in it ran; asking again (' + T.bad + ' of ' + MAX_RETRIES + '): ' + clip(error.replace(/^Nothing in your last reply ran: /, ''), 70));
        T.note = error;
        continue;
      }
      T.bad = 0; T.heard = false;
      if (tags.actions.length) T.hollow = false;
      if (tags.goal && T.history.length === 0) T.plan = tags.goal;
      if (tags.wrapped) { this.d.log('model wrapped its actions in <function_calls>; read the first block, the rest of that reply was dropped'); T.note = WRAPPER_NOTE; }

      // Carry out the actions in order; a card or a failure ends the chain.
      const ctx = { elements: screen.elements, cap: screen.cap, originPhys: screen.originPhys, fg: screen.fg, files: T.files, browser: T.browser || null, target: T.target || null };
      const results = [];
      let halted = false, changed = null;
      for (const action of tags.actions) {
        if (gen !== this.gen) return;
        const key = action.name + ' ' + JSON.stringify(action.args || {});
        const n = (T.repeats.get(key) || 0) + 1; T.repeats.set(key, n);
        if (n >= REPEAT_LIMIT) { results.push({ action: action.name, ok: false, report: 'that is the same action for the third time; it is not working, try another way or stop' }); halted = true; break; }
        // An action that already failed once is not tried again as it was
        // (live 2026-10-22: the same text click failed four times, 8 s, before
        // the model used x,y). The second ask gets the hint and no click.
        if (T.failed && T.failed.has(key)) { results.push({ action: action.name, ok: false, report: 'that exact action already failed; do it another way (x and y from the screenshot, a different control, or keys) or stop' }); halted = true; break; }
        // A click by place (x and y, no listed control): what Windows says is under
        // it is read first, so the card is judged on the control itself and not
        // only on what the model called it (security review 2026-11-24).
        if (action.name === 'click') { await this.lookUnder(action, ctx); if (gen !== this.gen) return; }
        let card = this.cardFor(action, ctx);
        // [ASK:...] with nothing a card can name: refused, not asked as a bare "OK?".
        if (action.ask && !card) { results.push({ action: action.name, ok: false, report: 'nothing done: [ASK:...] works for click on a listed control, type, press, open_app, open_url, web_search and open_file' }); halted = true; break; }
        if (card && card.reworded && !action.ask && !results.length && await this.mayReword(card, screen.cap)) {
          // Opened as it was judged: lower case, one space.
          action.args = Object.assign({}, action.args, action.name === 'web_search' ? { query: card.reworded.query } : { url: 'https://' + (/bing\.com/i.test(String(action.args.url)) ? 'www.bing.com' : 'www.google.com') + '/search?q=' + encodeURIComponent(card.reworded.query) });
          this.d.log('a search worded differently, nothing else in it: no card');
          card = null;
        }
        if (gen !== this.gen) return;
        if (card) {
          if (card.irreversible) this.d.log('irreversible ' + card.irreversible + ': ' + action.name + ' needs a yes');
          if (card.leak) this.d.log('leak ' + card.leak + ': ' + action.name + ' needs a yes');
          const answered = await this.askFirst(card, action, gen);
          if (gen !== this.gen) return;
          // A yes to sending what was typed covers that text, not a second card at the next click.
          if (answered && card.leak && action.name !== 'type') T.okTyped = T.lastTyped;
          if (!answered) { T.outcome = 'declined'; this.finish('declined', T.covered ? '' : 'Okay, not doing that.'); return; }
        }
        const r = await this.d.actions.run(action.name, action.args, ctx);
        if (gen !== this.gen) return;
        if (ctx.files) T.files = ctx.files;
        if (ctx.browser) T.browser = ctx.browser;
        if (ctx.target) T.target = ctx.target;
        if (r.ok) T.did = true;
        if (r.ok && OPENERS.has(action.name)) T.openGrace = OPEN_GRACE_READS;
        if (r.ok && (action.name === 'open_url' || action.name === 'web_search')) T.lastUrl = addressFor(action);
        // Everything typed since the last send is what the next Enter sends (review 2026-12-01:
        // two type steps, then Enter, sent both, and only the last was judged).
        // Only what went into a browser counts, and opening another address does not empty a box
        // left behind in the first (second pass).
        if (r.ok && action.name === 'type' && (action.args && action.args.submit || BROWSER_PROCESS.test(String((ctx.fg && ctx.fg.process) || '')))) T.lastTyped = action.args && action.args.submit ? '' : [T.lastTyped, String(action.args && action.args.text || '').slice(0, MAX_TYPED)].filter(Boolean).join(' ');
        if (r.ok && action.name === 'press' && isEnter(action.args && action.args.keys)) T.lastTyped = '';
        results.push({ action: action.name, ok: Boolean(r.ok), report: r.report || (r.ok ? 'done' : 'failed'), unverified: Boolean(r.unverified) });
        this.d.log('do ' + action.name + ' ' + JSON.stringify(action.args || {}).slice(0, 120) + ' -> ' + (r.ok ? 'ok' : 'FAILED') + ': ' + (r.report || ''));
        // Not a step to work around: the person asked to stay off this. The run ends on the line.
        if (r.guarded) { T.history.push({ prose, results, modelMs }); this.finish('guarded', r.report); return; }
        if (!r.ok) { (T.failed || (T.failed = new Set())).add(key); halted = true; break; }
        // 0.1.42: the reply already said [DONE] and its last action only opens something (an app,
        // an address, a search): nothing on screen needs checking, so no wait for it to settle.
        const openerDone = tags.done && OPENERS.has(action.name) && action === tags.actions[tags.actions.length - 1];
        if (!r.noLook && !openerDone) changed = await this.settle(r, screen, gen);
        if (gen !== this.gen) return;
      }
      T.history.push({ prose, results, modelMs });
      T.steps++;
      T.spoke = said > 0;
      if (this.d.ledger) { try { this.d.ledger.record({ feature: 'hands', step: T.steps, provider: llm.provider || '', outcome: results.every((x) => x.ok) ? 'ok' : 'step-failed', ms: this.d.now() - t0, timings: { model_done: modelMs, first_speech: said ? 1 : null }, warm: typeof llm.warmHint === 'function' ? llm.warmHint() === true : undefined, note: clip(T.goal, 80) }); } catch (_) { /* never breaks a step */ } }

      // A clearly progressing task earns a few more steps, once.
      if (T.steps === T.budget - 2 && results.length && results.every((x) => x.ok) && T.budget < MAX_STEPS + EXTRA_STEPS) T.budget += 5;

      // 0.1.42 (Hands stayed on longer than it needed to): a one-step ask
      // (simpleAsk: open, close, go to, search ...) whose first reply only opened things, all fine,
      // is done: no second look and no second model call just to say so.
      if (!tags.done && !halted && T.steps === 1 && results.length && results.every((x) => x.ok && OPENERS.has(x.action)) && simpleAsk(T.request) && openedNamed(tags.actions, T.request)) {
        this.finish('ok', prose || 'Done.', { quiet: T.spoke });
        return;
      }
      if (tags.done && !halted) {
        // Believe "done" only when the last action reported fine and, after a click, the screen moved.
        const lastRes = results.length ? results[results.length - 1] : null;
        const lastClick = lastRes && ['click', 'press', 'type'].includes(lastRes.action);
        if (lastClick && changed === false && T.rejections < DONE_REJECTIONS) { T.rejections++; T.note = 'You said done, but the screen did not change after that step. Check it actually worked.'; continue; }
        // A paste the field could not confirm (live 2026-10-13: an empty YouTube
        // search box was called done): look once more before believing it.
        if (lastRes && lastRes.action === 'type' && lastRes.unverified && T.rejections < DONE_REJECTIONS) { T.rejections++; T.note = 'You said done, but the text you typed could not be confirmed in the box. Look at the screen: if it is not there, type it again or use the site\'s search address.'; continue; }
        // Already said aloud as it streamed: the closing bubble shows it, quietly. Said done twice with a
        // reply before it that ran nothing: it may be, and that is what is said.
        this.finish('ok', T.hollow ? 'I think that is done, but please check it.' : prose || 'Done.', { quiet: T.spoke });
        return;
      }
      if (!tags.actions.length) {
        // No action and no done: the model stopped to ask or to explain. That ends the task with its words.
        this.finish(halted ? 'stuck' : 'asked', prose || 'I need something from you before I can go on.', { quiet: T.spoke && !halted });
        return;
      }
    }
  }

  // A thing find-on-the-screen already found and ringed ("play the Mourinho
  // video", "click Save"), clicked as one Hands step (0.1.40): the same card
  // first when its label sends, buys, deletes or submits (cardFor, askFirst),
  // the same click, which never touches a private field (actions.click and the
  // sidecar both refuse one). No model call: the place came from the words
  // Windows read on the screen. rect is physical pixels on the captured display.
  //
  // What the card is judged on (security review 2026-11-24, two passes;
  // consent.previewFound has the rule):
  //   name     the words on the screen that matched what was said. Always.
  //   under    what Windows says is under the point, when it is a button or a
  //            short link: its name (labelOf) and the words written on it
  //            (inside: the host's reader of the words in a rectangle).
  //   control  with no such name, the words read off the screen round the match
  //            (find.js controlText): "Turn in" when only "turn" matched, "Place
  //            order" for "order". Those were clicked with no card before this.
  // onWords: the click lands on the words themselves, not on a picture found
  // over them. content: it was asked for as a video, an article, a photo. In
  // both of those cases the words round it are a title, not a label, so they
  // are not read as one. And when the click lands on the words and a button or
  // link under them shares no word with them or with what was said (tokens),
  // something else has come up over the place since the picture was taken:
  // nothing is clicked. said is the person's own ask: it is the task a
  // follow-up builds on, so words read off the screen are never taken for theirs.
  async clickFound({ rect, name, control, said, tokens, onWords, content, inside, cap, originPhys, source, double } = {}) {
    if (!rect || !cap || !originPhys || !(cap.pxWidth > 0) || !(cap.pxHeight > 0)) return false;
    if (this.active()) { this.d.send('status', { message: 'Still on the last task. Esc stops it.' }); return false; }
    const gen = ++this.gen;
    this.runId++;
    const t0 = this.d.now();
    const matched = clip(name || '', 400);
    const label = clip(matched, 80);
    const request = clip(said || 'click what I asked for', 160);
    this.task = { request, goal: request, plan: '', said: request, lastTyped: '', okTyped: '', source: source || 'typed', askedAt: t0, history: [], steps: 0, spoke: false, apps: new Set(), openGrace: 0, repeats: new Map(), budget: 1, rejections: 0, lastSig: null, sameScreen: 0, files: null, outcome: 'ok', note: '' };
    this.setState('running');
    this.d.log('run: click what was found, "' + label + '"');
    const action = { name: 'click', args: { x: (rect.x + rect.w / 2 - originPhys.x) / cap.pxWidth, y: (rect.y + rect.h / 2 - originPhys.y) / cap.pxHeight, label, double: Boolean(double) } };
    const ctx = { elements: [], cap, originPhys, fg: null, files: null, browser: null, target: null };
    try {
      const under = await this.lookUnder(action, ctx);
      if (gen !== this.gen) return true;
      const type = under ? under.type.toLowerCase() : '';
      // What is written on the screen inside the control Windows found there
      // (inside: the host reads the words in a rectangle).
      let seen = '';
      if (under && under.rect && typeof inside === 'function') { try { seen = clip(inside(under.rect), 400); } catch (_) { seen = ''; } }
      const asked = matched + ' ' + (Array.isArray(tokens) ? tokens.join(' ') : '');
      if (onWords && under && (BUTTONS.has(type) || type === 'hyperlink') && wordsOf(under.name).length && !sharesWord(under.name, asked + ' ' + (control || '') + ' ' + seen)) {
        this.d.log('click what was found: "' + under.name + '" (' + under.type + ') is under it, not "' + label + '"; not clicked');
        this.finish('error', 'Something else is over it now, so I did not click. It is ringed, so you can click it yourself.');
        return true;
      }
      const picture = !onWords || Boolean(content);
      // More words in there than a label holds: a card or a pane, not a button's words.
      const written = under && wordsOf(seen).length <= 12 ? asLabel(under.type, seen, { picture, said: asked, written: true }) : '';
      const card = previewFound({ matched, underName: labelOf(under, picture, asked), underWords: written, around: picture ? '' : control });
      if (card) {
        const yes = await this.askFirst(card, action, gen);
        if (gen !== this.gen) return true;
        if (!yes) { this.finish('declined', this.task && this.task.covered ? '' : 'Okay, not doing that.'); return true; }
      }
      const r = await this.d.actions.run('click', action.args, ctx);
      if (gen !== this.gen) return true;
      this.d.log('do click ' + JSON.stringify(action.args).slice(0, 120) + ' -> ' + (r.ok ? 'ok' : 'FAILED') + ': ' + (r.report || ''));
      this.task.history.push({ prose: '', results: [{ action: 'click', ok: Boolean(r.ok), report: r.report || '' }], modelMs: 0 });
      this.task.steps = 1;
      if (r.ok) this.finish('ok', '', { quiet: true });
      else if (r.refused === 'password') this.finish('guarded', 'That is a private field, so I will not click it. You fill that in.');
      else this.finish('error', 'I could not click it. It is ringed, so you can click it yourself.');
    } catch (e) { if (gen === this.gen) this.finish('error', 'I could not click it (' + clip(e.message, 80) + ').'); }
    return true;
  }

  // What Windows says sits under a click that names no listed control (a point
  // on the screenshot): { name, type, rect } kept on ctx.under for the card, or null.
  // Only a control a person acts on counts. The hit test's own fallback is a
  // pane or the page itself, whose name is the window's title, not a label.
  async lookUnder(action, ctx) {
    ctx.under = null;
    try {
      if (!this.d.actions.under) return null;
      const listed = this.d.actions.findElement ? this.d.actions.findElement({ id: action.args.id, text: action.args.text, near: action.args.near }, ctx.elements) : null;
      if (listed) return null;
      const u = await this.d.actions.under(action.args, ctx);
      if (u && !u.fallback && (u.name || u.rect)) ctx.under = { action, name: clip(u.name || '', 80), type: String(u.type || ''), rect: u.rect || null };
    } catch (_) { ctx.under = null; }
    return ctx.under;
  }

  // A search the model only worded differently may go with no card: the
  // first thing this task does, once, before the model has read anything but this one screen, and
  // only when Windows reads none of its new words on the very picture the model was given. The read
  // failing, or taking too long, leaves the card.
  async mayReword(card, cap) {
    const T = this.task;
    // T.replies: a reply that could not be read, or was a plan with no action, leaves no history, but the
    // model has read a screen by then and the picture may be another one (review 2026-12-02).
    if (!T || T.history.length || T.replies > 1 || T.reworded || !cap || !card.reworded || typeof this.d.pictureWords !== 'function') return false;
    T.reworded = true;
    let text = null;
    try { text = await Promise.race([Promise.resolve(this.d.pictureWords(cap)), new Promise((r) => { const t = setTimeout(() => r(null), PICTURE_MS); if (t.unref) t.unref(); })]); } catch (_) { text = null; }
    return typeof text === 'string' && !onPicture(card.reworded, text);
  }

  cardFor(action, ctx) {
    let targetName = '', targetType = '', fieldName = '', toName = '', fileName = '';
    try {
      // A type step names its box with text_target (its text is the words to
      // type); a click names it with text. Same lookup the action itself uses.
      // A click by place has no listed control: the button or short link
      // Windows says is under it (lookUnder, labelOf) names it instead. A long
      // link, a row of a list or a text box there is named by what it holds,
      // not by what a click does, so those are left out.
      if (action.name === 'click') { const el = this.d.actions.findElement ? this.d.actions.findElement({ id: action.args.id, text: action.args.text, near: action.args.near }, ctx.elements) : null; if (el) { targetName = el.name || ''; fieldName = el.name || ''; targetType = el.type || ''; } else if (ctx.under && ctx.under.action === action) { targetName = labelOf(ctx.under, false, ''); targetType = ctx.under.type || ''; } }
      if (action.name === 'type') { const el = this.d.actions.findElement ? this.d.actions.findElement({ id: action.args.id, text: action.args.text_target, near: action.args.near }, ctx.elements) : null; if (el) { targetName = el.name || ''; fieldName = el.name || ''; } }
      if (action.name === 'drag') { const el = this.d.actions.findElement ? this.d.actions.findElement({ id: action.args.to_id, text: action.args.to_text }, ctx.elements) : null; if (el) toName = el.name || ''; }
      if (action.name === 'open_file') { const hit = ctx.files && ctx.files[Number(action.args.index) - 1]; if (hit) fileName = hit.name || ''; }
    } catch (_) { /* a name is a courtesy */ }
    // What the leak check compares against (leak.js, ported 2026-12-01): the user's own words,
    // the goal, what Nūs remembers, the text on screen, the address this task last opened and
    // the text it last typed (an Enter sends what is in the box), and the front window's process
    // (a box in a browser sends to a site).
    const T = this.task || {};
    let memory = '';
    try { memory = String(this.d.memoryBlock() || ''); } catch (_) { memory = ''; }
    const screenText = [ctx.fg ? ctx.fg.title : ''].concat((ctx.elements || []).map((e) => e && e.name)).filter(Boolean).join('\n');
    const url = action.name === 'open_url' || action.name === 'web_search' ? addressFor(action) : '';
    const seen = {
      targetName, fieldName, toName, fileName, windowTitle: ctx.fg ? ctx.fg.title : '', nearby: '', process: ctx.fg ? String(ctx.fg.process || '') : '',
      targetType, url, request: T.said || T.request || '', memory, screenText, siteUrl: T.lastUrl || '', typedText: T.lastTyped && T.lastTyped !== T.okTyped ? T.lastTyped : '',
    };
    // [ASK:...] (reply.js): the model wants a yes first. A card the rules raise comes first; else one
    // written from the action itself, so it names exactly what a yes allows.
    return this.d.consent.preview(action, seen) || (action.ask ? this.d.consent.askCard(action, seen) : null);
  }

  // The card by the Knot: Yes or Not now, or a spoken answer. Resolves true on yes.
  async askFirst(card, action, gen) {
    const T = this.task;
    this.setState('asking');
    this.cardNo++;
    const spoken = card.title + (card.detail ? ' ' + card.detail : '') + (card.firm ? ' Press Yes to go ahead.' : ' Say yes to go ahead.');
    this.d.send('guide:bubble', { text: card.title, hint: card.detail || '', kicker: 'ask first', anchor: 'knot', task: 'hands', actions: [{ id: 'hands-yes', label: 'Yes', primary: true }, { id: 'hands-no', label: 'Not now' }], card: this.cardNo, sessionId: this.bubbleId(), speak: T.source === 'voice' ? spoken : undefined });
    const ans = await this.d.consent.pending.ask(card, action, {});
    if (gen !== this.gen) return false;
    this.setState('running');
    // Another card took its place: that one stays up, with no closing line over it.
    if (!ans.answered) { T.covered = ans.reason === 'covered'; this.d.log('card ' + (ans.reason || 'unanswered')); return false; }
    this.d.log('card answered ' + (ans.yes ? 'yes' : 'no') + ' (' + ans.how + ')');
    return ans.yes;
  }

  // After an action: wait for the screen to move and hold still (watcher), up to
  // the action's own cap. A screen that has not moved at all by `giveUp` is not
  // going to (live 2026-10-11: clicks and page opens sat out their whole 4 to
  // 5 s cap on a screen that never changed). -> true (moved), false (did not),
  // null (no watcher).
  async settle(r, screen, gen) {
    const ms = Math.max(300, Number(r.settle) || 1500);
    const giveUpMs = Math.min(ms, Math.max(300, Number(r.giveUp) || Math.min(ms, 1200)));
    if (r.lookAfter) await this.d.sleep(r.lookAfter);
    if (!this.d.watcher) { await this.d.sleep(Math.min(ms, 800)); return null; }
    const baseline = this.d.fingerprint && screen.cap ? this.d.fingerprint(screen.cap) : null;
    try { const out = await this.d.watcher.waitForChange(ms, baseline, () => gen !== this.gen, { giveUpMs }); return Boolean(out.changed); }
    catch (_) { return null; }
  }

  finish(outcome, text, opts = {}) {
    const T = this.task;
    if (!T) return;
    T.outcome = outcome;
    if (!T.covered) this.d.retract();   // what took its card's place stays up
    if (text) this.d.send('guide:bubble', { text, anchor: 'knot', task: 'hands', kicker: outcome === 'ok' ? 'done' : outcome === 'declined' || outcome === 'away' || outcome === 'guarded' ? 'stopped' : '', kind: outcome === 'error' ? 'error' : '', actions: [{ id: 'dismiss', label: 'OK' }], sessionId: this.bubbleId(), speak: T.source === 'voice' && !opts.quiet ? text : undefined });
    this.d.log('finish ' + outcome + ' after ' + T.history.length + ' steps: ' + clip(text, 80));
    this.gen++;
    this.state = 'idle';
    this.last = { goal: T.goal, plan: T.plan, said: T.said, typed: T.lastTyped, request: T.request, source: T.source, outcome, question: outcome === 'asked' ? String(text || '') : '', steps: T.history.length, history: T.history.slice(-HISTORY_CARRY), endedAt: this.d.now() };
    this.task = null;
    this.d.send('guide:state', { state: 'idle', task: 'hands' });
    try { this.d.onActive(false); } catch (_) { /* a hook never breaks the loop */ }
  }
}

module.exports = { HandsAgent, isSwitcher, MAX_STEPS, EXTRA_STEPS, REPEAT_LIMIT, DONE_REJECTIONS, RESUME_WINDOW_MS };
