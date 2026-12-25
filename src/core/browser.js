'use strict';

/**
 * S Flow Studio — har account ke liye alag Chrome/Edge profile.
 *
 * User khud Flow par login karta hai; app password kabhi nahi parhti,
 * kabhi store nahi karti. Har account ka apna --user-data-dir hota hai,
 * is liye cookies/login/credits har profile mein alag rehte hain.
 * Koi auto account switching nahi hoti — jo account user khole, wahi khulta hai.
 */

const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');

const FLOW_URL = 'https://flow.google.com/?pli=1';

/** Windows par Chrome ke standard maqamat (registry-free checks). */
function chromeCandidatePaths(env = process.env, platform = process.platform) {
  if (platform !== 'win32') {
    return ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  }
  const roots = [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean);
  return roots.map((root) => path.win32.join(root, 'Google', 'Chrome', 'Application', 'chrome.exe'));
}

/** Windows par Edge ke standard maqamat. */
function edgeCandidatePaths(env = process.env, platform = process.platform) {
  if (platform !== 'win32') {
    return ['/usr/bin/microsoft-edge', '/usr/bin/microsoft-edge-stable'];
  }
  const roots = [env['ProgramFiles(x86)'], env.ProgramFiles, env.LOCALAPPDATA].filter(Boolean);
  return roots.map((root) => path.win32.join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
}

/** Pehle Chrome, phir Edge. Na mile to null. */
function findBrowser({ env = process.env, platform = process.platform, existsSync = fs.existsSync } = {}) {
  for (const candidate of chromeCandidatePaths(env, platform)) {
    if (existsSync(candidate)) return { kind: 'chrome', path: candidate };
  }
  for (const candidate of edgeCandidatePaths(env, platform)) {
    if (existsSync(candidate)) return { kind: 'edge', path: candidate };
  }
  return null;
}

const BROWSER_NOT_FOUND_MESSAGE = 'Is computer par Google Chrome ya Microsoft Edge nahi mila. '
  + 'Flow kholne ke liye pehle Chrome install karein, phir dobara koshish karein.';

/** Profile launch arguments — pure function, testable. */
function buildLaunchArgs({ profileDir, url = FLOW_URL, debugPort }) {
  if (!profileDir) throw new Error('Profile folder maloom nahi hai.');
  const args = [
    `--user-data-dir=${profileDir}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--start-maximized',
  ];
  // Generation isi profile se peeche chalti hai, is liye Add Account wala
  // Chrome bhi debugging port ke saath khulta hai (sirf 127.0.0.1).
  if (debugPort) args.push(`--remote-debugging-port=${debugPort}`, '--remote-allow-origins=*');
  args.push(url);
  return args;
}

/**
 * Chrome Preferences mein download folder merge karta hai.
 * Baaki tamam settings waisi ki waisi rehti hain — kuch clobber nahi hota.
 */
function mergeDownloadPrefs(existingPrefs, downloadDir) {
  const base = existingPrefs && typeof existingPrefs === 'object' && !Array.isArray(existingPrefs)
    ? existingPrefs
    : {};
  const download = base.download && typeof base.download === 'object' && !Array.isArray(base.download)
    ? base.download
    : {};
  return {
    ...base,
    download: {
      ...download,
      default_directory: downloadDir,
      prompt_for_download: false,
    },
  };
}

/**
 * Profile ke Default/Preferences mein download dir likhta hai.
 * - Preferences maujood na ho: nayi ban jati hai (sirf download hissa).
 * - Preferences corrupt ho: haath nahi lagata, { ok:false } return karta hai
 *   (user ki browser settings kharab karna download folder se zyada bura hai).
 * Likhna atomic hai (tmp + rename).
 */
function writeDownloadPreference(profileDir, downloadDir, fsImpl = fs) {
  const defaultDir = path.join(profileDir, 'Default');
  const prefsPath = path.join(defaultDir, 'Preferences');
  let existing = {};
  try {
    const text = fsImpl.readFileSync(prefsPath, 'utf8');
    existing = JSON.parse(text);
    if (!existing || typeof existing !== 'object' || Array.isArray(existing)) {
      return { ok: false, reason: 'preferences-format' };
    }
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      existing = {};
    } else if (err instanceof SyntaxError) {
      return { ok: false, reason: 'preferences-corrupt' };
    } else {
      return { ok: false, reason: 'preferences-unreadable' };
    }
  }
  try {
    fsImpl.mkdirSync(defaultDir, { recursive: true });
    const merged = mergeDownloadPrefs(existing, downloadDir);
    const tmpPath = `${prefsPath}.tmp-${process.pid}`;
    fsImpl.writeFileSync(tmpPath, JSON.stringify(merged), 'utf8');
    fsImpl.renameSync(tmpPath, prefsPath);
    return { ok: true, prefsPath };
  } catch (_) {
    return { ok: false, reason: 'preferences-write-failed' };
  }
}

/**
 * Chrome profile lock files — browser khula ho to ye maujood hoti hain.
 * Running status best-effort hai: dusri dafa launch karne par naya process
 * purane ko window de kar khud band ho jata hai, is liye sirf child process
 * par bharosa kaafi nahi; lock file dusra signal hai.
 */
function isProfileLocked(profileDir, existsSync = fs.existsSync) {
  return existsSync(path.join(profileDir, 'SingletonLock'))
    || existsSync(path.join(profileDir, 'lockfile'));
}

/** Per-account running tracker (best-effort). */
function createRunningTracker() {
  const running = new Map();
  return {
    markRunning(accountId, child) {
      running.set(accountId, child || true);
      if (child && typeof child.once === 'function') {
        child.once('exit', () => {
          if (running.get(accountId) === child) running.delete(accountId);
        });
        child.once('error', () => {
          if (running.get(accountId) === child) running.delete(accountId);
        });
      }
    },
    markStopped(accountId) {
      running.delete(accountId);
    },
    isRunning(accountId) {
      return running.has(accountId);
    },
    runningIds() {
      return [...running.keys()];
    },
  };
}

/**
 * Browser detached launch karta hai taake app band hone par bhi profile
 * window khuli rahe. Return: child process (ya spawn error par throw).
 */
function launchBrowser({ browserPath, profileDir, url = FLOW_URL, debugPort, spawnImpl = spawn }) {
  const args = buildLaunchArgs({ profileDir, url, debugPort });
  const child = spawnImpl(browserPath, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  if (child && typeof child.unref === 'function') child.unref();
  return child;
}

/**
 * Login save lagta hai ya nahi — sirf file ki MAUJOODGI aur size dekhta hai,
 * andar ki koi value kabhi nahi parhta. Chrome login cookies in files mein
 * rakhta hai; file ho aur khaali na ho to lagta hai login save hai.
 * Ye pakki login tasdeeq nahi hai, sirf nishani hai.
 */
function hasSavedLogin(profileDir, fsImpl = fs) {
  const candidates = [
    path.join(profileDir, 'Default', 'Network', 'Cookies'),
    path.join(profileDir, 'Default', 'Cookies'),
    path.join(profileDir, 'Default', 'Login Data'),
    // Embedded Electron partition layout: <partition>/Network/Cookies
    path.join(profileDir, 'Network', 'Cookies'),
    path.join(profileDir, 'Cookies'),
  ];
  for (const file of candidates) {
    try {
      const stat = fsImpl.statSync(file);
      if (stat && stat.size > 0) return true;
    } catch (_) { /* file nahi hai, agla dekho */ }
  }
  return false;
}

/**
 * 0.1.12 sach wali login nishani:
 * - 'chrome-account': Chrome Preferences mein account_info hai (Gmail
 *   profile mein laga hua) — pakki nishani, email kabhi bahar nahi jati.
 * - 'cookie-file': sirf Cookies file hai — Chrome Flow kholne par bhi
 *   ye file bana deta hai, login ke baghair bhi. Ye pakka connect NAHI.
 * - 'none': koi nishani nahi, login baqi hai.
 */
function loginEvidence(profileDir, fsImpl = fs) {
  try {
    const prefs = JSON.parse(fsImpl.readFileSync(
      path.join(profileDir, 'Default', 'Preferences'), 'utf8'));
    const info = prefs && prefs.account_info;
    if (Array.isArray(info) && info.some((x) => x && (x.email || x.gaia_id || x.account_id))) {
      return { saved: true, strength: 'chrome-account' };
    }
    if (prefs && prefs.signin && prefs.signin.allowed === true
      && prefs.profile && prefs.profile.gaia_id) {
      return { saved: true, strength: 'chrome-account' };
    }
  } catch (_) { /* Preferences na mile/kharab ho to cookie nishani dekho */ }
  if (hasSavedLogin(profileDir, fsImpl)) return { saved: true, strength: 'cookie-file' };
  return { saved: false, strength: 'none' };
}

/** Raaste ko muqable ke liye ek jaisa banao (slash + case farq khatam). */
function normalizePathForMatch(value) {
  return String(value || '').replace(/\\/g, '/').toLowerCase();
}

/**
 * Process command lines ke majmooe mein kya is profile dir ke saath
 * --user-data-dir wala browser chal raha hai? Pure function, testable.
 */
function commandLinesIncludeProfile(commandLinesText, profileDir) {
  if (!commandLinesText || !profileDir) return false;
  const needle = normalizePathForMatch(profileDir).replace(/\/+$/, '');
  return String(commandLinesText)
    .split(/\r?\n/)
    .some((line) => {
      const hay = normalizePathForMatch(line);
      if (!hay.includes('--user-data-dir')) return false;
      // Sirf poora path mile: '.../abc' ka needle '.../abc2' wali line par
      // false running (jhooti green light) nahi dena chahiye.
      let at = hay.indexOf(needle);
      while (at >= 0) {
        const after = hay[at + needle.length] || '';
        if (!/[a-z0-9-]/.test(after)) return true;
        at = hay.indexOf(needle, at + 1);
      }
      return false;
    });
}

/**
 * Chal rahe Chrome/Edge processes ki command lines lane ka hukm.
 * Windows: PowerShell + CIM (wmic purana ho chuka hai, istemal nahi).
 * Baaki: ps. Sirf command line parhi jati hai, koi data change nahi hota.
 */
function processListCommand(platform = process.platform) {
  if (platform === 'win32') {
    return {
      command: 'powershell.exe',
      args: [
        '-NoProfile', '-NonInteractive', '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='chrome.exe' OR Name='msedge.exe'\" | "
          + 'ForEach-Object { $_.CommandLine }',
      ],
    };
  }
  return { command: 'ps', args: ['-eo', 'args='] };
}

/**
 * Asal process check: profileDirs = { accountId: profileDir }.
 * Return: { ok, runningIds:Set } — ok=false matlab check nahi ho saka,
 * tab purane lock/tracker signal par bharosa karna hai, jhoot nahi bolna.
 */
function detectRunningProfiles(profileDirs, opts = {}) {
  const platform = opts.platform || process.platform;
  const execImpl = opts.execFileImpl || execFile;
  const { command, args } = processListCommand(platform);
  return new Promise((resolve) => {
    let settled = false;
    const done = (result) => { if (!settled) { settled = true; resolve(result); } };
    try {
      execImpl(command, args, { timeout: 8000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
        (err, stdout) => {
          if (err && !stdout) { done({ ok: false, runningIds: new Set() }); return; }
          const runningIds = new Set();
          for (const [accountId, dir] of Object.entries(profileDirs || {})) {
            if (commandLinesIncludeProfile(stdout, dir)) runningIds.add(accountId);
          }
          done({ ok: true, runningIds });
        });
    } catch (_) {
      done({ ok: false, runningIds: new Set() });
    }
  });
}

module.exports = {
  FLOW_URL,
  BROWSER_NOT_FOUND_MESSAGE,
  chromeCandidatePaths,
  edgeCandidatePaths,
  findBrowser,
  buildLaunchArgs,
  mergeDownloadPrefs,
  writeDownloadPreference,
  isProfileLocked,
  hasSavedLogin,
  loginEvidence,
  normalizePathForMatch,
  commandLinesIncludeProfile,
  processListCommand,
  detectRunningProfiles,
  createRunningTracker,
  launchBrowser,
};
