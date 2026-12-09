'use strict';
// Step 3: a 10 minute practice through the local speech model, the way the
// coach will use it: the talking is cut into pieces under 25 s, each piece is
// handed over when it has been "spoken" (real time), and pieces are written
// down one at a time. At most three wait; past that the oldest waiting piece is
// dropped (the plan's rule).
//
//   node companion/test/bench/coach/load-run.js                      (all cores, whisper)
//   node companion/test/bench/coach/load-run.js --cores 2            (pinned to CPUs 0 and 1)
//   options: --engine whisper|parakeet  --minutes 10  --piece 20  --label name
//
// The parent process starts the worker (pinned with `start /affinity 3` for
// --cores 2; Windows children inherit the mask, so whisper-server is pinned
// too), samples it with scripts/bench/ps/sampler.ps1 every 2 s, samples the
// whole machine's CPU, and writes %TEMP%\coach-bench\load-<label>.json.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const L = require('./lib');

const arg = (name, dflt) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : dflt; };
const ENGINE = arg('--engine', 'whisper');
const MINUTES = Number(arg('--minutes', 10));
const PIECE = Number(arg('--piece', 20));
const MAX_PIECE = 24.5;
const MAX_WAITING = 3;
const CORES = arg('--cores', 'all');
const LABEL = arg('--label', `${ENGINE}-${CORES === 'all' ? 'all' : CORES + 'core'}`);

// ---------- worker ----------
function buildTalk(totalSec) {
  const C = require('./clips');
  const files = C.voiceFiles();
  if (!files.length) throw new Error('no speech yet: run make-clips.js first');
  const parts = []; let sec = 0; let words = 0; let k = 0;
  while (sec < totalSec) {
    const v = C.voice(files[k % files.length]);
    const a = C.assemble(v, { seed: 100 + k });
    parts.push(C.mix(a.f32, null, null, { seed: 100 + k })); sec += a.truth.sec; words += a.truth.words; k++; // with mic hiss, as a real mic
  }
  const f32 = new Float32Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { f32.set(p, o); o += p.length; }
  return { f32, words, voices: k };
}

// Cut at the quietest 100 ms between PIECE-5 and MAX_PIECE seconds into a piece.
function cut(f32) {
  const pieces = []; let start = 0; const win = L.RATE / 10;
  while (start < f32.length) {
    if (f32.length - start <= MAX_PIECE * L.RATE) { pieces.push([start, f32.length]); break; }
    let best = -1, bestR = Infinity;
    for (let s = start + (PIECE - 5) * L.RATE; s + win <= start + MAX_PIECE * L.RATE; s += win / 2) {
      const r = L.rms(f32, s, s + win); if (r < bestR) { bestR = r; best = s; }
    }
    const end = Math.floor(best + win / 2);
    pieces.push([start, end]); start = end;
  }
  return pieces;
}

async function worker() {
  const E = require('./engines');
  const talk = buildTalk(MINUTES * 60);
  const pieces = cut(talk.f32).map(([a, b], i) => ({ i, endSec: b / L.RATE, sec: (b - a) / L.RATE, pcm: L.toPcm16(talk.f32.subarray(a, b)) }));
  const eng = E[ENGINE]();
  const w0 = Date.now(); await eng.warm(); const warmMs = Date.now() - w0;
  process.send && process.send({ type: 'start' });
  const rows = []; const waiting = []; let busy = false; let dropped = 0; let doneCount = 0;
  const t0 = Date.now();
  await new Promise((resolve) => {
    const next = async () => {
      if (busy || !waiting.length) return;
      busy = true; const p = waiting.shift(); const s = Date.now();
      const r = await eng.transcribe(p.pcm);
      const e = Date.now();
      rows.push({ i: p.i, sec: +p.sec.toFixed(2), readyAt: p.readyAt - t0, startAt: s - t0, doneAt: e - t0, procMs: e - s, waitMs: e - p.readyAt, words: String(r.text || '').split(/\s+/).filter(Boolean).length, error: r.error || null });
      busy = false; doneCount++;
      if (doneCount + dropped === pieces.length) resolve(); else next();
    };
    for (const p of pieces) {
      setTimeout(() => {
        p.readyAt = Date.now();
        waiting.push(p);
        while (waiting.length > MAX_WAITING) { const old = waiting.shift(); dropped++; rows.push({ i: old.i, sec: +old.sec.toFixed(2), dropped: true }); }
        if (doneCount + dropped === pieces.length) resolve(); else next();
      }, p.endSec * 1000);
    }
  });
  const talkSec = talk.f32.length / L.RATE;
  const end = Date.now() - t0;
  eng.close();
  const done = rows.filter((r) => !r.dropped);
  const result = {
    label: LABEL, engine: ENGINE, cores: CORES, osCpus: os.cpus().length, warmMs, talkSec: +talkSec.toFixed(1), voices: talk.voices,
    pieces: pieces.length, dropped, errors: done.filter((r) => r.error).length,
    procMs: stats(done.map((r) => r.procMs)), waitMs: stats(done.map((r) => r.waitMs)),
    rtf: +(done.reduce((a, r) => a + r.procMs, 0) / 1000 / talkSec).toFixed(3),
    lagAfterLastWordMs: end - Math.round(talkSec * 1000),
    wordsSpoken: talk.words, wordsWritten: done.reduce((a, r) => a + r.words, 0),
    rows: rows.sort((a, b) => a.i - b.i),
  };
  process.send ? process.send({ type: 'result', result }) : console.log(JSON.stringify(result));
  setTimeout(() => process.exit(0), 200);
}

function stats(xs) {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b); const q = (p) => s[Math.min(s.length - 1, Math.floor(p * s.length))];
  return { n: s.length, mean: Math.round(s.reduce((a, b) => a + b, 0) / s.length), p50: q(0.5), p90: q(0.9), max: s[s.length - 1] };
}

// ---------- parent ----------
function cpuTimes() { return os.cpus().reduce((a, c) => { const t = c.times; a.idle += t.idle; a.total += t.user + t.nice + t.sys + t.idle + t.irq; return a; }, { idle: 0, total: 0 }); }

async function parent() {
  const args = [__filename, '--child', '--engine', ENGINE, '--minutes', String(MINUTES), '--piece', String(PIECE), '--label', LABEL, '--cores', CORES];
  let child;
  if (CORES === 'all') child = spawn(process.execPath, args, { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  else {
    const mask = ((1 << Number(CORES)) - 1).toString(16);
    // cmd's `start /affinity` is the plain way to pin a process from the outside; /b /wait keeps it a child.
    // The ipc channel does not survive cmd, so the worker writes its result to a file instead.
    const q = (s) => '"' + s + '"';
    const line = `/d /s /c "start "" /b /wait /affinity ${mask} ${q(process.execPath)} ${args.map((a) => q(a)).join(' ')} --out ${q(outFile('raw'))}"`;
    child = spawn('cmd.exe', [line], { stdio: ['ignore', 'inherit', 'inherit'], windowsVerbatimArguments: true });
  }
  const sampler = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(L.REPO, 'scripts', 'bench', 'ps', 'sampler.ps1'), '-RootPid', String(child.pid), '-IntervalMs', '2000', '-DurationMs', String((MINUTES * 60 + 300) * 1000)], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  const samples = []; let buf = '';
  sampler.stdout.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l.startsWith('{')) try { samples.push(JSON.parse(l)); } catch (_) { /* partial */ } } });
  const sys = []; let last = cpuTimes(); let started = false;
  const sysTimer = setInterval(() => { const c = cpuTimes(); if (started) sys.push(100 * (1 - (c.idle - last.idle) / (c.total - last.total))); last = c; }, 2000);
  let result = null;
  child.on('message', (m) => { if (m.type === 'start') started = true; if (m.type === 'result') result = m.result; });
  if (CORES !== 'all') started = true;
  await new Promise((res) => child.on('exit', res));
  clearInterval(sysTimer); try { sampler.kill(); } catch (_) { /* gone */ }
  if (!result && fs.existsSync(outFile('raw'))) result = JSON.parse(fs.readFileSync(outFile('raw'), 'utf8'));
  if (!result) { console.error('the worker gave no result'); process.exit(1); }
  result.machine = summariseSamples(samples, sys);
  fs.writeFileSync(outFile(), JSON.stringify(result, null, 1));
  const { rows, ...head } = result;
  console.log(JSON.stringify(head, null, 1));
  console.log('written to ' + outFile());
}

function outFile(kind) { return path.join(L.ensureWork(), `load-${LABEL}${kind ? '.' + kind : ''}.json`); }

function summariseSamples(samples, sys) {
  const kinds = {};
  for (let k = 1; k < samples.length; k++) {
    // Summed per kind in each sample (node.exe is the bench worker plus, for
    // Parakeet, its model worker; whisper-server is its own kind).
    const a = samples[k - 1], b = samples[k]; const dt = b.el - a.el; const cpu = {}, ws = {};
    for (const p of b.procs) {
      const prev = a.procs.find((x) => x.pid === p.pid);
      cpu[p.kind] = (cpu[p.kind] || 0) + (prev ? Math.max(0, p.cpuMs - prev.cpuMs) : 0);
      ws[p.kind] = (ws[p.kind] || 0) + p.ws / 1048576;
    }
    for (const kind of Object.keys(ws)) {
      const o = kinds[kind] || (kinds[kind] = { cpuPctOfOneCore: [], wsMB: [] });
      o.cpuPctOfOneCore.push(100 * cpu[kind] / dt); o.wsMB.push(ws[kind]);
    }
  }
  const out = {};
  for (const [k, o] of Object.entries(kinds)) out[k] = { cpuMeanPctOfOneCore: Math.round(avg(o.cpuPctOfOneCore)), cpuMaxPctOfOneCore: Math.round(Math.max(0, ...o.cpuPctOfOneCore)), wsPeakMB: Math.round(Math.max(0, ...o.wsMB)), wsMeanMB: Math.round(avg(o.wsMB)) };
  return { samples: samples.length, perProcess: out, systemCpuMeanPct: Math.round(avg(sys)), systemCpuMaxPct: Math.round(Math.max(0, ...sys)), note: 'system CPU is the whole PC, other sessions included' };
}
function avg(xs) { return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0; }

if (process.argv.includes('--child')) {
  const out = arg('--out', null);
  if (out) { const origSend = process.send; process.send = (m) => { if (m.type === 'result') fs.writeFileSync(out, JSON.stringify(m.result)); else if (origSend) origSend.call(process, m); }; }
  worker().catch((e) => { console.error(e); process.exit(1); });
} else parent().catch((e) => { console.error(e); process.exit(1); });
