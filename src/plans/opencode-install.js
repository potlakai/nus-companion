'use strict';
// Apple Silicon only. Pin both the upstream release ZIP and its single executable.
// Before updating the pin, run scripts/check-opencode-lock.js and scripts/check-opencode.js on the new version.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const { createHash } = require('node:crypto');
const { pipeline } = require('node:stream/promises');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');

const supported = process.platform === 'darwin' && process.arch === 'arm64';
const release = {
  version: '2.6.7',
  bytes: 113797936, unpacked: 234697600,
  archive: 'd9e33dc8611784f98bfdf290a43fa3cd08c6c3da81e241bea583fe09c728ce51',
  binary: 'c9590fb67689521185e5f7d640c34ac40a7bde4a4cd5bc11aefb5c73d78e2edc',
};

async function digest(file, signal) {
  const hash = createHash('sha256');
  await pipeline(fs.createReadStream(file), hash, { signal });
  return hash.digest('hex');
}

// Room to leave free on top of the download and the program, both there at once for a moment.
const SPARE = 200e6;

function installer(base, pin = release, request = globalThis.fetch, statfs = fsp.statfs) {
  const root = path.join(base, 'tools', 'opencode', pin.version);
  const file = path.join(root, 'opencode');
  let verified;
  async function installed(signal) {
    signal?.throwIfAborted();
    try {
      const stat = await fsp.lstat(file, { bigint: true });
      if (!stat.isFile()) return null;
      await fsp.access(file, fs.constants.X_OK);
      const stamp = [stat.ino, stat.size, stat.ctimeNs].join(':');
      if (verified !== stamp && await digest(file, signal) !== pin.binary) return null;
      verified = stamp;
      return file;
    } catch (e) {
      if (['ENOENT', 'EACCES'].includes(e.code)) return null;
      throw e;
    }
  }

  async function install(signal, report) {
    report('Checking for OpenCode…');
    if (await installed(signal)) return file;
    signal.throwIfAborted();
    await fsp.mkdir(root, { recursive: true, mode: 0o700 });
    const disk = await statfs(root).catch(() => null), free = disk ? disk.bavail * disk.bsize : Infinity;
    const need = pin.bytes + (pin.unpacked || 0) + SPARE;
    if (pin.unpacked && free < need) throw Object.assign(new Error('space'), { code: 'ENOSPC', free, need });
    const stage = await fsp.mkdtemp(path.join(root, '.setup-'));
    try {
      const zip = path.join(stage, 'release.zip');
      const cli = path.join(stage, 'opencode');
      const timeout = AbortSignal.any([signal, AbortSignal.timeout(600000)]);
      report('Downloading OpenCode…');
      const response = await request('https://github.com/anomalyco/opencode/releases/download/v' + pin.version + '/opencode-darwin-arm64.zip', { signal: timeout });
      if (!response.ok || !response.body) throw new Error('download');
      let bytes = 0, last = 0;
      const hash = createHash('sha256');
      await pipeline(response.body, async function* (chunks) {
        for await (const chunk of chunks) {
          bytes += chunk.length;
          if (bytes > pin.bytes) throw new Error('verification');
          hash.update(chunk);
          const pct = Math.floor(bytes / pin.bytes * 100);
          if (pct >= last + 5) { last = pct; report('Downloading OpenCode… ' + pct + '%'); }
          yield chunk;
        }
      }, fs.createWriteStream(zip, { flags: 'wx', mode: 0o600 }), { signal: timeout });
      if (bytes !== pin.bytes || hash.digest('hex') !== pin.archive) throw new Error('verification');
      report('Verifying OpenCode…');
      await promisify(execFile)('/usr/bin/unzip', ['-q', zip, 'opencode', '-d', stage], {
        signal, timeout: 45000, env: { PATH: '/usr/bin:/bin' }
      });
      if (await digest(cli, signal) !== pin.binary) throw new Error('verification');
      await fsp.chmod(cli, 0o700);
      signal.throwIfAborted();
      await fsp.rename(cli, file);
      return file;
    } finally {
      await fsp.rm(stage, { recursive: true, force: true });
    }
  }
  return { installed, install };
}
module.exports = { installer, supported, release };
