'use strict';
/* 0.1.18: Zafar PC 0.1.16 -> 0.1.17 attempt, screen par
   'record nahi mila (helper shayad chala hi nahi)'.
   PAKKI KHAMI: PowerShell 5.1 Set-Content -Encoding UTF8 BOM
   likhta hai; Node JSON.parse BOM par throw; parseInstallLog null.
   Fix: bina BOM likho, BOM wala purana log bhi parho, helper
   chalne ki tasdeeq app band honay se pehle, installer khud
   result json likhe. Mocked hai — asal PC pass nahi. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const updater = require('../src/core/updater');

test('0.1.18: BOM wala purana helper log parha jata hai', () => {
  const bomLog = '\uFEFF{"stage":"installer-finished","installerExitCode":2,"relaunchedExe":null}';
  const log = updater.parseInstallLog(bomLog);
  assert.equal(log.stage, 'installer-finished');
  assert.match(updater.describeInstallFailure(log), /exit code 2/);
});

test('0.1.18: helper log bina BOM likhta hai', () => {
  const args = updater.buildInstallHelperArgs(
    'C:\\u\\S-Flow-Studio-Setup-0.1.18.exe', 123,
    'D:\\S Flow Studio\\S Flow Studio.exe',
    'C:\\u\\update-install-result.json');
  const script = args.join(' ');
  assert.match(script, /UTF8Encoding\]::new\(\$false\)/);
  assert.doesNotMatch(script, /Set-Content.*Encoding UTF8/);
  assert.ok(!/taskkill/i.test(script));
});

test('0.1.18: helper foran mar jaye to installing nahi, app band nahi hogi', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sflow0118-'));
  const buf = Buffer.alloc(100, 3);
  const sha = crypto.createHash('sha512').update(buf).digest('base64');
  const { EventEmitter } = require('events');
  const st = await updater.downloadAndInstallUpdate({
    download: { url: 'https://example.com/a.exe', fileName: 'a.exe', size: 100, sha512: sha },
    version: '0.1.18', destDir: dir, platform: 'win32', pid: 4242,
    appExePath: 'C:\\S Flow Studio\\S Flow Studio.exe',
    sleepImpl: () => new Promise((r) => setTimeout(r, 1)),
    fetchImpl: async () => ({
      ok: true, status: 200, headers: { get: () => '100' },
      arrayBuffer: async () => buf,
    }),
    spawnImpl: () => {
      const c = new EventEmitter(); c.unref = () => {};
      setImmediate(() => c.emit('exit', 1));
      return c;
    },
  });
  assert.equal(st.state, 'error');
  assert.match(st.message, /helper/);
});

test('0.1.18: helper log likhe to installing, purana log pehle saaf', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sflow0118b-'));
  const logPath = path.join(dir, 'update-install-result.json');
  fs.writeFileSync(logPath, '\uFEFF{"stage":"relaunched","installerExitCode":0}');
  const buf = Buffer.alloc(100, 4);
  const sha = crypto.createHash('sha512').update(buf).digest('base64');
  const { EventEmitter } = require('events');
  const st = await updater.downloadAndInstallUpdate({
    download: { url: 'https://example.com/a.exe', fileName: 'a.exe', size: 100, sha512: sha },
    version: '0.1.18', destDir: dir, platform: 'win32', pid: 4242,
    appExePath: 'C:\\S Flow Studio\\S Flow Studio.exe',
    sleepImpl: async () => {},
    fetchImpl: async () => ({
      ok: true, status: 200, headers: { get: () => '100' },
      arrayBuffer: async () => buf,
    }),
    spawnImpl: () => {
      const c = new EventEmitter(); c.unref = () => {};
      // Asal helper ki tarah foran waiting log (bina BOM)
      fs.writeFileSync(logPath, '{"stage":"waiting-app-close","installerExitCode":null}');
      return c;
    },
  });
  assert.equal(st.state, 'installing');
  assert.equal(updater.parseInstallLog(fs.readFileSync(logPath, 'utf8')).stage,
    'waiting-app-close');
});

test('0.1.18: installer khud result json likhta hai, version 0.1.18', () => {
  const nsh = fs.readFileSync(path.join(__dirname, '..', 'build', 'installer.nsh'), 'utf8');
  assert.match(nsh, /sflowResultJson "installer-finished" 0/);
  assert.match(nsh, /sflowResultJson "installer-failed" 2/);
  assert.match(nsh, /update-install-result\.json/);
  assert.match(nsh, /-0\.1\.18/);
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(pkg.version, '0.1.18');
});
