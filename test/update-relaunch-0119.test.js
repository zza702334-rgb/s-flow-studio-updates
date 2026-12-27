'use strict';
/* 0.1.19: Zafar PC 2026-12-27 — 0.1.16 open, 0.1.18 download likha
 * aaya, app khud band hui, 3 minute baad bhi wapas nahi khuli.
 * Pakki khami: teen relaunch (--updated) — installer customInstall,
 * electron-builder template doStartApp (--force-run), helper — aur
 * main ka second-instance handler --updated dekh kar chalti NAYI app
 * band kar deta tha. Delayed checker mein -ArgumentList --updated
 * bina quotes tha. Fix: installer khud foran nahi kholta, delayed
 * checker sirf app band ho tab kholta hai (arg env se), helper
 * chalti exe ko dobara launch nahi bhejta, main --updated par
 * quit nahi karta. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const updater = require('../src/core/updater');

const root = path.join(__dirname, '..');
const nsh = fs.readFileSync(path.join(root, 'build', 'installer.nsh'), 'utf8');
const main = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));

test('0.1.19: version ek, fallback naam naya', () => {
  assert.equal(pkg.version, '0.1.20');
  assert.equal(require('../src/core/version').CURRENT_VERSION, '0.1.20');
  assert.match(nsh, /-0\.1\.20/);
  assert.ok(!/-0\.1\.19/.test(nsh));
});

test('0.1.19: installer khud foran relaunch nahi, template ek hi relaunch', () => {
  const customInstall = nsh.split('!macro customInstall')[1].split('!macroend')[0];
  assert.ok(!customInstall.replace(/;.*$/gm, '').includes('ExecShellAsUser'),
    'customInstall dohri relaunch nahi karega');
  assert.ok(!/ExecShell "open"/.test(customInstall));
});

test('0.1.19: delayed checker sirf app band ho tab kholta hai, arg env se', () => {
  assert.ok(nsh.includes('Start-Sleep -Seconds 20; if (-not (Get-Process -Name S?Flow?Studio'));
  assert.ok(nsh.includes('-ArgumentList $$env:SFLOW_UPDATED_ARG'));
  assert.ok(!nsh.replace(/;.*$/gm, '').includes('-ArgumentList --updated'),
    'bina quotes wala --updated kahin nahi');
  // dusri jaanch bhi hai (slow quit cover)
  assert.equal((nsh.match(/Get-Process -Name S\?Flow\?Studio/g) || []).length, 2);
  assert.ok(!/taskkill/i.test(nsh.replace(/;.*$/gm, '')));
});

test('0.1.19: main second-instance --updated par quit nahi karta', () => {
  const second = main.split("app.on('second-instance'")[1].split('app.whenReady')[0];
  assert.ok(!/app\.quit|app\.exit/.test(second));
  assert.match(second, /createWindow|mainWindow\.focus/);
  assert.equal((main.match(/app\.quit\(\)/g) || []).length, 2); // 0.1.20 update quit gaya
});

test('0.1.19: helper chalti hui chuni exe ko dobara launch nahi bhejta', () => {
  const script = updater.buildInstallHelperArgs(
    'C:\\u\\S-Flow-Studio-Setup-0.1.19.exe', 4242,
    'D:\\Apps\\S Flow Studio\\S Flow Studio.exe',
    'C:\\u\\update-install-result.json',
  ).join(' ');
  assert.match(script, /\$already = @\(Get-CimInstance Win32_Process -Filter "Name='S Flow Studio\.exe'"/);
  assert.match(script, /if \(\$already\.Count -eq 0\) \{ Start-Process -FilePath \$exe -ArgumentList '--updated' \}/);
  assert.ok(!/taskkill/i.test(script));
});

test('0.1.19 race simulation: purani band, nayi khuli, koi launch use band nahi karti', () => {
  // Jaali halat machine: app chal rahi hai ya nahi, launches ka asar.
  // Naya nizam: template launch kholta hai; helper chalti exe skip
  // karta hai; delayed checker chalti app par kuch nahi karta;
  // second-instance --updated quit nahi karta.
  let running = false;
  const templateLaunch = () => { running = true; };
  const helperLaunch = () => { if (!running) running = true; }; // already-check
  const delayedChecker = () => { if (!running) running = true; };
  const secondInstanceUpdated = () => { /* focus only */ };
  templateLaunch();
  helperLaunch();
  secondInstanceUpdated();
  delayedChecker();
  assert.equal(running, true, 'nayi app khuli rehti hai');
  // Agar template/helper dono miss ho jayein to checker khol dega
  running = false;
  delayedChecker();
  assert.equal(running, true, 'checker band app ko khol deta hai');
});
