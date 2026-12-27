'use strict';
/* 0.1.12 full connect: server chain naam ke saath, Dobara Try force
   asal download/install, loop guard naye version ko na roke,
   0.1.9 -> 0.1.11 -> 0.1.12 upgrade simulation, green light sirf
   pakke login par. Sab mocked — koi live video/credits nahi. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const updater = require('../src/core/updater');
const browser = require('../src/core/browser');
const chromeFlow = require('../src/core/chromeFlow');

const manifest = (version) => ({
  product: 'S Flow Studio', channel: 'stable', version, published: true,
  download: {
    url: `https://example.com/S-Flow-Studio-Setup-${version}.exe`,
    fileName: `S-Flow-Studio-Setup-${version}.exe`,
    size: 100, sha512: 'A'.repeat(86) + '==',
  },
  minimumVersion: '0.1.0', mandatory: false,
});
const okRes = (body) => ({ ok: true, status: 200, json: async () => body });

test('0.1.12: 0.1.9 par 0.1.11 update Cloudflare se, naam + connected saaf', async () => {
  const st = await updater.checkForUpdate({
    currentVersion: '0.1.9', sleepImpl: async () => {},
    fetchImpl: async (url) => {
      assert.match(url, /workers\.dev/);
      return okRes(manifest('0.1.11'));
    },
  });
  assert.equal(st.state, 'available');
  assert.equal(st.connected, true);
  assert.equal(st.sourceName, 'Cloudflare server');
  assert.match(st.message, /Server se connect hai \(Cloudflare server\)/);
  assert.ok(st.lastCheckedAt);
});

test('0.1.12 screenshot simulation: install koshish fail, app 0.1.9, guard wajah ke saath', () => {
  const now = 1_700_000_000_000;
  const attempt = updater.nextAttemptRecord({ attempt: null, version: '0.1.11', now });
  // App foran purani khuli: dobara band wala loop nahi
  const blocked = updater.decideAutoInstall({ attempt, version: '0.1.11', now: now + 60e3 });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, 'just-tried');
  assert.ok(blocked.retryInMs > 0 && blocked.retryInMs <= updater.AUTO_RETRY_MS);
  // 2 minute baad khud dobara koshish (distribution: user atka na rahe)
  assert.equal(updater.decideAutoInstall({
    attempt, version: '0.1.11', now: now + updater.AUTO_RETRY_MS + 1,
  }).reason, 'auto-retry');
  // Dobara Try (force) har halat mein foran
  assert.equal(updater.decideAutoInstall({
    attempt, version: '0.1.11', now: now + 1000, force: true,
  }).allowed, true);
  // 3 nakam koshishon ke baad guard, lekin force phir bhi
  const tired = { ...attempt, count: 3 };
  assert.equal(updater.decideAutoInstall({
    attempt: tired, version: '0.1.11', now: now + 600e3, // 0.1.20: guard 30 minute
  }).allowed, false);
  assert.equal(updater.decideAutoInstall({
    attempt: tired, version: '0.1.11', now: now + 86400e3, force: true,
  }).allowed, true);
});

test('0.1.12: guard naye version ko kabhi na roke — 0.1.11 fail ke baad 0.1.12 khud try', async () => {
  const attempt = { version: '0.1.11', at: Date.now(), count: 3 };
  assert.equal(updater.decideAutoInstall({ attempt, version: '0.1.12' }).allowed, true);
  assert.equal(updater.decideAutoInstall({ attempt, version: '0.1.12' }).reason, 'new-version');
  const st = await updater.checkForUpdate({
    currentVersion: '0.1.9', sleepImpl: async () => {},
    fetchImpl: async () => okRes(manifest('0.1.12')),
  });
  assert.equal(st.state, 'available');
  assert.equal(st.version, '0.1.12');
});

test('0.1.12: Dobara Try force asal download+verify+installer helper chalata hai', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sflow0112-'));
  const buf = Buffer.alloc(100, 9);
  const sha = crypto.createHash('sha512').update(buf).digest('base64');
  let spawned = null;
  const st = await updater.downloadAndInstallUpdate({
    download: { url: 'https://example.com/a.exe', fileName: 'a.exe', size: 100, sha512: sha },
    version: '0.1.12', destDir: dir, platform: 'win32', pid: 4242,
    appExePath: 'C:\\S Flow Studio\\S Flow Studio.exe',
    sleepImpl: async () => {},
    fetchImpl: async () => ({
      ok: true, status: 200,
      headers: { get: () => '100' },
      arrayBuffer: async () => buf,
    }),
    spawnImpl: (cmd, args) => { spawned = { cmd, args }; return { unref() {} }; },
  });
  assert.equal(st.state, 'installing');
  assert.equal(spawned.cmd, 'powershell.exe');
  const script = spawned.args.join(' ');
  assert.match(script, /WriteLog 'waiting-app-close'/);
  assert.match(script, /installer-finished/);
  assert.match(script, /update-install-result\.json/);
  assert.match(script, /WaitForExit\(600000\)/);
  assert.ok(!/taskkill/i.test(script));
});

test('0.1.12: helper log se asal nakami wajah', () => {
  assert.match(updater.describeInstallFailure(
    updater.parseInstallLog('{"stage":"installer-finished","installerExitCode":2}')),
  /Installer fail ho gaya \(exit code 2\)/);
  assert.match(updater.describeInstallFailure(
    { stage: 'app-still-running', installerExitCode: 2 }), /band nahi hui/);
  assert.match(updater.describeInstallFailure(null), /record nahi mila/);
  assert.equal(updater.parseInstallLog('kharab'), null);
});

test('0.1.12: main — force queue, blocked par connected, log wajah, probe', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.match(main, /pendingForceUpdate = true/);
  assert.match(main, /runUpdateCheck\(\{ force: true \}\)/);
  assert.match(main, /state: 'update-blocked',\s*\n\s*connected: true/);
  assert.match(main, /describeInstallFailure\(log\)/);
  assert.match(main, /probeAccountConnection/);
  assert.match(main, /connectedCount/);
  const renderer = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
  assert.match(renderer, /update-blocked'\) \? 'Dobara Try Karo'/);
  assert.match(renderer, /conn\.connected \? 'light-active'/);
});

test('0.1.12: green light sach — cookie file pakka connect nahi', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sflow-login-'));
  fs.mkdirSync(path.join(dir, 'Default', 'Network'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'Default', 'Network', 'Cookies'), Buffer.alloc(500));
  assert.deepEqual(browser.loginEvidence(dir), { saved: true, strength: 'cookie-file' });
  fs.writeFileSync(path.join(dir, 'Default', 'Preferences'),
    JSON.stringify({ account_info: [{ email: 'x@example.com' }] }));
  assert.equal(browser.loginEvidence(dir).strength, 'chrome-account');
  assert.equal(browser.loginEvidence(path.join(dir, 'nope')).strength, 'none');
});

test('0.1.12: Flow page se pakka connect / login baqi', () => {
  assert.equal(chromeFlow.classifyFlowPage({
    url: 'https://flow.google.com/', text: 'Projects New project',
  }).connected, true);
  assert.equal(chromeFlow.classifyFlowPage({
    url: 'https://accounts.google.com/signin', text: 'Email or phone',
  }).state, 'login-baqi');
  assert.equal(chromeFlow.classifyFlowPage({
    url: 'https://flow.google.com/', text: 'Sign in',
  }).connected, false);
});

test('0.1.12: Chrome band ho to probe jhooti green nahi deta', async () => {
  const probe = await chromeFlow.probeAccountConnection({
    accountId: 'acc-test',
    fetchImpl: async () => { throw new Error('ECONNREFUSED'); },
  });
  assert.equal(probe.connected, false);
  assert.equal(probe.state, 'chrome-band');
});
