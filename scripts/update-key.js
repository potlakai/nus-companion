// Makes the key that signs updates, once, on the Mac that builds Just Click. The private half stays in
// ~/.just-click and is readable only by you. The public half is printed and goes in src/update/key.js.
// Keep a backup of the private file: without it, nobody who has the app can be sent another update.
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const FILE = path.join(os.homedir(), '.just-click', 'update-key.pem');
const publicOf = (key) => crypto.createPublicKey(key).export({ type: 'spki', format: 'der' }).toString('base64');

if (require.main === module) {
  if (!fs.existsSync(FILE)) {
    fs.mkdirSync(path.dirname(FILE), { recursive: true, mode: 0o700 });
    const { privateKey } = crypto.generateKeyPairSync('ed25519');
    // wx: an existing key is never written over.
    fs.writeFileSync(FILE, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600, flag: 'wx' });
    console.log('Made a new key in ' + FILE);
  } else console.log('Using the key already in ' + FILE);
  console.log('Public half, for src/update/key.js:\n' + publicOf(fs.readFileSync(FILE)));
}
module.exports = { FILE, publicOf };
