'use strict';
// "What Pip runs on" in Settings: one tile a plan (Claude Code, Codex, OpenCode),
// with its state in a word, one sentence, and the button that fixes it.
// The words and states come from the main process (src/ai.js, planPanel); the
// layout follows the "Connecting a plan" screens (design handoff 2026-12-25).
//
// view() is pure, so a test can read what each state says.
(function (root) {
  const planWord = (p) => (p.planName ? p.short + ' ' + p.planName.replace(/[_-]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()) : p.short);
  const sentTo = (p) => (p.free ? 'Your question and screenshot go through ' + p.tool + ' to ' + p.company + '.' : 'Your question and screenshot go to ' + p.company + '.');

  // What is wrong with a tool that is not working, when it is known.
  const reason = (p) => ({ cli_too_new: 'Your ' + p.tool + ' is newer than this Just Click can use.', cli_unsupported: 'Your ' + p.tool + ' is too old for Just Click.',
    no_free_model: 'None of the free models that keep your questions private are available right now. Try again later, or use another plan.',
    cli_offline: 'It could not reach the internet. Check your connection, then try again.' }[p.error] || '');
  const helpedByCopy = (p) => !['no_free_model', 'cli_offline'].includes(p.error);

  // OpenCode counts free use by internet connection, not by person: on a campus network it can be
  // used up before someone's first question (its limit message, and reports in its issues, 2026-12-26).
  const usedUp = (p) => 'The free models are used up for now. ' + (p.resetLine || 'Try again later.') + ' Everyone on the same internet connection can share one limit, such as on a campus network.';

  // busy: '', 'install', 'update', 'signing' or 'testing'. others: the other plans that are ready.
  // -> { word, tone, dots, text, steps, buttons: [{ do, label, main }] }
  function view(p, { current, busy = '', others = [], mac = true } = {}) {
    const using = current === p.id, b = (act, label, main) => ({ do: act, label, main: Boolean(main && using) });
    const switchTo = using && others.length ? [b('other', 'Use another plan')] : [];
    const use = using ? [] : [b('use', 'Use this')];
    if (p.managed && (busy === 'setup' || p.state === 'setting_up')) {
      return { word: 'Setting up', dots: true, text: p.progress || 'Checking for OpenCode…', buttons: [b('cancel-free', 'Cancel')] };
    }
    if (p.managed && busy !== 'testing' && p.state !== 'off' && (!using || p.state !== 'ready')) {
      const wrong = ['failed', 'needs_update'].includes(p.state), limit = p.state === 'limit';
      // Their own OpenCode can be too old, too new or broken; the app's own copy is one that works.
      // A download never helps with a used-up limit or a lost connection, and is never started
      // without its size said here first (src/ai.js, setupOpenCode).
      const fits = p.own && !p.own.fits;
      const download = !p.private && (wrong ? helpedByCopy(p) : !fits && !(using && limit));
      const get = download ? ' I’ll download a copy of OpenCode just for Just Click (' + p.size + ') and test it.' + (p.own ? ' Yours stays as it is.' : '') : '';
      const theirs = p.own && p.own.fits ? 'Your OpenCode' + (p.own.version ? ' ' + p.own.version : '') + ({ old: ' is too old for Just Click.', newer: ' is newer than this Just Click can use.' }[p.own.fits] || ' didn’t say which version it is, so I won’t use it.') : '';
      const text = limit ? usedUp(p) + get
        : wrong ? (reason(p) || (p.private ? 'OpenCode is installed, but it did not start. Try again.' : 'The OpenCode on this computer did not start.')) + get.replace('I’ll', 'Press the button and I’ll')
          : (p.state === 'installed' ? (p.private ? 'OpenCode is installed.' : 'You already have OpenCode, so there is nothing to download.') + ' I’ll check the connection.' : (theirs || 'Recommended if you want a free option without an account.') + get + ' Free models change and have limits.') + ' ' + sentTo(p);
      const button = download ? b('download', 'Download and use OpenCode', true) : p.state === 'installed' ? b('setup', 'Set up and use OpenCode', true) : b(p.private || fits ? 'setup' : 'test', 'Try again', true);
      return { word: limit ? 'Limit reached' : wrong ? 'Not working' : p.state === 'installed' ? 'Installed' : 'Free', tone: limit ? 'warn' : wrong ? 'bad' : '', text, buttons: [button, ...switchTo] };
    }
    // Their own copy, for Terminal and other apps: the official install, on top of the private one.
    if (p.managed && busy === 'install') return { word: 'Ready', tone: 'ok', text: 'Press Return in Terminal to install your own OpenCode (about ' + p.size + '). Then open a new Terminal window and type opencode. Just Click keeps its own copy.', buttons: [b('install', 'Open Terminal again'), b('cancel', 'Cancel')] };
    if (busy === 'signing') return { word: 'Signing in', dots: true, text: 'Finish in your browser, then come back.' + (mac ? ' If no page opened, use Terminal.' : ''), buttons: [...(mac ? [b('terminal-sign-in', 'Open Terminal instead')] : []), b('cancel', 'Cancel')] };
    if (busy === 'terminal-sign-in') return { word: 'Waiting', dots: true, text: 'Finish signing in with Terminal. This moves on by itself when you are signed in.', buttons: [b('terminal-sign-in', 'Open Terminal again'), b('cancel', 'Cancel')] };
    if (busy === 'install' && p.state === 'not_installed') return { word: 'Waiting', dots: true, text: mac ? 'Press Return in Terminal. This moves on by itself when ' + p.tool + ' is installed.' : 'Follow the steps on the page that opened. This moves on by itself when ' + p.tool + ' is installed.', buttons: [b('install', mac ? 'Open Terminal again' : 'Open the page again'), b('cancel', 'Cancel')] };
    if (busy === 'update') return { word: 'Updating', dots: true, text: mac ? 'Press Return in Terminal. When it says Done, press Test it.' : 'Follow the steps on the page that opened, then press Test it.', buttons: [b('test', 'Test it', true), b('update', mac ? 'Open Terminal again' : 'Open the page again')] };
    if (busy === 'testing') return { word: 'Testing', dots: true, text: 'Asking for one word.', buttons: [] };
    switch (p.state) {
      case 'off': return { word: 'Pip is off', text: 'Turn Pip on to use this.', buttons: [] };
      case 'not_installed': return { word: 'Not installed', text: p.needs + '. ' + sentTo(p), steps: using ? [mac ? 'Terminal opens with the official install command filled in.' : 'The official install page opens.', mac ? 'Press Return to run it.' : 'Follow its steps.', 'Come back here.'] : null, buttons: [b('install', 'Install ' + p.tool, true), ...switchTo] };
      case 'signed_out': {
        const ranOut = p.error === 'cli_not_logged_in';
        return { word: ranOut ? 'Signed out' : 'Not signed in', tone: ranOut ? 'bad' : '', text: ranOut ? 'Your ' + p.short + ' sign-in ran out. Sign in again to keep going.' : p.tool + ' is installed. Sign in with your ' + p.short + ' account in your browser. Just Click never sees your password.', buttons: [b('sign-in', ranOut ? 'Sign in again' : 'Sign in', true), ...switchTo] };
      }
      case 'limit': return { word: 'Limit reached', tone: 'warn', text: (p.free ? usedUp(p) : 'You’ve used up your plan for now.' + (p.resetLine ? ' ' + p.resetLine : '')) + ' Reminders and opening apps still work.', buttons: [...switchTo, b('test', 'Try again')] };
      case 'needs_update': return { word: 'Needs an update', tone: 'bad', text: 'This version is too old for Just Click.' + (mac ? ' Updating opens Terminal, same as installing.' : ''), buttons: [b('update', 'Update ' + p.tool, true), ...switchTo] };
      case 'failed': {
        // What is wrong, then what to do. An update helps only when the tool itself will not start.
        const known = p.error === 'cli_too_new' ? reason(p) + ' Update Just Click, or use another plan.' : reason(p);
        return { word: 'Not working', tone: 'bad', text: known || p.tool + ' is installed, but it did not start. Try again. If that does not help, update it.' + (mac ? ' Updating opens Terminal.' : ''),
          buttons: [b('test', 'Try again', true), ...(known ? [] : [b('update', 'Update ' + p.tool)]), ...switchTo] };
      }
      default: return { word: 'Ready', tone: 'ok', text: using ? (p.free ? 'Pip is using ' + p.tool + '’s free models. They change, and they have limits.' : 'Pip is using your ' + planWord(p) + ' plan.') : (p.free ? p.needs + '. ' : '') + sentTo(p), buttons: [b('test', 'Test it'), ...use, ...(p.managed && p.private && !p.own && mac ? [b('install', 'Also use OpenCode in Terminal')] : [])] };
    }
  }

  const ICON = { ok: '<path d="M5 12.5l4.5 4.5L19 7.5"/>', bad: '<path d="M12 4l9 16H3zM12 10v4.5M12 17.3v.2"/>' };
  ICON.warn = ICON.bad;
  const icon = (tone) => (ICON[tone] ? '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICON[tone] + '</svg>' : '');

  function mount({ list, api, run, esc, mac }) {
    let panel = { current: '', plans: [] }, choosing = '', seq = 0, poll = null;
    const busy = {}, notes = {}, WAIT_MS = 15 * 60000;
    let waitUntil = 0;

    function paint() {
      const focus = list.contains(document.activeElement) ? [document.activeElement.dataset.plan, document.activeElement.dataset.do] : null;
      list.innerHTML = panel.plans.map((p) => {
        const using = p.id === panel.current, others = panel.plans.filter((o) => o.id !== p.id && o.state === 'ready');
        const v = view(p, { current: panel.current, busy: busy[p.id], others, mac });
        const chooser = choosing === p.id && others.length ? '<fieldset class="plan-choose"><legend>Pip will send your questions and screenshots to a different company.</legend>' +
          others.map((o, i) => '<label><input type="radio" name="other-plan" value="' + o.id + '"' + (i ? '' : ' checked') + '><span><strong>' + esc(o.title) + '</strong><small>Sent to ' + esc(o.company) + '</small></span></label>').join('') +
          '<div class="plan-buttons"><button type="button" class="primary" data-plan="' + p.id + '" data-do="switch">Switch</button><button type="button" class="quiet" data-plan="' + p.id + '" data-do="stay">Stay on ' + esc(p.short) + '</button></div></fieldset>' : '';
        return '<article class="plan-tile' + (using ? ' using' : '') + '" aria-label="' + esc(p.title) + (using ? ', in use' : '') + '"><div class="plan-head"><strong>' + esc(p.title) + '</strong>' +
          '<span class="plan-word ' + (v.tone || '') + '" role="status">' + (v.dots ? '<span class="plan-dots" aria-hidden="true"><i></i><i></i><i></i></span>' : icon(v.tone)) + esc(v.word) + '</span></div>' +
          '<p>' + esc(v.text) + '</p>' + (v.steps ? '<ol>' + v.steps.map((s) => '<li>' + esc(s) + '</li>').join('') + '</ol>' : '') +
          (notes[p.id] && p.state !== 'off' ? '<p class="plan-said" role="status">' + esc(notes[p.id]) + '</p>' : '') +
          (chooser || (v.buttons.length ? '<div class="plan-buttons">' + v.buttons.map((x) => '<button type="button" class="' + (x.main ? 'primary' : 'quiet') + '" data-plan="' + p.id + '" data-do="' + x.do + '">' + esc(x.label) + '</button>').join('') + '</div>' : '')) + '</article>';
      }).join('');
      if (focus) { const again = list.querySelector('[data-plan="' + focus[0] + '"][data-do="' + focus[1] + '"]') || list.querySelector('[data-plan="' + focus[0] + '"]'); if (again) again.focus(); }
    }

    async function refresh() {
      const mine = ++seq, next = await api.plans();
      if (mine !== seq) return;
      panel = next;
      for (const p of panel.plans) {
        if (busy[p.id] === 'install' && (p.managed ? p.own : p.state !== 'not_installed')) {
          busy[p.id] = '';
          if (p.managed) notes[p.id] = 'OpenCode is in Terminal too. Open a new Terminal window and type opencode.';
        }
        if (busy[p.id] === 'terminal-sign-in' && p.state === 'ready') busy[p.id] = '';
      }
      paint();
      const waiting = Object.values(busy).some((x) => x === 'install' || x === 'terminal-sign-in');
      clearTimeout(poll);
      if (waiting && Date.now() < waitUntil) poll = setTimeout(() => refresh().catch(() => {}), 3000);
    }

    async function test(id) {
      notes[id] = ''; busy[id] = 'testing'; paint();
      try {
        const r = await api.planTest(id);
        notes[id] = r.ok ? 'It answered in ' + (r.ms / 1000).toFixed(1) + ' s.' : (r.message || 'It did not answer.');
      } finally { busy[id] = ''; await refresh(); }
      // The tile already says it in its own words.
      const p = panel.plans.find((x) => x.id === id);
      if (p && p.state !== 'ready') { notes[id] = ''; paint(); }
    }
    async function terminal(id, what, wait) {
      notes[id] = ''; await api.planTerminal(id, what);
      busy[id] = wait; waitUntil = Date.now() + WAIT_MS; paint(); await refresh();
    }
    api.on('home:free-progress', text => {
      const tile = panel.plans.find(p => p.id === 'opencode');
      if (!tile) return;
      if (!text) {
        if (!busy.opencode) run(refresh);
        return;
      }
      tile.state = 'setting_up';
      tile.progress = text;
      paint();
    });
    async function setup(id, download) {
      notes[id] = ''; busy[id] = 'setup'; paint();
      try {
        const r = await api.setupFree(download);
        // needsDownload: the tile says so itself, with the size and the button.
        notes[id] = r.ok ? 'The free model answered. You’re ready to go.' : r.needsDownload ? '' : r.message;
      } finally { busy[id] = ''; await refresh(); }
    }
    const acts = {
      setup: (id) => setup(id, false),
      download: (id) => setup(id, true),
      'cancel-free': async () => { await api.cancelFree(); },
      use: async (id) => { panel = await api.planUse(id); notes[id] = ''; paint(); },
      test,
      install: (id) => terminal(id, 'install', 'install'),
      update: (id) => terminal(id, 'update', 'update'),
      'terminal-sign-in': (id) => terminal(id, 'signIn', 'terminal-sign-in'),
      'sign-in': async (id) => {
        notes[id] = ''; busy[id] = 'signing'; paint();
        let r;
        try { r = await api.planSignIn(id); }
        finally { if (busy[id] === 'signing') busy[id] = ''; await refresh(); }
        if (!r.ok && !r.canceled) { notes[id] = r.message; paint(); }
      },
      cancel: async (id) => { busy[id] = ''; await api.planSignInCancel(id); await refresh(); },
      other: async (id) => { choosing = id; paint(); const first = list.querySelector('.plan-choose input'); if (first) first.focus(); },
      stay: async () => { choosing = ''; paint(); },
      switch: async () => { const pick = list.querySelector('.plan-choose input:checked'); choosing = ''; if (pick) await acts.use(pick.value); },
    };
    list.addEventListener('click', (e) => {
      const button = e.target.closest('button[data-do]');
      if (button) run(() => acts[button.dataset.do](button.dataset.plan), button);
    });
    return { refresh, stopWaiting: () => clearTimeout(poll) };
  }

  const out = { view, mount };
  if (typeof module !== 'undefined' && module.exports) module.exports = out; else root.JustClickPlans = out;
})(typeof window !== 'undefined' ? window : globalThis);
