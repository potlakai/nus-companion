'use strict';
// Step 4: what local Whisper and Parakeet each write down for a clear "um" and
// "uh" inside a sentence, spoken by the Knot's voices.
//
//   node companion/test/bench/coach/filler-check.js [--voices 3,16,21,25,11,2]
//
// Each sentence is also spoken without its fillers; the extra length of the
// filler version shows the voice really said them (a voice that skips "um"
// would make the test meaningless). Output: a table on stdout and
// %TEMP%\coach-bench\filler-results.json.
const fs = require('fs');
const path = require('path');
const L = require('./lib');
const E = require('./engines');

const SENTENCES = [
  ['So, um, the main point is that we ship on Friday.', 'So, the main point is that we ship on Friday.'],
  ['I think, uh, the plan needs one more week.', 'I think, the plan needs one more week.'],
  ['Um, let me start again.', 'Let me start again.'],
  ['We tried it, uh, three times, and, um, it worked twice.', 'We tried it, three times, and, it worked twice.'],
  ['And uh the reason is uh pretty simple.', 'And the reason is pretty simple.'],
  ['Um. I am not, um, really sure about that.', 'I am not, really sure about that.'],
  ['The numbers are, uh, um, better than last month.', 'The numbers are, better than last month.'],
  ['Uh, okay, so here is the idea.', 'Okay, so here is the idea.'],
];
const FILLER = /\b(u+m+|u+h+|h?m+|e+r+m*|a+h+|hmm+)\b/gi;
const count = (s) => (String(s).match(FILLER) || []).length;
const expected = (s) => (s.match(/\b(um|uh)\b/gi) || []).length;

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };

async function main() {
  const ids = String(arg('--voices', '3,16,21,25,11,2')).split(',').map(Number);
  const tts = L.loadKokoro({ threads: 4 });
  const clips = [];
  for (const sid of ids) for (const [withF, without] of SENTENCES) {
    const a = tts.generate({ text: withF, sid, speed: 1.0, enableExternalBuffer: false });
    const b = tts.generate({ text: without, sid, speed: 1.0, enableExternalBuffer: false });
    const s = L.resample(a.samples, a.sampleRate);
    const g = L.fromDb(-26) / L.activeRms(s); for (let i = 0; i < s.length; i++) s[i] *= g;
    const pad = new Float32Array(s.length + L.RATE); pad.set(s, L.RATE / 2);
    clips.push({ voice: L.VOICES[sid].name, text: withF, fillers: expected(withF), extraSec: +(a.samples.length / a.sampleRate - b.samples.length / b.sampleRate).toFixed(2), pcm: L.toPcm16(pad) });
  }
  const rows = [];
  for (const make of [E.whisper, E.parakeet]) {
    let eng;
    try { eng = make(); await eng.warm(); } catch (e) { console.log(make.name + ': not available (' + e.message + ')'); continue; }
    for (const c of clips) {
      const r = await eng.transcribe(c.pcm);
      rows.push({ engine: eng.name, voice: c.voice, said: c.text, fillers: c.fillers, extraSec: c.extraSec, heard: r.text, heardFillers: count(r.text), error: r.error || null });
    }
    eng.close();
  }
  const out = path.join(L.ensureWork(), 'filler-results.json');
  fs.writeFileSync(out, JSON.stringify(rows, null, 1));
  for (const eng of ['whisper', 'parakeet']) {
    const rs = rows.filter((r) => r.engine === eng); if (!rs.length) continue;
    const said = rs.reduce((a, r) => a + r.fillers, 0); const heard = rs.reduce((a, r) => a + Math.min(r.heardFillers, r.fillers), 0);
    const extra = rs.reduce((a, r) => a + Math.max(0, r.heardFillers - r.fillers), 0);
    console.log(`\n${eng}: ${heard} of ${said} fillers written down (${(100 * heard / said).toFixed(0)}%), ${extra} extra`);
    for (const r of rs.slice(0, SENTENCES.length * 2)) console.log(`  [${r.voice}] said: ${r.said}\n           heard: ${r.heard}`);
  }
  const ex = clips.map((c) => c.extraSec);
  console.log(`\nfiller versions run longer than the plain ones by ${Math.min(...ex)} to ${Math.max(...ex)} s (the voices do say them)`);
  console.log('rows in ' + out);
  process.exit(0);
}
main().catch((e) => { console.error(e); process.exit(1); });
