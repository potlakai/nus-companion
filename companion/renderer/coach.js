// Speaking practice on the Knot (Companion 0.1.43, coach-0143 INTERFACES section 6).
//
// The Knot side only: it draws what the coach:* messages say and sends back what
// the person pressed on coach:act. It decides nothing about offers, sessions or
// memory; main does. Its own card (#coach-card), never the guide bubble, and never
// a guide:* channel. Nothing is drawn until a coach:* message arrives.
//
// Everything a message carries goes in through textContent, never as markup: a
// prompt or a feedback line can quote the person's own words.
//
// The view logic is plain functions so the tests run it in Node (coach-knot-*.test.js).
(function (root) {
  'use strict';

  const LENGTHS = [1, 3, 5, 10];
  const OFFER_TIMEOUT_MS = 45000;      // untouched this long: main records it as ignored
  const UNDO_MS = 60000;               // the changed card keeps Undo up for a minute
  const SAY_MS = 9000;                 // a one-line card folds itself
  const GOAL_MAX = 200;

  const CUSTOMIZE = 'What can I change?';
  const ASK_LIST = 'What can I ask you?';
  const TRADE_TAB = "this tab will close; I'll open the site's home page after.";
  // The data text, word for word the same as on My growth.
  const SETUP_DATA_TEXT = 'Your voice is turned into text on this computer and the sound is not saved. The text of each round, with what you said you want to work on, goes to the AI service your Nūs uses (the built-in one, or your own key) for feedback; what they keep follows their rules, not ours. Nūs keeps your numbers, the feedback and one short quote from you, on this computer only. You can see and delete all of it in My Nūs.';
  const SETUP_QUESTION = 'What do you want to get better at?';
  const SETUP_DEFAULTS = ['3 minutes a practice, start to finish', 'At most 2 offers a day', 'You can change any of this later'];
  // The objective kinds (INTERFACES-V2 section 3) and their labels; `custom` is the person's own words.
  const OBJ_KINDS = ['pitching', 'storytelling', 'public_speaking', 'interviews', 'conversation', 'ideas', 'professional', 'on_your_feet', 'custom'];
  const KIND_LABELS = { pitching: 'Pitching', storytelling: 'Storytelling', public_speaking: 'Public speaking', interviews: 'Interviews', conversation: 'Everyday conversation', ideas: 'Explaining ideas', professional: 'Work conversations', on_your_feet: 'Thinking on your feet' };
  const OBJ_MAX = 8;
  // The "Not really" chips: fixed words, the same list as the growth file's `why`.
  const CHIPS = [
    { id: 'generic', label: 'Too generic' },
    { id: 'timing', label: 'Bad timing' },
    { id: 'relevance', label: 'Not relevant' },
    { id: 'misheard', label: 'Misheard me' },
    { id: 'technical', label: 'Technical problem' },
    { id: 'other', label: 'Something else' },
  ];
  const KINDS = ['setup', 'pick', 'invite', 'confirm', 'changed', 'criticism', 'list', 'say'];
  // coach:session version 2 (INTERFACES-V2 section 6); `prompt` is the version 1 opening.
  const PHASES = ['intro', 'listening', 'processing', 'thinking', 'replying', 'feedback', 'ended', 'error', 'prompt'];
  // One word for each state. "Hearing you" is worked out here from the mic level, not sent.
  const PHASE_WORDS = { intro: 'Setting the scene', listening: 'Your turn', hearing: 'Hearing you', processing: 'Writing down what you said', thinking: 'Thinking', replying: 'Nūs is speaking', feedback: 'Feedback', error: 'Something went wrong' };
  const HEAR_AT = 0.12;                // the mic level (0 to 1, as the Knot's body gets it) that counts as sound
  const HEAR_HOLD_MS = 900;            // "Hearing you" stays this long after the last sound
  const RETRY_CODES = ['quiet', 'no_sound', 'mic', 'stt', 'reply'];   // an error a new turn can fix
  const NO_AI_LINE = 'No AI reply that time';
  const SAY_LIMIT_MS = 60000;          // a coach:say never waits longer than this for its "said"
  const MENU = [
    { id: 'coach-ask-list', label: ASK_LIST, action: 'ask_list' },
    { id: 'coach-practice', label: 'Speaking practice', action: 'start' },
  ];

  const str = (v, max) => (v == null ? '' : String(v)).slice(0, max || 600);
  const isLength = (m) => LENGTHS.includes(Number(m));

  // ---- words ---------------------------------------------------------------

  function minutesLabel(m) { const n = Number(m); return n === 1 ? '1 minute' : n + ' minutes'; }
  function lengthLine(m) { return isLength(m) ? minutesLabel(m) + ', start to finish' : ''; }

  // Time left as words, never a clock: "2 minutes left", "40 seconds left".
  function leftWords(endsAt, now, paused) {
    if (paused) return 'Paused';
    const end = Number(endsAt), at = Number(now);
    if (!Number.isFinite(end) || !Number.isFinite(at)) return '';
    const s = Math.ceil((end - at) / 1000);
    if (s <= 0) return 'Time is up';
    if (s < 10) return 'A few seconds left';
    if (s < 60) return Math.min(50, Math.max(10, Math.round(s / 10) * 10)) + ' seconds left';
    const m = Math.round(s / 60);
    return m === 1 ? '1 minute left' : m + ' minutes left';
  }
  function practisingWords(left) { return left ? 'Practising, ' + left.charAt(0).toLowerCase() + left.slice(1) : 'Practising'; }

  function joinNames(list) {
    const names = (Array.isArray(list) ? list : list ? [list] : []).map((n) => str(n, 40).trim()).filter(Boolean);
    if (!names.length) return 'your feeds';
    if (names.length === 1) return names[0];
    return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
  }
  // The trade, in one plain sentence: which feeds, for how long, and the tab.
  function tradeLine(trade) {
    if (!trade || typeof trade !== 'object') return null;
    const m = Number(trade.minutes);
    const how = Number.isFinite(m) && m > 0 ? ' for ' + minutesLabel(Math.round(m)) : '';
    const head = 'Start keeps ' + joinNames(trade.feeds) + ' closed' + how;
    return trade.closesTab === false ? head + '.' : head + ': ' + TRADE_TAB;
  }

  function tipView(tip) {
    if (!tip || typeof tip !== 'object' || !tip.line) return null;
    return { capId: str(tip.capId, 80), line: str(tip.line, 240), examples: (Array.isArray(tip.examples) ? tip.examples : []).slice(0, 3).map((e) => str(e, 80)).filter(Boolean) };
  }

  // ---- objectives ------------------------------------------------------------

  // [{ id, label }] from a message: each id once, at most eight.
  function objectiveList(list) {
    const seen = new Set();
    return (Array.isArray(list) ? list : []).filter((o) => o && o.id != null && o.label)
      .map((o) => ({ id: str(o.id, 80), label: str(o.label, 80) }))
      .filter((o) => (seen.has(o.id) ? false : seen.add(o.id)))
      .slice(0, OBJ_MAX);
  }
  // The one being practised: the person's pick if it is in the list, else the one main named, else the first.
  function chooseObjective(list, named, picked) {
    if (picked != null && list.some((x) => x.id === String(picked))) return list.find((x) => x.id === String(picked));
    if (named != null && list.some((x) => x.id === String(named))) return list.find((x) => x.id === String(named));
    return list[0] || null;
  }
  function objectiveChoices(list, chosen) { return list.length > 1 ? list.map((x) => ({ id: x.id, label: x.label, picked: !!chosen && x.id === chosen.id })) : []; }

  // The length row from a message: the four lengths (or the ones it names, in order,
  // once each), the usual one, and the person's pick if it is in the row.
  function lengthChoice(m, pick) {
    const lengths = (Array.isArray(m.lengths) ? m.lengths.map(Number).filter(isLength) : []).filter((v, i, a) => a.indexOf(v) === i);
    const row = lengths.length ? lengths.sort((a, b) => a - b) : LENGTHS.slice();
    const usual = isLength(m.minutes) && row.includes(Number(m.minutes)) ? Number(m.minutes) : (row.includes(3) ? 3 : row[0]);
    const picked = isLength(pick) && row.includes(Number(pick)) ? Number(pick) : usual;
    return { row, usual, picked };
  }

  // ---- the offer -------------------------------------------------------------

  // fits: false when the length row will not sit cleanly in the card; then the
  // fallback buttons "Start 3 min", "1 min", "Later", "Not today".
  // objective: the person's switch, if any (opts.objective, an id).
  function offerView(msg, opts) {
    const o = opts || {};
    const m = msg || {};
    const named = m.objective && m.objective.id != null ? { id: str(m.objective.id, 80), label: str(m.objective.label, 80) } : null;
    let objectives = objectiveList(m.objectives);
    if (named && named.label && !objectives.some((x) => x.id === named.id)) objectives = [named].concat(objectives).slice(0, OBJ_MAX);
    const chosen = chooseObjective(objectives, named && named.id, o.objective);
    const { row, usual, picked } = lengthChoice(m, o.picked);
    const fits = o.fits !== false;
    const later = { action: 'later', label: 'Later' }, notToday = { action: 'not_today', label: 'Not today' };
    let buttons;
    if (fits) buttons = [{ action: 'start', value: picked, label: 'Start', primary: true }, later, notToday];
    else {
      const alt = usual === 1 ? 3 : 1;
      buttons = [{ action: 'start', value: usual, label: 'Start ' + usual + ' min', primary: true }, { action: 'start', value: alt, label: alt + ' min' }, later, notToday];
    }
    for (const b of buttons) if (b.action === 'start') b.objective = chosen ? chosen.id : null;
    return {
      id: m.id == null ? null : str(m.id, 80),
      line: str(m.line, 300),
      // "Working on: Pitching", and Switch when there is more than one.
      objective: chosen ? { id: chosen.id, label: chosen.label, line: 'Working on: ' + chosen.label, choices: objectiveChoices(objectives, chosen) } : null,
      fallback: !fits,
      lengths: fits ? row.map((v) => ({ minutes: v, label: String(v), picked: v === picked })) : [],
      picked,
      buttons,
      trade: tradeLine(m.trade),
      tip: tipView(m.tip),
      customize: { action: 'customize', label: CUSTOMIZE },
    };
  }

  // The timeout rule: 45 seconds from when it was really shown, or from the last
  // touch, whichever is later. Not yet shown: never.
  function offerTimedOut(shownAt, touchedAt, now) {
    if (!Number.isFinite(shownAt)) return false;
    const from = Math.max(shownAt, Number.isFinite(touchedAt) ? touchedAt : shownAt);
    return now - from >= OFFER_TIMEOUT_MS;
  }

  // ---- the session -------------------------------------------------------------

  // "Pitching, with a skeptical investor": the objective, then who Nūs plays.
  function sceneLine(objective, scenario) {
    const label = objective && objective.label ? str(objective.label, 80).trim() : '';
    const role = scenario && scenario.role ? str(scenario.role, 160).trim() : '';
    if (label && role) return label + ', with ' + role;
    return label || (role ? 'With ' + role : '');
  }
  function wordsSoFar(n) {
    const k = Math.floor(Number(n));
    if (!Number.isFinite(k) || k <= 0) return '';
    return k === 1 ? '1 word so far' : k + ' words so far';
  }
  // The nothing-heard hint names the microphone in use, so a wrong one is plain to see.
  function noSoundLine(mic) {
    const name = str(mic, 80).trim();
    return name ? "I can't hear anything yet from " + name + '. Is that the microphone you are speaking into?' : "I can't hear anything yet. Check that your microphone is on.";
  }
  function phaseWord(phase, hearing) {
    if (phase === 'listening') return hearing ? PHASE_WORDS.hearing : PHASE_WORDS.listening;
    return PHASE_WORDS[phase] || '';
  }
  // The body the Knot wears for a practice (all of them bodies it already has; no new
  // one, nothing drawn on it). saying: a coach:say is sounding. mic: the practice mic is on.
  function knotBody(phase, saying, mic) {
    if (phase === 'error') return 'error';
    if (saying) return 'speaking';
    if (phase === 'listening') return 'listening';
    if (phase === 'processing') return 'working';
    if (phase === 'thinking') return 'thinking';
    if (phase === 'replying') return 'speaking';
    return mic ? 'listening' : 'ready';
  }

  // local: { minutes, useful: null | 'yes' | 'no' | 'chip', hearing, mic, micLabel (the open mic's name, when main sends none) }
  function sessionView(msg, now, local) {
    const m = msg || {}, l = local || {};
    const phase = PHASES.includes(m.phase) ? m.phase : 'prompt';
    const ended = phase === 'ended';
    const late = phase === 'feedback' || ended;
    const v2 = m.shape != null || m.objective != null || m.scenario != null;
    const round = Number(m.round), of = Number(m.of), turn = Number(m.turn);
    const minutes = isLength(m.minutes) ? Number(m.minutes) : isLength(l.minutes) ? Number(l.minutes) : null;
    const err = phase === 'error' ? (m.error && typeof m.error === 'object' ? m.error : {}) : null;
    const says = ended ? '' : str(m.says, 600);
    const tradeBack = m.tradeOn ? [{ action: 'give_back', label: 'Give it back' }] : [];
    let buttons;
    if (ended) buttons = [{ action: 'open_growth', label: 'See my growth' }, { action: 'close', label: 'Close', local: true }];
    // A problem: its plain line and one button that fixes or ends it (a turn again, or End).
    else if (err) buttons = RETRY_CODES.includes(String(err.code)) ? [{ action: 'retry_turn', label: 'Try again', primary: true }, { action: 'done', label: 'End' }] : [{ action: 'done', label: 'End', primary: true }];
    else if (v2 && phase === 'listening') buttons = [{ action: 'turn_done', label: 'Done talking', primary: true }].concat(says ? [{ action: 'repeat', label: 'Say that again' }] : [], [{ action: 'done', label: 'Done' }, { action: 'cancel', label: 'Cancel' }], tradeBack);
    else buttons = [{ action: 'done', label: 'Done', primary: !v2 || phase === 'feedback' }, { action: 'cancel', label: 'Cancel' }].concat(tradeBack);
    const asked = late && m.ask === 'useful';
    const chipIds = Array.isArray(m.chips) && m.chips.length ? m.chips.map(String) : CHIPS.map((c) => c.id);
    const listening = phase === 'listening';
    // Proof of hearing: drawn while the turn is the person's, never kept past this message.
    const heard = listening && m.heard && typeof m.heard === 'object' ? m.heard : null;
    const scene = v2 ? sceneLine(m.objective, m.scenario) : '';
    return {
      id: m.id == null ? null : str(m.id, 80),
      phase,
      v2,
      kicker: scene || (of > 1 && round >= 1 ? 'Speaking practice, round ' + round + ' of ' + of : 'Speaking practice'),
      word: phaseWord(phase, listening && !!l.hearing),
      setting: v2 && phase === 'intro' && m.scenario ? str(m.scenario.setting, 300) : '',
      says,
      turn: v2 && !ended && turn >= 1 ? (of >= turn && of > 1 ? 'Turn ' + turn + ' of ' + of : 'Turn ' + turn) : '',
      meter: !ended && !!l.mic,
      words: heard ? wordsSoFar(heard.words) : '',
      tail: heard && m.caption !== false ? str(heard.tail, 160).trim() : '',
      hint: listening && m.hint === 'no_sound' ? noSoundLine(m.mic || l.micLabel) : '',
      error: err ? str(err.line, 300) || 'Something went wrong with this practice.' : '',
      noAi: !ended && m.noAi ? NO_AI_LINE : '',
      prompt: ended ? '' : str(m.prompt, 600),
      length: ended ? '' : lengthLine(minutes),
      left: ended ? '' : leftWords(m.endsAt, now, m.paused),
      lines: late || v2 ? (Array.isArray(m.lines) ? m.lines : []).slice(0, 3).map((x) => str(x, 300)).filter(Boolean) : [],
      buttons,
      ask: asked && !l.useful ? { question: 'Was that useful?', buttons: [{ action: 'useful_yes', label: 'Yes' }, { action: 'useful_no', label: 'Not really' }] } : null,
      chips: asked && l.useful === 'no' ? CHIPS.filter((c) => chipIds.includes(c.id)).map((c) => ({ action: 'chip', value: c.id, label: c.label })) : null,
      thanks: l.useful === 'yes' || l.useful === 'chip' ? 'Noted.' : '',
      tellMaker: late ? { action: 'tell_maker', label: 'Tell the maker' } : null,
      askList: { action: 'ask_list', label: ASK_LIST },
      tip: tipView(m.tip),
      escCancels: !ended,
    };
  }

  // ---- the other cards ---------------------------------------------------------

  function cleanButtons(list) {
    return (Array.isArray(list) ? list : []).filter((b) => b && (b.id || b.action) && b.label).slice(0, 5)
      .map((b) => ({ action: str(b.id || b.action, 40), label: str(b.label, 40), value: b.value === undefined ? null : b.value, primary: !!b.primary }));
  }
  function exampleRows(list) {
    return (Array.isArray(list) ? list : []).slice(0, 12).map((e) => {
      if (e && typeof e === 'object') return { title: str(e.title || e.line, 80), examples: (Array.isArray(e.examples) ? e.examples : []).slice(0, 3).map((x) => str(x, 80)).filter(Boolean) };
      return { title: str(e, 120), examples: [] };
    }).filter((r) => r.title);
  }

  // local: { kinds: [kind ids, in the order picked], objective: id, minutes } (the person's choices so far).
  function cardView(msg, local) {
    const m = msg || {}, l = local || {};
    const kind = KINDS.includes(m.kind) ? m.kind : 'say';
    const given = cleanButtons(m.buttons);
    const v = { kind, id: m.id == null ? null : str(m.id, 80), kicker: 'Speaking practice', text: str(m.text, 600), buttons: given, rows: [], close: false, customize: null, setup: null, pick: null, autoHideMs: 0 };
    if (kind === 'setup') {
      // One or more kinds, or the person's own words; the first picked is the main one.
      v.text = v.text || SETUP_QUESTION;
      const offered = (Array.isArray(m.kinds) && m.kinds.length ? m.kinds : OBJ_KINDS).map(String).filter((k, i, a) => KIND_LABELS[k] && a.indexOf(k) === i);
      const chosen = (Array.isArray(l.kinds) ? l.kinds : []).filter((k) => offered.includes(k)).slice(0, OBJ_MAX);
      v.setup = {
        kinds: offered.map((k) => ({ kind: k, label: KIND_LABELS[k], picked: chosen.includes(k), main: chosen[0] === k })),
        chosen,
        main: chosen.length ? 'Main focus: ' + KIND_LABELS[chosen[0]] : '',
        defaults: (Array.isArray(m.defaults) && m.defaults.length ? m.defaults : SETUP_DEFAULTS).slice(0, 4).map((x) => str(x, 120)),
        data: SETUP_DATA_TEXT, max: GOAL_MAX, most: OBJ_MAX,
      };
      if (!given.length) v.buttons = [{ action: 'setup_goals', label: 'Save', value: null, primary: true }, { action: 'later', label: 'Later', value: null, primary: false }];
      v.customize = { action: 'customize', label: CUSTOMIZE };
    } else if (kind === 'pick') {
      // Which objective today: chips with the recommended one picked, the length row, Start.
      const list = objectiveList(m.objectives);
      const named = m.objective && typeof m.objective === 'object' ? m.objective.id : m.objective;
      const chosen = chooseObjective(list, named, l.objective);
      const { row, picked } = lengthChoice(m, l.minutes);
      v.text = v.text || 'What do you want to practise?';
      v.pick = {
        objectives: list.map((x) => ({ id: x.id, label: x.label, picked: !!chosen && x.id === chosen.id })),
        objective: chosen ? chosen.id : null,
        why: chosen && chosen.id === named ? str(m.why, 240) : '',   // the reason is about the one Nūs suggested
        lengths: row.map((n) => ({ minutes: n, label: String(n), picked: n === picked })),
        minutes: picked,
      };
      v.buttons = [{ action: 'start', label: 'Start', value: picked, primary: true, objective: chosen ? chosen.id : null }, { action: 'later', label: 'Later', value: null, primary: false }];
    } else if (kind === 'invite') {
      if (!given.length) v.buttons = [{ action: 'open_growth', label: 'Set it up', value: null, primary: true }, { action: 'later', label: 'Not now', value: null, primary: false }];
      v.customize = { action: 'customize', label: CUSTOMIZE };
    } else if (kind === 'confirm') {
      if (!given.length) v.buttons = [{ action: 'confirm_yes', label: 'Yes', value: null, primary: true }, { action: 'confirm_no', label: 'No', value: null, primary: false }];
    } else if (kind === 'changed') {
      v.buttons = (m.undoId != null ? [{ action: 'undo', label: 'Undo', value: str(m.undoId, 80), primary: false }] : []).concat([{ action: 'open_growth', label: 'View', value: null, primary: false }]);
      v.autoHideMs = UNDO_MS;
    } else if (kind === 'criticism') {
      // Every offer is a tap; nothing changes until one is tapped.
      v.buttons = given.map((b, i) => ({ action: 'pick', label: b.label, value: i, primary: false }));
      v.rows = exampleRows(m.examples);
      v.close = true;
    } else if (kind === 'list') {
      v.kicker = ASK_LIST;
      v.rows = exampleRows(m.examples);
      v.close = true;
    } else if (kind === 'say') {
      v.close = true;
      v.autoHideMs = SAY_MS;
    }
    // A goal only where one belongs: the set-up card (setup_goal is version 1's text-only Save).
    for (const b of v.buttons) b.needsText = kind === 'setup' && (b.action === 'setup_goal' || b.action === 'setup_goals');
    return v;
  }

  // ---- the DOM -------------------------------------------------------------

  function mount(deps) {
    const d = deps || {};
    const doc = d.doc;
    const send = d.send || (() => {});
    const now = d.now || (() => Date.now());
    const later = d.setTimer || ((fn, ms) => setTimeout(fn, ms));
    const cancel = d.clearTimer || ((t) => clearTimeout(t));
    const every = d.every || ((fn, ms) => setInterval(fn, ms));
    const stopEvery = d.stopEvery || ((t) => clearInterval(t));
    const frame = d.frame || ((fn) => (typeof requestAnimationFrame === 'function' ? requestAnimationFrame(fn) : later(fn, 16)));
    const place = d.place || (() => {});
    const onVisible = d.onVisible || (() => {});
    const onState = d.onState || (() => {});
    const onMic = d.onMic || (() => {});
    // The Knot's voice for coach:say (renderer.js coachSpeak): speak(text, done(result)).
    // With none, a say is answered at once as not spoken. hush(): stop it now.
    const speak = d.speak || ((text, done) => done('no_voice'));
    const hush = d.hush || (() => {});
    const micLabel = d.micLabel || (() => '');

    const el = doc.createElement('div');
    el.id = 'coach-card';
    el.className = 'glass no-drag';
    el.hidden = true;
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-label', 'Speaking practice');
    el.setAttribute('aria-live', 'polite');
    (d.host || doc.body).appendChild(el);

    const s = {
      current: null,          // { type: 'offer' | 'session' | 'card', msg }
      mic: false,
      tucked: false,
      offer: newOffer(),
      session: { id: null, minutes: null, useful: null },
      live: null,             // the running session's last message (not ended); the card above it may be another
      lastMinutes: null,
      goal: '',
      setupKinds: [],         // the set-up card's picked kinds, in the order picked
      pick: { id: null, objective: null, minutes: null },
      level: 0, heardAt: -Infinity, hearing: false, levelFrame: false,   // the meter: on this page only, never sent or kept
      say: null,              // the coach:say sounding: { id, timer, done }
      hideTimer: null,
      tick: null,
      visible: false,
    };
    function newOffer() { return { picked: null, objective: null, switching: false, fits: true, shownAt: NaN, touchedAt: NaN, reported: false, timer: null }; }

    function make(tag, cls, text) { const n = doc.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = String(text); return n; }
    // extra: the objective a Start carries ({ objective: id }), only when there is one.
    function act(id, action, value, extra) {
      const p = { id: id == null ? null : id, action, value: value === undefined ? null : value };
      if (extra && extra.objective != null) p.objective = extra.objective;
      send(p);
    }

    function button(b, onPress) {
      const n = make('button', 'cc-btn' + (b.primary ? ' primary' : ''), b.label);
      n.type = 'button';
      n.dataset.coachAct = b.action;
      n.addEventListener('click', (e) => { if (e && e.stopPropagation) e.stopPropagation(); onPress(b); });
      return n;
    }
    function link(b, onPress) {
      const n = button(b, onPress);
      n.className = 'cc-link';
      return n;
    }
    function tipNode(tip, id) {
      const t = make('div', 'cc-tip');
      t.appendChild(make('div', 'cc-tip-line', tip.line));
      if (tip.examples.length) {
        const ex = make('div', 'cc-tip-examples');
        for (const e of tip.examples) ex.appendChild(make('span', 'cc-quote', e));
        t.appendChild(ex);
      }
      t.appendChild(link({ action: 'tip_dismiss', label: 'No more tips like this' }, () => { act(id, 'tip_dismiss', tip.capId); t.hidden = true; }));
      return t;
    }

    // 1 / 3 / 5 / 10 min, one picked: the offer's and the pick card's.
    function lengthRow(lengths, onPick) {
      const row = make('div', 'cc-lengths');
      row.setAttribute('role', 'radiogroup');
      row.setAttribute('aria-label', 'How long');
      for (const l of lengths) {
        const b = make('button', l.picked ? 'cc-len on' : 'cc-len', l.label);
        b.type = 'button';
        b.dataset.minutes = String(l.minutes);
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(l.picked));
        b.setAttribute('aria-label', minutesLabel(l.minutes));
        b.addEventListener('click', (e) => { if (e && e.stopPropagation) e.stopPropagation(); onPick(l.minutes); });
        row.appendChild(b);
      }
      row.appendChild(make('span', 'cc-len-unit', 'min'));
      return row;
    }
    // Objectives as chips, one picked: the pick card's, and the offer's after Switch.
    function objectiveRow(choices, onPick) {
      const row = make('div', 'cc-chips cc-objectives');
      row.setAttribute('role', 'radiogroup');
      row.setAttribute('aria-label', 'What to practise');
      for (const c of choices) {
        const b = make('button', c.picked ? 'cc-obj on' : 'cc-obj', c.label);
        b.type = 'button';
        b.dataset.objective = c.id;
        b.setAttribute('role', 'radio');
        b.setAttribute('aria-checked', String(c.picked));
        b.addEventListener('click', (e) => { if (e && e.stopPropagation) e.stopPropagation(); onPick(c.id); });
        row.appendChild(b);
      }
      return row;
    }

    // ---- painting ----
    function paintOffer(msg) {
      const v = offerView(msg, { picked: s.offer.picked, fits: s.offer.fits, objective: s.offer.objective });
      el.dataset.kind = 'offer';
      el.appendChild(make('div', 'cc-kicker', 'Speaking practice'));
      if (v.line) el.appendChild(make('div', 'cc-text', v.line));
      if (v.objective) {
        const line = make('div', 'cc-objective');
        line.appendChild(make('span', 'cc-objective-line', v.objective.line));
        if (v.objective.choices.length && !s.offer.switching) line.appendChild(link({ action: 'switch', label: 'Switch' }, () => { touch(); s.offer.switching = true; paint(); }));
        el.appendChild(line);
        if (s.offer.switching) el.appendChild(objectiveRow(v.objective.choices, (oid) => { touch(); s.offer.objective = oid; s.offer.switching = false; act(v.id, 'pick_objective', oid); paint(); }));
      }
      if (v.lengths.length) el.appendChild(lengthRow(v.lengths, (n) => { touch(); s.offer.picked = n; paint(); }));
      if (v.trade) el.appendChild(make('div', 'cc-trade', v.trade));
      const acts = make('div', 'cc-actions');
      for (const b of v.buttons) acts.appendChild(button(b, (x) => { stopOfferTimer(); if (x.action === 'start') s.lastMinutes = x.value; act(v.id, x.action, x.value, x); hide(); }));
      el.appendChild(acts);
      if (v.tip) el.appendChild(tipNode(v.tip, v.id));
      const foot = make('div', 'cc-foot');
      foot.appendChild(link(v.customize, () => { touch(); act(v.id, 'customize'); }));
      el.appendChild(foot);
    }

    function paintSession(msg) {
      const v = sessionView(msg, now(), { minutes: s.session.minutes, useful: s.session.useful, hearing: s.hearing, mic: s.mic, micLabel: s.mic ? micLabel() : '' });
      el.dataset.kind = 'session';
      el.dataset.phase = v.phase;
      el.dataset.hearing = String(s.hearing);
      el.appendChild(make('div', 'cc-kicker', v.kicker));
      // The state, in a word and a look of its own (coach.css), and the meter while the mic is on.
      if (v.word || v.meter) {
        const row = make('div', 'cc-state');
        if (v.word) { const w = make('span', 'cc-phase', v.word); w.dataset.phase = v.phase; w.dataset.hearing = String(s.hearing); row.appendChild(w); }
        if (v.meter) {
          const meter = make('span', 'cc-meter');
          meter.setAttribute('role', 'meter');
          meter.setAttribute('aria-label', 'Microphone level');
          const fill = make('span', 'cc-meter-fill');
          fill.style.width = Math.round(s.level * 100) + '%';
          meter.appendChild(fill);
          row.appendChild(meter);
        }
        el.appendChild(row);
      }
      if (v.setting) el.appendChild(make('div', 'cc-setting', v.setting));
      if (v.says) el.appendChild(make('div', 'cc-text cc-says', v.says));
      if (v.prompt) el.appendChild(make('div', 'cc-text cc-prompt', v.prompt));
      // Proof of hearing: the count and the last few words, this turn only.
      if (v.words || v.tail) {
        const h = make('div', 'cc-heard');
        if (v.words) h.appendChild(make('span', 'cc-words', v.words));
        if (v.tail) h.appendChild(make('span', 'cc-tail', v.tail));
        el.appendChild(h);
      }
      if (v.hint) el.appendChild(make('div', 'cc-hint', v.hint));
      if (v.error) el.appendChild(make('div', 'cc-error', v.error));
      if (v.noAi) el.appendChild(make('div', 'cc-noai', v.noAi));
      if (v.length || v.turn || v.left) {
        const meta = make('div', 'cc-meta');
        if (v.length) meta.appendChild(make('span', 'cc-length', v.length));
        if (v.turn) meta.appendChild(make('span', 'cc-turn', v.turn));
        if (v.left) meta.appendChild(make('span', 'cc-left', v.left));
        el.appendChild(meta);
      }
      if (v.lines.length) {
        const ul = make('ul', 'cc-lines');
        for (const line of v.lines) ul.appendChild(make('li', '', line));
        el.appendChild(ul);
      }
      if (v.ask) {
        const q = make('div', 'cc-ask');
        q.appendChild(make('span', 'cc-ask-q', v.ask.question));
        for (const b of v.ask.buttons) q.appendChild(button(b, (x) => { s.session.useful = x.action === 'useful_yes' ? 'yes' : 'no'; act(v.id, x.action); paint(); }));
        el.appendChild(q);
      }
      if (v.chips) {
        const c = make('div', 'cc-chips');
        for (const b of v.chips) c.appendChild(button(b, (x) => { s.session.useful = 'chip'; act(v.id, 'chip', x.value); paint(); }));
        el.appendChild(c);
      }
      if (v.thanks) el.appendChild(make('div', 'cc-thanks', v.thanks));
      const acts = make('div', 'cc-actions');
      for (const b of v.buttons) acts.appendChild(button(b, (x) => { if (x.local) { hide(); return; } if (x.action === 'cancel') endSay('cut'); act(v.id, x.action); }));
      el.appendChild(acts);
      if (v.tip) el.appendChild(tipNode(v.tip, v.id));
      const foot = make('div', 'cc-foot');
      foot.appendChild(link(v.askList, () => act(v.id, 'ask_list')));
      if (v.tellMaker) foot.appendChild(link(v.tellMaker, () => act(v.id, 'tell_maker')));
      el.appendChild(foot);
    }

    function paintCard(msg) {
      const v = cardView(msg, { kinds: s.setupKinds, objective: s.pick.objective, minutes: s.pick.minutes });
      el.dataset.kind = v.kind;
      el.appendChild(make('div', 'cc-kicker', v.kicker));
      if (v.text) el.appendChild(make('div', 'cc-text', v.text));
      let input = null;
      if (v.setup) {
        // The kinds: tap to pick, tap again to drop; the first picked is the main one.
        const chips = make('div', 'cc-chips cc-kinds');
        chips.setAttribute('role', 'group');
        chips.setAttribute('aria-label', v.text);
        for (const k of v.setup.kinds) {
          const b = make('button', 'cc-kind' + (k.picked ? ' on' : '') + (k.main ? ' main' : ''), k.label);
          b.type = 'button';
          b.dataset.kind = k.kind;
          b.setAttribute('aria-pressed', String(k.picked));
          b.addEventListener('click', (e) => {
            if (e && e.stopPropagation) e.stopPropagation();
            const at = s.setupKinds.indexOf(k.kind);
            if (at >= 0) s.setupKinds.splice(at, 1);
            else if (s.setupKinds.length < v.setup.most) s.setupKinds.push(k.kind);
            if (input) s.goal = str(input.value, GOAL_MAX);
            paint();
          });
          chips.appendChild(b);
        }
        // Not built yet, and shown as such: it cannot be picked.
        const soon = make('button', 'cc-kind soon', 'Language practice (coming soon)');
        soon.type = 'button';
        soon.disabled = true;
        soon.setAttribute('aria-disabled', 'true');
        chips.appendChild(soon);
        el.appendChild(chips);
        if (v.setup.main) el.appendChild(make('div', 'cc-main', v.setup.main));
        input = make('input', 'cc-goal');
        input.type = 'text';
        input.maxLength = v.setup.max;
        input.placeholder = 'Or in your own words';
        input.setAttribute('aria-label', 'In your own words');
        input.value = s.goal;
        el.appendChild(input);
        const defs = make('ul', 'cc-defaults');
        for (const line of v.setup.defaults) defs.appendChild(make('li', '', line));
        el.appendChild(defs);
        el.appendChild(make('p', 'cc-data', v.setup.data));
      }
      if (v.pick) {
        el.appendChild(objectiveRow(v.pick.objectives, (oid) => { s.pick.objective = oid; act(v.id, 'pick_objective', oid); paint(); }));
        if (v.pick.why) el.appendChild(make('div', 'cc-why', v.pick.why));
        el.appendChild(lengthRow(v.pick.lengths, (n) => { s.pick.minutes = n; paint(); }));
      }
      if (v.rows.length) {
        const ul = make('ul', 'cc-rows');
        for (const r of v.rows) {
          const li = make('li', '');
          li.appendChild(make('span', 'cc-row-title', r.title));
          for (const e of r.examples) li.appendChild(make('span', 'cc-quote', e));
          ul.appendChild(li);
        }
        el.appendChild(ul);
      }
      const acts = make('div', 'cc-actions');
      const needing = [];
      const typed = () => str(input ? input.value : s.goal, GOAL_MAX).trim();
      const press = (x) => {
        if (x.needsText) {
          // setup_goals: { kinds (in the order picked, the first the main one), text }; setup_goal (version 1): the text alone.
          const text = typed(), kinds = s.setupKinds.slice();
          if (x.action === 'setup_goal') { const goal = text || (kinds.length ? KIND_LABELS[kinds[0]] : ''); if (!goal) return; act(v.id, 'setup_goal', goal); }
          else { if (!text && !kinds.length) return; act(v.id, 'setup_goals', { kinds, text }); }
          s.goal = '';
          return;
        }
        if (x.action === 'start') s.lastMinutes = x.value;
        act(v.id, x.action, x.value, x);
        if (v.kind !== 'setup') hide();
      };
      for (const b of v.buttons) { const n = button(b, press); if (b.needsText) needing.push(n); acts.appendChild(n); }
      if (v.close) acts.appendChild(button({ action: 'close', label: 'Close' }, () => hide()));
      el.appendChild(acts);
      function syncNeedsText() { const empty = !typed() && !s.setupKinds.length; for (const n of needing) n.disabled = empty; }
      if (input) {
        input.addEventListener('input', () => { s.goal = str(input.value, GOAL_MAX); syncNeedsText(); });
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && needing.length) { e.preventDefault(); press({ needsText: true }); } });
        syncNeedsText();
      }
      if (v.customize) {
        const foot = make('div', 'cc-foot');
        foot.appendChild(link(v.customize, () => act(v.id, 'customize')));
        el.appendChild(foot);
      }
      if (v.autoHideMs) { cancel(s.hideTimer); s.hideTimer = later(() => { s.hideTimer = null; if (s.current && s.current.msg === msg) hide(); }, v.autoHideMs); }
    }

    function paint() {
      if (!s.current) return;
      const typing = doc.activeElement && doc.activeElement.classList && doc.activeElement.classList.contains('cc-goal');
      el.textContent = '';
      delete el.dataset.phase;
      if (s.current.type === 'offer') paintOffer(s.current.msg);
      else if (s.current.type === 'session') paintSession(s.current.msg);
      else paintCard(s.current.msg);
      if (typing && el.querySelector) { const box = el.querySelector('.cc-goal'); if (box && box.focus) box.focus(); }
      show();
    }

    function show() {
      const want = !!s.current && !s.tucked;
      el.hidden = !want;
      if (want) place(el);
      if (want !== s.visible) { s.visible = want; onVisible(el, want); }
      else if (want) onVisible(el, true);
      if (want && s.current.type === 'offer') checkOffer();
    }

    // The length row first gets one frame to lay out: if it overflows, the
    // fallback buttons instead. The next frame it is really on screen: shown.
    function checkOffer() {
      const msg = s.current.msg;
      if (s.offer.reported) return;
      frame(() => {
        if (!s.current || s.current.msg !== msg || s.offer.reported) return;
        const row = el.querySelector ? el.querySelector('.cc-lengths') : null;
        if (row && s.offer.fits && Number(row.scrollWidth) > Number(row.clientWidth) + 1) { s.offer.fits = false; paint(); return; }
        frame(() => {
          if (!s.current || s.current.msg !== msg || s.offer.reported || el.hidden) return;
          if (doc.visibilityState === 'hidden') return;
          s.offer.reported = true;
          if (!Number.isFinite(s.offer.shownAt)) s.offer.shownAt = now();   // the same offer sent again keeps its first time
          act(msg.id, 'shown');
          armOfferTimer();
        });
      });
    }
    function armOfferTimer() {
      cancel(s.offer.timer);
      const from = Math.max(s.offer.shownAt, Number.isFinite(s.offer.touchedAt) ? s.offer.touchedAt : s.offer.shownAt);
      const wait = Math.max(0, OFFER_TIMEOUT_MS - (now() - from));
      s.offer.timer = later(() => {
        s.offer.timer = null;
        if (!s.current || s.current.type !== 'offer') return;
        if (!offerTimedOut(s.offer.shownAt, s.offer.touchedAt, now())) { armOfferTimer(); return; }
        act(s.current.msg.id, 'timeout');
        hide();
      }, wait);
    }
    function stopOfferTimer() { cancel(s.offer.timer); s.offer.timer = null; }
    // Any press or the pointer coming onto the card counts as touched.
    function touch() { if (s.current && s.current.type === 'offer') { s.offer.touchedAt = now(); if (s.offer.timer) armOfferTimer(); } }
    el.addEventListener('pointerdown', touch);
    el.addEventListener('pointerenter', touch);
    // The overlay was hidden when the offer came: it counts once it is back.
    if (doc.addEventListener) doc.addEventListener('visibilitychange', () => { if (s.current && s.current.type === 'offer' && !s.offer.reported && !el.hidden) checkOffer(); });

    function hide() {
      const typing = doc.activeElement && doc.activeElement.classList && doc.activeElement.classList.contains('cc-goal');
      stopOfferTimer();
      cancel(s.hideTimer); s.hideTimer = null;
      // A card that sat above a running session gives the session card its place back.
      const back = s.live && s.current && s.current.type !== 'session' ? s.live : null;
      s.current = null;
      el.textContent = '';
      if (back) { s.current = { type: 'session', msg: back }; paint(); }
      else { el.hidden = true; if (s.visible) { s.visible = false; onVisible(el, false); } }
      if (typing && d.releaseKeys) d.releaseKeys();
      syncTick();
      onState();
    }

    // Once a second while a session runs or the mic is on: the words move.
    // A session runs from its first coach:session until one says ended (or a clear),
    // also while another coach card sits above it.
    function sessionRunning() { return !!s.live; }
    function syncTick() {
      const want = sessionRunning() || s.mic;
      if (want && !s.tick) s.tick = every(() => {
        if (s.current && s.current.type === 'session' && s.current.msg === s.live && !s.tucked) {
          const left = el.querySelector ? el.querySelector('.cc-left') : null;
          const words = leftWords(s.live.endsAt, now(), s.live.paused);
          if (left) left.textContent = words;
        }
        syncHearing();
        onState();
      }, 1000);
      if (!want && s.tick) { stopEvery(s.tick); s.tick = null; }
    }

    // ---- proof of hearing: the level meter and "Hearing you" ----
    // The level is the practice mic's, as the Knot's body gets it (0 to 1). It lives on
    // this page only: it is never sent, logged or kept, and it is dropped when the mic goes off.
    function level(v) {
      if (!s.mic) return;
      const x = Math.max(0, Math.min(1, Number(v) || 0));
      s.level = x;
      if (x >= HEAR_AT) s.heardAt = now();
      if (s.levelFrame) return;
      s.levelFrame = true;
      frame(() => {
        s.levelFrame = false;
        const fill = el.querySelector ? el.querySelector('.cc-meter-fill') : null;
        if (fill) fill.style.width = Math.round(s.level * 100) + '%';
        syncHearing();
      });
    }
    function syncHearing() {
      const on = s.mic && now() - s.heardAt < HEAR_HOLD_MS;
      if (on === s.hearing) return;
      s.hearing = on;
      el.dataset.hearing = String(on);
      const word = el.querySelector ? el.querySelector('.cc-phase') : null;
      if (word && s.current && s.current.type === 'session') { word.textContent = phaseWord(s.current.msg.phase, on); word.dataset.hearing = String(on); }
      onState();
    }

    // ---- coach:say: the Knot's voice, answered with "said" exactly once ----
    // result: ok, or why not (off, talk_key, no_voice, failed, cut, timeout, empty).
    function endSay(result) {
      const t = s.say;
      if (!t) return;
      s.say = null;
      cancel(t.timer);
      if (result === 'cut') hush();
      act(t.id, 'said', result);
      onState();
    }
    function sayLine(m) {
      endSay('cut');
      const id = m.id == null ? null : str(m.id, 80);
      const text = str(m.text, 600).trim();
      if (!text) { act(id, 'said', 'empty'); return; }
      const t = { id, timer: null };
      s.say = t;
      t.timer = later(() => { if (s.say === t) endSay('timeout'); }, Math.min(SAY_LIMIT_MS, 10000 + text.length * 90));
      onState();
      const done = (result) => { if (s.say !== t) return; s.say = null; cancel(t.timer); act(t.id, 'said', str(result || 'ok', 20)); onState(); };
      try { speak(text, done); } catch (_) { done('failed'); }
    }

    // An offer that was on screen and goes because main sent something else ends
    // as a timeout carrying how long it was up; main's own rule then records it
    // displaced (under 45 seconds, or the person away) or ignored. Never silent:
    // an unanswered offer row would hold every later offer that day.
    function offerReplaced() {
      if (!s.current || s.current.type !== 'offer' || !s.offer.reported) return;
      const id = s.current.msg.id;
      stopOfferTimer();
      s.offer.reported = false;
      act(id, 'timeout', Math.max(0, Math.round(now() - s.offer.shownAt)));
    }
    // The practice mic never outlives its session: off here even if main's
    // coach:mic { on: false } never comes.
    function micOff() { if (s.mic) { s.mic = false; onMic(false); } micQuiet(); }
    function micQuiet() { s.level = 0; s.heardAt = -Infinity; syncHearing(); }

    function setCurrent(type, msg) {
      if (s.current && s.current.type === 'offer' && (type !== 'offer' || s.current.msg.id !== msg.id)) offerReplaced();
      if (type === 'offer' && (!s.current || s.current.type !== 'offer' || s.current.msg.id !== msg.id)) s.offer = newOffer();
      if (s.current && s.current.type === 'offer' && type !== 'offer') stopOfferTimer();
      cancel(s.hideTimer); s.hideTimer = null;
      s.current = { type, msg };
      paint();
      syncTick();
      onState();
    }

    // ---- messages ----
    function receive(channel, msg) {
      const m = msg && typeof msg === 'object' ? msg : {};
      if (channel === 'coach:offer') {
        if (s.current && s.current.type === 'offer' && s.current.msg.id === m.id) { stopOfferTimer(); s.offer.reported = false; }
        setCurrent('offer', m);
        if (isLength(m.minutes)) s.lastMinutes = Number(m.minutes);
      } else if (channel === 'coach:session') {
        if (s.session.id !== m.id) s.session = { id: m.id, minutes: isLength(m.minutes) ? Number(m.minutes) : s.lastMinutes, useful: null };
        else if (isLength(m.minutes)) s.session.minutes = Number(m.minutes);
        s.live = m.phase === 'ended' ? null : m;
        // A line of Nūs is said only while the phase is "replying" (the opener and every reply come
        // with that phase first). Any other phase means the practice has moved on (the time is up,
        // Done, a problem, the end), so a line still sounding stops here.
        if (m.phase !== 'replying') endSay('cut');
        if (m.phase === 'ended') micOff();
        setCurrent('session', m);
      } else if (channel === 'coach:card') {
        if (m.kind !== 'setup') { s.goal = ''; s.setupKinds = []; }
        if (m.kind !== 'pick' || s.pick.id !== m.id || m.id == null) s.pick = { id: m.kind === 'pick' ? m.id : null, objective: null, minutes: null };
        setCurrent('card', m);
      } else if (channel === 'coach:mic') {
        const on = !!m.on;
        if (on !== s.mic) {
          s.mic = on;
          onMic(on);
          if (!on) micQuiet();
          // The meter comes and goes with the mic.
          if (s.current && s.current.type === 'session' && !s.tucked) paint();
        }
        syncTick();
        onState();
      } else if (channel === 'coach:say') {
        sayLine(m);
      } else if (channel === 'coach:clear') {
        // A clear for this card (or for everything) ends it; with no card up, it
        // ends whatever is left. A clear naming some other card leaves both.
        const id = s.current && s.current.msg ? s.current.msg.id : null;
        if (s.current && m.id != null && m.id !== id) return;
        // A clear for a card sitting above a running session ends the card only.
        if (!s.current || !s.live || m.id == null || m.id === s.live.id) { s.live = null; endSay('cut'); micOff(); }
        if (s.current) { offerReplaced(); hide(); } else { syncTick(); onState(); }
      }
    }

    return {
      el,
      receive,
      // Esc: cancels a running session. True when it was taken.
      esc() {
        if (!sessionRunning()) return false;
        endSay('cut');
        act(s.live.id, 'cancel');
        return true;
      },
      // The practising state: a session is running (every phase until ended), or the practice mic is on.
      practising() { return sessionRunning() || s.mic; },
      // The body the Knot wears for it: listening for your turn, working while it writes
      // it down, thinking, speaking while Nūs talks, error for a problem. Only bodies it already has.
      knotBody() { return knotBody(s.live ? s.live.phase : null, !!s.say, s.mic); },
      // The practice mic's level, from renderer.js's coach branch of the mic: the meter and "Hearing you".
      level,
      leftWords() { return sessionRunning() ? leftWords(s.live.endsAt, now(), s.live.paused) : ''; },
      // The Knot's status line: the state's word and the time left ("Your turn, 2 minutes left").
      subtitle() {
        const left = this.leftWords();
        const word = s.live ? phaseWord(s.live.phase, s.hearing) : '';
        if (!word) return left;
        return left ? word + ', ' + left.charAt(0).toLowerCase() + left.slice(1) : word;
      },
      statusWords() { return practisingWords(this.leftWords()); },
      // The line the hover panel carries while a session runs; '' otherwise.
      panelNote() { return sessionRunning() ? practisingWords(this.leftWords()) : ''; },
      shown() { return s.visible; },
      busy() { return !!s.current || s.mic || !!s.say; },
      // A card that is not the session card keeps the hover panel shut; the
      // session card tucks away while the panel (with the time left) is open.
      blocksPanel() { return !!s.current && s.current.type !== 'session'; },
      tuck(on) { on = !!on; if (on === s.tucked) return; s.tucked = on; if (s.current) { if (on) { el.hidden = true; if (s.visible) { s.visible = false; onVisible(el, false); } } else paint(); } },
      relayout() { if (s.visible) { place(el); onVisible(el, true); } },
      micFailed(code) { if (s.mic) act(s.live ? s.live.id : s.current && s.current.msg ? s.current.msg.id : null, 'mic_error', str(code || 'Error', 40)); },
      menuRows() { return MENU.map((r) => ({ id: r.id, label: r.label })); },
      menuAction(rowId) {
        const r = MENU.find((x) => x.id === rowId);
        if (!r) return false;
        send({ id: null, action: r.action, value: null, source: 'menu' });
        return true;
      },
      get state() { return { type: s.current ? s.current.type : null, mic: s.mic, tucked: s.tucked, fits: s.offer.fits, reported: s.offer.reported, live: !!s.live, hearing: s.hearing, saying: !!s.say }; },
    };
  }

  const api = {
    LENGTHS, OFFER_TIMEOUT_MS, UNDO_MS, SAY_MS, SAY_LIMIT_MS, CHIPS, KINDS, PHASES, PHASE_WORDS, MENU,
    OBJ_KINDS, KIND_LABELS, OBJ_MAX, HEAR_AT, HEAR_HOLD_MS, RETRY_CODES, NO_AI_LINE,
    SETUP_DATA_TEXT, SETUP_QUESTION, SETUP_DEFAULTS, CUSTOMIZE, ASK_LIST, TRADE_TAB,
    minutesLabel, lengthLine, leftWords, practisingWords, joinNames, tradeLine, tipView,
    sceneLine, wordsSoFar, noSoundLine, phaseWord, knotBody,
    offerView, offerTimedOut, sessionView, cardView, mount,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NusCoach = api;
})(typeof window !== 'undefined' ? window : globalThis);
