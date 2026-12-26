'use strict';
// The Mac's half of an update: where this copy lives, unpacking and checking the new one, and putting it in
// place after Just Click has fully closed. A Windows half would offer the same four functions.
//
// The new copy waits in a hidden folder beside the app, so the change itself is two renames on one disk:
// there is no moment with half an app. The old copy is kept until the new one has run.
const fs = require('fs');
const path = require('path');

const HOLD = '.just-click-update';
const APP = 'Just Click.app';
const plistValue = (text, key) => (new RegExp('<key>' + key + '</key>\\s*<string>([^<]*)</string>').exec(text) || [])[1] || '';

// { bundle, ready, previous } for a copy that can be replaced, or { why }.
function placeOf(execPath, { fsImpl = fs } = {}) {
  const bundle = (/^(.+?\.app)\/Contents\/MacOS\//.exec(execPath) || [])[1];
  if (!bundle) return { why: 'dev' };
  // Opened from Downloads or from the installer window, macOS runs it from a read-only place.
  if (bundle.includes('/AppTranslocation/')) return { why: 'move' };
  const parent = path.dirname(bundle);
  try { fsImpl.accessSync(parent, fs.constants.W_OK); } catch (_) { return { why: 'move' }; }
  const hold = path.join(parent, HOLD);
  return { bundle, hold, lock: path.join(hold, 'lock'), ready: path.join(hold, 'ready', APP), previous: path.join(hold, 'previous', APP) };
}
function identity(bundle) {
  const text = fs.readFileSync(path.join(bundle, 'Contents', 'Info.plist'), 'utf8');
  return { id: plistValue(text, 'CFBundleIdentifier'), version: plistValue(text, 'CFBundleShortVersionString') };
}
// run(file, args, ms): resolves to { ok, out }, never rejects. log gets the reason a check failed.
// Is the unpacked copy whole, ours, and the version it says?
async function inspect(place, version, run) {
  let was, now;
  try { was = identity(place.bundle); now = identity(place.ready); } catch (_) { return false; }
  if (!was.id || now.id !== was.id || now.version !== version) return false;
  return (await run('/usr/bin/codesign', ['--verify', '--deep', '--strict', place.ready], 120000)).ok;
}
// A disk image a quit left open while unpacking (its helper was ended with the app). The next one could
// not be opened in the same place. Nothing open: nothing is run.
function isOpen(mount) { try { return fs.statSync(mount).dev !== fs.statSync(path.dirname(mount)).dev; } catch (_) { return false; } }
async function release(mount, run, open) {
  if (open(mount)) await run('/usr/bin/hdiutil', ['detach', mount, '-force'], 60000);
}
// Opens the checked download, copies the app out and checks the copy. Throws with a reason.
async function unpack(dmg, place, version, run, mount, open = isOpen) {
  fs.rmSync(path.dirname(place.ready), { recursive: true, force: true });
  fs.mkdirSync(path.dirname(place.ready), { recursive: true });
  await release(mount, run, open);
  fs.mkdirSync(mount, { recursive: true });
  const opened = await run('/usr/bin/hdiutil', ['attach', dmg, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount], 120000);
  if (!opened.ok) throw new Error('the download would not open: ' + opened.out);
  try {
    const copied = await run('/usr/bin/ditto', [path.join(mount, APP), place.ready], 300000);
    if (!copied.ok) throw new Error('the new copy could not be saved: ' + copied.out);
  } finally { await run('/usr/bin/hdiutil', ['detach', mount, '-force'], 60000); }
  if (!await inspect(place, version, run)) throw new Error('the new copy did not pass its check');
}
// How macOS will see the new copy. It ties permissions to who signed the app, so:
//   same: signed by the same signer, permissions carry over
//   lost: this copy has a lasting signature and the new one does not match it
//   each: this copy has no lasting signature, so every version is a new app
// Works the same for an ad hoc signature, a free certificate or Apple's paid one.
async function signer(place, run) {
  const r = await run('/usr/bin/codesign', ['-d', '-r-', place.bundle], 20000);
  const need = (/designated => (.+)/.exec(r.out) || [])[1] || '';
  if (!need || /^\(?cdhash /.test(need.trim())) return 'each';
  return (await run('/usr/bin/codesign', ['--verify', '--strict', '-R=' + need.trim(), place.ready], 120000)).ok ? 'same' : 'lost';
}

// Runs by itself after the app has closed. It ends nothing: it waits until the app and every helper
// running from inside it are gone, and gives up, changing nothing, if they are not. If the new copy cannot
// be put in place the old one goes back. One word goes in the result file for the next start to read.
const SWAP = `
PATH=/usr/bin:/bin:/usr/sbin:/sbin
pid=$1 app=$2 ready=$3 previous=$4 result=$5 reopen=$6 limit=$7
shift 7
say() { printf '%s' "$1" > "$result"; }
open_still() { kill -0 "$pid" 2>/dev/null || ps -axo comm= | grep -qF "$app/Contents/"; }
start() { [ "$reopen" = yes ] || return 0; if [ $# -gt 0 ]; then open -n "$app" --args "$@"; else open -n "$app"; fi; }
# Two installers can wait at once (Just Click opened and quit again meanwhile): only one may do the change.
lock="$(dirname "$(dirname "$ready")")/lock"
n=0
while open_still || ! mkdir "$lock" 2>/dev/null; do
  n=$((n+1))
  if [ "$n" -gt "$limit" ]; then say busy; exit 1; fi
  sleep 0.5
done
trap 'rmdir "$lock" 2>/dev/null' EXIT
if [ ! -d "$ready" ] && [ "$(cat "$result" 2>/dev/null)" = done ]; then start "$@"; exit 0; fi
[ -d "$ready" ] && [ -d "$app" ] || { say missing; start "$@"; exit 1; }
rm -rf "$previous"
mkdir -p "$(dirname "$previous")"
if ! mv "$app" "$previous"; then say blocked; start "$@"; exit 1; fi
if ! mv "$ready" "$app"; then
  [ -e "$app" ] && rm -rf "$app"
  mv "$previous" "$app"
  say blocked; start "$@"; exit 1
fi
say done
start "$@"
`;
function swapArgs({ place, pid, result, reopen, args = [], limit = 240 }) {
  return ['-c', SWAP, 'just-click-update', String(pid), place.bundle, place.ready, place.previous, result, reopen ? 'yes' : 'no', String(limit), ...args];
}

module.exports = { placeOf, identity, inspect, isOpen, release, unpack, signer, swapArgs, SWAP };
