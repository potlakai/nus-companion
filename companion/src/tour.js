'use strict';
const { PLANS } = require('../../src/plans/catalog');
const TalkKey = require('../renderer/talk-key');
// Said once, here, on the card and never out loud. Not beside answers (2026-12-25).
const SETUP_NOTICE = 'AI can be wrong, so check anything that matters.';
// The first-run tour: eleven cards on the Knot's own sheet over the person's
// real screen (renders-0115-2026-11-02, O1 direction B; reworked after
// Pranav's live test of 2026-11-02, docs/tour-0115.md). The Knot's voice
// first, then the mic check, the talk key taught by doing, three spoken
// questions, where the Knot lives, screen sharing, who answers, a guide demo,
// a Hands demo behind a consent card, the dashboard, done. Cards 2 to 4 need
// only the local whisper and the rules. The demos have a path with no AI set
// up, on the dashboard's own controls, and the card says so. English only,
// pinned: the card copy never follows a guess.
//
// Pure Node, no Electron: main (companion/index.js) runs the steps and owns
// the preferences; this file holds the words and the small rules.

// The 0.1.15 order. The capabilities-first order waits for the reworked tour
// in a later release (its card 5 could not be passed with Claude Code signed out).
// hello (0) comes before the counted cards, on a first run only: the Knot has just typed into
// Notepad (companion/src/hello.js) and asks whether to show more. Show me starts card 1.
// The voice card is the Mac's first (2026-12-26): Pip's voice is a download there, so it is asked for,
// with its size, before anything is fetched. A Windows build has the voice inside and no such card.
const STEP = { hello: 0, mic: 1, key: 2, questions: 3, home: 4, sharing: 5, ai: 6, guide: 7, hands: 8, dashboard: 9, done: 10,
  // Stopping Pip (2026-12-25). Only on the Mac's way through, so the numbers above stay put.
  stop: 11, voice: 12 };
const OF = 10;
// The Mac's way through the cards, after the hello and the permissions: how Pip sounds, so the
// download has the rest of the cards to finish in; the plan, because asking needs one; then the keys, a first question, how to stop him, and where he sits
// (2026-12-25). Screen sharing is in Settings, and the three questions are left out, so it stays short.
const MAC_ORDER = [STEP.voice, STEP.ai, STEP.key, STEP.guide, STEP.stop, STEP.home, STEP.dashboard, STEP.done];
const FULL_ORDER = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
function order(caps) { return caps && caps.mac ? MAC_ORDER : FULL_ORDER; }
function firstStep(caps) { return order(caps)[0]; }
// The card after this one. From the hello (0), or a card not on this computer's way, the first.
function nextStep(step, caps) { const o = order(caps); return o[Math.min(o.indexOf(step) + 1, o.length - 1)]; }
// "Step 2 of 7": where a card is on this computer's way, not its own number. null: not counted.
function place(step, caps) { const o = order(caps), i = o.indexOf(step); return i < 0 ? null : { n: i + 1, of: o.length }; }
const QUESTIONS = [
  { q: 'What are you working on these days?', ack: 'Got it.', note: 'working on' },
  { q: 'What would you like to get done this week?', ack: 'Noted.', note: 'this week' },
  { q: 'Have you used an AI helper before?', ack: 'Good to know.', note: 'used AI before' },
];
const HANDS_LINES = ['Hold Ctrl and Alt to talk to Pip', 'Ask it about anything on your screen', 'Say yes when it asks first'];
const TRY_CHIPS = ['What does this page say?', 'Where is the export button?', 'Tidy my Downloads'];
// The last card's first win (plan 2026-11-06): the person taps what gets them
// stuck and the Knot does it now, for real. Each one names a struggle (the
// stats list in companion/src/stats.js). The ones marked ai need an answer
// source; with none, only the ones that work offline are offered, so the
// first try always works.
const FIRST_WINS = [
  { struggle: 'feeds', label: 'Keep me off Reels', ai: false },
  { struggle: 'homework_start', label: 'Help me start my homework', ai: false },
  { struggle: 'find_in_apps', label: 'Show me this screen', ai: true },
  { struggle: 'remember', label: 'Remember something for me', ai: false },
];
function firstWins(caps = {}) {
  const ai = !!caps.cli;
  // The feed guard reads window titles through the Windows probe, so a Mac does not offer it.
  const winOnly = caps.mac ? new Set(['feeds', 'homework_start']) : new Set();
  return FIRST_WINS.filter((w) => (ai || !w.ai) && !winOnly.has(w.struggle)).slice(0, 3);
}
const GUIDE_DEMO_LINE = 'This is Settings. The off switch, your plan and my voice live here.';
// Card 8's suggested question fits the window in front (live 2026-11-03: "Where
// do I attach a file?" with OBS in front, and the model talked about a chat tool).
const BROWSERS = /^(?:chrome|msedge|firefox|brave|opera|vivaldi|arc|iexplore)$/i;
const MAIL_APPS = /^(?:outlook|olk|hxoutlook|thunderbird)$/i;
const MAIL_TITLE = /\b(?:gmail|outlook|inbox|compose mail|mail)\b/i;
const GUIDE_CHIP_ANY = 'What is this window for?';
function guideChip(front) {
  const proc = String((front && front.process) || '').replace(/\.exe$/i, '').trim();
  const title = String((front && front.title) || '');
  if (MAIL_APPS.test(proc) || (BROWSERS.test(proc) && MAIL_TITLE.test(title))) return 'Where do I attach a file?';
  if (BROWSERS.test(proc)) return 'Where is the address bar?';
  if (/^winword$/i.test(proc)) return 'Where do I change the font?';
  if (/^notepad$/i.test(proc)) return 'Where do I save this?';
  if (/^systemsettings$/i.test(proc) || (/^applicationframehost$/i.test(proc) && /\bsettings\b/i.test(title))) return 'Where do I turn on dark mode?';
  return GUIDE_CHIP_ANY;
}
const HANDS_CARD = { title: 'Open Notepad and type a list?', hint: 'It runs on this PC with no AI model. Nothing is sent anywhere.' };
// The hello card (Pranav, 2026-11-11). typed: the Notepad note landed, at least in part.
const HELLO_LINE = "Hey, I'm Pip. That was me. Wanna see what else I can do?";
const HELLO_UNTYPED_LINE = "Hey, I'm Pip. I live on your screen. Wanna see what I can do?";
const HELLO_ACTIONS = [{ id: 'tour-next', label: 'Show me', primary: true }, { id: 'tour-later', label: 'Not now' }];
const HANDS_DONE_LINE = 'That was me on your mouse. Ask me to do something in any app and I will.';
// The action could not see the words land: the card says so, never "that was me".
const HANDS_UNSURE_LINE = 'I typed that, but I could not see it land. Have a look at the document.';
const NOT_ENGLISH_LINE = 'Just Click speaks English for now.';
// The voice card. What the button says is what it does: only "Download" fetches anything.
const { SAMPLE_LINE } = require('./voice/catalog');
const VOICE_SPOKEN = 'How should I sound? Pick my own voice, or the one already on your Mac.';
const VOICE_SAMPLE_MAC = 'This is how your Mac sounds when I use its voice.';
const VOICE_FAILED_LINE = 'My voice did not download, so your Mac\'s voice speaks for now. Try again on Home, any time.';
const VOICE_NO_ROOM_LINE = 'There is not enough free space for my voice. You can get it later in Settings.';
// Room to spare once it is in, or the Mac's own voice is the one picked.
const VOICE_SPARE_BYTES = 2e9;
const voiceMb = (bytes) => Math.round(bytes / 1048576) + ' MB';
const voiceFree = (bytes) => (bytes >= 1e9 ? (bytes / 1e9).toFixed(bytes >= 1e10 ? 0 : 1) + ' GB' : Math.floor(bytes / 1e6) + ' MB');
function voiceFits(own, spare = 0) { return !own || own.installed || own.free == null || own.free >= own.need + spare; }
// The choice the card opens with: what they chose before, else Pip's voice when there is room for it.
function voicePick(voice) {
  const v = voice || {};
  return v.optedOut || (!v.downloading && !voiceFits(v.own, VOICE_SPARE_BYTES)) ? 'mac' : 'own';
}
function voiceView(voice, pick) {
  const v = voice || {}, own = v.own || { installed: true }, going = !!v.downloading, mine = pick === 'own';
  const free = own.free == null ? '' : voiceFree(own.free), size = own.installed ? '' : voiceMb(own.bytes);
  const body = own.installed ? 'Tap one to hear it. Both are on this Mac, so there is nothing to download.'
    : going ? 'Tap one to hear it. My own voice is downloading now.'
    : !voiceFits(own, VOICE_SPARE_BYTES) ? 'Your Mac has only ' + free + ' free, so I picked the voice it already has. My own voice is one download of ' + size + '.'
    : 'Tap one to hear it. My own voice is one download of ' + size + ' and works offline.' + (free ? ' Your Mac has ' + free + ' free.' : '');
  return { body, note: 'You can change this later in Settings.',
    choices: [{ id: 'tour-voice-own', label: 'Pip\'s voice', text: own.installed ? 'Ready to use' : going ? 'Downloading' : size + ' download', pic: 'voice-own', on: mine },
      { id: 'tour-voice-mac', label: 'Your Mac\'s voice', text: 'Nothing to download', pic: 'voice-mac', on: !mine }],
    actions: mine && !own.installed && !going ? [{ id: 'tour-voice-get', label: 'Download ' + size, primary: true }] : continueActions(false) };
}
// Card 10: the Knot's loose end walks the dashboard's rail, one line a stop.
const DASHBOARD_STOPS = [
  { view: 'start', line: 'Home: what I am doing now, and how your week is going.' },
  { view: 'saved', line: 'Saved: what I keep for you, as a list or a map.' },
  // Files reads folders so answers can use them; it never moves or tidies them.
  { view: 'folders', line: 'Files: the folders I read, so I can answer from your own work.' },
  { view: 'settings', line: 'Settings: the off switch, your plan, my voice, and where I live.' },
];
const DASHBOARD_DONE_LINE = 'That is the dashboard. My icon in the menu bar opens it any time.';
// With the voice off, a line stays up long enough to read. The cap is for a line whose end never comes.
function readMs(text) { return Math.max(1500, 900 + String(text || '').length * 55); }
function lineCapMs(text) { return 8000 + String(text || '').length * 110; }
const DASHBOARD_TUCK = 'This is the dashboard.';
const DASHBOARD_FAILED_LINE = 'I could not open the dashboard here. The tray icon opens it any time.';
// Card 7. It also says, in plain words, what leaves the computer on an ask.
const aiLeaves = (company) => ' When you ask, your question and a picture of your screen go to ' + company + '. Your voice, notes and reminders stay on this computer. ' + SETUP_NOTICE;
function aiFoundBody(id) {
  const p = PLANS[id] || PLANS.claude;
  return p.name + ' is on this computer. I ' + (p.free ? 'use its free models' : 'use your plan through it') + ', so there is no key to paste.' + aiLeaves(p.company);
}
const AI_MISSING_BODY = 'Use the Claude or ChatGPT plan you already have. I will help you set it up.' + aiLeaves('the company you pick');
// What setting up OpenCode will do on this Mac, said before the press (src/ai.js, freeCopy).
// Until that is known, the most it could do: a download, with its size.
function freeCopyLine(copy) {
  if (copy === 'own' || copy === 'private') return 'It is already on this Mac, so there is nothing to download. If you choose it, I’ll test it.';
  const get = 'I’ll download ' + (copy === 'unfit' ? 'a copy that does' : 'it') + ' (' + PLANS.opencode.size + ') and test it.';
  return copy === 'unfit' ? 'Yours is a version that doesn’t work with me. If you choose it, ' + get + ' Yours stays as it is.' : 'If you choose it, ' + get;
}
const AI_OK_LINE = 'It works. I can answer and point now.';
const HOME_CHANGED_LINE = 'You can change this later on the dashboard.';

// Who sees it: an install whose first dashboard window opened on a build with
// the tour. An upgrade has home_seen already and never sees it. Done or
// skipped once, it stays gone; Quick tour starts it again any time.
function shouldShow(prefs) { const p = prefs || {}; return p.tour_pending === true && p.tour_done !== true; }
function onFirstWindow(prefs) { const p = prefs || {}; return p.home_seen ? {} : { tour_pending: true }; }

// The system locale is read once and never guessed from what was heard.
function englishLocale(locale) { return /^en(?:[-_]|$)/i.test(String(locale || '')); }

// "my name is Maya" -> "Maya". Anything short with no pattern is taken as the
// name, because that is what the card asked for; a sentence is not.
function nameFrom(text) {
  let t = String(text || '').trim().replace(/[.!?,;:]+$/g, '').trim();
  const m = t.match(/\b(?:my name is|my name's|i am|i'm|im|it's|its|this is|call me|name is|name's)\s+(.+)$/i);
  if (m) t = m[1].trim();
  t = t.replace(/^(?:called|named)\s+/i, '').replace(/[.!?,;:]+$/g, '').trim();
  const words = t.split(/\s+/).filter(Boolean);
  if (!words.length || words.length > (m ? 3 : 2)) return '';
  if (words.some((w) => w.length > 20 || !/^[\p{L}][\p{L}'’-]*$/u.test(w))) return '';
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}

// 'Control+Alt' -> ['Ctrl', 'Alt']
function keycaps(accelerator, mac = false) {
  if (mac) return TalkKey.names(accelerator || 'Control+Shift+Space', true);
  return String(accelerator || 'Control+Alt').split('+').map((k) => k.trim()).filter(Boolean).map((k) => (/^(control|ctrl)$/i.test(k) ? 'Ctrl' : /^commandorcontrol$/i.test(k) ? 'Ctrl' : /^return$/i.test(k) ? 'Enter' : k));
}
// A card this computer's way leaves out. A Mac has no microphone card (the permissions card asks) and
// no Hands card: Hands needs Accessibility, asked for only when the person turns Hands on.
function skipStep(step, caps = {}) { return !!caps.mac && step !== STEP.hello && !order(caps).includes(step); }
// The talk key card's buttons. On a Mac the keys can be changed right there.
function keyActions(caps, disabled) { return (caps && caps.mac && !caps.macTyped ? [{ id: 'tour-key-change', label: 'Use other keys' }] : []).concat(continueActions(disabled)); }
// While the next keys pressed become the talk key. picked: the keys now shown; problem: why the last try was not taken.
function keyRecordCard(caps = {}, problem = '') {
  return { recording: true, body: 'Press the keys you want, all together. Like Option and an arrow, two of Control, Option and Shift with Space, or a function key alone.', keys: keycaps(caps.ptt, caps.mac),
    status: problem || 'Press your keys now. Esc keeps the ones above.', actions: [{ id: 'tour-key-default', label: 'Use the usual keys' }, { id: 'tour-key-keep', label: 'Keep these' }] };
}
// Stopping Pip: practised on the card, then the ways that last longer.
const STOP_SPOKEN = 'I can go on a bit. So here is the important one. Press Escape and I stop, even in the middle of a word. Go on, try it now. I will just carry on for a bit, about nothing much, really.';
const STOP_DONE_LINE = 'Stopped. Esc does that whenever I am talking, thinking, pointing or clicking.';
const STOP_WAYS = [
  { keys: ['Esc'], text: 'Stops what I am doing right now.' },
  { label: 'Stop', text: 'The red button beside me does the same.' },
  { label: 'Menu bar', text: 'Click my icon to pause me for an hour or turn me off.' },
];
function doneWays(caps) {
  return (caps.macTyped ? [] : [{ keys: keycaps(caps.ptt, true), text: caps.once ? 'Press and talk, press again to send.' : 'Hold and talk, let go to send.' }]).concat([{ label: 'Click me', text: 'Type instead.' }, { keys: ['Esc'], text: 'Stop me.' }]);
}
const continueActions = (disabled) => [{ id: 'tour-next', label: 'Continue', primary: true, disabled: !!disabled }];
// A waiting Continue lights by itself after this long, so no card can hold the tour hostage (friend
// test of 0.1.20, 2026-11-11: no microphone, a typed name that did not register, and no way on).
const UNSTICK_MS = 8000;
function stuck(actions) { return (actions || []).some((a) => a.id === 'tour-next' && a.disabled); }
function unstuck(actions) { return (actions || []).map((a) => (a.id === 'tour-next' ? Object.assign({}, a, { disabled: false }) : a)); }
// What a card waits to hear, typed or spoken: the name on the talk-key card, the first question on
// the questions card. The same whether the microphone works or the person types (0.1.20 set nothing
// for a typed name, so the typed name was dropped).
// Nothing can answer yet (no Claude Code on this computer): the plan card comes
// right after the hello, not as card 7, so the person can get answers before anything else.
function aiFirst(caps) { const c = caps || {}; return !!c.aiKnown && !c.cli; }
function hearFor(step) { return step === STEP.key ? 'name' : step === STEP.questions ? 'q1' : null; }
// A typed name: the same reading as a spoken one, and if that finds no name, the words themselves
// when they look like a name (up to four words of letters). '' when it is not a name.
function typedName(text) {
  const n = nameFrom(text);
  if (n) return n;
  const words = String(text || '').trim().replace(/[.!?,;:]+$/g, '').split(/\s+/).filter(Boolean);
  if (!words.length || words.length > 4 || words.some((w) => w.length > 24 || !/^[\p{L}][\p{L}'’-]*$/u.test(w))) return '';
  return words.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
}
function qaRows(qa, current) { return (qa || []).map((row, i) => ({ q: row.q, a: row.a || '', current: i === current })); }
// The two homes, side by side, the one in use marked. "Floating", never "Free", which is the free AI plan.
function homeChoices(island) {
  return [{ id: 'tour-home-free', label: 'Floating', text: 'I sit where you put me. Drag me anywhere.', pic: 'free', on: !island }, { id: 'tour-home-island', label: 'Island', text: 'I stay in a small bar at the top, and my words show there.', pic: 'island', on: !!island }];
}
// The switch on card 6.
function sharingToggle(caps) { return { id: 'tour-sharing', label: 'Hide me from screen sharing', on: !!caps.hideFromCapture, disabled: !!caps.captureForcedOff }; }
// The voice download, as a thin line under the dots on every card while it runs.
function progressOf(voice) {
  const d = voice && voice.downloading;
  if (!d) return null;
  const pct = d.total ? Math.max(0, Math.min(100, Math.round(d.got / d.total * 100))) : 0;
  // All in, it still has to be checked and unpacked, which takes a while.
  return { pct, label: pct >= 100 ? 'Voice: unpacking' : 'Voice ' + pct + '%' };
}

// Everything the sheet shows for one step. info: { name, caps: { whisper,
// source, cli, hands, english, ptt, device, island, hideFromCapture,
// captureForcedOff, voice: { installed, downloading }, desktopApp }, qa }.
function card(step, info = {}) {
  const caps = info.caps || {}, name = String(info.name || '').trim();
  // The download's line shows only to someone who asked for it on the voice card.
  const base = { step, of: OF, place: place(step, caps), skip: step !== STEP.done, note: '', progress: caps.voiceAsked ? progressOf(caps.voice) : null };
  if (step === STEP.voice) return Object.assign(base, { kind: 'voice', title: 'How should I sound?', spoken: VOICE_SPOKEN, status: '' }, voiceView(caps.voice, caps.voicePick || voicePick(caps.voice)));
  if (step === STEP.hello) {
    // "That was me" only once something was really typed: the card can be drawn while the hello is still
    // running (a second start of the tour), and a hello that typed nothing must not claim it (a tester, 2026-11-15).
    const typed = caps.helloTyped === true;
    return Object.assign(base, { kind: 'hello', skip: false, title: "Hey, I'm Pip.", body: typed ? 'That was me. Wanna see what else I can do?' : 'I live on your screen. Wanna see what I can do?',
      spoken: typed ? HELLO_LINE : HELLO_UNTYPED_LINE, status: '', actions: HELLO_ACTIONS.slice() });
  }
  if (step === STEP.mic) return Object.assign(base, { kind: 'mic', title: 'Now, can I hear you?', body: 'Say anything out loud. If the bars move, your mic works.', spoken: 'Now, can I hear you? Say anything.', note: caps.english === false ? NOT_ENGLISH_LINE : '', device: caps.device || '', status: '', actions: continueActions(true) });
  if (step === STEP.key) {
    const typed = caps.whisper === false;
    return Object.assign(base, { kind: 'key', title: 'This is how you talk to me', keys: keycaps(caps.ptt, caps.mac),
      body: typed ? 'I cannot hear words on this computer yet, so type your name instead.' : caps.mac ? (caps.once ? 'Press the keys, say your name, press again.' : 'Hold the keys, say your name, let go.') + ' The first time, your Mac asks to let Just Click use the microphone.' : 'Hold the keys, say your name, let go. I listen the whole time you hold them.',
      spoken: typed ? 'Type your name and I will remember it.' : caps.once ? 'Press the keys, say your name, and press them again.' : caps.mac ? 'Hold the keys, say your name, and let go.' : 'Hold the keys, say your name, and let go.',
      chip: typed ? '' : 'My name is ...', status: typed ? '' : 'Waiting for you',
      // Typing is always offered (Pranav, 2026-11-11: "even if someone's mic works, give them the
      // option to type their name just in case it doesn't pick it up correctly"). A typed name
      // replaces a misheard one and moves on.
      // No button of its own: the card's Continue sends what is typed, so there is only one.
      input: { action: 'tour-name', placeholder: typed ? 'Your name' : 'Or type your name' }, actions: keyActions(caps, true) });
  }
  if (step === STEP.questions) {
    const typed = caps.whisper === false;
    return Object.assign(base, { kind: 'questions', title: 'Three quick questions', body: typed ? 'So what comes next is about you. Type to answer.' : caps.once ? 'So what comes next is about you. Press the keys to answer, and again to send.' : caps.mac ? 'So what comes next is about you. Hold the keys to answer, and let go to send.' : 'So what comes next is about you. Hold the keys to answer.', spoken: 'Three quick questions.',
      qa: qaRows(info.qa || QUESTIONS.map((q) => ({ q: q.q, a: '' })), 0), status: typed ? 'Type your answer.' : caps.once ? 'Press the keys to answer.' : 'Hold the keys to answer.',
      input: { action: 'tour-answer', placeholder: typed ? 'Your answer' : 'Or type your answer', label: 'Send' },
      actions: [{ id: 'tour-skip-questions', label: 'Skip these' }].concat(continueActions(true)) });
  }
  if (step === STEP.home) return Object.assign(base, { kind: 'home', title: 'Where should I live?', body: 'Tap one and watch me move.', spoken: 'Where should I live? Tap one and watch me move.', choices: homeChoices(caps.island), status: '', actions: continueActions(false) });
  if (step === STEP.sharing) return Object.assign(base, { kind: 'sharing', title: 'On a call or a recording', body: 'Off, people on your call see me too. On, I am invisible in screen shares and recordings, so only you see me.', spoken: 'On a call, I can stay out of the picture. Your choice.', toggle: sharingToggle(caps), note: caps.captureForcedOff ? 'Turned off for this session by its settings.' : '', status: '', actions: continueActions(false) });
  if (step === STEP.ai) {
    if (caps.freeSetup && (!caps.cli || caps.plan !== 'opencode')) return Object.assign(base, {
      kind: 'ai', title: 'Choose how I answer',
      body: (caps.cli ? PLANS[caps.plan].name + ' is available. ' : 'Use Claude Code or ChatGPT Codex with your plan. ') +
        'Want a free option with no account? I recommend OpenCode. ' + freeCopyLine(caps.freeCopy) + ' Free models change and have limits. Your questions and screenshots go to the provider you choose. ' + SETUP_NOTICE,
      spoken: 'I answer with your own AI plan. There is no key to paste.', status: '',
      actions: [
        ...(caps.cli ? [{ id: 'tour-test-ai', label: 'Test it' }] : []),
        { id: 'tour-free', label: 'Set up OpenCode' },
        { id: 'tour-pick-plan', label: 'Claude or ChatGPT' },
        { id: 'tour-next', label: caps.cli ? 'Continue' : 'Later', primary: !!caps.cli }
      ]
    });
    if (caps.cli) return Object.assign(base, { kind: 'ai', title: 'Your own plan answers', body: aiFoundBody(caps.plan), spoken: 'I answer with your own AI plan.', status: '', actions: [{ id: 'tour-test-ai', label: 'Test it' }, { id: 'tour-pick-plan', label: 'Other plans' }].concat(continueActions(false)) });
    return Object.assign(base, { kind: 'ai', title: 'Pick what I run on', body: AI_MISSING_BODY, spoken: 'I answer with your own AI plan. There is no key to paste.', status: '',
      actions: [{ id: 'tour-pick-plan', label: 'Choose a plan', primary: true }, { id: 'tour-test-ai', label: 'It is set up, check' }, { id: 'tour-next', label: 'Later' }] });
  }
  if (step === STEP.guide) {
    if (caps.source && caps.macTyped) return Object.assign(base, { kind: 'guide', title: 'I see what you see', body: 'Click me and type a question about the window behind this card.', spoken: 'Click me and type a question about the window behind this card.', chip: GUIDE_CHIP_ANY, status: '', actions: continueActions(true) });
    if (caps.source && caps.mac) return Object.assign(base, { kind: 'guide', title: 'I see what you see', body: caps.once ? 'Press the keys, ask me about the window behind this card, and press them again. Or click me and type.' : 'Hold the keys, ask me about the window behind this card, and let go. Or click me and type.', spoken: caps.once ? 'Press the keys and ask me about the window behind this card.' : 'Hold the keys and ask me about the window behind this card.', keys: keycaps(caps.ptt, caps.mac), chip: GUIDE_CHIP_ANY, status: '', actions: continueActions(true) });
    if (caps.source) return Object.assign(base, { kind: 'guide', title: 'I see what you see', body: 'Hold the keys and ask me about the window behind this card.', spoken: 'Hold the keys and ask me about the window behind this card.', keys: keycaps(caps.ptt, caps.mac), chip: GUIDE_CHIP_ANY, status: '', actions: continueActions(true) });
    return Object.assign(base, { kind: 'guide', title: 'I see what you see', body: 'I need a plan to answer with. I will show you on the dashboard.', spoken: 'I need a plan to answer with. I will show you on the dashboard.', status: '', actions: [{ id: 'tour-show', label: 'Show me', primary: true }] });
  }
  if (step === STEP.hands) {
    if (caps.hands) return Object.assign(base, { kind: 'hands', title: 'I can use the mouse too', body: 'Say yes on the card and I will open Notepad and type a short list while you watch. Press Esc to stop me at any time.', spoken: 'I can use the mouse too. Say yes on the card and watch.', status: '', actions: [] });
    return Object.assign(base, { kind: 'hands', title: 'I can use the mouse too', body: 'I cannot use the mouse on this Mac yet.', spoken: 'I cannot use the mouse on this Mac yet.', status: '', actions: continueActions(false) });
  }
  if (step === STEP.stop) return Object.assign(base, { kind: 'stop', title: 'Stop me any time', body: 'I am talking on purpose. Press Esc now, or the red Stop button beside me.', spoken: STOP_SPOKEN,
    ways: STOP_WAYS.map((w) => Object.assign({}, w)), status: 'Waiting for you', actions: continueActions(true) });
  if (step === STEP.dashboard) return Object.assign(base, { kind: 'dashboard', title: 'The dashboard', body: 'Everything I keep and every setting lives on the dashboard. Here it is, beside this card.', spoken: 'Last thing: the dashboard, where everything lives.', status: '', actions: continueActions(true) });
  const title = name ? "That's it, " + name + '.' : "That's it.";
  // Inside the desktop app the Knot's tour hands over to the desktop's own tour.
  const tries = firstWins(caps).map((w, i) => ({ id: 'tour-try-' + w.struggle, label: w.label, primary: i === 0 }));
  const actions = (caps.desktopApp ? [{ id: 'tour-desktop', label: 'Tour the desktop app' }] : []).concat(tries, [{ id: 'tour-finish', label: 'Just explore' }]);
  if (caps.macTyped) return Object.assign(base, { kind: 'done', title, ways: doneWays(caps), body: 'Click me any time, in any app, and type a question. Or pick one and I will do it right now.', spoken: title + ' Click me any time and ask. Or pick one, and I will do it now.', status: '', actions });
  if (caps.mac) return Object.assign(base, { kind: 'done', title, ways: doneWays(caps), body: caps.once ? 'Press the keys, ask, and press them again, in any app. Or pick one and I will do it right now.' : 'Hold the keys, ask, and let go, in any app. Or pick one and I will do it right now.', spoken: title + (caps.once ? ' Press' : ' Hold') + ' these keys any time and ask. Or pick one, and I will do it now.', status: '', actions });
  return Object.assign(base, { kind: 'done', title, body: 'Hold these keys any time, in any app, and ask. Or pick one and I will do it right now.', spoken: title + ' Hold these keys any time and ask. Or pick one, and I will do it now.', keys: keycaps(caps.ptt, caps.mac), status: '', actions });
}

// The Mac's permissions card (2026-12-01): the permissions Nus needs, asked and turned on during
// onboarding. The macOS switches the Companion needs, together right after the
// hello instead of one at a time in the middle of things. It sits on the microphone card's
// number, which the Mac skips, so the dots and "of 10" do not move. status: what macOS says for each
// ('granted', 'denied', 'not-determined' or 'unknown'); asked: the Allow buttons already pressed this
// run; last: the latest of them; grantedNow: switches turned on while this run was up; askedBefore: the screen was asked in an
// earlier run and is still off.
// macOS lets an app see the screen only after a restart, and when the screen switch goes on it offers
// that restart itself (Quit & Reopen), so the card leaves the restart to macOS: a Restart button only
// once the switch is seen on while this run is up (the person chose Later). A fresh install
// (2026-12-01): a Restart offered right after Allow, before the switch was on, went round in a loop.
// While a switch is still off after Allow, its button opens System Settings again. Still off after a
// restart, it says so and Try again starts it fresh (companion/index.js macScreenReset).
// The third row, Accessibility, is what lets Pip click and type, and read the front app's own words (ax.words). It is optional: the card says so, and
// Continue lights without it. A build with no click helper leaves the row out.
// Each row has the steps macOS makes a person take. They show on one row at a time: the one whose Allow
// was pressed last and is still off.
const PERMS = [
  { id: 'screen', label: 'Screen Recording', why: "So Pip can see the problem you're asking about.",
    steps: ['In the list that opened, find Just Click and turn its switch on.', 'Your Mac then shows a box. Press Quit & Reopen, and I come right back here.'] },
  { id: 'microphone', label: 'Microphone', why: 'So you can talk instead of type. Listens only when you press the talk keys.',
    steps: ['In the list that opened, find Just Click and turn its switch on.'] },
  { id: 'accessibility', label: 'Accessibility', why: 'Optional. So Pip can read the words in the app you ask about, and click and type when you say yes.', optional: true,
    steps: ['In the list that opened, find Just Click and turn its switch on. macOS may ask for your Mac password.', 'Come back here. This card says when it works.'] },
];
const PERMS_SPOKEN = 'Your Mac asks you to allow each of these. I only look when you ask me to.';
// Said before macOS shows its box, so the box is expected: on the screen's row from the start, aloud when
// Allow is pressed, and again once the switch is on and the box is up.
const PERMS_BOX_SOON = 'Heads up: your Mac will show a box. Press Quit & Reopen. I close for a moment and come right back.';
const PERMS_BOX_NOW = 'Press Quit & Reopen in the box your Mac shows. No box? Press Restart Just Click.';
const PERMS_BOX_SPOKEN = 'Turn on Just Click in the list. When your Mac shows a box, press Quit and Reopen. I will come right back.';
// The switch turned on by hand in System Settings, without Allow here: an older version's entry stays an
// older version's, so nothing on the card would change.
const PERMS_BY_HAND = 'Already switched it on in System Settings? That switch may belong to an older version. Press the button here.';
const PERMS_RESTARTING = 'Press Quit & Reopen now. If you do not see it, I restart by myself in a few seconds.';
const PERMS_UPDATED = 'This is a new version of me, and your Mac treats it as a new app. The switches can look on and still belong to the old version. Press Allow on each one here, and I sort that out.';
const PERMS_UPDATED_SPOKEN = 'I was updated, so your Mac needs you to allow these again.';
const PERMS_SCREEN_AGAIN = 'Still off after the restart. Try again: I clear the old switch so macOS asks fresh.';
function permsCard(info = {}) {
  const st = info.status || {}, asked = info.asked || {}, now = info.grantedNow || {}, before = info.askedBefore || {}, works = info.works || {};
  const list = PERMS.filter((p) => p.id !== 'accessibility' || (st.accessibility && st.accessibility !== 'unavailable'));
  const isOn = (p) => st[p.id] === 'granted';
  // The row to do next: the last one asked for and still off, else the first that is off.
  const doing = list.find((p) => p.id === info.last && asked[p.id] && !isOn(p)) || list.find((p) => !isOn(p) && !p.optional) || list.find((p) => !isOn(p));
  const rows = list.map((p) => {
    const on = isOn(p), next = !!doing && doing.id === p.id;
    let word = '', action = { id: 'tour-perm-' + p.id, label: 'Allow' };
    if (on && p.id === 'screen' && now.screen) { word = 'On. One restart to go'; action = { id: 'tour-perm-restart', label: 'Restart Just Click' }; }
    else if (on && p.id === 'microphone') {
      const m = works.microphone;
      word = m === 'heard' ? 'Works. I heard you.' : m === 'checking' ? 'Say something now.' : m === 'silent' ? 'Allowed, but I heard nothing. Check which microphone is picked in System Settings, Sound.'
        : m === 'failed' ? 'Allowed, but it did not open. Another app may be using it.' : 'Allowed';
      action = info.works && m !== 'heard' ? { id: 'tour-perm-hear', label: m === 'checking' ? 'Listening' : m ? 'Test again' : 'Test it', disabled: m === 'checking' } : null;
    }
    else if (on && works[p.id] === 'no') { word = 'On, but it does not work yet'; action = { id: 'tour-perm-restart', label: 'Restart Just Click' }; }
    else if (on) { word = works[p.id] === 'yes' ? 'Works' : 'Allowed'; action = null; }
    else if (asked[p.id]) action = { id: 'tour-perm-' + p.id, label: 'Open Settings' };
    else if (before[p.id]) { word = 'Still off'; action = { id: 'tour-perm-' + p.id, label: 'Try again' }; }
    else if (info.updated && !p.optional) word = 'Off for this version';
    if (action) action.primary = next || action.id === 'tour-perm-restart';
    const steps = !on && next && asked[p.id] ? p.steps : [];
    // The steps say it too, so the heads-up makes way for them.
    const box = p.id !== 'screen' ? '' : on ? (now.screen ? PERMS_BOX_NOW : '') : steps.length ? '' : PERMS_BOX_SOON;
    const hint = !on && next && !asked[p.id] && (info.updated || info.idle) ? PERMS_BY_HAND : '';
    return { id: p.id, label: p.label, why: p.why, box, hint, on, next, warn: on && ['no', 'silent', 'failed'].includes(works[p.id]), word, steps, action };
  });
  const count = rows.filter((r) => r.on).length, all = count === rows.length;
  const enough = list.every((p) => p.optional || isOn(p)), restartWanted = rows.some((r) => r.action && r.action.id === 'tour-perm-restart');
  const broken = rows.some((r) => r.on && works[r.id] === 'no');
  return { step: STEP.mic, of: OF, kind: 'perms', restartReady: enough && restartWanted, skip: !info.alone, note: '', progress: null,
    title: info.updated ? 'Allow the new version' : 'Let Pip see and hear',
    body: info.updated ? PERMS_UPDATED : 'macOS asks you to allow each one. You can turn any of them off later in System Settings.',
    spoken: info.updated ? PERMS_UPDATED_SPOKEN : PERMS_SPOKEN,
    rows,
    status: broken ? 'One restart should fix that.' : enough && restartWanted ? 'One restart and I can see your screen.' : all ? 'All set.'
      : !rows[0].on && before.screen && !asked.screen ? PERMS_SCREEN_AGAIN : count ? count + ' of ' + rows.length + ' allowed' : '',
    // A first run on a real Mac (2026-12-25): the switch was on, this run could not see it, and skipping was the only way on.
    actions: (asked.screen && !isOn(PERMS[0]) ? [{ id: 'tour-perm-restart', label: 'I turned it on. Restart', primary: false }] : [])
      .concat([{ id: 'tour-next', label: enough ? (info.alone ? 'Done' : 'Continue') : info.alone ? 'Not now' : 'Skip for now', primary: enough && !restartWanted }]) };
}

// The dictation card (0.1.37 test, half of installs): right after the talk key's
// card, kept on its step number so the dots and "of 10" do not move. The
// practice line goes into the person's own app (the Notepad the hello typed
// into, or any text box), never into a Nūs window.
const DICTATE_PRACTICE = 'This is my first note with Just Click.';
const DICTATE_DONE_LINE = 'That is dictation. Ctrl and Win type for you in any app, any time.';
const DICTATE_MISSED_LINE = 'Click into a text box first, like Notepad, then hold Ctrl and Win again.';
function dictateCard(info = {}) {
  const caps = info.caps || {};
  // Only a tour that started from the hello, which typed into Notepad, says "the Notepad I opened".
  const where = caps.helloTyped === true ? 'like the Notepad I opened' : 'like Notepad or a search box';
  return { step: STEP.key, of: OF, skip: true, note: '', progress: null, kind: 'dictate', title: 'I can type for you too', keys: ['Ctrl', 'Win'],
    body: 'Click into any text box, ' + where + '. Hold Ctrl and Win, say the line, let go. It types itself in. It runs on this computer and works offline.',
    spoken: 'I can type for you too. Hold Control and Windows, and say the line.',
    chip: 'Say: "' + DICTATE_PRACTICE + '"', status: 'Waiting for you', actions: continueActions(true) };
}

// The one line the tuck shows while a demo has the screen.
function stepWords(step, caps) { const p = place(step, caps); return p ? 'Step ' + p.n + ' of ' + p.of : ''; }
function tuckLine(step, text, caps) { return stepWords(step, caps) + '. ' + text; }

// Every spoken line of a whole run, for the length check and for warming the
// Knot's line cache so each card's line starts as the card does.
function spokenLines(caps) {
  const out = [];
  for (const s of order(caps)) out.push(card(s, { caps, name: 'Maya' }).spoken);
  if (!(caps && caps.mac)) out.push('Loud and clear.');
  out.push('Hi, Maya. That key works anywhere.');
  if (!(caps && caps.mac)) for (const q of QUESTIONS) out.push(q.q, q.ack);
  out.push('Thank you.', HOME_CHANGED_LINE, GUIDE_DEMO_LINE, HANDS_DONE_LINE, HANDS_UNSURE_LINE, 'Another time.', AI_OK_LINE, DASHBOARD_DONE_LINE);
  for (const s of DASHBOARD_STOPS) out.push(s.line);
  return out;
}
// The fixed lines worth keeping as files once made (the name line is not fixed).
// mac: the Mac's own cards (press, not hold; no Hands). Run 43780708564 made 37 Windows tour lines on a
// Mac that would never be said, about 25 s of every core.
function cachedLines(mac = process.platform === 'darwin') {
  const caps = Object.assign({ whisper: true, source: true, cli: false, hands: true, english: true, voice: { installed: true } }, mac ? { mac: true, macTyped: false, hands: false } : {});
  const lines = new Set(spokenLines(caps).filter((l) => !/Maya/.test(l)));
  lines.add(HELLO_LINE); lines.add(HELLO_UNTYPED_LINE);
  if (!mac) { lines.add(dictateCard({ caps }).spoken); lines.add(DICTATE_DONE_LINE); }
  const extras = mac ? [{ source: false }, { cli: true }, { macTyped: true, whisper: false }] : [{ source: false }, { cli: true }, { hands: false }, { whisper: false }];
  for (const extra of extras) { const c = Object.assign({}, caps, extra); for (const s of order(c)) lines.add(card(s, { caps: c }).spoken); }
  return [...lines].filter(Boolean);
}

module.exports = { aiFirst, HELLO_LINE, HELLO_UNTYPED_LINE, HELLO_ACTIONS, STEP, OF, QUESTIONS, HANDS_LINES, TRY_CHIPS, FIRST_WINS, firstWins, GUIDE_DEMO_LINE, guideChip, HANDS_CARD, HANDS_DONE_LINE, HANDS_UNSURE_LINE, NOT_ENGLISH_LINE, VOICE_SPOKEN, VOICE_SAMPLE_LINE: SAMPLE_LINE, VOICE_SAMPLE_MAC, VOICE_FAILED_LINE, VOICE_NO_ROOM_LINE, voiceMb, voiceFree, voiceFits, voicePick, voiceView, DASHBOARD_STOPS, DASHBOARD_DONE_LINE, DASHBOARD_TUCK, DASHBOARD_FAILED_LINE, HOME_CHANGED_LINE, AI_OK_LINE, readMs, lineCapMs,
  shouldShow, onFirstWindow, englishLocale, nameFrom, typedName, hearFor, UNSTICK_MS, stuck, unstuck, keycaps, skipStep, order, firstStep, nextStep, place, stepWords, keyActions, keyRecordCard, STOP_SPOKEN, STOP_DONE_LINE, STOP_WAYS, continueActions, qaRows, homeChoices, sharingToggle, progressOf, card, tuckLine, spokenLines, cachedLines,
  DICTATE_PRACTICE, DICTATE_DONE_LINE, DICTATE_MISSED_LINE, dictateCard, PERMS, PERMS_SPOKEN, PERMS_UPDATED_SPOKEN, PERMS_SCREEN_AGAIN, PERMS_BOX_SOON, PERMS_BOX_NOW, PERMS_BOX_SPOKEN, PERMS_BY_HAND, PERMS_RESTARTING, permsCard };
