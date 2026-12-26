'use strict';
// The closer look, put together (the thinking is in closer.js): one sharp picture of the screen in, the part they
// are on and the lines about it out. Each piece may be missing: no text reader, no words from the app, nothing
// selected. Then it says less, and the window picture still goes as it always did.
const Closer = require('./closer');
const { pixels } = require('../circle');

// image: the sharp picture of the whole display (nativeImage)
// front: the front window; ocr: words with boxes (src/win/ocr.js) or null
// app: { lines, selection, typing } the app's own words, or null; cursor: { x, y }; covers: our own boxes
//   (all in fractions of the display, except ocr's, which are in its own picture's dots)
// which: false when they want another question than the one they are on ("next problem")
// always: send a close-up even when nothing says which part (the tutor); otherwise only for a known part
// -> { closeUp, reading, focus, box, questions }
function lookCloser({ image, front, ocr = null, app = null, ask = '', cursor = null, covers = [], always = true, which = true, nativeImage, screenHeight = 0 }) {
  const seen = Closer.linesOf(ocr), own = (app && app.lines) || [];
  const selection = (app && app.selection) || null, typing = (app && app.typing) || null;
  // The app's own words know their places exactly; the picture's words find numbers the app keeps to itself.
  let questions = Closer.questionsIn(own, front), lines = own;
  const fromPicture = Closer.questionsIn(seen, front);
  if (fromPicture.length > questions.length || !own.length) { questions = fromPicture; lines = seen; }
  const focus = which ? Closer.focusOf({ questions, ask, selection, typing, cursor }) : { question: null, by: '' };
  // They named a number that is not here: a close-up of something else would only mislead.
  const lost = focus.by === 'elsewhere' && questions.length > 0;
  // Nothing to go by at all: the whole window, sharper than the picture of it.
  const box = focus.question ? focus.question.box : lost ? null : (always || selection) ? Closer.areaWithout({ questions, lines, selection, cursor, front }) || (always ? front : null) : null;
  let closeUp = null, sharp = null;
  if (box && image) {
    const size = image.getSize(), rough = pixels(box, size);
    let part = image.crop(rough);
    const ink = Closer.inkBounds(part.toBitmap(), rough.width, rough.height, focus.question ? Math.max(0, Math.round(focus.question.from * size.height) - rough.y) : 0);
    if (ink && ink.width * ink.height < rough.width * rough.height * 0.92) part = part.crop(ink);
    const now = part.getSize(), to = Closer.closeSize(now);
    sharp = Closer.sharpness(part.toBitmap(), now.width, now.height);
    if (to.zoom > 1.02 || to.zoom < 0.98) part = part.resize({ width: to.width, height: to.height, quality: 'best' });
    closeUp = 'data:image/jpeg;base64,' + part.toJPEG(90).toString('base64');
  }
  const judged = seen.length ? seen : own;
  const trouble = box ? Closer.troubles({ question: focus.question || { box, last: false }, front, lines: judged, covers, sharp, letter: seen.length && screenHeight ? Closer.letterHeight(seen, box, screenHeight) : null }) : [];
  const words = own.length && box ? Closer.wordsInside(own, box) : '';
  return { closeUp, focus, box, questions, trouble, sharp, reading: Closer.describe({ focus, questions, closeUp: Boolean(closeUp), trouble, selection, words }) };
}

module.exports = { lookCloser };
