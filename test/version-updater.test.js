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
      sha512: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==',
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
  assert.equal(updater.verifyDownload(file, {}).ok, false); // 0.1.6: size+sha512 lazmi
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
  if (process.platform === 'win32') {
    assert.match(spawnCalls[0].cmd, /powershell/i);
    assert.ok(spawnCalls[0].args.join(' ').includes("'-ArgumentList'") || spawnCalls[0].args.join(' ').includes("'/S'"));
  } else {
    assert.deepEqual(spawnCalls[0].args, ['/S']);
  }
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

test('0.1.2: Windows par installer app band honay ke baad chalta hai (wait-helper)', () => {
  const calls = [];
  const spawnImpl = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    return { unref() {} };
  };
  updater.launchInstaller('C:\\Users\\Zafar\\AppData\\Roaming\\s-flow-studio\\updates\\S-Flow-Studio-Setup-0.1.2.exe',
    spawnImpl, { pid: 4242, platform: 'win32' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'powershell.exe');
  assert.equal(calls[0].opts.detached, true);
  const script = calls[0].args.join(' ');
  // Helper is app ke PID ka intezar karta hai, phir installer /S chalata hai.
  assert.match(script, /Get-Process -Id 4242/);
  assert.match(script, /AddSeconds\(45\)/);
  assert.match(script, /Start-Process -FilePath 'C:\\Users\\Zafar\\AppData\\Roaming\\s-flow-studio\\updates\\S-Flow-Studio-Setup-0\.1\.2\.exe' -ArgumentList '\/S','--updated','--force-run','\/currentuser'/);
  // App ko zabardasti band karna kabhi nahi.
  assert.ok(!/taskkill|Kill\(\)/i.test(script));
  assert.match(script, /Stop-Process -Id 4242 -Force/);
});

test('0.1.2: helper script mein apostrophe wala path safe rehta hai', () => {
  const args = updater.buildInstallHelperArgs("C:\\Users\\O'Brien\\Setup.exe", 7);
  assert.match(args.join(' '), /O''Brien/);
});

test('0.1.2: NSIS installer purani app band honay ka intezar karta hai', () => {
  const nsh = fs.readFileSync(path.join(__dirname, '..', 'build', 'installer.nsh'), 'utf8');
  assert.match(nsh, /!macro customInit/);
  assert.match(nsh, /Get-Process -Name 'S Flow Studio'/);
  assert.match(nsh, /Sleep 1000/);
  assert.match(nsh, /sflowCloseProcesses sflowinitclose/);
  assert.ok(!/taskkill/i.test(nsh.replace(/;.*$/gm, '')));
  const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
  assert.equal(pkg.version, '0.1.20');
  // Accounts/userData uninstall par delete nahi hota.
  assert.equal(pkg.build.nsis.deleteAppDataOnUninstall, false);
  assert.equal(version.CURRENT_VERSION, '0.1.20');
});

test('0.1.3: NSIS purani folder khud retry-clean karta hai, uninstall fail par bhi aage badhta hai', () => {
  const nsh = fs.readFileSync(path.join(__dirname, '..', 'build', 'installer.nsh'), 'utf8');
  // Teen parat: init wait, install-section pre-clean, uninstall check fallback
  assert.match(nsh, /!macro customInit/);
  assert.match(nsh, /!macro customCheckAppRunning/);
  assert.match(nsh, /!macro customUnInstallCheck/);
  // Akela leftover process bhi pakra jaye (@(...).Count bug fix)
  assert.match(nsh, /@\(Get-CimInstance Win32_Process/);
  assert.match(nsh, /\.Count -gt 0/);
  // Guard ke saath hi purani folder ko haath lagta hai
  assert.match(nsh, /FileExists.*\$R8\\S Flow Studio\.exe/); // 0.1.15 guard: naam nahi, asal exe
  // Uninstaller na mile (aadhi install) to aage badho; exe gayab ho to install jaari
  assert.match(nsh, /IfErrors 0 sflow_check_result/);
  assert.match(nsh, /FileExists.*S Flow Studio\.exe/);
  // taskkill kabhi nahi, userData kabhi nahi (0.1.6 mein sirf purane
  // folder ke PIDs Stop-Process se band hote hain, alag test mein hai)
  assert.ok(!/taskkill/i.test(nsh.replace(/;.*$/gm, '')));
  assert.ok(!/Roaming|APPDATA.*RMDir|RMDir.*APPDATA/i.test(nsh.replace(/;.*$/gm, '')));
});

test('0.1.5: preflight pehle, purani app backup mein, nayi pakki honay par hi delete', () => {
  const nsh = fs.readFileSync(path.join(__dirname, '..', 'build', 'installer.nsh'), 'utf8');
  const code = nsh.replace(/;.*$/gm, '');
  // Preflight: disk jagah, Temp .dll test, WinShell early extract
  assert.match(nsh, /!macro sflowPreflight/);
  assert.match(nsh, /AvailableFreeSpace/);
  assert.match(nsh, /sflow-preflight\.dll/);
  assert.match(nsh, /WinShell::UninstShortcut/);
  assert.match(nsh, /jagah kam hai/);
  // Preflight customInit aur install section dono mein
  assert.ok((nsh.match(/!insertmacro sflowPreflight/g) || []).length >= 2); // 0.1.20 side-by-side branches bhi
  // Purani folder delete nahi, backup mein Rename hoti hai
  assert.match(nsh, /Rename "\$R8" "\$sflowBackupDir"/);
  assert.match(nsh, /\.sflow-old/);
  // Backup delete sirf customInstall/.onInstFailed mein, nayi exe check ke baad
  assert.match(nsh, /!macro customInstall/);
  assert.match(nsh, /Function \.onInstFailed/);
  assert.match(nsh, /!macro sflowRestoreBackup/);
  // customCheckAppRunning ke andar purani folder par RMDir nahi
  const checkBody = nsh.split('!macro customCheckAppRunning')[1].split('!macro customUnInstallCheck')[0];
  assert.ok(!/RMDir/.test(checkBody.replace(/;.*$/gm, '')), 'purani folder pehle delete nahi honi chahiye');
  // taskkill/userData hifazat barqarar
  assert.ok(!/taskkill/i.test(code));
  assert.ok(!/Roaming|APPDATA.*RMDir|RMDir.*APPDATA/i.test(code));
});

test('0.1.6: lock par rukna nahi — processes band, nayi folder fallback, https+sha512 lazmi', async () => {
  const nsh = fs.readFileSync(path.join(__dirname, '..', 'build', 'installer.nsh'), 'utf8');
  const code = nsh.replace(/;.*$/gm, '');
  // Sirf install folder ke processes, installer/parent excluded, /T nahi
  assert.match(nsh, /!macro sflowCloseProcesses/);
  assert.match(nsh, /ExecutablePath\.StartsWith/);
  assert.match(nsh, /CloseMainWindow/);
  assert.match(nsh, /Stop-Process -Id/);
  assert.match(nsh, /ParentProcessId/);
  assert.ok(!/taskkill/i.test(code));
  // Rename fail -> nayi folder fallback, rukne wala Quit/MessageBox nahi
  assert.match(nsh, /!macro sflowPickFallback/);
  assert.match(nsh, /-0\.1\.20/);
  assert.match(nsh, /StrCpy \$INSTDIR \$R7/);
  assert.match(nsh, /StrCpy \$appExe/);
  assert.ok(!/Purani S Flow Studio files abhi band nahi ho sakin/.test(nsh));
  const checkBody = nsh.split('!macro customCheckAppRunning')[1].split('!macro customUnInstallCheck')[0];
  assert.ok(!/Quit/.test(checkBody.replace(/;.*$/gm, '')), 'lock par installer rukna nahi chahiye');
  // Purana uninstaller fallback mein raaste se hata, fail par wapas
  assert.match(nsh, /DeleteRegValue HKCU "Software\\Microsoft\\Windows\\CurrentVersion\\Uninstall\\.*UNINSTALL_APP_KEY.*UninstallString/);
  assert.match(nsh, /sflowRestoreOldUninstaller/);
  // customUnInstallCheck fallback mein hamesha jaari
  const unCheck = nsh.split('!macro customUnInstallCheck')[1].split('!macroend')[0];
  assert.match(unCheck, /sflowFallback == "1"/);
  assert.ok(!/Quit/.test(unCheck.replace(/;.*$/gm, '')));
  // Accounts/userData kabhi nahi
  assert.ok(!/Roaming|APPDATA.*RMDir|RMDir.*APPDATA/i.test(code));

  // Manifest sakhti: http / bina size / bina sha512 update offer nahi
  const base = {
    version: '9.9.9', published: true,
    download: { url: 'https://example.com/a.exe', fileName: 'a.exe', size: 10, sha512: 'A'.repeat(86) + '==' },
  };
  assert.equal(version.decideUpdate(base, '0.1.6').available, true);
  assert.equal(version.decideUpdate({ ...base, download: { ...base.download, url: 'http://example.com/a.exe' } }, '0.1.6').available, false);
  assert.equal(version.decideUpdate({ ...base, download: { ...base.download, size: null } }, '0.1.6').available, false);
  assert.equal(version.decideUpdate({ ...base, download: { ...base.download, sha512: null } }, '0.1.6').available, false);
  assert.equal(version.decideUpdate({ ...base, download: { ...base.download, sha512: 'abc' } }, '0.1.6').available, false);
  // downloadAndInstall bhi http/bina sha512 par mana kare, fetch na ho
  let fetched = false;
  const bad = await updater.downloadAndInstallUpdate({
    download: { url: 'http://example.com/a.exe', fileName: 'a.exe', size: 10, sha512: 'A'.repeat(86) + '==' },
    version: '9.9.9', destDir: tmpDir(),
    fetchImpl: async () => { fetched = true; throw new Error('fetch nahi hona chahiye'); },
    spawnImpl: () => { throw new Error('spawn nahi hona chahiye'); },
  });
  assert.equal(bad.state, 'error');
  assert.equal(fetched, false);
});

function streamResponse(chunks, { status = 200, headers = {} } = {}) {
  let i = 0;
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    body: {
      getReader: () => ({
        read: async () => (i < chunks.length
          ? { done: false, value: chunks[i++] }
          : { done: true, value: undefined }),
      }),
    },
  };
}

test('0.1.4: download stream disk .part mein, memory concat nahi, rename hota hai', async () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'core', 'updater.js'), 'utf8');
  assert.ok(!src.includes('Buffer.concat'), 'poori file memory mein jama nahi honi chahiye');
  const dir = tmpDir();
  const dest = path.join(dir, 'S-Flow-Studio-Setup-0.1.4.exe');
  const data = Buffer.from('a'.repeat(5000));
  const result = await updater.downloadFile({
    url: 'https://example.com/setup.exe', destPath: dest, expectedSize: data.length,
    fetchImpl: async () => streamResponse([data.subarray(0, 2000), data.subarray(2000)],
      { headers: { 'content-length': String(data.length) } }),
    sleepImpl: async () => {},
  });
  assert.equal(result.destPath, dest);
  assert.equal(fs.readFileSync(dest).length, data.length);
  assert.equal(fs.existsSync(`${dest}.part`), false);
});

test('0.1.4: connection toote to Range se resume, dobara shuru se nahi', async () => {
  const dir = tmpDir();
  const dest = path.join(dir, 'S-Flow-Studio-Setup-0.1.4.exe');
  const data = Buffer.from('b'.repeat(10000));
  const seenRanges = [];
  let call = 0;
  const fetchImpl = async (url, opts) => {
    call += 1;
    seenRanges.push(opts && opts.headers && opts.headers.range);
    if (call === 1) {
      // 4000 bytes ke baad connection toot gaya
      let sent = false;
      return {
        ok: true, status: 200,
        headers: { get: () => String(data.length) },
        body: { getReader: () => ({ read: async () => {
          if (!sent) { sent = true; return { done: false, value: data.subarray(0, 4000) }; }
          const err = new Error('socket hang up'); err.code = 'ECONNRESET'; throw err;
        } }) },
      };
    }
    return streamResponse([data.subarray(4000)], {
      status: 206,
      headers: { 'content-length': '6000', 'content-range': 'bytes 4000-9999/10000' },
    });
  };
  const result = await updater.downloadFile({
    url: 'https://example.com/setup.exe', destPath: dest, expectedSize: data.length,
    fetchImpl, sleepImpl: async () => {},
  });
  assert.equal(call, 2);
  assert.equal(seenRanges[1], 'bytes=4000-');
  assert.equal(fs.readFileSync(dest).equals(data), true);
  assert.equal(result.bytesDone, data.length);
});

test('0.1.4: server Range na mane (200) to saaf shuru se, file kharab nahi', async () => {
  const dir = tmpDir();
  const dest = path.join(dir, 'setup.exe');
  fs.writeFileSync(`${dest}.part`, Buffer.from('purana-kachra'));
  const data = Buffer.from('c'.repeat(3000));
  await updater.downloadFile({
    url: 'https://example.com/setup.exe', destPath: dest, expectedSize: data.length,
    fetchImpl: async () => streamResponse([data], { headers: { 'content-length': '3000' } }),
    sleepImpl: async () => {},
  });
  assert.equal(fs.readFileSync(dest).equals(data), true);
});

test('0.1.4: download fail par asal wajah screen message mein, .part mehfooz', async () => {
  const dir = tmpDir();
  const result = await updater.downloadAndInstallUpdate({
    download: { url: 'https://example.com/setup.exe', fileName: 'setup.exe', size: 10000, sha512: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA==' },
    version: '0.1.4', destDir: dir,
    fetchImpl: async () => { const e = new Error('getaddrinfo ENOTFOUND example.com'); e.code = 'ENOTFOUND'; throw e; },
    spawnImpl: () => { throw new Error('spawn nahi hona chahiye'); },
  });
  assert.equal(result.state, 'error');
  assert.match(result.message, /Asal wajah:/);
  assert.match(result.message, /ENOTFOUND/);
  assert.ok(!/^Update download nahi ho saka\. Internet check/.test(result.message));
});

test('0.1.4: purani adhoori .part saaf, maujooda wali resume ke liye rehti hai', () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'S-Flow-Studio-Setup-0.1.2.exe.part'), 'x');
  fs.writeFileSync(path.join(dir, 'S-Flow-Studio-Setup-0.1.4.exe.part'), 'y');
  fs.writeFileSync(path.join(dir, 'accounts.json'), '{}');
  const removed = updater.cleanupStalePartials(dir, path.join(dir, 'S-Flow-Studio-Setup-0.1.4.exe.part'));
  assert.equal(removed, 1);
  assert.equal(fs.existsSync(path.join(dir, 'S-Flow-Studio-Setup-0.1.4.exe.part')), true);
  assert.equal(fs.existsSync(path.join(dir, 'accounts.json')), true);
});

test('0.1.4: pehle se sahi download maujood ho to dobara download nahi', async () => {
  const dir = tmpDir();
  const data = Buffer.from('tayyar installer');
  fs.writeFileSync(path.join(dir, 'setup.exe'), data);
  const sha512 = crypto.createHash('sha512').update(data).digest('base64');
  let fetched = false;
  const result = await updater.downloadAndInstallUpdate({
    download: { url: 'https://example.com/setup.exe', fileName: 'setup.exe', size: data.length, sha512 },
    version: '0.1.4', destDir: dir,
    fetchImpl: async () => { fetched = true; throw new Error('fetch nahi hona chahiye'); },
    spawnImpl: () => ({ unref() {} }),
  });
  assert.equal(fetched, false);
  assert.equal(result.state, 'installing');
});

test('0.1.4: wajah ki pehchan — disk, lock, network alag alag', () => {
  const mk = (code, msg) => { const e = new Error(msg); e.code = code; return e; };
  assert.match(updater.describeDownloadError(mk('ENOSPC', 'no space')), /jagah khatam/);
  assert.match(updater.describeDownloadError(mk('EBUSY', 'resource busy')), /antivirus/);
  assert.match(updater.describeDownloadError(mk('ECONNRESET', 'reset')), /toot gaya/);
});
