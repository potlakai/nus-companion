'use strict';
// Nūs knows itself (0.1.42). One source of truth: a manual of the shipped features, every Settings switch and
// every key, plus a live snapshot of this install (the real talk key, since people rebind it, and the
// real switch states). Asks about Nūs are answered from it on this computer, with no model call, so
// they work on an empty balance. The same manual goes to the model for anything it cannot answer.
//
// A house test (companion/test/self-manual-0142.test.js) fails when a Settings switch, a feature or a
// key exists in the app and is missing here, so it cannot go stale.

// Every Settings control on the dashboard (companion/home/index.html), by its element id. section is
// the heading it sits under; key is the settings field it shows, when there is one; on says how the
// dashboard reads it (true: only true is on; 'notFalse': on unless false).
const SETTINGS = [
  { id: 'mic-select', generic: true, section: 'Voice', name: 'Microphone', words: 'microphone mic input headset', what: 'Which microphone the Knot listens with. Test shows a level.' },
  { id: 'open-mic', section: 'Voice', name: 'Open mic', key: 'openMic', on: true, words: 'open mic hands free', what: 'Press the talk key once to listen and again to stop, instead of holding it.' },
  { id: 'speak-replies-home', section: 'Voice', name: 'Speak replies', key: 'speakReplies', on: 'notFalse', words: 'speak replies read aloud voice answers talk back hear you', what: 'Answers are read aloud.' },
  { id: 'own-voice', section: 'Voice', name: "The Knot's own voice", words: 'own voice fable british windows voice', what: 'Fable, a voice that runs on this computer. Off, the Windows voice speaks.' },
  { id: 'speech-model', section: 'Voice', name: 'Larger speech model', words: 'speech model parakeet whisper hearing accuracy mishear', what: 'Parakeet, a larger speech model on this computer that hears more accurately. One download of about 465 MB.' },
  { id: 'dictation', section: 'Voice', name: 'Dictation', words: 'dictation dictate type what i say ctrl win', what: 'Hold Ctrl and Win in any text box, speak, let go, and your words are typed in.' },
  { id: 'draw-on-screen', section: 'Voice', name: 'Draw on the screen', key: 'drawOnScreen', on: 'notFalse', words: 'draw drawing circle underline marks red pen', what: 'When the Knot explains your screen it circles and underlines what it talks about.' },
  { id: 'sounds', generic: true, section: 'Voice', name: 'Sound cues', key: 'sounds', on: 'notFalse', words: 'sound cues sounds tones beep', what: 'Short quiet tones when it hears you, finishes, or hits an error.' },
  { id: 'focus-guard', section: 'Voice', name: 'Focus guard', key: 'focusGuard', on: true, words: 'focus guard reels tiktok feeds block', what: 'Closes feed tabs while a focus session you asked for is on ("keep me off Reels for 20 minutes").' },
  { id: 'hands', section: 'Voice', name: 'Hands', key: 'hands', on: true, words: 'hands click type for me do it for me mouse', what: 'Lets the Knot click and type for you. It asks before it clicks a button named send, buy or delete. Esc stops it.' },
  { id: 'tasks', section: 'Voice', name: 'Task list (beta)', key: 'tasks', on: true, words: 'task list tasks queue', what: 'Each Hands ask becomes a task you can see, pause and pick up again.' },
  { id: 'hide-from-capture', section: 'Privacy', name: 'Hidden from screen sharing', key: 'hideFromCapture', on: 'notFalse', words: 'hide screen share sharing recording zoom obs', what: 'Asks Windows to leave the Knot out of screen shares and recordings.' },
  { id: 'knot-island', section: 'Privacy', name: 'Island mode', key: 'knotIsland', on: true, words: 'island mode bar notch top', what: 'The Knot lives in a small bar at the top centre of the screen.' },
  { id: 'knot-move', generic: true, section: 'Privacy', name: 'Knot corner', words: 'corner move the knot position where the knot sits', what: 'Which corner of the screen the Knot sits in.' },
  { id: 'knot-display', generic: true, section: 'Privacy', name: 'Display', words: 'display monitor screen second screen', what: 'Which display the Knot is on.' },
  { id: 'persist-transcripts-home', generic: true, section: 'Privacy', name: 'Save transcripts', key: 'persistTranscripts', on: 'notFalse', words: 'transcripts save history', what: 'Keeps what was said in your history on this computer.' },
  { id: 'save-audio-home', generic: true, section: 'Privacy', name: 'Save session audio', key: 'saveAudio', on: true, words: 'save audio recordings', what: 'Keeps the audio of sessions on this computer. Off by default.' },
  { id: 'send-stats', generic: true, section: 'Privacy', name: 'Send anonymous usage stats', key: 'sendStats', on: 'notFalse', words: 'stats usage analytics telemetry privacy anonymous', what: 'Which features get used, on a random install id. Never what you say or type.' },
  { id: 'send-stats-intro', generic: true, section: 'Dashboard', name: 'Send anonymous usage stats (first-run card)', key: 'sendStats', on: 'notFalse', words: 'stats first run', what: 'The same switch as in Settings, Privacy, on the first-run card.' },
  { id: 'use-own-key', section: 'Keys', name: 'Use my own key or Claude Code', words: 'key keys key option api key own key gemini anthropic claude code publik brain', what: 'Off, publik answers with your publik account and no key is needed. On, your own key or Claude Code answers.' },
  { id: 'key-gemini-home', section: 'Keys', name: 'Gemini key', words: 'gemini key google ai studio', what: 'Paste a free Gemini key here (with "Use my own key or Claude Code" on).' },
  { id: 'key-anthropic-home', section: 'Keys', name: 'Anthropic key', words: 'anthropic key claude api', what: 'Paste an Anthropic key here (with "Use my own key or Claude Code" on).' },
  { id: 'key-nvidia-home', section: 'Keys', name: 'Nvidia key', words: 'nvidia key nemotron', what: 'Paste an Nvidia key here (with "Use my own key or Claude Code" on).' },
  { id: 'key-typesafe-home', section: 'Keys', name: 'TypeSafe key (optional)', words: 'typesafe key jev', what: 'Optional. Quick commands work without it.' },
  { id: 'ptt-input', section: 'Voice', name: 'Live talk key', words: 'talk key push to talk hotkey shortcut rebind change key ctrl alt', what: 'Type a new talk key and press Rebind. Ctrl+Alt held together is the default.' },
  { id: 'focus-feeds', section: 'Voice', name: 'Feed titles', words: 'feed titles feeds focus guard reels', what: 'The words in a tab title that mark a feed the focus guard closes.' },
  { id: 'retention-days', generic: true, section: 'Privacy', name: 'Keep history for', words: 'retention days history keep delete', what: 'How many days transcripts and history are kept on this computer.' },
  { id: 'memory-value', section: 'What Nūs knows about you', name: 'Add something Nūs should know (value)', words: 'memory remember fact', what: 'The fact itself, next to its kind.' },
  { id: 'memory-paste', section: 'What Nūs knows about you', name: 'Paste memory from another AI (text)', words: 'memory paste import', what: 'Paste what another AI remembers about you, then import it.' },
  { id: 'start-with-windows', generic: true, section: 'Messages from Nūs', name: 'Start with Windows', key: 'startWithWindows', on: true, words: 'start with windows startup boot autostart login', what: 'The Knot is ready each time your PC starts, quietly.' },
  { id: 'morning-greeting', section: 'Messages from Nūs', name: 'Greet me when I am back', key: 'morningGreeting', on: 'notFalse', words: 'greeting greet morning hello back', what: 'The first time you sit down each day, the Knot says hello and offers to pick up where you left off.' },
  { id: 'greeting-delay', generic: true, section: 'Messages from Nūs', name: 'When to greet', words: 'greeting delay when', what: 'Greet as soon as you are back, or after 2 or 3 minutes.' },
  { id: 'greeting-spoken', section: 'Messages from Nūs', name: 'Say the greeting out loud', key: 'greetingSpoken', on: 'notFalse', words: 'greeting out loud spoken', what: 'Off, the greeting is shown and not spoken.' },
  { id: 'channel-messages', generic: true, section: 'Messages from Nūs', name: 'New versions and short news', key: 'channelMessages', on: 'notFalse', words: 'news updates new version messages', what: 'Lets the Knot tell you about new versions, at most one a day.' },
  { id: 'list-on', section: 'Your day', name: 'Use my list', words: 'list to do todo my list', what: 'Your list on this computer: "add call the bank to my list", "show my list".' },
  { id: 'diary-on', section: 'Your day', name: 'Keep a diary of what I ask', words: 'diary history left off where did i leave off', what: 'On this computer only, so "where did I leave off" can answer. Never sent anywhere.' },
  { id: 'recall-watch', section: 'What Nūs knows about you', name: 'Import exports from Downloads by itself', words: 'import chatgpt claude export memory', what: 'When a ChatGPT, Claude, Google or Apple Notes export lands in Downloads, it is read in on this computer.' },
  { id: 'memory-key', section: 'What Nūs knows about you', name: 'Add something Nūs should know (kind)', words: 'memory remember name school major', what: 'Add a fact by hand: your name, school, major, a note.' },
  { id: 'memory-source', section: 'What Nūs knows about you', name: 'Paste memory from another AI (source)', words: 'memory paste chatgpt claude gemini', what: 'Paste what ChatGPT, Claude or Gemini remembers about you.' },
  { id: 'account-sync', section: 'Account', name: 'Sync my settings to my account', words: 'account sync sign in google', what: 'Optional: a few settings follow you to another computer. Never your keys, memory or notes.' },
  // 0.1.43, the speaking coach: the switches on My Nūs, My growth (wording from the page's own note).
  { id: 'g-on', section: 'My growth', name: 'Speaking practice', words: 'speaking practice coach coaching off on', what: 'Short speaking practice at good moments. Off: no offers and no practice; your history stays in My Nūs, My growth.' },
  { id: 'g-tips', section: 'My growth', name: 'Tips about what you can change', words: 'tips hints suggestions', what: 'At most one short line a day on a card that is already up. Off: no more tips.' },
  { id: 'g-show-changes', generic: true, section: 'My growth', name: 'Show changes', words: 'calendar changes filter', what: 'Adds small markers to the practice calendar for changes to length, how often, times and tone.' },
  { id: 'g-change-filter', generic: true, section: 'My growth', name: 'Changes filter', words: 'changes history filter', what: 'Shows all changes, the important ones, the small ones or the temporary ones.' },
];

// Every global key (companion/index.js registerShortcuts and the talk key). accel is the Electron
// accelerator the app registers, so the house test can match them.
const KEYS = [
  { id: 'talk', accel: 'ptt', name: 'Talk', what: 'Hold it, say what you want, let go. Change it in Settings, Voice, Live talk key.' },
  { id: 'dictate', accel: 'Control+Super', name: 'Dictation', what: 'Hold Ctrl and Win in a text box, speak, let go: your words are typed in (when Dictation is on).' },
  { id: 'show', accel: 'CommandOrControl+Shift+Space', name: 'Show or hide the Knot', what: 'Ctrl+Shift+Space shows or hides the Knot.' },
  { id: 'hide', accel: 'CommandOrControl+Shift+X', name: 'Hide at once', what: 'Ctrl+Shift+X stops listening and hides the Knot at once.' },
  { id: 'select', accel: 'CommandOrControl+Shift+T', name: 'Ask about what is under the cursor', what: 'Ctrl+Shift+T picks what is under the mouse to ask about.' },
  { id: 'stop', accel: 'Escape', name: 'Stop', what: 'Esc, or saying "stop", stops Hands or a walkthrough.' },
];

// The features, keyed by the stats FEATURES names (companion/src/stats.js) plus the ones with no stats
// name. One line each, in the words a person would use.
const FEATURES = [
  { id: 'guide', name: 'Show me where', what: 'Ask where something is or how to do it on your screen and the Knot points at it, step by step: "where is the save button".' },
  { id: 'page_read', name: 'Read and explain the screen', what: '"Summarize this page", "explain this error", "what does this say".' },
  { id: 'chat', name: 'Answers', what: 'Ask anything, like any assistant: "what is a pivot table".' },
  { id: 'reflex', name: 'Quick commands', what: 'Done at once, on this computer, for free: open an app, go to a site, search, play or pause, volume, lock the PC.' },
  { id: 'hands', name: 'Hands', what: 'Clicks and types for you: "open Notepad and write my list". Asks before it clicks a button named send, buy or delete; Esc stops it.' },
  { id: 'dictation', name: 'Dictation', what: 'Hold Ctrl and Win in any text box and speak: it types for you.' },
  { id: 'rewrite', name: 'Rewrite', what: 'Select text and say "make this friendlier" or "fix my grammar".' },
  { id: 'reminder', name: 'Reminders and timers', what: '"Remind me at 4 to call mom", "set a timer for 10 minutes", "what reminders do I have".' },
  { id: 'focus_guard', name: 'Focus guard', what: '"Keep me off Reels for 20 minutes": feed tabs close until the time is up.' },
  { id: 'memory', name: 'What Nūs remembers', what: '"Remember my dorm is Clark Hall". Change or forget it any time.' },
  { id: 'recall', name: 'Where you left off and your notes', what: '"Where did I leave off", "what did I do yesterday", "what is in my notes about the lab".' },
  { id: 'project', name: 'Projects', what: 'Keeps the tasks of one piece of work together so you can pick it up later.' },
  { id: 'plan', name: 'Your plan', what: 'With the Nūs desktop app: "what should I do next".' },
  { id: 'greeting', name: 'Hello', what: 'Say hello and the Knot says it back.' },
  { id: 'voice', name: 'Voice', what: 'Hold the talk key and speak; the Knot can answer out loud.' },
  { id: 'list', name: 'Your list', what: '"Add call the bank to my list", "show my list", "mark it done".' },
  { id: 'morning', name: 'Your morning', what: 'Say "set up my morning" once and the Knot opens your apps and sites when you sit down.' },
  { id: 'routine', name: 'Routines', what: '"Remember how I did that" saves steps you can run again: "do my study setup".' },
  { id: 'watch', name: 'Watches', what: '"Watch my Gmail for OA" and the Knot tells you when it shows up.' },
  { id: 'draw', name: 'Drawing', what: 'Ask about your screen and the Knot circles what it means. "Check my work" marks mistakes in red.' },
  // Round 2: a practice is a short conversation, and there can be several things to work on.
  // Only what this version does (not built, concept: Nūs noticing by itself what you work on,
  // cutting in while you are mid-sentence, other voices, scores).
  { id: 'coach', name: 'Speaking practice', what: 'Off until you set it up in My Nūs, My growth. Then say "practise speaking for 3 minutes" or "let\'s work on pitching today": Nūs sets a scene, asks, listens until you stop talking (or press Done talking), reacts and asks a follow-up, and at the end you get one thing that went well and one thing to try. The card shows each step and how many words it heard. You can work on more than one thing: "I also want to get better at storytelling", "switch my main focus to public speaking", "pause interview practice until Friday", "resume interviews", "stop working on interviews" (it asks first). "What should I practise today?" gives a suggestion and the reason. "Don\'t speak in practice" shows the lines without saying them; "hide what you heard in practice" hides the last few words.' },
  { id: 'feedback', name: 'Tell Pranav', what: '"Tell Pranav the voice is too slow" sends a note to the person who builds Nūs.' },
];

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9ū+\s]/g, ' ').replace(/\s+/g, ' ').trim();
// Electron accelerator -> what a person sees on the keys.
function prettyKey(accel) {
  return String(accel || '').split('+').map((k) => ({ commandorcontrol: 'Ctrl', control: 'Ctrl', ctrl: 'Ctrl', alt: 'Alt', shift: 'Shift', super: 'Win', meta: 'Win', space: 'Space', return: 'Enter' }[k.toLowerCase()] || k)).join('+');
}

// -> { topic, setting? } or null. Only asks about Nūs itself, named as you, Nūs or the Knot (or one of
// the asks this started from, which name nothing). "Where is the save button", "how does this
// work", "what version of python do I have", "keyboard shortcuts for Excel" are the guide's or the
// answer's, never this (independent review, 2026-12-01).
const NUS = '(?:you|u|nus|nūs|noos|the knot)';
const TOPICS = [
  ['capabilities', new RegExp('\\bwhat (?:can|else can|could|do) ' + NUS + ' (?:do|help (?:me )?with)\\b|\\bwhat are you(?: for| able to do)?[?.!]*$|\\bwhat (?:does|is) (?:nus|nūs|the knot)(?: do| for)?\\b|\\bwhat are your (?:features|skills|abilities|commands)\\b|\\bwhat can i (?:ask|say|do with) (?:you|u|nus|nūs)\\b|^\\s*what can it do[?.!]*$', 'i')],
  ['howto', new RegExp('\\bhow (?:do i|to|can i|should i) (?:use|start using|talk to) ' + NUS + '\\b|\\bi (?:don\'?t|dont|dint|didn\'?t|did not|do not|can\'?t) (?:really )?(?:under?stand|undertand|get|know|figure out) how (?:to use|it works)(?: (?:you|u|nus|nūs|the knot|it))?[?.!]*$|\\bhow do(?:es)? (?:nus|nūs|the knot|you) work\\b|\\bhelp me (?:use|get started with) ' + NUS + '\\b', 'i')],
  ['talk_trouble', /\b(?:ctrl ?\+? ?alt|control (?:and )?alt|talk key|push to talk)\b.{0,40}\b(?:not working|doesn'?t work|does not work|isn'?t working|is not working|broken|nothing happens|won'?t work|stopped working)\b|\bwhy (?:is|does)(?:n'?t)? (?:the )?(?:ctrl|control) ?(?:\+|and)? ?alt\b/i],
  ['hear_trouble', /\b(?:can'?t|cant|cannot|don'?t|dont|do not) (?:i )?hear (?:you|u)\b|\byou (?:can'?t|cant|cannot|don'?t|dont) hear me\b|\bwhy (?:can'?t|cant) (?:i hear you|you hear me)\b/i],
  ['version', /^\s*(?:what|which) version (?:is this|am i on|are you|of (?:nus|nūs)|is (?:nus|nūs))[?.!]*$|\bwhat version of (?:nus|nūs)\b|\bis (?:nus|nūs) up to date\b/i],
  ['hands_status', /\bis hands (?:on|off|enabled|turned on)\b|\bdo i have hands\b|\bhands (?:on or off|status)\b/i],
  ['brain', /\b(?:which|what) (?:ai|brain|model|llm) (?:are you|do you use|answers|is (?:nus|nūs) (?:on|using)|am i on)\b|\bwho answers (?:you|me|my asks)\b|\bhow many asks (?:do i have|are|have i got)(?: left)?\b|\bhow many asks left\b|\bmy (?:publik|nus|nūs) balance\b|\bam i on (?:publik|my own key)\b/i],
  ['keys', new RegExp('\\bwhich key (?:do i|to) (?:hold|press|use)(?: to talk| for (?:nus|nūs|you))?[?.!]*$|\\bwhat (?:are|is) (?:your|the knot\'?s|nus\'?s?|nūs\'?s?) (?:keys|shortcuts|hotkeys)\\b|\\bwhat keys? do i (?:press|hold)(?: to talk(?: to ' + NUS + ')?)?[?.!]*$|\\bhow do i (?:talk|speak) to ' + NUS + '\\b', 'i')],
  ['day', /\bwhat(?:'s|s| is) (?:on )?my day\b|\bwhat do i have (?:on )?today\b|\bmy day today\b|\bwhat(?:'s|s| is) my routine\b|\bwhat are my (?:watches|routines)\b/i],
];
const SETTING_ASK = /\b(?:setting|settings|switch|option|toggle|where (?:is|are|do i find|can i find|do i change|do i set)|how (?:do|can) i (?:change|set|rebind|pick)|is not there|isn'?t there|not there|can'?t find|cant find)\b/i;
const SETTING_NOUN = /\b(?:settings?|switch|options?|toggle|not there|can'?t find|cant find)\b/i;
// Turning something on or off is settingByVoice's job ("turn on the hands setting" flips it).
const TURN = /\b(?:turn|switch) (?:on|off)\b|\b(?:turn|switch) (?:it |the |my )?[a-z ]{1,30} (?:on|off)\b|\benable\b|\bdisable\b/i;
// A control in some other app or on the screen: never a Nūs setting.
const ELSEWHERE = /\b(?:button|menu|icon|tab|page|link)\b|\b(?:in|on|for|of) (?:the |my )?(?!(?:nus|nūs|knot|dashboard|settings|you)\b)(?:zoom|chrome|word|excel|windows|teams|discord|spotify|edge|firefox|outlook|gmail|canvas|youtube|[a-z]+ app)\b|\b(?:display|windows|start menu|bluetooth|wifi|system) settings?\b/i;
const NUS_WORD = /\b(?:nus|nūs|the knot|your|dashboard)\b/i;
const STOP_WORDS = new Set(['the', 'and', 'for', 'you', 'your', 'this', 'that', 'with', 'out', 'what', 'when', 'where', 'from', 'into', 'own', 'knot', 'nūs', 'nus', 'add', 'can']);
// The words that make an ask sound like one about a setting. They never count as naming one
// ("find me a cheaper option" was answered with the key setting, because
// "option" both made it a settings ask and matched that setting's own words).
const ASK_WORDS = new Set(['setting', 'settings', 'switch', 'option', 'options', 'toggle', 'change', 'set', 'find', 'pick', 'rebind']);
// own: how much of the score must come from words that name the setting itself.
function findSetting(text, min = 2, own = 0) {
  const t = norm(text);
  let best = null, bestScore = 0;
  for (const s of SETTINGS) {
    const words = norm(s.name + ' ' + s.words).split(' ').filter((w) => w.length >= 3 && !STOP_WORDS.has(w));
    // Naming words are the setting's own keywords. A word that only sits in a long label
    // ("Add something Nūs should know") names nothing.
    const keys = new Set(norm(s.words).split(' '));
    let score = 0, named = 0;
    for (const w of new Set(words)) if (new RegExp('\\b' + w + '\\b').test(t)) { const n = w.length >= 5 ? 2 : 1; score += n; if (keys.has(w) && !ASK_WORDS.has(w)) named += n; }
    if (norm(s.name).length >= 4 && t.includes(norm(s.name))) { score += 4; named += 4; }
    if (named >= own && score > bestScore) { best = s; bestScore = score; }
  }
  return bestScore >= min ? best : null;
}
// "Is hands on?" and the ways it is heard ("His hands on?", "hands on?", "hands on"), and a command
// that came out as a question ("Turn on Hands?"): answered with where the switch stands. It never
// flips it (voice-settings.js).
const STATUS_LEAD = '^\\s*(?:(?:hey|ok|okay|so|nus|nūs)[,\\s]+)*';
const STATUS_ASKS = [
  "(?:is|his|he'?s|are)\\s+(?:the |my |your )?(.{2,30}?)\\s+(?:(?:turned|switched) )?(?:back )?(?:on|off|enabled|disabled)[?.!\\s]*$",
  "(?:is|are)\\s+(hands?)\\s+working[?.!\\s]*$",
  '(?:turn|switch)\\s+(?:on|off)\\s+(?:the |my )?(.{2,30}?)\\s*\\?+\\s*$',
  '(?:turn|switch)\\s+(?:the |my )?(.{2,30}?)\\s+(?:on|off)\\s*\\?+\\s*$',
  '(?:enable|disable|start)\\s+(?:the |my )?(.{2,30}?)\\s*\\?+\\s*$',
  '(?:the |my )?(.{2,30}?)\\s+(?:on|off)\\s*\\?+\\s*$',
  '(?:the |my )?(hands(?: mode)?|focus guard|open mic(?: mode)?|stealth(?: mode)?)\\s+(?:on|off)[.!\\s]*$',
].map((r) => new RegExp(STATUS_LEAD + r, 'i'));
const STATUS_NAMES = [
  [/^hands?(?: mode)?$/, 'hands'], [/^(?:island(?: mode| bar)?|pill mode)$/, 'knot-island'], [/^task list$/, 'tasks'], [/^open mic(?: mode)?$/, 'open-mic'],
  [/^sound cues?$/, 'sounds'], [/^focus guard$/, 'focus-guard'], [/^stealth(?: mode)?$/, 'hide-from-capture'],
];
function statusAsk(t) {
  for (const re of STATUS_ASKS) {
    const m = re.exec(t);
    if (!m) continue;
    const what = String(m[1] || '').toLowerCase().replace(/\s+(?:setting|switch|option|feature)$/, '').trim();
    for (const [n, id] of STATUS_NAMES) if (n.test(what)) return id === 'hands' ? { topic: 'hands_status' } : { topic: 'setting', setting: SETTINGS.find((s) => s.id === id), status: true };
  }
  return null;
}
// "How do I change the key": the talk key, when that is the whole ask.
const KEY_ASK = /^\s*(?:(?:hey|ok|okay|so|nus|nūs)[,\s]+)*how (?:do|can) i (?:change|rebind|set|switch) (?:the|my|your) (?:talk(?:ing)? )?(?:keys?|hot ?keys?|shortcut)[?.!\s]*$/i;
function aboutAsk(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  // "What can I do on this page" is about the screen, not about Nūs.
  const onScreen = /\b(?:on|in|with) (?:this|the) (?:page|screen|site|window|app|document|file)\b|\bhere\b/i.test(t);
  for (const [topic, re] of TOPICS) if (re.test(t) && !(onScreen && (topic === 'capabilities' || topic === 'howto'))) return { topic };
  { const st = statusAsk(t); if (st && (st.topic !== 'setting' || st.setting)) return st; }
  if (KEY_ASK.test(t)) return { topic: 'setting', setting: SETTINGS.find((s) => s.id === 'ptt-input') };
  if (SETTING_ASK.test(t) && !TURN.test(t) && !ELSEWHERE.test(t)) {
    // The ask has to name the setting. A settings word in it ("the key option is not there") needs
    // one naming word beside it; "where is", "how do I change" need two ("the talk key").
    const s = findSetting(t, 2, SETTING_NOUN.test(t) ? 1 : 2);
    // A setting that is Nūs's own by name (Hands, Island mode, the talk key ...) or asked about with
    // Nūs words around it; a generic one (Microphone, Display, Start with Windows) needs the Nūs words.
    if (s && (!s.generic || NUS_WORD.test(t))) return { topic: 'setting', setting: s };
  }
  return null;
}

function onOf(s, settings) {
  if (!s.key || !settings) return null;
  const v = settings[s.key];
  return s.on === 'notFalse' ? v !== false : v === true;
}
const yesNo = (b) => (b ? 'on' : 'off');

// state: the live snapshot the host builds (companion/index.js selfState).
function answer(ask, state = {}) {
  const st = state || {};
  const talk = prettyKey(st.talkKey || 'Control+Alt');
  const settings = st.settings || {};
  switch (ask && ask.topic) {
    case 'capabilities': return {
      text: ['Here is what I do:',
        '- Show you where things are on your screen: hold ' + talk + ' and ask "where is the save button".',
        '- Read and explain your screen, or answer anything: "summarize this page".',
        '- Quick commands, at once and free: open an app, go to a site, search, volume, lock the PC.',
        st.hands ? '- Click and type for you (Hands): "open Notepad and write my list". Esc stops me.' : '- Click and type for you with Hands, once you turn it on in Settings, Voice, Hands.',
        '- Type what you say, when Dictation is on: hold Ctrl and Win in a text box.',
        '- Your list, reminders and timers, your morning set-up, and "where did I leave off".'].join('\n'),
      speak: 'I can point to things on your screen, explain it, answer questions, run quick commands, ' + (st.hands ? 'click and type for you, ' : '') + 'and keep your list and reminders. Hold ' + talk + ' and ask.',
      section: null };
    case 'howto': return {
      text: 'Hold ' + talk + ', say what you want, and let go. Try "where is the save button", "open Spotify" or "summarize this page".\n' +
        (st.openMic ? 'Open mic is on: press ' + talk + ' once to start and again to stop.\n' : '') +
        'You can also type: Ctrl+Shift+Space shows me, then type in my box. Everything else is on the dashboard: the tray icon, Open dashboard.',
      speak: 'Hold ' + talk + ', say what you want, and let go. For example: where is the save button.', section: null };
    case 'talk_trouble': return {
      text: 'Your talk key is ' + talk + '. Hold both keys together, speak while holding, then let go.' +
        (st.openMic ? ' Open mic is on, so press once to start and again to stop.' : '') +
        '\nIf nothing happens, another app may use those keys: pick another in Settings, Voice, Live talk key. Check the Microphone there too: Test shows a level when it hears you.',
      speak: 'Your talk key is ' + talk + '. Hold both keys, speak, then let go. You can change it in Settings, Voice.', section: 'voice' };
    case 'hear_trouble': return {
      text: 'For you to hear me: Speak replies is ' + yesNo(settings.speakReplies !== false) + ' (Settings, Voice), and check your volume.' +
        '\nFor me to hear you: hold ' + talk + ' while you speak. The microphone is ' + (st.mic || 'the Windows default') + '; pick another in Settings, Voice, Microphone, and press Test to see a level.' +
        ' If I mishear you, the Larger speech model there hears more accurately.',
      speak: 'Check Speak replies and the microphone in Settings, Voice. Hold ' + talk + ' while you talk.', section: 'voice' };
    case 'version': return { text: 'This is Nūs ' + (st.version || 'Companion') + '.' + (st.update ? ' A newer version, ' + st.update + ', is ready: the dashboard offers it.' : ''), speak: 'This is Nūs ' + (st.version || '') + '.', section: null };
    case 'hands_status': return {
      text: st.hands ? 'Hands is on: I can click and type for you. I ask before I click a button named send, buy or delete, and Esc or "stop" stops me. The switch is in Settings, Voice, Hands, or say "turn off Hands".' : 'Hands is off. Turn it on in Settings, Voice, Hands, or say "turn on Hands".',
      speak: 'Hands is ' + yesNo(st.hands) + '.', section: 'voice' };
    case 'brain': {
      const who = st.brain === 'publik' ? 'your publik account (no key needed)' : st.brain === 'claude_code' ? 'Claude Code on this computer' : st.brain === 'own_key' ? 'your own ' + (st.provider || '') + ' key' : 'nothing yet: no AI is set up';
      const left = st.asksLeft != null ? ' You have ' + (st.asksLeft || 'no asks') + ' left on it.' : st.brain === 'publik' ? ' I could not read the balance just now.' : '';
      return { text: 'Answers come from ' + who + '.' + left + ' Quick commands, dictation and reminders need no AI. Change who answers in Settings, Keys.', speak: 'Answers come from ' + who + '.', section: 'keys' };
    }
    case 'keys': return {
      text: KEYS.map((k) => '- ' + (k.id === 'talk' ? talk + ': ' + k.what : k.what)).join('\n'),
      speak: 'Hold ' + talk + ' to talk. Ctrl and Win to dictate, when Dictation is on. Esc stops me.', section: 'voice' };
    case 'day': {
      const lines = [];
      if (st.listCount != null) lines.push(st.listCount ? st.listCount + ' thing' + (st.listCount === 1 ? '' : 's') + ' on your list.' : 'Your list is empty.');
      if (st.nextReminder) lines.push('Next reminder: ' + st.nextReminder + '.');
      if (st.morning != null) lines.push(st.morning ? 'Your morning set-up is saved.' : 'No morning set-up yet: say "set up my morning".');
      if (st.routines) lines.push(st.routines + ' saved routine' + (st.routines === 1 ? '' : 's') + '.');
      if (st.watches) lines.push(st.watches + ' watch' + (st.watches === 1 ? '' : 'es') + ' running.');
      if (st.leftOff) lines.push(st.leftOff);
      return { text: lines.length ? lines.join('\n') : 'Nothing kept for today yet. Say "add ... to my list" or "remind me at 4 to ...".', speak: lines.slice(0, 2).join(' ') || 'Nothing kept for today yet.', section: null };
    }
    case 'setting': {
      const s = ask.setting;
      // Speaking practice is switched off from Nūs's side on this version: say that, and nothing else about it.
      if (st.coachOff && s && s.section === 'My growth') return { text: 'Speaking practice is switched off for now.', speak: 'Speaking practice is switched off for now.', section: null };
      const on = onOf(s, settings);
      return { text: s.name + ' is in Settings, ' + s.section + ', on the dashboard' + (on == null ? '.' : ', and it is ' + yesNo(on) + '.') + ' ' + s.what + (ask.status ? ' To switch it, say "turn on ' + s.name.toLowerCase() + '" or "turn off ' + s.name.toLowerCase() + '".' : ''), speak: ask.status && on != null ? s.name + ' is ' + yesNo(on) + '.' : s.name + ' is in Settings, ' + s.section + '.', section: s.section.toLowerCase() };
    }
    default: return null;
  }
}

// The manual as text for the model, so its answers about Nūs come from the same source.
function manualText(state = {}) {
  const talk = prettyKey(state.talkKey || 'Control+Alt');
  return 'NŪS MANUAL (answer questions about Nūs from this, never from the screenshot): ' +
    'Features: ' + FEATURES.filter((f) => !(state.coachOff && f.id === 'coach')).map((f) => f.name + ': ' + f.what).join(' ') + ' ' +
    'Keys: ' + KEYS.map((k) => (k.id === 'talk' ? 'Talk key ' + talk + ': ' + k.what : k.what)).join(' ') + ' ' +
    'Settings (on the dashboard, Settings): ' + SETTINGS.filter((s) => !(state.coachOff && s.section === 'My growth')).map((s) => s.section + ', ' + s.name + ': ' + s.what).join(' ') + ' ' +
    'This install: version ' + (state.version || 'unknown') + ', Hands ' + yesNo(state.hands) + ', answers from ' + (state.brain || 'unknown') + '.';
}

module.exports = { SETTINGS, KEYS, FEATURES, aboutAsk, answer, manualText, prettyKey, findSetting };
