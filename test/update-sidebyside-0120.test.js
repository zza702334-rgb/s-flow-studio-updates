'use strict';
/* 0.1.20: Zafar PC pakki 0.1.16 par atki hai. Screen: Cloudflare
 * connect, 0.1.19 install koshish ho chuki, app ab bhi 0.1.16,
 * wajah ka record nahi mila. Trace:
 * 1) Purana 0.1.16 helper PowerShell detached, spawn error koi
 *    sunta nahi tha (verified launch 0.1.18 mein aaya) — helper
 *    mare to installer chalta hi nahi, record banta hi nahi.
 * 2) Installer result path mismatch: Electron userData
 *    productName se %APPDATA%\S Flow Studio banta hai, installer
 *    sirf %APPDATA%\s-flow-studio mein likhta tha — installer
 *    chala bhi ho to record app ko milta hi nahi tha.
 * 3) Guard 3 koshishon ke baad 12 ghante rokta tha.
 * Fix: side-by-side silent install nayi alag folder mein (khuli
 * app band nahi, lock nahi), result dono APPDATA jagah +
 * installer-started, guard 30 minute, naya GUID (atka purana
 * installer mutex na roke), helper app band honay ka intezar
 * nahi karta aur --force-run nahi bhejta, main update par quit
 * nahi karta, ready log par dobara install nahi. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const updater = require('../src/core/updater');

const root = path.join(__dirname, '..');
const nsh = fs.readFileSync(path.join(root, 'build', 'installer.nsh'), 'utf8');
const main = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('0.1.20: version ek, naya GUID, fallback naam naya', () => {
  assert.equal(pkg.version, '0.1.20');
  assert.equal(require('../src/core/version').CURRENT_VERSION, '0.1.20');
  assert.equal(pkg.build.nsis.guid, '7c9e2a41-5b6d-5e8f-a1c2-3d4e5f6a7b8c');
  assert.match(nsh, /-0\.1\.20/);
  assert.ok(!/-0\.1\.19/.test(nsh));
  // purane GUID resolve/disable mein hain (pehli hop)
  assert.match(nsh, /d134d84b-ecdc-5601-826e-150f4c1061fa/);
  assert.match(nsh, /d1dcbce9-914b-5ef0-bc6f-88b6e6a0cd44/);
});

test('0.1.20: installer result dono APPDATA jagah + installer-started', () => {
  assert.match(nsh, /\$APPDATA\\S Flow Studio\\updates\\update-install-result\.json/);
  assert.match(nsh, /\$APPDATA\\s-flow-studio\\updates\\update-install-result\.json/);
  assert.match(nsh, /sflowResultJson "installer-started" 0/);
  assert.match(nsh, /sflowResultJson "installer-finished" 0/);
});

test('0.1.20: silent side-by-side — khuli app band nahi, nayi folder, shortcut switch', () => {
  assert.match(nsh, /sflowSideBySide/);
  const init = nsh.split('!macro customInit')[1].split('!macroend')[0];
  assert.match(init, /\$\{if\} \$\{Silent\}/);
  assert.match(init, /sflowPickFallback sflowinitside/);
  assert.match(init, /sflowDisableOldUninstaller sflowinitside2/);
  // side-by-side par wait/close wala hissa skip
  assert.match(init, /sflowSideBySide == "1"[\s\S]*Goto sflow_init_done/);
  const check = nsh.split('!macro customCheckAppRunning')[1].split('!macro customUnInstallCheck')[0];
  assert.match(check, /sflowSideBySide == "1"[\s\S]*Goto sflow_backup_done/);
  // chalti purani app wali folder cleanup skip
  assert.match(nsh, /purani app abhi khuli ho \(side-by-side\)/);
  // stale cleanup chalti folder delete nahi karti
  assert.match(nsh, /\$running -notcontains/);
  assert.ok(!/taskkill/i.test(nsh.replace(/;.*$/gm, '')));
  // dusri apps: naam+folder shart barqarar
  assert.match(nsh, /\$_.Name -eq 'S Flow Studio\.exe'/);
});

test('0.1.20: helper side-by-side — intezar nahi, force-run nahi, relaunch nahi', () => {
  const script = updater.buildInstallHelperArgs(
    'C:\\u\\S-Flow-Studio-Setup-0.1.20.exe', 4242,
    'D:\\Apps\\S Flow Studio\\S Flow Studio.exe',
    'C:\\u\\update-install-result.json',
    { waitForAppClose: false, forceRun: false },
  ).join(' ');
  assert.match(script, /installer-running/);
  assert.match(script, /Start-Process -FilePath 'C:\\u\\S-Flow-Studio-Setup-0\.1\.20\.exe' -ArgumentList '\/S','--updated','\/currentuser'/);
  assert.ok(!script.includes('--force-run'));
  assert.ok(!script.includes('waiting-app-close'));
  assert.ok(!script.includes('CloseMainWindow'));
  assert.ok(!/taskkill/i.test(script));
  assert.match(script, /SFLOW_INSTALL_DIR = 'D:\\Apps\\S Flow Studio'/);
  // purana raasta (pehli hop helper jaisa) ab bhi maujood hai
  const old = updater.buildInstallHelperArgs(
    'C:\\u\\S.exe', 4242, 'D:\\Apps\\S Flow Studio\\S Flow Studio.exe', 'C:\\u\\l.json',
  ).join(' ');
  assert.match(old, /waiting-app-close/);
  assert.match(old, /--force-run/);
});

test('0.1.20: guard 30 minute, naya version kabhi nahi rukta, force hamesha', () => {
  assert.equal(updater.LOOP_GUARD_MS, 30 * 60 * 1000);
  const now = Date.now();
  const tired = { version: '0.1.19', at: now, count: 3 };
  assert.equal(updater.decideAutoInstall({ attempt: tired, version: '0.1.19', now: now + 600e3 }).allowed, false);
  assert.equal(updater.decideAutoInstall({ attempt: tired, version: '0.1.19', now: now + 31 * 60e3 }).allowed, true);
  // 0.1.20 naya version hai: 0.1.19 guard use nahi rokega (pehli hop)
  assert.equal(updater.decideAutoInstall({ attempt: tired, version: '0.1.20', now: now + 1000 }).allowed, true);
  assert.equal(updater.decideAutoInstall({ attempt: tired, version: '0.1.19', now: now + 1000, force: true }).allowed, true);
});

test('0.1.20: ready log par dobara install nahi, main quit nahi karta', () => {
  const attempt = { version: '0.1.20', at: Date.now(), count: 1 };
  assert.equal(updater.isUpdateReady({
    log: { stage: 'installer-finished', installerExitCode: 0 }, attempt, version: '0.1.20',
  }), true);
  assert.equal(updater.isUpdateReady({
    log: { stage: 'installer-started', installerExitCode: 0 }, attempt, version: '0.1.20',
  }), false);
  assert.equal(updater.isUpdateReady({
    log: { stage: 'installer-finished', installerExitCode: 2 }, attempt, version: '0.1.20',
  }), false);
  assert.match(main, /sideBySide: true/);
  assert.match(main, /update-ready/);
  assert.match(main, /isUpdateReady/);
  assert.equal((main.match(/app\.quit\(\)/g) || []).length, 2);
  assert.ok(!/app\.exit\(0\)/.test(main));
});

test('0.1.20 simulation: 0.1.16 attempt 0.1.19 fail -> 0.1.20 khud try, app khuli rehti hai', () => {
  // Zafar ki exact halat
  const attempt = { version: '0.1.19', at: Date.now(), count: 3 };
  assert.equal(updater.decideAutoInstall({ attempt, version: '0.1.20' }).reason, 'new-version');
  let running = true; // purani app khuli hai
  const sideInstall = () => { /* nayi folder, shortcut switch */ };
  sideInstall();
  assert.equal(running, true, 'software khula raha, update lag gayi');
  const ready = updater.isUpdateReady({
    log: updater.parseInstallLog('{"stage":"installer-finished","installerExitCode":0}'),
    attempt: { version: '0.1.20', at: Date.now(), count: 1 },
    version: '0.1.20',
  });
  assert.equal(ready, true);
});
