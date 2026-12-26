// Simple JSON-file settings store (avoids native modules so `npm install` stays clean).
// Settings hold things the person told the app, so the file is encrypted at rest
// with the OS keychain (DPAPI on Windows, Keychain on macOS) via safeStorage.
// Falls back to plaintext only where no system encryption exists (some Linux).
const fs = require('fs');
const path = require('path');
const { app, safeStorage } = require('electron');

// Companion settings now live under the desktop app's userData folder.
// The standalone app kept them in %APPDATA%\jarvis-copilot; the first load
// migrates that file here (decrypt + re-encrypt is transparent because DPAPI
// keys are per-user, not per-app). The old file is left in place untouched.
const FILE = path.join(app.getPath('userData'), 'companion-settings.json');
// The last good file, kept before each save so a torn or empty file can fall back to it.
const BACKUP = FILE + '.bak';
const LEGACY_FILE = path.join(app.getPath('appData'), 'jarvis-copilot', 'jarvis-copilot-data.json');

const DEFAULTS = {
  // What Pip runs on: 'claude', 'codex' or 'opencode' (src/plans/catalog.js); '' until one is picked.
  plan: '',
  smart: false,
  resumeContext: '',
  // Briefing packs built by the vault's scripts/build_briefing.py. Absolute paths.
  // packPath feeds the live meeting modes, sparPath feeds rehearsal.
  packPath: '',
  sparPath: '',
  // Read replies aloud. On for rehearsal, off during a real call.
  speakReplies: false,
  // Explicit opt-in. When false, the Companion can show that Nūs is linked but
  // never sends the shared semester snapshot to an external model provider.
  shareNusContextWithProvider: false,
  // Explicit opt-in. When true, finished answers (and whether a screenshot was
  // used) are appended to the local companion-events outbox for the Nūs desktop
  // app to ingest. Never leaves the machine.
  reportToNus: false,
  // assist = "What should I do?"; ptt = hold to talk to the Knot.
  // ptt default since 2026-11-02: hold Ctrl and Alt, no third key.
  shortcuts: { assist: 'CommandOrControl+Return', ptt: 'Control+Alt' },
  // Mac: press the talk key once to start and again to send, instead of holding it.
  pttOnce: false,
  // Persist transcripts into the desktop app's history. On by default: the
  // transcript is the useful artifact and it is small.
  persistTranscripts: true,
  // Retain the actual audio (voice-activated WAV per session). Off by default;
  // audio is the storage-heavy part.
  saveAudio: false,
  audioRetentionDays: 30,
  // Full stealth: hiding the overlay also hides the tray icon, leaving no
  // on-screen sign of the Companion. Capture keeps running. The Companion pane
  // in the Nus desktop app is always the way back.
  stealth: false,
  // The desktop Knot pane can hide just the Knot mark; persisted so it survives
  // restarts and the pane can always show the true state and restore it.
  knotHidden: false,
  // Island mode: the Knot docked in a pill at the top centre. Off = the free Knot.
  knotIsland: false,
  // Island in the notch (a Mac with a notch, island mode on): the pill docks into the notch. On by
  // default since 2026-12-01; island mode itself stays off
  // by default, and this switch turns the plain pill back on. knotNotchRest is what shows at rest:
  // 'knot' (the Knot on the notch's right shoulder) or 'none' (nothing, the notch looks stock).
  knotNotch: true,
  knotNotchRest: 'knot',
  // Resting a while in the notch, the Knot unravels and its thread lies round the notch; the pointer
  // coming near ties it back. On by default in notch mode since 2026-12-01.
  knotNotchThread: true,
  // Which screen corner the Knot is pinned to: tl, tr, bl, br. It never
  // follows the cursor and never drags; a corner is the only move.
  knotCorner: 'br',
  // Proactive nudges the user said "not now" to: trigger key -> the day
  // (YYYY-MM-DD) it stays quiet. Cleared naturally by the date changing.
  snoozes: {},
  // Master switch for the Knot speaking first (plan nudges, app hints).
  proactive: true,
  // Hidden from screen sharing: the OS capture-exclusion flag on the overlay;
  // the dashboard always shows. Off by default since 2026-11-03: a first recording
  // of the Knot showed nothing. The tour's screen sharing card offers the switch.
  hideFromCapture: false,
  // Short tonal cues (acknowledge, done, error, sleep). Never while the mic is live.
  sounds: true,
  // Draw on the screen (0.1.38, companion/src/guide/marks.js): an answer about
  // the screen underlines, circles and frames what it is talking about, on the
  // words and controls Windows itself reports. Off, answers are words only.
  drawOnScreen: true,
  // Look things up online (companion/src/lookup.js): a question that needs a fact the AI is not
  // sure of sends a few search words, shown as they go. On by default (2026-12-25).
  webLookups: true,
  // Ask GitHub once a day whether a new version is out (src/update).
  updateChecks: true,
  // Close when LockDown Browser opens (src/win/examguard.js).
  examShutoff: true,
  // The diary (companion/src/diary.js, 2026-11-27): what the person asked and
  // what the Knot did for them, kept on this computer only, so it can pick up
  // where they left off and notice a routine. Off, nothing is written; what is
  // there stays until they delete it on the dashboard.
  diary: true,
  // The morning greeting: the first quiet moment of the day, the Knot says
  // where they left off or offers their morning routine. Off, it says nothing
  // first; a routine they asked to start by itself still starts.
  morningGreeting: true,
  // When the greeting comes: seconds after the person is back, 0 for at
  // once, 120 or 180 for those who want a moment first. And whether the Knot
  // says it out loud or only shows it.
  greetingDelay: 0,
  greetingSpoken: true,
  // Start with Windows (plan 2026-11-06): null = never asked. The Knot offers
  // it after the first thing that worked; Settings has the switch. On, Windows
  // starts Nus at sign-in with --autostart, quietly, without the dashboard.
  startWithWindows: null,
  // Focus guard ("keep me off Reels for 20 minutes"): closes feed tabs in the
  // browser while the person asked it to. null = never used (the first ask
  // turns it on), false = turned off in Settings, which also stops a running
  // guard and makes later asks say so. focusGuardFeeds = the window-title
  // words that count as a feed; editable, whole-word, any case.
  focusGuard: null,
  // Hands (companion/src/hands): the Knot clicks, types and opens things when
  // asked to do something. Off until the Home switch turns it on.
  hands: false,
  // The task system (companion/src/tasks): a Hands ask becomes a task with a
  // journal, a supervisor and the task list in the pill. Off until the Home
  // switch or NUS_TASKS=1 turns it on; off, the routing is as it always was.
  tasks: false,
  // The person's notes folder (an Obsidian-style vault): searched on this
  // machine for "what's in my vault about ...", their brief, and guide asks
  // about their own things (companion/src/recall). Empty = none. Chosen in Home.
  vaultPath: '',
  // Export archives (ChatGPT, Claude, Google Takeout, Apple Notes) landing in
  // Downloads, or in watchFolder, are imported by themselves
  // (companion/src/recall/watcher.js). Home has the switch.
  watchImports: true,
  watchFolder: '',
  focusGuardFeeds: ['Instagram', 'Reels', 'TikTok', 'Shorts'],
  // Where the Knot sits, per display id: { [displayId]: { fx, fy } } as
  // fractions of the work area. Empty means "the knotCorner", which stays as
  // the migration source for profiles from before free positioning.
  knotPos: {},
  // Which display the overlay covers (Electron display id); null = primary.
  knotDisplayId: null,
  // Which microphone to listen with (companion/renderer/mic-devices.js). Empty: the Windows
  // default. The name is kept too, so the choice survives Windows giving the device a new id.
  micDeviceId: '',
  micDeviceLabel: '',
  // Date (YYYY-MM-DD) the proactive daily line was last shown, so it fires
  // once per day and never nags.
  lastDailyLine: '',
  // Schoolwork (src/tutor/rules.js): school level, the rule for each class, reading aloud, text size.
  tutor: { ...require('./tutor/rules').DEFAULTS },
  // The off switch (menu bar icon, or Settings). Off stays off across launches
  // until the person turns it back on. pausedUntil: off, but only until then (ms).
  companionEnabled: true,
  pausedUntil: 0,
};

let data = null;
let standalone = false;
// What happened to the file in this run. Live 2026-11-03: a switch was logged, the
// file never changed and Hands behaved as off, with nothing to say why, because
// both the read and the write swallowed their errors.
let readState = 'new';      // ok, new (no file yet) or failed
let readError = '';
let saveError = '';
let unreadableKept = false;
let savedOnce = false;
let plainNoted = false;
// An encrypted file the system would not open. It can be for a moment only (a Mac that
// is mostly asleep refuses the Keychain), so it is tried again, and what was changed
// meanwhile is kept to go on top of it.
let locked = false;
let retrySave = false;
let pending = {};
let lastTry = 0;
const RETRY_MS = 5000;
// True once an encrypted file was read or written in this run: plain text is never
// written over it, even if the file is removed or the Keychain locks again.
let encryptedAtRest = false;
// True while the main file on disk is known to read back. The backup is made only
// from a good file, so a torn file never replaces the last good backup.
let mainKnownGood = false;
// A parse error quotes the text it choked on, and this file holds API keys.
function reason(e) { return e instanceof SyntaxError ? 'not valid JSON' : String((e && e.message) || e); }

// Where the vault lives. Auto-discovery of briefing packs is a dev-machine
// convenience and ONLY runs when a vault is set explicitly: a user who
// downloads Nūs must never inherit someone else's personal briefing.
const VAULT = process.env[['JAR', 'VIS_VAULT'].join('')] || process.env.NUS_JARVIS_VAULT || null;

/** Newest briefings/<slug>/ that has both a pack.md and a spar.md. */
function findLatestBriefing() {
  try {
    if (!VAULT) return null;
    const root = path.join(VAULT, 'briefings');
    const slugs = fs.readdirSync(root)
      .map((slug) => {
        const pack = path.join(root, slug, 'pack.md');
        const spar = path.join(root, slug, 'spar.md');
        if (!fs.existsSync(pack) || !fs.existsSync(spar)) return null;
        return { pack, spar, mtime: fs.statSync(pack).mtimeMs };
      })
      .filter(Boolean)
      .sort((a, b) => b.mtime - a.mtime);
    return slugs[0] || null;
  } catch (_) {
    return null;
  }
}

function deepMerge(base, over) {
  const out = Array.isArray(base) ? base.slice() : { ...base };
  for (const k of Object.keys(over || {})) {
    if (over[k] && typeof over[k] === 'object' && !Array.isArray(over[k]) && typeof base[k] === 'object') {
      out[k] = deepMerge(base[k], over[k]);
    } else {
      out[k] = over[k];
    }
  }
  return out;
}

function encryptedEnvelope(raw) {
  return !!(raw && raw.encrypted && typeof raw.payload === 'string');
}

function readSettingsFile(file) {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (encryptedEnvelope(raw)) {
    return { parsed: JSON.parse(safeStorage.decryptString(Buffer.from(raw.payload, 'base64'))), plaintext: false };
  }
  return { parsed: raw, plaintext: true };
}

let migrationNote = '';

function load() {
  if (data) return data;
  let legacyPlaintext = false;
  let migrated = false;
  try {
    if (!standalone && !fs.existsSync(FILE) && fs.existsSync(LEGACY_FILE)) {
      const legacy = readSettingsFile(LEGACY_FILE);
      data = deepMerge(DEFAULTS, legacy.parsed);
      migrated = true;
    }
  } catch (e) {
    // The old standalone file was encrypted with that app's own key, which this
    // process cannot open. Non-secret settings are lost with it, but pack paths
    // re-discover from the vault below and the user just re-pastes API keys once.
    console.log('[companion] settings migration failed, starting fresh:', e.message);
    if (fs.existsSync(LEGACY_FILE)) migrationNote = 'Re-enter your API key: settings could not be carried over from the standalone Companion.';
  }
  if (!migrated) try {
    const found = readSettingsFile(FILE);
    data = deepMerge(DEFAULTS, found.parsed);
    if (found.plaintext) legacyPlaintext = true; // legacy plaintext file
    else encryptedAtRest = true;
    mainKnownGood = true;
    readState = 'ok';
  }
  catch (e) {
    data = deepMerge(DEFAULTS, {});
    lastTry = Date.now();
    if (!e || e.code !== 'ENOENT' || fs.existsSync(BACKUP)) {
      locked = isSealed(FILE);
      readState = 'failed';
      readError = reason(e);
      // A torn or empty file falls back to the last good file, the backup made before
      // the save that replaced it, before starting on the defaults. An encrypted file
      // that would not open waits for a retry, unless encryption is available now and
      // the file itself is damaged: the backup is then the way back in.
      let backup = null;
      const available = safeStorage.isEncryptionAvailable();
      if (!available && isSealed(BACKUP)) locked = true;
      else if (!locked || available) {
        try { backup = readSettingsFile(BACKUP); } catch (_) { locked = locked || isSealed(BACKUP); }
      }
      if (backup) {
        locked = false;
        data = deepMerge(DEFAULTS, backup.parsed);
        if (backup.plaintext) legacyPlaintext = true;
        else encryptedAtRest = true;
      }
      console.log('[settings] could not read ' + FILE + ': ' + readError + (backup ? '. Using the backup ' + BACKUP + '.' : '. This run uses the defaults.'));
    }
  }

  // First run: point at the vault's most recently built briefing so the app is
  // useful before anything is typed into Settings in the desktop build.
  if (!standalone && !data.packPath && !data.sparPath) {
    const found = findLatestBriefing();
    if (found) { data.packPath = found.pack; data.sparPath = found.spar; }
  }

  // A plain-text or carried-over file is saved again, encrypted.
  if (legacyPlaintext || migrated) save();
  else if (mainKnownGood && encryptedAtRest) cleanBackup();
  return data;
}

function sealedText(text) {
  try { return encryptedEnvelope(JSON.parse(text)); } catch (_) { return false; }
}

function isSealed(file) {
  try { return sealedText(fs.readFileSync(file, 'utf8')); } catch (_) { return false; }
}

// Older versions left a plaintext backup after migration. Only discard it
// once the encrypted main has been read successfully.
function cleanBackup() {
  try {
    if (fs.existsSync(BACKUP) && !sealedText(fs.readFileSync(BACKUP, 'utf8'))) fs.unlinkSync(BACKUP);
  } catch (e) {
    saveError = reason(e);
    console.log('[settings] could not clean up ' + BACKUP + ': ' + saveError);
  }
}

// Try the encrypted files again, the newest first: the backup is one save behind, so it is
// only for a main file that still will not open. True once one has been read.
function reopen() {
  for (const file of [FILE, BACKUP]) {
    if (!isSealed(file)) continue;
    let found;
    try { found = readSettingsFile(file); } catch (_) { continue; }
    data = deepMerge(deepMerge(DEFAULTS, found.parsed), pending);
    pending = {};
    encryptedAtRest = true;
    // Recovering the backup does not make the damaged main safe to rotate.
    mainKnownGood = file === FILE;
    locked = false;
    if (mainKnownGood) {
      readState = 'ok';
      readError = '';
      cleanBackup();
    }
    console.log('[settings] the saved settings can be read again');
    return true;
  }
  return false;
}
// A file that exists but could not be read may hold settings this run knows nothing
// about, and what is in memory is only the defaults: copy it aside before writing
// over it. If the copy fails, save stops there and the file stays as it was.
function keepUnreadable() {
  if (unreadableKept || readState !== 'failed') return;
  if (fs.existsSync(FILE)) {
    const copy = FILE + '.unreadable-' + Date.now();
    fs.copyFileSync(FILE, copy);
    console.log('[settings] kept the file that could not be read as ' + copy);
  }
  // The backup would not open either, and the saves after this one replace it.
  if (locked && fs.existsSync(BACKUP)) fs.copyFileSync(BACKUP, BACKUP + '.unreadable-' + Date.now());
  unreadableKept = true;
}
function encrypt(json) {
  const payload = safeStorage.encryptString(json).toString('base64');
  return JSON.stringify({ encrypted: true, payload });
}

// A save replaces the file in one step: write a temp file in the same folder, flush it
// to disk, then rename it over the file. A crash, a kill or a power loss leaves the old
// file or the new one, never a torn file. The good file being replaced becomes the backup.
function writeAtomic(text, encrypted) {
  const tmp = FILE + '.tmp';
  const bakTmp = BACKUP + '.tmp';
  let fd = null;
  try {
    fd = fs.openSync(tmp, 'w', 0o600);
    fs.writeFileSync(fd, text);
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = null;
    // If the backup was our only readable copy, seal it in place before
    // committing the new main. A failed main rename must not lose that copy.
    const rotate = mainKnownGood && fs.existsSync(FILE);
    const source = rotate ? FILE : BACKUP;
    if (rotate || (encrypted && fs.existsSync(BACKUP))) {
      const previous = fs.readFileSync(source, 'utf8');
      const needsEncryption = encrypted && !sealedText(previous);
      if (rotate || needsEncryption) {
        fs.writeFileSync(bakTmp, needsEncryption ? encrypt(previous) : previous, { mode: 0o600 });
        fs.renameSync(bakTmp, BACKUP);
      }
    }
    fs.renameSync(tmp, FILE);
  } catch (e) {
    if (fd !== null) try { fs.closeSync(fd); } catch (_) {}
    try { fs.unlinkSync(tmp); } catch (_) {}
    try { fs.unlinkSync(bakTmp); } catch (_) {}
    throw e;
  }
}
function save() {
  try {
    const available = safeStorage.isEncryptionAvailable();
    if (retrySave || locked) lastTry = Date.now();
    if (locked && available) reopen();
    if (!available && (process.platform !== 'linux' ||
        locked || encryptedAtRest || isSealed(FILE) || isSealed(BACKUP))) {
      retrySave = true;
      lastTry = Date.now();
      throw new Error('the saved settings are locked, so nothing was written over them');
    }
    const json = JSON.stringify(data, null, 2);
    // Before anything is moved: a Keychain that refuses stops the save here. One that encrypts but
    // could not open the old files has lost their key, so they are kept aside and saving goes on.
    const text = available ? encrypt(json) : json;
    keepUnreadable();
    if (available) {
      writeAtomic(text, true);
      encryptedAtRest = true;
    } else {
      if (!plainNoted) { plainNoted = true; console.log('[settings] encryption is not available: saving as plain text'); }
      writeAtomic(text, false);
    }
    saveError = '';
    retrySave = false;
    locked = false;
    pending = {};
    mainKnownGood = true;
    if (!savedOnce) { savedOnce = true; console.log('[settings] saved ' + FILE); }
  } catch (e) {
    if (locked) { retrySave = true; lastTry = Date.now(); }   // the change goes on top once it opens
    saveError = reason(e);
    console.log('[settings] could not save ' + FILE + ': ' + saveError);
  }
}
// One line for the log at boot: which file, whether it was read, and the switches
// a run's behaviour turns on. Never a key.
function statusLine() {
  const s = load();
  return 'settings: ' + FILE + ' read ' + readState + (readError ? ' (' + readError + ')' : '') + ', hands ' + (s.hands === true) + ', tasks ' + (s.tasks === true) + ', island ' + (s.knotIsland === true) + ', hide from capture ' + (s.hideFromCapture !== false);
}

module.exports = {
  setStandalone(value) { standalone = value === true; },
  getSettings() {
    load();
    if (Date.now() - lastTry >= RETRY_MS) {
      if (retrySave) save();
      else if (locked) {
        lastTry = Date.now();
        if (safeStorage.isEncryptionAvailable()) reopen();
      }
    }
    return data;
  },
  setSettings(patch) {
    load();
    if (locked) pending = deepMerge(pending, patch || {});
    data = deepMerge(data, patch || {});
    save();
    return data;
  },
  // One-time note if the standalone Companion's settings could not be migrated.
  migrationNote() { load(); return migrationNote; },
  // The last save's error, empty when it reached the disk.
  saveError() { return saveError; },
  statusLine,
};
