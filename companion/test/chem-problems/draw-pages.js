'use strict';
// Draws the problem pages in shots/ from problems.js. Needs Playwright and its Chromium,
// which are not in this repository's packages: node companion/test/chem-problems/draw-pages.js
const fs = require('fs');
const path = require('path');
const problems = require('./problems');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');
const sub = (s) => esc(s).replace(/([A-Za-z)])(\d+)/g, '$1<sub>$2</sub>');

async function main() {
  const R = await require('@rdkit/rdkit')();
  const { chromium } = require('playwright');
  const draw = (smiles) => { const m = R.get_mol(smiles); const svg = m.get_svg_with_highlights(JSON.stringify({ width: 230, height: 170, bondLineWidth: 2, fixedBondLength: 34, addStereoAnnotation: false })); m.delete(); return svg.slice(svg.indexOf('<svg')); };
  const page = (p, n) => '<!doctype html><meta charset="utf-8"><style>body{margin:0;background:#fff;color:#111;font:20px/1.5 Georgia,serif;padding:36px 48px}h1{font-size:22px;margin:0 0 4px}.sub{color:#555;font-size:16px;margin:0 0 24px}.row{display:flex;align-items:center;gap:18px;margin:18px 0}.mol{text-align:center}.arrow{min-width:170px;text-align:center;font-size:17px}.arrow i{display:block;height:2px;background:#111;margin:6px 0;position:relative}.arrow i:after{content:"";position:absolute;right:-2px;top:-5px;border:6px solid transparent;border-left:10px solid #111}.mine{border:1.5px solid #888;border-radius:6px;padding:10px 16px;width:420px}.mine p{margin:0;color:#24408e}</style>' +
    '<h1>Organic Chemistry I, Problem Set 6</h1><p class="sub">' + esc(p.topic) + '</p><p><b>Problem ' + n + '.</b> ' + esc(p.ask) + '</p>' +
    (p.see.length ? '<div class="row">' + p.see.map((x) => '<div class="mol">' + draw(x.smiles) + (x.label ? '<div>' + esc(x.label) + '</div>' : '') + '</div>').join(p.over && p.see.length > 1 ? '<div>+</div>' : '') + (p.over ? '<div class="arrow">' + sub(p.over) + '<i></i></div><div>?</div>' : '') + '</div>' : '') +
    '<div class="mine"><p>My answer:</p>' + (p.work ? draw(p.work.smiles) : '<div style="height:90px"></div>') + '</div>';
  const out = path.join(__dirname, 'shots');
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch(), tab = await browser.newPage({ viewport: { width: 1000, height: 640 }, deviceScaleFactor: 2 });
  for (const [i, p] of problems.entries()) { await tab.setContent(page(p, i + 1)); await tab.screenshot({ path: path.join(out, p.id + '.png'), scale: 'css' });
    // The app sends a second, sharp picture of the problem as well (guide/closer.js).
    await tab.screenshot({ path: path.join(out, p.id + '-close.png'), clip: { x: 0, y: 80, width: 620, height: Math.min(560, await tab.evaluate(() => document.querySelector('.mine').getBoundingClientRect().bottom) - 60) } }); }
  await browser.close();
}
main().catch((e) => { console.error(e); process.exit(1); });
