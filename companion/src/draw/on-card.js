// Between the tutor and the window: a drawing block leaves as shapes, not as the
// description it came in. Working one out can take a moment the first time, so the
// card goes up with a space for it and is sent again when it is ready.
'use strict';

const KEEP = 40;

// draw(raw) -> { ok, scene } ; send(view)
function drawnViews({ draw, send, log = () => {} }) {
  const done = new Map();
  let latest = 0, ids = 0;
  const swap = (view) => {
    let waiting = false;
    const body = view.body.flatMap((b) => {
      if (!b || b.type !== 'drawing') return [b];
      if (b.wait) return [{ type: 'drawing', wait: true }];
      const key = JSON.stringify(b.draw), hit = done.get(key);
      if (!hit) { waiting = true; return [{ type: 'drawing', wait: true }]; }
      return hit.scene ? [{ type: 'drawing', id: hit.id, scene: hit.scene }] : [];
    });
    return { view: { ...view, body }, waiting };
  };
  return function show(view) {
    const mine = ++latest;
    if (!view || !Array.isArray(view.body) || !view.body.some((b) => b && b.type === 'drawing')) { send(view); return Promise.resolve(); }
    const first = swap(view);
    send(first.view);
    if (!first.waiting) return Promise.resolve();
    const todo = [...new Set(view.body.filter((b) => b && b.type === 'drawing' && !b.wait).map((b) => JSON.stringify(b.draw)))].filter((k) => !done.has(k));
    return Promise.all(todo.map(async (key) => {
      let r;
      try { r = await draw(JSON.parse(key)); } catch (e) { r = { ok: false, why: e.message }; }
      if (!r.ok) log('left out: ' + r.why);
      done.set(key, { id: ++ids, scene: r.ok ? r.scene : null });
      while (done.size > KEEP) done.delete(done.keys().next().value);
    })).then(() => { if (mine === latest) send(swap(view).view); });   // anything newer on the card, or a closed one, wins
  };
}

module.exports = { drawnViews };
