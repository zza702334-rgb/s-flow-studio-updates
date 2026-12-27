'use strict';

/* 0.1.8: app khud band honay wala masla.
   - Server connect fail ho to app band bilkul nahi, wajah saaf.
   - Update install ke baad app khud wapas khule (helper -Wait + relaunch,
     installer silent relaunch).
   - Install fail hokar purana version reh jaye to dobara dobara band
     honay wala loop nahi; Dobara Try (force) se hi phir koshish. */

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const updater = require('../src/core/updater');

test('0.1.8: connect fail par ek retry, phir offline wajah ke saath, band honay ka koi ishara nahi', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    const e = new Error('getaddrinfo ENOTFOUND s-flow-studio-updates.zza702334.workers.dev');
    e.code = 'ENOTFOUND';
    throw e;
  };
  const status = await updater.checkForUpdate({ fetchImpl, sleepImpl: async () => {} });
  assert.equal(calls, 3, '0.1.9: teeno server (workers.dev + GitHub + mirror) try hote hain');
  assert.equal(status.state, 'offline');
  assert.equal(status.connected, false);
  assert.match(status.message, /connect nahi ho saka/);
  assert.match(status.message, /ENOTFOUND/);
  assert.match(status.message, /App band nahi hogi/);
});

test('0.1.8: pehli koshish fail, dusri kamyab to connected', async () => {
  let calls = 0;
  const fetchImpl = async () => {
    calls += 1;
    if (calls === 1) throw new Error('socket hang up');
    return {
      ok: true, status: 200,
      json: async () => ({
        product: 'S Flow Studio', channel: 'stable', version: '0.1.8',
        published: true,
        download: { url: 'https://example.com/a.exe', fileName: 'a.exe', size: 10, sha512: 'A'.repeat(86) + '==' },
        minimumVersion: '0.1.0', mandatory: false,
      }),
    };
  };
  const status = await updater.checkForUpdate({
    fetchImpl, currentVersion: '0.1.8', sleepImpl: async () => {},
  });
  assert.equal(calls, 2);
  assert.equal(status.state, 'connected');
  assert.equal(status.connected, true);
});

test('0.1.8: helper installer khatam honay ka intezar karke app wapas kholta hai', () => {
  const args = updater.buildInstallHelperArgs(
    'C:\\Users\\Zafar\\AppData\\Roaming\\s-flow-studio\\updates\\S-Flow-Studio-Setup-0.1.8.exe',
    4242,
    'C:\\Users\\Zafar\\AppData\\Local\\Programs\\S Flow Studio\\S Flow Studio.exe',
  );
  const script = args.join(' ');
  assert.match(script, /Get-Process -Id 4242/);
  assert.match(script, /Start-Process -FilePath '[^']*Setup-0\.1\.8\.exe' -ArgumentList '\/S','--updated','--force-run','\/currentuser' -PassThru/);
  // Wapas kholna: asal exe, shortcut target, saath wali folder
  assert.match(script, /S Flow Studio\\S Flow Studio\.exe/);
  assert.match(script, /WScript\.Shell/);
  assert.match(script, /S Flow Studio\.lnk/);
  assert.match(script, /Start-Process -FilePath \$exe/);
  assert.ok(!/taskkill/i.test(script));
  assert.match(script, /Stop-Process -Id 4242 -Force/);
});

test('0.1.8: loop guard — wahi version dobara khud install nahi, force par hoga', () => {
  const now = 1_700_000_000_000;
  assert.equal(updater.decideAutoInstall({ attempt: null, version: '0.1.8', now }).allowed, true);
  const attempt = updater.nextAttemptRecord({ attempt: null, version: '0.1.8', now });
  assert.deepEqual(attempt, { version: '0.1.8', at: now, count: 1 });
  // 0.1.12: foran reopen par loop nahi, 2 minute baad khud retry,
  // 3 koshishon ke baad guard (force phir bhi chalega)
  const blocked = updater.decideAutoInstall({ attempt, version: '0.1.8', now: now + 30e3 });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, 'just-tried');
  assert.equal(updater.decideAutoInstall({ attempt, version: '0.1.8', now: now + 3600e3 }).allowed, true);
  assert.equal(updater.decideAutoInstall({
    attempt: { ...attempt, count: 3 }, version: '0.1.8', now: now + 600e3,
  }).reason, 'loop-guard'); // 0.1.20: guard 30 minute, 12 ghante nahi
  // Dobara Try (force) par koshish hogi, count badhega
  assert.equal(updater.decideAutoInstall({ attempt, version: '0.1.8', now: now + 3600e3, force: true }).allowed, true);
  assert.equal(updater.nextAttemptRecord({ attempt, version: '0.1.8', now: now + 3600e3 }).count, 2);
  // Naya version aaye ya guard muddat guzar jaye to khud hoga
  assert.equal(updater.decideAutoInstall({ attempt, version: '0.1.9', now: now + 3600e3 }).allowed, true);
  assert.equal(updater.decideAutoInstall({ attempt, version: '0.1.8', now: now + updater.LOOP_GUARD_MS + 1 }).allowed, true);
});

test('0.1.8: main process — catch-all, attempt yaad, quit se pehle waqfa, manual force', () => {
  const main = fs.readFileSync(path.join(__dirname, '..', 'src', 'main.js'), 'utf8');
  assert.match(main, /update-state\.json/);
  assert.match(main, /decideAutoInstall/);
  assert.match(main, /update-blocked/);
  assert.match(main, /Server se connect hai/);
  assert.match(main, /saveUpdateAttempt\(updaterCore\.nextAttemptRecord/);
  assert.match(main, /clearUpdateAttempt\(\)/);
  assert.match(main, /sideBySide: true/); // 0.1.20: app band nahi hoti
  assert.match(main, /runUpdateCheck\(\{ force: true \}\)/);
  assert.match(main, /update check ki koi bhi ghalti app band nahi karegi/);
  assert.match(main, /uncaughtException/);
  assert.match(main, /unhandledRejection/);
  // 0.1.20: update par quit kahin nahi — sirf lock + window band
  const quits = main.match(/app\.quit\(\)/g) || [];
  assert.equal(quits.length, 2); // lock + window-all-closed
});

test('0.1.8: installer silent install ke baad app khud wapas kholta hai', () => {
  const nsh = fs.readFileSync(path.join(__dirname, '..', 'build', 'installer.nsh'), 'utf8');
  const customInstall = nsh.split('!macro customInstall')[1].split('!macroend')[0];
  assert.match(customInstall, /\$\{if\} \$\{Silent\}/);
  assert.ok(!customInstall.replace(/;.*$/gm, '').includes('ExecShellAsUser'));
  assert.match(customInstall, /SFLOW_NEW_EXE/);
  assert.match(nsh, /-0\.1\.20/);
  assert.ok(!/taskkill/i.test(nsh.replace(/;.*$/gm, '')));
});
