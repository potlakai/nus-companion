// The tutor: one problem at a time, one hint at a time.
//
//   ask, or "check my work" -> which class? -> read the screen -> a lesson:
//   Nudge -> Next step (again and again) -> Full working, each only when asked.
//
// The whole lesson, answer included, lives here in the main process. What goes
// to the card is view(): the hints asked for so far and nothing else, and only
// what the class's rule allows. So the card cannot show an answer early, and a
// hint that gives the answer away is cut before it leaves (leak.js).
//
// Pure JS with injected dependencies, so it can be tested without Electron:
//   settings()          -> the raw tutor settings (rules.js normalize)
//   front()             -> { title } of the window in front, or null
//   capture({ kind, question, previous, front }) -> { dataUrl, cursor, closeUp, reading } | null
//                          (closeUp: the problem they are on, large; reading: the lines about it, guide/closer.js)
//   circleKeys          -> the keys for circling something, for "I can't read that part"
//   complete({ system, text, image, signal, onDelta }) -> the reply text
//   checkChem(chem, { verdict }) -> { ok, problems, facts, hidden } (chem/check.js)
//   send(channel, payload), stopVoice(), mark(line, cap), record(rec), log(msg), now()
'use strict';

const { LEVELS, RULES, normalize, classForTitle, ruleFor } = require('./rules');
const { buildLessonRequest, buildRedoRequest, buildAskRequest, buildSimilarRequest, parseLesson, parseSoFar, readLesson, readAsk } = require('./request');
const { withoutAnswer, leaks, sentences } = require('./leak');
const { readDraw } = require('../draw/spec');
const { checkChem, showsAnswer } = require('../chem/check');
const { plainAskError } = require('../ask-error');

const PICK_MS = 2 * 60 * 60 * 1000;   // a class picked by hand holds this long for the same window
const SURE = 0.6;                     // below this, a check claims nothing
const EARLY_MS = 250;                 // how often a reply still being written is looked at

class Tutor {
  constructor(deps) {
    this.d = Object.assign({ front: async () => null, stopVoice: () => {}, checkChem, mark: () => {}, record: () => {}, log: () => {}, now: () => Date.now() }, deps);
    this.gen = 0;            // bumps whenever what is on the card is replaced; stale replies check it
    this.ctl = null;
    this.phase = 'idle';     // idle | class | reading | lesson | checked | note
    this.open = false;
    this.lesson = null;
    this.asked = null;       // the ask being answered, for "Try again" and after a class is picked
    this.picked = null;      // { name, title, at }
    this.className = '';
    this.reset();
  }

  reset() { this.steps = 0; this.full = false; this.simple = false; this.reply = null; this.talk = []; this.busy = ''; this.note = null; this.partial = false; }
  settings() { return normalize(this.d.settings()); }
  rule() { return ruleFor(this.settings(), this.className); }
  showing() { return this.open; }
  kept() { return !this.open && Boolean(this.lesson); }
  working() { return Boolean(this.ctl); }

  // ---- asks -------------------------------------------------------------------
  help(question = '', opts = {}) { return this.begin({ kind: 'help', question, ...opts }); }
  check(question = '') { return this.begin({ kind: 'check', question }); }
  // The watcher noticed another problem (guide/assignment.js). -> true once it is on the card.
  notice() { return this.ctl ? Promise.resolve(false) : this.begin({ kind: 'auto', question: '' }); }

  async begin(ask) {
    const gen = this.take();
    const auto = ask.kind === 'auto';
    this.asked = ask;
    if (!auto) { this.d.stopVoice(); this.busy = ask.kind === 'check' ? 'Reading your work' : 'Reading the problem'; if (!this.lesson || ask.kind !== 'check') this.phase = 'reading'; this.open = true; this.show(); }
    let front = null;
    try { front = await this.d.front(); } catch (_) { front = null; }
    if (gen !== this.gen) return false;
    const title = (front && front.title) || '';
    if (!this.settleClass(title, ask)) {
      if (auto) { this.ctl = null; return false; }     // nobody asked: no question out of the blue
      this.ctl = null; this.busy = ''; this.phase = 'class'; this.show();
      return false;
    }
    return this.read(gen, ask, front);
  }

  // Which class is this for? The window's title says, or the student did. False: ask them.
  settleClass(title, ask) {
    const s = this.settings();
    const found = classForTitle(s, title);
    if (found) { this.className = found.name; return true; }
    if (!s.classes.length) { this.className = ''; return true; }
    const p = this.picked;
    const same = p && this.d.now() - p.at < PICK_MS && (p.title === title || ask.kind !== 'help');
    if (!same || (p.name && !s.classes.some((c) => c.name === p.name))) { this.wanted = title; return false; }
    this.className = p.name;
    return true;
  }
  pickClass(name) {
    const c = this.settings().classes.find((x) => x.name === name);
    this.picked = { name: c ? c.name : '', title: this.wanted || '', at: this.d.now() };
    return this.begin(this.asked || { kind: 'help', question: '' });
  }

  // "Which class is this for?" answered out loud. -> true when it was one of them.
  hearClass(text) {
    if (!this.open || this.phase !== 'class') return false;
    const c = classForTitle(this.settings(), text);
    if (!c && !/^\W*(?:it'?s )?(?:something else|none(?: of (?:them|those|these))?|another one|other)\W*$/i.test(String(text || ''))) return false;
    this.pickClass(c ? c.name : '');
    return true;
  }

  // One look at the screen and one call.
  async read(gen, ask, front) {
    const { kind, question } = ask, before = this.lesson, started = this.d.now();
    const s = this.settings(), rule = this.rule();
    const signal = this.ctl.signal;
    let early = false;
    const rec = { kind, ms: 0, outcome: 'error', rule: rule.id };
    try {
      const cap = await this.d.capture({ kind, question, previous: before ? before.label : '', front });
      if (gen !== this.gen) return false;
      if (!cap || !cap.dataUrl) { rec.outcome = 'no picture'; if (kind !== 'auto') this.fail('I could not read the screen.', process.platform === 'darwin' ? 'In the menu bar, click my icon, choose Mac permissions, and press Allow beside Screen Recording.' : 'Allow screen capture for Just Click, then try again.'); return false; }
      const wrong = before && before.lines.find((l) => l.ok === 'no');
      const req = buildLessonRequest({ kind, question, window: front, cursor: cap.cursor, reading: cap.reading, level: s.level, ruleId: rule.id, otherThan: ask.otherThan,
        previous: before ? { label: before.label, problem: before.problem, wrong: wrong ? wrong.text : '' } : null });
      // What they think of the work, and the nudge, are written before the steps are: they
      // go on the card while the rest arrives, once any chemistry in them holds.
      let raw = '', lookedAt = 0, looking = false, over = false;
      const onDelta = (piece) => {
        if (gen !== this.gen || kind === 'auto' || rule.id === 'explain' || ask.want) return;
        raw += piece;
        if (early || looking || this.d.now() - lookedAt < EARLY_MS) return;
        lookedAt = this.d.now();
        const so = parseSoFar(raw);
        if (!so || so.found !== true || (so.same && kind !== 'check') || so.unread || !so.answer || !Array.isArray(so.steps)) return;
        if (kind === 'check' && typeof so.confidence !== 'number') return;
        const lesson = readLesson(so);
        if (lesson) lesson.rule = rule.id;
        if (!lesson || !lesson.nudge.say || lesson.verdict === 'done' || (kind === 'check' && lesson.verdict === 'none')) return;
        const up = () => { early = true; if (kind === 'check') this.judged(lesson, cap, true); else this.put(lesson, 'lesson', true); this.speak(); };
        if (!lesson.chem && !lesson.nudge.draw) { up(); return; }
        looking = true;
        this.holds(lesson).then((ok) => { if (ok && !over && gen === this.gen) up(); }).catch((e) => this.d.log('early look: ' + e.message));
      };
      const text = await this.d.complete({ ...req, image: cap.dataUrl, closeUp: cap.closeUp, signal, onDelta });
      over = true;
      if (gen !== this.gen) return false;
      const r = parseLesson(text);
      rec.outcome = r.ok ? 'ok' : r.reason;
      if (!r.ok) { if (kind !== 'auto') this.fail('I could not work this one out.', 'Scroll so the whole problem shows, then try again.'); return false; }
      r.lesson.rule = rule.id;
      const lesson = await this.sound(r.lesson, req, cap, signal, gen, rec);
      if (gen !== this.gen) return false;
      return this.took(lesson, ask, before, cap, early);
    } catch (e) {
      if (gen !== this.gen) return false;
      if (e && e.name === 'AbortError') { rec.outcome = 'stopped'; this.close(); return false; }
      this.d.log('failed: ' + (e && e.message));
      if (kind !== 'auto') this.fail(plainAskError(e), '');
      return false;
    } finally {
      rec.ms = this.d.now() - started;
      if (gen === this.gen) { this.ctl = null; this.partial = false; if (this.busy) { this.busy = ''; if (this.open) this.show(); } }
      try { this.d.record(rec); } catch (_) { /* a log never breaks a lesson */ }
    }
  }

  // Fit to show before the rest has come? Chemistry that does not hold waits for its second look.
  async holds(lesson) {
    const found = lesson.chem ? await this.d.checkChem(lesson.chem, { verdict: lesson.verdict }) : null;
    if (found && !found.ok) return false;
    await this.fit(lesson, found);
    return true;
  }
  // Praise only for what it is sure of.
  doubt(lesson) { if ((lesson.verdict === 'done' || lesson.verdict === 'right') && lesson.confidence < SURE) lesson.verdict = 'unsure'; }
  // What a check found, on the card.
  judged(lesson, cap, partial = false) {
    this.doubt(lesson);
    this.put(lesson, 'checked', partial);
    const wrong = lesson.lines.find((l) => l.ok === 'no');
    if (wrong) Promise.resolve().then(() => this.d.mark(wrong.text, cap)).catch((e) => this.d.log('mark: ' + e.message));
  }

  // Chemistry is worked out again by code before anyone sees it. If it does not hold,
  // the AI looks once more, told what is wrong. If it still does not, the lesson says so.
  async sound(first, req, cap, signal, gen, rec) {
    if (first.unread) return first;
    if (!first.found || first.same || !first.chem) return this.fit(first, null);
    const look = async (lesson) => { try { return await this.d.checkChem(lesson.chem, { verdict: lesson.verdict }); } catch (e) { this.d.log('chemistry check: ' + e.message); return { ok: false, failed: true, problems: [], facts: [], read: [], hidden: [], answers: [] }; } };
    let lesson = first, found = await look(first);
    // A check that could not run says nothing about the chemistry: no second look, and no "it holds" either.
    if (!found.ok && !found.failed && gen === this.gen) {
      this.d.log('chemistry did not hold: ' + found.problems.join('; '));
      rec.again = true;
      if (this.open && this.busy) { this.busy = 'Checking the chemistry'; this.show(); }
      try {
        const r = parseLesson(await this.d.complete({ ...buildRedoRequest(req, first, found), image: cap.dataUrl, closeUp: cap.closeUp, signal, careful: true }));
        // Looking again, it may see that a part cannot be read: then that is what the student hears.
        if (r.ok) r.lesson.rule = first.rule;
        if (r.ok && r.lesson.unread) return r.lesson;
        if (r.ok && r.lesson.found && !r.lesson.same) {
          // Dropping the structures is not an answer to what was wrong with them.
          const second = r.lesson.chem ? await look(r.lesson) : null;
          if (second && !second.failed && second.problems.length <= found.problems.length) { lesson = r.lesson; found = second; }
        }
      } catch (e) {
        if (e && e.name === 'AbortError') throw e;
        this.d.log('second look failed: ' + (e && e.message));
      }
      if (!found.ok) { this.d.log('still does not hold: ' + found.problems.join('; ')); rec.unsound = true; }
    }
    return this.fit(lesson, found);
  }
  // What the check found, put on the lesson; and no drawing in a hint that shows the answer.
  async fit(lesson, found) {
    if (found) {
      lesson.facts = found.facts;
      // How the page was read, drawn again: a student sees a miscounted carbon at once, and code cannot.
      lesson.read = (found.read || []).slice(0, 2).map((a) => readDraw({ kind: 'molecule', smiles: a.smiles, caption: 'How I read ' + (/^[A-Z]$/.test(a.name) ? a.name : 'the drawing') })).filter(Boolean);
      lesson.also = lesson.chem.structures.filter((s) => s.role === 'answer').flatMap((s) => [s.name, s.smiles]).concat(found.hidden);
      // Drawn from what the check confirmed, for the full working.
      if (found.ok) {
        lesson.arrows = lesson.chem.mechanism.map((m) => readDraw({ kind: 'mechanism', ...m })).filter(Boolean);
        lesson.shapes = (found.answers || []).slice(0, 2).map((a) => readDraw({ kind: 'molecule', smiles: a.smiles, stereo: true })).filter(Boolean);
      }
      if (!found.ok) {
        lesson.check = found.failed ? 'I could not check this structure by calculating it just now, so compare it with your notes.' : 'I could not confirm this structure by calculating it again, so compare it with your notes.';
        if (['done', 'right', 'mistake'].includes(lesson.verdict)) { lesson.verdict = 'unsure'; lesson.ask = { question: found.failed ? 'I could not check the structures by calculating them just now, so I can\'t say if yours is right.' : 'I worked this out twice and my structures still do not add up, so I can\'t say if yours is right.', options: [] }; for (const l of lesson.lines) if (l.ok !== 'yes') { l.ok = 'unsure'; l.why = ''; } }
      }
    }
    if (lesson.rule === 'explain') return lesson;
    for (const h of [lesson.nudge, ...lesson.steps]) if (h.draw && await this.gives(h.draw, lesson, found)) h.draw = null;
    return lesson;
  }
  async gives(draw, lesson, found) {
    const words = [], walk = (x) => { if (typeof x === 'string') words.push(x); else if (x && typeof x === 'object') Object.values(x).forEach(walk); };
    walk(draw);
    for (const w of words) {
      if (leaks(w, lesson.answer, lesson.problem, lesson.also)) return true;
      if (found && w.length > 1 && await showsAnswer(w, found.hidden)) return true;
    }
    return false;
  }

  // A whole lesson came back.
  took(lesson, ask, before, cap, early) {
    const { kind } = ask;
    if (!lesson.found) {
      if (kind !== 'auto') this.fail('I do not see a problem on the screen.', 'Open it so the whole question shows, then try again.');
      return false;
    }
    // Better no hint than one for a problem that was read wrong.
    if (lesson.unread) {
      if (kind === 'auto') return false;
      this.fail('I can\'t read ' + lesson.unread.replace(/[.\s]+$/, '').replace(/^(?:I (?:can't|cannot|can not) (?:read|see|make out) )/i, '').replace(/^The /, 'the ') + ', and I would rather ask than guess.',
        'Zoom in or scroll so it shows clearly' + (this.d.circleKeys ? ', or circle it with ' + this.d.circleKeys : '') + ', then try again.');
      return false;
    }
    if (lesson.same && before && kind !== 'check') {
      if (kind === 'auto') return true;
      if (kind === 'next') { this.fail('I only see the problem we just did.', 'Go to the next one, then try again.'); return false; }
    }
    if (lesson.same && !lesson.steps.length && lesson.verdict !== 'done') { this.fail('I could not work this one out.', 'Scroll so the whole problem shows, then try again.'); return false; }
    if (early) {
      // It is already up, and may already be read: only the rest is added.
      const { nudge, lines, verdict, good, ask: asks } = this.lesson;
      this.lesson = Object.assign(lesson, { nudge }, kind === 'check' ? { lines, verdict, good, ask: asks } : {});
      this.partial = false; this.busy = '';
      this.show();
      return true;
    }
    if (kind === 'check') {
      if (lesson.verdict === 'none') { this.put(lesson, 'lesson'); this.note = { text: 'I do not see any work of yours yet, so here is a nudge to start.' }; } else this.judged(lesson, cap);
    } else if (lesson.verdict === 'done') { this.doubt(lesson); this.put(lesson, 'checked'); } else this.put(lesson, !lesson.nudge.say ? 'checked' : 'lesson');
    if (ask.want === 'full' && this.phase === 'lesson') { this.action('full'); return true; }
    this.show();
    this.speak();
    return true;
  }

  put(lesson, phase, partial = false) {
    this.reset();
    this.lesson = lesson; this.phase = phase; this.open = true; this.partial = partial;
    if (partial) this.show();
  }
  fail(text, more) { this.busy = ''; this.phase = 'note'; this.open = true; this.note = { text, more }; this.show(); this.speak(); }
  // The last ask is over, whatever it was: nothing of it may land any more.
  take() { const gen = ++this.gen; if (this.ctl) this.ctl.abort(); this.ctl = new AbortController(); this.busy = ''; this.partial = false; return gen; }

  // ---- what the student pressed or said -----------------------------------------
  action(id, text) {
    const L = this.lesson;
    if (id === 'close') { this.close(); return true; }
    if (id === 'class') { this.pickClass(String(text || '')); return true; }
    if (id === 'retry') { this.begin(this.asked || { kind: 'help', question: '' }); return true; }
    if (id === 'check') { this.check(); return true; }
    if (id === 'reading') { this.check('About the part you could not read, the student says: ' + String(text || '').slice(0, 60)); return true; }
    if (id === 'misread') { this.begin({ kind: this.asked && this.asked.kind === 'check' ? 'check' : 'help', question: 'You read the structure on the page wrong the last time' + (L && L.read && L.read.length ? ', as ' + L.read.map((d) => d.smiles).join(' and ') : '') + '. Follow the drawing again, corner by corner.' }); return true; }
    if (id === 'nextproblem') { this.begin({ kind: 'next', question: '' }); return true; }
    if (id === 'ask') { this.ask(text); return true; }
    if (!L || !this.open) return false;
    if (id === 'fresh') { this.help(''); return true; }
    if (id === 'example') { this.help('', { otherThan: L.example }); return true; }
    if (id === 'similar') { this.similar(); return true; }
    if (id === 'back') { this.d.stopVoice(); this.cancelAsk(); this.reply = null; this.show(); return true; }
    // From the checked lines, or an answer to a question, the hints come back first.
    if (id === 'nudge' || (id === 'next' && this.phase === 'checked')) {
      if (!L.nudge.say) return false;
      this.phase = 'lesson'; this.reply = null;
    } else if (id === 'next') {
      if (this.rule().id === 'explain' || this.full || this.steps >= L.steps.length) { this.show(); return false; }
      this.steps += 1; this.simple = false; this.reply = null; this.note = null;
    } else if (id === 'full') {
      if (!L.steps.length || this.partial) return false;
      if (!this.rule().full) { this.phase = 'lesson'; this.note = { rule: true, text: this.ruleLine() }; this.show(); this.speak(this.ruleLine()); return false; }
      this.phase = 'lesson'; this.full = true; this.simple = false; this.reply = null; this.note = null;
    } else if (id === 'simpler') {
      if (this.phase !== 'lesson') return false;
      this.reply = null; this.simple = !this.simple;
    } else return false;
    this.d.stopVoice();
    this.show();
    this.speak();
    return true;
  }

  // Their own problem and an example of ours are never shown under the other's rule: the class, or its
  // rule, was changed while this lesson was up.
  outOfRule() { const L = this.lesson; return Boolean(L && L.rule && (L.rule === 'explain') !== (this.rule().id === 'explain')); }

  ruleLine() { const r = this.rule(); return (r.className || 'Your default rule') + ' is set to ' + r.label.toLowerCase() + ', so I stop here.'; }

  cancelAsk() { if (this.ctl && this.reply && !this.reply.a) { this.take(); this.ctl = null; } }

  // A question about the lesson on the card.
  async ask(text) {
    const q = String(text || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    if (!q) return false;
    if (!this.lesson || this.outOfRule()) return this.help(q);
    const L = this.lesson, rule = this.rule();
    return this.answer(q, buildAskRequest({ question: q, lesson: L, seen: this.shown().map((h) => h.say), talk: this.talk, level: this.settings().level, ruleId: rule.id }),
      (a) => (this.full ? a : withoutAnswer(a, L, 'That would give the answer away. Try the hint above first, then ask me to check it.')));
  }
  similar() { return this.answer('A similar one', buildSimilarRequest({ lesson: this.lesson, level: this.settings().level }), (a) => a); }

  async answer(q, req, clean) {
    const gen = this.take(), started = this.d.now();
    this.d.stopVoice();
    this.open = true; this.reply = { q, a: '' }; this.show();
    let outcome = 'error';
    try {
      const a = readAsk(await this.d.complete({ ...req, signal: this.ctl.signal }));
      if (gen !== this.gen) return false;
      if (!a) throw new Error('empty reply');
      outcome = 'ok';
      this.reply = { q, a: clean(a) };
      this.talk.push({ q, a: this.reply.a });
    } catch (e) {
      if (gen !== this.gen) return false;
      if (e && e.name === 'AbortError') { this.close(); return false; }
      this.reply = { q, a: plainAskError(e), failed: true };
    } finally {
      if (gen === this.gen) this.ctl = null;
      try { this.d.record({ kind: 'ask', ms: this.d.now() - started, outcome, rule: this.rule().id }); } catch (_) { /* a log never breaks a lesson */ }
    }
    this.show();
    this.speak();
    return true;
  }

  // Closed, not forgotten: "bring back the lesson" opens it where it was.
  close() {
    this.gen++;
    if (this.ctl) this.ctl.abort();
    this.ctl = null; this.busy = '';
    if (this.partial) { this.lesson = null; this.partial = false; }
    if (this.reply && !this.reply.a) this.reply = null;
    if (!this.open) return false;
    this.open = false;
    this.d.stopVoice();
    this.d.send('tutor:view', null);
    return true;
  }
  // Stop: nothing is asked or said any more. keep: a finished lesson stays up to be read.
  stop(keep) {
    if (!keep || !this.open || !this.lesson || this.partial || !['lesson', 'checked'].includes(this.phase)) return this.close();
    this.gen++;
    if (this.ctl) this.ctl.abort();
    this.ctl = null; this.busy = '';
    if (this.reply && !this.reply.a) this.reply = null;
    this.d.stopVoice();
    this.show();
    return true;
  }
  reopen() {
    if (!this.lesson) return false;
    if (!['lesson', 'checked'].includes(this.phase)) { this.phase = 'lesson'; this.note = null; }
    this.open = true; this.show();
    return true;
  }
  // A setting changed: the rule, the text size or the voice may be another one now.
  refresh() { if (!this.rule().full) this.full = false; if (this.open) this.show(); }

  // ---- what the card gets ----------------------------------------------------------
  // The hints asked for so far, made safe to show.
  shown() {
    const L = this.lesson, explain = this.rule().id === 'explain';
    if (!L) return [];
    const pick = (h) => (this.simple && h.simple ? h.simple : h.say);
    const safe = (h, instead, now) => ({
      say: withoutAnswer(now ? pick(h) : h.say, L, instead),
      math: h.math.filter((m) => !leaks(m, L.answer, L.problem, L.also)),
      draw: h.draw || null,
      simpler: Boolean(h.simple),
    });
    const nudge = safe(L.nudge, 'Look again at what the problem asks for, and at which method fits it.', this.steps === 0);
    const wrong = L.lines.find((l) => l.ok === 'no');
    if (!nudge.math.length && wrong) nudge.math = [wrong.text];
    if (explain || this.steps === 0) return [nudge];
    return [nudge, ...L.steps.slice(0, this.steps).map((st, i) => safe(st, 'Do this step yourself, then ask me to check it.', i === this.steps - 1))];
  }

  view() {
    if (!this.open) return null;
    const s = this.settings(), rule = this.rule(), L = this.lesson;
    const v = { phase: this.phase, title: 'Homework help', sub: '', busy: this.busy, body: [], actions: [], voice: s.voice, textSize: s.textSize, canAsk: false, label: (L && L.label) || '' };
    const act = (id, label, tone, off) => v.actions.push({ id, label, tone: tone || 'quiet', off: Boolean(off) });
    const say = (text, role) => v.body.push({ type: 'say', role: role || 'now', text: sentences(text) });
    if (this.phase === 'class') {
      v.title = 'Which class is this for?'; v.sub = 'Pip follows that class\'s rules';
      v.classes = s.classes.map((c) => ({ name: c.name, rule: RULES[c.rule].label }));
      act('class', 'Something else');
      return v;
    }
    v.sub = [rule.className, rule.label].filter(Boolean).join(', ').replace(/, (\w)/, (_, c) => ', ' + c.toLowerCase());
    if (this.phase === 'reading') { v.title = this.asked && this.asked.kind === 'check' ? 'Check my work' : 'Homework help'; return v; }
    if (this.phase === 'note') {
      v.pose = 'confused';
      say(this.note.text); if (this.note.more) say(this.note.more, 'quiet');
      act('retry', 'Try again', 'gold');
      return v;
    }
    if (this.outOfRule()) {
      v.title = L.label || 'Homework help';
      const explain = rule.id === 'explain';
      say(explain ? 'This class is set to explain only now, so I won\'t work on your own problem.' : 'The rule for this class changed, so let me look at your problem again.');
      act('fresh', explain ? 'Show me an example' : 'Look again', 'gold');
      return v;
    }
    v.canAsk = !this.partial;
    v.title = L.label || 'Homework help';
    if (this.reply) {
      v.question = this.reply.q;
      if (this.reply.a) say(this.reply.a); else v.busy = 'Thinking';
      act('back', this.phase === 'checked' ? 'Back to my work' : 'Back to the hint');
      return v;
    }
    if (this.phase === 'checked') return this.checkedView(v, act, say);
    if (rule.id === 'explain') {
      // One lesson on another problem, worked from start to end: it is not theirs, so nothing is held back.
      const n = this.shown()[0];
      say(n.say);
      const lines = [L.example, ...L.steps.flatMap((st) => st.work)].filter(Boolean);
      if (lines.length) v.body.push({ type: 'math', lines });
      // The example is not their problem, so its drawings hold nothing back.
      for (const st of L.steps) if (st.drawWork || st.draw) v.body.push({ type: 'drawing', draw: st.drawWork || st.draw });
      if (this.note) v.body.push({ type: 'note', text: this.note.text, settings: Boolean(this.note.rule) });
      act('close', 'Got it', 'gold'); act('example', 'Another example');
      if (n.simpler) act('simpler', this.simple ? 'Say it the first way' : 'Explain simpler');
      return v;
    }
    v.levels = [{ label: 'Nudge', on: true }, { label: 'Next step', on: this.steps > 0 || this.full }];
    if (rule.full) v.levels.push({ label: 'Full working', on: this.full });
    v.levels[this.full ? 2 : this.steps ? 1 : 0].now = true;
    if (this.full) {
      // A mechanism with as many steps as the working goes beside it, step by step; else after it.
      const arrows = L.arrows || [], beside = arrows.length === L.steps.length;
      L.steps.forEach((st, i) => {
        v.body.push({ type: 'say', role: 'quiet', text: [(i + 1) + '. ' + (this.simple && st.simple ? st.simple : st.say)] });
        if (st.work.length) v.body.push({ type: 'math', lines: st.work });
        const shown = st.drawWork || (beside ? arrows[i] : st.draw);
        if (shown) v.body.push({ type: 'drawing', draw: shown });
      });
      if (!beside) for (const draw of arrows) v.body.push({ type: 'drawing', draw });
      v.body.push({ type: 'answer', text: L.answer, check: L.check });
      for (const draw of L.shapes || []) v.body.push({ type: 'drawing', draw });
      act('similar', 'Try a similar one', 'gold'); act('nextproblem', 'Next problem');
      if (L.steps.some((st) => st.simple)) act('simpler', this.simple ? 'Say it the first way' : 'Explain simpler');
      return v;
    }
    if (this.note && !this.note.rule) say(this.note.text, 'quiet');
    const hints = this.shown(), now = hints[hints.length - 1], left = L.steps.length - this.steps;
    // Earlier steps stay above. The nudge has done its work once there is a step.
    for (const [i, h] of hints.entries()) if (i > 0 && h !== now) say(i + '. ' + h.say, 'quiet');
    v.body.push({ type: 'say', role: 'now', text: sentences(now.say), n: hints.length > 1 ? hints.length - 1 : 0 });
    if (now.math.length) v.body.push({ type: 'math', lines: now.math });
    if (now.draw) v.body.push({ type: 'drawing', draw: now.draw });
    if (!this.steps) this.howRead(v);
    const stuck = !rule.full && !left && !this.partial;
    if (stuck || (this.note && this.note.rule)) v.body.push({ type: 'note', text: this.ruleLine(), settings: true });
    act('check', L.lines.some((l) => l.ok === 'no') ? 'I fixed it' : 'Check my work', 'gold');
    if (left > 0 || this.partial) act('next', this.steps ? 'Another step' : 'Next step', 'quiet', this.partial && left <= 0);
    if (rule.full && this.steps > 0) act('full', 'Full working', 'quiet', this.partial);
    if (now.simpler) act('simpler', this.simple ? 'Say it the first way' : 'Explain simpler');
    if (!this.steps && L.read && L.read.length) act('misread', 'That\'s not my molecule');
    return v;
  }
  howRead(v) { for (const draw of this.lesson.read || []) v.body.push({ type: 'drawing', draw }); }

  checkedView(v, act, say) {
    const L = this.lesson, words = this.verdictWords();
    v.title = 'Check my work'; v.label = L.label;
    if (L.verdict === 'done') {
      v.pose = 'celebrating';
      v.won = { head: words[0], sub: words[1] };
      const last = L.lines[L.lines.length - 1];
      if (last) v.body.push({ type: 'math', lines: [last.text] });
      act('nextproblem', 'Next problem', 'gold');
      return v;
    }
    const at = L.lines.findIndex((l) => l.ok !== 'yes') + 1;
    v.lines = L.lines.map((l) => ({ text: l.text, ok: l.ok, word: { yes: 'Good', no: 'Look here', unsure: 'Can\'t tell', waiting: 'Waiting on line ' + at }[l.ok] }));
    say(words.filter(Boolean).join(' '), 'quiet');
    this.howRead(v);
    if (L.verdict === 'mistake') { act('nudge', 'Give me a nudge', 'gold'); act('check', 'Check again'); } else if (L.verdict === 'right') { act('nudge', 'Keep going', 'gold'); act('check', 'Check again'); } else {
      L.ask.options.forEach((o, i) => v.actions.push({ id: 'reading', text: o, label: 'It\'s ' + o, tone: i ? 'quiet' : 'gold', off: false }));
      act('check', 'Look again', L.ask.options.length ? 'quiet' : 'gold');
      if (L.nudge.say) act('nudge', 'Give me a nudge');
    }
    if (L.read && L.read.length) act('misread', 'That\'s not my molecule');
    return v;
  }
  // What the check found, for the card and for the voice. Never the fix.
  verdictWords() {
    const L = this.lesson, n = L.lines.length, at = L.lines.findIndex((l) => l.ok !== 'yes') + 1;
    const why = (text) => { const s = withoutAnswer(text, L, ''); return s && /^[a-z]{3,}[ ,']/.test(s) ? s[0].toUpperCase() + s.slice(1) : s; };
    if (L.verdict === 'done') return [n > 1 ? 'All ' + (['', '', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'][n] || n) + ' lines hold' : 'That holds', 'Finished, and right.'];
    if (L.verdict === 'mistake') return [n > 1 ? 'Not quite. Line ' + at + ' is the first one that doesn\'t hold.' : 'Not quite.', why(L.lines[at - 1].why), at < n ? 'The rest depends on it.' : ''];
    if (L.verdict === 'right') return ['Right so far.', ''];
    return [L.ask.question || 'I can\'t read your work well enough to be sure.', 'I\'d rather ask than guess.'];
  }

  show() { this.d.send('tutor:view', this.view()); }

  // The part of the card that is new, sentence by sentence, so the one being
  // said can be lit up. Whole lines of maths are looked at, not listened to.
  speak(text) {
    const v = this.view();
    if (!v || !v.voice || v.busy) return;
    let lines = text ? sentences(text) : v.body.filter((b) => b.type === 'say' && (b.role === 'now' || v.phase === 'checked')).flatMap((b) => b.text);
    if (v.won) lines = [v.won.head + '.', v.won.sub];
    if (this.full && !text) lines = ['Here is the full working.'];
    lines.filter(Boolean).forEach((line, i) => this.d.send('guide:say', { text: line, first: i === 0, sessionId: 'tutor', sid: line }));
  }
}

module.exports = { Tutor, PICK_MS, LEVELS };
