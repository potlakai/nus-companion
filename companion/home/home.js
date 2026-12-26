(() => {
  'use strict';
  const api = window.home;
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  let view = 'start', saved = 'history', selectedSession = null, currentStatus = null, searchSeq = 0;
  // My list: listCands is what the last paste gave (the page keeps the keys, the
  // boxes only hold the words and dates); listNow is the list as last painted.
  let listCands = [], listNow = null;
  const titles = { start: 'Home', mynus: 'My week', saved: 'Saved', folders: 'Files', settings: 'Settings' };
  // A page opened from inside a section keeps that section lit in the sidebar.
  const SECTION = { mynus: 'start' };
  // Apple review fix 7: a plain "Saved" is a toast that fades after 3 s; an
  // error stays, next to the control that caused it when there is one.
  let toastTimer = null;
  function toast(text) { const t = $('#toast'); clearTimeout(toastTimer); t.textContent = text || ''; t.hidden = !text; if (text) toastTimer = setTimeout(() => { t.hidden = true; }, 3000); }
  function notice(text, error = false) { if (!error) { clearNotice(); toast(text); return; } $('#notice').textContent = text; $('#notice').classList.add('error'); }
  function clearNotice() { $('#notice').textContent = ''; $('#notice').classList.remove('error'); $$('.row-error').forEach(el => el.remove()); }
  const ROW = '.row,.rail-power,.plan-tile,.key-row,.check,.field,.memory-import,.memory-form,.folder-actions,.start-actions,.item-head,form';
  const rowOf = el => el && el.closest ? el.closest(ROW) : null;
  function rowError(el, text) { const row = rowOf(el); if (!row || !row.closest('main')) return false; const next = row.nextElementSibling; const p = next && next.classList.contains('row-error') ? next : document.createElement('p'); p.className = 'row-error'; p.setAttribute('role', 'alert'); p.textContent = text; row.after(p); return true; }
  async function run(fn, button) {
    if (button && button.tagName === 'BUTTON') button.disabled = true;
    try { const r = await fn(); const row = rowOf(button), next = row && row.nextElementSibling; if (next && next.classList.contains('row-error')) next.remove(); return r; }
    catch (e) { const text = String(e.message || e).replace(/^Error invoking remote method '[^']+': Error: /,''); if (!rowError(button, text)) notice(text, true); }
    finally { if (button && button.tagName === 'BUTTON') button.disabled = false; }
  }
  // On a Mac the keys say Command, Control and Option (renderer/mac-words.js loads first).
  const MAC_KEYS = !!(window.NusMacWords && window.NusMacWords.mac);
  const chord = s => MAC_KEYS
    ? (s ? window.NusTalkKey.names(String(s).replace(/\bCtrl\b/g,'Control'),true).join('+') : 'Unavailable')
    : String(s || 'Unavailable').replace(/CommandOrControl|Control/g,'Ctrl').replace(/Return/g,'Enter');
  function paintStatus(s) {
    currentStatus = s;
    if (s.version) $('#app-version').textContent = s.version;
    $('#companion-state').textContent = s.running ? 'Pip is on' : s.pausedUntil ? 'Pip is paused' : 'Pip is off';
    document.body.classList.toggle('is-off', !s.running);
    $('#capture-toggle').textContent = s.capturing ? 'Stop listening' : 'Start listening';
    paintPower(s);
    if (s.voice) paintVoice(s.voice);
    if (s.speech) paintSpeech(s.speech);
  }
  // The off switch and Pause (Settings, Stopping Pip, and the sidebar). The tray has the same two.
  function paintPower(s) {
    const until = s.pausedUntil ? new Date(s.pausedUntil).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : '';
    $('#power-state').textContent = s.running ? 'Pip is on' : until ? 'Pip is paused' : 'Pip is off';
    $('#power-line').textContent = s.running ? 'Off means no listening, no screen reading and no clicking. The same switch is in the ' + (MAC_KEYS ? 'menu bar.' : 'tray icon.') : until ? 'Pip comes back at ' + until + '. Turn the switch on to have it back now.' : 'Pip stays off, even after a restart, until you turn it on.';
    for (const id of ['#power-toggle', '#rail-toggle']) $(id).setAttribute('aria-checked', String(!!s.running));
    $('#rail-note').textContent = s.running ? (s.capturing ? 'In a session' : 'Ready') : until ? 'Back at ' + until : 'Not listening';
    $('#power-pause').disabled = $('#power-stop').disabled = !s.running;
    $('#show-knot').disabled = !s.running;
  }
  $('#rail-toggle').onclick = $('#power-toggle').onclick = e => run(async () => { paintStatus(await api.control(currentStatus && currentStatus.running ? 'off' : 'on')); if (view === 'settings') await plans.refresh(); }, e.currentTarget);
  $('#power-pause').onclick = e => run(async () => paintStatus(await api.control('pause')), e.currentTarget);
  $('#power-restart').onclick = e => run(() => api.control('restart'), e.currentTarget);
  $('#power-quit').onclick = e => run(() => api.control('quit'), e.currentTarget);
  $('#power-stop').onclick = e => run(async () => { paintStatus(await api.control('stop')); notice('Stopped.'); }, e.currentTarget);
  const updates = window.JustClickUpdates.mount({ $, api, run });
  // What Pip runs on (Settings): plans.js paints the tiles; this is how much was asked today.
  const plans = window.JustClickPlans.mount({ list: $('#plan-list'), api, run, esc, mac: MAC_KEYS });
  function paintPlan(s) {
    const u = s.usage;
    $('#plan-usage').textContent = u && u.requests ? 'Today: ' + u.requests + ' ask' + (u.requests === 1 ? '' : 's') + (u.failed ? ' (' + u.failed + ' failed)' : '') + (u.medianFirstTokenMs != null ? ', first word in about ' + (u.medianFirstTokenMs / 1000).toFixed(1) + ' s' : '') + '. These count toward your own plan.' : '';
    // Not waited for: asking three tools how they are takes a second or two.
    plans.refresh().catch(e => notice(String(e.message || e), true));
  }
  // The Knot's own voice row: the switch reflects the setting; the note says
  // installed, downloading (with progress), or how big the one-time download is.
  function paintVoice(v) {
    const box = $('#own-voice'), note = $('#own-voice-note'), prog = $('#own-voice-progress');
    if (!box) return;
    paintVoiceOffer(v);
    box.checked = !!v.downloading || v.voice !== 'system';
    if (v.downloading) {
      const pct = v.downloading.total ? Math.round(100 * v.downloading.got / v.downloading.total) : 0;
      prog.hidden = false; prog.textContent = 'Downloading the voice… ' + pct + '% (' + Math.round(v.downloading.got / 1048576) + ' of ' + Math.round(v.downloading.total / 1048576) + ' MB). Turn the switch off to stop it.';
      return;
    }
    prog.hidden = true;
    note.textContent = v.installed ? (v.ready ? 'Loaded and speaking.' : 'On this computer. It loads the moment you press the talk key.')
      : v.own.installed ? 'Already on this computer, nothing to download. Off, the Windows voice speaks.'
      : 'Turning this on downloads ' + voiceSize(v) + ', once.' + voiceRoom(v) + ' It runs on this computer, and what it says never leaves it. Off, the Windows voice speaks.';
  }
  const voiceSize = v => Math.round(v.own.bytes / 1048576) + ' MB';
  const voiceRoom = v => v.own.free == null ? '' : ' You have ' + (v.own.free >= 1e9 ? (v.own.free / 1e9).toFixed(v.own.free >= 1e10 ? 0 : 1) + ' GB' : Math.floor(v.own.free / 1e6) + ' MB') + ' free.';
  // Home's card, for somebody who has not chosen a voice yet: the setup was skipped, a download did not
  // finish, or they came from a version with the voice inside it.
  let voiceNow = null;
  function paintVoiceOffer(v) {
    voiceNow = v;
    const card = $('#voice-offer'), go = $('#voice-offer-get');
    card.hidden = !$('#tour-card').hidden || !v || !v.own || v.own.installed || (!!v.saved && !v.downloading);
    if (card.hidden) return;
    const d = v.downloading;
    $('#voice-offer-title').textContent = d ? 'Pip\'s voice is downloading' : 'Give Pip his own voice?';
    $('#voice-offer-text').textContent = d ? Math.round(d.got / 1048576) + ' of ' + Math.round(d.total / 1048576) + ' MB. ' + (d.got >= d.total ? 'Unpacking it now.' : 'Pip uses your computer\'s voice until it is in.')
      : 'It is one download of ' + voiceSize(v) + ' and works offline.' + voiceRoom(v) + ' Without it, Pip uses the voice your computer already has.';
    go.hidden = !!d; go.textContent = 'Download ' + voiceSize(v);
    $('#voice-offer-no').textContent = d ? 'Stop the download' : 'Keep the computer\'s voice';
  }
  async function voiceGet() {
    if ((await api.voiceStatus()).voice === 'system') await api.settingsSet({ voice: '' });
    const v = await api.voiceInstall();
    paintVoice(await api.voiceStatus());
    if (v.own.installed && v.saved !== 'system') notice('Pip\'s voice is on.');
  }
  $('#voice-offer-get').onclick = e => run(voiceGet, e.currentTarget);
  $('#voice-offer-no').onclick = e => run(async () => { await api.settingsSet({ voice: 'system' }); paintVoice(await api.voiceStatus()); notice('Pip uses your computer\'s voice. You can change it in Settings.'); }, e.currentTarget);
  $('#own-voice').onchange = e => run(async () => {
    const on = e.target.checked;
    if (!on) { await api.settingsSet({ voice: 'system' }); paintVoice(await api.voiceStatus()); notice('Back to the Windows voice.'); return; }
    try { await voiceGet(); } catch (err) { paintVoice(await api.voiceStatus()); throw err; }
  }, e.target);
  api.on('home:voice', v => paintVoice(v));
  // The optional speech model row, the same shape as the voice row above.
  function paintSpeech(v) {
    const box = $('#speech-model'), note = $('#speech-model-note'), prog = $('#speech-model-progress');
    if (!box) return;
    box.checked = v.on && (v.installed || !!v.downloading);
    if (v.downloading) {
      const pct = v.downloading.total ? Math.round(100 * v.downloading.got / v.downloading.total) : 0;
      prog.hidden = false; prog.textContent = 'Downloading the speech model… ' + pct + '% (' + Math.round(v.downloading.got / 1048576) + ' of ' + Math.round(v.downloading.total / 1048576) + ' MB)';
      box.disabled = true;
      return;
    }
    box.disabled = false; prog.hidden = true;
    const mem = 'It uses about 800 MB of memory while loaded and lets go after ' + v.idleMinutes + ' quiet minutes.';
    const size = 'about ' + Math.round(v.modelBytes / 1048576) + ' MB';
    note.textContent = !v.installed && v.on ? 'Its files are no longer on this computer, so Pip hears you with the small Whisper model that came with the app. Turn this on to download them again (' + size + ').'
      : !v.installed ? 'Pip already hears you with the small Whisper model that came with the app. This larger one, Parakeet by NVIDIA (CC-BY-4.0), usually gets more words right. It is one download of ' + size + ', takes about 640 MB on disk, and uses about 800 MB of memory while loaded; it lets go after ' + v.idleMinutes + ' quiet minutes. Both run on this computer, so your voice never leaves it.'
      : !v.on ? 'Already downloaded, and off. Pip hears you with the small Whisper model that came with the app. This larger one (Parakeet) usually gets more words right. ' + mem
      : v.failed ? 'Parakeet did not load, so the built-in Whisper model is writing down what you say. Turn this off and on to try again.'
      : v.ready ? 'Parakeet is loaded and listening. ' + mem : 'Parakeet is installed. It loads when you press the talk key. ' + mem;
  }
  $('#speech-model').onchange = e => run(async () => {
    const on = e.target.checked;
    if (!on) { await api.settingsSet({ speechModel: 'whisper' }); paintSpeech(await api.speechStatus()); notice('Back to the built-in speech model.'); return; }
    let v = await api.speechStatus();
    if (!v.installed) { notice('Downloading Parakeet. The switch turns on by itself when it is in.'); v = await api.speechInstall(); }
    if (v.installed) { await api.settingsSet({ speechModel: 'parakeet' }); notice('Parakeet is on.'); }
    paintSpeech(await api.speechStatus());
  });
  api.on('home:speech', v => paintSpeech(v));
  // Dictation: the keys it really has, and what it still needs. Hidden where it cannot work.
  function paintDictation(d, talk) {
    const box = $('#dictation'), row = box && box.closest('label'), problem = $('#dictation-problem');
    if (!row) return;
    const off = !d || d.available === false;
    row.hidden = off; row.style.display = off ? 'none' : '';
    box.checked = !!(d && d.on);
    const talkKeys = talk && window.NusTalkKey ? window.NusTalkKey.words(talk, MAC_KEYS) : '';
    if (!off) $('#dictation-note').textContent = 'Pip types what you say, like a keyboard for your voice, and leaves out “um” and “uh”. Click into any text box, hold ' + d.keys + ', speak, and let go. It works offline and does not use your AI plan.' + (talkKeys ? ' To ask Pip a question instead, hold ' + talkKeys + '.' : '');
    const text = off ? '' : d.problem === 'access' ? 'One more step: Pip may not type in other apps yet. Click Pip in the menu bar, choose Mac permissions, and press Allow beside Accessibility.'
      : d.problem === 'keys' ? 'Another app is already using the Dictation keys, so they do nothing here. Close that app, then turn this off and on.' : '';
    problem.textContent = text; problem.hidden = !text;
  }
  async function setView(next) {
    if(next==='map'){savedMode('map');next='saved';}
    view = next;
    if(next!=='start')tourInvite(false);
    const section=SECTION[next]||next;
    $$('.view').forEach(el => el.classList.toggle('active',el.id==='view-'+next));
    $$('nav button').forEach(el => { el.classList.toggle('active',el.dataset.view===section); if(el.dataset.view===section)el.setAttribute('aria-current','page'); else el.removeAttribute('aria-current'); });
    $('#view-title').textContent=titles[next];
    document.body.classList.toggle('home-view',next==='start');
    document.body.classList.toggle('mynus-view',next==='mynus');
    document.body.classList.toggle('settings-view',next==='settings');
    clearNotice(); toast('');
    if(next==='start'){await renderStart();await homeView.refresh();await renderWeekStrip();}
    else if(next==='settings')await settings();
    else if(next==='saved')await showSaved(savedMode());
    else if(next==='folders')await renderFolders();
    else if(next==='mynus')await renderMyNus();
  }
  // My week: numbers about the person, worked out on this computer (companion/src/my-nus.js).
  // A strip at the foot of Home opens the full page; Home stays lit in the sidebar.
  const DAY_NAMES={Mon:'Monday',Tue:'Tuesday',Wed:'Wednesday',Thu:'Thursday',Fri:'Friday',Sat:'Saturday',Sun:'Sunday'};
  const thingsDone=n=>n+' thing'+(n===1?'':'s')+' done';
  const dayClass=d=>(d.used?' used':'')+(d.today?' today':'')+(d.future?' future':'');
  async function renderWeekStrip(){
    const s=await api.myNus();if(!s)return;
    const used=s.week.filter(d=>d.used).length;
    $('#d-week-days').innerHTML=s.week.map(d=>'<i class="'+dayClass(d).trim()+'">'+esc(d.day[0])+'</i>').join('');
    $('#d-week-line').textContent=used||s.weekDone?thingsDone(s.weekDone)+', used '+used+' day'+(used===1?'':'s'):'Ask Pip something and your week starts here.';
    $('#d-week').hidden=false;
  }
  async function renderMyNus(){
    const s=await api.myNus(); if(!s)return;
    const st=await api.status().catch(()=>({}));
    const name=String((st&&st.name)||'').trim().split(/\s+/)[0];
    $('#n-title').textContent=name?'Your week, '+name:'Your week';
    const hm=m=>m>=60?Math.floor(m/60)+'h '+(m%60?String(m%60).padStart(2,'0')+'m':''):m+'m';
    const stat=(b,span,small)=>'<div class="n-stat"><b>'+b+'</b><span>'+span+'</span>'+(small?'<small>'+small+'</small>':'')+'</div>';
    $('#n-stats').innerHTML=
      stat(s.thingsDone,'thing'+(s.thingsDone===1?'':'s')+' done in all',!s.thingsDone?'your first is one ask away':s.nextMilestone?(s.nextMilestone-s.thingsDone)+' to your '+s.nextMilestone+'th':'')+
      stat((s.minutesBack?'~':'')+hm(s.minutesBack),'given back','an estimate')+
      stat(s.feedsBlocked,'feeds kept away',s.weekBlocked+' this week')+
      stat(s.streak.days,'workday'+(s.streak.days===1?'':'s')+' in a row',s.streak.forgiven?'1 day forgiven':'weekends never count');
    $('#n-week').innerHTML=s.week.map(d=>'<li class="n-day'+dayClass(d)+'" aria-label="'+(DAY_NAMES[d.day]||esc(d.day))+(d.today?', today':'')+': '+(d.future?'not here yet':d.used?thingsDone(d.wins):'not used')+'"><i aria-hidden="true">'+(d.used?d.wins:'')+'</i><span aria-hidden="true">'+(d.today?'Today':esc(d.day))+'</span></li>').join('');
    $('#n-week-line').textContent=s.week.some(d=>d.used)?thingsDone(s.weekDone)+' this week. The number in each circle is that day\'s count.':'Ask Pip something and your week starts here.';
    const row=(label,value,soft)=>'<li><span>'+label+'</span><b'+(soft?' class="soft"':'')+'>'+value+'</b></li>';
    $('#n-uses').innerHTML=s.topUses.length?s.topUses.map(u=>row(esc(u.label),u.count)).join(''):'<li><span class="muted">Ask Pip anything and it shows up here.</span></li>';
    const open={busiest_hour:s.busiestHour,best_day:s.bestDay,week_compare:s.weekCompare&&(s.weekCompare.thisWeek+', last week '+s.weekCompare.lastWeek)};
    $('#n-unlocks').innerHTML=s.unlocks.map(u=>u.unlocked?row(esc(u.label),open[u.key]?esc(open[u.key]):'nothing yet',!open[u.key]):row(esc(u.label),'in '+u.daysLeft+' day'+(u.daysLeft===1?'':'s'),true)).join('');
    const k=s.kept||{};
    $('#n-kept').innerHTML=[['Things he remembers',k.memories],['Projects',k.projects],['Walkthroughs to replay',k.walkthroughs],['Reminders waiting',k.reminders]].map(([l,n])=>row(l,n||0)).join('');
    $('#n-share').onclick=()=>run(async()=>{
      if(document.fonts&&document.fonts.ready)await document.fonts.ready;
      const c=window.NusShare.draw(s,name);
      const r=await api.shareCard(c.toDataURL('image/png'));
      $('#n-share-note').hidden=false;
      notice(r&&r.ok?'Copied. Paste it anywhere. A copy is in Pictures, Just Click.':'Could not copy the picture.');
    });
  }
  // Saved is a list or a map of the same things. The switch's last side is remembered; a link to one
  // thing opens the list without changing that.
  function savedMode(next) {
    try { if (next) localStorage.setItem('saved-view', next); return localStorage.getItem('saved-view') === 'map' ? 'map' : 'list'; } catch (_) { return next || 'list'; }
  }
  async function showSaved(mode) {
    const map = mode === 'map';
    $('#saved-map').hidden = !map; $('#saved-list-view').hidden = map;
    $('#saved-intro').textContent = map ? 'Drag to arrange. Scroll to zoom. Pick one to open it.' : 'Everything you chose to keep.';
    $$('[data-mode]').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.mode === mode)));
    await (map ? renderMap() : renderSaved());
  }
  async function setSaved(next) {
    saved = next;
    // "Look at the Knot" belongs to the press that showed it, not to the next visit.
    $('#morning-setup-note').hidden = true;
    $$('.saved-view').forEach(el=>el.classList.toggle('active',el.id==='saved-'+next));
    $$('[data-saved]').forEach(el=>{el.classList.toggle('active',el.dataset.saved===next);el.setAttribute('aria-selected',String(el.dataset.saved===next));});
    await showSaved('list');
  }
  // School level and rules (schoolwork.js; companion/src/tutor/rules.js says what each one means).
  const schoolwork = window.JcSchoolwork ? window.JcSchoolwork.create({ el: $('#schoolwork'), save: p => run(() => api.settingsSet(p)), say: notice }) : null;
  async function settings() {
    const [s,status,intents] = await Promise.all([api.settingsGet(),api.status(),api.intents()]);
    if (schoolwork) schoolwork.paint(s);
    paintStatus(status);
    paintPlan(status);
    $('#voice-status').textContent=status.voice.whisper&&status.voice.model?'Pip can hear you. The speech model came with the app and runs on this computer.':'Pip cannot hear you: the speech model is missing from this copy of Just Click. You can still click Pip and type.';
    paintTalkKey();
    $('#open-mic').checked=!!s.openMic;
    fillMics(s);
    $('#persist-transcripts-home').checked=s.persistTranscripts!==false;
    $('#save-audio-home').checked=!!s.saveAudio;
    $('#retention-days').value=s.audioRetentionDays||30;
    $('#knot-display').innerHTML='<option value="">Primary display</option>'+status.displays.map(d=>'<option value="'+d.id+'">'+esc(d.label)+'</option>').join('');
    $('#knot-display').value=s.knotDisplayId??'';
    $('#hide-from-capture').checked=!!status.contentProtection;$('#hide-from-capture').disabled=!!status.captureForcedOff;
    $('#protection-state').textContent=status.captureForcedOff?'Forced off for this launch by the environment.':status.contentProtection?'On. Pip says "hidden from shares".':'Off. Pip says "visible in shares".';
    $('#speak-replies-home').checked=!!s.speakReplies;$('#sounds').checked=s.sounds!==false;if($('#draw-on-screen'))$('#draw-on-screen').checked=s.drawOnScreen!==false;$('#exam-shutoff').checked=s.examShutoff!==false;$('#update-checks').checked=s.updateChecks!==false;$('#web-lookups').checked=s.webLookups!==false;$('#start-with-windows').checked=s.startWithWindows===true;$('#morning-greeting').checked=s.morningGreeting!==false;$('#greeting-spoken').checked=s.greetingSpoken!==false;$('#greeting-delay').value=String([120,180].includes(Number(s.greetingDelay))?Number(s.greetingDelay):0);
    $('#focus-guard').checked=s.focusGuard===true;$('#hands').checked=s.hands===true;paintDictation(s._dictation,status.ptt.accelerator);$('#tasks').checked=s.tasks===true;$('#knot-island').checked=s.knotIsland===true;if(document.activeElement!==$('#focus-feeds'))$('#focus-feeds').value=(Array.isArray(s.focusGuardFeeds)?s.focusGuardFeeds:[]).join(', ');
    const keys=[['Talk',status.ptt.accelerator],...(s._dictation&&s._dictation.on&&s._dictation.accelerator?[['Dictate',s._dictation.accelerator]]:[]),[/mac/i.test(navigator.platform)?'Circle and ask':'Select and ask','Ctrl+Shift+T'],['Show or hide',MAC_KEYS?'Ctrl+Shift+P':'Ctrl+Shift+Space'],['Hide now','Ctrl+Shift+X']];
    $('#hotkeys').innerHTML=keys.map(([label,key])=>'<dt>'+esc(label)+'</dt><dd>'+esc(chord(key))+'</dd>').join('');
    $('#intent-list').innerHTML=Object.entries(intents).filter(([key])=>key!=='none').map(([key,label])=>'<dt>'+esc(key.replaceAll('_',' '))+'</dt><dd>'+esc(label)+'</dd>').join('');
    await renderMemory();
  }
  // What Pip knows: notes-list.js draws it, in groups.
  const notes = window.JustClickNotes.mount({ list: $('#memory-list'), esc });
  const AI_NAMES = { chatgpt: 'ChatGPT', claude: 'Claude', gemini: 'Gemini', ai: 'another AI' };
  let memoryImports = {};
  // The button clears the assistant picked beside it, so it names that one.
  function paintForgetSource() {
    const source=$('#memory-source').value;
    $('#memory-forget-source').hidden=!memoryImports[source];
    $('#memory-forget-source').textContent='Remove everything from '+AI_NAMES[source];
  }
  async function renderMemory(panel) {
    const p=panel||await api.memoryPanel();
    notes.paint(p);
    memoryImports=p.imports||{};
    paintForgetSource();
    await renderRecall();
  }
  // Your notes and AI chats (companion/src/recall): counts, the notes folder, imports.
  const SOURCE_NAMES={claude:'Claude',chatgpt:'ChatGPT',gemini:'Gemini',keep:'Google Keep','apple-notes':'Apple Notes',ai:'other'};
  const when=iso=>iso?new Date(iso).toLocaleString(undefined,{month:'short',day:'numeric',year:'numeric',hour:'numeric',minute:'2-digit'}):'never';
  const onDay=iso=>iso?new Date(iso).toLocaleDateString(undefined,{month:'long',day:'numeric',year:'numeric'}):'none';
  async function renderRecall(panel) {
    const p=panel||await api.recallPanel();
    const c=p.chats||{}, v=p.vault||{};
    const by=Object.entries(c.bySource||{}).map(([s,n])=>(SOURCE_NAMES[s]||s)+' '+n).join(', ');
    const notes=!p.vaultPath?'Not set':v.building&&!v.indexedAt?'Reading your notes...':v.error?v.error:(v.files||0).toLocaleString()+' notes searchable'+(v.building?' (refreshing)':'');
    const rows=[['Notes folder',p.vaultPath||'None chosen'],['Notes',notes],['Chats imported',(c.conversations||0).toLocaleString()+(by?' ('+by+')':'')],['Messages',(c.messages||0).toLocaleString()],['Newest chat',onDay(c.newestChat)],['Last import',when(c.lastImport)]];
    $('#recall-counts').innerHTML=rows.map(([k,val])=>'<dt>'+esc(k)+'</dt><dd>'+esc(val)+'</dd>').join('');
    $('#recall-vault').textContent=p.vaultPath?'Change notes folder':'Choose notes folder';
    $('#recall-import-folder').disabled=!p.vaultPath;
    $('#recall-forget').hidden=!c.conversations;
    const vec=p.vectors||{};
    if(c.conversations){const line=!vec.available?'Keywords only ('+(vec.reason||'model not installed')+')':vec.embedded>=vec.passages?'On, all '+(vec.passages||0).toLocaleString()+' passages':(vec.running?'Reading ':'Waiting: ')+(vec.embedded||0).toLocaleString()+' of '+(vec.passages||0).toLocaleString()+' passages';$('#recall-counts').insertAdjacentHTML('beforeend','<dt>Search by meaning</dt><dd>'+esc(line)+'</dd>');}
    const w=p.watch||{};
    $('#recall-watch').checked=w.on!==false;
    $('#recall-watch-where').textContent=w.on===false?'Off.':'Watching '+(w.downloads||'Downloads')+(w.folder?' and '+w.folder:'')+'.';
    $('#recall-watch-folder').textContent=w.folder?'Stop watching '+w.folder.split(/[\\/]/).pop():'Also watch a folder';
    return p;
  }
  const imported=r=>r&&r.result?(r.result.conversations?'Imported '+r.result.conversations+' chats, '+r.result.messages+' messages.':'No chats found there. Claude and ChatGPT exports are a conversations.json file (unzip the export first).'):'';
  async function history() {
    const seq=++searchSeq, q=$('#history-search').value.trim();
    let sessions=await api.sessions();
    if(q){const hits=await api.search(q);const ids=new Set(hits.map(h=>h.session_id));sessions=sessions.filter(s=>ids.has(s.id));}
    if(seq!==searchSeq)return;
    // Empty: say what actually starts a conversation (Apple review fix 5), with the live talk key.
    const talk=chord(currentStatus&&currentStatus.ptt&&currentStatus.ptt.accelerator);
    $('#history-sessions').innerHTML=sessions.length?sessions.map(s=>'<button class="history-session'+(selectedSession===s.id?' active':'')+'" data-session="'+s.id+'"><strong>'+esc((s.title||s.first_line||'Session').slice(0,80))+'</strong><small>'+esc(new Date(s.started_at).toLocaleString())+' · '+s.message_count+' lines</small></button>').join(''):(q?'<p class="empty">No matching sessions.</p>':'<div class="empty"><p>'+(currentStatus&&currentStatus.ptt&&currentStatus.ptt.once?'Press ':'Hold ')+esc(talk)+' and ask Pip something. Conversations show up here.</p><button data-show-knot class="quiet">Show Pip</button></div>');
  }
  async function detail(id) {
    selectedSession=Number(id);await history();
    const [messages,sessions]=await Promise.all([api.messages(selectedSession),api.sessions()]);
    const session=sessions.find(s=>s.id===selectedSession);
    if(!session)return;
    const names={you:'Me',them:'Them',nus:'Just Click'};
    $('#history-detail').innerHTML='<div class="hist-head"><div><h3>'+esc(session.title||'Session')+'</h3><small>'+esc(new Date(session.started_at).toLocaleString())+(session.audio_path?' · Audio retained':'')+'</small></div><button id="export-session">Export</button></div>'+messages.map(m=>'<div class="hist-line"><span class="hist-who">'+esc(names[m.channel]||m.channel)+'</span><span class="hist-time">'+esc(new Date(m.ts).toLocaleTimeString())+'</span><p>'+esc(m.text)+'</p></div>').join('');
  }
  // Reminders and timers the Knot is holding: what, when, and a remove button.
  function paintReminders(rows) {
    $('#reminder-list').innerHTML=rows&&rows.length?rows.map(r=>'<div class="item-head reminder-row"><p><strong>'+esc(r.title)+'</strong><br><small class="muted">'+esc(r.when)+'</small></p><button data-reminder-remove="'+esc(r.id)+'" class="quiet">Remove</button></div>').join(''):'<p class="empty">None set. Say "remind me in 20 minutes to stretch" or "set a timer for 10 minutes".</p>';
  }
  // A time or date from the file, or '' when it is missing or unreadable.
  const stamp=(t,opts)=>{if(t==null||t==='')return '';const d=new Date(t);return isNaN(d.getTime())?'':d.toLocaleString(undefined,opts||{month:'short',day:'numeric',hour:'numeric',minute:'2-digit'});};
  const timeOf=t=>{const d=new Date(t);return isNaN(d.getTime())?0:d.getTime();};
  // What to say to run a routine: its own name, lower case, "routine" once.
  const runPhrase=name=>'do my '+String(name||'routine').toLowerCase().replace(/(\s+routine)+$/,' routine').trim();
  // The two steps a described morning adds (a note, the list). Each carries its
  // own words; these stand in when one does not, so a step never shows up as
  // its code name. A morning with either one also gets a truer line under
  // "Start it without asking".
  const STEP_WORDS={write_fresh:'Write your note in a fresh Notepad document',show_list:'Show your list'};
  const stepWords=s=>{s=s||{};return s.label||(s.intent==='show_list'&&s.where==='notepad'?'Add your list to that note':STEP_WORDS[s.intent])||String(s.intent||'').replaceAll('_',' ');};
  // Routines: the steps, the morning switch, and (only once it is the morning
  // one) the switch that lets it start with nobody asking.
  function paintRoutines(rows) {
    rows=Array.isArray(rows)?rows:[];
    $('#saved-routines').innerHTML=rows.length?rows.map(r=>{
      const at=esc(r.savedAt), morning=r.when==='morning';
      return '<article class="card glass saved-item" data-routine="'+at+'"><div class="item-head"><h3>'+esc(r.name)+(morning?' <span class="badge set routine-badge">Morning</span>':'')+(r.learned?' <span class="badge routine-badge">Learned</span>':'')+'</h3><span class="row-actions"><button data-rename-routine="'+at+'" class="quiet">Rename</button><button data-delete-routine="'+at+'">Delete</button></span></div>'
        +'<ol>'+(r.steps||[]).map(s=>'<li>'+esc(stepWords(s))+'</li>').join('')+'</ol>'
        +'<label class="check routine-switch"><input type="checkbox" data-routine-morning="'+at+'"'+(morning?' checked':'')+'>Offer this at the start of my day</label>'
        +(morning?'<label class="check routine-switch"><input type="checkbox" data-routine-auto="'+at+'"'+(r.auto===true?' checked':'')+'>Start it without asking <small>'+((r.steps||[]).some(s=>s&&STEP_WORDS[s.intent])?'Started by itself, it opens apps and sites, writes only in a fresh Notepad document, and shows your list.':'Started by itself, it only opens apps and sites.')+'</small></label>':'')
        +'<p class="muted">Say “'+esc(runPhrase(r.name))+'” to run it.</p></article>';
    }).join(''):'<p class="empty">Do a few things by voice, then say: remember how I did that.</p>';
  }
  // The diary: newest first, one small heading per day, a Delete on every line.
  const DIARY_KIND={action:'Done for you',routine:'Routine',found:'Found by a watch'};
  function paintDiary(p) {
    p=p&&typeof p==='object'?p:{on:false,count:0,rows:[]};
    const rows=Array.isArray(p.rows)?p.rows:[];
    $('#diary-on').checked=p.on===true;
    $('#diary-clear').disabled=!rows.length;
    const days=new Map();
    for(const r of rows){const k=String(r.day||'');if(!days.has(k))days.set(k,{label:r.when||r.day||'',rows:[]});days.get(k).rows.push(r);}
    $('#diary-list').innerHTML=rows.length?[...days.values()].map(d=>'<section class="glass card diary-day"><h3 class="card-label">'+esc(d.label)+'</h3>'+d.rows.map(r=>{
      const meta=[DIARY_KIND[r.kind]||'',r.app||'',stamp(r.at,{hour:'numeric',minute:'2-digit'})].filter(Boolean).map(esc).join(' · ');
      return '<div class="item-head diary-row"><p>'+esc(r.text)+(meta?'<br><small class="muted">'+meta+'</small>':'')+'</p><button data-diary-remove="'+esc(r.id)+'" class="quiet">Delete</button></div>';
    }).join('')+'</section>').join(''):(p.on===true?'<p class="empty">Nothing yet. What you ask Pip shows up here, so it can pick up where you left off.</p>':'<p class="empty">The diary is off. Nothing new is kept.</p>');
  }
  // Watches: what each looks for and where, when it last looked, what it found.
  function paintWatches(rows) {
    rows=Array.isArray(rows)?rows:[];
    $('#watch-list').innerHTML=rows.length?rows.map(w=>{
      const found=(Array.isArray(w.found)?w.found:[]).slice().sort((a,b)=>timeOf(b.at)-timeOf(a.at));
      const last=stamp(w.lastAt);
      return '<article class="card glass saved-item" data-watch="'+esc(w.id)+'"><div class="item-head"><h3>'+esc(w.describe||(w.words||[]).join(' or '))+'</h3><button data-remove-watch="'+esc(w.id)+'">Remove</button></div>'
        +'<p class="muted">'+(last?'Last checked '+esc(last):'Not checked yet')+'</p>'
        +(found.length?'<ul class="watch-found">'+found.map(f=>'<li>'+esc(f.text)+'<br><small class="muted">'+[f.word?'“'+esc(f.word)+'”':'',esc(stamp(f.at))].filter(Boolean).join(' · ')+'</small></li>').join('')+'</ul>':'<p class="muted">Nothing found yet.</p>')
        +'</article>';
    }).join(''):'<div class="empty"><p>No watches yet. Ask Pip by voice, for example:</p><p>“Watch my Gmail for OA or online assessment”<br>“Tell me when anything mentions internship”</p></div>';
  }
  // A calendar day written out for the person to check: "Friday, December 4".
  // Built from its three numbers, so the time zone can never shift the day, and
  // the year is added when it is not this one (a far-off year is the thing to check).
  const fullDay=day=>{
    const m=/^(\d{4})-(\d{2})-(\d{2})$/.exec(String(day||''));if(!m)return '';
    const d=new Date(+m[1],+m[2]-1,+m[3]);
    if(isNaN(d.getTime())||d.getMonth()!==+m[2]-1)return '';
    const o={weekday:'long',month:'long',day:'numeric'};if(d.getFullYear()!==new Date().getFullYear())o.year='numeric';
    return d.toLocaleDateString('en-US',o);
  };
  // What a pasted list gave: one row per line found, each beside the exact line
  // it came from, so the person can fix the words or the date before any of it
  // is kept. A date worked out from a word such as "Friday" is written out in
  // full and its row starts unticked: it is only added once they tick it.
  function paintListPreview(rows, searched) {
    rows=Array.isArray(rows)?rows:[];
    const box=$('#list-preview');
    box.hidden=!rows.length&&!searched;
    if(!rows.length){box.innerHTML=searched?'<p class="empty list-empty">I did not find a task in that. Type one line the way you would write it on a to-do list.</p>':'';return;}
    box.innerHTML=rows.map((c,i)=>{
      const check=c.needsConfirm===true, full=fullDay(c.due);
      const ask=esc(full)||(c.dueWords?'You wrote '+esc(c.dueWords)+'. Pick the day it is due, or leave the date empty.':'Pick the day it is due, or leave the date empty.');
      return '<div class="list-cand" data-cand="'+i+'"><div class="list-cand-main"><input type="checkbox" data-cand-pick aria-label="Add this task"'+(check?'':' checked')+'>'
        +'<input type="text" data-cand-label maxlength="200" aria-label="Task" value="'+esc(c.label)+'">'
        +'<input type="date" data-cand-due aria-label="Due date" value="'+esc(c.due||'')+'"></div>'
        +(check?'<p class="list-check"><strong>Check this date</strong><span data-cand-full>'+ask+'</span></p>':'')
        +'<small class="muted list-line">'+esc(c.line)+'</small></div>';
    }).join('')
      +'<div class="list-add"><label for="list-source-name">Name</label><input id="list-source-name" type="text" maxlength="60" value="Pasted list"><button type="submit" class="primary">Add to my list</button><span id="list-add-count" class="muted"></span></div>';
  }
  // One item: its words, when it is due, a note such as "Date updated by you",
  // then a date to move it, Done and Forget. A done item keeps only Forget.
  // With the list or its source off the item can be read and forgotten, not changed.
  const listTask=(t,canEdit)=>{
    const id=esc(t.id), meta=[t.when,t.note].filter(Boolean).map(esc).join(' · ');
    return '<div class="list-task'+(t.done?' done':'')+'" data-task="'+id+'"><div class="item-head list-task-main"><p>'+esc(t.label)+(meta?'<br><small class="muted">'+meta+'</small>':'')+'</p>'
      +(t.done?'':'<input type="date" data-task-due="'+id+'" data-was="'+esc(t.due||'')+'" aria-label="Due date" value="'+esc(t.due||'')+'"'+(canEdit?'':' disabled')+'><button data-task-done="'+id+'"'+(canEdit?'':' disabled')+'>Done</button>')
      +'<button data-task-forget="'+id+'" class="quiet">Forget</button></div></div>';
  };
  // My list: the switch, then every source with its open items and, folded
  // away, the ones already done. Everything kept is shown here and can be
  // forgotten, one item or a whole source at a time.
  function paintList(p) {
    p=p&&typeof p==='object'?p:{on:false,open:0,done:0,sources:[]};
    const sources=Array.isArray(p.sources)?p.sources:[], on=p.on===true;
    $('#list-on').checked=on;
    $('#list-off-note').hidden=on;
    // Nothing can be added while the list is off, so Find tasks waits too.
    $('#list-find').disabled=!on;
    $('#list-sources').innerHTML=sources.length?sources.map(s=>{
      const id=esc(s.id), tasks=Array.isArray(s.tasks)?s.tasks:[], canEdit=on&&s.enabled===true;
      const open=tasks.filter(t=>!t.done), finished=tasks.filter(t=>t.done);
      return '<article class="card glass list-source'+(s.enabled===true?'':' off')+'" data-source="'+id+'"><div class="item-head"><h3>'+esc(s.label)+'</h3><button data-source-forget="'+id+'">Forget this source</button></div>'
        +'<label class="check"><input type="checkbox" data-source-on="'+id+'"'+(s.enabled===true?' checked':'')+'>Use this source</label>'
        +(open.length?open.map(t=>listTask(t,canEdit)).join(''):'<p class="muted">Nothing open here.</p>')
        +(finished.length?'<details class="list-done" data-done-of="'+id+'"><summary>Done ('+finished.length+')</summary>'+finished.map(t=>listTask(t,false)).join('')+'</details>':'')
        +'</article>';
    }).join(''):'<p class="empty">Nothing yet. Paste a list above, or tell Pip: add send the report by Friday to my list.</p>';
  }
  async function renderSaved() {
    paintReminders(await api.reminders());
    if(saved==='history'){await history();return;}
    if(saved==='keeps') {
      const rows=await api.keeps(), groups=new Map();
      for(const row of rows){const name=row.app.process;if(!groups.has(name))groups.set(name,[]);groups.get(name).push(row);}
      $('#saved-keeps').innerHTML=rows.length?[...groups].map(([app,items])=>'<article class="card glass saved-item" data-app="'+esc(app)+'"><h3>'+esc(app)+'</h3>'+items.map(w=>'<div class="item-head"><p>'+esc(w.task)+'<br><small class="muted">'+w.steps+' steps'+(w.stale?' · Needs a fresh walkthrough':'')+'</small></p><button data-forget="'+esc(w.key)+'">Forget</button></div>').join('')+'</article>').join(''):'<p class="empty">Choose Keep after a walkthrough to remember its steps.</p>';
    } else if(saved==='list') {
      showList(await api.listPanel());
    } else if(saved==='routines') {
      paintRoutines(await api.routines());
    } else if(saved==='diary') {
      paintDiary(await api.diaryPanel());
    } else if(saved==='watches') {
      paintWatches(await api.watches());
    } else if(saved==='activity') {
      // What the Knot asked an AI for, newest first: when, what, how it went, how long, which AI, cost.
      const a=await api.activity();
      $('#saved-activity').innerHTML='<p class="activity-today">'+esc(a.today.line)+'</p>'+(a.rows.length?'<div class="activity-scroll"><table class="activity-table"><thead><tr><th>When</th><th>What</th><th>Result</th><th>Took</th><th>AI</th><th>Details</th></tr></thead><tbody>'+a.rows.map(r=>'<tr class="'+(r.ok?'':'not-ok')+'"><td>'+esc(r.when)+'</td><td>'+esc(r.feature)+'</td><td>'+esc(r.outcome)+'</td><td>'+esc(r.seconds)+'</td><td>'+esc(r.model)+'</td><td class="activity-note">'+esc(r.note)+'</td></tr>').join('')+'</tbody></table></div><p class="muted">The last '+a.rows.length+' requests. Kept only on this computer. They count toward the limits of your own Claude plan; nothing is billed per request.</p>':'<p class="empty">Nothing yet. Ask Pip something and it shows up here.</p>');
    } else {
      const rows=await api.notes();$('#saved-notes').innerHTML=rows.length?rows.map(n=>'<p class="card glass note">'+esc(n.replace(/^- /,''))+'</p>').join(''):'<p class="empty">Say “remember that” followed by your note.</p>';
    }
  }
  async function renderFolders() {
    const rows=await api.folders();
    $('#folder-list').innerHTML=rows.length?rows.map(f=>'<article class="card glass folder-card" data-folder="'+esc(f.id)+'"><div class="item-head"><h3>'+esc(f.label)+'</h3><span class="badge '+(f.enabled?'set':'')+'">'+(f.enabled?'Enabled':'Off')+'</span></div><p class="folder-path">'+esc(f.path)+'</p><p class="folder-meta">'+f.files+' files · '+(f.bytes/1024).toLocaleString(undefined,{maximumFractionDigits:0})+' KB · '+(f.indexedAt?'Indexed '+esc(new Date(f.indexedAt).toLocaleString()):'Not indexed')+'</p><div class="folder-actions"><label class="check"><input type="checkbox" data-folder-toggle="'+esc(f.id)+'" '+(f.enabled?'checked':'')+'>Use as context</label><button data-reindex="'+esc(f.id)+'">Reindex</button><button data-remove="'+esc(f.id)+'">Remove</button></div></article>').join(''):'<div class="card glass empty">Your memory starts here.<br>Add a folder of things you want Just Click to know.</div>';
  }
  async function renderMap() {
    const [folders,routines,keeps,sessions,prefs]=await Promise.all([api.folders(),api.routines(),api.keeps(),api.sessions(),api.mapGet()]);
    window.companionMap.render({folders,routines,keeps,sessions,preferences:{companion_map_layout:prefs.layout,companion_map_viewport:prefs.viewport}});
  }
  window.openMapNode=async node=>run(async()=>{
    if(node.type==='core'){await setView('settings');return;}
    if(node.type==='folder'||node.type==='source'){await setView('folders');const item=$$('[data-folder]').find(e=>e.dataset.folder===node.folderId);item?.scrollIntoView({block:'center'});item?.classList.add('highlight');return;}
    await setView('saved');await setSaved(node.type==='session'?'history':node.type==='routine'?'routines':'keeps');
    if(node.sessionId)await detail(node.sessionId);
    else {const item=node.type==='routine'?$$('[data-routine]').find(e=>e.dataset.routine===node.savedAt):$$('[data-app]').find(e=>e.dataset.app===node.app);item?.scrollIntoView({block:'center'});item?.classList.add('highlight');}
  });
  $$('nav button').forEach(b=>b.onclick=()=>run(()=>setView(b.dataset.view)));
  $$('[data-mode]').forEach(b=>b.onclick=()=>run(()=>showSaved(savedMode(b.dataset.mode))));
  $('#d-week').onclick=()=>run(()=>setView('mynus'));
  $('#n-back').onclick=()=>run(()=>setView('start'));
  $$('[data-saved]').forEach(b=>b.onclick=()=>run(()=>setSaved(b.dataset.saved)));
  $$('[data-url]').forEach(b=>b.onclick=()=>run(()=>api.openExternal(b.dataset.url)));
  $('#show-knot').onclick=()=>run(()=>api.control('show'));
  $('#tutorial').onclick=()=>run(()=>api.control('tutorial'));
  $('#capture-toggle').onclick=e=>run(async()=>paintStatus(await api.control('capture')),e.currentTarget);
  // -------- Get started: the tour (companion/src/tour.js, run by the Knot) --------
  // One card. The tour itself runs on the overlay, over the person's screen.
  function paintStartNav(st){$('#tour-card').hidden=!(st&&(st.show||st.running));if(voiceNow)paintVoiceOffer(voiceNow);const card=$('#tour-card');$('#tour-title').textContent=st&&st.running?'Meet Pip':'Start here: meet Pip';card.classList.toggle('running',!!(st&&st.running));if(card.hidden||st.running)tourInvite(false);}
  // Straight after the permissions: the rest of the window steps back until the introduction is answered.
  function tourInvite(on){document.body.classList.toggle('tour-invite',on);if(on){$('.d-scroll').scrollTop=0;$('#tour-start').focus();}}
  function paintTour(st){paintStartNav(st);$('#tour-state').textContent=st.running?'The introduction is running on your screen'+(st.step?', step '+st.step+' of '+st.of:'')+'.':st.done?'Introduction done. Quick tour in the corner starts it again.':'';$('#tour-start').textContent=st.running?'Show it':st.done?'Take it again':'Start the introduction';$('#tour-skip').hidden=!!(st.done||st.running);}
  async function renderStart(){paintTour(await api.tourState());}
  $('#tour-start').onclick=e=>run(async()=>{paintTour(await api.tourStart());},e.currentTarget);
  $('#tour-skip').onclick=e=>run(async()=>{paintTour(await api.tourSkip());await setView('start');},e.currentTarget);
  api.on('home:tour',st=>{paintTour(st);});
  api.on('home:view',p=>run(async()=>{await setView(p&&(p.view==='settings'||p.view==='mynus'||p.view==='start')?p.view:view);if(p&&p.invite&&!$('#tour-card').hidden)tourInvite(true);const target=p&&(p.section==='plan'||p.section==='keys')?$('#plan-card'):p&&p.section==='schoolwork'?$('#schoolwork-card'):p&&p.section==='updates'?$('#updates-card'):null;if(target)target.scrollIntoView({block:'start',behavior:'smooth'});}));
  // The keys that call Pip: press Change, then the new keys. talk-key.js reads and checks them; main
  // checks again and says no if another app holds them.
  const pttNote=()=>currentStatus&&currentStatus.ptt&&currentStatus.ptt.once?'Press in any app, talk, and press again to send.':'Hold them in any app, talk, and let go to send.';
  // Hold, or press once and again (Mac). One key alone is always press once: main cannot see it let go.
  function paintTalkKey(){
    const p=currentStatus&&currentStatus.ptt;if(!p)return;
    $('#ptt-live').textContent=chord(p.accelerator);
    if(!pttRecording&&!pttSaid)$('#ptt-note').textContent=pttNote();
    $('#ptt-once-row').hidden=!MAC_KEYS;
    if(!MAC_KEYS)return;
    $('#ptt-once').checked=!!p.once;$('#ptt-once').disabled=!!p.alone||!!p.openMic;
    $('#ptt-once-note').textContent=p.openMic?'Open mic already works this way.':p.alone?'One key alone always works this way. To hold instead, choose keys with Control, Option, Shift or Command.':'Press to start, and again to send. Off, you hold the keys while you talk.';
  }
  let pttSaid=false;   // the row is telling them how the change went
  let pttRecording=false;
  const pttRecord=on=>{pttRecording=on;pttSaid=false;api.recordPtt(on);$('#ptt-recording').hidden=!on;$('#ptt-change').hidden=on;$('#ptt-live').classList.toggle('recording',on);$('#ptt-note').textContent=on?(MAC_KEYS?'Press the new keys now, all together. Like Option and an arrow, or a function key alone.':'Press the new keys now, all together.'):pttNote();};
  const pttTake=accel=>run(async()=>{
    const before=currentStatus&&currentStatus.ptt&&currentStatus.ptt.accelerator;
    const r=await api.setPtt(accel);
    if(!r.ok){$('#ptt-note').textContent=r.error||'Those keys could not be used. Try others.';return;}
    if(r.fallback&&before&&before!==accel){await api.setPtt(before);$('#ptt-note').textContent='Another app already has those keys. Try others.';return;}
    pttRecord(false);await settings();pttSaid=true;$('#ptt-note').textContent=r.warn?'Saved. '+r.warn:'Saved. '+pttNote();
  });
  $('#ptt-once').addEventListener('change',()=>{pttSaid=false;});
  $('#ptt-change').onclick=()=>pttRecord(true);
  $('#ptt-cancel').onclick=()=>pttRecord(false);
  $('#ptt-usual').onclick=()=>pttTake(currentStatus.ptt.usual);
  window.addEventListener('blur',()=>{if(pttRecording)pttRecord(false);});
  window.addEventListener('keydown',e=>{
    if(!pttRecording||e.key==='Tab'||(e.key==='Enter'||e.key===' ')&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.shiftKey)return;
    e.preventDefault();e.stopPropagation();
    if(e.key==='Escape'){pttRecord(false);return;}
    if(e.repeat)return;
    const k=window.NusTalkKey.fromEvent(e,MAC_KEYS);
    if(k.error)$('#ptt-note').textContent=k.error;else if(k.accelerator)pttTake(k.accelerator);
  },true);
  // Settings, Voice, Microphone (companion/renderer/mic-devices.js, the same list the Knot reads).
  // Picking one saves it; the Knot's open mic moves to it. Test opens it for a few seconds and
  // shows the level, so a silent one is plain before the first ask.
  const NM=window.NusMic;let micSaved={micDeviceId:'',micDeviceLabel:''},micTest=null;
  async function fillMics(s){
    if(s)micSaved={micDeviceId:s.micDeviceId||'',micDeviceLabel:s.micDeviceLabel||''};
    const sel=$('#mic-select');if(!sel||!NM)return;
    let found={list:[],defaultLabel:''};try{found=NM.inputs(await navigator.mediaDevices.enumerateDevices());}catch(_){}
    const pick=NM.choose(found,micSaved);
    const rows=[{id:'',label:'Windows default'+(found.defaultLabel?' ('+found.defaultLabel+')':'')}].concat(found.list);
    if(pick.why==='missing')rows.push({id:micSaved.micDeviceId,label:(micSaved.micDeviceLabel||'Your microphone')+' (not plugged in)'});
    sel.innerHTML=rows.map(d=>'<option value="'+esc(d.id)+'">'+esc(d.label)+'</option>').join('');
    sel.value=pick.why==='missing'?micSaved.micDeviceId:pick.id;
    if(!micTest)$('#mic-note').textContent=!found.list.length?'No microphone found. Plug one in, or type to Pip: click it and type.':pick.why==='missing'?'That one is not plugged in. The Windows default listens until it is back.':'Pip listens with this one. Plug in a new one and it shows up here.';
  }
  if($('#mic-select'))$('#mic-select').onchange=e=>run(async()=>{
    const opt=e.target.selectedOptions[0],id=e.target.value,label=id&&opt?opt.textContent.replace(/ \(not plugged in\)$/,''):'';
    micSaved={micDeviceId:id,micDeviceLabel:label};await api.settingsSet(micSaved);notice('Saved. Pip listens with '+(id?label:'the Windows default')+'.');
    if(micTest)stopMicTest();
  },e.target);
  function stopMicTest(){if(!micTest)return;clearInterval(micTest.timer);clearTimeout(micTest.end);try{micTest.stream.getTracks().forEach(t=>t.stop());micTest.ctx.close();}catch(_){}micTest=null;$('#mic-meter').hidden=true;$('#mic-test').textContent='Test';}
  if($('#mic-test'))$('#mic-test').onclick=async()=>{
    if(micTest){stopMicTest();return;}
    const sel=$('#mic-select'),id=sel.value,name=sel.selectedOptions[0]?sel.selectedOptions[0].textContent:'this microphone';
    try{
      const stream=await navigator.mediaDevices.getUserMedia(NM.constraints(id)),ctx=new AudioContext(),an=ctx.createAnalyser();an.fftSize=1024;ctx.createMediaStreamSource(stream).connect(an);
      const buf=new Float32Array(an.fftSize),bar=$('#mic-meter i');let peak=0,heard=0;const at=Date.now();
      micTest={stream,ctx,timer:setInterval(()=>{an.getFloatTimeDomainData(buf);let sum=0;for(const v of buf)sum+=v*v;const rms=Math.sqrt(sum/buf.length);peak=Math.max(peak,rms);if(rms*7>.22)heard+=60;bar.style.width=Math.min(100,Math.round(rms*700))+'%';},60),end:null};
      $('#mic-meter').hidden=false;$('#mic-test').textContent='Stop';$('#mic-note').textContent='Say something. The bar should move.';
      micTest.end=setTimeout(()=>{const kind=heard>=500?'':NM.verdict(Date.now()-at,false,peak);stopMicTest();$('#mic-note').textContent=kind?NM.helpLine(kind,name,sel.options.length>2):'It hears you. '+name+' works.';fillMics();},6000);
    }catch(err){$('#mic-note').textContent=NM.failLine(err&&err.name);}
  };
  if(navigator.mediaDevices&&navigator.mediaDevices.addEventListener)navigator.mediaDevices.addEventListener('devicechange',()=>{setTimeout(()=>fillMics(),400);});
  const fields={'ptt-once':['pttOnce',e=>e.checked],'open-mic':['openMic',e=>e.checked],'speak-replies-home':['speakReplies',e=>e.checked],'sounds':['sounds',e=>e.checked],'draw-on-screen':['drawOnScreen',e=>e.checked],'exam-shutoff':['examShutoff',e=>e.checked],'web-lookups':['webLookups',e=>e.checked],'update-checks':['updateChecks',e=>e.checked],'start-with-windows':['startWithWindows',e=>e.checked],'morning-greeting':['morningGreeting',e=>e.checked],'greeting-spoken':['greetingSpoken',e=>e.checked],'greeting-delay':['greetingDelay',e=>Number(e.value)],'focus-guard':['focusGuard',e=>e.checked],'hands':['hands',e=>e.checked],'dictation':['dictation',e=>e.checked],'tasks':['tasks',e=>e.checked],'knot-island':['knotIsland',e=>e.checked],'focus-feeds':['focusGuardFeeds',e=>e.value.split(',').map(x=>x.trim()).filter(Boolean)],'hide-from-capture':['hideFromCapture',e=>e.checked],'persist-transcripts-home':['persistTranscripts',e=>e.checked],'save-audio-home':['saveAudio',e=>e.checked],'retention-days':['audioRetentionDays',e=>Number(e.value)],'knot-display':['knotDisplayId',e=>e.value?Number(e.value):null]};
  for(const [id,[key,value]] of Object.entries(fields))$('#'+id).onchange=e=>run(async()=>{await api.settingsSet({[key]:value(e.target)});notice('Saved.');},e.target);
  $('#knot-move').onchange=e=>run(async()=>{const corner=e.target.value;e.target.value='';if(corner){await api.control('move-'+corner);notice('Pip is on its way.');}});
  let searchTimer;$('#history-search').oninput=()=>{clearTimeout(searchTimer);searchTimer=setTimeout(()=>run(history),220);};
  $('#history-sessions').onclick=e=>{if(e.target.closest('[data-show-knot]')){run(()=>api.control('show'));return;}const b=e.target.closest('[data-session]');if(b)run(()=>detail(b.dataset.session));};
  $('#history-detail').onclick=e=>{const b=e.target.closest('#export-session');if(b)run(async()=>{const r=await api.exportSession(selectedSession);if(r.ok)notice('Exported to '+r.path);},b);};
  $('#saved-keeps').onclick=e=>{const b=e.target.closest('[data-forget]');if(b)run(async()=>{await api.forgetKeep(b.dataset.forget);await renderSaved();},b);};
  $('#reminder-list').onclick=e=>{const b=e.target.closest('[data-reminder-remove]');if(b)run(async()=>{paintReminders(await api.removeReminder(b.dataset.reminderRemove));notice('Reminder removed.');},b);};
  api.on('home:reminders',rows=>paintReminders(rows));
  // Routines: delete, rename in place, and the two switches.
  $('#saved-routines').onclick=e=>{
    const del=e.target.closest('[data-delete-routine]');
    if(del){run(async()=>{paintRoutines(await api.deleteRoutine(del.dataset.deleteRoutine));notice('Routine deleted.');},del);return;}
    const cancel=e.target.closest('[data-rename-cancel]');
    if(cancel){run(async()=>paintRoutines(await api.routines()));return;}
    const ren=e.target.closest('[data-rename-routine]');
    if(!ren)return;
    const card=ren.closest('[data-routine]'), head=card&&card.querySelector('.item-head');
    if(!head)return;
    const name=(card.querySelector('h3')||{}).firstChild;
    const form=document.createElement('form');form.className='rename-form';form.dataset.renameForm=ren.dataset.renameRoutine;
    const input=document.createElement('input');input.maxLength=40;input.setAttribute('aria-label','New name');input.value=name&&name.nodeType===3?name.textContent:'';
    const save=document.createElement('button');save.type='submit';save.className='primary';save.textContent='Save';
    const no=document.createElement('button');no.type='button';no.className='quiet';no.dataset.renameCancel='1';no.textContent='Cancel';
    form.append(input,save,no);head.replaceWith(form);input.focus();input.select();
  };
  $('#saved-routines').onsubmit=e=>{const f=e.target.closest('[data-rename-form]');if(!f)return;e.preventDefault();const v=f.querySelector('input').value.trim();if(!v)return;run(async()=>{paintRoutines(await api.updateRoutine(f.dataset.renameForm,{name:v}));notice('Renamed.');},e.submitter);};
  $('#saved-routines').onchange=e=>{
    const m=e.target.closest('[data-routine-morning]'), a=e.target.closest('[data-routine-auto]');
    if(m)run(async()=>{paintRoutines(await api.updateRoutine(m.dataset.routineMorning,{when:m.checked?'morning':null,auto:false}));notice(m.checked?'Offered at the start of your day.':'No longer offered in the morning.');});
    else if(a)run(async()=>{paintRoutines(await api.updateRoutine(a.dataset.routineAuto,{auto:a.checked}));notice(a.checked?'It starts by itself each morning.':'It asks first each morning.');});
  };
  // Diary: the switch, Delete all (asks once), and Delete on each line.
  $('#diary-on').onchange=e=>run(async()=>{const on=e.target.checked;paintDiary(await api.diarySet(on));notice(on?'Diary on.':'Diary off. Nothing new is kept.');});
  // run() turns the button back on when it finishes, so it is set again after.
  $('#diary-clear').onclick=e=>{const b=e.currentTarget;run(async()=>{if(!confirm('Delete the whole diary? It is removed from this computer. This cannot be undone.'))return;paintDiary(await api.diaryClear());notice('Diary deleted.');},b).then(()=>{b.disabled=!$('#diary-list .diary-row');});};
  $('#diary-list').onclick=e=>{const b=e.target.closest('[data-diary-remove]');if(b)run(async()=>paintDiary(await api.diaryRemove(b.dataset.diaryRemove)),b);};
  // Watches: remove one.
  $('#watch-list').onclick=e=>{const b=e.target.closest('[data-remove-watch]');if(b)run(async()=>{paintWatches(await api.removeWatch(b.dataset.removeWatch));notice('Watch removed.');},b);};
  // My list.
  // Paint the list and keep any Done group the person had unfolded open.
  function showList(p){
    const open=new Set($$('#list-sources details[open]').map(d=>d.dataset.doneOf));
    listNow=p;paintList(p);
    $$('#list-sources details').forEach(d=>{if(open.has(d.dataset.doneOf))d.open=true;});
  }
  function clearListError(){const n=$('#list-preview').nextElementSibling;if(n&&n.classList.contains('row-error'))n.remove();}
  function listCount(){const all=$$('#list-preview [data-cand-pick]'),el=$('#list-add-count');if(el)el.textContent=all.length?all.filter(b=>b.checked).length+' of '+all.length+' ticked':'';}
  $('#list-on').onchange=e=>run(async()=>{const on=e.target.checked;showList(await api.listSet(on));notice(on?'Your list is on.':'Your list is off. It is left out of the morning and Pip.');});
  $('#morning-setup').onclick=e=>run(async()=>{await api.morningSetup();$('#morning-setup-note').hidden=false;},e.currentTarget);
  // Find tasks only reads the paste and shows what it found. Nothing is kept yet.
  $('#list-paste-form').onsubmit=e=>{e.preventDefault();run(async()=>{
    const text=$('#list-paste').value;
    if(!text.trim())throw new Error('Paste or type a line first.');
    const rows=await api.listPreview(text);
    listCands=Array.isArray(rows)?rows:[];clearListError();paintListPreview(listCands,true);listCount();
  },e.submitter);};
  // Enter in a row is not "add everything": only the button adds.
  $('#list-preview').onkeydown=e=>{if(e.key==='Enter'&&e.target.tagName==='INPUT')e.preventDefault();};
  $('#list-preview').onchange=e=>{
    listCount();
    // A changed date is written out again, so what gets ticked is what is shown.
    const due=e.target.closest('[data-cand-due]');if(!due)return;
    const full=due.closest('[data-cand]').querySelector('[data-cand-full]');
    if(full)full.textContent=fullDay(due.value)||'No date.';
  };
  // Add to my list: only the ticked rows, with the words and dates as they stand.
  $('#list-preview').onsubmit=e=>{e.preventDefault();run(async()=>{
    if(listNow&&listNow.on===false)throw new Error('Switch on Use my list first.');
    const rows=$$('#list-preview [data-cand]'), picks=[];
    for(const row of rows){
      const c=listCands[Number(row.dataset.cand)];
      if(!c||!row.querySelector('[data-cand-pick]').checked)continue;
      const label=row.querySelector('[data-cand-label]').value.trim(), due=row.querySelector('[data-cand-due]');
      if(!label)throw new Error('A ticked line has no words. Type the task or untick it.');
      if(due.validity&&due.validity.badInput)throw new Error('A ticked line has a half-typed date. Finish it or clear it.');
      picks.push({key:c.key,label,due:due.value||null});
    }
    if(!picks.length)throw new Error('Tick at least one line to add.');
    showList(await api.listAdd($('#list-source-name').value,picks));
    const left=rows.length-picks.length;
    listCands=[];clearListError();paintListPreview([],false);$('#list-paste').value='';
    notice('Added '+picks.length+' to your list.'+(left?' '+left+' left out.':''));
  },e.submitter);};
  // An item's date. Picked from the calendar it saves at once. Typed, it saves
  // on Enter or on leaving the box, because the box reports a full date after
  // every key and saving each one would move the task to dates nobody meant.
  // A half-typed date saves nothing, and a refused one puts the old date back.
  function moveTask(input){
    delete input.dataset.typed;
    if(input.validity&&input.validity.badInput)return;
    const due=input.value||null, was=input.dataset.was||null;
    if(due===was)return;
    input.dataset.was=due||'';
    run(async()=>{
      try{showList(await api.listMove(input.dataset.taskDue,due));notice(due?'Date moved.':'Date removed.');}
      catch(err){input.value=was||'';input.dataset.was=was||'';throw err;}
    },input);
  }
  $('#list-sources').onkeydown=e=>{const d=e.target.closest('[data-task-due]');if(!d)return;if(e.key==='Enter'){e.preventDefault();moveTask(d);}else if(e.key!=='Tab')d.dataset.typed='1';};
  $('#list-sources').addEventListener('focusout',e=>{const d=e.target.closest('[data-task-due]');if(d&&d.dataset.typed)moveTask(d);});
  $('#list-sources').onchange=e=>{
    const d=e.target.closest('[data-task-due]'), s=e.target.closest('[data-source-on]');
    if(d){if(!d.dataset.typed)moveTask(d);}
    else if(s)run(async()=>{showList(await api.listSource(s.dataset.sourceOn,s.checked));notice(s.checked?'Source on.':'Source off. Its items are left out.');},s);
  };
  $('#list-sources').onclick=e=>{
    const done=e.target.closest('[data-task-done]'), forget=e.target.closest('[data-task-forget]'), src=e.target.closest('[data-source-forget]');
    if(done)run(async()=>{showList(await api.listDone(done.dataset.taskDone));notice('Done.');},done);
    else if(forget)run(async()=>{showList(await api.listForgetTask(forget.dataset.taskForget));notice('Forgotten.');},forget);
    else if(src)run(async()=>{
      // Asks once, with the name and the count as the list has them.
      const id=src.dataset.sourceForget, row=((listNow&&listNow.sources)||[]).find(x=>x.id===id)||{}, n=(row.tasks||[]).length;
      if(!confirm('Forget "'+(row.label||'this source')+'" and its '+n+(n===1?' item':' items')+'? They are removed from this computer. This cannot be undone. A note Just Click already wrote for you stays: that file is yours.'))return;
      showList(await api.listForgetSource(id));notice('Source forgotten.');
    },src);
  };
  // What Nūs knows: add, forget one, copy the import prompt, import a paste, drop an import.
  $('#memory-add').onsubmit=e=>{e.preventDefault();run(async()=>{const v=$('#memory-value').value.trim();if(!v)return;await renderMemory(await api.memoryAdd($('#memory-key').value,v));$('#memory-value').value='';$('#memory-note').textContent='Saved.';},e.submitter);};
  $('#memory-list').onclick=e=>{const b=e.target.closest('[data-memory-remove]');if(b)run(async()=>{const next=notes.after(b);await renderMemory(await api.memoryRemove(b.dataset.memoryRemove));$('#memory-note').textContent='Forgotten.';notes.focus(next);},b);};
  $('#memory-source').onchange=paintForgetSource;
  $('#memory-prompt').onclick=e=>run(async()=>{await api.memoryPrompt();$('#memory-note').textContent='Prompt copied. Paste it into your assistant, then paste its answer above.';},e.currentTarget);
  $('#memory-import').onclick=e=>run(async()=>{const text=$('#memory-paste').value.trim();if(!text){$('#memory-note').textContent='Paste the answer first.';return;}const p=await api.memoryImport($('#memory-source').value,text);await renderMemory(p);$('#memory-paste').value='';const i=p.imports&&p.imports[$('#memory-source').value];$('#memory-note').textContent=i?(i.added?'Added '+i.added+(i.added===1?' new note':' new notes')+' from '+AI_NAMES[$('#memory-source').value]+', sorted into the groups above.':'Nothing new: Pip already had all of that.'):'Imported.';},e.currentTarget);
  $('#recall-vault').onclick=e=>run(async()=>{const p=await api.recallVault();if(p&&p.canceled)return;await renderRecall(p);$('#recall-note').textContent='Notes folder set. Reading it in the background.';},e.currentTarget);
  $('#recall-import-folder').onclick=e=>run(async()=>{$('#recall-note').textContent='Importing...';const p=await api.recallImportFolder();await renderRecall(p);$('#recall-note').textContent=imported(p);},e.currentTarget);
  $('#recall-import-file').onclick=e=>run(async()=>{const p=await api.recallImportFile();if(p&&p.canceled)return;await renderRecall(p);$('#recall-note').textContent=imported(p);},e.currentTarget);
  $('#tasks-delete').onclick=e=>run(async()=>{const note=$('#tasks-delete-note');note.hidden=true;if(!confirm('Delete all tasks and projects? A running task stops first. Every request, project and the Hands log are removed from this computer. This cannot be undone.'))return;await api.tasksDelete();note.textContent='Tasks and projects deleted.';note.hidden=false;},e.currentTarget);
  $('#recall-forget').onclick=e=>run(async()=>{if(!confirm('Forget all imported chats? They are removed from this computer. Your notes folder and the facts above stay.'))return;const p=await api.recallForget();await renderRecall(p);$('#recall-note').textContent='Forgot '+p.result.removed+' imported chats.';},e.currentTarget);
  api.on('home:recall',p=>{renderRecall(p).catch(()=>{});});
  $('#recall-watch').onchange=e=>run(async()=>{await renderRecall(await api.recallWatch(e.currentTarget.checked));});
  $('#recall-watch-folder').onclick=e=>run(async()=>{const cur=(await api.recallPanel()).watch||{};const p=await api.recallWatchFolder(Boolean(cur.folder));if(p&&p.canceled)return;await renderRecall(p);},e.currentTarget);
  // Topics (beta): a nested list, one group per topic, chats inside. One-off chats share a group at the end.
  const month=d=>d?new Date(d+'T12:00:00').toLocaleDateString(undefined,{month:'short',year:'numeric'}):'';
  async function renderTopics(){
    const m=await api.recallTopics();
    const topics=m.topics||[];
    $('#topics-method').textContent=topics.length?(m.method==='meaning'?'Grouped by meaning.':'Grouped by keywords for now.'):'';
    if(!topics.length){$('#topics-list').innerHTML='<p class="empty">Import some chats first.</p>';return;}
    const groups=topics.filter(t=>t.count>1), single=topics.filter(t=>t.count===1);
    if(single.length)groups.push({label:'One chat each',count:single.length,from:single.map(t=>t.from).sort()[0],to:single.map(t=>t.to).sort().pop(),conversations:single.flatMap(t=>t.conversations).sort((a,b)=>b.date.localeCompare(a.date))});
    const span=t=>t.from&&t.to?(month(t.from)===month(t.to)?month(t.to):month(t.from)+' to '+month(t.to)):'';
    $('#topics-list').innerHTML=groups.map(t=>'<details class="topic"><summary><strong>'+esc(t.label)+'</strong> <span class="muted">'+t.count+' chat'+(t.count===1?'':'s')+(span(t)?', '+esc(span(t)):'')+'</span></summary><ul>'+t.conversations.map(c=>'<li>'+esc(c.title)+' <small class="muted">'+esc(c.date||'')+(c.source?', '+esc(SOURCE_NAMES[c.source]||c.source):'')+'</small></li>').join('')+'</ul></details>').join('');
  }
  $('#topics-refresh').onclick=e=>run(renderTopics,e.currentTarget);
  $('#memory-forget-source').onclick=e=>run(async()=>{await renderMemory(await api.memoryForgetSource($('#memory-source').value));$('#memory-note').textContent='Notes from '+AI_NAMES[$('#memory-source').value]+' removed.';},e.currentTarget);
  $('#add-folder').onclick=e=>run(async()=>{await api.addFolder();await renderFolders();},e.currentTarget);
  $('#folder-list').onclick=e=>{const b=e.target.closest('[data-reindex],[data-remove]');if(b)run(async()=>{if(b.dataset.reindex)await api.reindexFolder(b.dataset.reindex);else await api.removeFolder(b.dataset.remove);await renderFolders();},b);};
  $('#folder-list').onchange=e=>{const b=e.target.closest('[data-folder-toggle]');if(b)run(async()=>{await api.toggleFolder(b.dataset.folderToggle,b.checked);await renderFolders();});};
  api.on('home:indexing',s=>{$('#indexing-status').textContent=s.message;$('#add-folder').disabled=!s.done;});
  api.on('home:save-state',s=>{if(s.ok===false)notice(s.message||'Your latest changes could not be saved.',true);});
  api.on('home:state',s=>{paintStatus(s);homeView.onStatus(s);if(view==='settings'&&s.ptt)paintTalkKey();});
  // The live home view (now.js): the same state as the pill, and the mirror's way in.
  const homeView=window.NusDashHome.create({doc:document,api,panel:window.NusTaskPanel,options:window.NusQuickOptions,
    knot:()=>{if(window.NusKnotEngine)window.NusKnotEngine.mount({body:$('#d-knot'),thread:null,pip:'../renderer/pip/',pauseWhenHidden:true});},
    openSaved:()=>run(()=>setView('saved')),
    openSession:id=>run(async()=>{await setView('saved');await setSaved('history');await detail(id);}),
    // The voice switch on the home row sends a not-yet-installed voice here. The scroll waits two frames for
    // Settings to lay out: scrolled at once it did nothing and left the person at the top card (a tester, 2026-11-15).
    openSettings:section=>run(async()=>{await setView('settings');if(section==='voice'){await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));const box=$('#own-voice');if(box){box.closest('.set').scrollIntoView({block:'start'});box.focus({preventScroll:true});notice('Pip\'s voice needs one download first. Turn it on here.');}}}),
    onError:e=>notice(e.message||String(e),true)});
  // A switch flipped anywhere: the home row and the Settings page both follow.
  function mirrorSettings(s){homeView.onSettings(s);if(view!=='settings')return;if(schoolwork)schoolwork.paint(s);if(s._dictation)paintDictation(s._dictation,currentStatus&&currentStatus.ptt&&currentStatus.ptt.accelerator);for(const [id,on] of [['open-mic',!!s.openMic],['sounds',s.sounds!==false],['draw-on-screen',s.drawOnScreen!==false],['exam-shutoff',s.examShutoff!==false],['web-lookups',s.webLookups!==false],['update-checks',s.updateChecks!==false],['start-with-windows',s.startWithWindows===true],['morning-greeting',s.morningGreeting!==false],['greeting-spoken',s.greetingSpoken!==false],['hands',s.hands===true],['tasks',s.tasks===true],['knot-island',s.knotIsland===true],['hide-from-capture',s.hideFromCapture!==false],['speak-replies-home',!!s.speakReplies]]){const box=$('#'+id);if(box&&box!==document.activeElement)box.checked=on;}}
  api.on('home:settings',mirrorSettings);
  api.on('home:tasks',p=>homeView.onTask(p));
  api.on('home:knot',w=>homeView.onKnot(w));
  api.on('home:voice',v=>homeView.onVoice(v));
  window.addEventListener('focus',()=>run(async()=>{paintStatus(await api.status());if(view==='saved'&&!$('#saved-list-view').hidden)await renderSaved();if(view==='settings')await settings();if(view==='start'){await renderStart();await homeView.refresh();await renderWeekStrip();}}));
  // The mark in the rail is the Knot itself: the overlay's engine, body only, at
  // rest. The canvas is 116 px because that is the frame the engine draws. It
  // stops drawing while this window is hidden or in the background.
  const mark=window.NusKnotEngine&&window.NusKnotEngine.mount({body:$('#brand-knot'),thread:null,pip:'../renderer/pip/',pauseWhenHidden:true});
  if(mark){window.addEventListener('blur',()=>mark.knot.pause());window.addEventListener('focus',()=>mark.knot.resume());}
  run(async()=>{paintStatus(await api.status());const st=await api.tourState();paintTour(st);await setView('start');});
})();
