// Turns a scene (companion/src/draw/scene.js) into SVG on the lesson card. It draws
// only the shapes it knows, puts words in as text, and takes colours from
// drawing.css, so nothing that came from a model is ever read as markup.
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.JcDrawing = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const NS = 'http://www.w3.org/2000/svg';
  const n = (v) => (Number.isFinite(v) ? v : 0);
  const path = (d) => d.map((c) => (/^[MLCQZ]$/.test(c[0]) ? c[0] + c.slice(1).map(n).join(' ') : '')).join('');

  // fresh: draw it in, stroke by stroke. Someone who asked for less motion sees it whole at once (drawing.css).
  function draw(scene, { doc = document, fresh = false } = {}) {
    const make = (tag, attrs) => { const e = doc.createElementNS(NS, tag); for (const k of Object.keys(attrs)) e.setAttribute(k, attrs[k]); return e; };
    const svg = make('svg', { viewBox: '0 0 ' + n(scene.w) + ' ' + n(scene.h), width: n(scene.w), height: n(scene.h), role: 'img', class: 'dr' + (fresh ? ' dr-fresh' : '') });
    svg.setAttribute('aria-label', scene.alt);
    const total = scene.items.length;
    scene.items.forEach((i, k) => {
      const ink = 'dr-' + String(i.ink).replace(/[^a-z0-9]/g, '');
      let e = null;
      if (i.t === 'path') {
        e = make('path', { d: path(i.d), class: ink + ' ' + (i.fill === 'solid' ? 'dr-solid' : i.fill === 'soft' ? 'dr-soft' : 'dr-line') + (i.dash ? ' dr-dash' : ''), 'stroke-width': n(i.w) });
        if (!i.fill && !i.dash) e.setAttribute('pathLength', 1);
      } else if (i.t === 'dot') {
        e = make('circle', { cx: n(i.x), cy: n(i.y), r: n(i.r), class: ink + ' ' + (i.soft ? 'dr-soft' : i.open ? 'dr-open' : 'dr-solid'), 'stroke-width': i.open ? n(i.w) : 0 });
      } else if (i.t === 'text') {
        e = make('text', { x: n(i.x), y: n(i.y + i.size * 0.35), 'font-size': n(i.size), 'text-anchor': i.align === 'start' ? 'start' : i.align === 'end' ? 'end' : 'middle', class: ink + ' dr-text' + (i.strong ? ' dr-strong' : '') });
        let up = 0;
        for (const r of i.runs) {
          const s = make('tspan', r.k ? { 'font-size': n(i.size * 0.7) } : {}), want = r.k === 'sub' ? 0.22 : r.k === 'sup' ? -0.38 : 0;
          if (want !== up) s.setAttribute('dy', n((want - up) * i.size));
          up = want; s.textContent = r.t; e.appendChild(s);
        }
      }
      if (!e) return;
      if (fresh) e.style.setProperty('--dr-at', Math.round(k / Math.max(1, total) * 900) + 'ms');
      svg.appendChild(e);
    });
    return svg;
  }
  return { draw, path };
});
