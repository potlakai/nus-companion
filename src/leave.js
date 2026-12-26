'use strict';
// Quit and restart, one way out for both. Pip leaves the screen at once, every helper is ended, and if
// something still holds the app open (a file dialog, a stuck window) it is closed anyway after LIMIT_MS.
const LIMIT_MS = 4000;

// Restarting a Mac app goes through `open`, so macOS starts it the way Finder does and its permissions
// belong to it. -n: macOS may still count the closing copy as running. --autostart means "start
// quietly", which a restart the person asked for is not.
function relaunchOptions({ execPath, argv, platform, packaged }) {
  const args = argv.slice(1).filter((a) => a !== '--autostart');
  const bundle = platform === 'darwin' && packaged ? (/^(.+?\.app)\/Contents\/MacOS\//.exec(execPath) || [])[1] : '';
  if (!bundle) return { execPath, args };
  return { execPath: '/usr/bin/open', args: ['-n', bundle].concat(args.length ? ['--args', ...args] : []) };
}

/**
 * @param {object} o
 * @param {object} o.app         Electron's app
 * @param {() => boolean} o.packaged
 * @param {() => void} o.beforeRestart   remember where the person was
 * @param {{get: () => any, set: (v: any) => void}} o.place   where that is kept, so a restart that is called off leaves nothing behind
 * @param {(o: {asked: boolean}) => boolean} o.install   put a waiting update in place once this app has closed
 *        (src/update). True: it also opens the app again when asked to.
 * @param {() => void} o.hide    take Pip off the screen
 * @param {() => void} o.endHelpers
 */
function createLeave({ app, argv = process.argv, execPath = process.execPath, platform = process.platform, beforeRestart = () => {}, place = { get: () => null, set: () => {} }, install = () => false, hide = () => {}, endHelpers = () => {}, log = () => {}, limitMs = LIMIT_MS, setTimer = setTimeout }) {
  let restart = null, update = false, leaving = false, finished = false, before = null;
  const quietly = (what, fn) => { try { fn(); } catch (e) { log('[quit] ' + what + ': ' + ((e && e.message) || e)); } };
  // Remember where the person was, and what was remembered before that.
  const remember = () => quietly('before restart', () => { if (!before) before = { value: place.get() }; beforeRestart(); });
  function finish() {
    if (finished) return;
    finished = true;
    quietly('helpers', endHelpers);
    // A plain restart keeps this version: it is often about a permission, which a new version could lose.
    let taken = false;
    if (update || !restart) quietly('update', () => { taken = install({ asked: update }); });
    if (restart && !(update && taken)) quietly('restart', () => app.relaunch(relaunchOptions({ ...restart, platform, packaged: app.isPackaged })));
  }
  return {
    // Everything is saved and the quit is going ahead (before-quit).
    leaving() {
      if (leaving) return;
      leaving = true;
      quietly('hide', hide);
      setTimer(() => { log('[quit] still open after ' + limitMs + ' ms, closing now'); finish(); app.exit(0); }, limitMs);
    },
    // The person chose to keep the app open (a failed save): no restart waits for a later quit.
    // The remembered place goes too, unless it was already there or is used up by now.
    stayed() {
      restart = null; update = false;
      const was = before; before = null;
      if (was && !was.value) quietly('forget the place', () => { if (place.get()) place.set(false); });
    },
    finish,
    // other: start this copy of the app instead (the one the person just opened).
    restart(other) {
      if (leaving) return;
      restart = other ? { execPath: other, argv: [other] } : { execPath, argv };
      remember();
      app.quit();
    },
    // Close, put the waiting update in place, and open again.
    restartToUpdate() {
      if (leaving) return;
      update = true;
      restart = { execPath, argv };
      remember();
      app.quit();
    },
  };
}

module.exports = { createLeave, relaunchOptions, LIMIT_MS };
