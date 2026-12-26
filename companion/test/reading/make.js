'use strict';
// Draws the practice screens: node companion/test/reading/make.js <folder> [seed]
// Needs katex, openchemlib and playwright, which are not the app's own dependencies (README.md here).
// -> <id>.png (a 1470x956 Mac screen at 2x) and <id>.json (the truth, kept apart so nobody peeks).
const fs = require('fs');
const path = require('path');
const { pages } = require('./pages');

const W = 1470, H = 956, SCALE = 2;
const CSS = `
*{box-sizing:border-box}body{margin:0;width:${W}px;height:${H}px;overflow:hidden;background:#4a6a8a;font:16px/1.45 "Liberation Sans",Arial,sans-serif;color:#111;position:relative}
.menu{height:30px;background:#e9e9ee;font-size:13px;line-height:30px;padding:0 14px}.menu b{margin-right:16px}
.win{position:absolute;background:#fff;border-radius:10px;overflow:hidden;box-shadow:0 8px 30px #0006}
.bar{height:40px;background:#e4e4e8;display:flex;align-items:center;gap:8px;padding:0 14px;font-size:13px}.bar i{width:12px;height:12px;border-radius:50%;background:#f35}
.url{background:#fff;border-radius:7px;padding:4px 12px;margin-left:20px;flex:1;color:#555}
.view{position:absolute;left:0;right:0;top:40px;bottom:0;overflow:hidden;display:flex}
.nav{width:210px;background:#24344d;color:#dde;font-size:14px;padding:16px;line-height:2.2}
.page{flex:1;padding:22px 34px;overflow:hidden}.pdf .view{background:#777;justify-content:center;gap:16px;padding:16px}
.pdf .page{flex:none;width:760px;background:#fff;height:1400px;padding:46px 54px;font-family:"Liberation Serif",serif}
.dark .win,.dark .page{background:#17181c;color:#e6e6ea}.dark .bar,.dark .url{background:#2a2b31;color:#aaa}
h1{font-size:1.5em;margin:0 0 .5em}p{margin:.35em 0}.q{margin:.9em 0}.eq{margin:.5em 0 .5em 1.5em}.eq .katex-display{text-align:left;margin:0}.eq .katex-display>.katex{text-align:left}
.blank{height:56px;border:1px solid #999;margin-top:6px}.mol{display:inline-block;vertical-align:middle}.mol svg{width:100%;height:100%;display:block}.dark .mol{background:#fff}
.mc{list-style:none;margin:.3em 0;padding-left:1.2em}.mc i{display:inline-block;width:.8em;height:.8em;border:1.5px solid currentColor;border-radius:50%;vertical-align:-1px;margin-right:6px}.mc i.on{background:currentColor}
.scheme{display:flex;align-items:center;gap:14px;margin:6px 0}.arrow{text-align:center;min-width:150px;font-size:.85em}.arrow hr{border:0;border-top:1.5px solid;margin:3px 0}.box{border:1px dashed #888;padding:26px 40px}
.row{display:flex;gap:10px}figure{margin:0;text-align:center;font-size:.85em}.sel{background:#b3d7ff}.dark .sel{background:#2f5f9f}
table{border-collapse:collapse;margin:6px 0}td,th{border:1px solid #888;padding:2px 10px;font-size:.92em}
.work,.hand{font-family:"DejaVu Serif";font-style:italic;color:#1a3f8f;margin:4px 0 4px 20px}.work{border:1px solid #888;padding:6px}.hand{font-size:1.25em;transform:rotate(-.6deg)}

.dark .work,.dark .hand{color:#8fb4ff}.cols{column-count:2}.cols .q{break-inside:avoid}pre{background:#f3f3f5;color:#111;padding:8px;font:.92em/1.4 "Liberation Mono",monospace}
.cover{position:relative;display:inline-block}.cover b{position:absolute;top:0;bottom:0;background:#fff;border:1px solid #bbb;border-radius:6px}
.photo{filter:blur(3.4px);transform:rotate(1.2deg)}`;

function html(p, katexCss) {
  const nav = '<div class="nav">Home<br>Syllabus<br>Assignments<br>Grades<br>Discussion<br>Files</div>';
  const dots = '<i></i><i style="background:#fb3"></i><i style="background:#3c5"></i>';
  const page = (body) => '<div class="page" style="zoom:' + p.zoom + '">' + body + '</div>';
  const win = (cls, style, title, view) => '<div class="win ' + cls + '" style="' + style + '"><div class="bar">' + dots + '<span class="url">' + title + '</span></div><div class="view">' + view + '</div></div>';
  let wins;
  if (p.shell === 'split') wins = win('', 'left:0;top:30px;width:560px;bottom:0', 'Notes', page(p.side)) + win('front', 'left:566px;top:30px;right:0;bottom:0', p.title, page(p.body));
  else if (p.shell === 'pdf') wins = win('front pdf', 'left:120px;top:44px;width:1180px;bottom:20px', p.title, page(p.body));
  else if (p.shell === 'pdf2') wins = win('front pdf', 'left:0;top:30px;width:100%;bottom:0', p.title, '<div class="page" style="zoom:' + p.zoom + '"><h1>Contents</h1><p>Chapter summary and answers to earlier exercises.</p>' + '<p>Work through these in order and keep your notes beside you.</p>'.repeat(9) + '</div>' + page(p.body));
  else if (p.shell === 'notes') wins = win('front', 'left:220px;top:80px;width:900px;height:620px', p.title, page(p.body));
  else wins = win('front', 'left:0;top:30px;width:100%;bottom:0', p.title, nav + page(p.body));
  return '<!doctype html><meta charset="utf-8"><style>' + katexCss + CSS + '</style><body class="' + (p.dark ? 'dark' : '') + '"><div class="menu"><b>Safari</b>File&nbsp;&nbsp; Edit&nbsp;&nbsp; View&nbsp;&nbsp; Window&nbsp;&nbsp; Help</div>' + wins + '</body>';
}

// In the page: every word with its box, and the boxes of the questions. What the Mac's own reader finds, without its mistakes.
function measure(focus) {
  const lines = [], front = document.querySelector('.win.front').getBoundingClientRect();
  const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const words = [];
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.parentElement.closest('.katex-mathml,style')) continue;
    for (const m of n.nodeValue.matchAll(/[^\s\u200b]+/g)) {
      const r = document.createRange(); r.setStart(n, m.index); r.setEnd(n, m.index + m[0].length);
      const b = r.getBoundingClientRect();
      if (b.width > 0 && b.height > 0 && b.right < innerWidth + 1 && b.bottom < innerHeight + 1 && b.left >= 0 && b.top >= 0) words.push({ t: m[0], x: b.x, y: b.y, w: b.width, h: b.height });
    }
  }
  words.sort((a, b) => a.y + a.h / 2 - b.y - b.h / 2 || a.x - b.x);
  for (const w of words) {
    const l = lines.find((c) => { const e = c[c.length - 1]; return Math.abs(e.y + e.h / 2 - w.y - w.h / 2) < Math.max(5, Math.min(e.h, w.h) * 0.45) && w.x >= e.x + e.w - 3 && w.x - e.x - e.w < 60; });
    if (l) l.push(w); else lines.push([w]);
  }
  const box = (e) => { const b = e.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: Math.min(b.bottom, innerHeight) - b.y }; };
  const questions = [...document.querySelectorAll('.q')].map((e) => ({ n: Number(e.dataset.q), box: box(e), text: e.innerText.replace(/\s+/g, ' ').slice(0, 300) }));
  const sel = document.querySelector('.sel');
  return { lines, questions, front: { x: front.x, y: front.y, w: front.width, h: front.height }, selection: sel ? { text: sel.innerText, box: box(sel) } : null };
}

async function main(dir, seed) {
  const katex = require('katex'), OCL = require('openchemlib'), { chromium } = require('playwright');
  const kdir = path.join(path.dirname(require.resolve('katex')));
  const css = fs.readFileSync(path.join(kdir, 'katex.min.css'), 'utf8').replace(/url\(fonts\/([^)]+\.woff2)\)/g, (_, f) => 'url(data:font/woff2;base64,' + fs.readFileSync(path.join(kdir, 'fonts', f)).toString('base64') + ')');
  const mol = (smiles, w, h) => OCL.Molecule.fromSmiles(smiles).toSVG(w, h, null, { suppressChiralText: true, suppressESR: true, suppressCIPParity: true, noStereoProblem: true }).replace('<svg ', '<svg style="width:' + w + 'px;height:' + h + 'px" ');
  const list = pages(seed, { tex: (s, d) => katex.renderToString(s, { displayMode: d, output: 'html', strict: 'ignore' }), mol });
  fs.mkdirSync(path.join(dir, 'truth'), { recursive: true });
  const browser = await chromium.launch(), tab = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: SCALE });
  for (const p of list) {
    await tab.setContent(html(p, css)); await tab.evaluate(() => document.fonts.ready);
    if (p.scroll === 'cut') await tab.evaluate(() => { const q = [...document.querySelectorAll('.q')].pop(), b = q.getBoundingClientRect(); q.closest('.page').style.marginTop = (innerHeight - b.bottom + 50) + 'px'; });
    const m = await tab.evaluate(measure);
    const f = m.questions.find((x) => x.n === p.focus.n);
    // The pointer rests on their question, or somewhere that says nothing when something else shows which it is.
    const cursor = p.focus.by === 'cursor' ? { x: f.box.x + Math.min(f.box.w, 420) * 0.6, y: f.box.y + f.box.h * 0.6 } : { x: 1400, y: 90 };
    const px = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, 'xywh'.includes(k) ? Math.round(v * SCALE) : v]));
    await tab.screenshot({ path: path.join(dir, p.id + '.png') });
    fs.writeFileSync(path.join(dir, 'truth', p.id + '.json'), JSON.stringify({ id: p.id, title: p.title, focus: p.focus, ask: p.ask || 'help me with this', unreadable: !!p.unreadable, facts: p.facts,
      cursor: px(cursor), front: px(m.front), selection: m.selection && { text: m.selection.text, box: px(m.selection.box) },
      questions: m.questions.map((x) => ({ n: x.n, text: x.text, box: px(x.box) })), ocr: { width: W * SCALE, height: H * SCALE, lines: m.lines.map((l) => ({ words: l.map(px) })) } }));
  }
  await browser.close();
  // What to answer, without the answers.
  fs.writeFileSync(path.join(dir, 'questions.json'), JSON.stringify(list.map((p) => ({ id: p.id, asks: p.facts.map((f) => f.ask) })), null, 1));
  console.log(list.length + ' pages in ' + dir);
}
if (require.main === module) main(path.resolve(process.argv[2] || 'reading-pages'), Number(process.argv[3]) || 1).catch((e) => { console.error(e); process.exit(1); });
module.exports = { html, W, H, SCALE };
