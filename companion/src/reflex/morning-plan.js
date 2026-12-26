'use strict';
// The morning planner (storyboard 2026-11-30, section 2). The person describes
// how they start their day in their own words; this turns it into a preview of
// numbered steps they can read, fix and try before anything runs.
//
// The rule it exists for: a description produces a preview before any side
// effect, and every clause is accounted for as a step, a question, or something
// it plainly cannot do yet. The first real try ("Study music on Youtube on
// chrome, and then open notepad and greet me with ..., and then wrtie my todo
// list") was cut to its first clause and acted on at once. Here the whole
// sentence becomes four rows and one question about the broken quote.
//
// Read by code only: no model, no network, and nothing here runs anything. Pure
// functions; the app list is passed in, so tests need no Windows.
const { SITES, siteSearch, spokenDomain } = require('./router');
const { similarity } = require('./soundslike');
const { BROWSERS } = require('./executor');
const { looksSensitive } = require('../memory');

const WORDS = {
  question: 'What do you want ready when you start your day?',
  hint: 'Type, or hold Ctrl + Alt to talk.',
  example: 'Open Notepad and show my list',
  tryExample: 'Try an example',
  tell: 'Tell you',
  notNow: 'Not now',
  skip: 'Skip',
  review: 'Here is the morning I heard. Try it once?',
  tryIt: 'Try it',
  edit: 'Edit',
  keepIt: 'Keep this as your morning?',
  save: 'Save',
  discard: 'Discard',
  which: 'Which step?',
  later: 'Of course. Say \'set up my morning\' any time.',
  no: 'OK. Nothing will run in the morning.',
  empty: 'I did not catch a step in that. What should I open first?',
  needsAnswer: 'One step needs an answer first.',
  editUnclear: 'I did not get that change. Try: change step two to Calculator.',
  changeTo: 'Change it to what?',
  notYet: '(not yet)',
  lineCheck: 'Is this the line you want me to write?',
  useLine: 'Use this line',
  removeLine: 'Remove line',
  removeStep: 'Remove step',
  listWhere: 'I can put your list in the fresh Notepad document. Use that?',
  useNotepad: 'Use Notepad',
  listInNus: 'Show list in Just Click',
  removeList: 'Remove list',
  padFirst: 'Notepad has to open before the writing.',
  noLine: 'There is no line to change.',
  noSite: 'No step opens a website.',
  firstWhat: 'What should I open first?',
  writeWhat: 'What should I write?',
  greeting: 'Good morning.',
};

// Why a request is shown as "(not yet)". One short sentence each.
const WHY = {
  time: 'I run your morning when you start your day, not at a set time.',
  days: 'I run the same steps every morning.',
  classes: 'I cannot check your classes or calendar yet.',
  condition: 'I cannot check conditions like that yet.',
  reply: 'I cannot type into emails or web pages. I can write in a fresh Notepad document.',
  onlyNotepad: 'I can only write in a fresh Notepad document for now.',
  send: 'I cannot send messages or post for you.',
  click: 'I cannot click or sign in for you yet.',
  screen: 'I cannot read your screen or messages.',
  play: 'I can open a playlist link you choose, but I cannot press play.',
  sensitive: 'I will not write passwords, card numbers or ID numbers.',
  noNotepad: 'Notepad is not on this PC.',
};

const RUNNABLE = new Set(['open_app', 'open_site', 'search', 'write', 'list']);
// Placeholders: quoted text and links are lifted out before the sentence is cut
// into clauses, so a comma or "and" inside them never splits anything.
const Q = '\u0001';
const C = '\u0002';
const CUT = '\u0003';

const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const shortName = (name) => String(name || '').replace(/^(?:google|microsoft|mozilla)\s+/i, '');
const cap = (s) => String(s || '').replace(/^\s*([a-z])/, (m, c) => c.toUpperCase());
const isPadName = (name) => /^notepad$/i.test(String(name || ''));
const isPadRow = (r) => r && r.kind === 'open_app' && (isPadName(r.appName) || r.appKey === 'notepad');
const isBrowserName = (name) => BROWSERS.some(([re]) => re.test(String(name || '')));

// ---- apps and sites ---------------------------------------------------------

// Catalog aliases that are ordinary nouns: "music" is not Spotify and "my notes"
// is not Notepad when someone describes their morning.
const GENERIC = new Set(['notes', 'the notes app', 'a text editor', 'the browser', 'music', 'spreadsheet', 'a document', 'email', 'mail', 'slides', 'notebook', 'files', 'my files', 'explorer', 'recording', 'timer', 'alarm', 'take a photo', 'photo booth', 'command line', 'snip', 'stickies', 'my dashboard', 'code editor', 'the arc browser']);

function appNames(app) {
  const m = /^(.*?)\s*\((.*)\)\s*$/.exec(app.describe || '');
  const names = [app.name, shortName(app.name)].concat(m ? m[2].split(',') : []);
  return [...new Set(names.map((s) => String(s).trim().toLowerCase()).filter((s) => s && !GENERIC.has(s)))];
}

function cleanName(phrase) {
  return String(phrase || '').toLowerCase().replace(/[.,!?;:]+$/g, '').trim()
    .replace(/^(?:the|a|an)\s+/, '')
    .replace(/\s+(?:app|application|program|website|site|page|tab)$/, '').trim();
}

// -> { app } for a sure match, { suggest } for a near miss ("spotfy"), or null.
function resolveApp(phrase, apps) {
  let p = cleanName(phrase);
  const mine = /^my\s+/.test(p);
  if (mine) p = p.replace(/^my\s+/, '');
  const sq = squash(p);
  if (!sq || !apps || !apps.length) return null;
  // "my spotify" is Spotify; "my notes" is the person's own notes, not Notepad.
  const exact = apps.find((a) => (mine ? [a.name, shortName(a.name)] : appNames(a)).some((n) => squash(n) === sq));
  if (exact) return { app: exact };
  if (!mine && sq.length >= 4) {
    // "calc" for Calculator. Notepad and Notepad++ are one family: the plain one.
    const pre = apps.filter((a) => squash(a.name).startsWith(sq) || squash(shortName(a.name)).startsWith(sq))
      .sort((a, b) => a.name.length - b.name.length);
    if (pre.length && pre.every((a) => squash(a.name).startsWith(squash(pre[0].name)))) return { app: pre[0] };
  }
  if (p.split(/\s+/).length > 3) return null;
  const scored = apps.map((a) => ({ a, s: Math.max(...appNames(a).concat([a.name.toLowerCase()]).map((n) => similarity(p, n))) }))
    .sort((x, y) => y.s - x.s);
  if (scored[0] && scored[0].s >= 0.6 && (!scored[1] || scored[0].s - scored[1].s >= 0.1)) return { suggest: scored[0].a };
  return null;
}

const SITE_ALIASES = {
  youtube: 'youtube', yt: 'youtube', gmail: 'gmail', googlemail: 'gmail', google: 'google', github: 'github', reddit: 'reddit',
  instagram: 'instagram', insta: 'instagram', claude: 'claude', claudeai: 'claude', chatgpt: 'chatgpt', googlecalendar: 'calendar',
  calendar: 'calendar', googledrive: 'drive', drive: 'drive', googledocs: 'docs', docs: 'docs', linkedin: 'linkedin',
  amazon: 'amazon', netflix: 'netflix', x: 'x', twitter: 'x', spotifyweb: 'spotify_web', spotifywebplayer: 'spotify_web',
};
const SITE_NAMES = { google: 'Google', spotify_web: 'Spotify', spotify: 'Spotify', twitter: 'X', wikipedia: 'Wikipedia' };
function siteName(key) {
  if (SITE_NAMES[key]) return SITE_NAMES[key];
  if (SITES[key]) return SITES[key][1].split(',')[0].trim();
  return cap(key);
}
function resolveSite(phrase) {
  const p = cleanName(phrase).replace(/^my\s+/, '');
  if (squash(p) === 'wikipedia') return { url: 'https://en.wikipedia.org', site: 'Wikipedia' };
  const key = SITE_ALIASES[squash(p)];
  return key && SITES[key] ? { url: SITES[key][0], site: siteName(key) } : null;
}
function siteFromUrl(url) {
  let host = '';
  try { host = new URL(url).hostname.toLowerCase(); } catch (e) { return url; }
  const bare = host.replace(/^www\./, '');
  for (const k of Object.keys(SITES)) {
    try { if (new URL(SITES[k][0]).hostname.replace(/^www\./, '') === bare) return siteName(k); } catch (e) { /* fixed list */ }
  }
  return bare;
}

// The fixed addresses this file opens by name ("gmail", "search amazon"). Any
// other address came from the person, and its step shows where it really goes.
const sameUrl = (u) => String(u || '').toLowerCase().replace(/\/+$/, '');
let homes = null;
function isHome(url) {
  if (!homes) {
    homes = new Set(['https://en.wikipedia.org'].concat(Object.keys(SITES).map((k) => SITES[k][0])).map(sameUrl));
    for (const k of Object.keys(SITES).concat(Object.keys(SITE_NAMES))) { const s = siteSearch(k); if (s && s.url && !s.query) homes.add(sameUrl(s.url)); }
  }
  return homes.has(sameUrl(url));
}
// "canvas.example.edu/courses/123": the host and the path, so a step never
// hides where it goes behind the host alone. Cut to about 60 characters.
function hostPath(url) {
  let s = String(url || '');
  try { const u = new URL(url); s = u.host.replace(/^www\./, '') + (u.pathname === '/' ? '' : u.pathname) + u.search + u.hash; } catch (e) { /* shown as typed */ }
  return s.length > 60 ? s.slice(0, 57) + '...' : s;
}

// School sites have a different address at every school: never guessed.
const ADDRESS = /^(?:my\s+)?(canvas|blackboard|moodle|brightspace|d2l|schoology|school portal|student portal)$/i;

// ---- lifting quotes, links, times and conditions -----------------------------

const NEXT_VERB = '(?:open|launch|start|go to|search|look up|google|write|type|put|show|give|play|greet|say|add)';
// An opening quote with no closing one: the words run to the next ", and then".
const UNCLOSED_END = new RegExp('\\s*(?:,\\s*(?:and\\s+)?then\\b|\\s+and\\s+then\\b|;|,\\s*and\\s+(?=' + NEXT_VERB + '\\b)|\\s+and\\s+(?=' + NEXT_VERB + '\\b))', 'i');
const URL_RE = /\bhttps?:\/\/[^\s"'<>“”]+|\b(?:www\.)?[a-z0-9][a-z0-9-]*(?:\.[a-z0-9-]+)*\.(?:com|org|net|ai|io|dev|app|co|edu|gov|us|uk|ca|tv|me|gg|ly)\b(?:\/[^\s"'<>“”]*)?/gi;

// The placeholders are control characters, so none may come in with the words:
// a pasted one would read as a token that was never kept, and throw.
const CONTROL = /[\x00-\x1f\x7f]+/g;

function protect(text, tokens) {
  const raw = String(text || '').replace(CONTROL, ' ');
  const keep = (tok) => { tokens.push(tok); return Q + (tokens.length - 1) + Q; };
  let out = '';
  let i = 0;
  while (i < raw.length) {
    const ch = raw[i];
    if (ch === '"' || ch === '“' || ch === '”' || ch === '„') {
      const rest = raw.slice(i + 1);
      const close = rest.search(/["“”]/);
      if (close >= 0) { out += keep({ type: 'quote', text: rest.slice(0, close).trim(), open: false }); i += close + 2; continue; }
      const end = rest.search(UNCLOSED_END);
      const body = end >= 0 ? rest.slice(0, end) : rest;
      out += keep({ type: 'quote', text: body.trim(), open: true });
      i += 1 + body.length;
      continue;
    }
    // A single quote opens only after a space ("don't" and "today's" never do)
    // and must close before a space or punctuation; an unpaired one is just text.
    if ((ch === "'" || ch === '‘') && (i === 0 || /[\s(:]/.test(raw[i - 1])) && /\S/.test(raw[i + 1] || '')) {
      const m = /^(.*?\S)['’](?=$|[\s,.;:!?)])/.exec(raw.slice(i + 1));
      if (m) { out += keep({ type: 'quote', text: m[1], open: false }); i += 1 + m[0].length; continue; }
    }
    out += ch;
    i++;
  }
  out = out.replace(/’/g, "'");
  return out.replace(URL_RE, (u) => {
    const tail = /[.,!?;:)]+$/.exec(u);
    const core = tail ? u.slice(0, -tail[0].length) : u;
    // An address is never opened without encryption: "http://" becomes "https://".
    return keep({ type: 'url', url: 'https://' + core.replace(/^https?:\/\//i, '') }) + (tail ? tail[0] : '');
  });
}

function restore(t, tokens) {
  return String(t || '')
    .replace(new RegExp(Q + '(\\d+)' + Q, 'g'), (m, n) => { const k = tokens[+n]; return !k ? '' : k.type === 'url' ? k.url : k.text; })
    .replace(new RegExp(C + '(\\d+)' + C, 'g'), (m, n) => (tokens[+n] ? tokens[+n].said : ''));
}
function tokenIn(t, tokens, type) {
  const re = new RegExp(Q + '(\\d+)' + Q, 'g');
  for (let m = re.exec(t); m; m = re.exec(t)) if (tokens[+m[1]] && tokens[+m[1]].type === type) return tokens[+m[1]];
  return null;
}
const dropTokens = (t) => String(t || '').replace(new RegExp(Q + '\\d+' + Q, 'g'), ' ').replace(/\s+/g, ' ').trim();

// "when I get on", "every morning": that is what a morning routine is, so the
// words say nothing more and are dropped.
const MORNING_WORDS = /\b(?:when i (?:get on|start (?:my )?(?:day|pc|laptop|computer)|start(?=\s*(?:$|[,.;!?]|and\b|then\b))|wake up|log ?in|sign in|open (?:my )?(?:laptop|pc|computer)|turn on (?:my )?(?:laptop|pc|computer))|in the morning|every morning|each morning|every day|first thing(?: in the morning)?|to start (?:my|the) day)\b/gi;
const COND_RE = new RegExp('\\b(?:unless|only if|if|except (?:when|if)|only when|as long as|when)\\b[^,;' + Q + CUT + ']+?(?=\\s*(?:[,;]|[.!?](?:\\s|$)|\\band then\\b|\\bthen\\b|\\s(?:and\\s+)?' + NEXT_VERB + '\\b|$))', 'gi');
const DAYS_RE = /\b(?:only on|on|every|except(?: on)?)\s+(?:weekdays?|weekends?|(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\b/gi;
const TIME_RE = /\b(?:at|around|by|before|after|until)\s+(?:\d{1,2}(?::\d{2})?(?:\s*(?:am|pm|a\.m\.|p\.m\.))?|noon|midnight)(?![\w:])|\b\d{1,2}(?::\d{2})?\s*(?:am|pm)\b/gi;

function extractConds(t, tokens) {
  const cut = (said, why) => { tokens.push({ type: 'cond', said: said.trim(), why }); return ' ' + CUT + C + (tokens.length - 1) + C + CUT + ' '; };
  return t.replace(MORNING_WORDS, ' ')
    .replace(COND_RE, (m) => cut(m, /\b(?:class|classes|lecture|school|calendar|meeting|busy|free)\b/i.test(m) ? WHY.classes : WHY.condition))
    .replace(DAYS_RE, (m) => cut(m, WHY.days))
    .replace(TIME_RE, (m) => cut(m, WHY.time))
    .replace(/\s+/g, ' ').trim();
}

// ---- cutting into clauses ----------------------------------------------------

// In a list of morning steps, commas and "and" separate steps. A free line to
// write is stitched back together afterwards (see build).
const SEP = /(\s*\u0003\s*|\s*;\s*|[.!?]+\s+|\s*,\s*(?:and\s+then|and\s+also|then|and|also|plus|but)\s+|\s*,\s*|\s+(?:and\s+then|and\s+also|after\s+that|then|also|plus|but|and|n|&|\+)\s+)/i;
const SOFT = /^\s*(?:,|and|n|&)\s*$/i;
const CORRECTION = /^(.*?)[\s,]+(?:actually|no wait|wait no|i mean|sorry|or rather|rather|make that|scratch that)[\s,]+(.+)$/i;
const CORRECTION_LEAD = /^(?:actually|no wait|wait no|i mean|sorry|or rather|rather|make that|scratch that)[\s,]+/i;

function splitPieces(t) {
  const parts = t.split(SEP);
  const pieces = [];
  let sep = '';
  for (let k = 0; k < parts.length; k++) {
    if (k % 2 === 1) { sep = parts[k]; continue; }
    const text = parts[k].trim();
    if (!text) continue;
    // "open chrome, actually edge": a later correction in the same breath wins.
    if (CORRECTION_LEAD.test(text) && pieces.length) { pieces[pieces.length - 1].text += ' actually ' + text.replace(CORRECTION_LEAD, ''); continue; }
    pieces.push({ text, sep });
  }
  return pieces;
}

// ---- reading one clause --------------------------------------------------------

const LEAD = /^(?:(?:and|then|also|plus|so|oh|ok|okay|um+|uh+|hmm+|erm|like|just|first|firstly|next|after that|finally|lastly|but|please|pls|can you|could you|would you|will you|i want you to|i want to|i'?d like (?:you )?to|i need (?:you )?to|lets|let'?s|now|maybe|usually|normally|i usually|i normally|i always|i just|i)[\s,]+)+/i;
const TAIL = /(?:[\s,]+(?:pls|plz|please|thanks|thank you|i guess|i think|i suppose|too|as well|also|for me|real quick|or whatever|or something|or so|and stuff|first|right away|maybe|for now|ok|okay))+[\s.!?]*$/i;
const stripLead = (t) => String(t || '').replace(LEAD, '').trim();
const stripTail = (t) => String(t || '').replace(TAIL, '').replace(/[\s.,!?;:]+$/, '').trim();

const NEGATE = /^(?:no|not|don'?t|dont|do not|never|without|skip|nothing|no more|stop)\b/i;
const SAME = /\b(?:same (?:stuff|thing|things|setup|as (?:yesterday|last time|before))|like yesterday|the usual|my usual)\b/i;
const SEND = /^(?:reply|respond|send|email|e-mail|text(?!\s+editor)|message|dm|post|tweet|comment|call|ring)\b/i;
const CLICK = /^(?:click|press|tap|log ?in|sign ?in|login|signin|fill(?: in| out)?|submit|join|unmute|scroll)\b/i;
const SCREEN = /^(?:read|summari[sz]e|check (?:if|whether|for|what)|see (?:if|what)|look at|watch|scan|tell me (?:if|what|when|whether)|let me know)\b/i;
const GREET = /^(?:greet me|say)\b(?:\s+(?:with|by saying|saying|like))?[\s,:]*(.*)$/i;
const WRITE = /^(?:write|type|put|jot(?:\s+down)?|enter|note down)\b(?:\s+(?:down|out))?[\s,:]*(.*)$/i;
const SEARCH = /^(?:search(?:\s+for)?|look\s+up|google(?!\s+(?:calendar|drive|docs|chrome|maps|sheets|slides)\b))\b[\s,:]*(.*)$/i;
const PLAY = /^play\b[\s,:]*(.*)$/i;
const OPEN = /^(open(?:\s+up)?|launch|start(?:\s+up)?|go\s+to|go\s+on|get\s+on|hop\s+on|pull\s+up|bring\s+up|load|visit|check|show(?:\s+me)?|do|run)\b[\s,:]*(.*)$/i;
const BROWSER_TAIL = /\s+(?:on|in|using|with|through|via)\s+(?:the\s+)?(google\s+chrome|microsoft\s+edge|mozilla\s+firefox|chrome|edge|firefox|brave|opera|arc)(?:\s+browser)?\s*$/i;
const BROWSER_WORD = /\b(?:google\s+chrome|microsoft\s+edge|mozilla\s+firefox|chrome|edge|firefox|brave|opera|arc)\b/gi;
const WEB_PLACE = /\b(?:in|into|on|as)\s+(?:a |an |the |my )?(?:reply|email|e-mail|message|comment|chat|dm|tweet|post|page|web ?page|website|site|form|search (?:bar|box)|gmail|google docs|docs|outlook|discord|slack|whatsapp|browser)\b/i;
const PAD_PLACE = /\s+(?:in|into|on)\s+(?:a |an |the |my )?(?:(?:new|fresh|blank)\s+)?(?:notepad|note pad|notepad document|document|doc|note)\s*$/i;
const LIST_VERB = /^(?:(?:write|type|put|add|show(?:\s+me)?|give(?:\s+me)?|open|pull\s+up|bring\s+up|display|get|make|jot(?:\s+down)?|read(?:\s+me)?|tell\s+me)\s+)/i;
const LIST_RE = /^(?:(?:my|the|our|a|today'?s|todays|daily|this)\s+)*(?:(?:to-?do|todo|to\s+do|task|daily)\s+)?(?:to-?do(?:\s*list)?|to\s+do(?:\s*list)?|todos?|list|tasks?|agenda)(?![\w'-])(.*)$/i;
const DUE_RE = /^(?:(?:what'?s|what is|whats|everything|stuff|things|items|what i have|anything)\s+)?due(?:\s+today)?(?![\w'-])(.*)$/i;

// One-letter slips of the four verbs a morning uses ("wrtie", "tpye", "serch").
const VERB_FIX = ['write', 'type', 'open', 'search'];
const NOT_TYPO = new Set(['white', 'wire', 'wrote', 'writ', 'tape', 'hype', 'tyre', 'typo', 'types', 'pen', 'oven', 'often', 'opens', 'opera', 'sear', 'reach', 'peach', 'tops', 'ope', 'oops']);
function osa(a, b) {
  const d = [];
  for (let i = 0; i <= a.length; i++) d[i] = [i];
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}
function fixVerb(t) {
  const m = /^([A-Za-z]+)(.*)$/.exec(t);
  if (!m) return t;
  const w = m[1].toLowerCase();
  if (VERB_FIX.includes(w) || NOT_TYPO.has(w) || w.length < 3) return t;
  for (const v of VERB_FIX) if ((w.length >= 4 || v === 'open') && osa(w, v) === 1) return v + m[2];
  return t;
}

// "open chrome actually edge" is "open edge"; "study music on youtube on chrome
// actually edge" keeps the search and swaps the browser.
function correct(t, apps) {
  const m = CORRECTION.exec(t);
  if (!m) return t;
  const before = m[1].trim();
  const after = m[2].trim();
  const a = resolveApp(after, apps);
  if (a && a.app && isBrowserName(a.app.name)) {
    const hits = [...before.matchAll(BROWSER_WORD)];
    if (hits.length) { const h = hits[hits.length - 1]; return before.slice(0, h.index) + after + before.slice(h.index + h[0].length); }
    if (!OPEN.test(before) || /\S+\s+\S+/.test(before.replace(OPEN, '$2'))) return before + ' in ' + after;
  }
  if (new RegExp('^' + NEXT_VERB + '\\b', 'i').test(after)) return after;
  const v = OPEN.exec(before);
  return (v ? v[1] + ' ' : '') + after;
}

const unknown = (said, suggest, ask) => {
  const r = { kind: 'unknown', said, suggest: suggest ? { appKey: suggest.key, appName: suggest.name } : null };
  if (ask) r.ask = ask;
  return r;
};
const unsup = (said, why) => ({ kind: 'unsupported', said, why });
const lastApp = (specs) => { for (let i = specs.length - 1; i >= 0; i--) if (specs[i].kind !== 'unsupported') return specs[i]; return null; };

function readList(t, ctx) {
  const body = t.replace(LIST_VERB, '');
  const due = DUE_RE.exec(body);
  const m = due || LIST_RE.exec(body);
  if (!m) return null;
  const rest = m[1].replace(/\b(?:for today|for the day|today|too|as well)\b/gi, ' ').replace(/\s+/g, ' ').trim();
  const spec = { kind: 'list' };
  if (due) spec.dueToday = true;
  if (!rest) return [spec];
  const pad = ctx.apps.find((a) => isPadName(a.name));
  let place = null;
  if (/^(?:there|here|in it|in that|below (?:that|it)|under (?:that|it)|after (?:that|it))$/i.test(rest)) {
    const last = lastApp(ctx.specs);
    // "open notion and write my todo there": the list cannot go into Notion,
    // so the person is asked whether the fresh Notepad document will do.
    if (last && last.kind !== 'write' && !isPadRow(last) && (last.kind === 'open_app' || last.kind === 'open_site') && pad) spec.askWhere = true;
    return [spec];
  }
  const pm = /^(?:in|into|on)\s+(?:a |an |the |my )?(?:(?:new|fresh|blank)\s+)?(.+)$/i.exec(rest);
  if (!pm) return null;
  place = pm[1].trim();
  if (/^(?:n[uū]s|the app|app|the card|card|here)$/i.test(place)) { spec.where = 'nus'; spec.whereChosen = true; return [spec]; }
  if (/^(?:notepad|note pad|notepad document|document|doc|note)$/i.test(place)) { spec.needNotepad = true; return [spec]; }
  const a = resolveApp(place, ctx.apps);
  if (a && a.app && isPadName(a.app.name)) { spec.needNotepad = true; return [spec]; }
  if (a && a.app) { if (pad) spec.askWhere = true; return [spec]; }
  return null;
}

function writeSpec(payload, said, ctx, greet) {
  const tok = tokenIn(payload, ctx.tokens, 'quote');
  let rest = dropTokens(payload);
  if (WEB_PLACE.test(rest)) return [unsup(said, WHY.reply)];
  const last = lastApp(ctx.specs);
  const into = /\s*\b(?:in|into|inside|on)\s+(?:a |an |the |my )?(?:(?:new|fresh|blank)\s+)?([\w ]+?)\s*$/i.exec(tok ? ' ' + rest : rest);
  if (into && !PAD_PLACE.test(' ' + into[0].trim())) {
    const a = resolveApp(into[1], ctx.apps);
    if (a && a.app && !isPadName(a.app.name)) return [unsup(said, WHY.onlyNotepad)];
  }
  if (/(?:^|\s)there$/i.test(rest) && last && last.kind === 'open_app' && !isPadRow(last)) return [unsup(said, WHY.onlyNotepad)];
  let text;
  if (tok) text = tok.text;
  else text = rest.replace(PAD_PLACE, '').replace(/[\s.,;:]+$/, '').trim();
  const spec = { kind: 'write', text };
  if (tok && tok.open) spec.unclosed = true;
  if (!tok) spec.free = true;
  if (!text && greet) { spec.text = WORDS.greeting; spec.fixed = true; delete spec.free; }
  if (!spec.text) return [unknown(said, null, WORDS.writeWhat)];
  return [spec];
}

function stripBrowser(t, apps) {
  const bm = BROWSER_TAIL.exec(t);
  if (!bm) return { t, browser: null };
  const a = resolveApp(bm[1], apps);
  return { t: t.slice(0, bm.index).trim(), browser: a && a.app && isBrowserName(a.app.name) ? a.app.name : null };
}

function urlSpec(t, ctx) {
  const tok = tokenIn(t, ctx.tokens, 'url');
  if (!tok) return null;
  // Only a whole https address is kept; anything else is asked about.
  let ok = false;
  try { ok = new URL(tok.url).protocol === 'https:'; } catch (e) { ok = false; }
  if (!ok) return unknown(restore(t, ctx.tokens).trim(), null);
  // The space in front lets "<address> in edge" name its browser: with the
  // address lifted out, "in edge" is all that is left.
  const { browser } = stripBrowser(' ' + dropTokens(t), ctx.apps);
  return { kind: 'open_site', url: tok.url, site: siteFromUrl(tok.url), browser };
}

function searchSpec(payload, said, ctx) {
  const { t, browser } = stripBrowser(payload, ctx.apps);
  const text = restore(t, ctx.tokens).trim();
  const ss = siteSearch(text);
  if (ss && ss.query) return { kind: 'search', url: ss.url, site: siteName(ss.site), query: ss.query, browser };
  if (ss) return { kind: 'open_site', url: ss.url, site: siteName(ss.site), browser };
  const query = text.replace(/^["'\s]+|["'.,!?\s]+$/g, '');
  if (!query) return resolveSite('google') ? Object.assign(resolveSite('google'), { kind: 'open_site', browser }) : unknown(said, null);
  return { kind: 'search', url: 'https://www.google.com/search?q=' + encodeURIComponent(query), site: 'Google', query, browser };
}

function openSpec(target, verb, said, ctx) {
  const viaUrl = urlSpec(target, ctx);
  if (viaUrl) return viaUrl;
  const { apps } = ctx;
  let { t, browser } = stripBrowser(target, apps);
  t = restore(t, ctx.tokens).trim();
  if (!t) {
    if (browser) { const b = resolveApp(browser, apps); return { kind: 'open_app', appKey: b.app.key, appName: b.app.name }; }
    return unknown(said, null, WORDS.firstWhat);
  }
  // A clause with no verb starts the sentence's own words: "Study music on
  // Youtube" is a search for "study music", not for a capital S.
  if (!verb) t = t.replace(/^([A-Z])(?=[a-z])/, (c) => c.toLowerCase());
  if (/\bdot\s+(?:com|org|net|ai|io|dev|app|co|edu|gov)\b/i.test(t)) {
    const url = spokenDomain(t);
    if (url) return { kind: 'open_site', url, site: siteFromUrl(url), browser };
  }
  const ss = siteSearch(t);
  if (ss && ss.query) return { kind: 'search', url: ss.url, site: siteName(ss.site), query: ss.query, browser };
  const a = resolveApp(t, apps);
  if (a && a.app) return { kind: 'open_app', appKey: a.app.key, appName: a.app.name };
  const site = resolveSite(t);
  if (site) return Object.assign({ kind: 'open_site' }, site, { browser });
  if (ss) return { kind: 'open_site', url: ss.url, site: siteName(ss.site), browser };
  const words = restore(target, ctx.tokens).trim();
  const school = ADDRESS.exec(t);
  if (school) return unknown(words, null, 'Which ' + cap(school[1].toLowerCase()) + ' address should I open?');
  if (a && a.suggest) return unknown(words, a.suggest);
  if (/\bclass(?:es)?\b/i.test(t)) return unknown(words, null, 'Which site has your classes?');
  if (verb && /^do$/i.test(verb)) return unknown(words, null, 'What should I open for \'' + words + '\'?');
  return unknown(words, null);
}

function readClause(piece, ctx) {
  let t = stripTail(stripLead(piece));
  if (!t) return [];
  const cond = new RegExp('^' + C + '(\\d+)' + C + '$').exec(t);
  if (cond) { const k = ctx.tokens[+cond[1]]; return [unsup(k.said, k.why)]; }
  // "no music", "don't read my email": respected, never a step.
  if (NEGATE.test(t)) { ctx.left.push(restore(t, ctx.tokens)); return []; }
  t = fixVerb(correct(t, ctx.apps));
  const said = restore(t, ctx.tokens);
  if (SAME.test(t)) return [unknown(said, null, WORDS.firstWhat)];
  const list = readList(t, ctx);
  if (list) return list;
  if (SEND.test(t)) return [unsup(said, WHY.send)];
  if (CLICK.test(t)) return [unsup(said, WHY.click)];
  if (SCREEN.test(t)) return [unsup(said, WHY.screen)];
  let m = GREET.exec(t);
  if (m) return writeSpec(m[1], said, ctx, true);
  m = WRITE.exec(t);
  if (m) return writeSpec(m[1], said, ctx, false);
  m = SEARCH.exec(t);
  if (m && m[1]) return [searchSpec(m[1], said, ctx)];
  m = PLAY.exec(t);
  if (m) {
    const viaUrl = urlSpec(m[1], ctx);
    if (viaUrl) return [viaUrl];
    const s = searchSpec(m[1], said, ctx);
    if (s.kind === 'search' && s.site !== 'Google') return [s];
    const a = resolveApp(stripBrowser(restore(m[1], ctx.tokens), ctx.apps).t, ctx.apps);
    if (a && a.app) return [{ kind: 'open_app', appKey: a.app.key, appName: a.app.name }];
    return [unsup(said, WHY.play)];
  }
  m = OPEN.exec(t);
  return [openSpec(m ? m[2] : t, m ? m[1] : '', said, ctx)];
}

// ---- building a plan -------------------------------------------------------------

function buildSpecs(raw, apps) {
  const tokens = [];
  const text = extractConds(protect(String(raw || '').replace(/\s+/g, ' ').trim(), tokens), tokens);
  const ctx = { apps, tokens, specs: [], left: [] };
  for (const p of splitPieces(text)) {
    const got = readClause(p.text, ctx);
    const prev = ctx.specs[ctx.specs.length - 1];
    // "write salt and pepper": a free line to write was cut at "and" or a
    // comma; a next piece that is no step of its own belongs to the line.
    if (got.length === 1 && got[0].kind === 'unknown' && !got[0].suggest && !got[0].ask && prev && prev.kind === 'write' && prev.free && SOFT.test(p.sep)) {
      prev.text = (prev.text + p.sep + restore(p.text, tokens)).replace(/\s+/g, ' ').replace(/\s+,/g, ',').trim();
      continue;
    }
    ctx.specs.push(...got);
  }
  let specs = ctx.specs.map((s) => {
    if (s.kind === 'write' && looksSensitive('note', s.text)) return unsup('a private detail', WHY.sensitive);
    return s;
  });
  // "chrome and youtube": the site opens in that browser, as one step.
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    if (s.kind !== 'open_app' || !isBrowserName(s.appName)) continue;
    let took = false;
    for (let j = i + 1; j < specs.length && (specs[j].kind === 'open_site' || specs[j].kind === 'search') && !specs[j].browser; j++) { specs[j].browser = s.appName; took = true; }
    if (took) { specs.splice(i, 1); i--; }
  }
  specs = ensurePad(specs, apps, true);
  for (const s of specs) delete s.free;
  return { specs, left: ctx.left };
}

// A write needs a fresh Notepad document: with no "open Notepad" before it, one
// goes in front. Without Notepad on the PC the write cannot happen at all.
function ensurePad(rows, apps, mark) {
  const pad = (apps || []).find((a) => isPadName(a.name));
  const out = [];
  let seen = false;
  for (const r of rows) {
    const needs = r.kind === 'write' || (r.kind === 'list' && (r.needNotepad || r.whereChosen === 'notepad'));
    if (needs && !seen) {
      if (pad) { const p = { kind: 'open_app', appKey: pad.key, appName: pad.name }; if (mark) p.auto = true; out.push(p); seen = true; }
      else if (r.kind === 'write') { out.push(unsup('write \'' + r.text + '\'', WHY.noNotepad)); continue; }
    }
    if (r.kind === 'list') delete r.needNotepad;
    out.push(r);
    if (isPadRow(r)) seen = true;
  }
  return out;
}

function labelFor(r) {
  const inB = r.browser ? ' in ' + shortName(r.browser) : '';
  switch (r.kind) {
    case 'open_app': return 'Open ' + shortName(r.appName);
    case 'open_site': return 'Open ' + (isHome(r.url) ? r.site : hostPath(r.url)) + inB;
    case 'search': return 'Search ' + r.site + ' for \'' + r.query + '\'' + inB;
    case 'write': return 'Write \'' + r.text + '\' in a fresh Notepad document';
    case 'list':
      if (r.where === 'notepad') return r.dueToday ? 'Add what is due today there' : 'Add today\'s list there';
      return r.dueToday ? 'Show what is due today' : 'Show my list';
    case 'unknown': return 'Open \'' + r.said + '\'?';
    default: return cap(String(r.said).replace(/\bi\b/g, 'I'));
  }
}

function settle(rows) {
  let padSeen = false;
  for (const r of rows) {
    if (r.kind === 'list') r.where = r.whereChosen || (padSeen ? 'notepad' : 'nus');
    r.label = labelFor(r);
    if (r.kind === 'write' || isPadRow(r)) padSeen = true;
  }
  return rows;
}

const idNum = (id) => Number(String(id || '').replace(/^r/, '')) || 0;

// Rows keep their id for as long as they exist; a new row gets the next number.
function finish(plan, rows, apps) {
  let seq = Math.max(plan.seq || 0, ...rows.map((r) => idNum(r.id)), 0);
  const out = ensurePad(rows, apps, false).map((r) => {
    delete r.auto;
    const row = { id: r.id || 'r' + (++seq), kind: r.kind, label: '' };
    for (const k of Object.keys(r)) if (k !== 'id' && k !== 'kind' && k !== 'label' && r[k] !== undefined) row[k] = r[k];
    return row;
  });
  return { kind: 'plan', rows: settle(out), seq, left: (plan.left || []).slice() };
}

const clone = (x) => JSON.parse(JSON.stringify(x));

// ---- the API ------------------------------------------------------------------------

const NO = /^(?:no|nope|nah|nothing|none|skip|skip it|skip this|skip that|no thanks|no thank you|not really|nothing really|i'?m good|i'?m fine|never ?mind|nevermind|cancel|nothing for now)$/i;
const LATER = /^(?:(?:idk|i don'?t know|um+|uh+|hmm+|hm+|ok|okay|eh|actually|honestly|sorry)[\s,]+)*(?:(?:can|could|shall) we |let'?s |maybe |i'?ll )?(?:(?:do|set up|finish) (?:this|it|that)(?: up)? )?(?:later|not now|not right now|another time|some other time|ask me later|in a bit)(?:[\s,]+(?:please|pls|maybe|thanks|ok|i guess))*\??$/i;
// An ordinary question or ask that came in while the question was up.
const NOT_AN_ANSWER = /^(?:what|where|when|why|who|whom|whose|how|which|is|are|am|was|were|do you|does|did|should|shall|will you|would you|could you tell|can you tell|remind|remember|help|tell me|explain|thanks|thank you|hi|hello|hey)\b|\?\s*$/i;

// -> null | { kind: 'no' } | { kind: 'later' } | { kind: 'plan', rows }
function planMorning(text, opts) {
  const apps = (opts && opts.apps) || [];
  const explicit = !!(opts && opts.explicit);
  const raw = String(text || '').replace(/\s+/g, ' ').trim();
  if (!raw) return null;
  const bare = raw.replace(/[.!]+$/, '').trim();
  if (LATER.test(bare)) return { kind: 'later' };
  if (NO.test(bare)) return { kind: 'no' };
  if (!explicit && NOT_AN_ANSWER.test(raw)) return null;
  const { specs, left } = buildSpecs(raw, apps);
  if (!explicit) {
    // Not sure these words answer the question: only a list of things this
    // can actually open counts, and not when most of it is a guess.
    const runnable = specs.filter((s) => RUNNABLE.has(s.kind));
    if (!runnable.some((s) => s.kind !== 'write' && !s.auto)) return null;
    if (specs.filter((s) => s.kind === 'unknown' || s.kind === 'unsupported').length > runnable.length) return null;
    // One plain command ("open spotify", "search for lofi beats") is the
    // ordinary command it looks like, and runs as one. A morning is two or more
    // steps, or says it is a morning, or is a bare list of names.
    if (runnable.filter((s) => !s.auto).length < 2 && !MORNING_SAID.test(raw) && !bareList(raw)) return null;
  }
  return finish({ seq: 0, left }, specs, apps);
}

// The words that say a description is about the start of the day.
const MORNING_SAID = /\b(?:(?:every|each)\s+morning|in\s+the\s+mornings?|when\s+i\s+start|to\s+start\s+(?:my|the)\s+day)\b/i;
// "Excel, Gmail and Spotify": two or more short names and no verb anywhere.
function bareList(raw) {
  const parts = String(raw || '').replace(/[.!\s]+$/, '').split(/\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*/i).map((s) => s.trim()).filter(Boolean);
  const verb = (p) => [OPEN, SEARCH, WRITE, PLAY, GREET, SEND, CLICK, SCREEN, NEGATE, LIST_VERB].some((re) => re.test(p));
  return parts.length >= 2 && parts.every((p) => p.split(/\s+/).length <= 3 && !verb(p));
}

// The question a row is waiting on, with its buttons, or null.
function questionOf(r) {
  if (r.kind === 'unknown') {
    if (r.suggest) return { rowId: r.id, text: 'Did you mean ' + r.suggest.appName + '?', actions: [{ id: 'use', label: 'Use ' + r.suggest.appName }, { id: 'remove', label: WORDS.removeStep }] };
    return { rowId: r.id, text: r.ask || 'What is \'' + r.said + '\'?', actions: [{ id: 'remove', label: WORDS.removeStep }] };
  }
  if (r.kind === 'write' && r.unclosed) return { rowId: r.id, text: WORDS.lineCheck, actions: [{ id: 'keep', label: WORDS.useLine }, { id: 'remove', label: WORDS.removeLine }] };
  if (r.kind === 'list' && r.askWhere) return { rowId: r.id, text: WORDS.listWhere, actions: [{ id: 'notepad', label: WORDS.useNotepad }, { id: 'nus', label: WORDS.listInNus }, { id: 'remove', label: WORDS.removeList }] };
  return null;
}

function nextQuestion(plan) {
  for (const r of (plan && plan.rows) || []) {
    const q = questionOf(r);
    if (q) return q;
  }
  return null;
}

// A typed or spoken yes or no to a question is a press on one of its buttons,
// never the new words for the step: "yes" to "Is this the line you want me to
// write?" once made a step that wrote the word "yes".
const SAID_YES = /^(?:yes|yeah|yep|yup|sure|ok|okay|correct|that'?s\s+(?:right|correct)|that\s+is\s+(?:right|correct))(?:[\s,]+(?:please|pls|thanks|thank\s+you))?[\s.!]*$/i;
const SAID_NO = /^(?:no|nope|nah|no\s+thanks|no\s+thank\s+you|wrong|that'?s\s+wrong|that\s+is\s+wrong|(?:remove|skip|delete|drop)(?:\s+(?:it|that|this))?)[\s.!]*$/i;

// The rows a typed name or address stands for, without any Notepad the build
// put in front (the plan adds its own where needed).
function readTyped(text, apps) { return buildSpecs(text, apps).specs.filter((s) => !s.auto); }

function answer(plan, rowId, reply, opts) {
  const apps = (opts && opts.apps) || [];
  const rows = clone(plan.rows);
  const i = rows.findIndex((r) => r.id === rowId);
  if (i < 0) return finish(plan, rows, apps);
  const r = rows[i];
  const said = String(reply == null ? '' : reply).replace(CONTROL, ' ').trim();
  let id = said.toLowerCase();
  const q = questionOf(r);
  const plain = said.replace(/[‘’]/g, '\'');
  // "No" to "I can put your list in the fresh Notepad document. Use that?" is
  // no to Notepad, not to the list they asked for: it shows in Nus instead.
  if (q && r.kind === 'list' && r.askWhere && /^(?:no|nope|nah|no\s+thanks|no\s+thank\s+you)[\s.!]*$/i.test(plain)) id = 'nus';
  else if (q && SAID_NO.test(plain)) id = 'remove';
  else if (q && SAID_YES.test(plain)) {
    // Yes is the first button that is not the remove. A question with no such
    // button ("What is 'my notes'?") is not answered by a yes: it stays as it is.
    const first = q.actions.find((a) => a.id !== 'remove');
    if (!first) return finish(plan, rows, apps);
    id = first.id;
  }
  if (id === 'remove') { rows.splice(i, 1); return finish(plan, rows, apps); }
  if (r.kind === 'unknown') {
    if (id === 'use' && r.suggest) rows[i] = { id: r.id, kind: 'open_app', appKey: r.suggest.appKey, appName: r.suggest.appName };
    else if (said && id !== 'use') {
      const got = readTyped(said, apps);
      if (got.length === 1) rows[i] = Object.assign({ id: r.id }, got[0]);
    }
  } else if (r.kind === 'write') {
    if (id === 'keep') delete r.unclosed;
    else if (said) {
      if (looksSensitive('note', said)) rows[i] = { id: r.id, kind: 'unsupported', said: 'a private detail', why: WHY.sensitive };
      else { r.text = said; delete r.unclosed; delete r.fixed; }
    }
  } else if (r.kind === 'list') {
    delete r.askWhere;
    if (id === 'nus') r.whereChosen = 'nus';
    else if (id === 'notepad') {
      r.whereChosen = 'notepad';
      // The list goes into the document: after Notepad opens and after any
      // lines written into it.
      rows.splice(i, 1);
      let at = rows.findIndex(isPadRow);
      if (at < 0) at = rows.length;
      else { at++; while (at < rows.length && rows[at].kind === 'write') at++; }
      rows.splice(at, 0, r);
    }
  }
  return finish(plan, rows, apps);
}

// ---- edits in the person's words ---------------------------------------------------

const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 };
const STEP_REF = /^(?:the\s+)?(?:(?:step|row|number|line|item)\s+(?:number\s+)?)?(\d+|one|two|three|four|five|six|seven|eight|nine|ten|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last)(?:\s+(?:step|one|row|line|item))?$/i;
const PRONOUN = /^(?:that|it|this|that one|this one|that step|this step|them)$/i;
const MUSIC = /\b(?:music|lofi|lo-fi|songs?|playlist|beats|album|radio)\b/i;

function namesOf(r) {
  switch (r.kind) {
    case 'open_app': return [r.appName, shortName(r.appName), r.appKey];
    case 'open_site': return [r.site];
    case 'search': return [r.site, r.query];
    case 'unknown': return [r.said, r.suggest && r.suggest.appName];
    case 'unsupported': return [r.said];
    case 'write': return [r.text];
    default: return [];
  }
}

// -> indexes of the rows a phrase points at; more than one means "Which step?".
function resolveRef(phrase, rows) {
  let p = String(phrase || '').toLowerCase().trim().replace(/[.!?,]+$/, '').replace(/^(?:open|search|write|show|play|go to)\s+/, '');
  const st = STEP_REF.exec(p);
  if (st) {
    const n = st[1] === 'last' ? rows.length : (Number(st[1]) || NUMBERS[st[1]]);
    return n >= 1 && n <= rows.length ? [n - 1] : [];
  }
  if (PRONOUN.test(p)) return rows.length === 1 ? [0] : rows.map((_, i) => i);
  p = p.replace(/^(?:the|my|a|an|that|this)\s+/, '').replace(/\s+(?:step|one|row|line|app|site|website)$/, '').trim();
  const pick = (fn) => rows.map((r, i) => (fn(r) ? i : -1)).filter((i) => i >= 0);
  if (/^(?:greeting|line|message|text|words|note|writing|good morning)$/.test(p)) return pick((r) => r.kind === 'write');
  if (/^(?:list|to-?do(?: list)?|to do(?: list)?|todos?|tasks?|agenda|todo list)$/.test(p)) return pick((r) => r.kind === 'list');
  if (MUSIC.test(p) && p.split(/\s+/).length <= 2) {
    return pick((r) => (r.kind === 'search' && MUSIC.test(r.query)) || (r.kind === 'open_site' && /[?&]list=|\/playlist\b/i.test(r.url)) || (r.kind === 'open_app' && /spotify/i.test(r.appName)));
  }
  if (/^(?:search|searches)$/.test(p)) return pick((r) => r.kind === 'search');
  const sq = squash(p);
  if (!sq) return [];
  return pick((r) => namesOf(r).some((n) => { const s = squash(n); return s && (s === sq || (sq.length >= 4 && s.includes(sq))); }));
}

// The step a write depends on: removing or replacing that Notepad would leave
// the writing nowhere to go. -> 1-based step number of the write, or 0.
function dependentWrite(rows, i) {
  if (!isPadRow(rows[i])) return 0;
  for (let k = i + 1; k < rows.length; k++) {
    if (isPadRow(rows[k])) return 0;
    if (rows[k].kind === 'write' && !rows.slice(0, i).some(isPadRow)) return k + 1;
  }
  return 0;
}
const padOrderOk = (rows) => { let seen = false; for (const r of rows) { if (isPadRow(r)) seen = true; if (r.kind === 'write' && !seen) return false; } return true; };
const literalOf = (t, tokens) => { const tok = tokenIn(t, tokens, 'quote'); return tok ? tok.text : restore(t, tokens).trim().replace(/^["'‘“]|["'’”]$/g, ''); };
const stepOf = (rows, id) => rows.findIndex((r) => r.id === id) + 1;

const EDIT_LEAD = /^(?:(?:can you|could you|please|pls|ok|okay|actually|hey|um+|uh+|and|also|now|oh)[\s,]+)+/i;
const CHANGE_LINE = /^(?:(?:change|make|set|update|edit|fix|replace|switch)\s+(?:the\s+|my\s+)?(?:greeting|line|message|text|words|writing|note)\s+(?:to|into|with|so it says|to say)|(?:the\s+)?(?:greeting|line|message)\s+(?:should be|is))\s+(.+)$/i;
const CHANGE_BARE = /^(?:change|fix|edit|redo|swap|replace)\s+(?:that|it|this)(?:\s+(?:one|step))?$/i;
const USE = /^(?:use|switch to|open (?:it|them|that|those|everything|it all|the sites?|the websites?) in|do (?:it|that) in|in)\s+(.+)$/i;
const MOVE = /^(?:move|put|make)\s+(.+?)\s+(first|last|(?:the\s+)?(?:first|last)\s+step|to\s+the\s+(?:start|top|front|beginning|end|bottom)|at\s+the\s+(?:start|top|front|beginning|end|bottom)|(?:to\s+)?step\s+(\w+)|before\s+(.+)|after\s+(.+))$/i;
const REMOVE = /^(?:remove|delete|drop|take out|take off|get rid of|cut|lose|skip|no|don'?t|do not|without|no more)\s+(.+)$/i;
const CHANGE = /^(?:change|switch|swap|replace|make|turn|set)\s+(.+?)\s+(?:to|into|with|for)\s+(.+)$/i;
const SAID = /^(?:i said|i meant|i mean|no,? i said|it'?s|it is|it should be|should be)\s+(.+)$/i;
const NOT_THAT = /^(.+?),?\s+not\s+(.+)$/i;
const ADD = /^(?:add|also add|include|put|plus)\s+(.+?)(?:\s+(at the end|to the end|at the bottom|to the bottom|last|at the start|at the beginning|to the start|at the top|to the top|first|before step (\w+)|after step (\w+)))?$/i;

function editPlan(plan, text, opts) {
  const apps = (opts && opts.apps) || [];
  const tokens = [];
  const t = protect(String(text || '').replace(/\s+/g, ' ').trim(), tokens)
    .replace(EDIT_LEAD, '').replace(/[\s.!]+$/, '').replace(/\s+(?:please|pls|thanks|instead)$/i, '').trim();
  const rows = clone(plan.rows);
  const done = (next, say) => ({ ok: true, plan: finish(plan, next, apps), say });
  const ask = (q) => ({ ok: false, ask: q });
  if (!t) return ask(WORDS.editUnclear);
  let m;

  if ((m = CHANGE_LINE.exec(t))) {
    const writes = rows.filter((r) => r.kind === 'write');
    if (!writes.length) return ask(WORDS.noLine);
    if (writes.length > 1) return ask(WORDS.which);
    const line = literalOf(m[1], tokens);
    if (!line) return ask(WORDS.writeWhat);
    if (looksSensitive('note', line)) return ask(WHY.sensitive);
    const w = writes[0];
    w.text = line; delete w.unclosed; delete w.fixed;
    return done(rows, 'Step ' + stepOf(rows, w.id) + ' now writes \'' + line + '\'.');
  }

  if (CHANGE_BARE.test(t)) return ask(rows.filter((r) => RUNNABLE.has(r.kind) || r.kind === 'unknown').length > 1 ? WORDS.which : WORDS.changeTo);

  if ((m = USE.exec(t))) {
    const a = resolveApp(restore(m[1], tokens), apps);
    if (a && a.app && isBrowserName(a.app.name)) {
      const hit = rows.filter((r) => r.kind === 'open_site' || r.kind === 'search' || (r.kind === 'open_app' && isBrowserName(r.appName)));
      if (!hit.length) return ask(WORDS.noSite);
      for (const r of hit) {
        if (r.kind === 'open_app') { r.appKey = a.app.key; r.appName = a.app.name; } else r.browser = a.app.name;
      }
      return done(rows, 'Websites now open in ' + shortName(a.app.name) + '.');
    }
  }

  if ((m = MOVE.exec(t))) {
    const refs = resolveRef(restore(m[1], tokens), rows);
    if (refs.length > 1) return ask(WORDS.which);
    if (refs.length === 1) {
      const [row] = rows.splice(refs[0], 1);
      const where = m[2].toLowerCase();
      let at;
      if (/first|start|top|front|beginning/.test(where) && !m[3]) at = 0;
      else if (/last|end|bottom/.test(where) && !m[3]) at = rows.length;
      else if (m[3]) at = Math.min(rows.length, Math.max(0, (Number(m[3]) || NUMBERS[m[3].toLowerCase()] || 1) - 1));
      else {
        const other = resolveRef(restore(m[4] || m[5], tokens), rows);
        if (other.length !== 1) return ask(WORDS.which);
        at = m[4] ? other[0] : other[0] + 1;
      }
      rows.splice(at, 0, row);
      if (!padOrderOk(rows)) return ask(WORDS.padFirst);
      return done(rows, 'Moved ' + row.label + ' to step ' + (at + 1) + '.');
    }
  }

  if ((m = REMOVE.exec(t))) {
    const refs = resolveRef(restore(m[1], tokens), rows);
    if (refs.length !== 1) return ask(WORDS.which);
    const dep = dependentWrite(rows, refs[0]);
    if (dep) return ask('Step ' + dep + ' writes in Notepad. Remove that first?');
    rows.splice(refs[0], 1);
    return done(rows, 'Removed step ' + (refs[0] + 1) + '.');
  }

  if ((m = CHANGE.exec(t))) {
    const refs = resolveRef(restore(m[1], tokens), rows);
    if (refs.length !== 1) return ask(WORDS.which);
    return replaceRow(rows, refs[0], restore(m[2], tokens), apps, done, ask);
  }

  if ((m = SAID.exec(t)) || (m = NOT_THAT.exec(t))) {
    const wanted = restore(m[1], tokens);
    const got = readTyped(wanted, apps);
    if (got.length !== 1 || got[0].kind === 'unknown') return ask('What is \'' + wanted + '\'?');
    let refs;
    if (m.length > 2 && m[2]) refs = resolveRef(restore(m[2], tokens), rows);
    else {
      // "I said Notion": the step whose name sounds most like it.
      const name = got[0].appName || got[0].site || wanted;
      const scored = rows.map((r, i) => ({ i, s: ['open_app', 'open_site', 'unknown'].includes(r.kind) ? Math.max(0, ...namesOf(r).filter(Boolean).map((n) => similarity(name, n))) : 0 }))
        .sort((x, y) => y.s - x.s);
      refs = scored[0] && scored[0].s >= 0.3 && (!scored[1] || scored[0].s - scored[1].s >= 0.05) ? [scored[0].i] : [];
    }
    if (refs.length !== 1) return ask(WORDS.which);
    return replaceRow(rows, refs[0], wanted, apps, done, ask);
  }

  if ((m = ADD.exec(t))) {
    const got = readTyped(restore(m[1], tokens), apps);
    if (!got.length) return ask(WORDS.editUnclear);
    const odd = got.find((s) => s.kind === 'unknown');
    if (odd) return ask(odd.suggest ? 'Did you mean ' + odd.suggest.appName + '?' : 'What is \'' + odd.said + '\'?');
    const where = (m[2] || 'at the end').toLowerCase();
    let at = rows.length;
    if (/start|beginning|top|first/.test(where)) at = 0;
    else if (m[3]) at = Math.max(0, Math.min(rows.length, (Number(m[3]) || NUMBERS[m[3].toLowerCase()] || 1) - 1));
    else if (m[4]) at = Math.max(0, Math.min(rows.length, Number(m[4]) || NUMBERS[m[4].toLowerCase()] || rows.length));
    rows.splice(at, 0, ...got);
    const out = finish(plan, rows, apps);
    const added = out.rows.filter((r) => !plan.rows.some((o) => o.id === r.id));
    return { ok: true, plan: out, say: 'Added: ' + added.map((r) => r.label).join(', ') + '.' };
  }

  return ask(WORDS.editUnclear);
}

function replaceRow(rows, i, wanted, apps, done, ask) {
  const got = readTyped(wanted, apps);
  if (got.length !== 1) return ask(WORDS.editUnclear);
  if (got[0].kind === 'unknown') return ask(got[0].suggest ? 'Did you mean ' + got[0].suggest.appName + '?' : 'What is \'' + wanted + '\'?');
  if (!isPadRow(got[0])) {
    const dep = dependentWrite(rows, i);
    if (dep) return ask('Step ' + dep + ' writes in Notepad. Remove that first?');
  }
  rows[i] = Object.assign({ id: rows[i].id }, got[0]);
  const next = rows;
  return done(next, 'Step ' + (i + 1) + ' is now: ' + labelFor(Object.assign({}, got[0], { where: 'nus' })) + '.');
}

// ---- reading a plan --------------------------------------------------------------------

function ready(plan) {
  return !!(plan && plan.rows && plan.rows.some((r) => RUNNABLE.has(r.kind)) && !nextQuestion(plan));
}

function planLines(plan) {
  return ((plan && plan.rows) || []).map((r, i) => (i + 1) + '. ' + r.label + (r.kind === 'unsupported' ? ' ' + WORDS.notYet : ''));
}

function toSteps(plan) {
  const out = [];
  for (const r of (plan && plan.rows) || []) {
    if (r.kind === 'open_app' && r.appKey) out.push({ intent: 'open_app', appKey: r.appKey, appName: r.appName, label: r.label });
    else if (r.kind === 'open_site' || r.kind === 'search') out.push({ intent: 'open_site', url: r.url, browser: r.browser || null, label: r.label });
    else if (r.kind === 'write') out.push({ intent: 'write_fresh', text: r.text, label: r.label });
    else if (r.kind === 'list') {
      const s = { intent: 'show_list', where: r.where, label: r.label };
      if (r.dueToday) s.dueToday = true;
      out.push(s);
    }
  }
  return out;
}

module.exports = { planMorning, nextQuestion, answer, editPlan, ready, planLines, toSteps, WORDS, WHY };
