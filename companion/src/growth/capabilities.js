'use strict';
// What this install can do, filled in by the host. The engine and the skills
// read these flags and never name a platform: what a platform lacks is
// switched off here, not branched on elsewhere.
//
//   canSeeFront   the front window's program and title can be read
//   canHoldFeeds  the focus guard can hold a feed for a while (the drift trade)
//   hasMic        a microphone is there and allowed
//   hasSpeech     the local speech model is installed (words can be written down)
//   platform      'win32' | 'darwin' | ... for the host's own logs only
const FLAGS = ['canSeeFront', 'canHoldFeeds', 'hasMic', 'hasSpeech'];

function createCapabilities(partial = {}) {
  const out = {};
  for (const k of FLAGS) out[k] = partial[k] === true;
  out.platform = typeof partial.platform === 'string' && partial.platform ? partial.platform : 'unknown';
  return Object.freeze(out);
}

// Accepts a caps object or a function returning one, so a host can update a
// flag (a mic unplugged) without making a new engine.
function capsReader(caps) {
  if (typeof caps === 'function') return () => createCapabilities(caps() || {});
  const fixed = createCapabilities(caps || {});
  return () => fixed;
}

module.exports = { createCapabilities, capsReader, FLAGS };
