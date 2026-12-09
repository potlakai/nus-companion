'use strict';
// The practice mic's sink for one turn (Companion 0.1.43, coach-0143).
//
// Sound comes in as 16 kHz Int16 frames, the same form the talk key sends. It is
// cut at pauses into pieces under 25 seconds; each piece is written down on this
// computer (the caller passes stt-local's transcribePcm) and its sound is dropped
// the moment that is done. At most three pieces wait; a fourth drops the oldest
// and the round is marked part-heard. Nothing here touches the disk, a log or the
// network, and no error carries words: only a short code.
//
// What is kept for the turn: one loudness number per 20 ms (for the measures)
// and the text, which the caller hands to the engine and then lets go.
//
// Round 2: it also says how long the person has spoken and how long it has been
// quiet since (the host ends a turn on those), tells the caller each time a
// piece is written down (the card's count and last few words), and hands back
// how many pieces there were and how many seconds of sound.

const RATE = 16000;
const FRAME_MS = 20;
const FRAME_BYTES = (RATE * 2 * FRAME_MS) / 1000;   // 640
const DEFAULTS = {
  quietRms: 300,        // a frame under this is a pause (the talk key's gate is 240)
  cutQuietMs: 600,      // a pause this long ends a piece
  minPieceMs: 2000,     // never cut a piece shorter than this at a pause
  maxPieceMs: 24000,    // and never let one reach 25 s
  maxWaiting: 3,
  lostSpeechMs: 1000,   // a piece with this much speech and no words back counts as not heard
  voiceRunMs: 60,       // this much loud sound in a row is a voice; a shorter click or bump is not
  maxFrames: 15 * 60 * (1000 / FRAME_MS),   // loudness numbers kept: 15 minutes at most
};
const CODES = { stt_not_installed: 'no_model', whisper_timeout: 'speech_timeout' };

function frameRms(buf, off) {
  let sum = 0;
  for (let i = 0; i < FRAME_BYTES; i += 2) { const v = buf.readInt16LE(off + i); sum += v * v; }
  return Math.sqrt(sum / (FRAME_BYTES / 2));
}

// The local speech model sometimes runs past the end of a short piece and writes its last sentence
// again and again (seen live: one sentence 20 times for 5 seconds of sound, the last copy cut off).
// Three or more copies in a row are kept once, and a cut-off copy at the end goes with them. Two
// copies are left alone: a person can say a thing twice.
const plain = (x) => String(x || '').toLowerCase().replace(/[^\p{L}\p{N}\s']/gu, '').replace(/\s+/g, ' ').trim();
function onceOnly(text) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  const parts = t.split(/(?<=[.!?])\s+/);
  if (parts.length < 3) return t;
  const kept = [];
  let looped = null;
  for (let i = 0; i < parts.length;) {
    const n = plain(parts[i]);
    let j = i + 1;
    while (n && j < parts.length && plain(parts[j]) === n) j++;
    if (j - i >= 3) { kept.push(parts[i]); looped = n; }
    else { for (let k = i; k < j; k++) kept.push(parts[k]); if (j < parts.length) looped = null; }
    i = j;
  }
  if (looped && kept.length >= 2) { const tail = plain(kept[kept.length - 1]); if (tail && tail !== looped && looped.startsWith(tail)) kept.pop(); }
  return kept.join(' ');
}

function createPieces(opts = {}) {
  const o = { ...DEFAULTS, ...opts };
  const transcribe = typeof o.transcribe === 'function' ? o.transcribe : null;
  const onPiece = typeof o.onPiece === 'function' ? o.onPiece : null;
  let rest = Buffer.alloc(0);
  let cur = [], curMs = 0, curSpeechMs = 0, quietRunMs = 0;
  let frames = [];
  let waiting = [];
  let running = null, runningMs = 0;
  let texts = [];
  let keptMs = 0, droppedMs = 0;
  let count = 0;                      // pieces sent to be written down
  let loudRunMs = 0, spokenMs = 0, quietMs = 0;   // for the end of a turn: a voice so far, and the quiet since
  let error = null;
  let closed = false, paused = false, handed = false;

  function pump() {
    if (running || !waiting.length) return;
    const p = waiting.shift();
    runningMs = p.ms;
    running = (async () => {
      let r = null;
      try { r = transcribe ? await transcribe(p.pcm) : { error: 'stt_not_installed' }; } catch (_) { r = { error: 'speech_failed' }; }
      p.pcm = null;                                   // the sound is gone once it is written down
      if (closed && handed) return;                   // too late: the round was handed back without it
      if (!r || r.error) { error = CODES[r && r.error] || 'speech_failed'; droppedMs += p.ms; }
      else {
        const t = onceOnly(r.text);
        if (t) { texts.push(t); if (onPiece) { try { onPiece(t); } catch (_) { /* the card is the caller's */ } } }
        // No words back from a piece with a second or more of speech in it: the speech program was
        // busy with something else and let it go. That piece was not heard (review B, S6).
        if (!t && p.speechMs >= o.lostSpeechMs) droppedMs += p.ms; else keptMs += p.ms;
      }
    })().then(() => { running = null; runningMs = 0; pump(); });
  }

  function cut() {
    const ms = curMs, speech = curSpeechMs, parts = cur;
    cur = []; curMs = 0; curSpeechMs = 0; quietRunMs = 0;
    if (!speech) return;                               // silence is never written down
    waiting.push({ pcm: Buffer.concat(parts), ms, speechMs: speech });
    count++;
    while (waiting.length > o.maxWaiting) { const old = waiting.shift(); droppedMs += old.ms; old.pcm = null; }
    pump();
  }

  // One buffer of Int16 PCM from the renderer. Anything while paused or after the end is dropped.
  function push(chunk) {
    if (closed || paused || !chunk) return;
    let buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk.buffer ? chunk.buffer : chunk, chunk.byteOffset || 0, chunk.byteLength);
    if (rest.length) { buf = Buffer.concat([rest, buf]); rest = Buffer.alloc(0); }
    let off = 0;
    for (; off + FRAME_BYTES <= buf.length; off += FRAME_BYTES) {
      const r = frameRms(buf, off);
      if (frames.length < o.maxFrames) frames.push(Math.round(r));
      cur.push(buf.subarray(off, off + FRAME_BYTES));
      curMs += FRAME_MS;
      if (r >= o.quietRms) { curSpeechMs += FRAME_MS; quietRunMs = 0; } else quietRunMs += FRAME_MS;
      // The turn's own count: a click or a bump shorter than voiceRunMs neither counts as speaking
      // nor breaks the quiet after it.
      if (r >= o.quietRms) { loudRunMs += FRAME_MS; if (loudRunMs >= o.voiceRunMs) { spokenMs += loudRunMs === o.voiceRunMs ? o.voiceRunMs : FRAME_MS; quietMs = 0; } else quietMs += FRAME_MS; }
      else { loudRunMs = 0; quietMs += FRAME_MS; }
      // Nothing said yet in this piece: keep only a short lead-in, never a growing silence.
      if (!curSpeechMs && curMs > 1000) { cur = cur.slice(-10); curMs = cur.length * FRAME_MS; }
      if (curMs >= o.maxPieceMs || (curSpeechMs && curMs >= o.minPieceMs && quietRunMs >= o.cutQuietMs)) cut();
    }
    if (off < buf.length) rest = Buffer.from(buf.subarray(off));
  }

  function result() {
    const total = keptMs + droppedMs;
    const heard = total === 0 ? 'none' : droppedMs === 0 ? 'all' : keptMs > 0 ? 'part' : 'none';
    const out = { words: texts.join(' ').trim(), frames, frameMs: FRAME_MS, heard, heardFraction: total ? keptMs / total : 0, error, pieces: count, audioMs: total };
    texts = []; frames = []; handed = true;
    return out;
  }

  // The round is over: write down what is left, within waitMs, then hand everything back once.
  async function finish({ waitMs = 12000, sleep } = {}) {
    if (closed) return result();
    closed = true;
    if (curMs) cut();
    rest = Buffer.alloc(0);
    let late = false, timer = null;
    const limit = (sleep ? sleep(waitMs) : new Promise((res) => { timer = setTimeout(res, waitMs); })).then(() => { late = true; });
    while (!late && (running || waiting.length)) await Promise.race([running || Promise.resolve(), limit]);
    if (timer) clearTimeout(timer);                  // the limit never outlives the round
    if (late) { for (const p of waiting) { droppedMs += p.ms; p.pcm = null; } waiting = []; if (running) droppedMs += runningMs; }
    return result();
  }

  // Cancel: every piece of sound and every word is dropped at once. The loudness numbers stay
  // (they carry no words) so a cut round can still be measured.
  function stop() {
    closed = true;
    for (const p of waiting) p.pcm = null;
    waiting = []; cur = []; curMs = 0; rest = Buffer.alloc(0);
    const out = { frames, frameMs: FRAME_MS };
    texts = []; frames = []; handed = true;
    return out;
  }

  return {
    push, finish, stop,
    pause() { paused = true; },
    resume() { paused = false; },
    get waiting() { return waiting.length; },
    get closed() { return closed; },
    get speechMs() { return keptMs + droppedMs + curSpeechMs; },
    // A voice heard so far in this turn, and the quiet since it last sounded (both in ms).
    get spokenMs() { return spokenMs; },
    get quietMs() { return quietMs; },
    get pieces() { return count; },
  };
}

module.exports = { createPieces, onceOnly, FRAME_MS, FRAME_BYTES, RATE, DEFAULTS };
