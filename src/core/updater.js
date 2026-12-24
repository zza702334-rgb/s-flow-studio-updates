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
  if (!expected) return true; // manifest mein na ho to check skip
  let data;
  try {
    data = fsImpl.readFileSync(filePath);
  } catch (_) {
    return false;
  }
  return sha512Matches(data, expected);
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
  if (size != null && stat.size !== size) {
    errors.push(`Download ka size sahi nahi hai (mila ${stat.size}, chahiye tha ${size}).`);
  }
  if (sha512 && !verifySha512(filePath, sha512, fsImpl)) {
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
      headers: { accept: 'application/json' },
    });
    if (!response || !response.ok) {
      throw new Error(`Update server ne jawab nahi diya (status ${response ? response.status : 'maloom nahi'}).`);
    }
    return await response.json();
  } finally {
    clearTimeout(timer);
  }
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
  url = UPDATE_MANIFEST_URL,
  fetchImpl = globalThis.fetch,
  timeoutMs = DEFAULT_TIMEOUT_MS,
} = {}) {
  try {
    const manifest = await fetchManifest({ url, fetchImpl, timeoutMs });
    const decision = decideUpdate(manifest, currentVersion);
    if (decision.available) {
      return {
        state: 'available',
        message: `Server se connect hai. ${decision.message}`,
        percent: 0,
        mbDone: 0,
        mbTotal: decision.download.size ? mb(decision.download.size) : 0,
        version: decision.version,
        serverVersion: decision.serverVersion || decision.version,
        connected: true,
        mandatory: decision.mandatory === true,
        download: decision.download,
      };
    }
    if (decision.reason === 'invalid-manifest') {
      return {
        state: 'error',
        message: 'Server se connect ho gaya lekin update ki maloomat sahi nahi aayi. Kuch dair baad dobara koshish hogi.',
        percent: 0,
        mbDone: 0,
        mbTotal: 0,
        version: null,
        serverVersion: null,
        connected: true,
        mandatory: false,
        download: null,
      };
    }
    // published=false ya pehle se latest: connected, koi update offer nahi.
    return {
      state: 'connected',
      message: decision.reason === 'not-published'
        ? `Server se connect hai (server version ${decision.serverVersion}). Abhi koi naya update published nahi hai.`
        : `Server se connect hai (server version ${decision.serverVersion}). ${decision.message}`,
      percent: 0,
      mbDone: 0,
      mbTotal: 0,
      version: decision.version,
      serverVersion: decision.serverVersion || decision.version,
      connected: true,
      mandatory: false,
      download: null,
    };
  } catch (_) {
    // Offline / server band — khamosh status, app aaram se chalti rahe,
    // main process backoff retry schedule kar deta hai.
    return {
      state: 'offline',
      message: 'Update server se connect nahi ho saka. Internet aate hi khud dobara check ho jayega.',
      percent: 0,
      mbDone: 0,
      mbTotal: 0,
      version: null,
      serverVersion: null,
      connected: false,
      mandatory: false,
      download: null,
    };
  }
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

/**
 * File download karta hai, progress callback ke saath:
 * onProgress({ percent, mbDone, mbTotal, bytesDone, bytesTotal })
 * Stream available ho to stream, warna poora buffer (tests ke liye).
 */
async function downloadFile({ url, destPath, fetchImpl = globalThis.fetch, onProgress } = {}) {
  const response = await fetchImpl(url);
  if (!response || !response.ok) {
    throw new Error(`Download shuru nahi ho saka (status ${response ? response.status : 'maloom nahi'}).`);
  }
  const totalHeader = response.headers && typeof response.headers.get === 'function'
    ? response.headers.get('content-length')
    : null;
  const bytesTotal = totalHeader ? parseInt(totalHeader, 10) || 0 : 0;
  fs.mkdirSync(path.dirname(destPath), { recursive: true });

  const report = (bytesDone) => {
    if (typeof onProgress !== 'function') return;
    onProgress({
      percent: bytesTotal > 0 ? Math.min(100, Math.round((bytesDone / bytesTotal) * 100)) : 0,
      mbDone: mb(bytesDone),
      mbTotal: bytesTotal > 0 ? mb(bytesTotal) : 0,
      bytesDone,
      bytesTotal,
    });
  };

  let bytesDone = 0;
  if (response.body && typeof response.body.getReader === 'function') {
    const reader = response.body.getReader();
    const chunks = [];
    for (;;) {
      // eslint-disable-next-line no-await-in-loop
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
      bytesDone += value.length;
      report(bytesDone);
    }
    fs.writeFileSync(destPath, Buffer.concat(chunks));
  } else if (typeof response.arrayBuffer === 'function') {
    const buffer = Buffer.from(await response.arrayBuffer());
    bytesDone = buffer.length;
    fs.writeFileSync(destPath, buffer);
    report(bytesDone);
  } else {
    throw new Error('Download ka jawab samajh nahi aaya.');
  }
  return { destPath, bytesDone, bytesTotal };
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
function buildInstallHelperArgs(installerPath, pid) {
  const safePath = String(installerPath).replace(/'/g, "''");
  const safePid = Math.max(1, Math.trunc(Number(pid) || process.pid));
  const script = [
    `$deadline = (Get-Date).AddSeconds(120)`,
    `while ((Get-Process -Id ${safePid} -ErrorAction SilentlyContinue) -and ((Get-Date) -lt $deadline)) { Start-Sleep -Milliseconds 500 }`,
    `if (Get-Process -Id ${safePid} -ErrorAction SilentlyContinue) { exit 2 }`,
    `Start-Sleep -Seconds 2`,
    `Start-Process -FilePath '${safePath}' -ArgumentList '/S'`,
  ].join('; ');
  return ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', script];
}

/** Installer launch: Windows par wait-helper ke through, warna seedha /S. */
function launchInstaller(installerPath, spawnImpl = spawn, {
  pid = process.pid,
  platform = process.platform,
} = {}) {
  const isWindows = platform === 'win32';
  const child = isWindows
    ? spawnImpl('powershell.exe', buildInstallHelperArgs(installerPath, pid), {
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
  pid = process.pid,
  platform = process.platform,
} = {}) {
  if (!download || !download.url) {
    return {
      state: 'error',
      message: 'Update ka download link maujood nahi hai.',
      percent: 0, mbDone: 0, mbTotal: 0, version: version || null, download: null,
    };
  }
  const destPath = path.join(destDir, installerFileName(download.url, version, download.fileName));
  try {
    await downloadFile({
      url: download.url,
      destPath,
      fetchImpl,
      onProgress: (progress) => {
        if (typeof onProgress === 'function') {
          onProgress({
            state: 'downloading',
            message: `Update download ho raha hai... ${progress.mbDone} MB`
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
  } catch (_) {
    try { fs.unlinkSync(destPath); } catch (_) { /* ignore */ }
    return {
      state: 'error',
      message: 'Update download nahi ho saka. Internet check karke dobara koshish karein.',
      percent: 0, mbDone: 0, mbTotal: 0, version: version || null, download: null,
    };
  }

  const verification = verifyDownload(destPath, {
    size: download.size != null ? download.size : null,
    sha512: download.sha512 || null,
  });
  if (!verification.ok) {
    try { fs.unlinkSync(destPath); } catch (_) { /* ignore */ }
    return {
      state: 'error',
      message: 'Download ki hui update file sahi verify nahi hui, is liye install nahi ki gayi. Dobara koshish karein.',
      percent: 0, mbDone: 0, mbTotal: 0, version: version || null, download: null,
    };
  }

  if (launch) {
    try {
      launchInstaller(destPath, spawnImpl, { pid, platform });
    } catch (_) {
      return {
        state: 'error',
        message: 'Update installer chalna shuru nahi ho saka. App dobara khol kar koshish karein.',
        percent: 100, mbDone: 0, mbTotal: 0, version: version || null, download: null,
      };
    }
  }
  return {
    state: 'installing',
    message: `Update ${version || ''} install ho raha hai. App band ho kar naye version mein khulegi.`.replace('  ', ' '),
    percent: 100,
    mbDone: download.size ? mb(download.size) : 0,
    mbTotal: download.size ? mb(download.size) : 0,
    version: version || null,
    download,
    installerPath: destPath,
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
  downloadFile,
  buildInstallHelperArgs,
  launchInstaller,
  downloadAndInstallUpdate,
};
