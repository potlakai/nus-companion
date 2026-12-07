'use strict';
// One spelling for a key chord, so the consent rules judge the keys that are really pressed
// (review 2026-12-01: actions.parseKeys drops empty parts and reads "control" as Ctrl, so
// "enter+", "+enter", "control+enter" and "ctrl+ctrl+enter" pressed Enter or Ctrl+Enter while
// the rules, which read the raw string, saw nothing they knew).
//
// normKeys("Control + Return+") -> "ctrl+enter". Modifiers first in a fixed order, then the
// rest, each once, by the names parseKeys maps to the same key.

const ALIAS = { control: 'ctrl', return: 'enter', del: 'delete', esc: 'escape' };
const MODS = ['ctrl', 'alt', 'shift', 'win'];

function normKeys(keys) {
  const parts = String(keys || '').toLowerCase().replace(/\s+/g, '').split('+').filter(Boolean).map((p) => ALIAS[p] || p);
  const mods = MODS.filter((m) => parts.includes(m));
  const rest = Array.from(new Set(parts.filter((p) => !MODS.includes(p))));
  // The sidecar presses a chord's keys in order, so "enter+f12" presses Enter: a chord with Enter,
  // Delete or Space anywhere in it is judged as that key (review 2026-12-01, second pass).
  const main = ['enter', 'delete', 'space'].find((k) => rest.includes(k));
  return mods.concat(main ? [main] : rest).join('+');
}

// Enter with or without modifiers: Alt+Enter and Shift+Enter in a browser's address bar
// go to the address too.
function isEnter(keys) { const k = normKeys(keys); return k === 'enter' || /\+enter$/.test(k); }

module.exports = { normKeys, isEnter, MODS };
