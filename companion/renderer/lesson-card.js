// The lesson card: homework hints as text that stays beside the work.
//
// It draws what the tutor sends (tutor:view, companion/src/tutor/session.js) and
// says back what was pressed. It holds no lesson of its own: the answer never
// reaches this page before it is asked for, so there is nothing here to peek at.
// Every word goes in as text, never as HTML: it was read off a screen.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JcLessonCard = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  // ---- maths, from the plain text a model writes to something readable ----------
  const NAMES = new Set('sin cos tan sec csc cot arcsin arccos arctan sinh cosh tanh ln log exp lim max min sup inf det gcd lcm mod deg dim ker rank tr Re Im Pr Var Cov if and or so then for all with where let when is not since from to by as of the in on at are a an Br Cl Na Li Mg Ca Zn THF DMF DMSO'.split(' '));
  const SYMBOLS = [
    [/<=>/g, '⇔'], [/<->/g, '↔'], [/=>/g, '⇒'], [/->/g, '→'], [/<=/g, '≤'], [/>=/g, '≥'], [/!=/g, '≠'], [/\+\/?-/g, '±'],
    [/\bsqrt\s*(?=\()/gi, '√'], [/\bint(?:egral)?\s*(?=[(\[_^])/g, '∫'], [/\binf(?:inity|ty)\b/gi, '∞'], [/\bpi\b/g, 'π'], [/\btheta\b/g, 'θ'],
    [/\*\*/g, '^'], [/\s*\*\s*/g, ' · '], [/(^|[\s(=,+·/≤≥≠<>√^{\d\w)])-(?=[\s\d\w(√∫π∞])/g, '$1−'],
  ];
  // Prose keeps its hyphens ("u-substitution") and its words; only what is plainly maths changes.
  const PROSE = [[/<=/g, '≤'], [/>=/g, '≥'], [/!=/g, '≠'], [/->/g, '→'], [/\bsqrt\s*(?=\()/gi, '√'], [/(^|[\s(=^{])-(?=\d|[a-z]\b)/g, '$1−'], [/ - /g, ' − ']];
  const root = () => (typeof self !== 'undefined' ? self : globalThis).JcDrawing;
  const swap = (text, table) => table.reduce((t, [re, to]) => t.replace(re, to), String(text));

  // Chemistry: "CH3CH2OH" stands up straight with its counts below the line. Two or more
  // elements or groups, and a digit or a two-letter element, so "AB" and "C2" stay maths.
  const PART = '(?:Me|Et|Pr|Bu|Ph|Ac|Ts|Ms|Tf|Bn|Ar|Li|Na|Mg|Al|Si|Cl|Ca|Cr|Mn|Fe|Co|Ni|Cu|Zn|Br|Ag|Pd|Sn|Os|Pt|Hg|Pb|[HDBCNOFPSKIRX])';
  const FORMULA = new RegExp('(?<![A-Za-z0-9])[\\[(]*' + PART + '(?:[()\\[\\]=≡]*' + PART + '|\\d+|[()\\[\\]](?=[\\dA-Z()\\[\\]]|\\)))*\\)?\\d*(?![A-Za-z0-9])', 'g');
  const ALONE = /^(?:[HDNOF]2|Cl2|Br2|I2|O3|OH|HF|HI|KOH|KCN|HCN|CO|CN|NH|CH)$/;
  function isFormula(t) {
    if (ALONE.test(t)) return true;
    const parts = t.match(new RegExp(PART, 'g')) || [];
    return parts.length >= 2 && (/\d/.test(t) || parts.some((p) => p.length === 2));
  }
  function chemical(p) {
    if (p.k) return [p];
    const out = [];
    let at = 0;
    for (const m of p.t.matchAll(FORMULA)) {
      if (!isFormula(m[0])) continue;
      if (m.index > at) out.push({ t: p.t.slice(at, m.index) });
      for (const x of m[0].split(/(?<=[A-Za-z)\]])(\d+)/)) if (x) out.push(/^\d+$/.test(x) ? { t: x, k: 'sub', c: true } : { t: x, c: true });
      at = m.index + m[0].length;
    }
    if (at < p.t.length) out.push({ t: p.t.slice(at) });
    return out;
  }

  // "x^(2n+1)" -> [{ t: 'x' }, { t: '2n+1', k: 'sup' }]. Anything it cannot read stays as written.
  function raised(text) {
    const out = [];
    let plain = '';
    const put = (t, k) => { if (plain) { out.push({ t: plain }); plain = ''; } out.push({ t, k }); };
    for (let i = 0; i < text.length; i++) {
      const c = text[i], sub = c === '_';
      if ((c !== '^' && !sub) || !i || /\s/.test(text[i - 1])) { plain += c; continue; }
      const open = text[i + 1], close = { '(': ')', '{': '}' }[open];
      if (close) {
        let depth = 0, j = i + 1;
        for (; j < text.length; j++) { if (text[j] === open) depth++; else if (text[j] === close && --depth === 0) break; }
        if (j >= text.length) { plain += c; continue; }
        // A power inside a power: a line has no room for a second step up, so squares and cubes use their own characters.
        put(text.slice(i + 2, j).replace(/\^2(?!\d)/g, '²').replace(/\^3(?!\d)/g, '³'), sub ? 'sub' : 'sup'); i = j; continue;
      }
      const m = /^(?:\+|\d?[+−-](?![\w(])|[−-]?(?:\d+(?:\.\d+)?|∞|π|θ)|[−-]?[A-Za-z]|[′'*])/.exec(text.slice(i + 1));
      if (!m) { plain += c; continue; }
      put(m[0], sub ? 'sub' : 'sup'); i += m[0].length;
    }
    if (plain) out.push({ t: plain });
    return out.flatMap(chemical).map(({ t, k, c }) => ({ t: k === 'sup' ? t.replace(/-/g, '−') : t, ...(k ? { k } : {}), ...(c ? { c } : {}) }));
  }
  const plainParts = (parts) => parts.map(({ t, k }) => (k ? { t, k } : { t }));
  // One line of working. Single letters lean, as in a textbook; names such as sin stand up.
  function mathParts(line) {
    const text = swap(line, SYMBOLS);
    if (prose(text)) return { prose: true, parts: plainParts(raised(swap(line, PROSE))) };
    const parts = [];
    for (const p of raised(text)) {
      if (p.c) { parts.push({ t: p.t, ...(p.k ? { k: p.k } : {}) }); continue; }
      for (const t of p.t.split(/([A-Za-z]+)/).filter(Boolean)) {
        const word = /^[A-Za-z]+$/.test(t), italic = word && !NAMES.has(t) && t.length <= 3 || word && t === 'a';
        parts.push({ t, ...(p.k ? { k: p.k } : {}), ...(italic ? { i: true } : {}) });
      }
    }
    return { prose: false, parts };
  }
  // Two or more ordinary words: a sentence that happens to have maths in it.
  function prose(text) { return (String(text).replace(FORMULA, (t) => (isFormula(t) ? ' ' : t)).match(/\b[A-Za-z]{3,}\b/g) || []).filter((w) => !NAMES.has(w)).length >= 2; }
  const proseParts = (text) => plainParts(raised(swap(text, PROSE)));

  // ---- the card -------------------------------------------------------------------
  const ICONS = {
    voice: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11"/>',
    mute: '<path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5zM16 9.5l5 5M21 9.5l-5 5"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    send: '<path d="M12 19V5M6 11l6-6 6 6"/>',
    stop: '<rect x="6.5" y="6.5" width="11" height="11" rx="2" fill="currentColor"/>',
    yes: '<circle cx="12" cy="12" r="9"/><path d="M8 12.3l2.7 2.7L16 9.6"/>',
    no: '<path d="M12 4L2.8 20h18.4zM12 10v4.5M12 17.2v.1"/>',
    unsure: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 7.8v.1"/>',
    bigger: '<path d="M14 5h5v5M19 5l-6 6M10 19H5v-5M5 19l6-6"/>',
    smaller: '<path d="M19 10h-5V5M14 10l6-6M5 14h5v5M10 14l-6 6"/>',
    waiting: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5V12l3 2"/>',
  };
  const POSE_WORDS = { celebrating: 'Pip celebrating', confused: 'Pip, unsure' };
  const EDGE = 12, WIDTH = 404, WIDE = 700;

  function create({ el, nus, stop, changed = () => {} }) {
    let view = null, drag = null, placed = null, spoken = '', rectKey = '', wide = false, drawn = 0;
    const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
    // The paths above are this file's own; nothing from a view comes near innerHTML.
    const icon = (name) => { const s = make('span', 'lc-icon'); s.setAttribute('aria-hidden', 'true'); s.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">' + ICONS[name] + '</svg>'; return s; };
    const fill = (node, parts) => { for (const p of parts) { const n = make(p.k || (p.i ? 'i' : 'span'), p.k && p.i ? 'lc-i' : '', p.t); node.appendChild(n); } return node; };
    const act = (action, text) => { if (nus.tutor) nus.tutor(text == null ? { action } : { action, text }); };
    const button = (cls, label, onClick) => {
      const b = make('button', cls, label); b.type = 'button';
      // A click with the mouse hands the keyboard back to their document; a key press keeps its place here.
      b.addEventListener('click', (e) => { onClick(e); if (e.detail > 0 && document.activeElement !== input) { b.blur(); if (nus.releaseKeys) nus.releaseKeys(); } });
      return b;
    };
    const iconButton = (cls, name, label, onClick) => { const b = button('lc-round ' + cls, null, onClick); b.setAttribute('aria-label', label); b.title = label; b.appendChild(icon(name)); return b; };

    const head = make('header', 'lc-head'), names = make('div', 'lc-names');
    const title = make('h2', 'lc-title'), sub = make('p', 'lc-sub');
    names.append(title, sub);
    const voice = iconButton('lc-voice', 'voice', 'Read aloud', () => act('voice'));
    head.append(names, voice, iconButton('', 'close', 'Close this card', () => act('close')));
    const body = make('div', 'lc-body'), live = make('p', 'lc-live');
    live.setAttribute('role', 'status'); live.setAttribute('aria-live', 'polite');
    const foot = make('form', 'lc-foot'), row = make('div', 'lc-ask');
    const input = make('input', 'lc-input'); input.type = 'text'; input.maxLength = 500; input.autocomplete = 'off';
    const stopButton = button('lc-stop', 'Stop', () => stop()); stopButton.prepend(icon('stop'));
    const send = iconButton('lc-send', 'send', 'Send', () => {}); send.type = 'submit';
    row.append(input, send);
    const under = make('div', 'lc-under'); under.append(stopButton);
    foot.append(row, under);
    foot.addEventListener('submit', (e) => { e.preventDefault(); const text = input.value.trim(); if (!text) return; input.value = ''; act('ask', text); });
    el.append(head, body, foot, live);
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); stop(); } });

    // ---- where it sits: right of the work, out of Pip's way, wherever it is dragged
    const zoom = () => Math.pow(1.2, (nus.getZoomLevel && nus.getZoomLevel()) || 0);
    function place() {
      if (el.hidden) return;
      const W = window.innerWidth, H = window.innerHeight, w = Math.min(wide ? WIDE : WIDTH, W - EDGE * 2);
      el.style.width = w + 'px';
      const pip = document.querySelector('#orb'), p = pip && pip.getBoundingClientRect();
      const top = placed ? placed.y : Math.min(84, H * 0.1);
      // Pip below the card on its own side: it ends above him.
      const x = placed ? placed.x : W - w - 32;
      const under = p && p.width && !placed && p.right > x && p.left < x + w && p.top > H / 2;
      el.style.maxHeight = Math.max(240, (under ? p.top - 16 : H - EDGE) - (placed ? EDGE : top)) + 'px';
      const h = el.offsetHeight;
      el.style.left = Math.round(Math.max(EDGE, Math.min(W - w - EDGE, x))) + 'px';
      el.style.top = Math.round(Math.max(EDGE, Math.min(H - h - EDGE, top))) + 'px';
      report();
    }
    // Main paints this out of what it reads, so Pip never reads his own card.
    function report() {
      if (!nus.tutor) return;
      const z = zoom(), r = el.getBoundingClientRect();
      const rect = el.hidden ? null : { x: r.left * z, y: r.top * z, w: r.width * z, h: r.height * z };
      const key = JSON.stringify(rect);
      if (key !== rectKey) { rectKey = key; nus.tutor({ action: 'rect', rect }); }
    }
    head.addEventListener('pointerdown', (e) => {
      if (e.button || (e.target.closest && e.target.closest('button'))) return;
      const r = el.getBoundingClientRect();
      drag = { dx: e.clientX - r.left, dy: e.clientY - r.top };
      head.setPointerCapture(e.pointerId); el.classList.add('dragging');
    });
    head.addEventListener('pointermove', (e) => { if (drag) { placed = { x: e.clientX - drag.dx, y: e.clientY - drag.dy }; place(); } });
    const drop = () => { if (!drag) return; drag = null; el.classList.remove('dragging'); if (placed) { const r = el.getBoundingClientRect(); placed = { x: r.left, y: r.top }; } if (nus.releaseKeys && document.activeElement !== input) nus.releaseKeys(); };
    head.addEventListener('pointerup', drop); head.addEventListener('pointercancel', drop);
    window.addEventListener('resize', place);
    if (typeof ResizeObserver === 'function') new ResizeObserver(place).observe(el);

    // ---- drawing a view
    const sentence = (text) => { const s = fill(make('span', 'lc-line'), proseParts(text)); s.dataset.say = text; return s; };
    const mathBox = (lines) => { const box = make('div', 'lc-math'); for (const l of lines) { const m = mathParts(l); box.appendChild(fill(make('div', m.prose ? 'lc-prose' : ''), m.parts)); } return box; };
    // A drawing (drawing.js), with a button that makes the card and the picture bigger.
    function drawing(b) {
      const box = make('div', 'lc-drawing');
      if (!b.scene) { box.classList.add('waiting'); box.appendChild(make('p', 'lc-quiet', 'Drawing')); return box; }
      const fresh = b.id > drawn; if (fresh) drawn = b.id;
      box.appendChild(root().draw(b.scene, { fresh }));
      if (b.scene.caption) box.appendChild(make('p', 'lc-quiet', b.scene.caption));
      const size = iconButton('lc-size', wide ? 'smaller' : 'bigger', wide ? 'Make the drawing smaller' : 'Make the drawing bigger', () => { wide = !wide; el.classList.toggle('wide', wide); draw(view); });
      size.dataset.id = 'size';
      box.appendChild(size);
      return box;
    }
    const BLOCKS = {
      drawing,
      say(b) { const p = make('p', b.role === 'quiet' ? 'lc-quiet' : 'lc-say'); b.text.forEach((t, i) => { if (i) p.append(' '); p.appendChild(sentence(t)); }); return p; },
      math: (b) => mathBox(b.lines),
      note(b) { const p = make('p', 'lc-note', b.text + ' '); if (b.settings) p.appendChild(button('lc-link', 'Change in Settings', () => act('settings'))); return p; },
      answer(b) { const d = make('div', 'lc-answer'); d.append(make('p', 'lc-label', 'Answer'), mathBox([b.text])); if (b.check) d.appendChild(fill(make('p', 'lc-quiet'), proseParts('Check: ' + b.check))); return d; },
    };
    // "Step 2 of 4" for a worked example; how many there are is not known until all are written.
    function steps(s) {
      const d = make('div', 'lc-levels');
      d.appendChild(make('span', 'lc-label', 'Step ' + s.at + (s.of ? ' of ' + s.of : '')));
      if (s.of) { const bar = make('span', 'lc-bar'); bar.setAttribute('aria-hidden', 'true'); for (let i = 1; i <= s.of; i++) bar.appendChild(make('span', i <= s.at ? 'on' : '')); d.appendChild(bar); }
      return d;
    }
    function levels(list) {
      const now = list.find((l) => l.now) || list[0], d = make('div', 'lc-levels');
      const n = (view.body.find((b) => b.n) || {}).n;
      d.appendChild(make('span', 'lc-label', n ? 'Step ' + n : now.label));
      const bar = make('span', 'lc-bar'); bar.setAttribute('role', 'img'); bar.setAttribute('aria-label', 'Help level ' + (list.indexOf(now) + 1) + ' of ' + list.length);
      for (const l of list) bar.appendChild(make('span', l.on ? 'on' : ''));
      d.appendChild(bar);
      return d;
    }
    function checked(lines) {
      const ol = make('ol', 'lc-lines');
      for (const l of lines) {
        const li = make('li', 'lc-' + l.ok), m = mathParts(l.text), tag = make('span', 'lc-tag');
        tag.append(icon(l.ok), l.word);
        li.append(fill(make('span', m.prose ? 'lc-prose' : 'lc-work'), m.parts), tag);
        ol.appendChild(li);
      }
      return ol;
    }
    const pose = (name) => { const i = make('img', 'lc-pose'); i.src = 'pip/' + name + '.png'; i.alt = POSE_WORDS[name] || 'Pip'; i.draggable = false; return i; };
    function actions(list) {
      const d = make('div', 'lc-actions');
      list.forEach((a) => { const b = button(a.tone === 'gold' ? 'lc-gold' : 'lc-button', a.label, () => act(a.id, a.text)); b.disabled = a.off; b.dataset.id = a.id; d.appendChild(b); });
      return d;
    }
    function draw(v) {
      const held = document.activeElement && el.contains(document.activeElement) ? document.activeElement.dataset.id : null;
      const inBody = document.activeElement && body.contains(document.activeElement);
      const again = view && v && view.phase === v.phase && view.label === v.label;
      const top = body.scrollTop;
      view = v;
      if (!v) { wide = false; el.classList.remove('wide'); el.hidden = true; input.value = ''; body.replaceChildren(); live.textContent = ''; spoken = ''; if (el.contains(document.activeElement)) { document.activeElement.blur(); if (nus.releaseKeys) nus.releaseKeys(); } report(); return; }
      el.style.setProperty('--lc-size', v.textSize + 'px');
      title.textContent = v.title; sub.textContent = v.sub; sub.hidden = !v.sub;
      voice.setAttribute('aria-pressed', String(v.voice)); voice.replaceChildren(icon(v.voice ? 'voice' : 'mute'));
      const kids = [];
      if (v.phase === 'class') {
        const list = make('div', 'lc-classes');
        for (const c of v.classes) { const b = button('lc-class', null, () => act('class', c.name)); b.append(make('span', '', c.name), make('small', '', c.rule)); list.appendChild(b); }
        kids.push(list);
      }
      if (v.phase === 'note' && v.pose) kids.push(pose(v.pose));
      if (v.question) kids.push(make('p', 'lc-question', v.question));
      if (v.won) { const w = make('div', 'lc-won'); w.append(pose(v.pose), make('p', 'lc-won-head', v.won.head), make('p', 'lc-quiet', v.won.sub)); kids.push(w); }
      if (v.steps && !v.question) kids.push(steps(v.steps));
      if (v.levels && !v.question) kids.push(levels(v.levels));
      if (v.lines) kids.push(checked(v.lines));
      for (const b of v.body) if (BLOCKS[b.type]) kids.push(BLOCKS[b.type](b));
      if (v.busy) { const b = make('p', 'lc-busy', v.busy), dots = make('span', 'lc-dots'); dots.append(make('i'), make('i'), make('i')); b.append(dots); kids.push(b); }
      if (v.actions.length) kids.push(actions(v.actions));
      body.replaceChildren(...kids);
      body.classList.toggle('centered', Boolean(v.won));
      input.placeholder = v.canAsk ? (v.phase === 'checked' ? 'Ask about your work' : 'Ask about this step') : 'Ask about a problem';
      input.setAttribute('aria-label', input.placeholder);
      row.hidden = v.phase === 'class' || v.phase === 'reading';
      el.hidden = false;
      place();
      // The newest step is what they asked for: it is in view, however many are above it.
      const now = body.querySelector('.lc-say');
      if (!again || !now || v.steps) body.scrollTop = 0;   // a worked step starts with its drawing
      else { body.scrollTop = top; if (body.scrollHeight > body.clientHeight) body.scrollTop = Math.max(0, now.offsetTop - 56); }
      const back = held && body.querySelector('[data-id="' + held + '"]:not(:disabled)');
      if (back) back.focus(); else if (inBody) { const first = body.querySelector('button:not(:disabled)'); if (first) first.focus(); }
      const words = v.busy || [v.won ? v.won.head : '', ...v.body.filter((b) => b.type === 'say' && (b.role === 'now' || v.phase === 'checked')).flatMap((b) => b.text)].filter(Boolean).join(' ') || v.title;
      if (live.textContent !== words) live.textContent = words;
      light();
    }
    // The sentence being said is lit up on the card.
    function light() { for (const s of body.querySelectorAll('.lc-line')) s.classList.toggle('said', Boolean(spoken) && s.dataset.say === spoken); }
    if (nus.on) nus.on('tutor:view', (v) => { draw(v); changed(); });
    return {
      draw, place, busy: () => Boolean(view && view.busy),
      said(key) { const k = String(key); spoken = k.startsWith('tutor:') ? k.slice(6) : ''; light(); },
      speaking(on) { if (!on && spoken) { spoken = ''; light(); } },
    };
  }

  return { create, mathParts, proseParts, raised };
});
