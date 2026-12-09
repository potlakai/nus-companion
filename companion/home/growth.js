// My growth (Companion 0.1.43): the speaking coach's page in the dashboard.
// It holds no state of its own: everything comes from the main process through
// the home:growth:* calls (the design notes, section 7), and the
// page writes nothing itself. Every change goes out as a call.
//
// Shape of this file, like now.js: the logic is plain functions that build the
// month grid, the markers a day gets, the day panel, the chart's points and the
// HTML strings, so the tests run them in Node. create() wires them to the page.
//
// Every word from the view goes through esc(). Practice words, typed changes
// and notes are never logged and never sent anywhere but back to main.
(function (root) {
  'use strict';

  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const READ = 'Nūs’s read';
  const tag = (kind) => '<span class="g-tag' + (kind === 'read' ? ' read' : '') + '">' + (kind === 'read' ? READ : 'measured') + '</span>';

  // ---- words -----------------------------------------------------------------

  const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  const LENGTHS = [1, 3, 5, 10];
  const FOCUS = { point: 'Getting to the point', shorter: 'Saying it shorter', steady: 'A steady pace', story: 'Telling it as a story' };
  const TONE = { gentle: 'Gentle', plain: 'Plain', direct: 'Direct' };
  const CUES = [['work', 'After a long stretch at the computer'], ['drift', 'When I drift to a feed'], ['morning', 'In the morning']];
  const KIND = {
    goal: 'Goal', focus: 'Focus', topic: 'What exercises are about', minutes: 'Length', cues: 'Offer moments',
    frequency: 'How often', window: 'Times', tone: 'Feedback tone', pause: 'Pause', resume: 'Back after a pause',
    coach_on: 'Coaching on', coach_off: 'Coaching off', note_corrected: 'Note marked not right',
    objective_met: 'Objective met', reassess_due: 'Check-in due',
    objective_added: 'Objective added', objective_removed: 'Objective removed', objective_paused: 'Objective paused',
    objective_resumed: 'Objective resumed', objective_primary: 'Main objective', objective_edited: 'Objective reworded',
  };
  // Lines with no Change back: ones that record something that happened, the
  // on, off and back-from-a-pause lines, which the switch and the pause box below
  // own, and every objective line, which the objective cards own.
  const NO_BACK = new Set(['objective_met', 'reassess_due', 'note_corrected', 'coach_on', 'coach_off', 'resume',
    'objective_added', 'objective_removed', 'objective_paused', 'objective_resumed', 'objective_primary', 'objective_edited']);
  // INTERFACES-V2 section 3: the nine kinds and their labels. custom is the person's own words.
  const KINDS = [['pitching', 'Pitching'], ['storytelling', 'Storytelling'], ['public_speaking', 'Public speaking'], ['interviews', 'Interviews'],
    ['conversation', 'Everyday conversation'], ['ideas', 'Explaining ideas'], ['professional', 'Work conversations'], ['on_your_feet', 'Thinking on your feet']];
  const MAX_OBJECTIVES = 8;
  const CHIPS = [['generic', 'Too generic'], ['timing', 'Bad timing'], ['relevance', 'Not relevant'], ['misheard', 'Misheard me'], ['technical', 'Technical problem'], ['other', 'Something else']];
  const SOURCE = { you: 'From you', nus: READ, measured: 'Measured' };
  const FILTERS = [['all', 'All changes'], ['important', 'Important'], ['small', 'Small: length, how often, times, tone'], ['temporary', 'Temporary']];
  const GOAL_EXAMPLES = ['Explain my work clearly', 'Get to the point in meetings', 'Tell a story well', 'Speak up in class'];
  // The data text, word for word the same as on the set-up card.
  const DATA_TEXT = 'Your voice is turned into text on this computer and the sound is not saved. The text of each round, with what you said you want to work on, goes to the AI service your Nūs uses (the built-in one, or your own key) for feedback; what they keep follows their rules, not ours. Nūs keeps your numbers, the feedback and one short quote from you, on this computer only. You can see and delete all of it in My Nūs.';

  // ---- days --------------------------------------------------------------------
  // Calendar days are the strings the view gives ("2026-12-03"). They are read
  // from their three numbers, so a time zone can never move a day.

  function parseDay(s) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
    if (!m) return null;
    const y = +m[1], mo = +m[2], d = +m[3];
    const t = new Date(Date.UTC(y, mo - 1, d));
    if (t.getUTCMonth() !== mo - 1 || t.getUTCDate() !== d) return null;
    return { y, m: mo, d, utc: t };
  }
  const weekdayIndex = (s) => { const p = parseDay(s); return p ? (p.utc.getUTCDay() + 6) % 7 : 0; }; // Monday 0
  function fullDay(s) {
    const p = parseDay(s); if (!p) return '';
    return p.utc.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  }
  function shortDay(s) {
    const p = parseDay(s); if (!p) return '';
    return p.utc.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  }
  // "Today" as a calendar day, from a clock the caller hands in.
  function localDay(ms) {
    const d = new Date(ms);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  const isFuture = (day, today) => !!today && String(day) > String(today);

  // The month a view shows, as "YYYY-MM": the month most of its days are in.
  function monthKey(month) {
    const days = (month && Array.isArray(month.days)) ? month.days : [];
    const first = days.find((d) => d && d.inMonth) || days[0];
    return first && parseDay(first.day) ? String(first.day).slice(0, 7) : null;
  }
  function shiftMonth(key, delta) {
    const m = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
    if (!m) return null;
    const t = new Date(Date.UTC(+m[1], +m[2] - 1 + delta, 1));
    return t.getUTCFullYear() + '-' + String(t.getUTCMonth() + 1).padStart(2, '0');
  }

  // ---- the living calendar -----------------------------------------------------

  // The markers one day gets, in a fixed order. A planned thing is never drawn
  // as done: a day after today never gets the practice, change or small-change
  // marker, only the hollow one for what is coming. Small changes (length, how
  // often, times, tone) show only with "Show changes" on.
  function dayMarks(cell, opts) {
    const o = opts || {}, c = cell || {};
    const future = isFuture(c.day, o.today);
    const marks = [];
    if (!future && Number(c.practice) > 0) marks.push('practice');
    if (!future && c.change) marks.push('change');
    if (!future && c.minorChange && o.showChanges) marks.push('minor');
    if (c.paused) marks.push('paused');
    if (c.upcoming) marks.push('upcoming');
    return marks;
  }

  function dayAria(cell, marks, today) {
    const parts = [];
    if (cell.day === today || cell.today) parts.push('today');
    const n = Number(cell.practice) || 0;
    if (marks.includes('practice')) parts.push(n === 1 ? '1 practice session' : n + ' practice sessions');
    if (marks.includes('change')) parts.push('an important change');
    if (marks.includes('minor')) parts.push('a small change');
    if (marks.includes('paused')) parts.push('offers paused');
    if (marks.includes('upcoming')) parts.push('something planned');
    return fullDay(cell.day) + ': ' + (parts.length ? parts.join(', ') : 'nothing recorded');
  }

  // Weeks of seven, Monday first. Days outside the month are kept as dim
  // numbers with no markers; empty slots are null. With an objective picked,
  // a day's practice is that objective's count from byObjective, so the filter
  // works the same whether or not main already filtered the view.
  function monthGrid(month, opts) {
    const o = opts || {};
    const all = ((month && Array.isArray(month.days)) ? month.days : []).filter((d) => d && parseDay(d.day));
    const days = o.objective ? all.map((d) => Object.assign({}, d, { practice: Number((d.byObjective || {})[o.objective]) || 0 })) : all;
    const todayCell = days.find((d) => d.today);
    // The view's own today wins (main worked it out in the person's time zone); the clock is the fallback.
    const today = todayCell ? todayCell.day : (o.today || null);
    const cells = [];
    for (let i = 0, lead = days.length ? weekdayIndex(days[0].day) : 0; i < lead; i++) cells.push(null);
    for (const d of days) {
      const inMonth = d.inMonth !== false;
      const marks = inMonth ? dayMarks(d, { today, showChanges: !!o.showChanges }) : [];
      cells.push({ day: d.day, num: parseDay(d.day).d, inMonth, today: d.day === today, future: isFuture(d.day, today), practice: Number(d.practice) || 0, marks, label: dayAria(d, marks, today) });
    }
    while (cells.length % 7) cells.push(null);
    const weeks = [];
    for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
    // The pause bar runs across the days in a row: mark where each run starts and ends.
    for (const w of weeks) w.forEach((c, i) => {
      if (!c || !c.marks.includes('paused')) return;
      const prev = w[i - 1], next = w[i + 1];
      c.pauseStart = !(prev && prev.marks.includes('paused'));
      c.pauseEnd = !(next && next.marks.includes('paused'));
    });
    return { label: (month && month.label) || '', key: monthKey(month), today, weeks };
  }

  function renderCalendar(grid, selected) {
    const head = '<div class="g-wd" aria-hidden="true">' + WEEKDAYS.map((w) => '<span>' + w + '</span>').join('') + '</div>';
    const rows = grid.weeks.map((w) => '<div class="g-week" role="row">' + w.map((c) => {
      if (!c) return '<span class="g-cell blank" role="gridcell" aria-hidden="true"></span>';
      if (!c.inMonth) return '<span class="g-cell out" role="gridcell" aria-hidden="true"><b>' + c.num + '</b></span>';
      const cls = ['g-cell'].concat(c.marks.map((m) => 'm-' + m), c.today ? ['today'] : [], c.future ? ['future'] : [], c.pauseStart ? ['p-start'] : [], c.pauseEnd ? ['p-end'] : [], c.day === selected ? ['selected'] : []).join(' ');
      const dots = c.marks.filter((m) => m !== 'paused').map((m) => '<i class="g-mk ' + m + '"></i>').join('');
      return '<span role="gridcell"><button type="button" class="' + cls + '" data-g-day="' + esc(c.day) + '" aria-label="' + esc(c.label) + '"' + (c.day === selected ? ' aria-pressed="true"' : ' aria-pressed="false"') + '><b>' + c.num + '</b><span class="g-mks" aria-hidden="true">' + dots + '</span></button></span>';
    }).join('') + '</div>').join('');
    return head + '<div class="g-grid" role="grid" aria-label="' + esc(grid.label || 'Practice calendar') + '">' + rows + '</div>';
  }

  function legend(showChanges) {
    const items = [['practice', 'Practice'], ['change', 'Important change'], ['paused', 'Paused'], ['upcoming', 'Planned']];
    if (showChanges) items.push(['minor', 'Small change']);
    return items.map(([k, l]) => '<span class="g-lg"><i class="g-mk ' + k + '" aria-hidden="true"></i>' + l + '</span>').join('');
  }

  // ---- press a day ---------------------------------------------------------------

  // Sessions, then Changes, then Upcoming, each under its own heading, and only
  // the headings that have something. A day after today shows no Sessions or
  // Changes heading at all: those are things that happened.
  function dayPanel(dayView, opts) {
    const o = opts || {}, v = dayView || {};
    const future = isFuture(v.day, o.today);
    const sections = [];
    const sessions = future ? [] : (Array.isArray(v.sessions) ? v.sessions : []);
    const changes = future ? [] : (Array.isArray(v.changes) ? v.changes : []);
    const upcoming = Array.isArray(v.upcoming) ? v.upcoming : [];
    if (sessions.length) sections.push({ id: 'sessions', heading: 'Sessions', items: sessions });
    if (changes.length) sections.push({ id: 'changes', heading: 'Changes', items: changes });
    if (upcoming.length) sections.push({ id: 'upcoming', heading: 'Upcoming', items: upcoming });
    const emptyLine = sections.length ? '' : future ? 'Nothing planned for this day.' : 'No practice and no changes on this day.';
    return { day: v.day, title: fullDay(v.day), paused: !!v.paused, future, sections, emptyLine };
  }

  const spoken = (sec) => { const s = Math.round(Number(sec) || 0); return s >= 60 ? Math.floor(s / 60) + ' min' + (s % 60 ? ' ' + (s % 60) + ' s' : '') : s + ' s'; };
  const clock = (at) => { const m = /T(\d{2}):(\d{2})/.exec(String(at || '')); if (!m) return ''; const h = +m[1]; return ((h % 12) || 12) + ':' + m[2] + (h < 12 ? ' am' : ' pm'); };

  function sessionHtml(s, usefulOpen) {
    const id = esc(s.id), f = s.feedback || {}, me = s.measures || {};
    const plan = Number(s.plan) || Number(s.minutes) || 0, mins = Number(s.minutes) || 0;
    // A session with no credit is listed so it can be seen and deleted, never as practice done.
    const none = s.credit === 'none';
    const length = none ? (plan ? 'planned ' + plan + ' minute' + (plan === 1 ? '' : 's') : 'planned') : plan && mins && mins !== plan ? mins + ' of ' + plan + ' minutes' : (mins || plan) + ' minute' + ((mins || plan) === 1 ? '' : 's');
    const ended = s.credit === 'partial' ? ', ended early' : none ? ', not counted' : '';
    const turns = Number(s.turns) || 0;
    const meta = [clock(s.at), length + ended, turns ? turns + (turns === 1 ? ' turn' : ' turns') : ''].filter(Boolean).join(' · ');
    let body = '';
    // Which objective and which scene. A session whose objective was removed stays, named as such.
    if ('objectiveLabel' in s) body += '<p class="g-which">' + (s.objectiveLabel ? esc(s.objectiveLabel) : '<span class="muted">Removed objective</span>') + (s.scenario ? ', with ' + esc(s.scenario) : '') + '</p>';
    if (s.objective) body += '<p class="g-obj">Aim this time: ' + esc(s.objective) + '</p>';
    if (none) body += '<p class="muted g-none">' + (s.fail === 'mic' ? 'The microphone stopped, so this was not counted as practice.' : s.fail === 'speech' ? 'Nothing could be written down, so this was not counted as practice.' : 'Under 30 seconds were spoken, so this was not counted as practice.') + '</p>';
    else if (f.source === 'ai' && (f.well || f.try)) {
      body += '<div class="g-fb">' + tag('read') + (f.well ? '<p>' + esc(f.well) + '</p>' : '') + (f.evidence && f.evidence !== 'none' ? '<p class="g-quote">“' + esc(f.evidence) + '”</p>' : '') + (f.try ? '<p>Next time: ' + esc(f.try) + '</p>' : '') + '</div>';
    } else {
      body += '<p class="muted">No feedback from your AI this time, so Nūs kept only the measures.</p>';
    }
    // 0.1.43 shows the word count only: speaking time and pauses are kept and hidden until checked on real voices.
    if (me.words) body += '<p class="g-meas">' + me.words + (me.words === 1 ? ' word ' : ' words ') + tag('measured') + '</p>';
    let useful;
    if (s.useful === 'yes') useful = '<p class="muted">You said this was useful.</p>';
    else if (s.useful === 'no' && usefulOpen !== s.id) useful = '<p class="muted">You said this was not useful.</p>';
    else if (none) useful = '';
    else if (usefulOpen === s.id) useful = '<div class="g-useful" role="group" aria-label="What was wrong"><span class="muted">What was wrong? (optional)</span>' + CHIPS.map(([k, l]) => '<button type="button" data-g-chip="' + k + '" data-g-session="' + id + '">' + l + '</button>').join('') + '</div>';
    else useful = '<div class="g-useful" role="group" aria-label="Was this useful?"><span class="muted">Was this useful?</span><button type="button" data-g-useful="yes" data-g-session="' + id + '">Yes</button><button type="button" data-g-useful="no" data-g-session="' + id + '">Not really</button></div>';
    return '<li class="g-sess"><div class="item-head"><p><strong>' + esc(s.exercise || 'Practice') + '</strong><br><small class="muted">' + esc(meta) + '</small></p><button type="button" class="quiet" data-g-session-delete="' + id + '">Delete</button></div>' + body + useful + '</li>';
  }

  function renderDayPanel(panel, opts) {
    const o = opts || {};
    let h = '<h3 class="g-day-title">' + esc(panel.title) + '</h3>';
    if (panel.paused) h += '<p class="g-paused-line">Offers were paused on this day.</p>';
    for (const s of panel.sections) {
      h += '<section class="g-day-sec" data-g-sec="' + s.id + '"><h4>' + s.heading + '</h4><ul class="n-list g-day-list">';
      if (s.id === 'sessions') h += s.items.map((x) => sessionHtml(x, o.usefulOpen)).join('');
      else if (s.id === 'changes') h += s.items.map((c) => '<li><span>' + esc(c.text || KIND[c.kind] || '') + '</span><span>' + esc(KIND[c.kind] || '') + '</span></li>').join('');
      else h += s.items.map((u) => '<li class="g-up"><span><i class="g-mk upcoming" aria-hidden="true"></i>' + esc(u.text || KIND[u.kind] || '') + '</span><span>planned</span></li>').join('');
      h += '</ul></section>';
    }
    if (panel.emptyLine) h += '<p class="muted g-day-empty">' + panel.emptyLine + '</p>';
    return h;
  }

  // ---- the trend chart -------------------------------------------------------------

  // Points for one SVG line, or null when the chart is not drawn: only when the
  // view says show, and with two or more points. Spaced by date, and the axis
  // starts at zero so a small change is not drawn as a big one.
  function trendChart(trend, size) {
    const t = trend || {};
    const pts = (Array.isArray(t.points) ? t.points : []).filter((p) => parseDay(p.day) && Number.isFinite(Number(p.value)));
    if (t.show !== true || pts.length < 2) return null;
    const W = (size && size.width) || 320, H = (size && size.height) || 120, P = (size && size.pad) || 16;
    const t0 = parseDay(pts[0].day).utc.getTime(), t1 = parseDay(pts[pts.length - 1].day).utc.getTime();
    const max = Math.max(...pts.map((p) => Number(p.value))) * 1.15 || 1;
    const span = t1 - t0 || 1;
    const points = pts.map((p, i) => {
      const x = pts.length === 1 ? W / 2 : P + ((parseDay(p.day).utc.getTime() - t0) / span) * (W - 2 * P);
      const y = H - P - (Number(p.value) / max) * (H - 2 * P);
      return { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10, day: p.day, value: Number(p.value), i };
    });
    const d = points.map((p, i) => (i ? 'L' : 'M') + p.x + ' ' + p.y).join(' ');
    const what = t.metric === 'fillers' ? 'Fillers per minute, as heard' : 'Pauses per minute, measured';
    const label = what + ': ' + points.map((p) => shortDay(p.day) + ', ' + p.value).join('; ') + '.';
    return { width: W, height: H, pad: P, points, d, label, max };
  }

  function renderTrend(trend) {
    const t = trend || {};
    const caption = t.caption || (t.show ? 'A rough guide, not a score.' : 'Your trend shows after three sessions.');
    const c = trendChart(t);
    if (!c) return '<p class="g-caption">' + esc(caption) + '</p>';
    const svg = '<svg class="g-chart" viewBox="0 0 ' + c.width + ' ' + c.height + '" role="img" aria-label="' + esc(c.label) + '">'
      + '<line class="g-axis" x1="' + c.pad + '" y1="' + (c.height - c.pad) + '" x2="' + (c.width - c.pad) + '" y2="' + (c.height - c.pad) + '"/>'
      + '<path class="g-line" d="' + c.d + '"/>'
      + c.points.map((p) => '<circle class="g-pt" cx="' + p.x + '" cy="' + p.y + '" r="3"/>').join('')
      + '<text class="g-ax" x="' + c.pad + '" y="' + (c.height - 2) + '">' + esc(shortDay(c.points[0].day)) + '</text>'
      + '<text class="g-ax" x="' + (c.width - c.pad) + '" y="' + (c.height - 2) + '" text-anchor="end">' + esc(shortDay(c.points[c.points.length - 1].day)) + '</text>'
      + '</svg>';
    return '<figure class="g-fig">' + svg + '<figcaption class="g-caption">' + esc(caption) + ' ' + tag('measured') + '</figcaption></figure>';
  }

  // ---- changes -----------------------------------------------------------------

  function filterChanges(changes, filter) {
    const rows = (Array.isArray(changes) ? changes : []).slice().sort((a, b) => (String(a.day) < String(b.day) ? 1 : String(a.day) > String(b.day) ? -1 : 0));
    if (filter === 'important') return rows.filter((c) => c.major);
    if (filter === 'small') return rows.filter((c) => !c.major);
    if (filter === 'temporary') return rows.filter((c) => c.temp);
    return rows;
  }
  const canChangeBack = (c) => !!c && c.active === true && !NO_BACK.has(c.kind);

  function renderChanges(changes, filter) {
    const rows = filterChanges(changes, filter);
    if (!rows.length) return '<p class="empty g-empty">' + ((Array.isArray(changes) && changes.length) ? 'No changes of this kind.' : 'Nothing changed yet. When you change a preference, by talking or here, it shows up in this list.') + '</p>';
    return '<ul class="n-list g-changes">' + rows.map((c) => {
      const meta = [shortDay(c.day), KIND[c.kind] || '', c.temp && c.until ? 'until ' + shortDay(c.until) : '', c.active === false ? 'no longer in effect' : ''].filter(Boolean).join(' · ');
      return '<li class="' + (c.major ? 'major' : 'minor') + '"><span>' + esc(c.text || KIND[c.kind] || '') + '<br><small class="muted">' + esc(meta) + '</small></span>'
        + (canChangeBack(c) ? '<button type="button" class="quiet" data-g-change-back="' + esc(c.id) + '">Change back</button>' : '<span></span>') + '</li>';
    }).join('') + '</ul>';
  }

  // ---- preferences -------------------------------------------------------------------

  const opt = (v, l, cur) => '<option value="' + esc(v) + '"' + (String(v) === String(cur) ? ' selected' : '') + '>' + esc(l) + '</option>';

  // The moments this computer can really offer at: no drift row where the focus guard cannot
  // hold a feed (a Mac, or the guard off). canDrift comes from the host's capabilities.
  function cuesFor(view) { return (view && view.canDrift === false) ? CUES.filter(([k]) => k !== 'drift') : CUES; }

  function renderPrefs(view) {
    const v = view || {}, p = v.prefs || {}, cues = p.cues || {}, w = p.window || {};
    const pause = p.pauseUntil ? '<p class="g-paused-line">Paused. Offers come back on ' + esc(fullDay(p.pauseUntil)) + '. <button type="button" class="quiet" data-g-resume>Resume now</button></p>' : '';
    return pause + '<div class="g-prefs-grid">'
      + '<label class="field">Length<select data-pref="minutes">' + LENGTHS.map((m) => opt(m, m + (m === 1 ? ' minute' : ' minutes'), p.minutes)).join('') + '</select></label>'
      + '<label class="field">Focus<select data-pref="focus">' + Object.entries(FOCUS).map(([k, l]) => opt(k, l, v.focus)).join('') + '</select></label>'
      + '<label class="field">Feedback tone<select data-pref="tone">' + Object.entries(TONE).map(([k, l]) => opt(k, l, p.tone)).join('') + '</select></label>'
      + '<label class="field">Offers a day<select data-pref="maxPerDay">' + opt(1, 'At most one', p.maxPerDay) + opt(2, 'At most two', p.maxPerDay) + '</select></label>'
      + '<label class="field wide">Exercises about<input type="text" data-pref="topic" maxlength="120" placeholder="Anything" value="' + esc(v.topic || '') + '"></label>'
      + '<div class="field g-window"><span>Offer only between</span><input type="time" data-pref="from" aria-label="Offer only after" value="' + esc(w.from || '') + '"><span>and</span><input type="time" data-pref="to" aria-label="Offer only before" value="' + esc(w.to || '') + '"></div>'
      + '<label class="field">Pause offers until<input type="date" data-pref="pauseUntil" value="' + esc(p.pauseUntil || '') + '"></label>'
      + '</div><div class="g-cues"><p class="card-label">When Nūs may offer practice</p>'
      + cuesFor(v).map(([k, l]) => '<label class="check"><input type="checkbox" data-cue="' + k + '"' + (cues[k] !== false ? ' checked' : '') + '>' + l + '</label>').join('')
      + '<label class="check"><input type="checkbox" data-pref="moreThanOne"' + (p.moreThanOne ? ' checked' : '') + '>More than one practice a day <small>Off, offers stop for the day once you have practised.</small></label>'
      + '<p class="muted">Practice you start yourself is always there, whatever these say.</p></div>';
  }

  // The patch one control sends to growth:prefs:set.
  function prefPatch(el, prefs) {
    const p = prefs || {}, key = el.dataset && (el.dataset.pref || (el.dataset.cue ? 'cue' : ''));
    if (key === 'cue') return { cues: Object.assign({ work: true, drift: true, morning: true }, p.cues || {}, { [el.dataset.cue]: !!el.checked }) };
    if (key === 'minutes' || key === 'maxPerDay') return { [key]: Number(el.value) };
    if (key === 'focus' || key === 'tone') return { [key]: el.value };
    if (key === 'topic') return { topic: String(el.value || '').trim() || null };
    if (key === 'moreThanOne') return { moreThanOne: !!el.checked };
    if (key === 'pauseUntil') return { pauseUntil: el.value || null };
    if (key === 'from' || key === 'to') {
      const w = Object.assign({ from: null, to: null }, p.window || {}, { [key]: el.value || null });
      return { window: w.from || w.to ? w : null };
    }
    return null;
  }

  function renderAskList(canAsk) {
    const rows = Array.isArray(canAsk) ? canAsk : [];
    if (!rows.length) return '<p class="muted">Nothing to list on this version yet.</p>';
    return '<ul class="n-list g-ask-list">' + rows.map((r) => '<li><span><b>' + esc(r.title) + '</b><br><small class="muted">' + (r.examples || []).map((e) => '“' + esc(e) + '”').join(' or ') + '</small></span><span></span></li>').join('') + '</ul><p class="muted">Type it in the box below, or say it to the Knot. Say practice or coach in the sentence, so I know it is for me.</p>';
  }

  // ---- development ---------------------------------------------------------------

  function noticedRows(noticed) {
    return (Array.isArray(noticed) ? noticed : []).filter((n) => n && n.status !== 'removed' && !(n.source === 'nus' && !(Number(n.evidence) > 0))).map((n) => {
      const ev = Number(n.evidence) || 0;
      const behind = n.source === 'you' && !ev ? 'You told Nūs' : ev === 1 ? 'Noticed once, in 1 session' : ev + ' sessions behind it' + (n.recurring ? ', recurring' : '');
      const state = n.status === 'corrected' ? 'You said this is not right. Nūs no longer uses it.' : n.status === 'stale' ? 'Not seen lately, so it no longer steers exercises.' : '';
      return { id: n.id, text: n.text, source: SOURCE[n.source] || 'From Nūs', behind, state, canWrong: n.status === 'active' && n.source !== 'you' };
    });
  }

  function renderRemembers(view) {
    const v = view || {};
    // With objectives (v2) their cards hold what you work on; the one goal row is v1's.
    const goal = Array.isArray(v.objectives) ? '' : '<li class="g-goal"><span><b>Your goal</b><br>' + (v.goal ? esc(v.goal) : '<span class="muted">Not set.</span>') + '<br><small class="muted">From you</small></span><button type="button" class="quiet" data-g-goal-edit>Edit</button></li>';
    const rows = noticedRows(v.noticed);
    const notes = rows.map((r) => '<li class="g-note"><span>' + esc(r.text) + '<br><small class="muted">' + esc(r.source) + ' · ' + esc(r.behind) + (r.state ? ' · ' + esc(r.state) : '') + '</small></span><span class="row-actions">'
      + (r.canWrong ? '<button type="button" class="quiet" data-g-note-wrong="' + esc(r.id) + '">Not right</button>' : '')
      + '<button type="button" class="quiet" data-g-note-delete="' + esc(r.id) + '">Delete</button></span></li>').join('');
    return '<ul class="n-list g-remembers">' + goal + notes + '</ul>' + (rows.length ? '' : '<p class="muted g-empty-line">Nothing noticed yet. After a few sessions, what Nūs notices shows here, each with the sessions behind it.</p>');
  }

  function renderObjective(o) {
    if (!o || !o.text) return '<p class="muted">Your first objective is set after your first session.</p>';
    return '<p class="g-objective">' + esc(o.text) + '</p><small class="muted">' + esc(FOCUS[o.focus] || '') + (o.level ? ' · step ' + esc(o.level) + ' of 3' : '') + '</small>';
  }

  function renderMilestones(ms) {
    const rows = Array.isArray(ms) ? ms : [];
    if (!rows.length) return '<p class="muted">Your first one comes with your first session.</p>';
    return '<ul class="n-list">' + rows.map((m) => '<li><span>' + esc(m.text) + '</span><span>' + esc(shortDay(m.day)) + '</span></li>').join('') + '</ul>';
  }

  function renderBaseline(b) {
    const first = b && b.first, latest = b && b.latest;
    if (!first) return '<p class="muted">Your first session is your starting point: the same short prompt, about your goal, 60 seconds.</p>';
    const col = (title, x) => '<div class="g-base-col"><p class="card-label">' + title + ' · ' + esc(shortDay(x.day)) + '</p>' + (Number.isFinite(x.words) ? '<p class="g-words">' + esc(x.words) + ' words ' + tag('measured') + '</p>' : '<p class="g-words muted">Not measured that time.</p>')
      + (Array.isArray(x.lines) && x.lines.length ? '<div class="g-fb">' + tag('read') + x.lines.map((l) => '<p>' + esc(l) + '</p>').join('') + '</div>' : '') + '</div>';
    return '<div class="g-base">' + col('Starting point', first) + (latest ? col('Latest check-in', latest) : '<div class="g-base-col"><p class="card-label">Latest check-in</p><p class="muted">After about five sessions or a week, Nūs asks the same prompt again and puts it here.</p></div>') + '</div>';
  }

  const stat = (b, span, small) => '<div class="n-stat"><b>' + b + '</b><span>' + span + '</span>' + (small ? '<small>' + small + '</small>' : '') + '</div>';
  function renderStats(totals) {
    const t = totals || {};
    const n = (x) => Number(x) || 0;
    return stat(n(t.minutes), 'minutes of practice', 'start to finish') + stat(n(t.sessions), 'session' + (n(t.sessions) === 1 ? '' : 's'), n(t.sessions) ? '' : 'your first is one press away')
      + stat(n(t.days), 'day' + (n(t.days) === 1 ? '' : 's') + ' with practice', '');
  }

  function renderPractice(prefs) {
    const cur = Number(prefs && prefs.minutes) || 3;
    return '<div class="g-lengths" role="group" aria-label="Start a practice">' + LENGTHS.map((m) => '<button type="button" data-g-start="' + m + '"' + (m === cur ? ' class="primary"' : '') + '>' + m + ' min</button>').join('') + '</div><p class="muted">Start to finish, feedback included. The Knot runs it.</p>';
  }

  // Practise something of your own: 20 to 1,500 characters, sent once as a
  // spoken-style request and never kept by the page.
  const OWN_MIN = 20, OWN_MAX = 1500;
  function ownMaterial(text) {
    const t = String(text || '').trim();
    if (t.length < OWN_MIN) return { ok: false, say: 'A little more, please: at least ' + OWN_MIN + ' characters.' };
    if (t.length > OWN_MAX) return { ok: false, say: 'That is longer than ' + OWN_MAX.toLocaleString('en-US') + ' characters. Paste the part you want to practise.' };
    return { ok: true, request: 'practise this: ' + t };
  }

  // ---- objectives (INTERFACES-V2 section 8) -------------------------------------------

  const liveObjectives = (view) => (Array.isArray(view && view.objectives) ? view.objectives : []).filter((x) => x && x.status !== 'removed');
  const plural = (n, one, many) => n + ' ' + (n === 1 ? one : many);

  // One card per objective that is not removed, the main one first. A paused
  // objective offers Resume and never Practise. opts.edit and opts.pause name
  // the card that has its small form open.
  function renderObjectives(view, opts) {
    const o = opts || {};
    const rows = liveObjectives(view).slice().sort((a, b) => (b.primary ? 1 : 0) - (a.primary ? 1 : 0));
    if (!rows.length) return '<p class="muted g-empty-line">Nothing to practise yet. Add an objective below and Nūs builds practice around it.</p>';
    return '<ul class="g-objs-list">' + rows.map((x) => {
      const id = esc(x.id), paused = x.status === 'paused';
      const n = Number(x.sessions) || 0, mins = Number(x.minutes) || 0;
      const head = '<div class="g-objc-head"><h4>' + esc(x.label || x.text) + '</h4>'
        + (x.primary ? '<span class="g-badge main">Main objective</span>' : '')
        + (paused ? '<span class="g-badge paused">' + (x.pausedUntil ? 'Paused until ' + esc(shortDay(x.pausedUntil)) : 'Paused') + '</span>' : '') + '</div>';
      const words = x.text && x.text !== x.label ? '<p class="g-objc-words">“' + esc(x.text) + '”</p>' : '';
      const focus = [x.focusLabel ? 'Focus: ' + esc(x.focusLabel) : '', Number(x.level) ? 'step ' + esc(x.level) + ' of 3' : ''].filter(Boolean).join(' · ');
      const done = n ? 'Last practised ' + esc(shortDay(x.lastDay)) + ' · ' + plural(n, 'session', 'sessions') + ', ' + plural(mins, 'minute', 'minutes') : 'Not practised yet';
      const tryLine = x.lastTry ? '<p class="g-objc-try">Last thing to try: ' + esc(x.lastTry) + '</p>' : '';
      const next = x.next && !paused ? '<p class="muted g-objc-next">Next: ' + esc(x.next) + '</p>' : '';
      let form = '';
      if (o.edit === x.id) form = '<form class="g-say g-objc-form" data-g-obj-edit-form="' + id + '"><label for="g-obj-edit">In your own words</label><div class="g-say-row"><input id="g-obj-edit" maxlength="200" autocomplete="off" value="' + esc(x.text || x.label) + '"><button type="submit" class="primary">Save</button><button type="button" class="quiet" data-g-obj-cancel>Cancel</button></div></form>';
      else if (o.pause === x.id) form = '<form class="g-say g-objc-form" data-g-obj-pause-form="' + id + '"><label for="g-obj-until">Pause until (leave empty to pause until you resume it)</label><div class="g-say-row"><input type="date" id="g-obj-until"' + (o.today ? ' min="' + esc(o.today) + '"' : '') + '><button type="submit" class="primary">Pause</button><button type="button" class="quiet" data-g-obj-cancel>Cancel</button></div></form>';
      const acts = '<div class="row-actions g-objc-acts">'
        + (paused ? '<button type="button" class="primary" data-g-obj-resume="' + id + '">Resume</button>' : '<button type="button" class="primary" data-g-practise="' + id + '">Practise</button>')
        + (paused ? '' : '<button type="button" class="quiet" data-g-obj-pause="' + id + '">Pause</button>')
        + (x.primary || paused ? '' : '<button type="button" class="quiet" data-g-obj-primary="' + id + '">Make main</button>')
        + '<button type="button" class="quiet" data-g-obj-edit="' + id + '">Edit</button>'
        + '<button type="button" class="quiet" data-g-obj-remove="' + id + '">Remove</button></div>';
      return '<li class="g-objc' + (x.primary ? ' is-main' : '') + (paused ? ' paused' : '') + '" data-g-obj="' + id + '">' + head + words
        + (focus ? '<p class="g-objc-meta muted">' + focus + '</p>' : '') + '<p class="g-objc-meta muted">' + done + '</p>' + tryLine + next + acts + form + '</li>';
    }).join('') + '</ul>';
  }

  // Add an objective: one of the kinds not yet there, or the person's own words.
  function renderAddObjective(view) {
    const live = liveObjectives(view);
    if (live.length >= MAX_OBJECTIVES) return '<p class="muted">Eight objectives is the most at once. Remove one to add another.</p>';
    const have = new Set(live.map((x) => x.kind).filter((k) => k !== 'custom'));
    const kinds = KINDS.filter(([k]) => !have.has(k));
    return '<form id="g-obj-add-form" class="g-say g-obj-add"><label for="g-obj-kind">Add an objective</label><div class="g-say-row">'
      + '<select id="g-obj-kind" aria-label="Kind of objective">' + opt('', 'Pick one', '') + kinds.map(([k, l]) => opt(k, l, '')).join('') + opt('custom', 'In my own words', '') + '<option value="" disabled>Language practice (coming soon)</option></select>'
      + '<input id="g-obj-text" maxlength="200" autocomplete="off" placeholder="Or say it in your own words" aria-label="In your own words">'
      + '<button type="submit">Add</button></div><p id="g-obj-add-note" class="muted" role="status" aria-live="polite"></p></form>';
  }

  // What growth:objective:add gets from the form. Words alone make a custom objective.
  function addRequest(kind, text) {
    const t = String(text || '').trim().slice(0, 200);
    const k = kind || (t ? 'custom' : '');
    if (!k) return { ok: false, say: 'Pick one from the list, or write it in your own words.' };
    if (k === 'custom' && !t) return { ok: false, say: 'Write it in your own words, or pick one from the list.' };
    return { ok: true, request: { kind: k, text: t || null } };
  }

  // The recommendation, from facts main worked out: what, the scene, and why.
  function renderRecommend(rec, view) {
    if (!rec || !rec.objective) return '';
    const x = liveObjectives(view).find((y) => y.id === rec.objective);
    if (x && x.status === 'paused') return '';
    return '<p class="card-label">Suggested for today</p><h3 class="g-rec-what">' + esc(rec.label || (x && x.label) || '') + '</h3>'
      + (rec.line ? '<p>' + esc(rec.line) + '</p>' : '') + (rec.why ? '<p class="muted">Why: ' + esc(rec.why) + '</p>' : '')
      + '<button type="button" class="primary" data-g-rec-start="' + esc(rec.objective) + '">Start</button>';
  }

  // Filter chips over the one calendar: All, then one per objective not removed.
  function renderObjectiveFilter(view, current) {
    const live = liveObjectives(view);
    if (live.length < 2) return '';
    const chip = (id, label) => '<button type="button" class="g-chip" data-g-filter="' + esc(id) + '" aria-pressed="' + ((current || '') === id ? 'true' : 'false') + '">' + esc(label) + '</button>';
    return '<div class="g-chips g-objfilter" role="group" aria-label="Show practice for">' + chip('', 'All') + live.map((x) => chip(x.id, x.label || x.text)).join('') + '</div>';
  }

  // "Did it hear me", in plain numbers from the last session.
  function lastCheck(last) {
    if (!last || !last.day) return null;
    const a = Math.round(Number(last.audioSec) || 0), p = Number(last.pieces) || 0, t = Number(last.turns) || 0;
    const parts = [a ? 'Heard ' + plural(a, 'second', 'seconds') + ' in ' + plural(p, 'piece', 'pieces') : 'Heard nothing'];
    if (t) parts.push(plural(t, 'turn', 'turns'));
    if (last.fb === 'ai' && Number.isFinite(Number(last.fbMs)) && last.fbMs !== null) parts.push('feedback in ' + (Number(last.fbMs) / 1000).toFixed(1) + ' s');
    else if (last.fb === 'local') parts.push('feedback from the measures only');
    else if (last.fb === 'none') parts.push('no feedback');
    if (last.fail === 'mic') parts.push('the microphone stopped');
    else if (last.fail === 'speech') parts.push('nothing could be written down');
    return parts.join(', ') + '.';
  }
  function renderLast(last) {
    const line = lastCheck(last);
    if (!line) return '';
    return '<span class="card-label">Last practice check · ' + esc(shortDay(last.day)) + '</span> ' + esc(line) + ' ' + tag('measured');
  }

  // ---- the page's states -----------------------------------------------------------

  // setup: coaching off and nothing kept. off: off, with a history kept and shown.
  // blocked: the maker's off switch or a file Nūs cannot read; history readable,
  // nothing new starts. on: the page.
  function pageState(view) {
    const v = view || {};
    if (v.status === 'unrecognised' || v.status === 'off') return 'blocked';
    const any = (Number(v.totals && v.totals.sessions) || 0) > 0 || (Array.isArray(v.changes) && v.changes.length > 0);
    if (v.on === true) return 'on';
    return any ? 'off' : 'setup';
  }
  function statusLine(view) {
    const v = view || {};
    if (v.status === 'unrecognised') return 'Nūs could not read your practice file, so it left it exactly as it is. Nothing new is saved until that is sorted. You can still export it or delete it below.';
    if (v.status === 'off') return 'Speaking practice is switched off on this version for now. Nothing new starts. Your history stays here, and you can export it or delete it.';
    if (pageState(v) === 'off') return 'Speaking practice is off. No offers and no practice. Your history is kept here.';
    return '';
  }

  function renderSetup(view) {
    const moments = cuesFor(view).length === CUES.length ? 'after a long stretch at the computer, when you drift to a feed, or in the morning' : 'after a long stretch at the computer or in the morning';
    return '<section class="glass card g-setup" aria-labelledby="g-setup-h"><h3 id="g-setup-h">Get better at speaking, a few minutes at a time</h3>'
      + '<p class="muted">Tell Nūs what you want to get better at, in your own words. Now and then it offers a short practice at a good moment, gives three lines of feedback that build on last time, and keeps your progress here. Ordinary asks are untouched.</p>'
      + '<form id="g-setup-form" class="g-say"><label for="g-goal">What do you want to get better at?</label><div class="g-say-row"><input id="g-goal" maxlength="200" autocomplete="off" placeholder="' + esc(GOAL_EXAMPLES[0]) + '"><button type="submit" class="primary">Start speaking practice</button></div>'
      + '<div class="g-chips">' + GOAL_EXAMPLES.map((g) => '<button type="button" class="quiet" data-g-goal-example="' + esc(g) + '">' + esc(g) + '</button>').join('') + '</div></form>'
      + '<p class="muted">To begin: 3 minute sessions, at most two offers a day, ' + moments + '. Each one has its own switch, and you can start a practice yourself any time.</p>'
      + '<p class="g-data">' + DATA_TEXT + '</p>'
      + '<p><button type="button" class="quiet" data-g-ask aria-controls="g-setup-ask" aria-expanded="false">What can I change?</button></p><div id="g-setup-ask" hidden></div></section>';
  }

  function renderEntry(view) {
    const v = view || {}, st = pageState(v), t = v.totals || {};
    if (st === 'setup') return '<div><h3>Speaking practice</h3><p class="muted">Short practice at good moments, feedback that builds on last time, and your progress here. Off until you set it up.</p></div><button type="button" class="primary" data-g-open>Set it up</button>';
    const line = Number(t.sessions) ? t.minutes + ' minutes over ' + t.sessions + ' session' + (Number(t.sessions) === 1 ? '' : 's') + ', on ' + t.days + ' day' + (Number(t.days) === 1 ? '' : 's') + '.' : 'Set up. Your first session shows here.';
    return '<div><h3>My growth</h3><p class="muted">' + esc(st === 'on' ? line : statusLine(v)) + '</p></div><button type="button" data-g-open>Open My growth</button>';
  }

  // ---- the page ---------------------------------------------------------------------

  function create(o) {
    const doc = o.doc, api = o.api, run = o.run || ((fn) => Promise.resolve().then(fn));
    const notice = o.notice || (() => {}), ask = o.confirm || (() => true), now = o.now || (() => 0);
    const $ = (s) => doc.querySelector(s);
    const state = { month: null, objective: null, showChanges: false, filter: 'all', day: null, dayView: null, usefulOpen: null, view: null, pending: null, objEdit: null, objPause: null };

    function today() { return localDay(now()); }
    const minutes = () => Number(state.view && state.view.prefs && state.view.prefs.minutes) || 3;

    function paintCalendar() {
      const v = state.view; if (!v || !v.month) return;
      const grid = monthGrid(v.month, { today: today(), showChanges: state.showChanges, objective: state.objective });
      $('#g-cal-h').textContent = grid.label;
      $('#g-cal').innerHTML = renderCalendar(grid, state.day);
      $('#g-legend').innerHTML = legend(state.showChanges);
      $('#g-objfilter').innerHTML = renderObjectiveFilter(v, state.objective);
    }
    function paintObjectives() {
      const v = state.view || {};
      $('#g-objectives').innerHTML = renderObjectives(v, { edit: state.objEdit, pause: state.objPause, today: today() });
      $('#g-obj-add').innerHTML = renderAddObjective(v);
      const f = state.objEdit ? $('#g-obj-edit') : state.objPause ? $('#g-obj-until') : null; if (f && f.focus) f.focus();
    }
    function paintDay() {
      const box = $('#g-day');
      if (!state.dayView) { box.innerHTML = '<p class="muted">Press a day to see its sessions, changes and what is planned.</p>'; return; }
      box.innerHTML = renderDayPanel(dayPanel(state.dayView, { today: today() }), { usefulOpen: state.usefulOpen });
    }
    function paintPrefs() {
      const v = state.view, box = $('#g-prefs');
      const active = doc.activeElement, key = active && box.contains && box.contains(active) && active.dataset ? (active.dataset.pref || active.dataset.cue) : null;
      box.innerHTML = renderPrefs(v);
      if (key) { const again = box.querySelector('[data-pref="' + key + '"],[data-cue="' + key + '"]'); if (again && again.focus) again.focus(); }
    }
    function paint(v) {
      state.view = v || {};
      const st = pageState(state.view), line = statusLine(state.view);
      $('#g-status').textContent = line; $('#g-status').hidden = !line;
      $('#g-setup').hidden = st !== 'setup';
      $('#g-main').hidden = st === 'setup';
      if (st === 'setup') { $('#g-setup').innerHTML = renderSetup(state.view); return; }
      $('#g-stats').innerHTML = renderStats(state.view.totals);
      $('#g-practice-card').hidden = st !== 'on';
      $('#g-practice').innerHTML = renderPractice(state.view.prefs);
      const last = renderLast(state.view.last); $('#g-last').innerHTML = last; $('#g-last').hidden = !last;
      const rec = st === 'on' ? renderRecommend(state.view.recommend, state.view) : ''; $('#g-recommend').innerHTML = rec; $('#g-rec-card').hidden = !rec;
      paintObjectives();
      paintCalendar(); paintDay(); paintPrefs();
      const ask = $('#g-ask-list'); if (!ask.hidden) ask.innerHTML = renderAskList(state.view.canAsk);
      $('#g-objective').innerHTML = renderObjective(state.view.objective);
      $('#g-remembers').innerHTML = renderRemembers(state.view);
      $('#g-milestones').innerHTML = renderMilestones(state.view.milestones);
      $('#g-baseline').innerHTML = renderBaseline(state.view.baseline);
      $('#g-trend').innerHTML = renderTrend(state.view.trend);
      $('#g-changes').innerHTML = renderChanges(state.view.changes, state.filter);
      $('#g-on').checked = state.view.on === true; $('#g-on').disabled = st === 'blocked';
      $('#g-tips').checked = !(state.view.discovery && state.view.discovery.tipsOff);
    }

    // growth:view takes { month, objective } (INTERFACES-V2 section 8). An older host with no
    // recommend in its view is asked once through growth:recommend.
    async function render() {
      let v = await api.growthView({ month: state.month || null, objective: state.objective || null });
      if (v && typeof v === 'object' && !('recommend' in v) && api.growthRecommend) v = Object.assign({}, v, { recommend: await api.growthRecommend() });
      if (state.objective && !liveObjectives(v).some((x) => x.id === state.objective)) state.objective = null;
      paint(v); if (state.day) await openDay(state.day, true);
    }
    async function openDay(day, keep) {
      state.day = day; if (!keep) state.usefulOpen = null;
      state.dayView = await api.growthDay(day);
      paintDay(); paintCalendar();
    }
    async function paintEntry() { const box = $('#g-entry'); if (!box || !api.growthView) return; box.innerHTML = renderEntry(await api.growthView({ month: null, objective: null })); box.hidden = false; }

    function toggleAsk(btn) {
      const list = doc.querySelector('#' + btn.getAttribute('aria-controls')); if (!list) return;
      const open = list.hidden;
      list.hidden = !open; btn.setAttribute('aria-expanded', String(open));
      if (!open) return;
      list.innerHTML = renderAskList(state.view && state.view.canAsk);
      run(async () => { const rows = await api.growthAskList(); if (Array.isArray(rows)) list.innerHTML = renderAskList(rows); });
    }
    // After any change the page asks for the view again, for the month on screen.
    const after = (text) => async () => { await render(); if (text) notice(text); };

    // One way in for every press on the page.
    function onClick(e) {
      const t = e.target, b = t.closest ? t.closest('button') : null;
      if (!b) return;
      const d = b.dataset;
      if (d.gDay) return run(() => openDay(d.gDay), b);
      if (b.id === 'g-prev' || b.id === 'g-next') { state.month = shiftMonth(state.month || monthKey(state.view && state.view.month), b.id === 'g-prev' ? -1 : 1); state.day = null; state.dayView = null; return run(render, b); }
      if (b.id === 'g-back' && o.openMyNus) return run(() => o.openMyNus(), b);
      if ('gAsk' in d || b.id === 'g-ask') return toggleAsk(b);
      // A length button names no objective: with more than one, the Knot asks which.
      if (d.gStart) return run(async () => { await api.growthStart({ minutes: Number(d.gStart), objective: null }); notice('Starting. The Knot has it.'); }, b);
      if (d.gPractise || d.gRecStart) return run(async () => { await api.growthStart({ minutes: minutes(), objective: d.gPractise || d.gRecStart }); notice('Starting. The Knot has it.'); }, b);
      if ('gFilter' in d) { state.objective = d.gFilter || null; return run(render, b); }
      if (d.gObjResume) return run(() => api.growthObjectiveResume(d.gObjResume).then(after('Back on. You can practise it again.')), b);
      if (d.gObjPause) { state.objPause = d.gObjPause; state.objEdit = null; paintObjectives(); return; }
      if (d.gObjEdit) { state.objEdit = d.gObjEdit; state.objPause = null; paintObjectives(); return; }
      if ('gObjCancel' in d) { state.objEdit = null; state.objPause = null; paintObjectives(); return; }
      if (d.gObjPrimary) return run(() => api.growthObjectivePrimary(d.gObjPrimary).then(after('That is your main objective now.')), b);
      if (d.gObjRemove) return run(async () => {
        const x = liveObjectives(state.view).find((y) => y.id === d.gObjRemove);
        if (!ask('Remove ' + ((x && (x.label || x.text)) || 'this objective') + '? Nūs stops offering practice for it. Its sessions stay in your history as a removed objective until you delete them.')) return;
        if (state.objective === d.gObjRemove) state.objective = null;
        await after('Removed.')(await api.growthObjectiveRemove(d.gObjRemove));
      }, b);
      if ('gResume' in d) return run(() => api.growthPrefsSet({ pauseUntil: null }).then(after('Offers are back.')), b);
      if (d.gGoalExample) { const i = $('#g-goal'); if (i) { i.value = d.gGoalExample; i.focus(); } return; }
      if ('gGoalEdit' in d) {
        const li = b.closest('li'); if (!li) return;
        li.innerHTML = '<form class="g-say g-goal-form" data-g-goal-form><label for="g-goal-edit">Your goal, in your words</label><div class="g-say-row"><input id="g-goal-edit" maxlength="200" value="' + esc(state.view && state.view.goal) + '"><button type="submit" class="primary">Save</button><button type="button" class="quiet" data-g-goal-cancel>Cancel</button></div></form>';
        const i = li.querySelector('input'); if (i && i.focus) i.focus(); return;
      }
      if ('gGoalCancel' in d) { $('#g-remembers').innerHTML = renderRemembers(state.view); return; }
      if (d.gUseful) return run(async () => { await api.growthUseful(d.gSession, d.gUseful, null); state.usefulOpen = d.gUseful === 'no' ? d.gSession : null; await openDay(state.day, true); }, b);
      if (d.gChip) return run(async () => { await api.growthUseful(d.gSession, 'no', d.gChip); state.usefulOpen = null; await openDay(state.day, true); notice('Thanks. Nūs uses that on this computer.'); }, b);
      if (d.gSessionDelete) return run(async () => { if (!ask('Delete this session? Its feedback and measures are removed, and a note that rested only on it goes too. This cannot be undone.')) return; await api.growthSessionDelete(d.gSessionDelete); await render(); notice('Session deleted.'); }, b);
      if (d.gNoteWrong) return run(() => api.growthNoteWrong(d.gNoteWrong).then(after('Marked not right. Nūs will not use it again.')), b);
      if (d.gNoteDelete) return run(async () => { if (!ask('Delete this note? It is removed from this computer.')) return; await after('Note deleted.')(await api.growthNoteDelete(d.gNoteDelete)); }, b);
      if (d.gChangeBack) return run(() => api.growthChangeBack(d.gChangeBack).then(after('Changed back.')), b);
      if (d.gConfirm) return run(async () => { const p = state.pending; state.pending = null; $('#g-say-acts').innerHTML = ''; if (d.gConfirm !== 'yes' || !p) { $('#g-say-note').textContent = 'Nothing changed.'; return; } const r = p.on === false ? await api.growthSet(false) : await api.growthPrefsSet(p); $('#g-say-note').textContent = 'Done.'; await after()(r); }, b);
      if (d.gUndo) return run(async () => { $('#g-say-acts').innerHTML = ''; await after('Changed back.')(await api.growthChangeBack(d.gUndo)); $('#g-say-note').textContent = ''; }, b);
      if ('gOpen' in d && o.openGrowth) return run(() => o.openGrowth(), b);
      if (b.id === 'g-export') return run(async () => { const r = await api.growthExport(); if (r && r.ok) notice('Exported to ' + r.path + '. That file is yours: "Delete all practice data" does not remove it.'); else if (r && r.canceled) return; else notice('Nothing to export yet.'); }, b);
      if (b.id === 'g-reset') return run(async () => { if (!ask('Reset your practice profile? What Nūs has noticed, your objective, your step and your starting point are cleared, and Nūs starts fresh from your next session. This cannot be undone.')) return; await after('Profile reset.')(await api.growthReset()); }, b);
      if (b.id === 'g-delete-all') return run(async () => { if (!ask('Delete all speaking practice data? Every session, note, preference and change line is removed from this computer, backup copy included, and coaching switches off. Export files you saved are yours to delete. This cannot be undone.')) return; state.day = null; state.dayView = null; await after('All speaking practice data deleted.')(await api.growthDeleteAll()); }, b);
    }
    function onChange(e) {
      const t = e.target;
      if (t.id === 'g-show-changes') { state.showChanges = !!t.checked; paintCalendar(); return; }
      if (t.id === 'g-change-filter') { state.filter = t.value; $('#g-changes').innerHTML = renderChanges(state.view && state.view.changes, state.filter); return; }
      if (t.id === 'g-on') return run(async () => { const on = !!t.checked; await after(on ? 'Speaking practice is on.' : 'Speaking practice is off. Your history is kept.')(await api.growthSet(on)); }, t);
      if (t.id === 'g-tips') return run(async () => { await api.growthTips(!!t.checked); notice(t.checked ? 'Tips on.' : 'No more tips.'); }, t);
      if (t.dataset && (t.dataset.pref || t.dataset.cue)) {
        if (t.validity && t.validity.badInput) return;
        const patch = prefPatch(t, state.view && state.view.prefs);
        if (patch) return run(async () => { await after('Saved.')(await api.growthPrefsSet(patch)); }, t);
      }
    }
    function onSubmit(e) {
      const f = e.target;
      if (f.id === 'g-setup-form') { e.preventDefault(); const goal = $('#g-goal').value.trim(); return run(async () => { await after('Speaking practice is on.')(await api.growthSetup({ goal: goal || null })); }, e.submitter); }
      if (f.dataset && 'gGoalForm' in f.dataset) { e.preventDefault(); const goal = f.querySelector('input').value.trim(); if (!goal) return; return run(async () => { await after('Goal saved.')(await api.growthPrefsSet({ goal })); }, e.submitter); }
      if (f.id === 'g-obj-add-form') {
        e.preventDefault();
        const check = addRequest($('#g-obj-kind').value, $('#g-obj-text').value);
        if (!check.ok) { $('#g-obj-add-note').textContent = check.say; return; }
        return run(async () => { await after('Added.')(await api.growthObjectiveAdd(check.request)); }, e.submitter);
      }
      if (f.dataset && f.dataset.gObjEditForm) {
        e.preventDefault();
        const id = f.dataset.gObjEditForm, text = String(f.querySelector('input').value || '').trim();
        if (!text) return;
        return run(async () => { state.objEdit = null; await after('Saved.')(await api.growthObjectiveEdit({ id, text })); }, e.submitter);
      }
      if (f.dataset && f.dataset.gObjPauseForm) {
        e.preventDefault();
        const id = f.dataset.gObjPauseForm, until = f.querySelector('input').value || null;
        return run(async () => { state.objPause = null; await after(until ? 'Paused until ' + fullDay(until) + '.' : 'Paused until you resume it.')(await api.growthObjectivePause({ id, until })); }, e.submitter);
      }
      if (f.id === 'g-own-form') {
        e.preventDefault();
        const box = $('#g-own'), check = ownMaterial(box.value);
        if (!check.ok) { $('#g-own-note').textContent = check.say; return; }
        return run(async () => {
          const r = (await api.growthSay(check.request)) || {};
          box.value = '';
          $('#g-own-note').textContent = r.say || 'Starting. The Knot has it.';
        }, e.submitter);
      }
      if (f.id === 'g-say-form') {
        e.preventDefault();
        const input = $('#g-say'), text = input.value.trim();
        if (!text) return;
        return run(async () => {
          const r = (await api.growthSay(text)) || {};
          $('#g-say-note').textContent = r.say || (r.changed ? 'Changed.' : 'Nothing changed.');
          state.pending = r.confirm && r.confirm.patch ? r.confirm.patch : null;
          $('#g-say-acts').innerHTML = state.pending ? '<button type="button" class="primary" data-g-confirm="yes">Yes, change it</button><button type="button" class="quiet" data-g-confirm="no">No</button>'
            : r.undoId ? '<button type="button" class="quiet" data-g-undo="' + esc(r.undoId) + '">Undo</button>' : '';
          if (r.changed || r.undoId) { input.value = ''; await render(); }
        }, e.submitter);
      }
    }

    const page = $('#view-growth');
    page.addEventListener('click', onClick); page.addEventListener('change', onChange); page.addEventListener('submit', onSubmit);
    const entry = $('#g-entry'); if (entry) entry.addEventListener('click', onClick);

    // home:growth: the file changed (a spoken change, a session, an expiry).
    // The page asks again rather than trust what came with the push.
    function onGrowth() {
      if (o.shown && o.shown() === 'growth') return run(render);
      if (o.shown && o.shown() === 'mynus') return run(paintEntry);
    }
    return { render, paintEntry, onGrowth, openDay, get state() { return state; } };
  }

  const api = {
    parseDay, fullDay, shortDay, localDay, weekdayIndex, monthKey, shiftMonth,
    dayMarks, dayAria, monthGrid, renderCalendar, legend,
    dayPanel, renderDayPanel, trendChart, renderTrend,
    filterChanges, canChangeBack, renderChanges, renderPrefs, prefPatch, renderAskList,
    noticedRows, renderRemembers, renderObjective, renderMilestones, renderBaseline, renderStats, renderPractice,
    renderObjectives, renderAddObjective, addRequest, renderRecommend, renderObjectiveFilter, lastCheck, renderLast,
    pageState, statusLine, renderSetup, renderEntry, ownMaterial, create,
    DATA_TEXT, FOCUS, KIND, KINDS, CHIPS, LENGTHS, MAX_OBJECTIVES,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.NusGrowth = api;
})(typeof window !== 'undefined' ? window : globalThis);
