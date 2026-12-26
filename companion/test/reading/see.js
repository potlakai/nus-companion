'use strict';
// What Pip would send for each practice screen: npx electron companion/test/reading/see.js <folder>
// -> window/<id>.jpg (picture 1), close/<id>.jpg (picture 2), look.json (which question he took, and the lines beside them)
const { app, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const { lookCloser } = require('../../src/guide/closer-look');

function seePage(dir, t, ocr = t.ocr) {
  const image = nativeImage.createFromPath(path.join(dir, t.id + '.png')), size = image.getSize();
  const part = (b) => ({ x: b.x / size.width, y: b.y / size.height, w: (b.w || 0) / size.width, h: (b.h || 0) / size.height });
  const selection = t.selection ? { text: t.selection.text, box: part(t.selection.box) } : null;
  const mine = t.questions.find((q) => q.n === t.focus.n);
  // Where they type is the lower part of their question.
  const typing = t.focus.by === 'typed' ? { box: part({ x: mine.box.x + 60, y: mine.box.y + mine.box.h * 0.75, w: 200, h: mine.box.h * 0.1 }) } : null;
  const look = lookCloser({ image, front: part(t.front), ocr, app: selection || typing ? { lines: [], selection, typing } : null, ask: t.ask, cursor: part(t.cursor), nativeImage, screenHeight: size.height });
  let window = image.crop({ x: t.front.x, y: t.front.y, width: t.front.w, height: t.front.h });
  const s = window.getSize(), k = Math.min(1, 1568 / Math.max(s.width, s.height));
  if (k < 1) window = window.resize({ width: Math.round(s.width * k), height: Math.round(s.height * k), quality: 'good' });
  return { window: window.toJPEG(82), look };
}

if (require.main === module || process.argv.some((a) => a.endsWith('see.js'))) {
  app.whenReady().then(() => {
    const dir = path.resolve(process.argv[process.argv.findIndex((a) => a.endsWith('see.js')) + 1]);
    for (const d of ['window', 'close']) fs.mkdirSync(path.join(dir, d), { recursive: true });
    const out = {};
    let right = 0, all = 0;
    for (const f of fs.readdirSync(path.join(dir, 'truth'))) {
      const t = JSON.parse(fs.readFileSync(path.join(dir, 'truth', f), 'utf8')), { window, look } = seePage(dir, t);
      fs.writeFileSync(path.join(dir, 'window', t.id + '.jpg'), window);
      if (look.closeUp) fs.writeFileSync(path.join(dir, 'close', t.id + '.jpg'), Buffer.from(look.closeUp.split(',')[1], 'base64'));
      const got = look.focus.question && look.focus.question.n;
      all++; if (got === t.focus.n) right++; else console.log('  ' + t.id + ': took ' + got + ' (' + look.focus.by + '), it was ' + t.focus.n);
      out[t.id] = { took: got, by: look.focus.by, trouble: look.trouble, sharp: look.sharp, reading: look.reading };
    }
    fs.writeFileSync(path.join(dir, 'look.json'), JSON.stringify(out, null, 1));
    console.log('the right question on ' + right + ' of ' + all);
    app.quit();
  }).catch((e) => { console.error(e); app.exit(1); });
}
module.exports = { seePage };
