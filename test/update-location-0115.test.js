/* 0.1.15: Zafar dusri disk mein install karta hai, C default nahi.
   App 0.1.11, server 0.1.14 attempt record, app ab bhi 0.1.11.
   Forensic: purani assisted install all-users (HKLM) + dusri disk
   ho to oneClick installer sirf HKCU dekh kar C: par lag jata tha,
   purana dusri disk se khulta rehta tha. Fix: installer env/HKCU/
   HKLM teeno se purani jagah dhoondh kar wahin lagta hai, helper
   asal jagah bhejta hai aur sab se naya version kholta hai.
   Mocked simulation hai; asal Windows install PC par hi pakka. */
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
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('0.1.15: version har jagah ek', () => {
  assert.equal(pkg.version, '0.1.18');
  assert.equal(require('../src/core/version').CURRENT_VERSION, '0.1.18');
});

test('0.1.15: helper asal install jagah (dusri disk, spaces) env se bhejta hai', () => {
  assert.equal(
    updater.installDirForExe('D:\\My Apps\\S Flow Studio\\S Flow Studio.exe'),
    'D:\\My Apps\\S Flow Studio');
  assert.equal(updater.installDirForExe('E:\\SFlow\\S Flow Studio.exe'), 'E:\\SFlow');
  assert.equal(updater.installDirForExe(''), '');
  const script = updater.buildInstallHelperArgs(
    'C:\\Users\\Zafar\\AppData\\Roaming\\s-flow-studio\\updates\\S-Flow-Studio-Setup-0.1.15.exe',
    4242,
    'D:\\My Apps\\S Flow Studio\\S Flow Studio.exe',
    'C:\\Users\\Zafar\\AppData\\Roaming\\s-flow-studio\\updates\\update-install-result.json',
  ).join(' ');
  assert.match(script, /\$env:SFLOW_INSTALL_DIR = 'D:\\My Apps\\S Flow Studio'/);
  // Env installer se pehle set hota hai
  assert.ok(script.indexOf('SFLOW_INSTALL_DIR') < script.indexOf('Start-Process -FilePath'));
  assert.ok(!/taskkill/i.test(script));
});

test('0.1.15: helper wapas kholte waqt sab se naya version chunta hai', () => {
  const script = updater.buildInstallHelperArgs(
    'C:\\u\\Setup.exe', 4242, 'D:\\S Flow Studio\\S Flow Studio.exe', 'C:\\u\\log.json',
  ).join(' ');
  assert.match(script, /VersionInfo\.FileVersion/);
  assert.match(script, /\$v -gt \$bestVer/);
  // Purana shortcut pehle ho tab bhi naya jeetega (strictly greater)
  assert.ok(!/Select-Object -First 1/.test(script.split('SflowVer')[1] || ''));
});

test('0.1.15: installer env + HKCU + HKLM teeno se purani jagah dhoondhta hai', () => {
  const resolve = nsh.split('!macro sflowResolvePrevDir')[1].split('!macroend')[0];
  assert.match(resolve, /ReadEnvStr \$R5 "SFLOW_INSTALL_DIR"/);
  assert.match(resolve, /ReadRegStr \$R5 HKCU/);
  assert.match(resolve, /ReadRegStr \$R5 HKLM/);
  assert.match(resolve, /StrCpy \$INSTDIR \$sflowPrevDir/);
  // Wazeh /D= jeetega
  assert.match(resolve, /GetDParameter/);
  assert.match(resolve, /\$sflowExplicitDir == ""/);
  // customInit aur customCheck dono resolve karte hain, preflight se pehle
  const init = nsh.split('!macro customInit')[1].split('!macroend')[0];
  assert.ok(init.indexOf('sflowResolvePrevDir') < init.indexOf('sflowPreflight'));
  const check = nsh.split('!macro customCheckAppRunning')[1].split('!macro customUnInstallCheck')[0];
  assert.ok(check.indexOf('sflowResolvePrevDir') < check.indexOf('sflowPreflight'));
  // Nayi jagah wala fallback sirf wazeh /D= par
  assert.match(check, /\$sflowExplicitDir != ""/);
});

test('0.1.15: guard naam nahi, asal exe dekhta hai (koi bhi disk/folder)', () => {
  const guard = nsh.split('!macro sflowGuardOldDir')[1].split('!macroend')[0];
  assert.match(guard, /FileExists.*\$R8\\S Flow Studio\.exe/);
  assert.ok(!/StrCmp \$0 "S Flow Studio"/.test(guard));
});

test('0.1.15: purane all-users shortcut + HKLM registry + C copy saaf', () => {
  const install = nsh.split('!macro customInstall')[1].split('!macroend')[0];
  assert.match(install, /SetShellVarContext all/);
  assert.match(install, /Delete "\$DESKTOP\\S Flow Studio\.lnk"/);
  assert.match(install, /WriteRegStr HKLM/);
  assert.match(install, /LOCALAPPDATA 'Programs'/);
  // Accounts/userData kabhi nahi
  assert.ok(!/RMDir.*APPDATA|APPDATA.*RMDir/i.test(nsh.replace(/;.*$/gm, '')));
  assert.equal(pkg.build.nsis.deleteAppDataOnUninstall, false);
});

test('0.1.15 upgrade simulation: 0.1.11 dusri disk, 0.1.14 attempt fail, 0.1.15 khud try', async () => {
  const now = Date.now();
  const attempt = { version: '0.1.14', at: now - 3600e3, count: 1 };
  const guard = updater.decideAutoInstall({ attempt, version: '0.1.15', now });
  assert.equal(guard.allowed, true);
  assert.equal(guard.reason, 'new-version');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sflow0115-'));
  const buf = Buffer.alloc(200, 9);
  const sha = crypto.createHash('sha512').update(buf).digest('base64');
  let spawned = null;
  const st = await updater.downloadAndInstallUpdate({
    download: {
      url: 'https://example.com/S-Flow-Studio-Setup-0.1.15.exe',
      fileName: 'S-Flow-Studio-Setup-0.1.15.exe', size: 200, sha512: sha,
    },
    version: '0.1.15', destDir: dir, platform: 'win32', pid: 4242,
    appExePath: 'D:\\My Apps\\S Flow Studio\\S Flow Studio.exe',
    sleepImpl: async () => {},
    fetchImpl: async () => ({
      ok: true, status: 200,
      headers: { get: () => '200' },
      arrayBuffer: async () => buf,
    }),
    spawnImpl: (cmd, args) => { spawned = { cmd, args }; return { unref() {} }; },
  });
  assert.equal(st.state, 'installing');
  assert.match(spawned.args.join(' '), /SFLOW_INSTALL_DIR = 'D:\\My Apps\\S Flow Studio'/);
});
