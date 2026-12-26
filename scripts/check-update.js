// Before a release: does the finished dmg, with its signed update file, install the way it will for people?
//   node scripts/check-update.js [path to the dmg]
// Uses the real updater, the real key and macOS's own tools on a scratch copy. Only GitHub is played, by the
// two files on disk. It never opens Just Click, and never touches an installed copy or its settings.
const { spawn, execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createUpdates } = require('../src/update');
const { manifestName, REPO } = require('../src/update/verify');
const { identity } = require('../src/update/mac');
const { KEYS } = require('../src/update/key');

(async () => {
  if (process.platform !== 'darwin') throw new Error('Run this on a Mac.');
  const dmg = path.resolve(process.argv[2] || path.join(__dirname, '..', 'dist-companion', 'Just-Click-mac-arm64.dmg'));
  const note = path.join(path.dirname(dmg), manifestName('darwin', 'arm64'));
  for (const f of [dmg, note]) if (!fs.existsSync(f)) throw new Error('Missing: ' + f);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'just-click-check-'));
  const bundle = path.join(root, 'Applications', 'Just Click.app'), mount = path.join(root, 'dmg'), data = path.join(root, 'data');
  fs.mkdirSync(path.dirname(bundle)); fs.mkdirSync(mount);
  const closing = spawn('sleep', ['120']);   // stands in for the running app
  try {
    // The old copy is the same app, told that it is version 0.0.1.
    execFileSync('/usr/bin/hdiutil', ['attach', dmg, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', mount], { stdio: 'ignore' });
    try { execFileSync('/usr/bin/ditto', [path.join(mount, 'Just Click.app'), bundle]); } finally { execFileSync('/usr/bin/hdiutil', ['detach', mount, '-force'], { stdio: 'ignore' }); }
    const before = fs.statSync(bundle).ino;
    const fetch = async (url) => url.startsWith('https://api.github.com/') ? Response.json([{ tag_name: 'v-check', name: 'check' }])
      : url === REPO + '/releases/download/v-check/' + path.basename(note) ? new Response(fs.readFileSync(note))
      : url === REPO + '/releases/download/v-check/' + path.basename(dmg) ? new Response(await fs.openAsBlob(dmg)) : new Response('', { status: 404 });
    const u = createUpdates({ version: '0.0.1', dir: data, keys: KEYS, fetch, execPath: path.join(bundle, 'Contents/MacOS/Just Click'), argv: ['x'], pid: closing.pid, osVersion: execFileSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim(), log: (m) => console.log('  ' + m) });
    const step = (name, s, want) => { console.log(name + ': ' + s.phase + (s.message ? ' (' + s.message + ')' : '')); if (s.phase !== want) throw new Error('Stopped at: ' + name); return s; };
    const found = step('Look', await u.look(), 'available');
    const ready = step('Download and check', await u.get(), 'ready');
    console.log('Permissions after an update from this same build: ' + ready.permissions);
    if (!u.install()) throw new Error('The installer did not start.');
    await new Promise((r) => setTimeout(r, 1500));
    if (fs.statSync(bundle).ino !== before) throw new Error('It was replaced before the app had closed.');
    closing.kill();
    const result = path.join(data, 'result'), end = Date.now() + 60000;
    while (!fs.existsSync(result) && Date.now() < end) await new Promise((r) => setTimeout(r, 200));
    await new Promise((r) => setTimeout(r, 500));
    const word = fs.existsSync(result) ? fs.readFileSync(result, 'utf8') : 'nothing';
    if (word !== 'done' || fs.statSync(bundle).ino === before || identity(bundle).version !== found.version) throw new Error('The installer said: ' + word);
    execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { stdio: 'inherit' });
    console.log('OK: version ' + found.version + ' was found, checked and put in place after closing.');
  } finally { closing.kill(); fs.rmSync(root, { recursive: true, force: true }); }
})().catch((e) => { console.error(e.message); process.exit(1); });
