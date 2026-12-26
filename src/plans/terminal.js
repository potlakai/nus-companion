'use strict';
// Installing, updating and the fallback sign-in happen in the person's own
// Terminal, so they see what runs. The app writes a small script that shows the
// tool's official command and waits for Return before running it; nothing runs
// without that press. Only the fixed commands in catalog.js are ever written.
//
// macOS only: elsewhere the caller opens the tool's own page instead.
const fs = require('fs');
const path = require('path');
const { PLANS } = require('./catalog');

const DOING = { install: 'Install', update: 'Update', signIn: 'Sign in to' };
const COMMAND = { install: 'install', update: 'update', signIn: 'terminalSignIn' };
const quote = (s) => "'" + String(s).replace(/'/g, "'\\''") + "'";

// toolPath: where the tool was found, so an update works even when Terminal does not know it.
function scriptFor(id, what, toolPath) {
  const p = PLANS[id], official = p && DOING[what] && p[COMMAND[what]];
  if (!official) return null;
  const runs = what === 'install' || !toolPath ? official : quote(toolPath) + official.slice(p.command.length);
  return ['#!/bin/zsh -l', 'clear',
    'print -r -- ' + quote(DOING[what] + ' ' + p.name), 'print',
    'print -r -- ' + quote('This runs the official command:'), 'print -r -- ' + quote('  ' + official), 'print',
    ...(what === 'install' && p.size ? ['print -r -- ' + quote('Size: about ' + p.size + '.'), 'print'] : []),
    'print -n -- ' + quote('Press Return to run it, or close this window to cancel. '), 'read -r _ || exit 0', 'print',
    'if ' + (runs.includes('|') ? '( set -o pipefail; ' + runs + ' )' : runs) + '; then', '  print', '  print -r -- ' + quote('Done. You can close this window and go back to Just Click.'),
    'else', '  print', '  print -r -- ' + quote('That did not work. The lines above say why. You can close this window and try again.'), 'fi', ''].join('\n');
}

// openPath: Electron's shell.openPath, which hands a .command file to Terminal.
async function openTerminal(id, what, { dir, openPath, toolPath }) {
  const script = scriptFor(id, what, toolPath);
  if (!script) return { ok: false };
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, what.toLowerCase() + '-' + id + '.command');
  fs.writeFileSync(file, script, { mode: 0o700 });
  fs.chmodSync(file, 0o700);
  const problem = await openPath(file);
  return problem ? { ok: false, error: String(problem) } : { ok: true };
}

module.exports = { openTerminal, scriptFor };
