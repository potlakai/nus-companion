'use strict';
// Is this update really ours, and is it for this computer? Every download is described by a small signed
// file beside it on the release page. Nothing in that file is believed before its signature is checked
// against a key that came with the app, so a changed release page cannot pass off a different download.
const crypto = require('crypto');
const fs = require('fs');

const PRODUCT = 'just-click';
const REPO = 'https://github.com/higamer312/JustDoit';
const MAX_BYTES = 2 * 1024 * 1024 * 1024;
const PLAIN = /^(\d{1,5})\.(\d{1,5})\.(\d{1,5})$/;
// Said before every signed text, so a signature made for anything else can never count as one for an update.
const PURPOSE = 'Just Click update 1\n';

const manifestName = (platform, arch) => 'Just-Click-' + (platform === 'darwin' ? 'mac' : platform) + '-' + arch + '.update.json';

// Is a newer than b? Plain x.y.z only; anything else is never newer.
function newer(a, b) {
  const x = PLAIN.exec(a), y = PLAIN.exec(b);
  if (!x || !y) return false;
  for (let i = 1; i < 4; i++) if (Number(x[i]) !== Number(y[i])) return Number(x[i]) > Number(y[i]);
  return false;
}
// macOS versions come as 13, 13.0 or 26.6.2.
function osAtLeast(have, need) {
  const h = String(have).split('.').map(Number), n = String(need).split('.').map(Number);
  for (let i = 0; i < 3; i++) if ((h[i] || 0) !== (n[i] || 0)) return (h[i] || 0) > (n[i] || 0);
  return true;
}
function signManifest(info, privateKey) {
  const text = JSON.stringify(info);
  return JSON.stringify({ update: text, signature: crypto.sign(null, Buffer.from(PURPOSE + text), privateKey).toString('base64') }) + '\n';
}
// The signed facts, or an error. keys: public keys as base64 of their SPKI form.
function readManifest(body, keys) {
  let outer;
  try { outer = JSON.parse(body); } catch (_) { throw new Error('unreadable update file'); }
  if (!outer || typeof outer.update !== 'string' || typeof outer.signature !== 'string') throw new Error('unreadable update file');
  const data = Buffer.from(PURPOSE + outer.update), signature = Buffer.from(outer.signature, 'base64');
  const good = keys.some((k) => { try { return crypto.verify(null, data, crypto.createPublicKey({ key: Buffer.from(k, 'base64'), format: 'der', type: 'spki' }), signature); } catch (_) { return false; } });
  if (!good) throw new Error('update file not signed by Just Click');
  const u = JSON.parse(outer.update);
  if (u.product !== PRODUCT || !PLAIN.test(u.version) || !/^[A-Za-z0-9][\w.-]*\.dmg$/.test(u.file) || !/^[0-9a-f]{64}$/.test(u.sha256)
    || !Number.isSafeInteger(u.size) || u.size <= 0 || u.size > MAX_BYTES || !/^\d+(\.\d+){0,2}$/.test(u.minSystem)) throw new Error('update file is missing something');
  return u;
}
function sha256File(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('error', reject).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex')));
  });
}

module.exports = { PRODUCT, REPO, manifestName, newer, osAtLeast, signManifest, readManifest, sha256File };
