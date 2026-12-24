'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const version = require('../src/core/version');
const updater = require('../src/core/updater');

// Live Cloudflare server ki exact maujooda shape (2026-12-24).
const LIVE_MANIFEST = {
  product: 'S Flow Studio',
  channel: 'stable',
  version: '0.1.0',
  published: false,
  download: { url: null, fileName: null, size: null, sha512: null },
  minimumVersion: '0.1.0',
  mandatory: false,
};

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sflow-updater-'));
}

test('compareVersions: bara/chhota/barabar', () => {
  assert.equal(version.compareVersions('0.1.0', '0.1.0'), 0);
  assert.equal(version.compareVersions('0.2.0', '0.1.9'), 1);
  assert.equal(version.compareVersions('1.0.0', '0.9.9'), 1);
  assert.equal(version.compareVersions('0.1.0', '0.1.1'), -1);
  assert.equal(version.compareVersions('v1.2', '1.2.0'), 0);
  assert.equal(version.compareVersions('1.0.0', '1.0.0-beta'), 1);
  assert.throws(() => version.compareVersions('bakwas', '1.0.0'), /samajh nahi/);
});

test('live manifest shape: valid hai, download null, koi error nahi', () => {
  const { ok, errors, manifest } = version.validateManifest(LIVE_MANIFEST);
  assert.equal(ok, true, errors.join(' '));
  assert.equal(manifest.published, false);
  assert.equal(manifest.version, '0.1.0');
  assert.equal(manifest.download, null);
  assert.equal(manifest.minimumVersion, '0.1.0');
  assert.equal(manifest.mandatory, false);
});

test('live manifest: decideUpdate koi update offer nahi karta', () => {
  const decision = version.decideUpdate(LIVE_MANIFEST, '0.1.0');
  assert.equal(decision.available, false);
  assert.equal(decision.reason, 'not-published');
  assert.equal(decision.serverVersion, '0.1.0');
});

test('live manifest: checkForUpdate connected status deta hai, update nahi', async () => {
  const fetchImpl = async (url) => {
    assert.equal(url, 'https://s-flow-studio-updates.zza702334.workers.dev/stable/latest.json');
    return { ok: true, status: 200, json: async () => LIVE_MANIFEST };
  };
  const status = await updater.checkForUpdate({ fetchImpl, currentVersion: '0.1.0' });
  assert.equal(status.state, 'connected');
  assert.equal(status.connected, true);
  assert.equal(status.serverVersion, '0.1.0');
  assert.equal(status.download, null);
  assert.match(status.message, /Server se connect hai/);
  assert.match(status.message, /koi naya update published nahi/);
});

test('offline: connected=false, state offline, throw nahi hota', async () => {
  const fetchImpl = async () => { throw new Error('network down'); };
  const status = await updater.checkForUpdate({ fetchImpl });
  assert.equal(status.state, 'offline');
  assert.equal(status.connected, false);
  assert.equal(status.serverVersion, null);
});

test('backoff: 30s se dugna, zyada se zyada 30 minute', () => {
  assert.equal(updater.nextRetryDelayMs(0), 30 * 1000);
  assert.equal(updater.nextRetryDelayMs(1), 60 * 1000);
  assert.equal(updater.nextRetryDelayMs(2), 120 * 1000);
  assert.equal(updater.nextRetryDelayMs(50), 30 * 60 * 1000);
});

test('published naya version + download: update available', () => {
  const manifest = {
    ...LIVE_MANIFEST,
    version: '0.2.0',
    published: true,
    download: {
      url: 'https://example.com/S-Flow-Studio-Setup-0.2.0.exe',
      fileName: 'S-Flow-Studio-Setup-0.2.0.exe',
      size: 12345,
      sha512: 'abc',
    },
  };
  const decision = version.decideUpdate(manifest, '0.1.0');
  assert.equal(decision.available, true);
  assert.equal(decision.reason, 'update-available');
  assert.equal(decision.download.size, 12345);
});

test('published lekin purana/barabar version: up-to-date', () => {
  const manifest = {
    ...LIVE_MANIFEST,
    published: true,
    download: { url: 'https://example.com/a.exe', fileName: 'a.exe', size: 1, sha512: null },
  };
  const decision = version.decideUpdate(manifest, '0.1.0');
  assert.equal(decision.available, false);
  assert.equal(decision.reason, 'up-to-date');
});

test('published naya version lekin download null: offer nahi hoti', () => {
  const manifest = { ...LIVE_MANIFEST, version: '9.9.9', published: true };
  const decision = version.decideUpdate(manifest, '0.1.0');
  assert.equal(decision.available, false);
  assert.equal(decision.reason, 'no-download');
});

test('ghalat manifest: invalid-manifest, crash nahi', () => {
  assert.equal(version.decideUpdate('ye json nahi', '0.1.0').reason, 'invalid-manifest');
  assert.equal(version.decideUpdate(null, '0.1.0').available, false);
  assert.equal(version.validateManifest({ version: 'bakwas' }).ok, false);
});

test('sha512 verify: hex aur base64 dono chalte hain', () => {
  const data = Buffer.from('S Flow Studio installer test');
  const hex = crypto.createHash('sha512').update(data).digest('hex');
  const b64 = crypto.createHash('sha512').update(data).digest('base64');
  assert.equal(updater.sha512Matches(data, hex), true);
  assert.equal(updater.sha512Matches(data, hex.toUpperCase()), true);
  assert.equal(updater.sha512Matches(data, b64), true);
  assert.equal(updater.sha512Matches(data, 'ghalat'), false);
  assert.equal(updater.sha512Matches(Buffer.from('dusra'), hex), false);
});

test('verifyDownload: size + sha512 dono check', () => {
  const file = path.join(tmpDir(), 'setup.exe');
  const data = Buffer.from('installer-bytes');
  fs.writeFileSync(file, data);
  const sha512 = crypto.createHash('sha512').update(data).digest('base64');
  assert.equal(updater.verifyDownload(file, { size: data.length, sha512 }).ok, true);
  assert.equal(updater.verifyDownload(file, { size: 999, sha512 }).ok, false);
  assert.equal(updater.verifyDownload(file, { size: data.length, sha512: 'ghalat' }).ok, false);
  assert.equal(updater.verifyDownload(file, {}).ok, true);
});

test('downloadAndInstall: progress MB/percent, verify, silent /S launch', async () => {
  const data = Buffer.from('x'.repeat(2 * 1024 * 1024)); // 2 MB
  const sha512 = crypto.createHash('sha512').update(data).digest('base64');
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => String(data.length) },
    arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.length),
  });
  const progressEvents = [];
  const spawnCalls = [];
  const spawnImpl = (cmd, args, opts) => {
    spawnCalls.push({ cmd, args, opts });
    return { unref() {} };
  };
  const result = await updater.downloadAndInstallUpdate({
    download: {
      url: 'https://example.com/S-Flow-Studio-Setup-0.2.0.exe',
      fileName: 'S-Flow-Studio-Setup-0.2.0.exe',
      size: data.length,
      sha512,
    },
    version: '0.2.0',
    destDir: tmpDir(),
    fetchImpl,
    spawnImpl,
    onProgress: (p) => progressEvents.push(p),
  });
  assert.equal(result.state, 'installing');
  assert.ok(progressEvents.length >= 1);
  const last = progressEvents[progressEvents.length - 1];
  assert.equal(last.percent, 100);
  assert.equal(last.mbDone, 2);
  assert.equal(last.mbTotal, 2);
  assert.equal(spawnCalls.length, 1);
  assert.deepEqual(spawnCalls[0].args, ['/S']);
  assert.equal(spawnCalls[0].opts.detached, true);
  assert.ok(!JSON.stringify(spawnCalls).includes('taskkill'));
});

test('downloadAndInstall: sha512 ghalat ho to file delete, install nahi', async () => {
  const data = Buffer.from('kharab installer');
  const fetchImpl = async () => ({
    ok: true,
    status: 200,
    headers: { get: () => String(data.length) },
    arrayBuffer: async () => data.buffer.slice(data.byteOffset, data.byteOffset + data.length),
  });
  const dir = tmpDir();
  let spawned = false;
  const result = await updater.downloadAndInstallUpdate({
    download: {
      url: 'https://example.com/setup.exe',
      fileName: 'setup.exe',
      size: data.length,
      sha512: 'bilkul-ghalat-hash',
    },
    version: '0.2.0',
    destDir: dir,
    fetchImpl,
    spawnImpl: () => { spawned = true; return { unref() {} }; },
  });
  assert.equal(result.state, 'error');
  assert.equal(spawned, false);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('installerFileName: manifest fileName ko tarjeeh, warna URL/default', () => {
  assert.equal(
    updater.installerFileName('https://x.com/a.exe', '0.2.0', 'S-Flow-Studio-Setup-0.2.0.exe'),
    'S-Flow-Studio-Setup-0.2.0.exe',
  );
  assert.equal(updater.installerFileName('https://x.com/path/setup.exe', '0.2.0'), 'setup.exe');
  assert.equal(updater.installerFileName('bakwas', '0.2.0'), 'S-Flow-Studio-Setup-0.2.0.exe');
});
