'use strict';
// What Pip knows about the person, in Settings: groups that open and close, a
// search box and a filter by where a note came from. The groups and the words
// of each row come from src/memory-groups.js; this only draws them.
(function (root) {
  const FEW = 10;   // With this many notes or fewer on show, every group is open; with this many in all, no search box.
  const EMPTY = '<p class="empty">Nothing saved yet. Add a fact below, or say "remember ..." to Pip.</p>';

  // The groups that hold something, in their set order: [{ id, title, facts }].
  function sort(panel, { source = '', search = '' } = {}) {
    const words = search.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (f, title) => { const t = (title + ' ' + f.label + ' ' + f.text).toLowerCase(); return words.every((w) => t.includes(w)); };
    return (panel.groups || []).map((g) => ({ ...g, facts: (panel.facts || []).filter((f) => f.group === g.id && (!source || (f.sources || []).includes(source)) && hit(f, g.title)) }))
      .filter((g) => g.facts.length);
  }
  // Where the notes came from, most first: [['ChatGPT', 30], ['You told Pip', 4]].
  function sourcesOf(facts) {
    const n = new Map();
    for (const f of facts) for (const s of f.sources || []) n.set(s, (n.get(s) || 0) + 1);
    return [...n].sort((a, b) => b[1] - a[1]);
  }
  const count = (n) => n + (n === 1 ? ' note' : ' notes');

  function groupsHtml(groups, isOpen, esc) {
    return groups.map((g) => '<details class="note-group" data-group="' + esc(g.id) + '"' + (isOpen(g) ? ' open' : '') + '><summary><strong>' + esc(g.title) + '</strong><span class="note-count" aria-label="' + count(g.facts.length) + '">' + g.facts.length + '</span></summary><ul>'
      + g.facts.map((f) => '<li class="item-head"><p>' + (f.label ? '<span class="note-label">' + esc(f.label) + '</span>' : '') + esc(f.text) + '</p><button data-memory-remove="' + esc(f.id) + '" class="quiet" aria-label="Forget: ' + esc((f.label ? f.label + ', ' : '') + f.text) + '">Forget</button></li>').join('')
      + '</ul></details>').join('');
  }

  function mount({ list, esc }) {
    let panel = { facts: [], groups: [] }, source = '', search = '', known = null;
    const open = new Map();   // group id -> what the person last chose, kept while the page is up
    const $ = (s) => list.querySelector(s);

    function paintGroups() {
      const groups = sort(panel, { source, search });
      const few = groups.reduce((n, g) => n + g.facts.length, 0) <= FEW;
      $('.note-groups').innerHTML = groups.length ? groupsHtml(groups, (g) => Boolean(search) || (open.has(g.id) ? open.get(g.id) : few), esc)
        : '<p class="empty">No note matches that.</p>';
      const shown = new Set(groups.flatMap((g) => g.facts.map((f) => f.id))).size;
      $('.note-total').textContent = search || source ? count(shown) + ' shown' : count(shown);
    }
    function paint(next) {
      panel = { facts: next.facts || [], groups: next.groups || [] };
      // One note just added: its group opens and nothing filters it out, so it can be seen.
      const fresh = known ? panel.facts.filter((f) => !known.has(f.id)) : [];
      if (fresh.length === 1) { open.set(fresh[0].group, true); source = search = ''; }
      known = new Set(panel.facts.map((f) => f.id));
      if (!panel.facts.length) { source = search = ''; list.innerHTML = EMPTY; return; }
      const from = sourcesOf(panel.facts);
      if (!from.some(([s]) => s === source)) source = '';
      const many = panel.facts.length > FEW;
      if (!many) search = '';
      const chip = (name, words) => '<button type="button" data-note-source="' + esc(name) + '" aria-pressed="' + (source === name) + '">' + esc(words) + '</button>';
      list.innerHTML = (many ? '<input type="search" class="note-search" placeholder="Search your notes" aria-label="Search your notes">' : '')
        + (from.length > 1 ? '<div class="note-sources" role="group" aria-label="Where notes came from">' + chip('', 'All') + from.map(([s, n]) => chip(s, s + ' ' + n)).join('') + '</div>' : '')
        + '<p class="muted note-line"><span class="note-total" role="status"></span>' + (from.length === 1 ? '<span>' + esc(from[0][0] === 'You told Pip' ? 'All told to Pip by you' : 'All from ' + from[0][0]) + '</span>' : '') + '</p><div class="note-groups"></div>';
      if (many) { $('.note-search').value = search; $('.note-search').oninput = (e) => { search = e.target.value.trim(); paintGroups(); }; }
      paintGroups();
    }
    list.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-note-source]');
      if (chip) {
        source = chip.dataset.noteSource;
        for (const b of list.querySelectorAll('[data-note-source]')) b.setAttribute('aria-pressed', String(b === chip));
        paintGroups();
        return;
      }
      // A search opens every group for as long as it lasts; only a press is a choice.
      const head = e.target.closest('summary');
      if (head && !search) { const g = head.parentElement; open.set(g.dataset.group, !g.open); }
    });
    // The keyboard stays in place after Forget: on the next note, else the one before, else the top.
    function after(button) {
      const all = [...list.querySelectorAll('.note-group[open] [data-memory-remove]')], i = all.indexOf(button), to = all[i + 1] || all[i - 1];
      return to ? to.dataset.memoryRemove : '';
    }
    function focus(id) {
      const b = [...list.querySelectorAll('[data-memory-remove]')].find((x) => x.dataset.memoryRemove === id) || $('summary');
      if (b) b.focus({ preventScroll: true });
    }
    return { paint, after, focus };
  }

  const api = { mount, sort, sourcesOf };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JustClickNotes = api;
})(typeof window !== 'undefined' ? window : globalThis);
