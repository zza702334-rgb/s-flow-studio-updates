'use strict';

/**
 * S Flow Studio — online update.
 *
 * Flow: manifest fetch (timeout ke saath) -> published + naya version +
 * download link ho to installer download (MB/percent progress) ->
 * size + sha512 verify -> installer silent (/S) detached launch.
 *
 * Hifazati usool:
 * - `taskkill /T` KABHI nahi (installer app ka child hota hai, /T use
 *   khud ko bhi maar deta hai — S Browser mein ye ghalti ho chuki hai).
 * - Offline ya server fail ho to khamoshi se status object return hota hai,
 *   app kabhi crash nahi hoti.
 * - Verify fail ho to download ki hui file delete ho jati hai, chalti nahi.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { spawn } = require('child_process');
const {
  CURRENT_VERSION,
  UPDATE_MANIFEST_URL,
  UPDATE_MANIFEST_URLS,
  decideUpdate,
} = require('./version');

const DEFAULT_TIMEOUT_MS = 10000;

function mb(bytes) {
  return Math.round((bytes / (1024 * 1024)) * 10) / 10;
}

/** Sha512 hex (128 harf) hai ya base64 — dono qabool hain. */
function sha512Matches(buffer, expected) {
  if (!expected || typeof expected !== 'string') return false;
  const digest = crypto.createHash('sha512').update(buffer).digest();
  const clean = expected.trim();
  if (/^[0-9a-fA-F]{128}$/.test(clean)) {
    return digest.toString('hex') === clean.toLowerCase();
  }
  return digest.toString('base64') === clean;
}

function verifySha512(filePath, expected, fsImpl = fs) {
  if (!expected) return false; // sha512 lazmi hai, bina is ke verify fail
  // Hash chhote tukron mein: 176 MB installer poora memory mein kabhi nahi.
  let fd;
  try {
    fd = fsImpl.openSync(filePath, 'r');
    const hash = crypto.createHash('sha512');
    const buffer = Buffer.alloc(1024 * 1024);
    let read;
    while ((read = fsImpl.readSync(fd, buffer, 0, buffer.length, null)) > 0) {
      hash.update(buffer.subarray(0, read));
    }
    const digest = hash.digest();
    const clean = String(expected).trim();
    if (/^[0-9a-fA-F]{128}$/.test(clean)) return digest.toString('hex') === clean.toLowerCase();
    return digest.toString('base64') === clean;
  } catch (_) {
    return false;
  } finally {
    if (fd !== undefined) { try { fsImpl.closeSync(fd); } catch (_) { /* ignore */ } }
  }
}

/** Download ki hui file ka size + sha512 verify. Return { ok, errors }. */
function verifyDownload(filePath, { size = null, sha512 = null } = {}, fsImpl = fs) {
  const errors = [];
  let stat;
  try {
    stat = fsImpl.statSync(filePath);
  } catch (_) {
    return { ok: false, errors: ['Download ki hui file nahi mili.'] };
  }
  if (size == null || !Number.isInteger(size) || size <= 0) {
    errors.push('Update ki maloomat mein size lazmi hai, bina size ke install nahi hoga.');
  } else if (stat.size !== size) {
    errors.push(`Download ka size sahi nahi hai (mila ${stat.size}, chahiye tha ${size}).`);
  }
  if (!sha512) {
    errors.push('Update ki maloomat mein sha512 lazmi hai, bina sha512 ke install nahi hoga.');
  } else if (!verifySha512(filePath, sha512, fsImpl)) {
    errors.push('Download ki hui file ka sha512 match nahi hua — file kharab ya badli hui ho sakti hai.');
  }
  return { ok: errors.length === 0, errors };
}

/** Installer ka safe file naam URL se, warna version se. */
function installerFileName(downloadUrl, version, manifestFileName) {
  if (manifestFileName && /^[A-Za-z0-9._-]+\.exe$/i.test(manifestFileName)) {
    return manifestFileName;
  }
  try {
    const base = path.basename(new URL(downloadUrl).pathname);
    if (/^[A-Za-z0-9._-]+\.exe$/i.test(base)) return base;
  } catch (_) { /* neeche default */ }
  return `S-Flow-Studio-Setup-${version || CURRENT_VERSION}.exe`;
}

async function fetchManifest({
  url = UPDATE_MANIFEST_URL,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  if (typeof fetchImpl !== 'function') {
    throw new Error('Internet check ka system available nahi hai.');
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      signal: controller.signal,
      cache: 'no-store',
      headers: { accept: 'application/json', 'cache-control': 'no-cache' },
    });
    if (!response || !response.ok) {
      throw new Error(`Update server ne jawab nahi diya (status ${response ? response.status : 'maloom nahi'}).`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Kis server se connect hua — screen par saaf naam dikhega. */
function sourceNameFor(url, index) {
  const u = String(url || '');
  if (u.includes('workers.dev')) return 'Cloudflare server';
  if (u.includes('raw.githubusercontent.com')) return 'GitHub server';
  if (u.includes('jsdelivr')) return 'jsDelivr server';
  return index === 0 ? 'Update server' : `Backup server ${index + 1}`;
}

/**
 * Update check — kabhi throw nahi karta, hamesha status object deta hai:
 * { state, message, percent, mbDone, mbTotal, version, serverVersion,
 *   connected, download }
 * state: 'idle' | 'checking' | 'connected' | 'available' |
 *        'downloading' | 'installing' | 'offline' | 'error'
 *
 * Server se jawab aa jaye to connected=true aur serverVersion manifest
 * wala version hota hai — chahe published=false ho aur koi update offer
 * na ho. Jawab na aaye to connected=false, state='offline', aur main
 * process backoff ke saath khamoshi se dobara koshish karta rehta hai.
 */
async function checkForUpdate({
  currentVersion = CURRENT_VERSION,
  url = null,
  urls = null,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  sleepImpl = sleep,
} = {}) {
  // 0.1.9: ek server na mile to dusra, dusra na mile to teesra.
  // Har source par timeout hai, galat jawab par bhi agla source.
  // Koi bhi halat ho, ye function throw nahi karta aur app band
  // karne ka koi ishara nahi deta — sirf status + wajah deta hai.
  const sources = (urls && urls.length ? urls : (url ? [url] : UPDATE_MANIFEST_URLS))
    .filter((u) => typeof u === 'string' && u.startsWith('https://'));
  const failures = [];
  for (let i = 0; i < sources.length; i += 1) {
    let manifest;
    try {
      // eslint-disable-next-line no-await-in-loop
      manifest = await fetchManifest({ url: sources[i], fetchImpl, timeoutMs });
    } catch (err) {
      failures.push(describeDownloadError(err));
      // Ek lamha-bhar hichki: sirf aakhri source par ek retry.
      if (i === sources.length - 1 && sources.length === 1) {
        try {
          // eslint-disable-next-line no-await-in-loop
          await sleepImpl(2000);
          // eslint-disable-next-line no-await-in-loop
          manifest = await fetchManifest({ url: sources[i], fetchImpl, timeoutMs });
        } catch (err2) { failures.push(describeDownloadError(err2)); continue; }
      } else continue;
    }
    const decision = decideUpdate(manifest, currentVersion);
    if (decision.reason === 'invalid-manifest' || decision.reason === 'no-download') {
      failures.push('update ki maloomat sahi nahi aayi');
      continue; // galat jawab: agla source try karo
    }
    const sourceName = sourceNameFor(sources[i], i);
    const via = i === 0 ? ` (${sourceName})` : ` (dusre server ${sourceName} se connect ho gaya)`;
    if (decision.available) {
      return {
        state: 'available',
        message: `Server se connect hai${via}. ${decision.message}`,
        percent: 0, mbDone: 0,
        mbTotal: decision.download.size ? mb(decision.download.size) : 0,
        version: decision.version,
        serverVersion: decision.serverVersion || decision.version,
        connected: true, mandatory: decision.mandatory === true,
        download: decision.download, sourceIndex: i, sourceName,
        lastCheckedAt: new Date().toISOString(),
      };
    }
    return {
      state: 'connected',
      message: (decision.reason === 'not-published'
        ? `Server se connect hai${via} (server version ${decision.serverVersion}). Abhi koi naya update published nahi hai.`
        : `Server se connect hai${via} (server version ${decision.serverVersion}). ${decision.message}`),
      percent: 0, mbDone: 0, mbTotal: 0,
      version: decision.version,
      serverVersion: decision.serverVersion || decision.version,
      connected: true, mandatory: false, download: null, sourceIndex: i, sourceName,
      lastCheckedAt: new Date().toISOString(),
    };
  }
  return {
    state: 'offline',
    message: `Update server se connect nahi ho saka (${failures[0] || 'wajah maloom nahi'}). App band nahi hogi, aaram se chalti rahegi; internet aate hi khud dobara check ho jayega.`,
    percent: 0, mbDone: 0, mbTotal: 0, version: null, serverVersion: null,
    connected: false, mandatory: false, download: null, sourceIndex: -1, sourceName: null,
    lastCheckedAt: new Date().toISOString(),
  };
}

/**
 * Retry backoff: pehli nakami par 30 second, phir dugna, zyada se zyada
 * 30 minute. Pure function — main process is se timer lagata hai.
 */
function nextRetryDelayMs(failureCount) {
  const base = 30 * 1000;
  const max = 30 * 60 * 1000;
  const n = Math.max(0, Math.trunc(Number(failureCount) || 0));
  return Math.min(max, base * (2 ** n));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function isLockError(err) {
  return err && ['EBUSY', 'EPERM', 'EACCES'].includes(err.code);
}

/** Asal wajah Roman Urdu mein, code ke saath — wajah kabhi chhupani nahi. */
function describeDownloadError(err) {
  if (!err) return 'Maloom nahi wajah.';
  if (err.romanReason) return err.romanReason;
  const code = err.code || (err.cause && err.cause.code) || '';
  const detail = String(err.message || err).slice(0, 200);
  if (code === 'ENOSPC') return `Disk mein jagah khatam ho gayi hai (${code}: ${detail}). Kuch jagah khaali karke dobara try karein.`;
  if (isLockError(err)) return `File band/lock hai, shayad antivirus scan kar raha hai (${code}: ${detail}). Thodi dair baad dobara try karein.`;
  if (code === 'ERR_OUT_OF_MEMORY' || /out of memory/i.test(detail)) return `Memory bhar gayi thi (${code || 'memory'}: ${detail}).`;
  if (['ECONNRESET', 'ETIMEDOUT', 'ENOTFOUND', 'ECONNREFUSED', 'EAI_AGAIN', 'UND_ERR_SOCKET', 'UND_ERR_CONNECT_TIMEOUT'].includes(code)
    || /fetch failed|network|socket|terminated/i.test(detail)) {
    return `Internet connection download ke beech mein toot gaya (${code || 'network'}: ${detail}).`;
  }
  return code ? `${detail} (${code})` : detail;
}

function downloadError(message, props = {}) {
  const err = new Error(message);
  Object.assign(err, props);
  err.romanReason = props.romanReason || message;
  return err;
}

/** Purani adhoori .part files saaf (maujooda wali resume ke liye rehti hai). */
function cleanupStalePartials(destDir, keepPartPath) {
  let names = [];
  try { names = fs.readdirSync(destDir); } catch (_) { return 0; }
  let removed = 0;
  for (const name of names) {
    if (!/^S-Flow-Studio-Setup-.*\.exe\.part$/i.test(name)) continue;
    const full = path.join(destDir, name);
    if (keepPartPath && path.resolve(full) === path.resolve(keepPartPath)) continue;
    try { fs.unlinkSync(full); removed += 1; } catch (_) { /* lock ho to agli dafa */ }
  }
  return removed;
}

/**
 * 0.1.14: purane download shuda installers saaf karo (sirf updates
 * folder ke Setup-*.exe, maujooda wala kabhi nahi). Har purana
 * installer ~176 MB khata tha; kai nakam koshishon ke baad disk
 * bhar kar preflight install rok deta tha. Accounts/userData ki
 * koi aur file nahi chhooti.
 */
function cleanupOldInstallers(destDir, keepPath) {
  let names = [];
  try { names = fs.readdirSync(destDir); } catch (_) { return 0; }
  let removed = 0;
  for (const name of names) {
    if (!/^S-Flow-Studio-Setup-.*\.exe$/i.test(name)) continue;
    const full = path.join(destDir, name);
    if (keepPath && path.resolve(full) === path.resolve(keepPath)) continue;
    try { fs.unlinkSync(full); removed += 1; } catch (_) { /* lock ho to agli dafa */ }
  }
  return removed;
}

function fileSize(filePath) {
  try { return fs.statSync(filePath).size; } catch (_) { return 0; }
}

/**
 * Installer download: stream seedha disk par `.part` file mein, memory
 * mein kabhi poora nahi. Connection toote to Range header se wahin se
 * resume, chand koshishen khud. Pura honay par .part asal naam par
 * rename; naam lock ho (antivirus) to intezar, phir doosra naam.
 */
async function downloadFile({
  url, destPath, fetchImpl = globalThis.fetch, onProgress,
  expectedSize = null, maxAttempts = 4, retryDelayMs = 1000,
  sleepImpl = sleep,
} = {}) {
  const partPath = `${destPath}.part`;
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const expected = Number.isInteger(expectedSize) && expectedSize > 0 ? expectedSize : null;

  const report = (bytesDone, bytesTotal, extra = {}) => {
    if (typeof onProgress !== 'function') return;
    onProgress({
      percent: bytesTotal > 0 ? Math.min(100, Math.floor((bytesDone / bytesTotal) * 100)) : 0,
      mbDone: mb(bytesDone),
      mbTotal: bytesTotal > 0 ? mb(bytesTotal) : 0,
      bytesDone,
      bytesTotal,
      ...extra,
    });
  };

  let lastError = null;
  let resumedFrom = 0;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    let existing = fileSize(partPath);
    if (expected && existing > expected) {
      // Ghalat/adhoori purani file: saaf karke shuru se.
      try { fs.unlinkSync(partPath); } catch (_) { /* neeche open par pata chalega */ }
      existing = 0;
    }
    if (expected && existing === expected && existing > 0) {
      resumedFrom = existing;
      report(existing, expected);
      lastError = null;
      break;
    }
    resumedFrom = existing;
    try {
      const headers = existing > 0 ? { range: `bytes=${existing}-` } : {};
      // eslint-disable-next-line no-await-in-loop
      const response = await fetchImpl(url, { headers });
      if (response && response.status === 416 && existing > 0) {
        // Server kehta hai itna data hai hi nahi: purani part ghalat, saaf.
        try { fs.unlinkSync(partPath); } catch (_) { /* ignore */ }
        throw downloadError('Purani adhoori file server se match nahi hui, saaf karke dobara download hoga.', { retryable: true });
      }
      if (!response || !response.ok) {
        const status = response ? response.status : 'maloom nahi';
        throw downloadError(
          `Download server ne mana kar diya (status ${status}).`,
          { retryable: [408, 429, 500, 502, 503, 504].includes(status) },
        );
      }
      let append = existing > 0;
      if (existing > 0 && response.status === 200) {
        append = false; // server ne Range nahi mana, shuru se likho
        existing = 0;
      }
      if (response.status === 206) {
        const range = response.headers && response.headers.get
          ? String(response.headers.get('content-range') || '') : '';
        const match = /^bytes (\d+)-/.exec(range);
        if (!match || Number(match[1]) !== existing) {
          try { fs.unlinkSync(partPath); } catch (_) { /* ignore */ }
          throw downloadError('Server ne ghalat jagah se download bheja, saaf karke dobara hoga.', { retryable: true });
        }
      }
      const totalHeader = response.headers && response.headers.get
        ? response.headers.get('content-length') : null;
      const remaining = totalHeader ? parseInt(totalHeader, 10) || 0 : 0;
      const bytesTotal = expected || (remaining > 0 ? existing + remaining : 0);
      let bytesDone = existing;
      report(bytesDone, bytesTotal, { attempt, resumedFrom: existing });

      // eslint-disable-next-line no-await-in-loop
      const handle = await fs.promises.open(partPath, append ? 'a' : 'w');
      try {
        if (response.body && typeof response.body.getReader === 'function') {
          const reader = response.body.getReader();
          for (;;) {
            // eslint-disable-next-line no-await-in-loop
            const { done, value } = await reader.read();
            if (done) break;
            // eslint-disable-next-line no-await-in-loop
            await handle.write(value);
            bytesDone += value.length;
            report(bytesDone, bytesTotal, { attempt });
          }
        } else if (typeof response.arrayBuffer === 'function') {
          const buffer = Buffer.from(await response.arrayBuffer());
          // eslint-disable-next-line no-await-in-loop
          await handle.write(buffer);
          bytesDone += buffer.length;
          report(bytesDone, bytesTotal, { attempt });
        } else {
          throw downloadError('Download ka jawab samajh nahi aaya.', { retryable: false });
        }
        // eslint-disable-next-line no-await-in-loop
        await handle.sync();
      } finally {
        // eslint-disable-next-line no-await-in-loop
        await handle.close().catch(() => {});
      }

      const onDisk = fileSize(partPath);
      if (expected && onDisk < expected) {
        throw downloadError(
          `Download adhoora reh gaya (${mb(onDisk)} MB / ${mb(expected)} MB aaya). Wahin se aage download hoga.`,
          { retryable: true, bytesDone: onDisk },
        );
      }
      if (expected && onDisk > expected) {
        try { fs.unlinkSync(partPath); } catch (_) { /* ignore */ }
        throw downloadError(
          `Download ka size zyada aa gaya (${onDisk}, chahiye tha ${expected}), file saaf karke dobara hoga.`,
          { retryable: true, bytesDone: 0 },
        );
      }
      report(onDisk, bytesTotal || onDisk, { attempt });
      lastError = null;
      break;
    } catch (err) {
      lastError = err;
      const retryable = err.retryable !== false
        && !['ENOSPC'].includes(err.code);
      if (!retryable || attempt >= maxAttempts) break;
      report(fileSize(partPath), expected || 0, {
        attempt, retrying: true,
        message: `Download ruk gaya, wahin se dobara koshish ho rahi hai (${attempt}/${maxAttempts})...`,
      });
      // eslint-disable-next-line no-await-in-loop
      await sleepImpl(retryDelayMs * attempt);
    }
  }
  if (lastError) {
    const err = downloadError(describeDownloadError(lastError), {
      code: lastError.code,
      bytesDone: fileSize(partPath),
      partPath,
    });
    throw err;
  }

  // .part -> asal naam. Lock (antivirus scan) ho to intezar, phir doosra naam.
  let finalPath = destPath;
  for (let i = 0; ; i += 1) {
    try {
      if (fs.existsSync(finalPath)) fs.unlinkSync(finalPath);
      fs.renameSync(partPath, finalPath);
      break;
    } catch (err) {
      if (!isLockError(err) || i >= 5) {
        if (isLockError(err) && finalPath === destPath) {
          finalPath = destPath.replace(/\.exe$/i, `-${Date.now()}.exe`);
          continue;
        }
        throw downloadError(describeDownloadError(err), { code: err.code, partPath });
      }
      // eslint-disable-next-line no-await-in-loop
      await sleepImpl(1000);
    }
  }
  const bytesDone = fileSize(finalPath);
  return { destPath: finalPath, partPath, bytesDone, bytesTotal: expected || bytesDone, resumedFrom };
}

/**
 * Windows par installer seedha nahi chalaya jata. Ek chhota detached
 * PowerShell helper pehle is app ke PID ke band honay ka intezar karta hai
 * (zyada se zyada 120 second), phir 2 second ruk kar installer silent (/S)
 * chalata hai. Wajah: installer agar app khuli honay par purani files
 * uninstall karne lage to locked exe/dll par
 * "Failed to uninstall old application files ... : 2" aa jata hai.
 * Helper app ko band nahi karta, taskkill kabhi nahi; timeout ho jaye to
 * installer chalaye baghair ruk jata hai taake aadha install na ho.
 * Accounts/userData ko ye bilkul nahi chhoota.
 */
/** Chalti app ki asal install jagah (dusri disk ho to wahi). */
function installDirForExe(appExePath) {
  const exe = String(appExePath || '');
  if (!/\.exe$/i.test(exe)) return '';
  const dir = path.win32.dirname(exe);
  return dir && dir !== '.' ? dir : '';
}

function buildInstallHelperArgs(installerPath, pid, appExePath, logPath, { waitForAppClose = true, forceRun = true } = {}) {
  const safePath = String(installerPath).replace(/'/g, "''");
  const safeExe = String(appExePath || '').replace(/'/g, "''");
  const safeInstallDir = installDirForExe(appExePath).replace(/'/g, "''");
  const safePid = Math.max(1, Math.trunc(Number(pid) || process.pid));
  const safeLog = String(logPath || '').replace(/'/g, "''");
  // 0.1.12: helper har marhala JSON log mein likhta hai taake install
  // fail ho to agli dafa asal wajah screen par aaye, andaza nahi.
  const logFn = safeLog
    // 0.1.18 PAKKI KHAMI: Windows PowerShell 5.1 mein
    // Set-Content -Encoding UTF8 file ke shuru mein BOM likhta hai;
    // Node ka JSON.parse BOM par throw karta hai, is liye log maujood
    // honay ke bawajood app ko 'record nahi mila' nazar aata tha aur
    // asal wajah chhup jati thi. Ab bina BOM likho.
    ? `$logPath = '${safeLog}'; function WriteLog($stage, $code, $exe) { try { $j = @{ stage = $stage; installerExitCode = $code; relaunchedExe = $exe; at = (Get-Date).ToUniversalTime().ToString('o') } | ConvertTo-Json -Compress; [IO.File]::WriteAllText($logPath, $j, [Text.UTF8Encoding]::new($false)) } catch {} }`
    : `function WriteLog($stage, $code, $exe) {}`;
  // 0.1.8: installer ke khatam honay ka intezar (-Wait), phir app khud
  // wapas khulti hai. Pehle helper installer chala kar bhool jata tha,
  // is liye app band hokar wapas nahi khulti thi. Wapas kholne ke
  // ummeedwar: asal exe path, Desktop/Start Menu shortcut ka target
  // (fallback folder mein install ho to shortcut wahi point karta hai),
  // aur saath wali 'S Flow Studio*' folderon mein sab se nayi exe.
  // 0.1.20 side-by-side (Zafar demand: software khula rahe aur
  // update ho jaye): waitForAppClose=false par helper app band
  // honay ka intezar NAHI karta, installer foran chalata hai jo
  // nayi alag folder mein install karke shortcut/registry nayi
  // jagah kar deta hai. --force-run bhi nahi: template nayi exe
  // kholne ki koshish kare to single-instance lock par wo mar
  // jayegi aur purani window saamne aa jayegi. Agli dafa shortcut
  // se nayi version khulegi. Relaunch wala hissa bhi nahi chalta.
  if (!waitForAppClose) {
    const sideScript = [
      logFn,
      `WriteLog 'installer-running' $null $null`,
      safeInstallDir ? `$env:SFLOW_INSTALL_DIR = '${safeInstallDir}'` : `$env:SFLOW_INSTALL_DIR = $null`,
      `$inst = Start-Process -FilePath '${safePath}' -ArgumentList '/S','--updated','/currentuser' -PassThru`,
      `if (-not $inst.WaitForExit(600000)) { WriteLog 'installer-timeout' 3 $null; Stop-Process -Id $inst.Id -Force -ErrorAction SilentlyContinue } else { WriteLog 'installer-finished' $inst.ExitCode $null }`,
    ].join('; ');
    return ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', sideScript];
  }
  const script = [
    logFn,
    `WriteLog 'waiting-app-close' $null $null`,
    // 0.1.14: app quit par atak jaye to hamesha intezar nahi. Pehle
    // narmi se band karo, phir sirf usi ek PID ko roko (process tree
    // kabhi nahi, installer/helper kabhi nahi).
    `$deadline = (Get-Date).AddSeconds(45)`,
    `while ((Get-Process -Id ${safePid} -ErrorAction SilentlyContinue) -and ((Get-Date) -lt $deadline)) { Start-Sleep -Milliseconds 500 }`,
    `if (Get-Process -Id ${safePid} -ErrorAction SilentlyContinue) { try { $g = Get-Process -Id ${safePid} -ErrorAction Stop; if ($g.MainWindowHandle -ne 0) { [void]$g.CloseMainWindow() } } catch {}; Start-Sleep -Seconds 5 }`,
    `if (Get-Process -Id ${safePid} -ErrorAction SilentlyContinue) { Stop-Process -Id ${safePid} -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2 }`,
    `if (Get-Process -Id ${safePid} -ErrorAction SilentlyContinue) { WriteLog 'app-still-running' 2 $null; exit 2 }`,
    `Start-Sleep -Seconds 1`,
    // 0.1.15: asal install jagah installer ko env se do. /D= arg
    // spaces wali path par quotes ki wajah se toot sakta hai; env
    // har disk/folder (D:, E:, spaces) par pakka kaam karta hai.
    // Purana helper ye nahi bhejta tha, is liye installer registry
    // (HKCU/HKLM) se khud jagah dhoondhta hai — dono raaste hain.
    safeInstallDir ? `$env:SFLOW_INSTALL_DIR = '${safeInstallDir}'` : `$env:SFLOW_INSTALL_DIR = $null`,
    // --updated/--force-run: installer khud app wapas khole; /currentuser:
    // per-user install, elevation/UAC wala raasta kabhi nahi.
    `$inst = Start-Process -FilePath '${safePath}' -ArgumentList '/S','--updated'${forceRun ? ",'--force-run'" : ''},'/currentuser' -PassThru`,
    // 0.1.14: installer atak jaye (UAC/dialog) to helper hamesha latka
    // nahi rahega: 10 minute baad sirf installer PID roko, wajah log
    // karo, app wapas kholo taake user phansa na rahe.
    `if (-not $inst.WaitForExit(600000)) { WriteLog 'installer-timeout' 3 $null; Stop-Process -Id $inst.Id -Force -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2; $instCode = 3 } else { $instCode = $inst.ExitCode; WriteLog 'installer-finished' $instCode $null }`,
    `Start-Sleep -Seconds 2`,
    `$cands = @()`,
    // 0.1.14: shortcut path ke backslash pehle JS string mein gayab ho
    // jate thay, is liye shortcut target kabhi milta hi nahi tha.
    // Tartib: shortcut target pehle, phir asal exe. Nayi install
    // (fallback folder mein bhi) shortcut nayi jagah point karti hai;
    // purani exe pehle chunne se nayi install ke bawajood purana
    // version khul jata tha. Nakami par shortcut purana hi rehta hai.
    `try { $sh = New-Object -ComObject WScript.Shell; foreach ($lnk in @("$env:USERPROFILE\\Desktop\\S Flow Studio.lnk", "$env:APPDATA\\Microsoft\\Windows\\Start Menu\\Programs\\S Flow Studio.lnk")) { if (Test-Path $lnk) { $cands += $sh.CreateShortcut($lnk).TargetPath } } } catch {}`,
    `if ('${safeExe}') { $cands += '${safeExe}' }`,
    // 0.1.15: ummeedwaron mein sab se naya version chuno. Shortcut
    // purani disk par ho aur nayi install kahin aur, to purana
    // version kabhi wapas nahi khulega.
    `function SflowVer($p) { try { return [version](Get-Item -LiteralPath $p).VersionInfo.FileVersion } catch { return [version]'0.0' } }`,
    `$exe = $null; $bestVer = [version]'0.0'; foreach ($c in $cands) { if ($c -and (Test-Path $c)) { $v = SflowVer $c; if (-not $exe -or $v -gt $bestVer) { $exe = $c; $bestVer = $v } } }`,
    `if (-not $exe -and '${safeExe}') { $parent = Split-Path (Split-Path '${safeExe}' -Parent) -Parent; if ($parent) { $exe = @(Get-ChildItem -Path $parent -Directory -Filter 'S Flow Studio*' -ErrorAction SilentlyContinue | ForEach-Object { Join-Path $_.FullName 'S Flow Studio.exe' } | Where-Object { Test-Path $_ } | Sort-Object { (Get-Item $_).LastWriteTime } -Descending | Select-Object -First 1) } }`,
    // 0.1.19: chuni hui exe pehle se chal rahi ho (installer template
    // ne khol di ho) to dobara '--updated' launch mat bhejo — purani
    // app use dekh kar khud band ho jati thi aur wapas nahi khulti thi.
    `if ($exe) { $already = @(Get-CimInstance Win32_Process -Filter "Name='S Flow Studio.exe'" -ErrorAction SilentlyContinue | Where-Object { $_.ExecutablePath -eq $exe }); WriteLog 'relaunched' $instCode $exe; if ($already.Count -eq 0) { Start-Process -FilePath $exe -ArgumentList '--updated' } } else { WriteLog 'no-exe-found' $instCode $null }`,
  ].join('; ');
  return ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script];
}

/**
 * Update loop guard (0.1.8): ek version ki install koshish ho chuki ho
 * aur app phir bhi purane version par khule (install fail/fallback
 * shortcut purana), to har dafa khud band hokar wahi koshish dobara
 * nahi hogi. App chalti rahegi, wajah screen par hogi, aur user
 * "Dobara Try Karo" dabaye to force se ek koshish phir hogi.
 * attempt: { version, at (ms), count } | null
 */
// 0.1.20: 12 ghante wala guard Zafar ko phansa raha tha — 3
// koshishon ke baad poora din update ruk jati thi aur dobara
// kholne par wahi message aata tha. Ab guard sirf 30 minute:
// loop bhi nahi banega (side-by-side mein app band hi nahi
// hoti) aur update aadhe ghante baad khud dobara try hogi.
const LOOP_GUARD_MS = 30 * 60 * 1000; // purana naam, tests/compat
const AUTO_RETRY_MS = 2 * 60 * 1000;
const MAX_AUTO_ATTEMPTS = 3;
/**
 * 0.1.12 distribution guard:
 * - Naya version (attempt se alag) hamesha khud try hoga — guard kabhi
 *   naye version ko nahi rokta.
 * - Wahi version: pehli nakami ke 2 minute baad khud dobara koshish,
 *   zyada se zyada 3 koshishen. Us ke baad app band wala loop nahi;
 *   "Dobara Try Karo" (force) hamesha foran kaam karega.
 */
function decideAutoInstall({ attempt, version, now = Date.now(), force = false } = {}) {
  if (force) return { allowed: true, reason: 'force' };
  if (!attempt || attempt.version !== version) return { allowed: true, reason: 'new-version' };
  const count = Number(attempt.count || 1);
  const elapsed = now - Number(attempt.at || 0);
  if (count >= MAX_AUTO_ATTEMPTS && elapsed < LOOP_GUARD_MS) {
    return { allowed: false, reason: 'loop-guard', retryInMs: LOOP_GUARD_MS - elapsed };
  }
  if (elapsed < AUTO_RETRY_MS) {
    return { allowed: false, reason: 'just-tried', retryInMs: AUTO_RETRY_MS - elapsed };
  }
  return { allowed: true, reason: 'auto-retry' };
}
function nextAttemptRecord({ attempt, version, now = Date.now() } = {}) {
  const count = attempt && attempt.version === version ? Number(attempt.count || 0) + 1 : 1;
  return { version, at: now, count };
}

/** Helper log parho (kharab/na mile to null). */
function parseInstallLog(text) {
  try {
    // 0.1.18: purane helper ka BOM wala log bhi parho.
    const clean = typeof text === 'string' ? text.replace(/^\uFEFF/, '') : text;
    const parsed = typeof clean === 'string' ? JSON.parse(clean) : clean;
    if (parsed && typeof parsed.stage === 'string') return parsed;
  } catch (_) { /* ignore */ }
  return null;
}

/** Pichli install nakami ki asal wajah Roman Urdu mein, log se. */
function describeInstallFailure(log) {
  if (!log) return 'Installer ke baad app purane version par wapas khuli; wajah ka record nahi mila (helper shayad chala hi nahi ya antivirus ne roka).';
  if (log.stage === 'app-still-running') return 'Purani app waqt par band nahi hui, is liye installer chalaya hi nahi gaya.';
  if (log.stage === 'installer-running') return 'Installer chal raha tha lekin mukammal honay ka record nahi mila.';
  if (log.stage === 'waiting-app-close') return 'Installer helper purani app band honay ka intezar karte ruk gaya.';
  if (log.stage === 'installer-timeout') return 'Installer 10 minute atak gaya tha (shayad ijazat/UAC ya antivirus), is liye roka gaya; purani app mehfooz hai.';
  if (log.stage === 'no-exe-found') return `Installer chala (exit code ${log.installerExitCode}) lekin wapas kholne ke liye app ki file nahi mili.`;
  if (Number(log.installerExitCode) !== 0) return `Installer fail ho gaya (exit code ${log.installerExitCode}); purani app mehfooz hai.`;
  if (log.stage === 'relaunched') return 'Installer kamyab chala lekin app purane version par khuli — ho sakta hai shortcut purani folder par ho.';
  return `Install ka aakhri marhala: ${log.stage}.`;
}

/** 0.1.20: side-by-side install mukammal ho chuka hai? Log mein
 *  installer-finished/relaunched + exit 0 aur attempt wahi version
 *  ho to update tayyar hai — dobara install nahi, app band nahi. */
function isUpdateReady({ log, attempt, version } = {}) {
  if (!log || !attempt || attempt.version !== version) return false;
  return Number(log.installerExitCode) === 0
    && (log.stage === 'installer-finished' || log.stage === 'relaunched');
}

/** Installer launch: Windows par wait-helper ke through, warna seedha /S. */
function launchInstaller(installerPath, spawnImpl = spawn, {
  pid = process.pid,
  platform = process.platform,
  appExePath = process.execPath,
  logPath = null,
  sideBySide = false,
} = {}) {
  const isWindows = platform === 'win32';
  const child = isWindows
    ? spawnImpl('powershell.exe', buildInstallHelperArgs(installerPath, pid, appExePath, logPath, {
      waitForAppClose: !sideBySide, forceRun: !sideBySide,
    }), {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    })
    : spawnImpl(installerPath, ['/S'], {
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
  if (child && typeof child.unref === 'function') child.unref();
  return child;
}

/**
 * 0.1.18: helper asal mein chala ya nahi, app band honay se PEHLE
 * pakka karo. Pehle spawn ka async error (powershell na mile,
 * antivirus roke, script parse fail) koi sunta hi nahi tha: app
 * 'installing' maan kar band ho jati, koi log nahi banta tha, aur
 * wapas khulne par sirf 'record nahi mila' aata tha.
 * Ab: purana log pehle saaf, phir helper ke log likhne ya zinda
 * rehne ki tasdeeq. Helper foran mar jaye to error wapas — app
 * band nahi hogi, attempt record nahi hoga, asal wajah screen par.
 */
async function launchInstallerVerified(installerPath, spawnImpl = spawn, {
  pid = process.pid,
  platform = process.platform,
  appExePath = process.execPath,
  logPath = null,
  sideBySide = false,
  verifyMs = 2500,
  sleepImpl = sleep,
} = {}) {
  const effectiveLog = logPath || null;
  if (effectiveLog) { try { fs.unlinkSync(effectiveLog); } catch (_) { /* purana log nahi tha */ } }
  const child = launchInstaller(installerPath, spawnImpl, {
    pid, platform, appExePath, logPath: effectiveLog, sideBySide,
  });
  if (platform !== 'win32') return { ok: true, child };
  let spawnError = null;
  let exitCode = null;
  let exited = false;
  if (child && typeof child.on === 'function') {
    child.on('error', (err) => { spawnError = err; });
    child.on('exit', (code) => { exited = true; exitCode = code; });
  }
  const maxPolls = Math.max(1, Math.ceil(Math.max(0, verifyMs) / 200));
  for (let poll = 0; poll <= maxPolls; poll += 1) {
    if (spawnError) return { ok: false, child, error: spawnError };
    if (effectiveLog) {
      try {
        const log = parseInstallLog(fs.readFileSync(effectiveLog, 'utf8'));
        if (log) return { ok: true, child, log };
      } catch (_) { /* log abhi nahi bana */ }
    }
    if (exited) {
      return {
        ok: false, child,
        error: new Error(`Installer helper foran band ho gaya (exit code ${exitCode == null ? 'maloom nahi' : exitCode}); shayad antivirus ne PowerShell roka.`),
      };
    }
    if (poll >= maxPolls) break;
    // eslint-disable-next-line no-await-in-loop
    await sleepImpl(200);
  }
  // Helper zinda hai lekin log dheere ban raha hai (antivirus scan):
  // aage badho, helper app band honay ka intezar kar raha hoga.
  return { ok: true, child, logPending: true };
}

/**
 * Poora update flow: download -> verify -> installer launch.
 * Kabhi throw nahi karta; status object return karta hai.
 * state: 'downloading' (progress callback) | 'installing' | 'error'
 */
async function downloadAndInstallUpdate({
  download,
  version,
  destDir,
  fetchImpl = globalThis.fetch,
  onProgress,
  spawnImpl = spawn,
  launch = true,
  maxAttempts,
  retryDelayMs,
  sleepImpl,
  pid = process.pid,
  platform = process.platform,
  appExePath = process.execPath,
  installLogPath = null,
  sideBySide = false,
} = {}) {
  if (!download || !download.url) {
    return {
      state: 'error',
      message: 'Update ka download link maujood nahi hai.',
      percent: 0, mbDone: 0, mbTotal: 0, version: version || null, download: null,
    };
  }
  let downloadUrlOk = false;
  try { downloadUrlOk = new URL(download.url).protocol === 'https:'; } catch (_) { downloadUrlOk = false; }
  if (!downloadUrlOk || !Number.isInteger(download.size) || download.size <= 0 || !download.sha512) {
    return {
      state: 'error',
      message: 'Update ki maloomat mehfooz nahi hai (https link, size aur sha512 lazmi hain), is liye install nahi ki gayi.',
      percent: 0, mbDone: 0, mbTotal: 0, version: version || null, download: null,
    };
  }
  let destPath = path.join(destDir, installerFileName(download.url, version, download.fileName));
  try { fs.mkdirSync(destDir, { recursive: true }); } catch (_) { /* download par wajah aayegi */ }
  cleanupStalePartials(destDir, `${destPath}.part`);
  cleanupOldInstallers(destDir, destPath);
  // Pehle se download shuda sahi file maujood ho to dobara download nahi.
  if (fs.existsSync(destPath)) {
    const existingCheck = verifyDownload(destPath, {
      size: download.size != null ? download.size : null,
      sha512: download.sha512 || null,
    });
    if (!existingCheck.ok) {
      try { fs.unlinkSync(destPath); } catch (err) {
        if (isLockError(err)) destPath = destPath.replace(/\.exe$/i, `-${Date.now()}.exe`);
      }
    }
  }
  let downloadedPath = destPath;
  try {
    if (!fs.existsSync(destPath)) {
      const downloaded = await downloadFile({
        url: download.url,
        destPath,
        expectedSize: download.size != null ? download.size : null,
        maxAttempts, retryDelayMs, sleepImpl,
        fetchImpl,
      onProgress: (progress) => {
        if (typeof onProgress === 'function') {
          onProgress({
            state: 'downloading',
            message: progress.message || `Update download ho raha hai... ${progress.mbDone} MB`
              + (progress.mbTotal ? ` / ${progress.mbTotal} MB` : '')
              + (progress.percent ? ` (${progress.percent}%)` : ''),
            percent: progress.percent,
            mbDone: progress.mbDone,
            mbTotal: progress.mbTotal,
            version: version || null,
            download,
          });
        }
      },
      });
      downloadedPath = downloaded.destPath;
    }
  } catch (err) {
    const done = err.bytesDone || 0;
    return {
      state: 'error',
      message: `Update download pura nahi ho saka. Asal wajah: ${describeDownloadError(err)} Adhoori file mehfooz hai, Dobara Try par wahin se aage download hoga.`,
      percent: download.size ? Math.min(99, Math.floor((done / download.size) * 100)) : 0,
      mbDone: mb(done), mbTotal: download.size ? mb(download.size) : 0,
      version: version || null, download: null,
    };
  }
  destPath = downloadedPath;

  const verification = verifyDownload(destPath, {
    size: download.size != null ? download.size : null,
    sha512: download.sha512 || null,
  });
  if (!verification.ok) {
    try { fs.unlinkSync(destPath); } catch (_) { /* ignore */ }
    try { fs.unlinkSync(`${destPath}.part`); } catch (_) { /* ignore */ }
    return {
      state: 'error',
      message: `Download ki hui update file sahi verify nahi hui, is liye install nahi ki gayi. Asal wajah: ${verification.errors.join(' ')} Kharab file saaf kar di hai, Dobara Try par fresh download hoga.`,
      percent: 0, mbDone: 0, mbTotal: 0, version: version || null, download: null,
    };
  }

  if (launch) {
    try {
      const launched = await launchInstallerVerified(destPath, spawnImpl, {
        pid, platform, appExePath, sideBySide,
        logPath: installLogPath || path.join(destDir, 'update-install-result.json'),
        sleepImpl: sleepImpl || sleep,
      });
      if (!launched.ok) throw launched.error || new Error('Installer helper nahi chala.');
    } catch (err) {
      return {
        state: 'error',
        message: `Update installer chalna shuru nahi ho saka. Asal wajah: ${describeDownloadError(err)} App dobara khol kar koshish karein.`, 
        percent: 100, mbDone: 0, mbTotal: 0, version: version || null, download: null,
      };
    }
  }
  return {
    state: 'installing',
    message: (sideBySide
      ? `Update ${version || ''} peeche lag raha hai, software khula rahega. Lag jane par band karke dobara kholo ge to nayi version khulegi.`
      : `Update ${version || ''} install ho raha hai. App thodi dair band hokar naye version mein khud wapas khul jayegi, kuch na karein.`).replace('  ', ' '),
    percent: 100,
    mbDone: download.size ? mb(download.size) : 0,
    mbTotal: download.size ? mb(download.size) : 0,
    version: version || null,
    download,
    installerPath: destPath,
    installLogPath: installLogPath || path.join(destDir, 'update-install-result.json'),
  };
}

module.exports = {
  DEFAULT_TIMEOUT_MS,
  mb,
  sha512Matches,
  verifySha512,
  verifyDownload,
  installerFileName,
  fetchManifest,
  checkForUpdate,
  nextRetryDelayMs,
  describeDownloadError,
  cleanupStalePartials,
  cleanupOldInstallers,
  downloadFile,
  buildInstallHelperArgs,
  installDirForExe,
  launchInstaller,
  launchInstallerVerified,
  LOOP_GUARD_MS,
  AUTO_RETRY_MS,
  MAX_AUTO_ATTEMPTS,
  sourceNameFor,
  parseInstallLog,
  describeInstallFailure,
  decideAutoInstall,
  isUpdateReady,
  nextAttemptRecord,
  downloadAndInstallUpdate,
};
