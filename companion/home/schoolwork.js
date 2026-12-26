// Settings, Schoolwork: the student's level and what each class allows.
// The levels and rules come from companion/src/tutor/rules.js with the settings
// (_school), so this page never keeps a list of its own.
(function () {
  'use strict';
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };

  // save(patch) -> the settings as they were kept. say(text) is the page's short "Saved." note.
  function create({ el, save, say }) {
    let tutor = null, school = null, shown = '';
    const patch = (p, words) => save({ tutor: { ...tutor, ...p } }).then((s) => { if (s && s.tutor) paint(s); say(words || 'Saved.'); });

    // A row of choices with one picked: real radio buttons, so the arrow keys work.
    function choices(name, label, options, value, pick) {
      const set = make('fieldset', 'sw-choices');
      set.appendChild(make('legend', 'sw-hidden', label));
      for (const [id, o] of Object.entries(options)) {
        const l = make('label', 'sw-choice'), i = make('input');
        i.type = 'radio'; i.name = name; i.value = id; i.checked = id === value;
        i.addEventListener('change', () => { if (i.checked) pick(id); });
        l.append(i, make('span', '', o.label));
        set.appendChild(l);
      }
      return set;
    }
    function row(title, note, control, extra) {
      const r = make('div', 'row sw-row'), t = make('div', 'row-text', title);
      if (note) t.appendChild(make('small', '', note));
      r.append(t, control);
      if (extra) r.appendChild(extra);
      return r;
    }

    function paint(s) {
      if (!s || !s.tutor || !s._school) return;
      const key = JSON.stringify([s.tutor, s._school]);
      if (key === shown) return;
      shown = key; tutor = s.tutor; school = s._school;
      const at = document.activeElement && el.contains(document.activeElement) ? document.activeElement : null;
      const held = at && at.name ? at.name + '|' + at.value : null;
      const typed = [...el.querySelectorAll('.sw-add input')].map((i) => i.value);
      const { classes } = tutor;
      const setRule = (i, rule) => patch({ classes: classes.map((c, k) => (k === i ? { ...c, rule } : c)) }, classes[i].name + ': ' + school.rules[rule].label.toLowerCase() + '.');
      const kids = [
        row('Your level', 'Sets how Pip explains things.', choices('sw-level', 'Your level', school.levels, tutor.level, (level) => patch({ level }))),
        make('h4', 'sw-title', 'School rules'),
        make('p', 'muted', 'Match these to each syllabus. Pip can\'t read the rules for you.'),
      ];
      const kinds = make('dl', 'sw-kinds');
      for (const r of Object.values(school.rules)) { const d = make('div'); d.append(make('dt', '', r.label), make('dd', '', r.about)); kinds.appendChild(d); }
      kids.push(kinds, row('Default', classes.length ? 'Any class not listed here.' : 'All your schoolwork, until you add a class.', choices('sw-default', 'Rule for any class not listed', school.rules, tutor.defaultRule, (defaultRule) => patch({ defaultRule }))));
      classes.forEach((c, i) => {
        const x = make('button', 'sw-remove', 'Remove'); x.type = 'button'; x.setAttribute('aria-label', 'Remove ' + c.name);
        x.addEventListener('click', () => patch({ classes: classes.filter((_, k) => k !== i) }, c.name + ' removed.'));
        kids.push(row(c.name, c.code, choices('sw-class-' + i, 'Rule for ' + c.name, school.rules, c.rule, (rule) => setRule(i, rule)), x));
      });
      const form = make('form', 'sw-add'), name = make('input'), code = make('input'), add = make('button', '', 'Add a class'), note = make('p', 'row-error');
      name.placeholder = 'Class name, like Calculus II'; name.setAttribute('aria-label', 'Class name'); name.maxLength = 40;
      code.placeholder = 'Code, like MATH 122'; code.setAttribute('aria-label', 'Class code, if it has one'); code.maxLength = 40;
      name.value = typed[0] || ''; code.value = typed[1] || '';
      add.type = 'submit'; note.hidden = true; note.setAttribute('role', 'alert');
      const refuse = (text) => { note.textContent = text; note.hidden = false; name.focus(); };
      form.append(name, code, add, note);
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const n = name.value.replace(/\s+/g, ' ').trim();
        if (!n) { refuse('Type the name of the class first.'); return; }
        if (classes.some((c) => c.name.toLowerCase() === n.toLowerCase())) { refuse(n + ' is already here.'); return; }
        if (classes.length >= school.maxClasses) { refuse('That is the most classes Pip can keep. Remove one first.'); return; }
        const next = { name: n, code: code.value.trim(), rule: tutor.defaultRule };
        name.value = ''; code.value = '';
        patch({ classes: classes.concat(next) }, n + ' added.').then(() => { const i = el.querySelector('.sw-add input'); if (i) i.focus(); });
      });
      kids.push(form, make('p', 'muted sw-how', 'Pip knows the class when its name or code is in the window\'s title. When it isn\'t, he asks.'));

      const loud = make('label', 'check', 'Read hints aloud '), box = make('input'); box.type = 'checkbox'; box.checked = tutor.voice;
      loud.prepend(box); loud.appendChild(make('small', '', 'The sentence being read is lit up on the lesson card.'));
      box.name = 'sw-voice'; box.addEventListener('change', () => patch({ voice: box.checked }));
      const size = make('select'); size.name = 'sw-size'; size.setAttribute('aria-label', 'Text size on the lesson card');
      for (const [px, label] of [[15, 'Small'], [18, 'Medium'], [21, 'Large'], [24, 'Largest']]) { const o = make('option', '', label); o.value = String(px); size.appendChild(o); }
      size.value = String([15, 18, 21, 24].reduce((a, b) => (Math.abs(b - tutor.textSize) < Math.abs(a - tutor.textSize) ? b : a)));
      size.addEventListener('change', () => patch({ textSize: Number(size.value) }));
      kids.push(loud, row('Text size', 'On the lesson card.', size));
      el.replaceChildren(...kids);
      if (held) { const back = [...el.querySelectorAll('input[name],select[name]')].find((i) => i.name + '|' + i.value === held) || el.querySelector('[name="' + held.split('|')[0] + '"]:checked'); if (back) back.focus(); }
    }
    return { paint };
  }
  window.JcSchoolwork = { create };
})();
