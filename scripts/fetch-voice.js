#!/usr/bin/env node
'use strict';
// Puts the voice the app ships with into vendor/voice, for a run from source and for a build.
// Which one is the default voice in companion/src/voice/catalog.js; its hash is checked there too.
//   node scripts/fetch-voice.js
const fs = require('fs');
const path = require('path');
const { MODELS, VOICES, DEFAULT_VOICE, download, sha256File, extract } = require('../companion/src/voice');

const OUT = path.join(__dirname, '..', 'vendor', 'voice');

async function main() {
  const m = MODELS[VOICES[DEFAULT_VOICE].model];
  const ready = () => m.files.every((f) => fs.existsSync(path.join(OUT, m.folder, f)));
  if (ready()) { console.log('Voice already there: ' + m.folder); return; }
  fs.mkdirSync(OUT, { recursive: true });
  const archive = path.join(OUT, path.basename(m.url));
  console.log('Downloading ' + m.url + ' (' + Math.round(m.bytes / 1048576) + ' MB)');
  await download(m.url, archive);
  const sum = await sha256File(archive);
  if (sum !== m.sha256) { fs.unlinkSync(archive); throw new Error('the voice did not match its expected hash: ' + sum); }
  await extract(archive, OUT);
  fs.unlinkSync(archive);
  if (!ready()) throw new Error('the voice files are incomplete after unpacking');
  console.log('Voice ready: ' + m.folder);
}

main().catch((e) => { console.error(e.message || e); process.exit(1); });
