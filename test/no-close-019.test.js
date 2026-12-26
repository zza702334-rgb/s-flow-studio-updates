'use strict';
/* 0.1.9 simulation: har halat mein app band NA ho.
   Server band / slow / galat jawab / download fail / install fail —
   status mein wajah, state kabhi 'installing' nahi (quit sirf wahan).
   Ek server na mile to GitHub fallback se update mile. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const updater = require('../src/core/updater');
const version = require('../src/core/version');

const GOOD = {
  product: 'S Flow Studio', channel: 'stable', version: '0.1.9', published: true,
  download: { url: 'https://example.com/a.exe', fileName: 'a.exe', size: 10, sha512: 'A'.repeat(86) + '==' },
  minimumVersion: '0.1.0', mandatory: false,
};
const okRes = (body) => ({ ok: true, status: 200, json: async () => body });

test('0.1.9: teeno server band — offline, wajah, band nahi', async () => {
  let calls = 0;
  const fetchImpl = async () => { calls += 1; const e = new Error('ENOTFOUND'); e.code = 'ENOTFOUND'; throw e; };
  const st = await updater.checkForUpdate({ fetchImpl, sleepImpl: async () => {} });
  assert.equal(calls, 3);
  assert.equal(st.state, 'offline'); assert.equal(st.connected, false);
  assert.match(st.message, /App band nahi hogi/);
});

test('0.1.9: pehla server band, GitHub fallback se update mil gaya', async () => {
  const fetchImpl = async (url) => {
    if (url.includes('workers.dev')) throw new Error('fetch failed');
    return okRes(GOOD);
  };
  const st = await updater.checkForUpdate({ fetchImpl, currentVersion: '0.1.8', sleepImpl: async () => {} });
  assert.equal(st.state, 'available'); assert.equal(st.sourceIndex, 1);
  assert.match(st.message, /dusre server GitHub server se connect/);
  assert.equal(st.sourceName, 'GitHub server');
});

test('0.1.9: server slow (jawab hi nahi) — timeout, phir fallback', async () => {
  const fetchImpl = (url, opts) => new Promise((resolve, reject) => {
    if (url.includes('workers.dev')) {
      opts.signal.addEventListener('abort', () => reject(new Error('aborted')));
    } else resolve(okRes(GOOD));
  });
  const st = await updater.checkForUpdate({
    fetchImpl, currentVersion: '0.1.8', timeoutMs: 50, sleepImpl: async () => {},
  });
  assert.equal(st.state, 'available'); assert.equal(st.sourceIndex, 1);
});

test('0.1.9: galat jawab (500, kharab manifest) — agla server, band nahi', async () => {
  let n = 0;
  const fetchImpl = async () => {
    n += 1;
    if (n === 1) return { ok: false, status: 500, json: async () => ({}) };
    if (n === 2) return okRes({ version: 'kharab' });
    return okRes(GOOD);
  };
  const st = await updater.checkForUpdate({ fetchImpl, currentVersion: '0.1.8', sleepImpl: async () => {} });
  assert.equal(st.state, 'available'); assert.equal(st.sourceIndex, 2);
});

test('0.1.9: saare jawab galat — offline wajah ke saath, band nahi', async () => {
  const st = await updater.checkForUpdate({
    fetchImpl: async () => okRes({ nope: true }), sleepImpl: async () => {},
  });
  assert.equal(st.state, 'offline'); assert.match(st.message, /App band nahi hogi/);
});

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'sflow019-')); }

test('0.1.9: download fail — error wajah, installing nahi (app band nahi)', async () => {
  const buf = Buffer.alloc(100, 7);
  const sha = crypto.createHash('sha512').update(buf).digest('base64');
  const st = await updater.downloadAndInstallUpdate({
    download: { url: 'https://example.com/a.exe', fileName: 'a.exe', size: 100, sha512: sha },
    version: '0.1.9', destDir: tmpDir(), maxAttempts: 1, retryDelayMs: 1,
    sleepImpl: async () => {},
    fetchImpl: async () => { throw new Error('socket hang up'); },
    spawnImpl: () => { throw new Error('spawn nahi hona chahiye tha'); },
  });
  assert.equal(st.state, 'error'); assert.match(st.message, /download pura nahi/);
});

test('0.1.9: verify fail (kharab file) — install nahi, band nahi', async () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'a.exe'), Buffer.alloc(100, 1));
  const sha = crypto.createHash('sha512').update(Buffer.alloc(100, 2)).digest('base64');
  const st = await updater.downloadAndInstallUpdate({
    download: { url: 'https://example.com/a.exe', fileName: 'a.exe', size: 100, sha512: sha },
    version: '0.1.9', destDir: dir, sleepImpl: async () => {},
    fetchImpl: async () => { throw new Error('download nahi hona chahiye tha'); },
    spawnImpl: () => { throw new Error('spawn nahi hona chahiye tha'); },
  });
  assert.equal(st.state, 'error');
});

test('0.1.9: installer launch fail — error wajah, band nahi', async () => {
  const dir = tmpDir();
  const buf = Buffer.alloc(100, 3);
  fs.writeFileSync(path.join(dir, 'a.exe'), buf);
  const sha = crypto.createHash('sha512').update(buf).digest('base64');
  const st = await updater.downloadAndInstallUpdate({
    download: { url: 'https://example.com/a.exe', fileName: 'a.exe', size: 100, sha512: sha },
    version: '0.1.9', destDir: dir, sleepImpl: async () => {},
    fetchImpl: async () => { throw new Error('download nahi hona chahiye tha'); },
    spawnImpl: () => { throw new Error('EPERM launch'); },
  });
  assert.equal(st.state, 'error'); assert.match(st.message, /installer chalna shuru nahi/);
});

test('0.1.9: install kamyab — helper wait karke app wapas kholta hai, loop guard', async () => {
  const dir = tmpDir();
  const buf = Buffer.alloc(100, 4);
  fs.writeFileSync(path.join(dir, 'a.exe'), buf);
  const sha = crypto.createHash('sha512').update(buf).digest('base64');
  let spawned = null;
  const st = await updater.downloadAndInstallUpdate({
    download: { url: 'https://example.com/a.exe', fileName: 'a.exe', size: 100, sha512: sha },
    version: '0.1.9', destDir: dir, platform: 'win32', pid: 4242,
    appExePath: 'C:\\S Flow Studio\\S Flow Studio.exe', sleepImpl: async () => {},
    fetchImpl: async () => { throw new Error('download nahi hona chahiye tha'); },
    spawnImpl: (cmd, args) => { spawned = { cmd, args }; return { unref() {} }; },
  });
  assert.equal(st.state, 'installing');
  assert.match(spawned.args.join(' '), /WaitForExit\(600000\)/);
  assert.match(spawned.args.join(' '), /Start-Process -FilePath \$exe/);
  const attempt = updater.nextAttemptRecord({ attempt: null, version: '0.1.9', now: 1000 });
  assert.equal(updater.decideAutoInstall({ attempt, version: '0.1.9', now: 2000 }).allowed, false);
});

test('0.1.9: code audit — quit sirf installing par ek dafa, renderer mein quit nahi', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  const renderer = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
  assert.equal((main.match(/app\.quit\(\)/g) || []).length, 3,
    'quit: installing / single-instance / window-all-closed (0.1.19: --updated par quit nahi)');
  assert.match(main, /updateQuitScheduled/);
  assert.match(main, /render-process-gone/);
  assert.match(main, /isDestroyed\(\)\) createWindow/);
  assert.doesNotMatch(renderer, /app\.quit|process\.exit/);
  assert.equal(version.UPDATE_MANIFEST_URLS.length, 3);
  assert.match(version.UPDATE_MANIFEST_FALLBACK_URLS[0], /raw\.githubusercontent\.com/);
});
