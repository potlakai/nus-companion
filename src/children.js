'use strict';
// Every helper process this app starts, so that quitting ends all of them and nothing else. It holds
// only handles from our own spawn calls: the person's own OpenCode, Claude Code or Codex is never
// looked for by name.
const running = new Map();   // child -> true when it leads its own process group
let ended = false;

function end(child, group) {
  if (group && child.pid && process.platform !== 'win32') { try { process.kill(-child.pid, 'SIGKILL'); return; } catch (_) { /* no group: the process alone */ } }
  try { child.kill('SIGKILL'); } catch (_) { /* already gone */ }
}

// Wrap a spawn: track(spawn(...)). group: it was started detached and may have started others.
function track(child, { group = false } = {}) {
  if (!child || typeof child.once !== 'function') return child;
  running.set(child, group);
  const gone = () => running.delete(child);
  child.once('exit', gone);
  // An 'error' may also be a failed kill, so only a process that never started is forgotten here.
  child.once('error', () => { if (!child.pid) gone(); });
  if (ended) end(child, group);   // started while the app was already leaving
  return child;
}

function endAll() {
  ended = true;
  const n = running.size;
  for (const [child, group] of [...running]) end(child, group);
  return n;
}

module.exports = { track, endAll };
