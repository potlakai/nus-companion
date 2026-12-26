// Proctored exams: the Companion does not run beside a lockdown browser. When
// one is open the app says so once and closes; it does not hide and wait.
// On by default, and the person can change it in Settings (examShutoff).
const { execFile } = require('child_process');

// Respondus LockDown Browser, campus and OEM builds.
const EXAM_PROCESSES = /^lockdownbrowser(oem)?\.exe$/i;
// On a Mac: any program running from inside LockDown Browser's own app ("LockDown Browser.app",
// "LockDown Browser OEM.app", "LockDown Browser Lab Edition.app"), by its path from `ps`.
const EXAM_APP = /\/(lockdown ?browser[^/]*)\.app\/contents\//i;
const MESSAGE = {
  title: 'Just Click is off',
  message: 'Just Click does not run during proctored exams.',
  detail: 'LockDown Browser is open, so Just Click has closed. Open it again after your exam. You can change this in Settings, What Pip can do.',
};

// `tasklist /FO CSV /NH` rows: "Image Name","PID",...
function examProcess(csv) {
  for (const line of String(csv || '').split(/\r?\n/)) {
    const m = /^"([^"]+)"/.exec(line);
    if (m && EXAM_PROCESSES.test(m[1])) return m[1];
    const app = EXAM_APP.exec(line);
    if (app) return app[1];
  }
  return null;
}

// Only LockDown Browser's own rows, filtered inside tasklist. The full list
// cost about 1.1 s of CPU per call on a PC with 420 processes (measured
// 2026-11-07), every 5 s, in a tasklist.exe that Task Manager does not show
// under Nūs. Filtered it is about 0.1 s. The wildcard keeps the OEM build.
const LIST_ARGS = ['/FI', 'IMAGENAME eq lockdownbrowser*', '/FO', 'CSV', '/NH'];
// Every process's own program path, one per line, and nothing else (no arguments).
const PS_ARGS = ['-axo', 'comm='];
function listProcesses() {
  return new Promise((resolve) => {
    if (process.platform === 'darwin') { execFile('/bin/ps', PS_ARGS, { timeout: 5000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => resolve(err ? '' : stdout)); return; }
    if (process.platform !== 'win32') return resolve('');
    execFile('tasklist', LIST_ARGS, { windowsHide: true, timeout: 5000 }, (err, stdout) => resolve(err ? '' : stdout));
  });
}

// check() resolves to the process name or null. watch() calls onExam once,
// the first time a check finds one, and then stops looking.
function createExamGuard({ list = listProcesses, intervalMs = 5000, onExam = () => {}, enabled = () => true } = {}) {
  let timer = null, fired = false;
  // enabled(): the Settings switch, read each time, so a change counts at once.
  async function check() { if (!enabled()) return null; try { return examProcess(await list()); } catch { return null; } }
  async function tick() {
    if (fired) return;
    const name = await check();
    if (!name || fired) return;
    fired = true;
    stop();
    onExam(name);
  }
  function watch() { if (!timer && !fired) { timer = setInterval(tick, intervalMs); if (timer.unref) timer.unref(); } }
  function stop() { if (timer) { clearInterval(timer); timer = null; } }
  return { check, tick, watch, stop };
}

module.exports = { createExamGuard, examProcess, MESSAGE, LIST_ARGS, PS_ARGS };
