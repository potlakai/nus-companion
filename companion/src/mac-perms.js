'use strict';
// The Mac's permissions, the parts with no window: which build this is, what an update took away, and
// clearing the switch an older build left behind.
//
// Just Click is signed ad hoc, so macOS knows each build by its code alone and every new build is a
// stranger to it. The switches in System Settings then stay on for the old build and do nothing for this
// one, and turning them off and on does not help: the entry keeps the old build's identity (seen in
// a real Mac's log, 2026-12-25, for Screen Recording, Microphone and Accessibility). Clearing the app's own
// entry does, and macOS asks fresh.
//
// Dependencies are injected so the tests run on any computer.
const fs = require('fs');
const path = require('path');

const SERVICES = { screen: 'ScreenCapture', microphone: 'Microphone', accessibility: 'Accessibility' };

// The app id from the running copy's own Info.plist, or ''.
function appId(execPath, { fsImpl = fs } = {}) {
  let id = '';
  try { id = (/<key>CFBundleIdentifier<\/key>\s*<string>([^<]+)<\/string>/.exec(fsImpl.readFileSync(path.join(path.dirname(path.dirname(execPath)), 'Info.plist'), 'utf8')) || [])[1] || ''; } catch (_) { /* no Info.plist */ }
  return /^[A-Za-z0-9.-]+$/.test(id) ? id : '';
}
// A word that changes with every build: the size and time of the app's own code.
function buildId(resourcesPath, { fsImpl = fs } = {}) {
  try { const st = fsImpl.statSync(path.join(resourcesPath, 'app.asar')); return st.size + '-' + Math.round(st.mtimeMs); } catch (_) { return ''; }
}
// reset(which): clears this app's own entry for one permission, at most once a run, so a switch turned on
// after that is never cleared again. No admin rights needed, and no other app is touched.
function createReset({ id, execFile = require('child_process').execFile, log = () => {} }) {
  const tried = new Set();
  return (which) => {
    if (!SERVICES[which] || tried.has(which)) return Promise.resolve(false);
    tried.add(which);
    if (!id) { log('old ' + which + ' switch left alone (no app id)'); return Promise.resolve(false); }
    return new Promise((resolve) => {
      execFile('/usr/bin/tccutil', ['reset', SERVICES[which], id], { timeout: 5000 }, (err, _out, errOut) => {
        log('old ' + which + ' switch for ' + id + (err ? ' not cleared: ' + String(errOut || err.message).trim().slice(0, 160) : ' cleared'));
        resolve(!err);
      });
    });
  };
}
// What the last build could do and this one cannot. saved: { build, had } from the last launch; now: the
// answers macOS gives today; wanted: what this person uses. Empty for the same build: a switch turned off by
// hand is the person's choice and is not argued with.
function lostInUpdate({ build, saved, now, wanted }) {
  if (!build || (saved && saved.build === build)) return [];
  const had = saved && Array.isArray(saved.had) ? saved.had : wanted;   // builds before this one kept no record
  return wanted.filter((w) => had.includes(w) && now[w] && now[w] !== 'granted' && now[w] !== 'unavailable');
}
function granted(now) { return Object.keys(SERVICES).filter((w) => now[w] === 'granted'); }

module.exports = { SERVICES, appId, buildId, createReset, lostInUpdate, granted };
