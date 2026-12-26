// The words on a screenshot, read on this computer: the OCR engine built into Windows
// (ocr.ps1), or Apple's Vision on a Mac (src/eyes/mac.js, handed in as `probe`). On Windows
// without the probe, one short-lived PowerShell per read: about a second, local, free.
// Anything that goes wrong is a rejection; assignment mode then lets the model
// decide instead.
'use strict';

const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const SCRIPT = path.join(__dirname, 'ocr.ps1').replace('app.asar' + path.sep, 'app.asar.unpacked' + path.sep);
const TIMEOUT_MS = 8000;

function ocrFile(file, words) {
  return new Promise((resolve, reject) => {
    if (process.platform !== 'win32') { reject(new Error('ocr is Windows only')); return; }
    // WinRT's GetFileFromPathAsync refuses forward slashes and relative paths.
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', SCRIPT, '-Path', path.resolve(file)].concat(words ? ['-Words'] : []),
      { windowsHide: true, timeout: TIMEOUT_MS, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' },
      (err, stdout, stderr) => {
        if (err) { reject(new Error(String(stderr || err.message).trim().slice(0, 200))); return; }
        resolve(String(stdout || '').replace(/^﻿/, ''));
      });
  });
}

// Off Windows only a running helper can read. Without one no file is written and nothing is
// started; the caller carries on without the words.
function needReader(probe) {
  if (process.platform !== 'win32' && !(probe && probe.available)) throw new Error('no text reader is running');
}
// A read that failed is tried once more the slow way, on Windows only.
function orOneShot(e) { if (process.platform !== 'win32') throw e; }
// A picture of the screen is only ever on disk while it is being read. A crash can leave one behind:
// they go at the next start.
async function sweep(dir) {
  let names = [];
  try { names = await fs.promises.readdir(dir); } catch (_) { return 0; }
  const old = names.filter((n) => /^ocr-\d+-\w+\.(?:jpg|png)$/.test(n));
  await Promise.all(old.map((n) => fs.promises.unlink(path.join(dir, n)).catch(() => {})));
  return old.length;
}

// jpeg: a Buffer. dir: where the short-lived file goes (app-owned).
// probe: the long-lived Windows probe when it is up; its 'ocr' op skips the
// half second a fresh PowerShell costs. A probe failure falls back to one.
async function ocrJpeg(jpeg, dir, probe) {
  needReader(probe);
  await fs.promises.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'ocr-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7) + '.jpg');
  await fs.promises.writeFile(file, jpeg);
  try {
    if (probe && probe.available) {
      try {
        const r = await probe.request('ocr', { path: path.resolve(file) }, TIMEOUT_MS);
        if (r && typeof r.text === 'string') return r.text;
        throw new Error((r && r.error) || 'no text from the probe');
      } catch (e) { orOneShot(e); }
    }
    return await ocrFile(file);
  } finally { try { await fs.promises.unlink(file); } catch (_) { /* best effort */ } }
}

// The Mac's reader says how sure it is of each line; each word carries that as c.
function withSure(read, sure) {
  if (Array.isArray(sure) && sure.length === read.lines.length) read.lines.forEach((l, i) => { if (Number.isFinite(sure[i])) for (const w of l.words) w.c = sure[i]; });
  return read;
}

// The same read, with where each word is: for marks drawn on the screen
// (src/guide/marks.js). -> { width, height, lines:[{ words:[{t,x,y,w,h}] }] }
// in the image's own pixels. Rejects like ocrJpeg; the caller then draws only
// what the control list can place. ext: '.png' for a PNG (the second read's sheet).
async function ocrWords(jpeg, dir, probe, ext = '.jpg') {
  const { parseOcrWords } = require('../guide/marks');
  needReader(probe);
  await fs.promises.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'ocr-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7) + (ext === '.png' ? '.png' : '.jpg'));
  await fs.promises.writeFile(file, jpeg);
  try {
    if (probe && probe.available) {
      try {
        const r = await probe.request('ocr', { path: path.resolve(file), words: true }, TIMEOUT_MS);
        if (r && typeof r.words === 'string' && r.width > 0 && r.height > 0) return Object.assign({ width: Number(r.width), height: Number(r.height) }, withSure(parseOcrWords(r.words), r.sure));
        throw new Error((r && r.error) || 'no words from the probe');
      } catch (e) { orOneShot(e); }
    }
    const raw = await ocrFile(file, true);
    const nl = raw.indexOf('\n');
    const size = /^(\d+) (\d+)\s*$/.exec(nl < 0 ? raw : raw.slice(0, nl));
    if (!size) throw new Error('no words from the OCR script');
    return Object.assign({ width: Number(size[1]), height: Number(size[2]) }, parseOcrWords(nl < 0 ? '' : raw.slice(nl + 1)));
  } finally { try { await fs.promises.unlink(file); } catch (_) { /* best effort */ } }
}

module.exports = { ocrFile, ocrJpeg, ocrWords, sweep };
