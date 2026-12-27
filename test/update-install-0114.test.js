/* 0.1.14: Zafar PC 0.1.11 par atka, 0.1.12/0.1.13 install koshish
   fail, loop guard. Poori chain fix: one-click per-user installer
   (UAC/elevation raasta band), silent preflight Quit nahi, purani
   copies/installers saaf, helper timeout + shortcut tartib, guard
   12 ghante baad khud khule. Mocked simulation hai; asal Windows
   install Zafar ke PC par hi pakka hoga. */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const updater = require('../src/core/updater');

const root = path.join(__dirname, '..');
const nsh = fs.readFileSync(path.join(root, 'build', 'installer.nsh'), 'utf8');
const nshCode = nsh.replace(/;.*$/gm, '');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('0.1.14: one-click per-user installer, elevation/UAC raasta band', () => {
  assert.equal(pkg.version, '0.1.20');
  assert.equal(pkg.build.nsis.oneClick, true);
  assert.equal(pkg.build.nsis.allowElevation, false);
  assert.equal(pkg.build.nsis.perMachine, false);
  assert.equal(pkg.build.nsis.allowToChangeInstallationDirectory, false);
  assert.equal(pkg.build.nsis.deleteAppDataOnUninstall, false);
});

test('0.1.14: silent preflight kabhi Quit nahi, wajah ke saath aage badhta hai', () => {
  const preflight = nsh.split('!macro sflowPreflight')[1].split('!macro sflowDeleteBackup')[0];
  // Teenon nakami (disk/temp jagah/temp test) silent mein aage badhti hain
  assert.equal((preflight.match(/\$\{if\} \$\{Silent\}/g) || []).length, 3);
  assert.match(preflight, /silent update rukegi nahi/);
  // Quit sirf ghair-silent MessageBox ke baad (3 jagah)
  assert.equal((preflight.match(/^\s+Quit$/gm) || []).length, 3);
  assert.ok(!/taskkill/i.test(nshCode));
});

test('0.1.14: purani nakam copies saaf, maujooda install/accounts mehfooz', () => {
  assert.match(nsh, /!macro sflowCleanupStaleCopies/);
  assert.ok(nsh.includes(String.raw`S Flow Studio(\.sflow-old.*|-0\.1\.\d+.*)`));
  assert.ok(nsh.includes('$$_.FullName -ne $$old'));
  assert.match(nsh, /FileExists.*S Flow Studio\.exe/);
  // userData/accounts ko haath nahi
  assert.ok(!/RMDir.*APPDATA|APPDATA.*RMDir/i.test(nshCode));
});

test('0.1.14: fallback naam naya, relaunch se pehle purani app band', () => {
  assert.match(nsh, /-0\.1\.20/);
  assert.ok(!/-0\.1\.14/.test(nsh));
  const customInstall = nsh.split('!macro customInstall')[1].split('!macroend')[0];
  const closeAt = customInstall.indexOf('sflowinstallrelaunch');
  // 0.1.19: installer khud foran nahi kholta (template doStartApp ek
  // hi relaunch karta hai); delayed checker band ke baad aata hai.
  const launchAt = customInstall.indexOf('SFLOW_NEW_EXE');
  assert.ok(closeAt > 0 && launchAt > closeAt, 'band pehle, checker baad mein');
  assert.ok(!customInstall.replace(/;.*$/gm, '').includes('ExecShellAsUser'), 'dohri relaunch nahi');
  assert.match(customInstall, /PROGRAMFILES64/);
  assert.match(customInstall, /sflowGuardOldDir sflowinstallg/);
});

test('0.1.14: helper — app atke to sirf wahi PID, installer timeout, shortcut pehle', () => {
  const script = updater.buildInstallHelperArgs(
    'C:\\Users\\Zafar\\AppData\\Roaming\\s-flow-studio\\updates\\S-Flow-Studio-Setup-0.1.14.exe',
    4242,
    'C:\\Users\\Zafar\\AppData\\Local\\Programs\\S Flow Studio\\S Flow Studio.exe',
    'C:\\Users\\Zafar\\AppData\\Roaming\\s-flow-studio\\updates\\update-install-result.json',
  ).join(' ');
  assert.ok(!/taskkill/i.test(script));
  assert.match(script, /Stop-Process -Id 4242 -Force/);
  assert.match(script, /WaitForExit\(600000\)/);
  assert.match(script, /installer-timeout/);
  assert.match(script, /Stop-Process -Id \$inst\.Id -Force/);
  assert.match(script, /'\/S','--updated','--force-run','\/currentuser'/);
  // Shortcut path asal backslash ke saath (pehle gayab ho jate thay)
  assert.match(script, /\$env:USERPROFILE\\Desktop\\S Flow Studio\.lnk/);
  assert.match(script, /\$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\\S Flow Studio\.lnk/);
  // Tartib: shortcut target pehle, purani exe baad mein
  assert.ok(script.indexOf('CreateShortcut') < script.indexOf("$cands += 'C:\\Users"));
  assert.match(updater.describeInstallFailure(
    { stage: 'installer-timeout', installerExitCode: 3 }), /10 minute atak/);
});

test('0.1.14: purane installers saaf, maujooda wala mehfooz', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sflow0114-'));
  fs.writeFileSync(path.join(dir, 'S-Flow-Studio-Setup-0.1.12.exe'), 'x');
  fs.writeFileSync(path.join(dir, 'S-Flow-Studio-Setup-0.1.13.exe'), 'x');
  fs.writeFileSync(path.join(dir, 'S-Flow-Studio-Setup-0.1.14.exe'), 'x');
  fs.writeFileSync(path.join(dir, 'accounts.json'), '{}');
  const removed = updater.cleanupOldInstallers(
    dir, path.join(dir, 'S-Flow-Studio-Setup-0.1.14.exe'));
  assert.equal(removed, 2);
  assert.ok(fs.existsSync(path.join(dir, 'S-Flow-Studio-Setup-0.1.14.exe')));
  assert.ok(fs.existsSync(path.join(dir, 'accounts.json')));
});

test('0.1.14 upgrade path: 0.1.11, attempt 0.1.13 fail, 0.1.14 khud try + install', async () => {
  const now = Date.now();
  // Zafar ki halat: 0.1.13 koshish ho chuki, app 0.1.11 par hai
  const attempt = { version: '0.1.13', at: now - 3600e3, count: 1 };
  assert.equal(updater.decideAutoInstall({ attempt, version: '0.1.13', now }).allowed, true);
  assert.equal(updater.decideAutoInstall({ attempt, version: '0.1.14', now }).allowed, true);
  assert.equal(updater.decideAutoInstall({ attempt, version: '0.1.14', now }).reason, 'new-version');
  // Wahi version 3 koshishon ke baad 30 minute guard, phir khud khule
  const tired = { version: '0.1.14', at: now, count: 3 };
  assert.equal(updater.decideAutoInstall({ attempt: tired, version: '0.1.14', now: now + 600e3 }).allowed, false);
  assert.equal(updater.decideAutoInstall({
    attempt: tired, version: '0.1.14', now: now + updater.LOOP_GUARD_MS + 1,
  }).allowed, true);
  assert.equal(updater.decideAutoInstall({
    attempt: tired, version: '0.1.14', now: now + 1000, force: true,
  }).allowed, true);

  // Download -> verify -> helper (mocked spawn, asal credits/install nahi)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sflow0114up-'));
  fs.writeFileSync(path.join(dir, 'S-Flow-Studio-Setup-0.1.13.exe'), 'purana');
  const buf = Buffer.alloc(200, 7);
  const sha = crypto.createHash('sha512').update(buf).digest('base64');
  let spawned = null;
  const st = await updater.downloadAndInstallUpdate({
    download: {
      url: 'https://example.com/S-Flow-Studio-Setup-0.1.14.exe',
      fileName: 'S-Flow-Studio-Setup-0.1.14.exe', size: 200, sha512: sha,
    },
    version: '0.1.14', destDir: dir, platform: 'win32', pid: 4242,
    appExePath: 'C:\\Users\\Zafar\\AppData\\Local\\Programs\\S Flow Studio\\S Flow Studio.exe',
    sleepImpl: async () => {},
    fetchImpl: async () => ({
      ok: true, status: 200,
      headers: { get: () => '200' },
      arrayBuffer: async () => buf,
    }),
    spawnImpl: (cmd, args) => { spawned = { cmd, args }; return { unref() {} }; },
  });
  assert.equal(st.state, 'installing');
  assert.equal(spawned.cmd, 'powershell.exe');
  assert.match(spawned.args.join(' '), /Setup-0\.1\.14\.exe/);
  assert.ok(!fs.existsSync(path.join(dir, 'S-Flow-Studio-Setup-0.1.13.exe')),
    'purana installer saaf ho gaya');
});

test('0.1.14/0.1.19/0.1.20: main — update par quit/exit nahi, --updated par quit nahi', () => {
  const main = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
  assert.ok(!/app\.exit\(0\)/.test(main), '0.1.20 side-by-side: zabardasti exit nahi');
  assert.match(main, /sideBySide: true/);
  assert.match(main, /second-instance', \(_event, argv\)/);
  // 0.1.19: --updated dusri launch chalti (nayi) app ko band nahi karti
  const second = main.split("app.on('second-instance'")[1].split('app.whenReady')[0];
  assert.ok(!/app\.quit|app\.exit/.test(second), 'second-instance mein quit nahi');
});
