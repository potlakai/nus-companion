'use strict';
// What Hands asks before doing, and when a spoken "yes" counts.
//
// A click or key that sends, buys, pays, submits, deletes, posts, publishes,
// quits or signs out is never taken on the model's say-so (the irreversible
// five, IRREVERSIBLE below, are checked first and cannot be waved through by
// anything the model writes): a card drops by the
// Knot with Yes and Not now, and nothing else in that reply runs until the
// person answers. Typing with Enter into a message, chat or mail box asks too.
// A spoken "yes" that answers the Knot's own question counts once, for that
// step, never for money. An address, a search or Enter that would carry words
// the user did not say to a site asks too (leak.js). Pure functions and one
// small pending-card store.
const { leakCard } = require('./leak');
const { normKeys } = require('./keys');

const RISKY_LABEL = /\b(buy|purchase|pay|checkout|check out|place order|order now|confirm order|send|submit|delete|remove|discard|erase|trash|transfer|subscribe|unsubscribe|confirm|complete order|rent|reserve|upgrade|renew|start (?:a |your |my )?(?:free )?trial|sign out|log out|logout|book|publish|post|share|merge|deploy|uninstall|reset|format|empty|clear all|apply|save changes|turn in|hand in)\b/i;
const SAFE_LABEL = /\b(apply (filters?|changes?|settings?)|sort|filter|search|cancel|close|back|next|previous|open|view|show|details?|more|less|expand|collapse|refresh|reload|home|help)\b/i;
const MONEY = /\b(buy|purchase|pay|checkout|check out|order|transfer|subscribe|donate|tip|card|price|rent|reserve|upgrade|renew|trial|\$)\b/i;
// Keys that end or send something on their own.
// Judged on normKeys (keys.js): one spelling per chord.
const RISKY_KEYS = /^(?:ctrl\+enter|alt\+f4|ctrl\+shift\+enter|ctrl\+q|ctrl\+shift\+q|delete|shift\+delete|ctrl\+d)$/i;
const MESSAGE_FIELD = /\b(message|chat|reply|comment|compose|email|mail|to:|subject|post|tweet|status|dm|discord|slack|teams|whatsapp|messenger|messages|messaging|telegram)\b|\bdirect\b.{0,6}\binstagram\b|^\s*signal\s*$/i;
const YES = /^\s*(?:(?:yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|confirm|please do|go for it|send it|submit it|that's right|of course|correct)(?:,? (?:please|thanks|thank you))?[\s.,!…]*)+$/i;
const NO = /^\s*(?:(?:no,? thanks|no,? thank you|no|nope|nah|not now|not yet|stop|cancel(?: that| it)?|(?:don't|do not)(?: do (?:that|it)| send it)?|never mind|nevermind|forget it|leave it|wait|hold on)[\s.,!…]*)+$/i;
// Words that are only ever an answer. With no card up they never start Hands (index.js).
const straight = (text) => String(text || '').replace(/[‘’]/g, "'");
function bareAnswer(text) { const t = straight(text); return YES.test(t) || NO.test(t); }
// How long a card waits before it closes itself as a no. A minute is long enough to read one line and
// look at the screen behind it, and short enough that the screen a yes was about is still the screen.
const PENDING_TTL_MS = 60000;
// Files Windows runs rather than shows (security validation 2026-11-01, L1).
const RUNS_CODE = /\.(exe|msi|bat|cmd|com|scr|pif|ps1|vbs|vbe|js|jse|wsf|wsh|hta|lnk|url|cpl|jar|reg|msc)$/i;

// The irreversible five. These never run on the model's say-so, whatever the
// label lists above decide and whatever the model writes in its arguments
// ("safe": true, "confirmed": true, a note that the user already agreed): only
// a clicked Yes, or a spoken yes for anything but money, lets one through.
// Checked first, before preview's softer rules, so a "safe" word on the same
// control ("Search and delete", "Apply and send") cannot wave it past.
const IRREVERSIBLE = [
  { kind: 'pay', re: /\b(pay|payment|buy|purchase|checkout|check out|place (?:your |my )?order|order now|confirm (?:order|purchase|payment)|donate|transfer)\b/i },
  { kind: 'send', re: /\b(send|reply all|send now|enviar|senden|envoyer|invia|inviare|verzenden|verstuur)\b/i },
  { kind: 'submit', re: /\b(submit|turn in|hand in)\b/i },
  { kind: 'delete', re: /\b(delete|erase|permanently remove|empty (?:the )?(?:trash|bin|recycle bin)|move to (?:the )?(?:trash|bin))\b/i },
  { kind: 'post', re: /\b(post|publish|tweet|retweet|repost|publicar|publier|posten|pubblica)\b/i },
];
// Keys that send, submit or delete on their own (Ctrl+Enter sends in Gmail,
// Outlook and Teams; Alt+S sends in Outlook; Shift+Delete skips the bin).
// Keyed by normKeys (keys.js), so "control+return+" is Ctrl+Enter (review 2026-12-01).
const IRREVERSIBLE_KEYS = { 'ctrl+enter': 'send', 'ctrl+shift+enter': 'send', 'alt+s': 'send', 'delete': 'delete', 'shift+delete': 'delete', 'ctrl+d': 'delete' };

function clip(s, n) { s = String(s == null ? '' : s).replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; }

function irreversibleKind(text) {
  const t = String(text || '');
  if (!t.trim()) return null;
  for (const k of IRREVERSIBLE) if (k.re.test(t)) return k.kind;
  // A button that says only this posts; "Add a comment" and "Read comments" do not.
  if (/(?:^|\/)\s*comment\s*(?:$|\/)/i.test(t)) return 'post';
  return null;
}

// -> null, or { kind } when this action is one of the irreversible five.
// ctx: { targetName, fieldName, windowTitle, nearby, toName } as the agent
// resolved them from the screen (never from the model's own arguments alone).
function irreversible(action, ctx = {}) {
  const name = String(action && action.name || '');
  const a = (action && action.args) || {};
  if (name === 'click') {
    const kind = irreversibleKind([ctx.targetName, a.text, a.label].filter(Boolean).join(' / '));
    return kind ? { kind } : null;
  }
  if (name === 'press') {
    const keys = normKeys(a.keys);
    if (IRREVERSIBLE_KEYS[keys]) return { kind: IRREVERSIBLE_KEYS[keys] };
    if (/^ctrl\+(?:.*\+)?enter$/.test(keys)) return { kind: 'send' };
    // Enter in a message, chat or mail box sends it (Discord, Slack, Teams, WhatsApp).
    if (keys === 'enter' && riskyTyping({ submit: true, fieldName: ctx.fieldName, windowTitle: ctx.windowTitle, nearby: ctx.nearby })) return { kind: 'send' };
    return null;
  }
  if (name === 'type') {
    if (riskyTyping({ submit: Boolean(a.submit), fieldName: ctx.fieldName, windowTitle: ctx.windowTitle, nearby: ctx.nearby })) return { kind: 'send' };
    return null;
  }
  if (name === 'drag') {
    if (/\b(trash|recycle|bin|delete)\b/i.test(String(ctx.toName || a.to_text || ''))) return { kind: 'delete' };
    return null;
  }
  return null;
}
const KIND_DETAIL = { pay: 'This spends money.', send: 'This sends it.', submit: 'This submits it.', delete: 'This deletes it.', post: 'This posts it publicly.' };

// The label on a control, plus what the model called it. A harmless word
// clears a risky one ("Apply filters", "Reset search") unless a stronger word is
// there. asked: the words that were asked for, when the label was read off the
// screen around them and may have taken in a word beside it ("Back" next to
// "Place order"): then only a harmless word that was itself asked for clears
// anything (security review 2026-11-24).
function riskyLabel(text, asked) {
  const t = String(text || '');
  if (!t.trim()) return false;
  const harmless = asked === undefined ? SAFE_LABEL.test(t) : SAFE_LABEL.test(String(asked || ''));
  if (harmless && !/\b(send|submit|buy|pay|delete|post|publish)\b/i.test(t)) return false;
  // "Order" alone is a button; "Order by" and "Order history" are not.
  return RISKY_LABEL.test(t) || /(?:^|\/)\s*order\s*(?:$|\/)/i.test(t);
}
function riskyKeys(keys) { return RISKY_KEYS.test(normKeys(keys)); }
function moneyWords(text) { return MONEY.test(String(text || '')); }
// Typing that will be sent on Enter, into something that reads like a message box.
function riskyTyping({ submit, fieldName, windowTitle, nearby }) {
  if (!submit) return false;
  return MESSAGE_FIELD.test([fieldName, windowTitle, nearby].filter(Boolean).join(' '));
}

// A click on something found on the screen by its words (find and click:
// HandsAgent.clickFound). No model named it, so there is no "what the model
// called it": the card is judged on what is known about the place.
//   matched    the words on the screen that matched what was said. Always judged.
//   underName  the name Windows gives the control under the point, when that
//              name says what a click does (a button; a short link).
//   underWords the words on the screen inside that control. A button Windows
//              calls "Account" can be written "Delete account" (third pass of
//              the review): what is written on it is judged as well as its name.
//   around     with neither of those: the words round the match read off the
//              screen (find.js controlText), which stand in for the label. A
//              harmless word among them clears nothing unless it was itself
//              asked for. Not given for a click on a picture or on something
//              named as a video or an article: those words are a title.
// Nothing is cut short before it is judged (security review 2026-11-24, second
// pass: "Delete account" at the end of a long row of links was cut off the
// label and clicked with no card).
function previewFound({ matched, underName, underWords, around } = {}) {
  const m = clip(matched, 400), u = clip(underName, 400), v = clip(underWords, 400), a = clip(around, 1200);
  // The irreversible five first (ported 2026-12-01 from the October gate): no harmless word beside them clears them.
  const hard = [u, v, m].map((t) => (t ? irreversibleKind(t) : null)).find(Boolean);
  if (hard) { const shown = [u, v, m].find((t) => t && irreversibleKind(t)); return { title: clip('Click "' + shown + '"?', 80), detail: KIND_DETAIL[hard], firm: hard === 'pay' || moneyWords([u, v, m].join(' ')), irreversible: hard }; }
  const risky = [m, u, v].filter((t) => t && riskyLabel(t));
  if (!u && !v && a && riskyLabel(a, m)) risky.push(a);
  if (!risky.length) return null;
  const what = risky.join(' / ');
  // The card names what made it ask: the control's name or its words when they did,
  // else the short label round the match, else the words that matched.
  // The whole label before the matched words: "order" alone is risky too since 2026-12-01, and
  // the card should still say "Place order".
  const shown = [u, v].find((t) => t && riskyLabel(t)) || (a && a.length <= 60 && riskyLabel(a, m) ? a : null) || (m && riskyLabel(m) ? m : (a && a.length <= 60 ? a : m));
  return { title: clip('Click "' + shown + '"?', 80), detail: 'This looks like it ' + verbFor(what) + '.', firm: moneyWords(what) };
}

// Every card names its action: 'Send "hello" in Discord?', never a bare OK.
function appName(ctx) { const p = String(ctx.process || '').replace(/\.exe$/i, ''); return p ? ' in ' + clip(p.charAt(0).toUpperCase() + p.slice(1), 24) : ''; }
function sendTitle(text, ctx) { return 'Send "' + clip(text, 40) + '"' + appName(ctx) + '?'; }
// The card for [ASK:...] (reply.js): written from the action itself. null when it cannot be named.
function askCard(action, ctx = {}) {
  const name = String(action && action.name || ''), a = (action && action.args) || {};
  const say = (verb, what, quote = '"') => (String(what == null ? '' : what).trim() ? { title: verb + ' ' + quote + clip(what, 60) + quote + (name === 'open_app' ? '' : appName(ctx)) + '?', detail: '', firm: false } : null);
  if (name === 'click') return say('Click', ctx.targetName);
  if (name === 'type') return say(a.submit ? 'Send' : 'Type', a.text);
  if (name === 'press') return say('Press', a.keys, '');
  if (name === 'open_app') return say('Open', a.name, '');
  if (name === 'open_url' || name === 'web_search') return say(name === 'open_url' ? 'Open' : 'Search for', name === 'open_url' ? a.url : a.query, name === 'open_url' ? '' : '"');
  if (name === 'open_file') return say('Open', ctx.fileName);
  return null;
}

// -> null (go ahead) or { title, detail, firm } (a card; firm = a spoken yes is not enough).
function preview(action, ctx = {}) {
  const name = String(action && action.name || '');
  const a = (action && action.args) || {};
  const label = clip(a.label || a.text || ctx.targetName || '', 80);
  const hard = irreversible(action, ctx);
  if (hard) {
    const title = name === 'click' ? 'Click "' + clip(ctx.targetName || label || 'this', 60) + '"?'
      : name === 'press' ? 'Press ' + clip(a.keys, 30) + '?'
      : name === 'type' ? sendTitle(a.text, ctx)
      : name === 'drag' ? 'Drag to the ' + clip(ctx.toName || 'bin', 30) + '?' : clip(name, 20) + '?';
    const detail = name === 'type' ? clip('"' + (a.text || '') + '" will be typed and sent with Enter.', 160) : KIND_DETAIL[hard.kind];
    return { title, detail, firm: hard.kind === 'pay' || (name === 'click' && moneyWords([label, ctx.targetName].join(' '))), irreversible: hard.kind };
  }
  // Data leaving with no button labelled Send: an address or a search that
  // carries words the user did not say, Enter on a site they did not name
  // (leak.js). Checked after the five, before the softer rules below.
  const leak = leakCard(action, ctx);
  if (leak) return leak;
  if (name === 'click') {
    const what = [label, ctx.targetName].filter(Boolean).join(' / ');
    // The control's own name is judged alone as well as with what the click was
    // called: a harmless word in one ("Next", the model's word for it) never
    // clears a risky one in the other ("Place order", the button). Before
    // 2026-11-24 the two were only read as one string, and that pair got no card.
    if (riskyLabel(what) || riskyLabel(ctx.targetName)) return { title: clip('Click "' + (ctx.targetName || label) + '"?', 80), detail: 'This looks like it ' + verbFor(what) + '.', firm: moneyWords(what) };
    return null;
  }
  if (name === 'press') {
    if (riskyKeys(a.keys)) return { title: 'Press ' + clip(a.keys, 30) + '?', detail: 'That key combination sends, deletes or closes something.', firm: false };
    // Enter on its own in a message window sends what a separate type step put
    // in the box, which the type card never saw (L1).
    if (normKeys(a.keys) === 'enter' && MESSAGE_FIELD.test([ctx.fieldName, ctx.windowTitle].filter(Boolean).join(' '))) return { title: 'Press Enter?', detail: 'That may send what is in the box.', firm: false };
    return null;
  }
  if (name === 'type') {
    if (riskyTyping({ submit: Boolean(a.submit), fieldName: ctx.fieldName, windowTitle: ctx.windowTitle, nearby: ctx.nearby })) return { title: sendTitle(a.text, ctx), detail: clip('"' + (a.text || '') + '" will be typed and sent with Enter.', 160), firm: false };
    return null;
  }
  if (name === 'drag') {
    if (/\b(trash|recycle|bin|delete)\b/i.test(String(ctx.toName || a.to_text || ''))) return { title: 'Drag to the ' + clip(ctx.toName || 'bin', 30) + '?', detail: 'That throws it away.', firm: false };
    return null;
  }
  if (name === 'open_app' && RUNS_CODE.test(String(a.name || ''))) return { title: 'Run ' + clip(a.name, 40) + '?', detail: 'That is a program or script, not an app by name.', firm: true };
  // open_file on a program runs it the same way open_app would (L1): same firm card.
  if (name === 'open_file' && RUNS_CODE.test(String(ctx.fileName || ''))) return { title: 'Run ' + clip(ctx.fileName, 40) + '?', detail: 'That is a program or script, not a document.', firm: true };
  if (name === 'tidy') return { title: 'Tidy ' + clip(a.folder || 'the folder', 40) + '?', detail: String(ctx.plan || 'Files move into folders by type. "Undo" puts them back.'), firm: false };
  return null;
}
function verbFor(text) {
  const t = String(text || '').toLowerCase();
  if (/buy|purchase|pay|checkout|check out|order|subscribe|transfer/.test(t)) return 'spends money';
  if (/delete|remove|discard|erase|trash|empty|clear all|reset|format|uninstall/.test(t)) return 'deletes something';
  if (/send|submit|post|publish|share|turn in|hand in|book|merge|deploy/.test(t)) return 'sends or submits something';
  if (/sign out|log out|logout|quit/.test(t)) return 'ends your session';
  return 'cannot be undone';
}

// The one pending card, and the only thing Hands ever waits on. ask() stores it; a button, or a clear
// yes or no while it is up, answers it. It closes itself as a no after PENDING_TTL_MS.
function createPending({ now = () => Date.now(), timer = setTimeout, untimer = clearTimeout } = {}) {
  let pending = null;
  function drop(answer) { const p = pending; pending = null; untimer(p.timer); p.resolve(answer); }
  function ask(card, action, ctx) {
    if (pending) drop({ answered: false, reason: 'another card' });
    return new Promise((resolve) => {
      const p = { card, action, ctx, at: now(), resolve };
      p.timer = timer(() => { if (pending === p) drop({ answered: false, reason: 'expired' }); }, PENDING_TTL_MS);
      if (p.timer && p.timer.unref) p.timer.unref();
      pending = p;
    });
  }
  function current() { if (pending && now() - pending.at > PENDING_TTL_MS) drop({ answered: false, reason: 'expired' }); return pending; }
  function answer(yes, how) {
    const p = current();
    if (!p) return false;
    drop({ answered: true, yes: Boolean(yes), how: how || 'button' });
    return true;
  }
  // Words while a card is up: yes, no, or null, not an answer (the host closes the card and takes them as a new ask).
  // opts.roomMic: the words came from the open mic, which hears the whole room,
  // so a yes there is not the user's yes (security audit 2026-11-01). opts.heardAt:
  // words heard before the card went up were not an answer to it.
  function spoken(text, opts = {}) {
    const p = current();
    if (!p) return null;
    const t = straight(text);
    if (YES.test(t)) {
      if ((p.card && p.card.firm) || opts.roomMic || (opts.heardAt && opts.heardAt < p.at)) return 'needs-button';
      answer(true, 'voice'); return 'yes';
    }
    if (NO.test(t)) { answer(false, 'voice'); return 'no'; }
    return null;
  }
  function cancel(reason) { if (!current()) return false; drop({ answered: false, reason: reason || 'cancelled' }); return true; }
  return { ask, answer, spoken, cancel, current, get pending() { return current(); } };
}

module.exports = { preview, previewFound, askCard, bareAnswer, irreversible, irreversibleKind, riskyLabel, riskyKeys, riskyTyping, moneyWords, createPending, YES, NO, PENDING_TTL_MS, IRREVERSIBLE, IRREVERSIBLE_KEYS };
