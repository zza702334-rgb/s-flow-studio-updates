/* 0.1.16 forensic: 0.1.15 live ke baad bhi app 0.1.11.
   Purana helper sirf /S --updated deta hai (env/force/currentuser
   nahi, log nahi, purani exe pehle relaunch). Is liye fix sirf
   installer ke andar hai: naya GUID/mutex, purani registry +
   UninstallString + shortcut se jagah, har marhala log, shortcut
   zabardasti nayi jagah, purane helper ke baad delayed relaunch.
   Mocked/simulation hai; asal PC install hi pakka saboot hoga. */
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
const OLD_GUID = 'd1dcbce9-914b-5ef0-bc6f-88b6e6a0cd44';

test('0.1.16: version ek, naya GUID purane mutex/registry se alag', () => {
  assert.equal(pkg.version, '0.1.19');
  assert.equal(require('../src/core/version').CURRENT_VERSION, '0.1.19');
  assert.ok(pkg.build.nsis.guid);
  assert.notEqual(pkg.build.nsis.guid, OLD_GUID);
  assert.equal(pkg.build.nsis.oneClick, true);
  assert.equal(pkg.build.nsis.perMachine, false);
  assert.equal(pkg.build.nsis.allowElevation, false);
  assert.equal(pkg.build.nsis.deleteAppDataOnUninstall, false);
});

test('0.1.16: resolve env/HKCU/HKLM + purana GUID + uninstall/shortcut', () => {
  const resolve = nsh.split('!macro sflowResolvePrevDir')[1].split('!macro sflowPreflight')[0];
  assert.match(resolve, /ReadEnvStr \$R5 "SFLOW_INSTALL_DIR"/);
  assert.match(resolve, /ReadRegStr \$R5 HKCU "\$\{INSTALL_REGISTRY_KEY\}"/);
  assert.match(resolve, /ReadRegStr \$R5 HKLM "\$\{INSTALL_REGISTRY_KEY\}"/);
  assert.ok(resolve.includes(`HKCU "Software\\${OLD_GUID}"`));
  assert.ok(resolve.includes(`HKLM "Software\\${OLD_GUID}"`));
  assert.match(resolve, /UninstallString/);
  assert.match(resolve, /CreateShortcut/);
  assert.match(resolve, /S Flow Studio\.lnk/);
  // Sirf asal exe wali jagah qabool
  assert.match(resolve, /FileExists.*\$R5\\S Flow Studio\.exe/);
  assert.match(resolve, /StrCpy \$INSTDIR \$sflowPrevDir/);
});

test('0.1.16: har marhala log, shortcut zabardasti nayi jagah', () => {
  assert.match(nsh, /sflow-update-installer\.log/);
  assert.match(nsh, /resolve prev=/);
  assert.match(nsh, /check instdir=/);
  assert.match(nsh, /installed instdir=/);
  const install = nsh.split('!macro customInstall')[1].split('!macroend')[0];
  assert.match(install, /CreateShortCut "\$DESKTOP\\S Flow Studio\.lnk" "\$INSTDIR\\S Flow Studio\.exe"/);
  assert.match(install, /CreateShortCut "\$SMPROGRAMS\\S Flow Studio\.lnk" "\$INSTDIR\\S Flow Studio\.exe"/);
  assert.ok(install.includes(OLD_GUID));
});

test('0.1.16: purane helper ke baad delayed nayi relaunch, taskkill nahi', () => {
  assert.ok(nsh.includes('Start-Sleep -Seconds 20; if (-not (Get-Process -Name S?Flow?Studio'));
  assert.ok(nsh.includes('Start-Process -FilePath $$env:SFLOW_NEW_EXE -ArgumentList $$env:SFLOW_UPDATED_ARG'));
  // Delayed launch installer ko rokta nahi (Exec, nsExec::Exec nahi)
  assert.ok(!/nsExec::Exec[^\n]*Start-Sleep -Seconds 20/.test(nsh));
  assert.ok(!/taskkill/i.test(nsh.replace(/;.*$/gm, '')));
  assert.ok(!/RMDir.*APPDATA|APPDATA.*RMDir/i.test(nsh.replace(/;.*$/gm, '')));
});

test('0.1.16 upgrade simulation: purana helper /S --updated, attempt 0.1.15 fail', async () => {
  const now = Date.now();
  const guard = updater.decideAutoInstall({
    attempt: { version: '0.1.15', at: now - 3600e3, count: 1 },
    version: '0.1.16', now,
  });
  assert.equal(guard.allowed, true);
  assert.equal(guard.reason, 'new-version');

  // Purana 0.1.11 helper: sirf /S --updated, koi env nahi — installer
  // ko registry/shortcut se khud jagah dhoondhni hai (upar test).
  const oldHelperArgs = ['/S', '--updated'];
  assert.ok(!oldHelperArgs.some((a) => a.includes('SFLOW')));

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sflow0116-'));
  const buf = Buffer.alloc(200, 7);
  const sha = crypto.createHash('sha512').update(buf).digest('base64');
  let spawned = null;
  const st = await updater.downloadAndInstallUpdate({
    download: {
      url: 'https://example.com/S-Flow-Studio-Setup-0.1.18.exe',
      fileName: 'S-Flow-Studio-Setup-0.1.18.exe', size: 200, sha512: sha,
    },
    version: '0.1.16', destDir: dir, platform: 'win32', pid: 4242,
    appExePath: 'D:\\S Flow Studio\\S Flow Studio.exe',
    sleepImpl: async () => {},
    fetchImpl: async () => ({
      ok: true, status: 200,
      headers: { get: () => '200' },
      arrayBuffer: async () => buf,
    }),
    spawnImpl: (cmd, args) => { spawned = { cmd, args }; return { unref() {} }; },
  });
  assert.equal(st.state, 'installing');
  assert.ok(spawned);
});
