'use strict';
// Where the three answer tools (Claude Code, Codex, OpenCode) live on this
// computer, and the environment they run in.
//
// Pure Node, no Electron.
const { execFile } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pickWindowsCli } = require('../claude-pool');

const IS_WIN = process.platform === 'win32';

// Where an install lands on macOS and Linux. A GUI app on macOS starts with a
// bare PATH (/usr/bin:/bin:/usr/sbin:/sbin), so a plain `which` misses every
// normal install; these are checked directly and prepended to the PATH the
// tool itself runs with (an npm install needs node).
const UNIX_BIN_DIRS = [
  path.join(os.homedir(), '.local', 'bin'),
  '/opt/homebrew/bin',
  '/usr/local/bin',
  path.join(os.homedir(), '.claude', 'local'),
  path.join(os.homedir(), '.opencode', 'bin'),
  path.join(os.homedir(), '.npm-global', 'bin'),
  path.join(os.homedir(), '.volta', 'bin'),
];

// A tool must use the person's own sign-in, never a stray key or a paid cloud
// account found in the computer's environment.
const NOT_THE_PLAN = [
  'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY',
  'OPENAI_API_KEY', 'OPENAI_BASE_URL', 'CODEX_API_KEY', 'OPENCODE_API_KEY', 'OPENCODE_AUTH_CONTENT', 'OPENCODE_CONFIG', 'OPENCODE_CONFIG_DIR',
];
function toolEnv(base = process.env) {
  const env = { ...base };
  for (const name of NOT_THE_PLAN) delete env[name];
  if (!IS_WIN) env.PATH = [...UNIX_BIN_DIRS, env.PATH || '/usr/bin:/bin:/usr/sbin:/sbin'].join(':');
  return env;
}

function isExecutable(file) {
  try { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); } catch { return false; }
}

function findOnWindows(name) {
  return new Promise((resolve) => {
    execFile('where.exe', [name], { windowsHide: true }, (error, stdout) => resolve(error ? null : pickWindowsCli(stdout)));
  });
}

async function findOnUnix(name) {
  for (const dir of UNIX_BIN_DIRS) {
    const full = path.join(dir, name);
    if (isExecutable(full)) return full;
  }
  // `which` sees only the bare GUI PATH plus the dirs above; the login shell
  // is the last resort for an install somewhere unusual. It may print a motd
  // first, so the path is the last non-empty line, and it must exist.
  const probe = (file, args, pick) => new Promise((resolve) => {
    execFile(file, args, { timeout: 3000, env: toolEnv() }, (error, stdout) => {
      const lines = String(stdout || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const candidate = error || !lines.length ? null : pick(lines);
      resolve(candidate && isExecutable(candidate) ? candidate : null);
    });
  });
  return (await probe('/usr/bin/which', [name], (lines) => lines[0]))
    || (await probe(process.env.SHELL || '/bin/zsh', ['-lc', 'command -v ' + name], (lines) => lines[lines.length - 1]));
}

// Only a found tool is remembered: someone who installs one while the app is
// open should not have to restart it.
function createFinder(name, { find = IS_WIN ? findOnWindows : findOnUnix } = {}) {
  let known = null;
  return {
    async path() {
      if (process.env.NUS_DISABLE_CLI === '1') return null;
      if (known && !fs.existsSync(known)) known = null;
      if (!known) known = await find(name);
      return known;
    },
    forget() { known = null; },
  };
}

module.exports = { createFinder, toolEnv, NOT_THE_PLAN, UNIX_BIN_DIRS };
