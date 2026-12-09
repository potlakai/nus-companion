'use strict';
// Speaking practice on the Knot, the hooks: the few lines in renderer.js,
// knot-menu.js, task-panel.js and index.html that carry coach.js, the mic sink,
// the practising state, the menu rows and the hover panel's line; and the rules:
// never a guide:* channel, never eyes or a face, no em dashes.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const dir = path.join(__dirname, '..', 'renderer');
const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
const js = read('renderer.js'), html = read('index.html'), coach = read('coach.js'), css = read('coach.css');

test('1. coach.js and coach.css load, before renderer.js, without moving touch-forward from its place', () => {
  assert.match(html, /<link rel="stylesheet" href="coach\.css[^"]*" \/>/);
  assert.match(html, /<script src="coach\.js[^"]*"><\/script>\s+<script src="touch-forward\.js[^"]*"><\/script>\s+<script src="renderer\.js/);
  assert.match(js, /let coach = null, coachMicOn = false;/);
  assert.ok(js.indexOf('let coach = null, coachMicOn = false;') < js.indexOf('function syncKnotUi()'), 'declared before anything reads it');
  assert.match(js, /coach = window\.NusCoach \? window\.NusCoach\.mount\(\{/);
  assert.match(js, /for \(const ch of \['coach:offer', 'coach:session', 'coach:card', 'coach:mic', 'coach:clear', 'coach:say'\]\) nus\.on\(ch, \(m\) => coach\.receive\(ch, m\)\);/);
  assert.match(js, /send: \(p\) => \{ if \(nus\.coachAct\) nus\.coachAct\(p\); \}/);
});

test('2. the mic: while coach:mic is on, frames go to the coach sink and nowhere else; the talk key still takes its press', () => {
  const handler = js.slice(js.indexOf('micProc.port.onmessage = (e) => {'), js.indexOf('const sink = audioCtx.createGain();'));
  const lines = handler.split('\n').map((l) => l.trim());
  const ours = lines.findIndex((l) => l.startsWith('if (!pttHeld && coachMicOn)'));
  const ptt = lines.findIndex((l) => l.startsWith('if (pttHeld) nus.pttPcm'));
  const cap = lines.findIndex((l) => l.startsWith('else if (captureOn()) nus.micPcm'));
  assert.ok(ours >= 0 && ptt > ours && cap > ptt, 'the coach (unless the key is held) before any other sink');
  assert.match(lines[ours], /^if \(!pttHeld && coachMicOn\) \{ if \(nus\.coachPcm\) nus\.coachPcm\(e\.data\.buffer\);[^\n]*return; \}$/, 'returns before the wave, the tour and every other sink');
  assert.doesNotMatch(lines[ours], /micPcm|pttPcm|tourLevel|pushLevel/);
  // Round 2: the same level drives the card's meter, on the page only.
  assert.match(lines[ours], /const lv = Math\.min\(1, \(e\.data\.level \|\| 0\) \* 7\); if \(knot3d && knot3d\.setLevel\) knot3d\.setLevel\(lv\); if \(coach\) coach\.level\(lv\); return; \}$/);
  // voice.test pins the four routing lines back to back: they stay so.
  assert.match(js, /if \(pttHeld\) nus\.pttPcm\(e\.data\.buffer\);\n\s+else if \(captureOn\(\)\) nus\.micPcm\(e\.data\.buffer\);\n\s+else if \(tourMic\) \{ tourLevel\(e\.data\.level\); return; \}\n\s+else return;/);
  // Nothing closes the practice mic underneath it, and off means closed now.
  assert.match(js, /if \(!captureOn\(\) && !coachMicOn\) micIdleTimer = setTimeout\(\(\) => \{ if \(!pttHeld && !captureOn\(\) && !coachMicOn\) stopMic\(\); \}, MIC_WARM_MS\);/);
  assert.match(js, /else \{ stopWave\(\); if \(!coachMicOn\) stopMic\(\); stopSystemAudio\(\); \}/);
  assert.match(js, /if \(!pttHeld && !captureOn\(\) && !coachMicOn\) stopMic\(\); \}/, 'the tour leaves it too');
  const set = js.slice(js.indexOf('function setCoachMic(on)'), js.indexOf('function setCoachMic(on)') + 1100);
  assert.match(set, /micIdleTimer = setTimeout\(\(\) => \{ micIdleTimer = null; if \(!pttHeld && !captureOn\(\) && !tourMic && !coachMicOn\) stopMic\(\); \}, COACH_MIC_GRACE_MS\);/, 'no 45 second warm tail for a session');
  assert.match(js, /const COACH_MIC_GRACE_MS = 700;/, 'under a second');
  // Trace 2026-12-08: a tap of the talk key mid-practice ended the practice as a mic failure. One
  // opening at a time; a stop while opening cancels it without an error; a failed opening leaves nothing half-open.
  assert.match(js, /if \(micOpening\) return micOpening\.then\(\(\) => \{ if \(!micStream && \(pttHeld \|\| captureOn\(\) \|\| coachMicOn \|\| tourMic\)\) return startMic\(\); \}\);/);
  assert.match(js, /const gen = \+\+micGen;/);
  assert.match(js, /if \(gen !== micGen\) \{ stream\.getTracks\(\)\.forEach\(\(t\) => t\.stop\(\)\); return; \}/);
  assert.match(js, /\} catch \(err\) \{\n\s+\/\/ Stopped while it was opening[^\n]*\n\s+if \(gen !== micGen\) return;/);
  assert.match(js, /function stopMic\(\) \{\n\s+micGen\+\+;/);
  assert.match(set, /coach\.micFailed\(micLastError \|\| 'Error'\)/, 'a mic that will not open is told');
  assert.match(js, /if \(coachMicOn && coach\) coach\.micFailed\('ended'\);/, 'and one that is pulled out');
  assert.match(js, /if \(coach\) cues\.setGate\(\(\) => pttHeld \|\| captureOn\(\) \|\| speakingNow \|\| coachMicOn\);/, 'no cue reaches a practice round');
  // The pins other tests hold stay as they were.
  assert.match(js, /cues\.setGate\(\(\) => pttHeld \|\| captureOn\(\) \|\| speakingNow\);/);
  assert.ok(js.includes("if (play && play.active && (guideState || busy || acking || listening)) stopPlay('task');"));
  assert.match(js, /if \(pttHeld \|\| guideState === 'listening' \|\| state === 'listening'\) \{ word = ISLAND_WORDS\.listening; tone = 'listening'; \}/);
});

test('3. the practising state: the body of the practice\'s state under its own name, its words the state and the time left, in the pill too', () => {
  assert.match(js, /const practising = !!\(coach && coach\.practising\(\)\);/);
  assert.match(js, /listening \? 'listening' : practising \? 'practising' :/, 'the talk key and a capture outrank it');
  assert.match(js, /practising: \['Nūs practising', \(coach && coach\.subtitle\(\)\) \|\| 'Speak when you are ready'\],/);
  assert.match(js, /if \(body === 'practising'\) body = \(coach && coach\.knotBody\(\)\) \|\| 'listening';\n\s+knot3d\.setState\(body\);/);
  assert.match(js, /else if \(state === 'practising' && coach\) \{ word = coach\.statusWords\(\); tone = 'listening'; \}/);
  assert.match(js, /if \(play && play\.active && practising\) stopPlay\('task'\);/);
  assert.match(js, /!\(play && play\.active\) && !\(coach && coach\.busy\(\)\)/, 'the Knot does not fall asleep mid-practice');
  assert.match(css, /#toolbar\[data-knot-state='practising'\] #orb \{ --knot-accent: #C58AFF; \}/, 'listening\'s orchid');
  const spec = require('../renderer/knot-spec.js');
  const S = spec.SPEC || spec;
  assert.ok(!JSON.stringify(Object.keys(S.states || {})).includes('practising'), 'no new body in the spec: it reuses listening');
});

test('4. the card takes the mouse and the finger, is masked from screen reads, follows the Knot, and Esc cancels', () => {
  assert.match(js, /#tour, #tour-tuck, #coach-card'\) \|\| overPillAt\(cssX, cssY\)\);/);
  assert.match(js, /const TOUCH_CONTROLS = '[^']*#coach-card';/);
  assert.match(js, /nus\.assignmentPainted\(\{ coach: shown \?/);
  assert.match(js, /if \(coach\) coach\.relayout\(\);/);
  assert.match(js, /if \(e\.key === 'Escape' && coach && coach\.esc\(\)\) return;/);
  assert.match(js, /onLayout: \(\) => \{ placeKnotPanel\(\); if \(coach\) coach\.tuck\(knotPanel\.open\); \},/);
  assert.match(js, /onState: \(\) => \{ syncKnotUi\(\); if \(knotPanel\) knotPanel\.setNote\(coach\.panelNote\(\)\); \},/);
  assert.match(js, /!pttHeld && !\(coach && coach\.blocksPanel\(\)\);/);
});

test('5. the Knot menu: "What can I ask you?" and "Speaking practice" rows, answered on coach:act', () => {
  const Menu = require('../renderer/knot-menu.js');
  const Q = require('../renderer/quick-options.js');
  const C = require('../renderer/coach.js');
  function node(tag) {
    const n = { tag, children: [], dataset: {}, attrs: {}, listeners: {}, hidden: false, className: '', _text: '', style: {},
      classList: { contains: (c) => n.className.split(' ').includes(c) },
      setAttribute(k, v) { n.attrs[k] = String(v); }, appendChild(c) { n.children.push(c); return c; },
      addEventListener(t, f) { (n.listeners[t] = n.listeners[t] || []).push(f); },
      click() { for (const f of n.listeners.click || []) f({}); }, focus() {},
      get textContent() { return n._text + n.children.map((c) => c.textContent).join(''); },
      set textContent(v) { n._text = String(v); n.children = []; } };
    return n;
  }
  const acted = [];
  const m = Menu.create({ doc: { createElement: node }, options: Q, read: () => null, write: () => null, action: (id) => acted.push(id), place: () => {}, onChange: () => {}, setTimer: () => 1, clearTimer: () => {}, extras: () => C.MENU.map((r) => ({ id: r.id, label: r.label })) });
  m.show('knot');
  const rows = m.el.children.filter((c) => c.tag === 'button').map((b) => b.textContent);
  assert.ok(rows.indexOf('What can I ask you?') >= 0 && rows.indexOf('Speaking practice') > rows.indexOf('What can I ask you?'));
  assert.ok(rows.indexOf('Speaking practice') < rows.indexOf('Open the dashboard'), 'above the separator');
  m.el.children.find((c) => c.dataset.action === 'coach-practice').click();
  assert.deepEqual(acted, ['coach-practice']);
  assert.equal(m.open, false);
  const plain = Menu.create({ doc: { createElement: node }, options: Q, read: () => null, write: () => null, action: () => {}, place: () => {}, onChange: () => {}, setTimer: () => 1, clearTimer: () => {} });
  plain.show('knot');
  assert.ok(!plain.el.children.some((c) => c.dataset.action === 'coach-practice'), 'no rows without the host asking');
  assert.match(js, /extras: \(\) => \(coach \? coach\.menuRows\(\) : \[\]\),/);
  assert.match(js, /if \(coach && coach\.menuAction\(id\)\) return; nus\.guideAsk\(\{ action: id \}\);/, 'a coach row never goes out on the guide path');
});

test('6. the hover panel carries the time left as one line under the count', () => {
  const P = require('../renderer/task-panel.js');
  function node(tag) {
    const n = { tag, children: [], dataset: {}, attrs: {}, listeners: {}, hidden: false, className: '', _text: '', style: {},
      classList: { toggle() {}, contains: (c) => n.className.split(' ').includes(c) },
      setAttribute(k, v) { n.attrs[k] = String(v); }, appendChild(c) { n.children.push(c); return c; },
      addEventListener(t, f) { (n.listeners[t] = n.listeners[t] || []).push(f); },
      all() { return n.children.flatMap((c) => [c, ...c.all()]); },
      get textContent() { return n._text + n.children.map((c) => c.textContent).join(''); },
      set textContent(v) { n._text = String(v); n.children = []; } };
    return n;
  }
  const host = node('div');
  const p = P.create({ doc: { createElement: node, activeElement: null }, host, send: () => {}, onLayout: () => {}, now: () => Date.parse('2026-12-08T10:00:00'), emptyOk: true });
  p.setOpen(true);
  assert.ok(!p.el.all().some((n) => n.className === 'tp-note'));
  p.setNote('Practising, 2 minutes left');
  const note = p.el.all().find((n) => n.className === 'tp-note');
  assert.equal(note.textContent, 'Practising, 2 minutes left');
  p.setNote('');
  assert.ok(!p.el.all().some((n) => n.className === 'tp-note'), 'gone with the session');
  assert.match(css, /\.tp-note \{/);
});

test('7. the rules: never a guide channel, no eyes or face, no em dashes, no markup from a message', () => {
  const code = coach.replace(/^\s*\/\/.*$/gm, '');
  assert.doesNotMatch(code, /guide[:A-Z]|guideAsk|guide:bubble|guide:say|guide:hint/);
  const block = js.slice(js.indexOf('function reportCoachRect('), js.indexOf("nus.on('settings:changed'", js.indexOf('function reportCoachRect(')));
  assert.doesNotMatch(block, /guideAsk|guide:/, 'the mount sends on coach:act only');
  for (const [f, src] of [['coach.js', coach], ['coach.css', css]]) {
    assert.doesNotMatch(src, /\b(eyes?|pupils?|face|eyelids?|mouth)\b/i, f + ': the Knot has no eyes and no face');
    assert.doesNotMatch(src, /—/, f + ': no em dashes');
  }
  assert.doesNotMatch(coach, /innerHTML|insertAdjacentHTML|outerHTML/, 'words go in as text');
  assert.doesNotMatch(coach, /localStorage|writeFile|require\(/, 'the Knot never writes; main does');
  assert.doesNotMatch(coach, /id = 'notnow'|'notnow'/, 'the bare notnow id is the renderer\'s');
  assert.doesNotMatch(coach, /console\.|nus\.log/, 'no words in any log');
  // The hooks added to shared files carry no em dash either.
  for (const f of ['knot-menu.js', 'task-panel.js']) assert.doesNotMatch(read(f), /—/, f);
});

test('8. coach:say speaks through its own small path: no log line, no trace of the words, never the guide queue or the bubble', () => {
  const start = js.indexOf('function coachSpeakOne(text, done) {');
  assert.ok(start > 0);
  // A long line is said whole, in sentence pieces of 400 characters or fewer, and stops at the first piece that is not 'ok'.
  const whole = js.slice(js.indexOf('function coachSayParts(text) {'), start);
  assert.doesNotMatch(whole, /vlog|nus\.log|console\.|trMark|\bsay\(|sayQueue|sayNext|guide|bubble|hint/);
  assert.ok(whole.includes("if (r !== 'ok' || ++i >= parts.length) return done(r); coachSpeakOne(parts[i], next);"));
  const parts = new Function(whole.slice(0, whole.indexOf('  function coachSpeak(text, done) {')) + '; return coachSayParts;')();
  const long = Array.from({ length: 12 }, (_, i) => 'This is sentence number ' + i + ' of a long reply that keeps going for a while.').join(' ');
  const got = parts(long);
  assert.ok(got.length >= 2 && got.every((p) => p.length <= 400 && /[.!?]$/.test(p)), 'pieces end at a sentence end');
  assert.equal(got.join(' '), long, 'nothing is lost');
  assert.deepEqual(parts('One short line.'), ['One short line.']);
  assert.deepEqual(parts('   '), []);
  const body = js.slice(start, js.indexOf('\n  }\n', start));
  // Not say(): say() and sayNext() log the head of every line they speak.
  assert.doesNotMatch(body, /vlog|nus\.log|console\.|trMark|\bsay\(|sayQueue|sayNext|guide|bubble|hint/, 'no log, no trace, no guide path');
  assert.match(body, /nus\.voiceSay\(line\)/, 'the Knot\'s own voice when it is there');
  assert.match(body, /new SpeechSynthesisUtterance\(line\)/, 'else the Windows voice');
  assert.match(body, /if \(!companionVoiceEnabled\) return end\('off'\);/, 'speech off is respected and answered');
  assert.match(body, /if \(pttHeld\) return end\('talk_key'\);/);
  assert.match(body, /stopSpeaking\(\);\n\s+const gen = voiceGen;/, 'stops what was sounding; a later stop cuts it');
  // Main's voice:say handler logs no text and keeps no file of a line that is not a fixed one.
  const main = fs.readFileSync(path.join(__dirname, '..', 'index.js'), 'utf8');
  const handler = main.slice(main.indexOf("companionIpc.handle('companion:voice:say'"), main.indexOf("companionIpc.on('companion:voice:stop'"));
  assert.doesNotMatch(handler, /log\(|console\.|trace/i);
  assert.match(main, /keep: \(line\) => LINES\.includes\(line\) \|\| TOUR_LINES\.has\(line\) \|\| /, 'the line cache keeps only fixed lines');
  // Wired at mount, and the meter level and the hush with it.
  assert.match(js, /speak: coachSpeak,\n\s+hush: \(\) => stopSpeaking\(\),/);
});

test('the set-up card shows language practice as coming soon: a disabled choice that cannot be picked', () => {
  const card = read('coach.js');
  assert.ok(card.includes("const soon = make('button', 'cc-kind soon', 'Language practice (coming soon)');"));
  assert.ok(card.includes('soon.disabled = true;'));
  assert.equal(/soon\.dataset\.kind|soon\.addEventListener/.test(card), false, 'it is not one of the kinds and has no click');
  assert.ok(read('coach.css').includes('#coach-card .cc-kind.soon, #coach-card .cc-kind.soon:hover {'));
});

test('9. a practice line that falls back to the system voice uses only a voice that runs on this computer; with none it is answered no_voice', () => {
  const at = js.indexOf('function coachLocalVoice(voices, picked) {');
  assert.ok(at > 0, 'the choice is its own small function');
  const pick = new Function(js.slice(at, js.indexOf('\n  }\n', at) + 4) + '; return coachLocalVoice;')();
  const v = (name, lang, localService) => ({ name, lang, localService });
  const david = v('Microsoft David', 'en-US', true), zira = v('Microsoft Zira', 'en-GB', true), hedda = v('Microsoft Hedda', 'de-DE', true);
  const online = v('Microsoft Guy Online (Natural)', 'en-US', false), unknown = v('Some voice', 'en-US', undefined);
  assert.equal(pick([online, david, zira], online), david, 'the usual voice is a remote one: the first local English voice instead');
  assert.equal(pick([online, david, zira], zira), zira, 'the usual voice, when it runs here');
  assert.equal(pick([online, unknown], online), null, 'only remote voices, or ones that do not say: none');
  assert.equal(pick([hedda, online], null), null, 'no local English voice: none');
  assert.equal(pick([], null), null);
  assert.equal(pick(null, null), null);
  assert.equal(pick([david], unknown), david);
  // The coach's fallback asks it, speaks with that voice only, and says so when there is none.
  const start = js.indexOf('function coachSpeakOne(text, done) {');
  const body = js.slice(start, js.indexOf('\n  }\n', start));
  assert.match(body, /const local = coachLocalVoice\(speechSynthesis\.getVoices\(\), voice\);\n\s+if \(!local\) return end\('no_voice'\);/);
  assert.match(body, /u\.voice = local;/);
  assert.doesNotMatch(body, /u\.voice = voice;/, 'never the app-wide choice, which may be a remote voice');
  assert.equal((body.match(/new SpeechSynthesisUtterance\(/g) || []).length, 1, 'one place makes the utterance');
  assert.ok(body.indexOf("if (!local) return end('no_voice');") < body.indexOf('new SpeechSynthesisUtterance(line)'), 'checked before anything is handed to the system voice');
  // Ordinary speech of Nūs keeps its own choice.
  assert.match(js, /voice = vs\.find\(\(v\) => \/Natural\/i\.test\(v\.name\) && \/Guy\|Andrew\|Brian\|Christopher\|Ryan\/i\.test\(v\.name\)\)\n\s+\|\| vs\.find\(\(v\) => \/Natural\|Online\/i\.test\(v\.name\)\) \|\| vs\[0\] \|\| null;/);
  // And the card answers no_voice like any other "not spoken": the line is on the card already.
  assert.ok(coach.includes("act(t.id, 'said', str(result || 'ok', 20));"));
});

test('10. a caller that waited for a cancelled opening of the mic opens it again only if someone still wants it', () => {
  const at = js.indexOf('function startMic() {');
  const body = js.slice(at, js.indexOf('\n  }\n', at));
  // The waiter: nothing open after the opening it waited for, and still wanted by the talk key,
  // Listen, a practice or the set-up's mic check.
  assert.ok(body.includes('if (micOpening) return micOpening.then(() => { if (!micStream && (pttHeld || captureOn() || coachMicOn || tourMic)) return startMic(); });'));
  // Run it: an opening that is cancelled while a second caller waits.
  const run = (want) => {
    const env = { opened: 0, micStream: null, cancel: false, pttHeld: false, capture: false, coachMicOn: false, tourMic: false, ...want };
    const make = new Function('env', `
      let micOpening = null;
      const captureOn = () => env.capture;
      const openMic = () => new Promise((res) => { env.opened++; env.finish = () => { if (!env.cancel) env.micStream = {}; res(); }; });
      ${body.replace(/\bmicStream\b/g, 'env.micStream').replace(/\bpttHeld\b/g, 'env.pttHeld').replace(/\bcoachMicOn\b/g, 'env.coachMicOn').replace(/\btourMic\b/g, 'env.tourMic')}
      }
      return startMic;`);
    const startMic = make(env);
    return { env, startMic };
  };
  const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
  return (async () => {
    // Listen on, a tap of the talk key, Listen off, all inside one opening: nobody wants the mic.
    const a = run({ cancel: true });
    a.startMic(); a.startMic();
    a.env.finish();
    await settle();
    assert.equal(a.env.opened, 1, 'the mic is not opened again for nobody');
    // Each of the four still wanting it opens it again.
    for (const k of ['pttHeld', 'capture', 'coachMicOn', 'tourMic']) {
      const b = run({ cancel: true, [k]: true });
      b.startMic(); b.startMic();
      b.env.finish();
      await settle();
      assert.equal(b.env.opened, 2, k + ' still wants the mic: it opens again');
    }
    // An opening that worked: the waiter opens nothing more.
    const c = run({ coachMicOn: true });
    c.startMic(); c.startMic();
    c.env.finish();
    await settle();
    assert.equal(c.env.opened, 1);
  })();
});
