'use strict';
// A switch either reaches the disk or the person hears it did not, a failed read or
// write says why, and a file that could not be read is never replaced by the defaults
// without a copy (live 2026-11-03: the file unchanged for two weeks, in silence).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Module = require('node:module');

const root = path.resolve(__dirname, '..');
const storeFile = path.join(root, 'src', 'store.js');

// A fresh store over a fake electron, with what it logs.
function rig({ encrypt, decrypt, available = true, dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nus-store-')) } = {}) {
  const logs = [];
  const safeStorage = {
    isEncryptionAvailable: () => available,
    encryptString: encrypt || ((s) => Buffer.from(s)),
    decryptString: decrypt || ((b) => b.toString()),
  };
  const fake = { app: { getPath: (n) => (n === 'userData' ? dir : path.join(dir, 'appdata')) }, safeStorage };
  const load = Module._load;
  Module._load = function (req, ...rest) { return req === 'electron' ? fake : load.call(this, req, ...rest); };
  delete require.cache[storeFile];
  let store;
  try { store = require(storeFile); } finally { Module._load = load; }
  store.setStandalone(true);
  const log = console.log;
  const quiet = (fn) => { console.log = (...a) => logs.push(a.join(' ')); try { return fn(); } finally { console.log = log; } };
  const file = path.join(dir, 'companion-settings.json');
  return { store, dir, logs, quiet, file, backup: file + '.bak', safeStorage };
}
const sealed = (o) => JSON.stringify({ encrypted: true, payload: Buffer.from(JSON.stringify(o)).toString('base64') });
const onDisk = (file) => JSON.parse(Buffer.from(JSON.parse(fs.readFileSync(file, 'utf8')).payload, 'base64').toString());

test('a good file: read, a switch saved, the boot line says so', () => {
  const r = rig();
  fs.writeFileSync(r.file, sealed({ hands: true, hideFromCapture: true, apiKeys: { anthropic: 'sk-secret' } }));
  r.quiet(() => {
    assert.equal(r.store.getSettings().hands, true);
    const line = r.store.statusLine();
    assert.match(line, /read ok, hands true, tasks false, island false, hide from capture true$/);
    assert.ok(line.includes(r.file));
    assert.doesNotMatch(line, /secret/);
    r.store.setSettings({ tasks: true });
  });
  assert.equal(r.store.saveError(), '');
  assert.equal(onDisk(r.file).tasks, true);
  assert.equal(onDisk(r.file).apiKeys.anthropic, 'sk-secret');
  assert.deepEqual(fs.readdirSync(r.dir).filter((f) => /unreadable/.test(f)), []);
  assert.ok(r.logs.some((l) => l.startsWith('[settings] saved ')));
});

test('no file yet is a first run, not a failure', () => {
  const r = rig();
  r.quiet(() => {
    assert.match(r.store.statusLine(), /read new, hands false/);
    r.store.setSettings({ hands: true });
  });
  assert.equal(r.logs.filter((l) => /could not/.test(l)).length, 0);
  assert.equal(onDisk(r.file).hands, true);
  assert.deepEqual(fs.readdirSync(r.dir).filter((f) => /unreadable/.test(f)), []);
});

test('a file that cannot be decrypted: says why, runs on the defaults, and is copied aside before the first save', () => {
  const r = rig({ decrypt: () => { throw new Error('Decryption is not available'); } });
  const before = sealed({ hands: true, apiKeys: { anthropic: 'sk-secret' } });
  fs.writeFileSync(r.file, before);
  r.quiet(() => {
    assert.equal(r.store.getSettings().hands, false, 'the defaults, for this run');
    assert.match(r.store.statusLine(), /read failed \(Decryption is not available\), hands false/);
    assert.equal(fs.readFileSync(r.file, 'utf8'), before, 'reading alone changes nothing');
    r.store.setSettings({ tasks: true });
    r.store.setSettings({ sounds: false });
  });
  assert.ok(r.logs.some((l) => /could not read .*Decryption is not available/.test(l)));
  const copies = fs.readdirSync(r.dir).filter((f) => /companion-settings\.json\.unreadable-\d+$/.test(f));
  assert.equal(copies.length, 1, 'one copy, however many saves');
  assert.equal(fs.readFileSync(path.join(r.dir, copies[0]), 'utf8'), before, 'the keys are still in it');
  assert.equal(onDisk(r.file).tasks, true);
});

test('if that copy cannot be made, the file is not written over', () => {
  const r = rig({ decrypt: () => { throw new Error('nope'); } });
  const before = sealed({ apiKeys: { anthropic: 'sk-secret' } });
  fs.writeFileSync(r.file, before);
  const copy = fs.copyFileSync;
  fs.copyFileSync = () => { throw new Error('disk full'); };
  try { r.quiet(() => { r.store.getSettings(); r.store.setSettings({ tasks: true }); }); } finally { fs.copyFileSync = copy; }
  assert.equal(fs.readFileSync(r.file, 'utf8'), before);
  assert.equal(r.store.saveError(), 'disk full');
  assert.equal(r.store.getSettings().tasks, true, 'it holds for this run');
});

test('a torn file is reported without quoting it: it may hold keys', () => {
  const r = rig();
  fs.writeFileSync(r.file, '{"apiKeys":{"anthropic":"sk-secret"');
  const line = r.quiet(() => r.store.statusLine());
  assert.match(line, /read failed \(not valid JSON\)/);
  assert.doesNotMatch(line + r.logs.join(' '), /secret/);
});

test('a failed encrypt and a failed write are each logged with the message, and the next good save clears it', () => {
  const r = rig({ encrypt: () => { throw new Error('Error while encrypting'); } });
  r.quiet(() => { r.store.getSettings(); r.store.setSettings({ hands: true }); });
  assert.equal(r.store.saveError(), 'Error while encrypting');
  assert.ok(r.logs.some((l) => l.includes('could not save ' + r.file + ': Error while encrypting')));
  assert.equal(r.store.getSettings().hands, true, 'the switch holds for this run');
  assert.equal(fs.existsSync(r.file), false);

  const w = rig();
  fs.mkdirSync(w.file);   // nothing can write here
  w.quiet(() => { w.store.setSettings({ hands: true }); });
  assert.match(w.store.saveError(), /EISDIR|EPERM|EACCES|ENOTSUP|illegal operation/i);
  assert.ok(w.logs.some((l) => l.includes('could not save ')));
  fs.rmdirSync(w.file);
  w.quiet(() => { w.store.setSettings({ tasks: true }); });
  assert.equal(w.store.saveError(), '');
  assert.equal(onDisk(w.file).hands, true, 'nothing was lost: the whole object goes');
});

function platform(t, value) {
  const original = Object.getOwnPropertyDescriptor(process, 'platform');
  Object.defineProperty(process, 'platform', { value });
  t.after(() => Object.defineProperty(process, 'platform', original));
}

test('Linux without system encryption saves plain text and says so once', (t) => {
  platform(t, 'linux');
  const r = rig({ available: false });
  r.quiet(() => { r.store.setSettings({ hands: true }); r.store.setSettings({ tasks: true }); });
  assert.equal(JSON.parse(fs.readFileSync(r.file, 'utf8')).tasks, true);
  assert.equal(r.logs.filter((l) => /saving as plain text/.test(l)).length, 1);
});

test('migrating plain settings never copies readable keys into the backup', () => {
  const r = rig();
  fs.writeFileSync(r.file, JSON.stringify({ apiKeys: { anthropic: 'sk-old' } }));
  r.quiet(() => r.store.getSettings());
  assert.equal(onDisk(r.file).apiKeys.anthropic, 'sk-old');
  assert.doesNotMatch(fs.readFileSync(r.backup, 'utf8'), /sk-old/);
  assert.equal(onDisk(r.backup).apiKeys.anthropic, 'sk-old');
});

test('reading an encrypted main file cleans up an existing plain backup without a user edit', () => {
  const r = rig();
  const before = sealed({ plan: 'claude' });
  fs.writeFileSync(r.file, before);
  fs.writeFileSync(r.backup, JSON.stringify({ apiKeys: { anthropic: 'sk-stale' } }));
  r.quiet(() => r.store.getSettings());
  assert.equal(fs.readFileSync(r.file, 'utf8'), before);
  if (fs.existsSync(r.backup)) assert.equal(JSON.parse(fs.readFileSync(r.backup)).encrypted, true);
});

for (const system of ['linux', 'darwin', 'win32']) {
  test(system + ': two saves while the backup is locked preserve both files and replay changes after unlock', (t) => {
    platform(t, system);
    let locked = true;
    const r = rig({ available: false, decrypt: b => {
      if (locked) throw new Error('locked');
      return b.toString();
    } });
    const backup = sealed({ plan: 'claude', hands: true, apiKeys: { anthropic: 'sk-held' } });
    fs.writeFileSync(r.file, '{torn');
    fs.writeFileSync(r.backup, backup);
    r.quiet(() => {
      r.store.setSettings({ tasks: true });
      r.store.setSettings({ plan: 'codex' });
      assert.match(r.store.saveError(), /locked/);
      assert.equal(r.store.getSettings().tasks, true);
      assert.equal(fs.readFileSync(r.file, 'utf8'), '{torn');
      assert.equal(fs.readFileSync(r.backup, 'utf8'), backup);
      assert.equal(fs.readdirSync(r.dir).length, 2);
      locked = false;
      r.safeStorage.isEncryptionAvailable = () => true;
      const now = Date.now();
      t.mock.method(Date, 'now', () => now + 6000);
      assert.equal(r.store.getSettings().hands, true);
    });
    assert.equal(r.store.saveError(), '');
    const saved = onDisk(r.file);
    assert.deepEqual([saved.hands, saved.tasks, saved.plan, saved.apiKeys.anthropic], [true, true, 'codex', 'sk-held']);
    assert.equal(fs.readFileSync(r.backup, 'utf8'), backup);
  });
}

for (const system of ['darwin', 'win32']) {
  test(system + ': first save waits for encryption and retries without another edit', (t) => {
    platform(t, system);
    const r = rig({ available: false });
    r.quiet(() => {
      r.store.setSettings({ tasks: true });
      assert.match(r.store.saveError(), /locked|unavailable/);
      assert.equal(r.store.getSettings().tasks, true);
      assert.deepEqual(fs.readdirSync(r.dir), []);
      r.safeStorage.isEncryptionAvailable = () => true;
      const now = Date.now();
      t.mock.method(Date, 'now', () => now + 6000);
      r.store.getSettings();
    });
    assert.equal(r.store.saveError(), '');
    assert.equal(onDisk(r.file).tasks, true);
  });
}

test('a locked Keychain never puts plain text over encrypted settings, and they come back with the changes on top', () => {
  let locked = true;
  const r = rig({ decrypt: (b) => { if (locked) throw new Error('Keychain is locked'); return b.toString(); } });
  r.safeStorage.isEncryptionAvailable = () => !locked;
  const before = sealed({ hands: true, plan: 'codex', apiKeys: { anthropic: 'sk-secret' } });
  fs.writeFileSync(r.file, before);
  const now = Date.now;
  try {
    r.quiet(() => {
      assert.equal(r.store.getSettings().hands, false);
      r.store.setSettings({ tasks: true });
      assert.equal(fs.readFileSync(r.file, 'utf8'), before, 'not written over');
      assert.match(r.store.saveError(), /locked/);
      assert.equal(r.store.getSettings().tasks, true, 'it holds for this run');
      locked = false;
      Date.now = () => now() + 6000;
      const s = r.store.getSettings();
      assert.deepEqual([s.hands, s.plan, s.tasks, s.apiKeys.anthropic], [true, 'codex', true, 'sk-secret']);
    });
  } finally { Date.now = now; }
  assert.equal(r.store.saveError(), '');
  assert.deepEqual([onDisk(r.file).plan, onDisk(r.file).tasks], ['codex', true]);
  assert.deepEqual(fs.readdirSync(r.dir).filter((f) => /unreadable/.test(f)), []);
});

test('a Keychain that refuses for a moment gives back the main file, never the older backup', () => {
  for (const retries of [0, 1]) {
    let refused = true;
    const r = rig({ decrypt: (b) => { if (refused) throw new Error('refused'); return b.toString(); } });
    fs.writeFileSync(r.file, sealed({ plan: 'codex', tasks: true }));
    fs.writeFileSync(r.backup, sealed({ plan: 'claude' }));
    const now = Date.now;
    let later = 0;
    Date.now = () => now() + later;
    try {
      r.quiet(() => {
        r.store.getSettings();
        for (let i = 0; i < retries; i++) { later += 6000; r.store.getSettings(); }
        refused = false; later += 6000;
        assert.deepEqual([r.store.getSettings().plan, r.store.getSettings().tasks], ['codex', true]);
      });
    } finally { Date.now = now; }
  }
});

test('a key that is gone for good does not stop saving: both old files are kept aside', () => {
  const r = rig({ decrypt: () => { throw new Error('wrong key'); } });
  const main = sealed({ plan: 'codex' }), backup = sealed({ plan: 'claude' });
  fs.writeFileSync(r.file, main);
  fs.writeFileSync(r.backup, backup);
  r.quiet(() => { r.store.setSettings({ tasks: true }); r.store.setSettings({ hands: true }); });
  assert.equal(r.store.saveError(), '');
  assert.deepEqual([onDisk(r.file).tasks, onDisk(r.file).hands], [true, true]);
  const kept = fs.readdirSync(r.dir).filter((f) => /unreadable/.test(f)).map((f) => fs.readFileSync(path.join(r.dir, f), 'utf8'));
  assert.deepEqual(kept.sort(), [main, backup].sort());
});

test('a Keychain that refuses to encrypt too leaves both files alone', () => {
  const no = () => { throw new Error('refused'); };
  const r = rig({ encrypt: no, decrypt: no });
  const main = sealed({ plan: 'codex' }), backup = sealed({ plan: 'claude' });
  fs.writeFileSync(r.file, main);
  fs.writeFileSync(r.backup, backup);
  r.quiet(() => { r.store.setSettings({ tasks: true }); r.store.setSettings({ hands: true }); });
  assert.equal(r.store.saveError(), 'refused');
  assert.deepEqual([fs.readFileSync(r.file, 'utf8'), fs.readFileSync(r.backup, 'utf8')], [main, backup]);
  assert.equal(fs.readdirSync(r.dir).length, 2);
  r.safeStorage.encryptString = (x) => Buffer.from(x);
  r.safeStorage.decryptString = (b) => b.toString();
  const now = Date.now;
  Date.now = () => now() + 6000;
  try { r.quiet(() => r.store.getSettings()); } finally { Date.now = now; }
  assert.equal(r.store.saveError(), '');
  assert.deepEqual([onDisk(r.file).plan, onDisk(r.file).tasks, onDisk(r.file).hands], ['codex', true, true], 'saved without another edit');
});

test('unlocked between a read and a save: the save keeps the old settings too', () => {
  let locked = true;
  const r = rig({ decrypt: (b) => { if (locked) throw new Error('Keychain is locked'); return b.toString(); } });
  fs.writeFileSync(r.file, sealed({ plan: 'claude' }));
  r.quiet(() => { r.store.getSettings(); locked = false; r.store.setSettings({ tasks: true }); });
  assert.deepEqual([onDisk(r.file).plan, onDisk(r.file).tasks], ['claude', true]);
});

test('a file read as encrypted is never replaced with plain text if encryption becomes unavailable later', () => {
  const r = rig();
  const before = sealed({ hands: true, plan: 'codex', apiKeys: { anthropic: 'sk-secret' } });
  fs.writeFileSync(r.file, before);
  r.quiet(() => {
    assert.equal(r.store.getSettings().hands, true);
    r.safeStorage.isEncryptionAvailable = () => false;
    r.store.setSettings({ tasks: true });
  });
  assert.equal(fs.readFileSync(r.file, 'utf8'), before, 'the encrypted file is untouched');
  assert.match(r.store.saveError(), /locked/);
  assert.ok(!r.logs.some((l) => /saving as plain text/.test(l)));
  assert.equal(r.store.getSettings().tasks, true, 'the change holds for this run');
  assert.deepEqual(fs.readdirSync(r.dir).filter((f) => /\.(tmp|bak)$|unreadable/.test(f)), []);
  r.quiet(() => { r.safeStorage.isEncryptionAvailable = () => true; r.store.setSettings({ sounds: false }); });
  assert.equal(r.store.saveError(), '');
  assert.equal(JSON.parse(fs.readFileSync(r.file, 'utf8')).encrypted, true);
  assert.deepEqual([onDisk(r.file).plan, onDisk(r.file).tasks, onDisk(r.file).sounds, onDisk(r.file).apiKeys.anthropic], ['codex', true, false, 'sk-secret']);
});

test('once a file was read as encrypted, plain text is refused even if the file is gone', () => {
  const r = rig();
  fs.writeFileSync(r.file, sealed({ plan: 'claude' }));
  r.quiet(() => {
    r.store.getSettings();
    fs.unlinkSync(r.file);
    r.safeStorage.isEncryptionAvailable = () => false;
    r.store.setSettings({ tasks: true });
  });
  assert.equal(fs.existsSync(r.file), false, 'no plain-text file is created');
  assert.match(r.store.saveError(), /locked/);
});

test('a save goes through a temp file and keeps the good file it replaces as the backup', () => {
  const r = rig();
  r.quiet(() => { r.store.setSettings({ plan: 'claude', hands: true }); });
  assert.equal(fs.existsSync(r.backup), false, 'nothing to back up on the first save');
  r.quiet(() => { r.store.setSettings({ tasks: true }); });
  assert.deepEqual([onDisk(r.file).plan, onDisk(r.file).tasks], ['claude', true]);
  assert.deepEqual([onDisk(r.backup).plan, onDisk(r.backup).hands, onDisk(r.backup).tasks], ['claude', true, false], 'the file that was replaced');
  assert.deepEqual(fs.readdirSync(r.dir).sort(), ['companion-settings.json', 'companion-settings.json.bak']);
});

test('a save that fails at the rename leaves the old file and says so; the next save works', () => {
  const r = rig();
  r.quiet(() => { r.store.setSettings({ plan: 'claude' }); });
  const before = fs.readFileSync(r.file, 'utf8');
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    if (to === r.file) throw new Error('power cut');
    return rename(from, to);
  };
  try { r.quiet(() => { r.store.setSettings({ tasks: true }); }); } finally { fs.renameSync = rename; }
  assert.equal(fs.readFileSync(r.file, 'utf8'), before, 'the old file is untouched');
  assert.equal(r.store.saveError(), 'power cut');
  assert.equal(r.store.getSettings().tasks, true, 'it holds for this run');
  assert.deepEqual(fs.readdirSync(r.dir).filter((f) => /\.tmp$/.test(f)), [], 'no temp file is left');
  r.quiet(() => { r.store.setSettings({ sounds: false }); });
  assert.equal(r.store.saveError(), '');
  assert.deepEqual([onDisk(r.file).plan, onDisk(r.file).tasks, onDisk(r.file).sounds], ['claude', true, false]);
});

test('a torn file falls back to the backup before the defaults, and is kept aside on the next save', () => {
  const r = rig();
  r.quiet(() => { r.store.setSettings({ plan: 'claude', hands: true }); r.store.setSettings({ tasks: true }); });
  fs.writeFileSync(r.file, '{"apiKeys":{"anthropic":"sk-secret"');
  const r2 = rig({ dir: r.dir });
  r2.quiet(() => {
    const s = r2.store.getSettings();
    assert.deepEqual([s.plan, s.hands, s.tasks], ['claude', true, false], 'the backup, not the defaults');
    assert.match(r2.store.statusLine(), /read failed \(not valid JSON\)/);
    assert.ok(r2.logs.some((l) => l.includes('Using the backup')));
    assert.ok(!r2.logs.join(' ').includes('sk-secret'), 'no secret in the log');
    r2.store.setSettings({ plan: 'codex' });
  });
  assert.equal(r2.store.saveError(), '');
  assert.equal(onDisk(r2.file).plan, 'codex');
  const copies = fs.readdirSync(r.dir).filter((f) => /\.unreadable-\d+$/.test(f));
  assert.equal(copies.length, 1, 'the torn file is kept aside');
  assert.match(fs.readFileSync(path.join(r.dir, copies[0]), 'utf8'), /sk-secret/);
  assert.equal(onDisk(r2.backup).plan, 'claude', 'the good backup is not replaced by the torn file');
});

test('a damaged encrypted file falls back to the backup when encryption is available, but a locked Keychain still waits', () => {
  const r = rig();
  r.quiet(() => { r.store.setSettings({ plan: 'claude', hands: true }); r.store.setSettings({ tasks: true }); });
  const damaged = JSON.stringify({ encrypted: true, payload: Buffer.from('not json at all').toString('base64') });
  fs.writeFileSync(r.file, damaged);
  const r2 = rig({ dir: r.dir });
  r2.quiet(() => {
    const s = r2.store.getSettings();
    assert.deepEqual([s.plan, s.hands, s.tasks], ['claude', true, false], 'the backup, not the defaults');
    assert.match(r2.store.statusLine(), /read failed \(not valid JSON\)/);
    assert.ok(r2.logs.some((l) => l.includes('Using the backup')));
  });
  const r3 = rig({ dir: r.dir, decrypt: (b) => { throw new Error('Keychain is locked'); } });
  r3.safeStorage.isEncryptionAvailable = () => false;
  r3.quiet(() => {
    assert.equal(r3.store.getSettings().plan, '', 'the defaults while locked');
    r3.store.setSettings({ sounds: false });
  });
  assert.equal(fs.readFileSync(r.file, 'utf8'), damaged, 'nothing is written over the locked file');
  assert.match(r3.store.saveError(), /locked/);
  assert.deepEqual([onDisk(r3.backup).plan, onDisk(r3.backup).tasks], ['claude', false], 'the backup is untouched');
});

test('a temp file left by a crash is ignored on the next start and replaced by the next save', () => {
  const r = rig();
  r.quiet(() => { r.store.setSettings({ plan: 'claude' }); });
  fs.writeFileSync(r.file + '.tmp', '{"plan":"cod');
  const r2 = rig({ dir: r.dir });
  r2.quiet(() => {
    assert.equal(r2.store.getSettings().plan, 'claude');
    r2.store.setSettings({ tasks: true });
  });
  assert.equal(r2.store.saveError(), '');
  assert.deepEqual([onDisk(r2.file).plan, onDisk(r2.file).tasks], ['claude', true]);
  assert.equal(fs.existsSync(r2.file + '.tmp'), false);
});

test('the person hears about a switch that did not save, and every run logs the state', () => {
  const main = fs.readFileSync(path.join(root, 'index.js'), 'utf8');
  const apply = main.slice(main.indexOf('function applySettingsPatch(patch)'), main.indexOf('// The voice switch: the renderer must know'));
  assert.ok(apply.indexOf('store.setSettings(patch)') < apply.indexOf('noteSettingsSave()'));
  const note = main.slice(main.indexOf('function noteSettingsSave()'), main.indexOf('function applySettingsPatch(patch)'));
  assert.match(note, /routeLog\('settings not saved: ' \+ failed\); flash\('That holds for now, but I could not save it\.', 4000\);/);
  assert.match(note, /routeLog\('settings saved'\);/);
  assert.match(main, /hooks = providedHooks;\n\s*routeLog\(store\.statusLine\(\)\);/, 'at boot');
});
