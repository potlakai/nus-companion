// The keys that call Pip: reading them off the keyboard and checking them. One file for the
// overlay (the intro's "Use other keys"), the dashboard (Settings) and the main process.
//
// Why a Mac checks more: Pip's keys work in every app, so a pair that already means something
// takes it away everywhere. Command+C as a talk key would end copying. What would stop somebody
// working is refused; what only gets in the way (Option+Left Arrow moves back a word) is the
// person's own choice, with a word about it.
(function (root) {
  const MOD_NAMES = { control: 'Control', ctrl: 'Control', alt: 'Alt', option: 'Alt', shift: 'Shift', command: 'CommandOrControl', cmd: 'CommandOrControl', meta: 'CommandOrControl', commandorcontrol: 'CommandOrControl', cmdorctrl: 'CommandOrControl' };
  const ORDER = ['CommandOrControl', 'Control', 'Alt', 'Shift'];

  // Keys that are more than one character, as Electron spells them, by where they sit (event.code).
  const CODES = {
    Space: 'Space', Enter: 'Return', Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete',
    ArrowLeft: 'Left', ArrowRight: 'Right', ArrowUp: 'Up', ArrowDown: 'Down', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
    Backquote: '`', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
    NumpadDecimal: 'numdec', NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult', NumpadDivide: 'numdiv',
  };
  for (let i = 0; i <= 9; i++) CODES['Numpad' + i] = 'num' + i;
  const SPELLED = {};
  for (const k of Object.values(CODES)) SPELLED[k.toLowerCase()] = k;
  // How a person reads them.
  const SHOWN = { Left: 'Left Arrow', Right: 'Right Arrow', Up: 'Up Arrow', Down: 'Down Arrow', PageUp: 'Page Up', PageDown: 'Page Down', numdec: 'Keypad .', numadd: 'Keypad +', numsub: 'Keypad -', nummult: 'Keypad *', numdiv: 'Keypad /' };
  for (let i = 0; i <= 9; i++) SHOWN['num' + i] = 'Keypad ' + i;
  const shown = (key, mac) => (mac && key === 'Backspace' ? 'Delete' : mac && key === 'Delete' ? 'Forward Delete' : SHOWN[key] || key);

  // 'Option + shift+space' -> 'Alt+Shift+Space'. One order, so two spellings of the same keys are equal.
  function normalize(accelerator) {
    const mods = new Set(), keys = [];
    for (const part of String(accelerator || '').split('+').map((p) => p.trim()).filter(Boolean)) {
      const mod = MOD_NAMES[part.toLowerCase()];
      if (mod) mods.add(mod);
      else keys.push(SPELLED[part.toLowerCase()] || (part.length === 1 || /^f\d+$/i.test(part) ? part.toUpperCase() : part));
    }
    return ORDER.filter((m) => mods.has(m)).concat(keys).join('+');
  }

  // A key press -> { accelerator }, { waiting: true } while only modifiers are down, or { error }.
  // The key is read by its place (event.code): with Option held a Mac types another letter.
  function fromEvent(e, mac) {
    const mods = [];
    if (mac ? e.metaKey : e.ctrlKey) mods.push('CommandOrControl');
    if (mac && e.ctrlKey) mods.push('Control');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    const code = String(e.code || '');
    if (/^(?:Control|Alt|Shift|Meta|OS)(?:Left|Right)?$/.test(code) || ['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) return { waiting: true };
    const m = /^(?:Key([A-Z])|Digit([0-9])|(F(?:[1-9]|1[0-9]|2[0-4])))$/.exec(code);
    // Windows keeps its shorter list (companion/index.js setPttShortcut).
    const key = m ? m[1] || m[2] || m[3] : mac || code === 'Space' ? CODES[code] : '';
    if (!key) return { error: mac ? 'Pip cannot use that key. Try another.' : 'End with a letter, a number, Space or a function key.' };
    return { accelerator: normalize(mods.concat(key).join('+')) };
  }

  // Apple's own (support.apple.com/102650), taken by Pip in every app if they were allowed.
  const MAC_TAKEN = {
    'CommandOrControl+Space': 'Spotlight', 'CommandOrControl+Tab': 'switching apps', 'CommandOrControl+Shift+Tab': 'switching apps', 'CommandOrControl+`': 'switching windows',
    'CommandOrControl+C': 'copying', 'CommandOrControl+V': 'pasting', 'CommandOrControl+X': 'cutting', 'CommandOrControl+Z': 'Undo', 'CommandOrControl+A': 'selecting everything',
    'CommandOrControl+S': 'saving', 'CommandOrControl+Q': 'quitting apps', 'CommandOrControl+W': 'closing windows',
    'CommandOrControl+Alt+Space': 'Finder search',
    'CommandOrControl+Control+Space': 'the emoji picker',
    'CommandOrControl+Shift+Space': 'Siri on newer Macs',
    'CommandOrControl+Shift+3': 'screenshots', 'CommandOrControl+Shift+4': 'screenshots', 'CommandOrControl+Shift+5': 'screenshots',
    'CommandOrControl+Alt+Shift+Q': 'logging out', 'CommandOrControl+Shift+Q': 'logging out', 'CommandOrControl+Control+Q': 'locking the screen',
    'CommandOrControl+Alt+D': 'hiding the Dock', 'CommandOrControl+Control+F': 'full screen',
    'CommandOrControl+Shift+T': 'reopening a closed tab', 'CommandOrControl+Shift+Z': 'Redo', 'CommandOrControl+Alt+Shift+V': 'pasting plain text', 'CommandOrControl+Shift+V': 'pasting plain text',
  };
  // Allowed, with a word about who it gets in the way of.
  const DESKTOPS = 'Macs use these keys for Mission Control. If Pip does not hear them, turn that off in System Settings, Keyboard, Keyboard Shortcuts.';
  const MAC_WARN = {
    'Alt+Shift+Space': 'Gemini uses these keys too, to open its chat.',
    'Alt+Space': 'Gemini and ChatGPT use these keys too, to open their chats.',
    'Control+Alt+Space': 'Macs also use these keys to switch keyboard language, and VoiceOver uses them to click.',
    'Control+Space': 'Macs also use these keys to switch keyboard language.',
    'Alt+Left': instead('move the cursor back a word'), 'Alt+Right': instead('move the cursor on a word'),
    'Alt+Up': instead('move the cursor up a paragraph'), 'Alt+Down': instead('move the cursor down a paragraph'),
    'Alt+Shift+Left': instead('select the word before'), 'Alt+Shift+Right': instead('select the next word'),
    'Alt+Backspace': instead('delete a whole word'),
    'CommandOrControl+Left': instead('move the cursor to the start of the line'), 'CommandOrControl+Right': instead('move the cursor to the end of the line'),
    'CommandOrControl+Up': instead('jump to the top'), 'CommandOrControl+Down': instead('jump to the bottom'),
    'CommandOrControl+Backspace': instead('delete a line, or move a file to the Trash'),
    'Control+Left': DESKTOPS, 'Control+Right': DESKTOPS, 'Control+Up': DESKTOPS, 'Control+Down': DESKTOPS,
  };
  function instead(does) { return 'These keys also ' + does + '. While Just Click is on, they call Pip instead.'; }
  // One key alone: only one nobody needs for writing or moving about.
  const ALONE = /^(?:F\d+|Home|End|PageUp|PageDown|`|\\|num.+)$/;
  const TYPED = /^(?:.|Space|num.+)$/;
  const FKEY = /^F\d+$/;

  // The clash of a kind of keys, when the exact ones are not listed above.
  function warnFor(accel, mods, key) {
    if (MAC_WARN[accel]) return MAC_WARN[accel];
    if (FKEY.test(key)) return mods.length ? '' : 'On a MacBook you may have to hold the fn key as well.';
    if (!mods.length) return (TYPED.test(key) ? 'You cannot type ' : 'You cannot use ') + shown(key, true) + ' in other apps while Just Click is on.';
    if (mods.join() === 'Shift') return instead('select text');
    if (mods.length > 1 && mods.join() !== 'Alt,Shift') return '';
    if (mods[0] === 'Alt' && TYPED.test(key)) return instead('type a symbol or an accent');
    if (mods[0] === 'CommandOrControl') return 'Many apps use Command with one key for something of their own. While Just Click is on, these call Pip instead.';
    if (mods[0] === 'Control' && TYPED.test(key)) return 'Terminal and some other apps use Control with one key. While Just Click is on, these call Pip instead.';
    return '';
  }

  // { ok, error?, warn? }. Windows has its own rules in companion/index.js, so only a Mac is checked here.
  function check(accelerator, mac) {
    if (!mac) return { ok: true };
    const accel = normalize(accelerator), parts = accel.split('+'), key = parts[parts.length - 1];
    const mods = parts.slice(0, -1);
    if (!key || ORDER.includes(key)) return { ok: false, error: 'Add one more key to those, like Space or an arrow.' };
    if (!mods.every((m) => ORDER.includes(m)) || !(SPELLED[key.toLowerCase()] || /^(?:[A-Z0-9]|F(?:[1-9]|1[0-9]|2[0-4]))$/.test(key))) return { ok: false, error: 'Pip cannot use those keys. Try others.' };
    if (!mods.length && !ALONE.test(key)) return { ok: false, error: 'You need ' + shown(key, true) + ' in every app. Hold Control, Option or Command with it, or use a function key alone.' };
    if (mods.join() === 'Shift' && (TYPED.test(key) || /^(?:Return|Tab|Backspace|Delete)$/.test(key))) return { ok: false, error: 'You need those for writing. Add Control, Option or Command.' };
    if (MAC_TAKEN[accel]) return { ok: false, error: 'Your Mac already uses those for ' + MAC_TAKEN[accel] + '. Try others.' };
    const warn = warnFor(accel, mods, key);
    return warn ? { ok: true, warn } : { ok: true };
  }

  // 'Alt+Left' -> ['Option', 'Left Arrow'].
  function names(accelerator, mac) {
    return String(accelerator || '').split('+').map((p) => p.trim()).filter(Boolean)
      .map((p) => (p === 'CommandOrControl' ? (mac ? 'Command' : 'Ctrl') : p === 'Control' ? (mac ? 'Control' : 'Ctrl') : p === 'Alt' && mac ? 'Option' : shown(p, mac)));
  }
  // 'Alt+Shift+Space' -> 'Option, Shift and Space', for a sentence.
  function words(accelerator, mac) {
    const n = names(accelerator, mac);
    return n.length < 2 ? n.join('') : n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
  }
  // One key alone: nothing tells the app when it comes up again, so it is always press once, press again.
  function alone(accelerator) { return !!accelerator && !normalize(accelerator).includes('+'); }

  const api = { normalize, fromEvent, check, names, words, alone };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.NusTalkKey = api;
})(typeof window !== 'undefined' ? window : globalThis);
