// The speaking coach's wiring in the main process (Companion 0.1.43), read from the source: the
// app is not started. These pin the lines that decide whether the coach can ship:
//   - the coach gate runs before route.log, the left-off tracker, Tell Pranav, the diary and the
//     quick-command service, in the spoken path and in the typed path;
//   - coach text goes only on coach:* channels; practice sound goes only to the coach's own sink;
//   - no setCapturing, createSTT, answerPlain or guideLlm in the coach's code;
//   - coach offers go through the one pop-up gate, and other pop-ups wait on the coach;
//   - the dashboard has a handler for every call its preload makes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8').replace(/\r\n/g, '\n');
const index = read('companion/index.js');
const host = read('companion/src/coach/host.js');
const hostMain = read('src/main-companion.js');
const between = (text, from, to) => { const a = text.indexOf(from); assert.ok(a >= 0, 'found: ' + from); const b = text.indexOf(to, a + from.length); assert.ok(b > a, 'found: ' + to); return text.slice(a, b); };
const fnBody = (name) => between(index, '\n' + name, '\n}\n');
const before = (body, first, later) => { const a = body.indexOf(first), b = body.indexOf(later); assert.ok(a >= 0, 'has ' + first); assert.ok(b >= 0, 'has ' + later); assert.ok(a < b, first + ' comes before ' + later); };
const coachBlock = between(index, '// -------- the speaking coach (0.1.43', '// -------- feature runner --------');

test('spoken path: after the tour and a Hands card\'s own yes or no, the coach gate comes before anything may read the words', () => {
  const body = fnBody('async function routeUtterance(');
  const GATE = 'if (await coachTakes(text, source)) return;';
  for (const later of ['leftOffSay(', 'tellIntercept(', 'dymPending', 'greeting(text)', 'smallTalk(', 'getReflex()', 'handleFocusCommand(', 'getDiary()'])
    if (body.includes(later)) before(body, GATE, later);
  for (const must of ['routeLog(', 'leftOffSay(', 'tellIntercept(']) assert.ok(body.includes(must), 'the check above is not empty: ' + must);
  // Above the gate: the tour, and a clear yes or no to a Hands card that is asking (review B, B2).
  const head = body.slice(0, body.indexOf(GATE));
  const lines = head.split('\n').map((l) => l.trim()).filter((l) => l && !l.startsWith('//'));
  assert.equal(lines.length, 5, lines.join(' | '));
  // The one log line above the gate writes only the Knot's own ready-made line heard back, whole
  // (src/reflex/acks.js heardBack): never a word a person said.
  assert.equal(lines[4], "if (source !== 'typed' && heardBack(text)) { routeLog('heard back, nothing: \"' + String(text).slice(0, 40) + '\"'); restoreKnotState(); return; }");
  assert.equal((head.match(/routeLog\(/g) || []).length, 1);
  for (const said of ['that feedback was useless', 'cancel practice', 'forget my speaking goal', 'not today', 'make my practice shorter']) assert.equal(require('../src/voice/lines').heardBack(said), false, said);
  assert.match(lines[2], /^if \(tour && tour\.hear && String\(text \|\| ''\)\.trim\(\)\) \{ tourHeard\(text, source\); return; \}$/);
  assert.equal(lines[3], 'if (agent && agent.asking() && handsConsent.bareAnswer(text) && cardTakes(text, source, heardAt)) return;');
  assert.ok(body.indexOf('coachTakes(') < 1000, 'and it sits at the top');
});

test('typed path: the same gate, before the Hands card, Tell Pranav and the rest', () => {
  const handler = between(index, "companionIpc.on('companion:guide:ask'", "\n  companionIpc.on(");
  const typed = handler.slice(handler.indexOf('if (p && p.text && p.text.trim()) {'));
  for (const later of ['tellIntercept(', 'routeUtterance(', 'routeLog(', 'leftOffSay(', 'handleFocusCommand('])
    if (typed.includes(later)) before(typed, "await coachTakes(p.text, 'typed')", later);
  assert.ok(typed.includes('cardTakes(') && typed.includes('tellIntercept('));
  // The one thing above it: a clear yes or no to a Hands card that is asking.
  const head = typed.slice(0, typed.indexOf("await coachTakes(p.text, 'typed')"));
  assert.equal((head.match(/cardTakes\(/g) || []).length, 1);
  assert.match(head, /if \(p\.feedback !== true && agent && agent\.asking\(\) && handsConsent\.bareAnswer\(p\.text\) && cardTakes\(p\.text, p\.source \|\| 'typed', typedAt\)\) return;/);
});

test('the gate helper logs a code, never the words, and answers once per sentence', () => {
  const body = fnBody('async function coachTakes(');
  assert.doesNotMatch(body, /routeLog\(/);
  assert.match(body, /console\.log\('\[coach\] gate failed: ' \+ \(\(e && e\.code\) \|\| 'error'\)\)/);
  assert.equal((body.match(/console\.log\(/g) || []).length, 1);
  assert.match(body, /coachGateText && coachGateText\.text === t/);
  // A sentence that may be the coach's is not echoed, sent ahead to quick commands, or heard twice.
  assert.match(index, /onPartial: \(text, meta\) => \{ showHeard\(text\); if \(ptt\.heldText \|\| heardBack\(text\) \|\| \(typeof coachMayBe === 'function' && coachMayBe\(text\)\) \|\| selection/);
  // The real gate and nothing wider (review B, S8): no word list, no two minutes after a card.
  assert.match(coachBlock, /\nfunction coachMayBe\(text\) \{ return coachGates\(String\(text \|\| ''\)\); \}\n/);
  assert.doesNotMatch(coachBlock, /rehears|cardAt\(\)/);
  // The moment the gate turns true the stale echo is swapped out, and this press echoes nothing more.
  const heard = fnBody('function showHeard(');
  assert.match(heard, /if \(ptt\.coachHushPress != null && ptt\.coachHushPress === ptt\.press\) return;/);
  assert.match(heard, /ptt\.coachHushPress = ptt\.press;\n    ptt\.lastPartial = '';\n    send\('guide:hint', \{ text: 'You: …', ms: 600, live: true \}\);\n    return;/);
  // A second hearing of the press goes to the gate before a word of it is logged (privacy review M1).
  const whole = fnBody('async function hearWholePress(');
  before(whole, "if (better && typeof coachMayBe === 'function' && coachMayBe(better)) { routeLog('whole press heard again in ' + (Date.now() - t0) + 'ms'); routeUtterance(better, 'voice', h.heardAt, h.seg); return; }", "better.slice(0, 120)");
  assert.match(index, /if \(typeof coachMayBe === 'function' && coachMayBe\(text\)\) \{ routeUtterance\(text, 'voice', h\.heardAt, h\.seg\); return; \}/);
  assert.match(index, /coachMayBe\(text\) \? '\(for the coach\)' : JSON\.stringify\(text\)/);
});

test("the coach's code: its own channels only, and none of the paths that add memory, the screen or a log of words", () => {
  for (const [name, text] of [['index.js coach block', coachBlock], ['coach/host.js', host], ['coach/model.js', read('companion/src/coach/model.js')], ['coach/pieces.js', read('companion/src/coach/pieces.js')], ['coach/trade.js', read('companion/src/coach/trade.js')]]) {
    const code = text.split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
    for (const banned of ['setCapturing(', 'createSTT(', 'answerPlain(', 'guideLlm(', "'guide:bubble'", "'guide:say'", "'guide:hint'", 'flash(', 'routeUtterance(', 'getDiary(', 'getMemory(', 'leftOffSay(', 'fetch('])
      assert.equal(code.includes(banned), false, name + ' must not use ' + banned);
  }
  // Every channel the coach block names is one of the six (round 2 added coach:say, a line for the
  // Knot to speak); the host refuses any other.
  for (const m of coachBlock.matchAll(/send\('([a-z:]+)'/g)) assert.match(m[1], /^coach:(offer|session|card|mic|clear|say)$/);
  assert.ok(host.includes("if (!/^coach:(?:offer|session|card|mic|clear|say)$/.test(channel)) return;"), 'the host refuses any other channel');
  // A line of the practice is said through the Knot's voice call. Its sound is kept on disk only for
  // the app's own fixed lines, so nothing the model wrote in a practice is written there.
  assert.ok(index.includes('keep: (line) => LINES.includes(line) || TOUR_LINES.has(line) || /^Hi(?:, '), 'the line cache keeps fixed lines only (and the greeting)');
  assert.ok(read('companion/src/voice/lines.js').includes('if (!k || !audio || !audio.pcm || !keep(line)) return false;'), 'and a line it does not keep is not written');
  // The hint that names the microphone reads its label from the settings, and nothing else.
  assert.match(coachBlock, /micLabel: \(\) => store\.getSettings\(\)\.micDeviceLabel \|\| '',/);
  // The modules touch no file, no window and no network themselves, and print nothing.
  for (const f of ['host.js', 'model.js', 'pieces.js', 'trade.js']) {
    const text = read('companion/src/coach/' + f);
    assert.doesNotMatch(text, /require\('(fs|electron|https?|child_process|net)'\)/, f);
    assert.doesNotMatch(text, /console\.(log|warn|error)\(/, f);
  }
  // The block's console lines carry a code and nothing read from the person.
  for (const m of coachBlock.matchAll(/console\.log\(([^\n]*?)\);/g)) assert.match(m[1], /^'\[coach\] [a-z ]+: ' \+ \(\(e && e\.code\) \|\| 'error'\)$/, m[1]);
  // The model calls go straight to the provider, with nothing added.
  assert.match(coachBlock, /llm: \(\) => createLLM\(store\.getSettings\(\)\),/);
  assert.match(coachBlock, /transcribe: \(pcm\) => require\('\.\.\/src\/stt-local'\)\.transcribePcm\(pcm\),/);
  assert.match(read('companion/src/coach/model.js'), /noFolders: true/);
});

test('the microphone: one owner while a round records', () => {
  // Practice sound has its own channel and reaches the coach's sink only while a round records.
  assert.match(index, /companionIpc\.on\('companion:coach:pcm', \(_e, arrayBuffer\) => \{ if \(coachHost && coachHost\.recording\(\)\) coachHost\.pcm\(Buffer\.from\(arrayBuffer\)\); \}\);/);
  assert.equal(index.split("'companion:coach:pcm'").length - 1, 1);
  // Meeting capture and dictation refuse while a round records; otherwise they end the practice or the offer.
  assert.match(fnBody('function setCapturing('), /if \(active && coachHost\) \{ if \(coachHost\.recording\(\)\) \{[^\n]*return false; \} coachHost\.interrupted\('meeting'\); \}/);
  const dict = fnBody('function dictStart(');
  assert.match(dict, /if \(coachHost && coachHost\.recording\(\)\) \{ flash\('A speaking practice is listening\. Press Done or Cancel first\.', 3500\); return; \}/);
  // The talk key pauses the round and the clock for the press.
  assert.match(fnBody('function pttStart('), /coachHost\.talkKey\(true\)/);
  assert.match(index, /coachHost\.talkKey\(false\)/);
  // A practice never starts over any of them.
  const busy = fnBody('function coachBusy(');
  for (const why of ["'meeting'", "'dictation'", "'talk'", "'hands'", "'guide'"]) assert.ok(busy.includes(why), why);
  // The mic is closed while Nus speaks.
  assert.ok(index.split("if (typeof coachSpeaking === 'function') coachSpeaking(900 + ").length - 1 >= 3, 'answers, voice lines and reminders');
  // Esc is never taken from the whole computer for a practice (review B, S3): the card's own Esc cancels.
  assert.doesNotMatch(index, /coachHost\.esc\(\)/);
  assert.doesNotMatch(fnBody('function disarmEsc('), /coachHost/);
  assert.doesNotMatch(coachBlock, /armEsc\(/);
  assert.match(read('companion/renderer/renderer.js'), /if \(e\.key === 'Escape' && coach && coach\.esc\(\)\) return;/);
  // Start-up: a crashed session is closed and leftover sound files go, before anything else of the coach's.
  assert.match(index, /try \{ coachSweepVoiceTmp\(\); getCoach\(\)\.boot\(\); \}/);
  const sweep = fnBody('function coachSweepVoiceTmp(');
  assert.match(sweep, /path\.join\(app\.getPath\('userData'\), 'voice-tmp'\)/);
  assert.match(sweep, /if \(!\/\\\.wav\$\/i\.test\(name\)\) continue;/);
  // And when a practice ends: older files now, once more after the speech program's time limit.
  assert.match(coachBlock, /onActive: \(on\) => \{ if \(!on\) coachSweepAfterSession\(\); \},/);
  assert.match(fnBody('function coachSweepAfterSession('), /coachSweepVoiceTmp\(COACH_TMP_OLD_MS\);[\s\S]*setTimeout\(/);
});

test('one gate for nudges: coach offers go through it, and the others wait on the coach', () => {
  const R = require('../src/retention');
  assert.ok(R.EXEMPT.has('coach_offer'), 'an offer is not counted against the weekly pop-up budget');
  assert.equal(R.EXEMPT.has('coach_invite'), false, 'the invite is an ordinary pop-up');
  assert.match(fnBody('function coachGateFree('), /return getRetention\(\)\.canPop\('coach_offer'\) && rtFree\(\);/);
  assert.match(coachBlock, /up: \(id\) => \{ rtShowing = \{ hook: 'coach_offer', coach: id, timer: null \}; \}/);
  // Other pop-ups wait 20 minutes after an offer; what the person set themselves does not.
  assert.match(fnBody('function rtShow('), /if \(!require\('\.\/src\/retention'\)\.EXEMPT\.has\(hook\) && Date\.now\(\) < coachBlocksUntil\(\)\) return false;/);
  assert.match(fnBody('async function channelTick('), /if \(Date\.now\(\) < coachBlocksUntil\(\)\) return;/);
  // The plan nudges and app hints: quiet while any pop-up is up, a practice runs, or the coach's gap holds.
  const tick = between(index, 'const quiet = !win.isVisible()', '\n');
  for (const part of ['!!rtShowing', '!!tour', '!!(coachHost && coachHost.active())', 'Date.now() < coachBlocksUntil()']) assert.ok(tick.includes(part), part);
  // Nothing of the app's own pops up over a running practice, the note prompt included (review B, S5).
  assert.match(fnBody('function rtFree('), /if \(typeof coachHost !== 'undefined' && coachHost && coachHost\.active\(\) === true\) return false;/);
  assert.match(fnBody('function maybeAskFeedback('), /coachHost\.active\(\) === true\) \|\| \(typeof coachBlocksUntil === 'function' && Date\.now\(\) < coachBlocksUntil\(\)\);/);
  // A reloaded Knot page: an offer that was up is over (review B, S1).
  assert.match(between(index, "win.webContents.on('did-finish-load', () => {", "win.webContents.on('render-process-gone'"), /try \{ if \(coachHost\) coachHost\.displaced\(\); \}/);
  // Something else ending a coach offer is "displaced", never a no.
  assert.match(fnBody('function rtEnd('), /if \(s\.hook === 'coach_offer'\) \{ try \{ if \(coachHost\) coachHost\.displaced\(\); \}/);
  assert.match(fnBody('function fireReminder('), /coachHost\.displaced\(\)/);
  // The invite: once, through the ordinary budget, on the hook rows.
  const invite = fnBody('function rtTryCoach(');
  assert.match(invite, /if \(!R\.canPop\('coach_invite'\) \|\| !rtFree\(\) \|\| Date\.now\(\) < coachBlocksUntil\(\)\) return false;/);
  before(invite, "R.popped('coach_invite');", "store.setSettings({ coachInvited: true });");
  assert.match(invite, /noteHook\('shown', 'coach_invite'\);/);
  // Its slot keeps the card's id, and ends by that id only (review B, S7 and M7).
  assert.match(invite, /const inviteId = coachHost\.invite\(\);\n    if \(!inviteId\) return false;/);
  assert.match(invite, /rtShowing = \{ hook: 'coach_invite', coachCard: inviteId, timer:/);
  assert.match(fnBody('function rtEnd('), /if \(s\.coachCard\) \{ try \{ if \(coachHost\) coachHost\.inviteGone\(\); \}/);
  assert.doesNotMatch(index, /send\('coach:clear', \{\}\)/, 'no clear without an id outside the host');
  assert.match(coachBlock, /inviteOver: \(\) => \{ if \(rtShowing && rtShowing\.hook === 'coach_invite'\) rtEnd\('dismissed'\); \},/);
  // The morning line: only at the start of the day, once (review B, S2).
  const morning = fnBody('function rtTryCoachGreeting(');
  assert.match(morning, /open = getRetention\(\)\.dayStarted\(\);/);
  assert.match(morning, /if \(!open \|\| coachMorningDay === day\) return false;/);
  assert.match(read('companion/src/store.js'), /\n  coachInvited: false,\n/);
  // The quiet moment and the morning greeting are where the coach may speak first.
  assert.match(fnBody('function rtTryQuietMoment('), /if \(rtTryCoach\(\)\) return true;/);
  assert.match(fnBody('function rtTryGreeting('), /rtTryCoachGreeting\(\)/);
});

test('the Knot window: the coach has its two calls and its six channels, nothing wider', () => {
  const preload = read('companion/preload.js');
  assert.match(preload, /coachAct: \(p\) => ipcRenderer\.send\('companion:coach:act', p\)/);
  assert.match(preload, /coachPcm: \(arrayBuffer\) => ipcRenderer\.send\('companion:coach:pcm', arrayBuffer\)/);
  for (const ch of ['coach:offer', 'coach:session', 'coach:card', 'coach:mic', 'coach:clear', 'coach:say']) assert.ok(preload.includes("'" + ch + "'"), ch);
  assert.equal((preload.match(/'coach:[a-z]+'/g) || []).length, 6);
  assert.match(index, /companionIpc\.on\('companion:coach:act', \(_e, p\) => coachAct\(p\)\);/);
  // The coach card is masked out of screenshots sent to a model, like the other cards.
  assert.match(index, /if \(coachRect\) masks\.push\(/);
  // And out of the pictures taken another way (privacy review S4).
  assert.match(fnBody('async function solveCapture('), /coachMaskOut\(await captureDisplay\(/);
  assert.match(fnBody('async function guideCapture('), /return coachMaskOut\((?:await captureDisplay\(displayId, \{ maxSide: GUIDE_CAPTURE_MAXSIDE \}\)|cap)\);/);
  assert.match(index, /captureDisplay\(store\.getSettings\(\)\.knotDisplayId, \{ maxSide: GUIDE_CAPTURE_MAXSIDE \}\)\.then\(coachMaskOut\)\.catch\(/);
  assert.match(index, /captureDisplay: \(displayId, o\) => captureAssignmentDisplay\(displayId, o\)\.then\(coachMaskOut\),/);
  // A card on screen is what the gate is told; the chart is off; the coach's mark on the guard goes only on a real change.
  assert.match(coachBlock, /cardUp: \(\) => !!coachRect,/);
  assert.match(coachBlock, /flags: \{ trend: false \}/);
  const focus = fnBody('function handleFocusCommand(');
  before(focus, 'const r = g.start(cmd);', 'if (r.ok) coachGuardTaken();');
  assert.match(focus, /if \(cmd\.kind === 'back'\) \{ coachGuardTaken\(\); g\.back\(\); return true; \}/);
});

test('the dashboard: a handler for every growth call the page makes, and the pushes the page waits for', () => {
  const homePreload = read('companion/home/preload.js');
  const calls = [...homePreload.matchAll(/invoke\('(growth:[a-z:-]+)'/g)].map((m) => m[1]);
  // Round 2: seven more (six for the objectives, and the recommendation).
  assert.equal(calls.length, 24);
  for (const c of calls) assert.ok(hostMain.includes("handle('home:" + c + "'"), 'a handler for home:' + c);
  assert.equal((hostMain.match(/handle\('home:growth:/g) || []).length, 24, 'and no more');
  for (const [ch, call] of [['objective:add', 'p => growth().objectiveAdd(p)'], ['objective:edit', 'p => growth().objectiveEdit(p)'], ['objective:primary', 'id => growth().objectivePrimary(id)'],
    ['objective:pause', 'p => growth().objectivePause(p)'], ['objective:resume', 'id => growth().objectiveResume(id)'], ['objective:remove', 'id => growth().objectiveRemove(id)'],
    ['recommend', '() => growth().recommend()'], ['view', 'q => growth().view(q)'], ['start', 'p => growth().start(p)']])
    assert.ok(hostMain.includes("handle('home:growth:" + ch + "', " + call + ");"), 'home:growth:' + ch);
  assert.match(hostMain, /onGrowthChanged: \(\) => send\('home:growth', \{\}\),/);
  assert.match(hostMain, /showGrowth: \(\) => \{ const w = openHome\(\); const go = \(\) => send\('home:view', \{ view: 'growth' \}\);/);
  assert.match(hostMain, /onCoach: \(kind, props\) => stats\.coach\(kind, props\),/);
  assert.match(index, /coach: \(\) => getCoach\(\),/);
  // No handler prints or keeps what was typed.
  const handlers = between(hostMain, "const growth = () => companion.coach().page;", "// The newer-version card");
  assert.doesNotMatch(handlers, /console\.|routeLog|api\.setPreference/);
  // Export is the person's own copy, written where they choose.
  assert.match(handlers, /dialog\.showSaveDialog\(home,/);
  assert.match(handlers, /return \{ canceled: true \};/);
  assert.match(handlers, /return \{ ok: true, path: picked\.filePath \};/);
});

test("sleep and lock end a practice; the maker's switch is read from the signed file and can only say off", () => {
  assert.match(hostMain, /powerMonitor\.on\('suspend', \(\) => coachCut\('sleep'\)\); powerMonitor\.on\('lock-screen', \(\) => coachCut\('lock'\)\);/);
  assert.match(hostMain, /const coachCut = why => \{ try \{ companion\.coach\(\)\.interrupted\(why\); \}/);
  const sw = between(hostMain, 'function coachSwitches(fresh) {', '\n}\n');
  assert.match(sw, /const off = getChannel\(\)\.off\(\); coachOff = \{ coach: off\.coach === true, coach_offers: off\.coach_offers === true \};/);
  assert.match(sw, /return \{ coach: !coachOff\.coach, coach_offers: !coachOff\.coach_offers \};/);
  assert.match(hostMain, /coachSwitches: \(\) => coachSwitches\(false\),/);
  assert.match(between(hostMain, 'async function channelCheck() {', '\n}\n'), /coachSwitchCheck\(\);/);
  assert.match(between(hostMain, 'function coachSwitchCheck() {', '\n}\n'), /companion\.coach\(\)\.switched\(\);/);
  // The Knot side reads the host's answer and treats "no answer" as nothing switched off.
  assert.match(coachBlock, /function coachSwitches\(\) \{ try \{ return typeof hooks\.coachSwitches === 'function' \? hooks\.coachSwitches\(\) : null; \} catch \(_\) \{ return null; \} \}/);
});

test('no em dash in anything the coach says or the host added', () => {
  const DASH = String.fromCharCode(8212);
  for (const f of ['companion/src/coach/host.js', 'companion/src/coach/model.js', 'companion/src/coach/pieces.js', 'companion/src/coach/trade.js'])
    assert.equal(read(f).includes(DASH), false, f);
  assert.equal(coachBlock.includes(DASH), false);
  const { COPY } = require('../src/coach/host');
  const lines = JSON.stringify(COPY);
  assert.equal(lines.includes(DASH), false);
  assert.doesNotMatch(lines, /\bXP\b|streak|level up|awesome|amazing|great job/i);
});
