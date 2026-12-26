'use strict';
// What Hands can do in Excel on a Mac besides clicking: go to cells by their address, and fill them.
// The place is set by Excel itself; the words go in through the keyboard helper as one paste, so one
// Command+Z takes them back; and the cells are read again afterwards, so "done" is known, not guessed.
const { parseRef, span, isExcel } = require('./excel');

const MAX_CELLS = 400;
const MAX_CHARS = 15000;
// Formulas that can send what is in the sheet to a web address, or run something. Words on a sheet
// could ask for one, so Hands never writes them.
const REACHES_OUT = /^[=+@-].*\b(?:WEBSERVICE|IMAGE|HYPERLINK|CALL|REGISTER(?:\.ID)?|RTD|DDE)\s*\(|^[=+@-].*\|.*!/i;
const STOPPED = { ok: false, report: 'stopped' };
const clean = (v) => String(v == null ? '' : v).replace(/[\t\r\n]+/g, ' ').trim();
const clip = (s, n) => (s.length > n ? s.slice(0, n - 1) + '…' : s);
const NO_EXCEL = 'Excel did not answer (a window may be open in it, or macOS may not allow Just Click to control it). Nothing was typed. Look at the screen, or click and type instead';

function sheetActions({ excel, hands, keyTarget, wrongWindow, sleep }) {
  // Stop is asked again after every wait (AGENTS.md).
  const stopped = (ctx) => Boolean(ctx && ctx.stopped && ctx.stopped());
  const elsewhere = (ctx) => (isExcel(ctx && ctx.fg) ? wrongWindow(ctx) : 'Excel is not in front; use open_app for it first');
  // Excel answers while a cell is being typed in, as if it were empty. The focus tells: a text area
  // then, the grid otherwise. Someone's half-typed cell is left alone.
  const EDITING = { ok: false, report: 'a cell is being edited right now, so nothing was typed. Look at the screen; the user may be typing in it' };
  async function editing() {
    try { const r = await hands.request('ax.focused', {}, 900); return Boolean(r && r.element && /^AXText(?:Area|Field)$/.test(String(r.element.role || ''))); } catch (_) { return false; }
  }
  return {
    async cell(args, ctx) {
      const at = parseRef(args.ref);
      if (!at) return { ok: false, report: '"' + clip(clean(args.ref), 30) + '" is not a cell address like B2 or B2:C9' };
      const wrong = elsewhere(ctx);
      if (wrong) return { ok: false, refused: 'window', report: wrong };
      if (await editing()) return EDITING;
      if (stopped(ctx)) return STOPPED;
      const got = await excel.select(at.ref);
      if (stopped(ctx)) return STOPPED;
      if (!got) return { ok: false, report: NO_EXCEL };
      return got.ref === at.ref ? { ok: true, report: at.ref + ' is selected', lookAfter: 100, settle: 400, giveUp: 200 }
        : { ok: false, report: 'Excel selected ' + got.ref + ' instead of ' + at.ref + ' (merged cells?)' };
    },

    async fill(args, ctx) {
      const start = parseRef(args.ref);
      if (!start) return { ok: false, report: '"' + clip(clean(args.ref), 30) + '" is not a cell address like B2' };
      const rows = Array.isArray(args.rows) ? args.rows.map((r) => (Array.isArray(r) ? r : [r]).map(clean)) : [[clean(args.text)]];
      const wide = Math.max(0, ...rows.map((r) => r.length));
      if (!rows.some((r) => r.some(Boolean))) return { ok: false, report: 'nothing to fill in' };
      if (rows.length * wide > MAX_CELLS) return { ok: false, report: 'that is more than ' + MAX_CELLS + ' cells; do it in parts' };
      if (rows.flat().some((v) => REACHES_OUT.test(v))) return { ok: false, report: 'that formula can reach the internet or run something, so I do not write it; the user can type it' };
      for (const r of rows) while (r.length < wide) r.push('');
      const text = rows.map((r) => r.join('\t')).join('\n') + '\n';
      if (text.length > MAX_CHARS) return { ok: false, report: 'that is too much text for one step; do it in parts' };
      const wrong = elsewhere(ctx);
      if (wrong) return { ok: false, refused: 'window', report: wrong };
      const to = span(start.c0, start.r0, start.c0 + wide - 1, start.r0 + rows.length - 1);
      if (await editing()) return EDITING;
      if (stopped(ctx)) return STOPPED;
      const before = await excel.cells(to.ref);
      if (stopped(ctx)) return STOPPED;
      if (!before) return { ok: false, report: NO_EXCEL };
      const full = before.formulas.flat().filter(Boolean).length;
      if (full && args.replace !== true) return { ok: false, report: to.ref + ' already holds something in ' + full + (full === 1 ? ' cell' : ' cells') + '; nothing was typed. Pick empty cells, or add "replace": true only if the user asked to replace them' };
      const corner = span(start.c0, start.r0, start.c0, start.r0);
      const got = await excel.select(corner.ref);
      if (stopped(ctx)) return STOPPED;
      if (!got || got.ref !== corner.ref) return { ok: false, report: got ? 'Excel selected ' + got.ref + ' instead of ' + corner.ref + '; nothing was typed' : NO_EXCEL };
      // The newline at the end makes the helper paste it: typed letter by letter, Excel would finish words by itself.
      const r = await hands.request('keys.text', Object.assign({ text, max: 20000 }, keyTarget(ctx)), 9000);
      if (r && r.refused) return { ok: false, refused: r.refused, report: 'the focused field is private; nothing typed' };
      if (!r || !r.ok) return { ok: false, report: 'filling it in did not go through' + (r && r.error ? ': ' + r.error : '') };
      await sleep(400);
      const after = await excel.cells(to.ref);
      if (!after) return { ok: true, unverified: true, report: 'filled ' + to.ref + ', but could not read it back: check the screen before saying done', lookAfter: 200, settle: 800 };
      const missing = [], errors = [], shown = [];
      rows.forEach((row, i) => row.forEach((want, j) => {
        if (!want) return;
        const ref = span(start.c0 + j, start.r0 + i, start.c0 + j, start.r0 + i).ref;
        const f = (after.formulas[i] || [])[j] || '', v = (after.shown[i] || [])[j] || '';
        // Cells that were filled before (replace) must hold something new, unless it was the same already.
        const old = (before.formulas[i] || [])[j] || '';
        if (!f || (old && f === old && f !== want && v !== want)) missing.push(ref);
        else if (/^#(?:[A-Z]+[/!?0-9A-Z]*)/.test(v)) errors.push(ref + ' shows ' + v);
        else shown.push(ref + ' shows ' + clip(v || f, 30));
      }));
      if (missing.length) return { ok: false, report: 'the words did not reach ' + missing.slice(0, 6).join(', ') + '; look at the screen, a window or a menu may be open' };
      if (errors.length) return { ok: false, report: 'filled ' + to.ref + ', but ' + errors.slice(0, 6).join(', ') + ': fix that formula (with "replace": true)' };
      return { ok: true, report: 'filled ' + to.ref + ': ' + shown.slice(0, 12).join(', ') + (shown.length > 12 ? ' and more' : ''), lookAfter: 100, settle: 400, giveUp: 200 };
    },
  };
}

module.exports = { sheetActions };
