const worker = process.argv.find(a => /capture-worker\.js$/i.test(a));
if (worker) { require(worker); return; }

const { app, BrowserWindow, ipcMain, dialog, net, shell, screen, powerMonitor } = require('electron');
const path = require('path');
const fs = require('fs');
const { pathToFileURL } = require('url');
function dataDirFromArgv(argv = process.argv) {
  for (let i = 0; i < argv.length; i++) {
    const arg = String(argv[i] || '');
    if (arg.startsWith('--data-dir=')) return arg.slice('--data-dir='.length);
    if (arg === '--data-dir' && argv[i + 1]) return argv[i + 1];
  }
  if (process.env.NUS_COMPANION_DATA_DIR) return process.env.NUS_COMPANION_DATA_DIR;
  return null;
}
// Just Click is the name people see. The official name, Just Click AI Companion, is only for
// technical spots such as this folder.
app.setName('Just Click');
const dir = dataDirFromArgv();
app.setPath('userData', dir ? path.resolve(dir) : path.join(app.getPath('appData'), 'Just Click AI Companion'));
if (!app.requestSingleInstanceLock({ exe: app.isPackaged ? process.execPath : '' })) { app.quit(); return; }
// The lag recorder (companion/src/lag): off in a normal install; on in a dev run, with NUS_LAG=1, or
// with a lag-on.txt in the profile. It wraps IPC and timers, so it goes in before anything registers.
require('../companion/src/lag').install({ version: app.isPackaged ? app.getVersion() : 'dev' });
let home = null, companion = null, folders = null, databaseReady = false;
const { VOICES } = require('../companion/src/voice/catalog');
const school = require('../companion/src/tutor/rules');
const { createAutostart, isLoginLaunch } = require('./autostart');
// A second copy the person started (the shortcut, with Nus already in the tray) opens the dashboard
// and is a real action. One that Windows started at sign-in is neither: it is ignored (src/autostart.js).
app.on('second-instance', (_event, argv, _cwd, from) => {
  if (isLoginLaunch(argv)) return;
  // Another copy of the app on this computer: it closed itself, so ask which one to use.
  if (databaseReady && app.isPackaged && from && from.exe && from.exe !== process.execPath) { otherCopy(from.exe); return; }
  // Before the database is open there is no dashboard to show.
  if (databaseReady && app.isReady()) openHome();
});
require('./crash').installCrashHandlers(app, dialog);
const { createQuitGuard } = require('./quit-guard');
const { createLeave } = require('./leave');
const children = require('./children');
const { createUpdates } = require('./update');
const companionApp = require('../companion');
const store = require('../companion/src/store');
store.setStandalone(true);
const ai = require('./ai');
const sttLocal = require('./stt-local');
const { open, api, setSaveStateListener } = require('./db');
const routines = require('../companion/src/reflex/routines');
const { INTENTS } = require('../companion/src/reflex/router');
const { normalizeFeeds } = require('../companion/src/reflex/focus-guard');
const { createFolders, inside } = require('../companion/home/folders');
const { createExamGuard, MESSAGE: EXAM_MESSAGE } = require('../companion/src/win/examguard');
const { plainAskError, failureText } = require('../companion/src/ask-error');
const { PLANS } = require('./plans/catalog');
const tourMod = require('../companion/src/tour');
const userData = app.getPath('userData');
const routinesFile = path.join(userData, 'reflex-routines.json');
const notesFile = path.join(userData, 'companion', 'notes.md');
const homeFile = path.join(__dirname, '..', 'companion', 'home', 'index.html');
const SMOKE = process.argv.includes('--smoke');
const ALLOWED_EXTERNAL = new Set(['https://code.claude.com/docs/en/setup', 'https://github.com/higamer312/JustDoit', 'https://github.com/potlakai/nus-companion']);
function send(channel, value) { if (home && !home.isDestroyed()) home.webContents.send(channel, value); }
// Packaged: the version electron-builder stamped. A dev run reports Electron's
// own version from app.getVersion(), so read the build config instead.
function companionVersion() {
  if (app.isPackaged) return app.getVersion();
  try { return require('../electron-builder.companion.config').extraMetadata.version + '-dev'; } catch { return app.getVersion(); }
}
function notes() { try { return fs.readFileSync(notesFile, 'utf8').split(/\r?\n/).filter(Boolean); } catch { return []; } }
function lifestyleSnapshot() {
  const keeps = companion ? companion.keeps() : [];
  const grouped = new Map();
  for (const item of keeps) { const name = item.app.process; if (!grouped.has(name)) grouped.set(name, []); grouped.get(name).push(item.task); }
  return { schema_version: 1, generated_at: new Date().toISOString(), product: 'Just Click',
    folders: (folders ? folders.list() : []).map(f => ({ label: f.label, files: f.files, enabled: f.enabled })),
    routines: routines.load(routinesFile).map(r => ({ name: r.name, steps: r.steps.length })),
    keeps: [...grouped].map(([app, tasks]) => ({ app, tasks })),
    sessions_today: api.listCompanionSessions().filter(s => new Date(s.started_at).toDateString() === new Date().toDateString()).length,
    notes: notes().length, next_moves: [] };
}
function openHome() {
  if (home && !home.isDestroyed()) { if (home.isMinimized()) home.restore(); home.show(); home.focus(); return home; }
  home = new BrowserWindow({ width: 1100, height: 720, minWidth: 800, minHeight: 560, backgroundColor: '#0b0d12', title: 'Just Click',
    webPreferences: { preload: path.join(__dirname, '..', 'companion', 'home', 'preload.js'), sandbox: true, contextIsolation: true, nodeIntegration: false } });
  home.setMenuBarVisibility(false);
  // The Companion window follows the same "hidden from screen sharing" switch
  // as the Knot; until 0.1.2 it was captured while the overlay was not.
  // The dashboard is never hidden from screen sharing (Pranav, 2026-11-03); only the Knot follows the switch.
  home.setContentProtection(false);
  home.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  home.webContents.on('will-navigate', e => e.preventDefault());
  // The tour is for an install whose very
  // first window is this one; an upgrade has home_seen already and never sees it.
  for (const [key, value] of Object.entries(tourMod.onFirstWindow(api.getPreferences()))) api.setPreference(key, value);
  home.on('closed', () => { home = null; });
  home.loadFile(homeFile);
  api.setPreference('home_seen', true);
  return home;
}
function publicSettings() {
  const s = store.getSettings();
  let dictation = { on: false, why: '', keys: '', available: false };
  try { if (companion && companion.dictation) dictation = companion.dictation(); } catch (_) { /* the switch shows off */ }
  return { ...s, openMic: s.openMic ?? (process.env.NUS_REFLEX_OPENMIC === '1'), _dictation: dictation,
    tutor: school.normalize(s.tutor), _school: { levels: school.LEVELS, rules: school.RULES, maxClasses: school.MAX_CLASSES } };
}
// Start with Windows: a login item that runs this exe with --autostart, under one fixed name
// (src/autostart.js). Only a packaged build registers one; a dev run would register electron.exe.
const autostart = createAutostart({ app, log: m => console.log(m) });
function applyAutostart(on) { autostart.apply(on); }
function settingsPatch(patch) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new Error('Invalid settings.');
  const clean = {};
  for (const key of ['openMic', 'pttOnce', 'persistTranscripts', 'saveAudio', 'speakReplies', 'smart', 'proactive', 'hideFromCapture', 'sounds', 'focusGuard', 'tasks', 'hands', 'knotIsland']) if (typeof patch[key] === 'boolean') clean[key] = patch[key];
  // Draw on the screen (0.1.38): answers about the screen mark what they talk about.
  if (typeof patch.drawOnScreen === 'boolean') clean.drawOnScreen = patch.drawOnScreen;
  // Look things up online (companion/src/lookup.js): on unless the person turns it off.
  if (typeof patch.webLookups === 'boolean') clean.webLookups = patch.webLookups;
  // Look for a new version once a day (src/update): on unless the person turns it off.
  if (typeof patch.updateChecks === 'boolean') clean.updateChecks = patch.updateChecks;
  // Close when LockDown Browser opens (companion/src/win/examguard.js): on unless the person turns it off.
  if (typeof patch.examShutoff === 'boolean') clean.examShutoff = patch.examShutoff;
  // The greeting: on or off, said out loud or only shown, and how long after the person is back.
  for (const key of ['morningGreeting', 'greetingSpoken']) if (typeof patch[key] === 'boolean') clean[key] = patch[key];
  if ([0, 120, 180].includes(patch.greetingDelay)) clean.greetingDelay = patch.greetingDelay;
  if (typeof patch.startWithWindows === 'boolean') clean.startWithWindows = patch.startWithWindows;
  // Dictation (Ctrl + Win, or Option+Shift+D on a Mac): set here, it wins over the install's half of the 0.1.37 test.
  if (typeof patch.dictation === 'boolean') clean.dictation = patch.dictation;
  // Schoolwork: level, rules, text size. Only what rules.js knows is ever kept.
  if (patch.tutor && typeof patch.tutor === 'object') clean.tutor = school.normalize({ ...store.getSettings().tutor, ...patch.tutor });
  // The feed titles the focus guard closes: short words, at most 20, deduplicated.
  if (Array.isArray(patch.focusGuardFeeds) || typeof patch.focusGuardFeeds === 'string') clean.focusGuardFeeds = normalizeFeeds(patch.focusGuardFeeds);
  // The voice: the system one, '' for the one the app ships with, or a named one (companion/src/voice/catalog.js).
  if (patch.voice === 'system' || patch.voice === '' || VOICES[patch.voice]) clean.voice = patch.voice;
  // The microphone (Settings, Voice): a device id and its name, '' for the Windows default.
  for (const key of ['micDeviceId', 'micDeviceLabel']) if (typeof patch[key] === 'string' && patch[key].length <= 512) clean[key] = patch[key];
  // What writes down a finished sentence: unset or whisper means the built-in Whisper, parakeet means Parakeet once installed (companion/src/voice/parakeet.js).
  if (patch.speechModel === 'whisper' || patch.speechModel === 'parakeet') clean.speechModel = patch.speechModel;
  if (Number.isFinite(patch.audioRetentionDays)) clean.audioRetentionDays = Math.max(1, Math.min(365, Math.round(patch.audioRetentionDays)));
  if (['tl','tr','bl','br'].includes(patch.knotCorner)) clean.knotCorner = patch.knotCorner;
  if (patch.knotDisplayId === null || screen.getAllDisplays().some(d => d.id === patch.knotDisplayId)) clean.knotDisplayId = patch.knotDisplayId;
  companion.setSettings(clean);
  if (typeof clean.startWithWindows === 'boolean') applyAutostart(clean.startWithWindows);
  return publicSettings();
}
async function timed(fn) {
  const t0 = Date.now();
  try { const r = await fn(); return { ok: r === true || (r && r.ok !== false && !r.error), ms: Date.now() - t0, error: r && r.error ? String(r.error) : '' }; }
  catch (e) { return { ok: false, ms: Date.now() - t0, error: String((e && e.message) || e) }; }
}
// "Test it" in Settings: one real answer proves the CLI is installed and signed in.
async function testPlan(id) {
  let said = null;
  const r = await timed(async () => { said = await ai.testConnection(id); return said; });
  if (!r.ok) r.message = plainAskError(said ? failureText(said) : r.error);
  return { ...r, plan: said && said.plan };
}
// "What Pip runs on" in Settings: each plan with its state and what the person is told about it.
async function planPanel() {
  const { current, plans } = await ai.plans();
  const words = ({ title, tool, short, free, company, needs, size }) => ({ title, tool, short, free, company, needs, size });
  return { current, plans: plans.map(p => ({ ...p, ...words(PLANS[p.id]), message: p.error ? plainAskError(failureText({ error: p.error, plan: p.id })) : '' })) };
}
function planId(id) { if (!PLANS[id]) throw new Error('Unknown plan.'); return id; }
function selectPlan(id) { companion.setSettings({ plan: ai.setPlan(planId(id)) }); }
async function usePlan(id) { selectPlan(id); return planPanel(); }
async function setupOpenCode(progress, { download = false } = {}) {
  const result = await ai.setupOpenCode(text => {
    if (progress) progress(text);
    send('home:free-progress', text);
  }, selectPlan, { download });
  send('home:free-progress', null);
  if (result.error) return { ok: false, message: plainAskError(failureText(result)) };
  return result;
}
async function planTerminal(id, what) {
  if (!['install', 'update', 'signIn'].includes(what)) throw new Error('Unknown step.');
  const r = await ai.inTerminal(planId(id), what, file => shell.openPath(file));
  if (r.help) await shell.openExternal(r.help);
  if (!r.ok) throw new Error('I could not open Terminal.');
  return r;
}
async function planSignIn(id) {
  const r = await ai.signIn(planId(id), { openUrl: url => shell.openExternal(url) });
  return { ok: !!r.ok, canceled: r.error === 'aborted', message: r.ok || r.error === 'aborted' ? '' : 'The sign-in did not finish. Try again, or sign in with Terminal.' };
}
function handle(channel, fn) {
  ipcMain.handle(channel, (event, ...args) => {
    if (!home || home.isDestroyed() || event.sender !== home.webContents || event.senderFrame !== home.webContents.mainFrame || event.senderFrame.url !== pathToFileURL(homeFile).href) throw new Error('Untrusted home caller.');
    return fn(...args);
  });
}
function registerHomeIpc() {
  handle('home:status', async () => ({ ...companion.status(), ai: await ai.status(), version: companionVersion(),
    hotkeys: { ptt: companion.status().ptt.accelerator, assist: store.getSettings().shortcuts.assist, ...(process.platform === 'darwin' ? { select: 'Control+Shift+T', toggle: 'Control+Shift+P', panic: 'Control+Shift+X' } : { select: 'Ctrl+Shift+T', toggle: 'Ctrl+Shift+Space', panic: 'Ctrl+Shift+X' }) },
    displays: screen.getAllDisplays().map(d => ({ id: d.id, label: d.label || d.size.width + ' × ' + d.size.height })),
    contentProtection: companion.status().captureHidden !== false,
    captureForcedOff: Boolean(process.env.JARVIS_NO_PROTECT || process.env.NUS_NO_PROTECT),
    usage: companion.usage ? companion.usage(1) : null,
    voice: companion.voiceStatus ? companion.voiceStatus() : null,
    speech: companion.speechStatus ? companion.speechStatus() : null }));
  handle('home:settings:get', publicSettings);
  handle('home:settings:set', settingsPatch);
  // Share my week: the picture the dashboard drew, to the clipboard and to
  // Pictures\Nūs. Only a PNG data URL is accepted; nothing is uploaded.
  handle('home:share-card', dataUrl => {
    const url = String(dataUrl || '');
    if (!/^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(url) || url.length > 12e6) return { ok: false };
    const { clipboard, nativeImage } = require('electron');
    const img = nativeImage.createFromDataURL(url);
    if (img.isEmpty()) return { ok: false };
    clipboard.writeImage(img);
    let file = '';
    try { const dir = path.join(app.getPath('pictures'), 'Just Click'); fs.mkdirSync(dir, { recursive: true }); file = path.join(dir, 'my-week-' + new Date().toISOString().slice(0, 10) + '.png'); fs.writeFileSync(file, img.toPNG()); } catch (_) { file = ''; }
    return { ok: true, file };
  });
  handle('home:my-nus', () => companion.myNus());
  handle('home:plan:free', download => setupOpenCode(null, { download: download === true }));
  handle('home:plan:free-cancel', () => ai.cancelOpenCode());
  handle('home:plan:test', id => testPlan(planId(id)));
  handle('home:plans', planPanel);
  handle('home:plan:use', usePlan);
  handle('home:plan:terminal', planTerminal);
  handle('home:plan:sign-in', planSignIn);
  handle('home:plan:sign-in-cancel', id => { ai.cancelSignIn(planId(id)); return { ok: true }; });
  // The tour (companion/src/tour.js): where it stands, start it, or skip it for good.
  handle('home:tasks:list', () => companion.tasksHome());
  handle('home:task:action', p => companion.taskAction(p));
  handle('home:project:continue', id => companion.projectContinue(id));
  handle('home:knot:word', () => companion.knotWord());
  handle('home:tour:state', () => companion.tourState());
  handle('home:tour:start', () => { companion.startTour('home'); return companion.tourState(); });
  handle('home:tour:skip', () => { api.setPreference('tour_done', true); return companion.tourState(); });
  handle('home:sessions', () => api.listCompanionSessions());
  handle('home:messages', id => api.listCompanionMessages(Number(id)));
  handle('home:search', q => api.searchCompanionMessages(String(q || '').trim().slice(0,500)));
  handle('home:session:export', async id => {
    const session = api.listCompanionSessions().find(s => s.id === Number(id));
    if (!session) throw new Error('Session not found.');
    const picked = await dialog.showOpenDialog(home, { properties: ['openDirectory'] });
    if (picked.canceled || !picked.filePaths[0]) return { canceled: true };
    const root = fs.realpathSync(picked.filePaths[0]);
    const file = path.resolve(root, 'just-click-session-' + session.id + '-' + Date.now() + '.md');
    if (!inside(root, file) || path.dirname(file) !== root) throw new Error('Export is outside the chosen folder.');
    const text = '# ' + (session.title || 'Just Click session') + '\n\n' + session.started_at + '\n\n' + api.listCompanionMessages(session.id).map(m => '**' + m.channel + '** (' + m.ts + ')\n\n' + m.text).join('\n\n');
    fs.writeFileSync(file, text + '\n', { encoding: 'utf8', flag: 'wx' });
    return { ok: true, path: file };
  });
  handle('home:keeps:list', () => companion.keeps());
  handle('home:keeps:forget', key => { companion.forgetKeep(String(key)); return companion.keeps(); });
  handle('home:tasks:delete', () => companion.deleteTaskData());
  // What Nūs knows about the person: list, add, drop, paste-import (src/memory.js).
  handle('home:memory:panel', () => companion.memoryPanel());
  handle('home:memory:add', (key, value) => { companion.memoryAdd(String(key || 'note').slice(0, 40), String(value || '').slice(0, 500)); return companion.memoryPanel(); });
  handle('home:memory:remove', id => { companion.memoryRemove(String(id || '')); return companion.memoryPanel(); });
  handle('home:memory:import', (source, text) => { if (!['chatgpt', 'claude', 'gemini', 'ai'].includes(source)) throw new Error('Unknown source.'); companion.memoryImport(source, String(text || '').slice(0, 40000)); return companion.memoryPanel(); });
  handle('home:memory:forget-source', source => { companion.memoryForgetSource(String(source || '')); return companion.memoryPanel(); });
  handle('home:memory:prompt', () => companion.memoryPrompt());
  // Layer 1 memory (companion/src/recall): the notes folder, imported AI chats,
  // and forgetting them. Files are only ever picked by the person here.
  handle('home:recall:panel', () => companion.recallPanel());
  handle('home:recall:vault', async () => { const picked = await dialog.showOpenDialog(home, { title: 'Choose your notes folder', properties: ['openDirectory'] }); return picked.canceled || !picked.filePaths[0] ? { canceled: true } : companion.recallSetVault(fs.realpathSync(picked.filePaths[0])); });
  handle('home:recall:vault-clear', () => companion.recallSetVault(''));
  handle('home:recall:import-folder', () => companion.recallImportFolder());
  handle('home:recall:import-file', async () => { const picked = await dialog.showOpenDialog(home, { title: 'Import an export (ChatGPT, Claude, Google Takeout, Apple Notes)', properties: ['openFile'], filters: [{ name: 'Export', extensions: ['zip', 'json', 'md'] }] }); return picked.canceled || !picked.filePaths[0] ? { canceled: true } : companion.recallImportFile(picked.filePaths[0]); });
  handle('home:recall:topics', () => companion.recallTopics());
  handle('home:recall:watch', on => companion.recallSetWatch({ watchImports: Boolean(on) }));
  handle('home:recall:watch-folder', async clear => { if (clear) return companion.recallSetWatch({ watchFolder: '' }); const picked = await dialog.showOpenDialog(home, { title: 'Also watch this folder for exports', properties: ['openDirectory'] }); return picked.canceled || !picked.filePaths[0] ? { canceled: true } : companion.recallSetWatch({ watchFolder: fs.realpathSync(picked.filePaths[0]) }); });
  handle('home:recall:forget', () => companion.recallForgetChats());
  // The Knot's own voice: where it stands, and the one-time model download.
  handle('home:voice:status', () => companion.voiceStatus());
  handle('home:voice:install', name => companion.voiceInstall(name ? String(name) : undefined));
  // Parakeet, the optional speech model: where it stands, and its one-time download.
  handle('home:speech:status', () => companion.speechStatus());
  handle('home:speech:install', () => companion.speechInstall());
  // Activity: the last 50 model requests from the usage ledger, in plain words.
  handle('home:activity', () => companion.activity());
  // Reminders and timers set by voice ("remind me at 4 to ..."): list and remove.
  handle('home:reminders:list', () => companion.reminders());
  handle('home:reminders:remove', id => companion.reminderRemove(String(id || '')));
  handle('home:routines:list', () => routines.load(routinesFile));
  // routines.remove keeps the rest of the file (the patterns the person turned
  // down), which a plain rewrite of the routines list would lose.
  handle('home:routines:delete', savedAt => routines.remove(routinesFile, String(savedAt || '').slice(0, 40)));
  // Rename, make it the morning one or not, and let it start by itself. Only
  // these three fields can change from the dashboard.
  handle('home:routines:update', (savedAt, p) => {
    const patch = {}, src = p && typeof p === 'object' ? p : {};
    if (typeof src.name === 'string' && src.name.trim()) patch.name = src.name.trim().slice(0, 40);
    if (src.when === 'morning' || src.when === null) patch.when = src.when;
    if ('auto' in src) patch.auto = src.auto === true;
    routines.update(routinesFile, String(savedAt || '').slice(0, 40), patch);
    // Switched on here, it waits for the next start of day like one set up by voice.
    if (patch.when === 'morning' || patch.auto === true) { try { companion.routineSet(); } catch (_) { /* older host */ } }
    return routines.load(routinesFile);
  });
  // The diary: what the person asked and what Nūs did, kept on this computer.
  // They can read it, delete a line or all of it, and switch it off.
  handle('home:diary:panel', () => companion.diaryPanel());
  handle('home:diary:remove', id => companion.diaryRemove(String(id || '').slice(0, 80)));
  handle('home:diary:clear', () => companion.diaryClear());
  handle('home:diary:set', on => companion.diarySetOn(on === true));
  // Watches set by voice ("watch my Gmail for OA"): list them and remove one.
  handle('home:watches:list', () => companion.watchesList());
  handle('home:watches:remove', id => companion.watchRemove(String(id || '').slice(0, 80)));
  // My list: the tasks the person confirmed, each beside the source it came
  // from. They can read it, fix a date, tick one off, forget an item or a whole
  // source, and switch a source or the whole list off. Nothing here asks a model.
  const listId = v => String(v || '').slice(0, 80);
  // A date from the page is a calendar day or nothing; anything else is refused
  // here, so the list file only ever sees one of the two.
  const listDue = v => { if (v === null || v === undefined || v === '') return null; if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new Error('That date is not one I can read.'); return v; };
  handle('home:list:panel', () => companion.listPanel());
  handle('home:list:preview', text => companion.listPreview(String(text || '').slice(0, 8000)));
  // Only the three fields the list keeps are passed on, at most 40 rows.
  handle('home:list:add', (label, picks) => {
    const rows = (Array.isArray(picks) ? picks : []).slice(0, 40)
      .filter(p => p && typeof p === 'object' && !Array.isArray(p))
      .map(p => ({ key: listId(p.key), label: String(p.label || '').trim().slice(0, 200), due: listDue(p.due) }))
      .filter(p => p.key && p.label);
    return companion.listAddPasted(String(label || '').trim().slice(0, 60) || 'Pasted list', rows);
  });
  handle('home:list:done', id => companion.listDone(listId(id)));
  handle('home:list:move', (id, due) => companion.listMove(listId(id), listDue(due)));
  handle('home:list:forget-task', id => companion.listForgetTask(listId(id)));
  handle('home:list:forget-source', id => companion.listForgetSource(listId(id)));
  handle('home:list:source', (id, on) => companion.listSourceOn(listId(id), on === true));
  handle('home:list:set', on => companion.listSetOn(on === true));
  // The morning set-up starts beside the Knot, the same first card it shows.
  handle('home:morning:setup', () => companion.morningSetup());
  handle('home:notes:list', notes);
  handle('home:folders:list', () => folders.list().map(f => ({ ...f, topFiles: folders.files(f.id) })));
  handle('home:folders:add', async () => { const picked = await dialog.showOpenDialog(home, { properties: ['openDirectory'] }); return picked.canceled || !picked.filePaths[0] ? { canceled: true } : folders.add(picked.filePaths[0]); });
  handle('home:folders:remove', id => folders.remove(String(id)));
  handle('home:folders:toggle', (id, enabled) => folders.toggle(String(id), enabled));
  handle('home:folders:reindex', id => folders.reindex(String(id)));
  handle('home:intents', () => INTENTS);
  handle('home:ptt:set', value => companion.setPttShortcut(value));
  handle('home:ptt:record', on => companion.recordPtt(on));
  handle('home:open-external', url => { if (!ALLOWED_EXTERNAL.has(url)) throw new Error('Link is not allowed.'); return shell.openExternal(url); });
  handle('home:update', () => updates.state());
  handle('home:update:do', action => {
    const actions = { check: () => updates.look(), get: () => { updates.get(); return updates.state(); }, cancel: () => updates.cancel(), install: installUpdate,
      page: async () => { const { page } = updates.state(); await shell.openExternal(page); return updates.state(); } };
    if (!Object.hasOwn(actions, action)) throw new Error('Unknown update step.');
    return actions[action]();
  });
  handle('home:map:get', () => { const p = api.getPreferences(); return { layout: p.companion_map_layout || {}, viewport: p.companion_map_viewport || null }; });
  handle('home:map:set', (key, value) => {
    if (!['companion_map_layout','companion_map_viewport'].includes(key) || !value || typeof value !== 'object' || JSON.stringify(value).length > 150000) throw new Error('Invalid map preference.');
    const finite = v => Number.isFinite(v) && Math.abs(v) <= 100000;
    if (key.endsWith('viewport') ? !(finite(value.offsetX) && finite(value.offsetY) && value.scale >= .2 && value.scale <= 2) : !Object.values(value).every(p => p && finite(p.x) && finite(p.y))) throw new Error('Invalid map coordinates.');
    api.setPreference(key, value); return { ok: true };
  });
  handle('home:control', async action => {
    const actions = { show: () => companion.show(), hide: () => companion.hide(), tutorial: () => companion.startTour(),
      restart: () => { setImmediate(() => leave.restart()); return companion.status(); }, quit: () => { setImmediate(() => app.quit()); return companion.status(); },
      stop: () => companion.stop(), off: () => companion.disable(), on: () => companion.enable(), pause: () => companion.pause() };
    // "Move the Knot to" a corner: it travels there and remembers the spot.
    for (const corner of ['tl', 'tr', 'bl', 'br']) actions['move-' + corner] = () => { companion.moveKnot({ corner }); return companion.status(); };
    if (!actions[action]) throw new Error('Unknown control.'); const s = await actions[action](); return { ...s, ai: await ai.status() };
  });
}
let examStarting = false;
const guardQuit = createQuitGuard({ must: () => examStarting, log: m => console.log('[quit] ' + m), flush: () => databaseReady ? api.flushPersist() : { ok: true },
  ask: async outcome => { const result = await dialog.showMessageBox({ type: 'warning', title: 'Just Click could not save', message: 'Your latest changes have not been saved.', detail: outcome.message || 'Keep the app open and check available disk space.', buttons: ['Keep open','Quit without saving'], defaultId: 0, cancelId: 0 }); if (result.response !== 1) leave.stayed(); return result.response === 1 ? 'quit_without_saving' : 'stay'; },
  retryQuit: () => setImmediate(() => app.quit()) });
// New versions (src/update): found once a day, downloaded when asked, put in place after everything has closed.
let updatePhase = '';
const updates = createUpdates({ version: companionVersion(), dir: path.join(userData, 'updates'), keys: require('./update/key').KEYS, packaged: app.isPackaged,
  osVersion: process.getSystemVersion(), fetch: (url, o) => net.fetch(url, o), track: children.track, log: m => console.log('[update] ' + m),
  auto: () => !SMOKE && Boolean(companion?.isEnabled()) && store.getSettings().updateChecks !== false,
  onState: s => {
    send('home:update', s);
    if (s.phase + s.version === updatePhase) return;
    updatePhase = s.phase + s.version;
    companion?.updateChanged();
    // Pip says it once for each version, and only when nothing else is going on.
    if (s.phase === 'available' && !home?.isFocused() && api.getPreferences().update_told !== s.version && companion?.updateWord(s.version)) api.setPreference('update_told', s.version);
  } });
async function installUpdate() {
  const s = updates.state();
  if (s.phase !== 'ready') return s;
  // This copy keeps its permissions from version to version and the new one would not: never by accident.
  if (s.permissions === 'lost') {
    const r = await dialog.showMessageBox({ type: 'warning', title: 'Just Click', message: 'This update would reset your Mac permissions.',
      detail: 'Version ' + s.version + ' is signed differently from this copy. You would have to allow the screen, microphone and Accessibility again. Your settings and notes stay.', buttons: ['Update anyway', 'Not now'], defaultId: 1, cancelId: 1 });
    if (r.response !== 0) return s;
  }
  setImmediate(() => leave.restartToUpdate());
  return s;
}
const leave = createLeave({ app, log: m => console.log(m),
  install: o => updates.install(o),
  beforeRestart: () => companion?.beforeRestart(),
  place: { get: () => databaseReady && api.getPreferences().tour_resume, set: v => { if (databaseReady) api.setPreference('tour_resume', v); } },
  hide: () => companion?.leaveScreen(),
  endHelpers: () => {
    try { companion?.unregisterShortcuts(); } catch { /* shortcuts end with the app */ }
    ai.shutdown();
    children.endAll();
    // What stopping just changed is saved too; the quit guard saved everything before it.
    if (databaseReady) api.flushPersist();
  } });
// Only one copy runs at a time, and the first one wins. Opening a newer copy used to bring back the old
// one without a word, so a new build looked as if it had changed nothing (2026-12-25).
let askingCopy = false;
async function otherCopy(exe) {
  if (askingCopy) return;
  askingCopy = true;
  try {
    const place = p => (/^(.+?\.app)\//.exec(p) || [, p])[1];
    const r = await dialog.showMessageBox({ type: 'question', title: 'Just Click', message: 'Another copy of Just Click is already open.',
      detail: 'Open now: ' + place(process.execPath) + '\n\nYou just opened: ' + place(exe), buttons: ['Switch to the one I just opened', 'Keep this one'], defaultId: 0, cancelId: 1 });
    if (r.response === 0) leave.restart(exe); else openHome();
  } finally { askingCopy = false; }
}
// Proctored exams: say it once, then close. The box is not waited on because
// a lockdown browser can cover it; the quit happens either way.
function standDown(name) {
  console.log('[just-click] ' + name + ' is open, standing down');
  examStarting = true;
  leave.stayed();   // a restart that waits on a save question must not open Just Click again
  updates.hold();
  try { companion?.hide(); companion?.unregisterShortcuts(); } catch {}
  dialog.showMessageBox({ type: 'info', buttons: ['OK'], ...EXAM_MESSAGE }).then(() => app.quit(), () => app.quit());
  setTimeout(() => app.quit(), 8000);
}
const examGuard = createExamGuard({ onExam: standDown, enabled: () => store.getSettings().examShutoff !== false });
app.on('before-quit', event => { if (companion?.isCapturing()) companion.setCapturing(false); if (guardQuit(event)) leave.leaving(); });
// Quitting ends every process this app started (src/children.js), a running answer included.
app.on('will-quit', () => leave.finish());
app.on('window-all-closed', () => {});
app.on('activate', () => { if (databaseReady) openHome(); });
app.whenReady().then(async () => {
  const exam = await examGuard.check();
  if (exam) { standDown(exam); return; }
  // The voice comes with the app (resources/voice). Its engine loads now, so Pip's first word is already in it. One instance, handed to the companion.
  if (!SMOKE) {
    try {
      const { createVoice } = require('../companion/src/voice');
      global.__nusVoice = createVoice({ userData, settings: { get: () => store.getSettings() }, log: (m) => console.log('[voice]', m) });
      const st = global.__nusVoice.status();
      console.log('[voice] at start: ' + st.voice + (st.installed ? ', on disk at ' + global.__nusVoice.modelDir() : ', not on disk'));
      if (st.installed && st.voice !== 'system') { const t0 = Date.now(); global.__nusVoice.warm().then(() => console.log('[voice] loaded ' + (Date.now() - t0) + ' ms after start, ready ' + global.__nusVoice.status().ready)); }
    } catch (e) { console.log('[voice] at start: ' + e.message); }
  }
  examGuard.watch();
  const database = await open(path.join(userData, 'data'));
  databaseReady = true;
  sttLocal.init({ userData });
  folders = createFolders({ api, database, userData, onProgress: value => send('home:indexing', value) });
  ai.setPlan(store.getSettings().plan);
  companion = companionApp.initCompanion({ standalone: true, desktopComplete: (p,o) => ai.complete(p, require('../companion/src/computer-words').paramsWithComputer(o || {})), desktopWarm: o => ai.warm(o), canLookup: () => ai.canLookup(), desktopLookup: (q,o) => ai.lookup(q,o), stopAnswers: () => ai.stopAll(), setAnswersEnabled: on => ai.setEnabled(on),
    audioRoot: () => path.join(userData,'companion','audio'), showDesktop: openHome, restartApp: () => leave.restart(), updateState: () => updates.state(), installUpdate,
    showMyNus: () => { const w = openHome(); const go = () => send('home:view', { view: 'mynus' }); if (w.webContents.isLoading()) w.webContents.once('did-finish-load', go); else go(); },
    // Home, with the introduction as the one thing to do (companion/index.js tourAfterPerms).
    showIntro: invite => { const w = openHome(); const go = () => send('home:view', { view: 'start', invite: invite === true }); if (w.webContents.isLoading()) w.webContents.once('did-finish-load', go); else go(); },
    showSettings: section => { const w = openHome(); const go = () => send('home:view', { view: 'settings', section: String(section || '') }); if (w.webContents.isLoading()) w.webContents.once('did-finish-load', go); else go(); },
    onCapturePolicy: () => { /* the dashboard stays visible to shares; the Knot alone follows the switch */ },
    onVoiceState: s => send('home:voice', s),
    onSpeechState: s => send('home:speech', s),
    onReminders: rows => send('home:reminders', rows),
    onRecall: panel => send('home:recall', panel),
    onStateChange: s => send('home:state',s), getDesktopState: lifestyleSnapshot, folderContext: q => folders.context(q),
    // The dashboard's live view: a setting changed anywhere, a task moved, the pill's word.
    onSettingsChanged: () => { send('home:settings', publicSettings()); },
    onTaskEvent: p => send('home:tasks', p),
    onKnotWord: w => send('home:knot', w),
    autostart: { enabled: () => store.getSettings().startWithWindows === true, set: on => settingsPatch({ startWithWindows: !!on }) },
    // The tour (companion/src/tour.js): its preferences, its state for Home, and
    // the Home window's own Settings button for the guide demo with no AI set up.
    tourPrefs: { get: () => api.getPreferences(), set: (k, v) => api.setPreference(k, v) },
    onTourState: s => send('home:tour', s),
    tourHomeTarget: async () => {
      const w = openHome();
      if (w.webContents.isLoading()) await new Promise(r => w.webContents.once('did-finish-load', r));
      await new Promise(r => setTimeout(r, 400));
      const r = await w.webContents.executeJavaScript('(() => { const q = s => { const b = document.querySelector(s); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }; return { button: q("nav button[data-view=\\"settings\\"]"), rail: q("aside.rail") }; })()', true);
      if (!r || !r.button) return null;
      const cb = w.getContentBounds(), off = o => ({ x: cb.x + o.x, y: cb.y + o.y, w: o.w, h: o.h });
      return { button: off(r.button), rail: off(r.rail || r.button) };
    },
    // Card 7: is there a plan to answer with, and the same one-word test Settings runs.
    tourAi: () => ai.status(),
    tourTestPlan: () => testPlan(),
    freeOption: ai.freeOption, setupOpenCode, cancelOpenCode: ai.cancelOpenCode,
    // Card 10: the dashboard on the far side of the screen from the Knot, and
    // where its rail buttons are, in screen pixels, so the Knot can point.
    tourDashboard: async ({ side, narrow, views } = {}) => {
      const w = openHome();
      const area = screen.getDisplayMatching(w.getBounds()).workArea;
      const width = narrow ? 800 : Math.max(800, Math.min(1100, area.width - 520)), height = Math.max(560, Math.min(720, area.height - 80));
      const x = side === 'right' ? area.x + area.width - width - 24 : area.x + 24, y = area.y + Math.max(0, Math.round((area.height - height) / 2));
      w.setBounds({ x, y, width, height });
      if (w.webContents.isLoading()) await new Promise(r => w.webContents.once('did-finish-load', r));
      await new Promise(r => setTimeout(r, 450));
      const names = Array.isArray(views) && views.length ? views : ['start', 'saved', 'folders', 'settings'];
      const r = await w.webContents.executeJavaScript('(' + ((list) => { const q = (s) => { const b = document.querySelector(s); if (!b) return null; const r = b.getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; }; const out = {}; for (const v of list) out[v] = q('nav button[data-view="' + v + '"]'); return { targets: out, rail: q('aside.rail') }; }).toString() + ')(' + JSON.stringify(names) + ')', true);
      if (!r || !r.targets) return null;
      const cb = w.getContentBounds(), off = o => (o ? { x: cb.x + o.x, y: cb.y + o.y, w: o.w, h: o.h } : null);
      const targets = {}; for (const [k, v] of Object.entries(r.targets)) if (v) targets[k] = off(v);
      return { targets, rail: off(r.rail) };
    },
    onSessionStart: meta => store.getSettings().persistTranscripts === false ? null : api.addCompanionSession(meta),
    onSessionEnd: (id,meta) => { const first = api.listCompanionMessages(id)[0]; api.updateCompanionSession(id, { ended_at: meta.ended_at, audio_path: meta.audio_path || '', title: first ? first.text.slice(0,80) : 'Silent session' }); api.flushPersist(); send('home:state', companion.status()); },
    onMessage: (id,turn) => { if (store.getSettings().persistTranscripts !== false) api.addCompanionMessage(id,turn); send('home:state',companion.status()); } });
  registerHomeIpc();
  if (!SMOKE) updates.begin().catch(e => console.log('[update] ' + e.message));
  if (!SMOKE) {
    // The Knot looks for a quiet moment every five minutes, from two minutes in.
    setTimeout(() => { companion.quietTick(); setInterval(() => companion.quietTick(), 5 * 60000).unref(); }, 120000).unref();
    // The greeting comes when the person is back, not minutes later: at this
    // start, when the laptop wakes, and when the screen is unlocked.
    const greet = why => { try { companion.greetSoon(why); } catch (e) { console.log('[greet] ' + e.message); } };
    greet('start');
    try { powerMonitor.on('shutdown', () => updates.hold()); } catch (_) { /* no power monitor */ }
    try { powerMonitor.on('resume', () => greet('wake')); powerMonitor.on('unlock-screen', () => greet('unlock')); } catch (_) { /* the quiet tick still greets */ }
  }
  setSaveStateListener(s => send('home:save-state', s));
  // The first launch opens Home, and so does every launch until Get started is
  // done or skipped.
  // Started by Windows at sign-in: quietly, just the Knot, unless the tour is still owed.
  const atLogin = process.argv.includes('--autostart');
  const firstRun = !atLogin && !api.getPreferences().home_seen;
  if ((!atLogin && !api.getPreferences().home_seen) || tourMod.shouldShow(api.getPreferences()) || SMOKE) openHome();
  // Back from the restart a permission needed: the window comes back too.
  else if (process.platform === 'darwin' && !atLogin && api.getPreferences().tour_resume) openHome();
  // The first run: the Knot types its hello into Notepad, then asks to show more (companion/src/hello.js).
  // NUS_HELLO=0 turns it off for scripted checks and benches that start a fresh profile.
  if (firstRun && !SMOKE && process.env.NUS_HELLO !== '0') setTimeout(() => { try { companion.helloFirstRun(); } catch (e) { console.log('[hello] ' + e.message); } }, 4000);
  // Mac: restarted in the middle of the tour, by Just Click or by macOS's own Quit & Reopen. It carries on
  // by itself, once, also when the tour was taken again (companion/index.js, the tour_resume preference).
  if (process.platform === 'darwin' && !SMOKE && !firstRun && companion.isEnabled() && api.getPreferences().tour_resume) setTimeout(() => { try { companion.resumeTour(); } catch (e) { console.log('[tour] ' + e.message); } }, 4000);
  // Mac, after an update: macOS may have dropped what the last build was allowed. Said once per build.
  else if (process.platform === 'darwin' && !SMOKE && !firstRun) setTimeout(() => { try { companion.permsAfterUpdate(); } catch (e) { console.log('[permissions] ' + e.message); } }, 4000);
  // A chosen start-with-Windows is written again at each start, so it stays as
  // set and follows the exe if an update moved it (Clicky 1.0.50 had to fix exactly this).
  // The second item older versions left under Electron's default name goes at every start, chosen or not.
  if (!SMOKE && typeof store.getSettings().startWithWindows === 'boolean') applyAutostart(store.getSettings().startWithWindows);
  else if (!SMOKE) autostart.cleanup();
  // Windows ties notifications to this id (the build's appId).
  if (process.platform === 'win32') { try { app.setAppUserModelId('com.justincorporated.justclick'); } catch (_) { /* notifications only */ } }
  if (SMOKE && process.env.NUS_HANDS_SMOKE) {
    // Hands smoke: the agent builds and one screen read comes back. It never acts.
    setTimeout(() => companion.handsCheck().then(r => console.log('[just-click] hands smoke ' + JSON.stringify(r))).catch(e => console.log('[just-click] hands smoke FAILED: ' + e.message)).finally(() => app.quit()), Number(process.env.NUS_HANDS_SMOKE_MS) || 5000);
  } else if (SMOKE) { console.log('[just-click] smoke ok: overlay up, home up'); setTimeout(() => app.quit(),1600); }
}).catch(error => { console.error('[just-click] startup failed:',error.message); app.exit(1); });
