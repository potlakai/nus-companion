'use strict';
// "Turn on Hands", "island mode off", "sound cues on": the Companion's own
// switches, by voice, no model (live 2026-11-03: "turn on hands" went to the
// guide, which looked for a Hands control in OBS).
//
// 0.1.42: `voice: "His hands on?"` (a mishearing of "is hands on?")
// was read as "<thing> on" and switched Hands on. A question, or a mishearing
// of one, never changes a setting now:
//   - the words must be a command: turn / switch / put / set ... on or off,
//     enable, disable;
//   - what is named must be the switch and nothing else ("his hands", "the
//     hands dryer" and "hands free" are not Hands);
//   - a sentence with a question mark in it switches nothing unless it opens
//     as a request ("can you turn on Hands?"). "Turn on Hands?" is answered
//     with where Hands stands (self-manual.js);
//   - the bare form ("island mode off") works only for switches nobody minds:
//     island mode, the task list, sound cues. Hands, the open mic, the focus
//     guard and hiding from screen shares take the verb, on or off;
//   - "put your hands on" is not Hands: for Hands, put and set do not count.
// -> { key, on, label } or null.
const VOICE_SETTINGS = [
  [/^hands$/, 'hands', 'Hands'],
  [/^(?:island(?: mode| bar)?|the pill|pill|pill mode|notch)$/, 'knotIsland', 'Island mode'],
  [/^(?:task list|tasks)$/, 'tasks', 'Task list'],
  [/^open mic$/, 'openMic', 'Open mic'],
  [/^(?:sound cues?|sounds|cue sounds?)$/, 'sounds', 'Sound cues'],
  [/^(?:hide from (?:screen )?shar(?:e|ing)|screen[- ]shar(?:e|ing) hid(?:e|ing)|stealth)$/, 'hideFromCapture', 'Hiding from screen shares'],
  [/^focus guard$/, 'focusGuard', 'Focus guard'],
];
const BARE_OK = new Set(['knotIsland', 'tasks', 'sounds']);
const LEAD = '^\\s*(?:(?:hey|ok|okay|so|please|nus|nūs|can you|could you|will you|would you)[,\\s]+)*';
const REQUEST = /^\s*(?:(?:hey|ok|okay|so|nus|nūs)[,\s]+)*(?:please|can you|could you|will you|would you)\b/i;
const TAIL = '(?:[,\\s]+(?:please|for me|now|right now|again|for now|for (?:a|the) (?:bit|while|sec|second|minute|moment|rest of the day)|today|thanks|thank you))*[.!?\\s]*$';
const VERB = new RegExp(LEAD + '(?:(turn|switch|toggle|put|set)\\s+(?:back\\s+)?(on|off)\\s+(.{2,40}?)|(turn|switch|toggle|put|set)\\s+(.{2,40}?)\\s+(?:back\\s+)?(on|off)|(enable|activate|start)\\s+(.{2,40}?)|(disable|deactivate)\\s+(.{2,40}?))' + TAIL, 'i');
const BARE = new RegExp(LEAD + '(.{2,40}?)\\s+(on|off)(?:[,\\s]+please)?[.!\\s]*$', 'i');

// The thing named, down to the switch's own name: "all the sounds" -> "sounds", "the hands setting" -> "hands".
function nameOf(what) {
  return String(what || '').toLowerCase().replace(/[.!?,]+$/g, '').replace(/^all (?:of )?/, '').replace(/^(?:the|my|your)\s+/, '')
    .replace(/\s+(?:setting|settings|switch|option|feature|toggle)$/, '').replace(/\s+/g, ' ').trim();
}
function find(what) {
  const n = nameOf(what);
  for (const name of [n, n.replace(/ mode$/, '')]) for (const [re, key, label] of VOICE_SETTINGS) if (re.test(name)) return { key, label };
  return null;
}

function settingByVoice(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  const v = VERB.exec(t);
  if (v) {
    if (/\?/.test(t) && !REQUEST.test(t)) return null;
    const verb = String(v[1] || v[4] || v[7] || v[9]).toLowerCase();
    const on = v[2] || v[6] || (v[7] ? 'on' : 'off');
    const hit = find(v[3] || v[5] || v[8] || v[10]);
    if (!hit || (hit.key === 'hands' && (verb === 'put' || verb === 'set'))) return null;
    return { key: hit.key, on: String(on).toLowerCase() === 'on', label: hit.label };
  }
  const b = BARE.exec(t);
  if (!b) return null;
  const hit = find(b[1]);
  return hit && BARE_OK.has(hit.key) ? { key: hit.key, on: b[2].toLowerCase() === 'on', label: hit.label } : null;
}

module.exports = { settingByVoice, VOICE_SETTINGS };
