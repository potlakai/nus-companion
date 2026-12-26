// Writes the signed file that lets installed copies take a new version, beside the dmg it describes.
//   node scripts/make-update-file.js [path to the dmg]
// Put both files on the release page. It refuses what installed copies would refuse.
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { PRODUCT, manifestName, signManifest, readManifest, sha256File } = require('../src/update/verify');
const { identity } = require('../src/update/mac');
const { KEYS } = require('../src/update/key');
const { FILE, publicOf } = require('./update-key');
const config = require('../electron-builder.companion.config.js');

async function makeUpdateFile({ dmg, version, privateKey, keys, minSystem, platform = 'darwin', arch = 'arm64' }) {
  if (!keys.includes(publicOf(privateKey))) throw new Error('This key is not in src/update/key.js, so no installed copy would accept the update.');
  const text = signManifest({ product: PRODUCT, version, platform, arch, file: path.basename(dmg), size: fs.statSync(dmg).size, sha256: await sha256File(dmg), minSystem }, crypto.createPrivateKey(privateKey));
  readManifest(text, keys);
  const file = path.join(path.dirname(dmg), manifestName(platform, arch));
  fs.writeFileSync(file, text);
  return file;
}
// The version inside the dmg itself: package.json may have moved on since it was built.
function versionInside(dmg) {
  const at = fs.mkdtempSync(path.join(os.tmpdir(), 'just-click-dmg-'));
  execFileSync('/usr/bin/hdiutil', ['attach', dmg, '-nobrowse', '-readonly', '-noautoopen', '-mountpoint', at], { stdio: 'ignore' });
  try { return identity(path.join(at, 'Just Click.app')).version; } finally { execFileSync('/usr/bin/hdiutil', ['detach', at], { stdio: 'ignore' }); fs.rmdirSync(at); }
}
if (require.main === module) (async () => {
  if (process.platform !== 'darwin') throw new Error('Run this on the Mac that built the dmg.');
  const dmg = path.resolve(process.argv[2] || path.join(__dirname, '..', 'dist-companion', 'Just-Click-mac-arm64.dmg'));
  if (!fs.existsSync(FILE)) throw new Error('No signing key on this Mac (' + FILE + ').');
  const version = versionInside(dmg);
  const file = await makeUpdateFile({ dmg, version, privateKey: fs.readFileSync(FILE), keys: KEYS, minSystem: config.mac.minimumSystemVersion });
  console.log('Version ' + version + '\nPut both on the release page:\n  ' + dmg + '\n  ' + file);
})().catch((e) => { console.error(e.message); process.exit(1); });
module.exports = { makeUpdateFile };
