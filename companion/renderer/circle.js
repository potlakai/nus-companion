// Circle something and ask: the layer the person draws on (Control+Shift+T on a Mac).
//
// Main takes its picture of the screen first, then says start. The screen dims a little, the
// pointer turns into a cross, and one stroke (or a click) is the whole job: the stroke goes to
// main, the screen comes back, and the person's line stays, dashed and tagged "You", until Pip
// answers or it is cancelled. Pip's own marks (marks.js) are solid and orange, so the two never
// look alike. Nothing drawn here is kept.
//
// While drawing, this layer takes every click (overUIAt in renderer.js), so none reaches the page
// underneath. It gives up by itself after IDLE_MS with nothing drawn, so it can not hold the mouse.
(function (root) {
  'use strict';

  const IDLE_MS = 20000;
  const TAP_PX = 10;               // a stroke that never leaves this square is a click
  const MAX_SENT = 240;            // points sent to main; a long stroke is thinned to this
  const NS = 'http://www.w3.org/2000/svg';

  const span = (pts) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
  };
  const isTap = (pts) => { const b = span(pts); return b.w < TAP_PX && b.h < TAP_PX; };
  function thin(pts, max) {
    if (pts.length <= max) return pts.slice();
    const out = [];
    for (let i = 0; i < max; i++) out.push(pts[Math.round(i * (pts.length - 1) / (max - 1))]);
    return out;
  }
  const pathOf = (pts) => pts.map(([x, y], i) => (i ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1)).join(' ');
  // The ring a click gets: round the line of words main found under it.
  function ringRound(r) {
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2, rx = r.w / 2 + 12, ry = r.h / 2 + 8, pts = [];
    for (let i = 0; i <= 48; i++) { const a = -2.4 + i / 48 * Math.PI * 2; pts.push([cx + rx * Math.cos(a), cy + ry * Math.sin(a)]); }
    return pts;
  }

  // done({ id, points, tap }), points in CSS pixels; cancel(id) when it gave up or was called off.
  function createLayer(doc, { done, cancel }) {
    let el = null, id = null, drawing = false, held = null, pts = [], idle = null;
    const add = (tag, cls, parent, ns) => { const n = ns ? doc.createElementNS(NS, tag) : doc.createElement(tag); n.setAttribute('class', cls); parent.appendChild(n); return n; };

    function build() {
      el = doc.createElement('div');
      el.id = 'circle-layer';
      const svg = add('svg', 'cl-ink', el, true);
      el.under = add('path', 'cl-under', svg, true);
      el.line = add('path', 'cl-line', svg, true);
      el.tag = add('span', 'cl-tag', el); el.tag.textContent = 'You'; el.tag.hidden = true;
      el.hint = add('div', 'cl-hint', el); el.hint.setAttribute('role', 'status');
      el.hintText = add('b', '', el.hint); el.hintMore = add('span', '', el.hint);
      el.addEventListener('pointerdown', down);
      el.addEventListener('pointermove', move);
      el.addEventListener('pointerup', up);
      el.addEventListener('pointercancel', () => { held = null; draw([]); wait(); });
      doc.body.appendChild(el);
    }
    function draw(list) {
      pts = list;
      const d = pathOf(pts);
      el.under.setAttribute('d', d); el.line.setAttribute('d', d);
    }
    function wait() { clearTimeout(idle); idle = setTimeout(() => { const was = id; end(); cancel(was); }, IDLE_MS); }
    function down(e) {
      if (!drawing || e.button !== 0 || held != null) return;
      e.preventDefault();
      wait();   // held still for that long, the release was lost: the screen comes back
      held = e.pointerId;
      try { el.setPointerCapture(held); } catch (_) { /* a pointer already gone */ }
      draw([[e.clientX, e.clientY]]);
    }
    function move(e) {
      if (held !== e.pointerId) return;
      // The button is already up and nothing said so: that was the end of the stroke.
      if (e.buttons === 0) { up(e); return; }
      wait();
      const last = pts[pts.length - 1];
      if (Math.hypot(e.clientX - last[0], e.clientY - last[1]) < 2) return;
      draw(pts.concat([[e.clientX, e.clientY]]));
    }
    function up(e) {
      if (held !== e.pointerId) return;
      clearTimeout(idle);
      held = null;
      const tap = isTap(pts);
      rest();
      if (tap) draw([]); else tag();
      done({ id, points: thin(pts.length ? pts : [[e.clientX, e.clientY]], MAX_SENT), tap });
    }
    // The stroke is in: the screen comes back and clicks reach the page again.
    function rest() { drawing = false; el.classList.remove('drawing'); }
    function tag() {
      const b = span(pts);
      el.tag.hidden = false;
      el.tag.style.left = Math.max(6, b.x - 12) + 'px';
      el.tag.style.top = (b.y > 40 ? b.y - 32 : b.y + b.h + 10) + 'px';
    }
    function start(p) {
      if (!el) build();
      id = p.id; held = null; drawing = true;
      draw([]);
      el.tag.hidden = true;
      el.hintText.textContent = p.missed ? 'Nothing there to read' : 'Circle one thing';
      el.hintMore.textContent = p.missed ? 'Try again around some words or a picture. Esc to cancel.' : 'Drag around it, or just click it. Esc to cancel.';
      el.classList.add('drawing');
      wait();
    }
    // A click found something: the ring goes round it, so the person sees what Pip took.
    function ring(forId, rect) { if (!el || forId !== id || drawing) return; draw(ringRound(rect)); tag(); }
    function end() {
      clearTimeout(idle);
      id = null; held = null; drawing = false;
      if (el) { el.remove(); el = null; }
    }
    return { start, ring, end, get drawing() { return drawing; }, get id() { return id; } };
  }

  const api = { createLayer, thin, isTap, ringRound, span, IDLE_MS, TAP_PX, MAX_SENT };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.JcCircle = api;
})(typeof window !== 'undefined' ? window : globalThis);
