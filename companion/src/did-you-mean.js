'use strict';
// Never go silent on a bad hearing (0.1.42). When the hearing is empty,
// a word or two that nothing claims, or words the quick layer dropped, the Knot shows what it heard,
// asks to hear it again, and offers up to three "Did you mean ...?" choices: the closest quick
// command, an installed app or a site by the sound of its name ("oogle crome" finds Google Chrome),
// and the person's last similar ask. Nothing here runs anything: a choice runs only when the person
// presses it or says its number.
const { similarity, spokenNames } = require('./reflex/soundslike');

const MAX = 3;
const MIN_APP = 0.5;
const MIN_PHRASE = 0.6;
const MIN_RECENT = 0.5;
// Quick commands, said the way the quick layer takes them.
const QUICK = ['pause', 'play', 'next song', 'turn the volume up', 'turn the volume down', 'mute', 'lock the pc', 'take a screenshot',
  'new tab', 'minimize this window', 'maximize this window', 'show my list', 'what can you do', 'where did i leave off', 'set up my morning'];
// Not google: the quick layer takes "go to google" for the start of a search (reflex/index.js DANGLING), so the choice could not work.
const SITES = { youtube: 'YouTube', gmail: 'Gmail', github: 'GitHub', reddit: 'Reddit', instagram: 'Instagram', chatgpt: 'ChatGPT',
  netflix: 'Netflix', amazon: 'Amazon', linkedin: 'LinkedIn', spotify: 'Spotify', canvas: 'Canvas' };
const VERB = /^\s*(?:(?:hey|ok|okay|so|um+|uh+|please|pls|nus|can you|could you|can u)[\s,]+)*(?:open(?: up)?|launch|start|go to|switch to|close|quit|play)\s+(?:the\s+|my\s+)?/i;

const clean = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9\s'.]/g, ' ').replace(/\s+/g, ' ').trim();

// heard: what was heard or typed. apps: the installed catalog ({ name, describe }). recent: earlier
// asks ({ text }), newest last. -> [{ label, text }] at most three, best first, never the same twice.
function candidates(heard, { apps = [], recent = [] } = {}) {
  const said = clean(heard);
  if (!said) return [];
  const verb = (VERB.exec(said) || [''])[0].trim();
  const name = said.slice(verb.length).replace(/\s+(?:app|application|please|for me|now)$/, '').trim();
  const out = [];
  const add = (score, label, text) => { if (!out.some((c) => c.text.toLowerCase() === text.toLowerCase())) out.push({ score, label, text }); };
  const isClose = /^(?:close|quit)\b/.test(verb);
  // An app or a site by the sound of its name.
  if (name && name.split(' ').length <= 4) {
    for (const app of apps || []) {
      const names = spokenNames(app);
      let top = 0;
      for (const n of names.length ? names : [app.name]) top = Math.max(top, similarity(name, n));
      if (top >= MIN_APP) add(top, (isClose ? 'Close ' : 'Open ') + app.name, (isClose ? 'close ' : 'open ') + app.name);
    }
    if (!isClose) for (const [k, label] of Object.entries(SITES)) { const sc = similarity(name, k); if (sc >= MIN_APP) add(sc - 0.01, 'Go to ' + label, 'go to ' + k); }
  }
  // The closest quick command.
  for (const q of QUICK) { const sc = similarity(said, q); if (sc >= MIN_PHRASE) add(sc, (q[0].toUpperCase() + q.slice(1)).replace(/\bi\b/g, 'I').replace(/\bpc\b/g, 'PC'), q); }
  // The person's last similar ask (not the very same words).
  for (const r of (recent || []).slice(-20).reverse()) {
    const t = clean(r && r.text);
    if (!t || t === said) continue;
    const sc = similarity(said, t);
    if (sc >= MIN_RECENT) { add(sc - 0.02, '"' + String(r.text).slice(0, 40) + '"', String(r.text)); break; }
  }
  return out.sort((a, b) => b.score - a.score).slice(0, MAX).map(({ label, text }) => ({ label, text }));
}

// A spoken or typed pick while the choices are up: "one", "2", "the second", "number three". Only a
// number: a "yes" said for something else must never run a guess. -> 0-based index or -1.
function pickOf(text, count) {
  const t = clean(text).replace(/^(?:the|number|option|choice)\s+/, '');
  const map = { one: 0, '1': 0, first: 0, two: 1, '2': 1, second: 1, three: 2, '3': 2, third: 2 };
  const m = /^(one|two|three|first|second|third|[123])(?:\s+(?:one|please|option))?[.!]*$/.exec(t);
  const i = m ? map[m[1]] : -1;
  return i >= 0 && i < count ? i : -1;
}

module.exports = { candidates, pickOf, QUICK, SITES, MAX };
