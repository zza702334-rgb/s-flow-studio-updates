'use strict';

/**
 * S Flow Studio — Electron main process (phase 1).
 *
 * - Har account ki alag Chrome/Edge profile (user khud Flow par login karta
 *   hai; password kabhi read/store nahi hota).
 * - Credits har account ke apne: 50/day, manual +/-, roz local date badalne
 *   par reset. Koi pooled balance nahi, koi auto account switching nahi.
 * - Cloudflare update server se fully connected:
 *   https://s-flow-studio-updates.zza702334.workers.dev/stable/latest.json
 *   Check startup par, internet wapas aane par (net online transition),
 *   PC sleep se jaagne par (powerMonitor resume), aur nakami par backoff
 *   retry (30s -> dugna -> zyada se zyada 30 minute) ke saath hota hai.
 *   published=false ho to status "connected" + server version dikhta hai,
 *   koi update offer nahi hoti. Update mile to download progress
 *   (MB/percent), size+sha512 verify, phir silent installer (/S).
 *   `taskkill /T` kabhi istemal nahi hota.
 * - 2K upscale teen mode: Server AI (asal plan, server lagne par), PC AI
 *   Real-ESRGAN (optional, halka/low-priority, khud kabhi shuru nahi hota),
 *   Fast ffmpeg (AI nahi).
 */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const os = require('os');

const accountsCore = require('./core/accounts');
const browserCore = require('./core/browser');
const libraryCore = require('./core/library');
const upscaleCore = require('./core/upscale');
const updaterCore = require('./core/updater');
const serverUpscaleCore = require('./core/serverUpscale');
const chromeFlowCore = require('./core/chromeFlow');
const flowAutomationCore = require('./core/flowAutomation');
const { CURRENT_VERSION, UPDATE_MANIFEST_URL, UPDATE_MANIFEST_URLS, isNewerVersion } = require('./core/version');

// Electron guard: tests / node --check mein electron maujood na ho to
// ye file require hone par crash nahi karti.
let electron = null;
try {
  // eslint-disable-next-line global-require
  electron = require('electron');
} catch (_) {
  electron = null;
}
const app = electron && typeof electron === 'object' ? electron.app : null;

if (!app) {
  module.exports = { CURRENT_VERSION, UPDATE_MANIFEST_URL };
} else {
  const {
    BrowserWindow, ipcMain, dialog, shell, net, powerMonitor, safeStorage, session,
  } = electron;

  // ---------------------------------------------------------------- paths
  const userDataDir = app.getPath('userData');
  const accountsFile = path.join(userDataDir, 'accounts.json');
  const settingsFile = path.join(userDataDir, 'settings.json');
  const profilesDir = path.join(userDataDir, 'profiles');
  const updatesDir = path.join(userDataDir, 'updates');
  const updateStateFile = path.join(userDataDir, 'update-state.json');

  // 0.1.8 loop guard: kis version ki install koshish kab hui, ye yaad
  // rehta hai. Install fail hokar app purane version par wapas khule to
  // har dafa khud band hokar wahi koshish dobara nahi hogi.
  function loadUpdateAttempt() {
    try {
      const parsed = JSON.parse(fs.readFileSync(updateStateFile, 'utf8'));
      if (parsed && typeof parsed.version === 'string' && Number.isFinite(parsed.at)) return parsed;
    } catch (_) { /* pehli dafa */ }
    return null;
  }
  function saveUpdateAttempt(attempt) {
    try {
      const tmpPath = `${updateStateFile}.tmp-${process.pid}`;
      fs.writeFileSync(tmpPath, JSON.stringify(attempt), 'utf8');
      fs.renameSync(tmpPath, updateStateFile);
    } catch (_) { /* guard save na ho to app rukni nahi chahiye */ }
  }
  function clearUpdateAttempt() {
    try { fs.unlinkSync(updateStateFile); } catch (_) { /* ignore */ }
  }

  function resolveLibraryDir() {
    try {
      const dir = path.join(app.getPath('documents'), 'S Flow Studio');
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    } catch (_) {
      const dir = path.join(userDataDir, 'library');
      fs.mkdirSync(dir, { recursive: true });
      return dir;
    }
  }
  const libraryDir = resolveLibraryDir();
  fs.mkdirSync(profilesDir, { recursive: true });

  function profileDirFor(accountId) {
    // accountId sirf apni banayi hui id hai; phir bhi path traversal rokna hai.
    const safeId = String(accountId).replace(/[^A-Za-z0-9-]/g, '');
    return path.join(profilesDir, safeId);
  }

  // ---------------------------------------------------------------- state
  let accounts = accountsCore.loadAccounts(accountsFile);
  let selectedId = null;
  const runningTracker = browserCore.createRunningTracker();
  let updateStatus = {
    state: 'idle',
    message: 'Update server se connection check ho raha hai...',
    percent: 0,
    mbDone: 0,
    mbTotal: 0,
    connected: false,
    serverVersion: null,
    version: null,
  };
  let mainWindow = null;
  let upscaleJob = null; // { child, input, output, cancelled }
  // Server AI settings: endpoint plain, API key safeStorage se encrypted
  // (agar available ho); key kabhi renderer ko wapas nahi jati, log nahi hoti.
  let serverEndpoint = '';
  let serverApiKey = '';
  let serverApiKeyEncrypted = null;
  // Multi-server list: [{ name, endpoint, token, tokenEncrypted }]
  // Tartib se try hote hain; limit/quota par agla server khud lagta hai.
  let upscaleServers = [];

  function decryptToken(enc) {
    try {
      if (enc && safeStorage && safeStorage.isEncryptionAvailable()) {
        return safeStorage.decryptString(Buffer.from(enc, 'base64'));
      }
    } catch (_) { /* ignore */ }
    return '';
  }
  function encryptToken(token) {
    try {
      if (token && safeStorage && safeStorage.isEncryptionAvailable()) {
        return safeStorage.encryptString(token).toString('base64');
      }
    } catch (_) { /* ignore */ }
    return null;
  }

  function loadSettings() {
    try {
      const parsed = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
      if (parsed && typeof parsed.selectedId === 'string') {
        selectedId = parsed.selectedId;
      }
      if (parsed && typeof parsed.serverEndpoint === 'string') {
        serverEndpoint = parsed.serverEndpoint;
      }
      if (parsed && typeof parsed.serverApiKeyEncrypted === 'string' && parsed.serverApiKeyEncrypted) {
        serverApiKeyEncrypted = parsed.serverApiKeyEncrypted;
        try {
          if (safeStorage && safeStorage.isEncryptionAvailable()) {
            serverApiKey = safeStorage.decryptString(Buffer.from(serverApiKeyEncrypted, 'base64'));
          }
        } catch (_) { serverApiKey = ''; }
      } else if (parsed && typeof parsed.serverApiKey === 'string') {
        serverApiKey = parsed.serverApiKey; // purana plain fallback
      }
      if (parsed && Array.isArray(parsed.upscaleServers)) {
        upscaleServers = parsed.upscaleServers
          .filter((x) => x && typeof x.endpoint === 'string')
          .map((x) => ({
            name: typeof x.name === 'string' && x.name ? x.name : 'Server',
            endpoint: x.endpoint,
            tokenEncrypted: typeof x.tokenEncrypted === 'string' ? x.tokenEncrypted : null,
            token: decryptToken(x.tokenEncrypted) || (typeof x.token === 'string' ? x.token : ''),
          }));
      }
      // Purani single-server setting ko list mein le aao (migration)
      if (!upscaleServers.length && serverEndpoint) {
        upscaleServers = [{
          name: 'Server 1', endpoint: serverEndpoint,
          token: serverApiKey, tokenEncrypted: serverApiKeyEncrypted,
        }];
      }
    } catch (_) { /* settings na milein to default chalega */ }
  }

  function saveSettings() {
    try {
      const tmpPath = `${settingsFile}.tmp-${process.pid}`;
      const data = {
        selectedId,
        upscaleServers: upscaleServers.map((x) => {
          const row = { name: x.name, endpoint: x.endpoint };
          // Token sirf encrypted save hota hai; encryption na mile to
          // token is session tak rehta hai, plain disk par kabhi nahi.
          if (x.tokenEncrypted) row.tokenEncrypted = x.tokenEncrypted;
          return row;
        }),
      };
      fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
      fs.renameSync(tmpPath, settingsFile);
    } catch (_) { /* settings save na ho to app rukni nahi chahiye */ }
  }

  function persistAccounts() {
    accounts = accountsCore.saveAccounts(accountsFile, accounts);
  }

  /** Roz ka reset: date badli ho to har account ke credits wapas 50. */
  function applyDailyResetIfNeeded() {
    const result = accountsCore.applyDailyReset(accounts, accountsCore.localDateString());
    if (result.changed) {
      accounts = result.accounts;
      persistAccounts();
      return true;
    }
    return false;
  }

  // Asal process check ka nateeja (Windows par Chrome/Edge command line mein
  // is profile ka --user-data-dir). Check kamyab ho to yehi sach hai;
  // na ho sake to lock file + tracker fallback hai.
  // 0.1.12: har account ka asal connect check (CDP se Flow page).
  // Green light sirf pakke login par; cookie file sirf nishani hai.
  const connectionById = new Map();
  let connectionProbeAt = 0;
  async function probeConnections() {
    if (Date.now() - connectionProbeAt < 12000) return;
    connectionProbeAt = Date.now();
    let changed = false;
    for (const a of accounts) {
      try {
        // eslint-disable-next-line no-await-in-loop
        const probe = await chromeFlowCore.probeAccountConnection({ accountId: a.id });
        const prev = connectionById.get(a.id);
        if (!prev || prev.state !== probe.state) changed = true;
        connectionById.set(a.id, probe);
      } catch (_) { /* check fail ho to purani halat rahe */ }
    }
    if (changed) broadcastState();
  }
  let processRunningIds = new Set();
  let processCheckOk = false;
  let processCheckInFlight = false;

  function isAccountRunning(accountId) {
    if (processCheckOk) return processRunningIds.has(accountId);
    return runningTracker.isRunning(accountId)
      || browserCore.isProfileLocked(profileDirFor(accountId));
  }

  async function refreshRunningStatus() {
    if (processCheckInFlight) return;
    processCheckInFlight = true;
    try {
      const dirs = {};
      for (const a of accounts) dirs[a.id] = profileDirFor(a.id);
      const result = await browserCore.detectRunningProfiles(dirs);
      const before = [...processRunningIds].sort().join(',');
      const wasOk = processCheckOk;
      processCheckOk = result.ok;
      if (result.ok) processRunningIds = result.runningIds;
      const after = [...processRunningIds].sort().join(',');
      if (before !== after || wasOk !== processCheckOk) broadcastState();
      probeConnections().catch(() => {});
    } catch (_) { /* status check fail ho to app rukni nahi chahiye */ }
    processCheckInFlight = false;
  }

  function buildState() {
    applyDailyResetIfNeeded();
    if (!accounts.some((a) => a.id === selectedId)) {
      selectedId = accounts.length ? accounts[0].id : null;
    }
    const runningIds = new Set(
      accounts.filter((a) => isAccountRunning(a.id)).map((a) => a.id),
    );
    const now = new Date();
    return {
      accounts: accounts.map((a) => ({
        id: a.id,
        name: a.name,
        credits: a.credits,
        running: runningIds.has(a.id),
        loginSaved: browserCore.hasSavedLogin(profileDirFor(a.id))
          || browserCore.hasSavedLogin(path.join(
            userDataDir, 'Partitions',
            'sflow-' + String(a.id).replace(/[^A-Za-z0-9-]/g, ''))),
        connection: (() => {
          const probe = connectionById.get(a.id);
          if (probe && probe.state === 'connected') return probe;
          if (probe && probe.state === 'login-baqi') return probe;
          const evidence = browserCore.loginEvidence(profileDirFor(a.id));
          if (evidence.strength === 'chrome-account') {
            return { state: 'connected', connected: true, chromeOpen: runningIds.has(a.id),
              label: 'Connect hai — Gmail profile mein laga hai' };
          }
          if (evidence.saved || browserCore.hasSavedLogin(path.join(
            userDataDir, 'Partitions',
            'sflow-' + String(a.id).replace(/[^A-Za-z0-9-]/g, '')))) {
            return { state: 'saved', connected: false, chromeOpen: runningIds.has(a.id),
              label: 'Login save lagta hai — pakka check Chrome khulne par hoga' };
          }
          if (probe && probe.chromeOpen) return probe;
          return { state: 'login-baqi', connected: false, chromeOpen: false,
            label: 'Login baqi hai — Chrome mein Gmail lagao' };
        })(),
        lastCreditUseDate: a.lastCreditUseDate || null,
        expectedRefreshDate: accountsCore.expectedRefreshDate(a),
      })),
      totals: {
        ...accountsCore.accountTotals(accounts, runningIds),
        connectedCount: accounts.filter((a) => {
          const c = connectionById.get(a.id);
          return (c && c.connected)
            || browserCore.loginEvidence(profileDirFor(a.id)).strength === 'chrome-account';
        }).length,
      },
      creditRefresh: {
        note: 'Credits refresh: pehli video banane ke agle din fresh 50 milte hain; bache hue credits agle din nahi jate.',
        appResetAt: accountsCore.nextLocalMidnight(now).toISOString(),
        appResetIn: accountsCore.formatCountdown(accountsCore.msUntilLocalMidnight(now)),
      },
      selectedId,
      library: libraryCore.listLibrary(libraryDir),
      version: CURRENT_VERSION,
      updateStatus: { ...updateStatus },
      serverSettings: {
        endpoint: upscaleServers.length ? upscaleServers[0].endpoint : '',
        hasKey: upscaleServers.length ? !!upscaleServers[0].token : false,
        servers: upscaleServers.map((x) => ({
          name: x.name, endpoint: x.endpoint, hasKey: !!x.token,
        })),
      },
    };
  }

  function broadcastState() {
    const state = buildState();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('sflow:state-changed', state);
    }
    return state;
  }

  function broadcastUpdateStatus() {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('sflow:update-status', { ...updateStatus });
    }
    broadcastState();
  }

  function setUpdateStatus(next) {
    updateStatus = { ...updateStatus, ...next };
    broadcastUpdateStatus();
    return { ...updateStatus };
  }

  // ------------------------------------------------------- update system
  // Server se fully connected rehne ka nizam:
  // startup check + online transition + resume + periodic/backoff retry.
  let updateCheckInFlight = false;
  let installPollTimer = null; // 0.1.20 side-by-side install ka result dekho
  let pendingForceUpdate = false; // Dobara Try in-flight check mein gum na ho
  let updateQuitScheduled = false;
  let updateFailureCount = 0;
  let updateTimer = null;
  let wasOnline = true;
  const PERIODIC_CHECK_MS = 60 * 60 * 1000; // connected ho to har ghante

  function scheduleUpdateCheck(delayMs) {
    if (updateTimer) clearTimeout(updateTimer);
    updateTimer = setTimeout(() => {
      runUpdateCheck().catch(() => { /* status pehle hi set ho chuka hota hai */ });
    }, delayMs);
    if (typeof updateTimer.unref === 'function') updateTimer.unref();
  }

  async function runUpdateCheck({ force = false } = {}) {
    if (updateCheckInFlight) {
      // 0.1.12: Dobara Try dabaye aur check pehle se chal raha ho to
      // force yaad rakho; maujooda check khatam hote hi force chalega.
      if (force) pendingForceUpdate = true;
      return { ...updateStatus };
    }
    updateCheckInFlight = true;
    try {
      setUpdateStatus({
        state: 'checking',
        message: 'Update server se connect karke check ho raha hai...',
        percent: 0,
        mbDone: 0,
        mbTotal: 0,
      });
      const result = await updaterCore.checkForUpdate({
        currentVersion: CURRENT_VERSION,
        urls: UPDATE_MANIFEST_URLS,
      });

      if (!result.connected) {
        // Offline: khamoshi se backoff retry, user ko tang nahi karna.
        const delay = updaterCore.nextRetryDelayMs(updateFailureCount);
        updateFailureCount += 1;
        setUpdateStatus({ ...result });
        scheduleUpdateCheck(delay);
        return { ...updateStatus };
      }

      updateFailureCount = 0;

      if (result.state !== 'available' || !result.download) {
        const oldAttempt = loadUpdateAttempt();
        if (!oldAttempt || !isNewerVersion(oldAttempt.version, CURRENT_VERSION)) {
          clearUpdateAttempt();
        }
        // Connected hai, server version maloom hai, koi update offer nahi
        // (published=false ya pehle se latest). Periodic recheck lagega.
        setUpdateStatus(result);
        scheduleUpdateCheck(PERIODIC_CHECK_MS);
        return { ...updateStatus };
      }

      // Loop guard: yehi version pehle try ho chuka ho aur app ab bhi
      // purani ho to khud band hokar dobara koshish nahi hogi. App
      // chalti rahegi, wajah screen par, Dobara Try se force hoga.
      const attempt = loadUpdateAttempt();
      // 0.1.20: side-by-side install pehle hi mukammal ho chuka ho
      // (log pakka) to dobara install nahi, app band nahi — sirf
      // batao ke agli dafa nayi version khulegi.
      let readyLog = null;
      try {
        readyLog = updaterCore.parseInstallLog(fs.readFileSync(
          path.join(updatesDir, 'update-install-result.json'), 'utf8'));
      } catch (_) { /* log nahi hai */ }
      if (updaterCore.isUpdateReady({ log: readyLog, attempt, version: result.version })) {
        setUpdateStatus({
          ...result,
          state: 'update-ready',
          connected: true,
          message: `Server se connect hai (${result.sourceName || 'update server'}). Update ${result.version} lag chuki hai. Software khula rahega; band karke dobara kholo ge to nayi version khulegi.`,
        });
        scheduleUpdateCheck(PERIODIC_CHECK_MS);
        return { ...updateStatus };
      }
      const guard = updaterCore.decideAutoInstall({
        attempt, version: result.version, force,
      });
      if (!guard.allowed) {
        // 0.1.12: server CONNECT hai, sirf install ruka hai — red error
        // nahi dikhega. Pichli nakami ki asal wajah helper log se.
        let failureReason = '';
        try {
          const log = updaterCore.parseInstallLog(fs.readFileSync(
            path.join(updatesDir, 'update-install-result.json'), 'utf8'));
          failureReason = updaterCore.describeInstallFailure(log);
        } catch (_) {
          failureReason = updaterCore.describeInstallFailure(null);
        }
        const retryNote = guard.reason === 'just-tried'
          ? ' Thodi dair mein khud dobara koshish hogi.'
          : ` Takreeban ${Math.max(1, Math.ceil((guard.retryInMs || 0) / 60000))} minute baad khud dobara koshish hogi.`;
        setUpdateStatus({
          ...result,
          state: 'update-blocked',
          connected: true,
          message: `Server se connect hai (${result.sourceName || 'update server'}). Update ${result.version} ki install koshish ho chuki hai lekin app ab bhi ${CURRENT_VERSION} par hai. Asal wajah: ${failureReason}${retryNote} "Dobara Try Karo" dabane par foran dobara download/install hoga. App band nahi hogi.`,
        });
        scheduleUpdateCheck(Math.min(guard.retryInMs || PERIODIC_CHECK_MS, PERIODIC_CHECK_MS));
        return { ...updateStatus };
      }

      // Naya published update: download (MB/percent) -> verify -> silent install.
      setUpdateStatus(result);
      const installResult = await updaterCore.downloadAndInstallUpdate({
        download: result.download,
        version: result.version,
        sideBySide: true,
        destDir: updatesDir,
        installLogPath: path.join(updatesDir, 'update-install-result.json'),
        onProgress: (progress) => setUpdateStatus({ ...progress, connected: true }),
      });
      setUpdateStatus({ ...installResult, connected: true, serverVersion: result.serverVersion });

      if (installResult.state === 'installing') {
        saveUpdateAttempt(updaterCore.nextAttemptRecord({
          attempt: loadUpdateAttempt(), version: result.version,
        }));
        // 0.1.20 (Zafar demand: software khula rahe aur update ho
        // jaye): app band NAHI hogi. Installer peeche nayi alag
        // folder mein install karke shortcut nayi jagah kar dega.
        // Helper log dekh kar natija screen par aayega; band karke
        // dobara kholne par nayi version khulegi. Pehli hop par
        // purani app (0.1.19 tak) khud band hoti hai, lekin
        // installer side-by-side hai is liye nayi app template se
        // ek dafa khul jayegi.
        if (installPollTimer) clearInterval(installPollTimer);
        let pollCount = 0;
        installPollTimer = setInterval(() => {
          pollCount += 1;
          let log = null;
          try {
            log = updaterCore.parseInstallLog(fs.readFileSync(
              path.join(updatesDir, 'update-install-result.json'), 'utf8'));
          } catch (_) { /* log abhi nahi */ }
          if (log && (log.stage === 'installer-finished' || log.stage === 'relaunched')) {
            clearInterval(installPollTimer); installPollTimer = null;
            if (Number(log.installerExitCode) === 0) {
              setUpdateStatus({
                state: 'update-ready', connected: true,
                serverVersion: result.serverVersion, version: result.version,
                percent: 100, mbDone: 0, mbTotal: 0,
                message: `Update ${result.version} lag gayi hai. Software khula rahega; band karke dobara kholo ge to nayi version khulegi.`,
              });
            } else {
              setUpdateStatus({
                state: 'error', connected: true,
                serverVersion: result.serverVersion, version: result.version,
                percent: 100, mbDone: 0, mbTotal: 0,
                message: `Update install nahi ho saka. Asal wajah: ${updaterCore.describeInstallFailure(log)} App band nahi hogi; "Dobara Try Karo" dabane par phir koshish hogi.`,
              });
            }
            scheduleUpdateCheck(PERIODIC_CHECK_MS);
          } else if (log && (log.stage === 'installer-failed' || log.stage === 'installer-timeout')) {
            clearInterval(installPollTimer); installPollTimer = null;
            setUpdateStatus({
              state: 'error', connected: true,
              serverVersion: result.serverVersion, version: result.version,
              percent: 100, mbDone: 0, mbTotal: 0,
              message: `Update install nahi ho saka. Asal wajah: ${updaterCore.describeInstallFailure(log)} App band nahi hogi; "Dobara Try Karo" dabane par phir koshish hogi.`,
            });
            scheduleUpdateCheck(PERIODIC_CHECK_MS);
          } else if (pollCount >= 144) { // 12 minute
            clearInterval(installPollTimer); installPollTimer = null;
            scheduleUpdateCheck(PERIODIC_CHECK_MS);
          }
        }, 5000);
        if (typeof installPollTimer.unref === 'function') installPollTimer.unref();
      } else {
        scheduleUpdateCheck(updaterCore.nextRetryDelayMs(updateFailureCount));
        updateFailureCount += 1;
      }
      return { ...updateStatus };
    } catch (err) {
      // 0.1.8: update check ki koi bhi ghalti app band nahi karegi.
      try {
        setUpdateStatus({
          state: 'error',
          message: `Update check mein masla aaya (${String((err && err.message) || err).slice(0, 160)}). App band nahi hogi, aaram se chalti rahegi; kuch dair baad khud dobara check hoga.`,
          connected: false,
        });
      } catch (_) { /* status bhi na lage to bhi app chalti rahe */ }
      scheduleUpdateCheck(updaterCore.nextRetryDelayMs(updateFailureCount));
      updateFailureCount += 1;
      return { ...updateStatus };
    } finally {
      updateCheckInFlight = false;
      if (pendingForceUpdate) {
        pendingForceUpdate = false;
        setTimeout(() => { runUpdateCheck({ force: true }).catch(() => {}); }, 300);
      }
    }
  }

  function watchConnectivity() {
    try {
      wasOnline = net.isOnline();
    } catch (_) {
      wasOnline = true;
    }
    // Internet wapas aane ka pata: halki polling, sirf transition par check.
    const onlineTimer = setInterval(() => {
      let online = wasOnline;
      try { online = net.isOnline(); } catch (_) { /* ignore */ }
      if (online && !wasOnline) {
        updateFailureCount = 0;
        scheduleUpdateCheck(1000);
      }
      wasOnline = online;
    }, 15000);
    if (typeof onlineTimer.unref === 'function') onlineTimer.unref();

    // PC sleep se jaage to foran check.
    try {
      powerMonitor.on('resume', () => {
        updateFailureCount = 0;
        scheduleUpdateCheck(2000);
      });
    } catch (_) { /* powerMonitor har platform par nahi hota */ }
  }

  // ------------------------------------------------------------- upscale
  function sendUpscaleProgress(payload) {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('sflow:upscale-progress', payload);
    }
  }

  /* Ek child process chalao, stderr jama karo, progress callback do.
     Cancel par job.child kill hota hai aur promise cancelled se reject. */
  function runChild(job, command, args, onStderr) {
    return new Promise((resolve, reject) => {
      let child;
      try {
        child = spawn(command, args, { windowsHide: true });
      } catch (err) {
        reject(err);
        return;
      }
      job.child = child;
      if (job.lowPriority && child.pid) {
        try { os.setPriority(child.pid, os.constants.priority.PRIORITY_BELOW_NORMAL); } catch (_) { /* ignore */ }
      }
      job.stderrTail = '';
      const collect = (chunk) => {
        const text = chunk.toString();
        job.stderrTail = (job.stderrTail + text).slice(-6000);
        if (onStderr) onStderr(text);
      };
      if (child.stderr) child.stderr.on('data', collect);
      if (child.stdout) child.stdout.on('data', collect);
      child.on('error', reject);
      child.on('close', (code) => {
        if (job.child === child) job.child = null;
        if (job.cancelled) {
          const err = new Error('cancelled');
          err.cancelled = true;
          reject(err);
        } else if (code === 0) {
          resolve({ code, stderr: job.stderrTail });
        } else {
          const err = new Error(`exit ${code}`);
          err.code = code;
          err.stderr = job.stderrTail;
          reject(err);
        }
      });
    });
  }

  function countPng(dir) {
    try {
      return fs.readdirSync(dir).filter((f) => f.endsWith('.png')).length;
    } catch (_) {
      return 0;
    }
  }

  function startUpscale(inputPath, mode) {
    if (upscaleJob) {
      throw new Error('Ek video pehle se 2K ho rahi hai. Us ke mukammal hone ka intezar karein ya cancel karein.');
    }
    if (!inputPath || !libraryCore.isVideoFile(inputPath)) {
      throw new Error('2K karne ke liye sahi video file chunein (mp4, webm, mov ya mkv).');
    }
    if (!fs.existsSync(inputPath)) {
      throw new Error('Video file nahi mili. Shayad file move ya delete ho gayi hai.');
    }
    if (!libraryCore.isPathInsideDir(inputPath, libraryDir)) {
      throw new Error('Upscale ke liye pehle video Library mein import karein, phir wahan se chunein.');
    }
    const serverMode = mode === 'server' || mode === 'server-2k' || mode === 'server-4k' || mode == null;
    const serverTarget = String(mode || '').endsWith('4k') ? '4K' : '2K';
    const aiMode = String(mode || '').startsWith('pc-') || mode === 'ai';
    const pcMode = upscaleCore.pcAiMode(String(mode || '').includes('full') ? 'full' : 'halka');
    const output = upscaleCore.uniqueOutputPath(inputPath, fs.existsSync, serverTarget === '4K' ? '_4K' : '_2K');
    const ffmpeg = upscaleCore.resolveFfmpegBinary({
      platform: process.platform,
      resourcesPath: process.resourcesPath || '',
    });
    const esrgan = aiMode
      ? upscaleCore.resolveRealesrganBinary({
        platform: process.platform,
        resourcesPath: process.resourcesPath || '',
      })
      : null;
    if (aiMode && !esrgan) {
      throw new Error(upscaleCore.AI_NOT_AVAILABLE_MESSAGE);
    }
    if (serverMode && !upscaleServers.some((x) => serverUpscaleCore.normalizeEndpoint(x.endpoint))) {
      throw new Error(serverUpscaleCore.NO_SERVER_MESSAGE);
    }

    const job = {
      child: null, input: inputPath, output, cancelled: false,
      durationSec: null, stderrTail: '', mode: serverMode ? 'server' : aiMode ? 'ai' : 'fast',
      lowPriority: aiMode && pcMode.lowPriority, abort: null, paused: false, pcMode: pcMode.id,
      tmpDir: null, pollTimer: null,
    };
    upscaleJob = job;

    const progress = (percent, message) => sendUpscaleProgress({
      state: 'running', percent, input: inputPath, output, outputPath: output,
      mode: job.mode, message,
    });
    progress(0, serverMode ? `Server AI ${serverTarget}: video server ko bheji ja rahi hai...` : aiMode ? `PC AI ${serverTarget} ${pcMode.id === 'halka' ? 'Halka' : 'Full'} mode shuru ho gaya hai...` : 'Fast 2K shuru ho gaya hai (AI nahi hai)...');

    const ffmpegProgress = (stage) => (text) => {
      if (!job.durationSec) job.durationSec = upscaleCore.parseDurationSeconds(text);
      for (const line of text.split(/\r?\n|\r/)) {
        const p = upscaleCore.parseFfmpegProgress(line, job.durationSec);
        if (p && p.percent != null) {
          const overall = stage === 'fast'
            ? p.percent
            : upscaleCore.stageProgress(stage, p.percent / 100);
          progress(overall, stage === 'extract'
            ? 'AI 2K: video ke frames nikal rahe hain...'
            : stage === 'encode'
              ? 'AI 2K: video dobara ban rahi hai, awaz ke saath...'
              : `Fast 2K ho raha hai... ${p.percent}%`);
        }
      }
    };

    (async () => {
      try {
        if (serverMode) {
          job.abort = new AbortController();
          const attemptOnServer = async (server) => {
            const label = server.name || 'Server';
            const healthy = await serverUpscaleCore.checkHealth(server.endpoint, job.abort.signal);
            if (!healthy) {
              const e = new Error('health-fail');
              e.code = 'ECONNREFUSED';
              e.userMessage = `${label} se connection nahi ho saka.`;
              throw e;
            }
            progress(1, `${label} par Server AI ${serverTarget} shuru ho raha hai...`);
            const { id: jobId } = await serverUpscaleCore.uploadVideo({
              endpoint: server.endpoint, apiKey: server.token, filePath: inputPath,
              target: serverTarget, signal: job.abort.signal,
              onProgress: (pct) => progress(pct, `${label}: video upload ho rahi hai...`),
            });
            progress(16, `${label}: server par AI kaam shuru ho gaya hai...`);
            for (;;) {
              if (job.cancelled) { const e = new Error('cancelled'); e.cancelled = true; throw e; }
              await new Promise((r) => setTimeout(r, 2000));
              const raw = await serverUpscaleCore.requestJson(
                serverUpscaleCore.jobUrls(server.endpoint, jobId).status,
                { apiKey: server.token, signal: job.abort.signal },
              );
              const st = serverUpscaleCore.parseJobStatus(raw);
              if (!st) throw new Error('Server ka jawab samajh nahi aaya.');
              if (st.status === 'error') {
                const e = new Error(st.error || 'server-error');
                e.detail = st.error;
                e.userMessage = st.error
                  ? `${label} par AI upscale fail ho gaya: ${st.error}`
                  : `${label} par AI upscale fail ho gaya.`;
                throw e;
              }
              progress(serverUpscaleCore.serverProgress(st.status, st.progress),
                st.stageMessage
                  ? `${label}: ${st.stageMessage}`
                  : st.status === 'queued'
                    ? `${label}: line mein hai, intezar karein...`
                    : `${label}: AI se video bana raha hai...`);
              if (st.status === 'done') break;
            }
            await serverUpscaleCore.downloadResult({
              endpoint: server.endpoint, apiKey: server.token, jobId,
              outputPath: output, signal: job.abort.signal,
              onProgress: (pct) => progress(pct, `${label}: tayyar video download ho rahi hai...`),
            });
          };
          await serverUpscaleCore.runWithFallback(
            upscaleServers, attemptOnServer,
            (nextServer) => progress(1,
              `Pehla server limit/masle par ruk gaya, ab ${nextServer.name || 'agla server'} try ho raha hai...`),
          );
        } else if (!aiMode) {
          let info = { width: null, height: null };
          try {
            await runChild(job, ffmpeg.path, ['-hide_banner', '-i', inputPath]);
          } catch (err) {
            if (err.cancelled) throw err;
            info = upscaleCore.parseVideoInfo(err.stderr || job.stderrTail);
            job.durationSec = upscaleCore.parseDurationSeconds(err.stderr || job.stderrTail);
          }
          await runChild(job, ffmpeg.path,
            upscaleCore.buildUpscaleArgs({
              input: inputPath, output, width: info.width, height: info.height,
            }),
            ffmpegProgress('fast'));
        } else {
          // Probe: size/fps/duration maloom karo (ffmpeg -i, exit code ignore)
          let info = { width: null, height: null, fps: null };
          try {
            await runChild(job, ffmpeg.path, ['-hide_banner', '-i', inputPath]);
          } catch (err) {
            if (err.cancelled) throw err;
            const text = err.stderr || job.stderrTail;
            info = upscaleCore.parseVideoInfo(text);
            job.durationSec = upscaleCore.parseDurationSeconds(text);
          }
          const scale = upscaleCore.chooseAiScale(info.width, info.height, serverTarget);

          job.tmpDir = fs.mkdtempSync(path.join(userDataDir, 'upscale-tmp-'));
          const framesIn = path.join(job.tmpDir, 'frames-in');
          const framesOut = path.join(job.tmpDir, 'frames-out');
          fs.mkdirSync(framesIn, { recursive: true });
          fs.mkdirSync(framesOut, { recursive: true });

          await runChild(job, ffmpeg.path,
            upscaleCore.buildExtractFramesArgs({ input: inputPath, framesDir: framesIn }),
            ffmpegProgress('extract'));
          const totalFrames = countPng(framesIn);
          if (!totalFrames) {
            throw new Error('Video se frames nahi nikal sake. Dusri video try karein.');
          }

          progress(10, `PC AI ${serverTarget}: Real-ESRGAN ${totalFrames} frames ko AI se bara kar raha hai (${pcMode.label})...`);
          const frameNames = fs.readdirSync(framesIn).filter((f) => f.endsWith('.png')).sort();
          const chunks = upscaleCore.chunkFrames(frameNames, pcMode.chunkSize);
          let doneFrames = 0;
          for (let ci = 0; ci < chunks.length; ci += 1) {
            // Pause: chunk ke darmiyan rukna, PC bilkul free ho jata hai.
            while (job.paused && !job.cancelled) {
              progress(upscaleCore.stageProgress('ai', doneFrames / totalFrames),
                `PC AI ruka hua hai (pause) — ${doneFrames}/${totalFrames} frames tayyar. Resume dabane par aage chalega.`);
              await new Promise((r) => setTimeout(r, 800));
            }
            if (job.cancelled) { const e = new Error('cancelled'); e.cancelled = true; throw e; }
            const chunkIn = path.join(job.tmpDir, `chunk-${ci}-in`);
            const chunkOut = path.join(job.tmpDir, `chunk-${ci}-out`);
            fs.mkdirSync(chunkIn, { recursive: true });
            fs.mkdirSync(chunkOut, { recursive: true });
            for (const name of chunks[ci]) {
              try {
                fs.renameSync(path.join(framesIn, name), path.join(chunkIn, name));
              } catch (_) {
                fs.copyFileSync(path.join(framesIn, name), path.join(chunkIn, name));
              }
            }
            job.pollTimer = setInterval(() => {
              const done = doneFrames + countPng(chunkOut);
              progress(upscaleCore.stageProgress('ai', done / totalFrames),
                `PC AI ${serverTarget}: ${done}/${totalFrames} frames AI se tayyar...`);
            }, 1200);
            try {
              await runChild(job, esrgan.path, upscaleCore.buildAiUpscaleArgs({
                inputDir: chunkIn, outputDir: chunkOut, scale,
                modelDir: esrgan.modelDir, tileSize: pcMode.tileSize, threads: pcMode.threads,
              }));
            } catch (err) {
              if (!err.cancelled) {
                err.userMessage = upscaleCore.aiErrorMessage(err.stderr || job.stderrTail, err);
              }
              throw err;
            } finally {
              clearInterval(job.pollTimer);
              job.pollTimer = null;
            }
            for (const name of fs.readdirSync(chunkOut)) {
              try {
                fs.renameSync(path.join(chunkOut, name), path.join(framesOut, name));
              } catch (_) {
                fs.copyFileSync(path.join(chunkOut, name), path.join(framesOut, name));
              }
            }
            doneFrames += chunks[ci].length;
            fs.rmSync(chunkIn, { recursive: true, force: true });
            fs.rmSync(chunkOut, { recursive: true, force: true });
            progress(upscaleCore.stageProgress('ai', doneFrames / totalFrames),
              `PC AI ${serverTarget}: ${doneFrames}/${totalFrames} frames AI se tayyar...`);
          }
          if (countPng(framesOut) < totalFrames) {
            const err = new Error('ai-frames-incomplete');
            err.userMessage = upscaleCore.aiErrorMessage(job.stderrTail, null);
            throw err;
          }

          await runChild(job, ffmpeg.path, upscaleCore.buildReencodeArgs({
            framesDir: framesOut, fps: info.fps, input: inputPath, output,
            target: serverTarget, width: info.width, height: info.height,
          }), ffmpegProgress('encode'));
        }

        if (!fs.existsSync(output)) throw new Error('output-missing');
        sendUpscaleProgress({
          state: 'done', done: true, percent: 100, input: inputPath,
          output, outputPath: output, mode: job.mode,
          message: serverMode
            ? `Server AI ${serverTarget} video tayyar hai: ${path.basename(output)}`
            : aiMode
              ? `PC AI ${serverTarget} video tayyar hai: ${path.basename(output)}`
              : `Fast 2K video tayyar hai: ${path.basename(output)}`,
        });
      } catch (err) {
        try { fs.unlinkSync(output); } catch (_) { /* aadhi file saaf */ }
        if (job.cancelled || err.cancelled) {
          sendUpscaleProgress({
            state: 'cancelled', percent: 0, input: inputPath, output, outputPath: output,
            message: '2K upscale cancel kar diya gaya hai.',
          });
        } else {
          const message = err.userMessage
            || (serverMode
              ? serverUpscaleCore.serverErrorMessage(err, err.httpStatus)
              : upscaleCore.upscaleErrorMessage(err.stderr || job.stderrTail, err));
          sendUpscaleProgress({
            state: 'error', percent: 0, input: inputPath, output, outputPath: output,
            error: message, message,
          });
        }
      } finally {
        if (job.pollTimer) clearInterval(job.pollTimer);
        if (job.tmpDir) {
          try { fs.rmSync(job.tmpDir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
        }
        if (upscaleJob === job) upscaleJob = null;
        broadcastState();
      }
    })();

    return { ok: true, input: inputPath, output, outputPath: output, mode: job.mode };
  }

  function cancelUpscale() {
    if (!upscaleJob) return { ok: false, message: 'Abhi koi upscale nahi chal raha.' };
    upscaleJob.cancelled = true;
    try { if (upscaleJob.abort) upscaleJob.abort.abort(); } catch (_) { /* ignore */ }
    try {
      if (upscaleJob.child) upscaleJob.child.kill(); // sirf apna child; taskkill /T kabhi nahi
    } catch (_) { /* ignore */ }
    return { ok: true, message: '2K upscale cancel ho raha hai...' };
  }


  /* Account ke alag Chrome profile (--user-data-dir) mein direct
     flow.google.com kholta hai taake Zafar wahan Gmail lagaye.
     Add Account aur "Chrome Mein Flow Kholo" dono yehi use karte hain. */
  function launchFlowInChrome(id) {
    const browser = browserCore.findBrowser({});
    if (!browser) throw new Error(browserCore.BROWSER_NOT_FOUND_MESSAGE);
    const profileDir = profileDirFor(id);
    fs.mkdirSync(profileDir, { recursive: true });
    if (!isAccountRunning(id)) {
      browserCore.writeDownloadPreference(profileDir, libraryDir);
    }
    const child = browserCore.launchBrowser({
      browserPath: browser.path,
      profileDir,
      url: browserCore.FLOW_URL,
      debugPort: chromeFlowCore.debugPortForAccount(id),
    });
    runningTracker.markRunning(id, child);
    if (child && typeof child.once === 'function') {
      child.once('exit', () => setTimeout(broadcastState, 500));
      child.once('error', () => {
        runningTracker.markStopped(id);
        broadcastState();
      });
    }
    selectedId = id;
    saveSettings();
    setTimeout(refreshRunningStatus, 1500);
    setTimeout(refreshRunningStatus, 4000);
  }

  // ----------------------------------------------------------------- IPC
  function registerIpc() {
    ipcMain.handle('sflow:get-state', () => buildState());

    ipcMain.handle('sflow:add-account', (_event, name) => {
      const result = accountsCore.addAccount(accounts, {
        name: typeof name === 'string' ? name : undefined,
      });
      accounts = result.accounts;
      selectedId = result.account.id;
      persistAccounts();
      saveSettings();
      fs.mkdirSync(profileDirFor(result.account.id), { recursive: true });
      // Add Account dabate hi direct Chrome mein Flow khule, Gmail wahan lage.
      try { launchFlowInChrome(result.account.id); } catch (_) { /* Chrome na mile to account phir bhi ban gaya; button se dobara try hoga */ }
      return broadcastState();
    });

    ipcMain.handle('sflow:rename-account', (_event, id, name) => {
      accounts = accountsCore.renameAccount(accounts, id, name);
      persistAccounts();
      return broadcastState();
    });

    ipcMain.handle('sflow:delete-account', (_event, id) => {
      if (!accountsCore.findAccount(accounts, id)) {
        throw new Error('Ye account nahi mila.');
      }
      if (isAccountRunning(id)) {
        throw new Error('Ye account ki browser window abhi khuli hai. Pehle window band karein, phir account delete karein.');
      }
      accounts = accountsCore.deleteAccount(accounts, id);
      persistAccounts();
      // Sirf account delete karne par us ki embedded partition saaf hoti hai.
      // App restart/update par session kabhi saaf nahi hota — login mehfooz rehta hai.
      try {
        const part = session.fromPartition('persist:sflow-' + String(id).replace(/[^A-Za-z0-9-]/g, ''));
        part.clearStorageData().catch(() => {});
      } catch (_) { /* ignore */ }
      // Profile folder bhi saaf — login data peeche na rahe.
      const dir = profileDirFor(id);
      if (libraryCore.isPathInsideDir(dir, profilesDir)) {
        try { fs.rmSync(dir, { recursive: true, force: true }); } catch (_) { /* ignore */ }
      }
      if (selectedId === id) selectedId = accounts.length ? accounts[0].id : null;
      saveSettings();
      return broadcastState();
    });

    ipcMain.handle('sflow:select-account', (_event, id) => {
      if (!accountsCore.findAccount(accounts, id)) {
        throw new Error('Ye account nahi mila.');
      }
      selectedId = id;
      saveSettings();
      return broadcastState();
    });

    ipcMain.handle('sflow:adjust-credits', (_event, id, delta) => {
      accounts = accountsCore.adjustCredits(accounts, id, delta);
      persistAccounts();
      return broadcastState();
    });

    ipcMain.handle('sflow:mark-credit-use', (_event, id) => {
      accounts = accountsCore.markCreditUse(accounts, id);
      persistAccounts();
      return broadcastState();
    });

    ipcMain.handle('sflow:open-flow', (_event, id) => {
      const account = accountsCore.findAccount(accounts, id);
      if (!account) throw new Error('Ye account nahi mila.');
      launchFlowInChrome(id);
      return broadcastState();
    });

    /* Generation usi Chrome profile se peeche chhupa kar jahan Gmail
       login hai (CDP). Chrome raasta na chale to fallback=true aata hai,
       phir renderer hidden webview try karta hai. */
    ipcMain.handle('sflow:generate-via-chrome', async (_event, payload) => {
      const { accountId, model, settings, prompt } = payload || {};
      const browser = browserCore.findBrowser({});
      const outcome = await chromeFlowCore.generateViaChrome({
        accountId,
        profileDir: profileDirFor(accountId),
        libraryDir,
        browserPath: browser ? browser.path : null,
        script: flowAutomationCore.scriptFor(model, settings, prompt),
        downloadScriptFor: (videosBefore) => flowAutomationCore.downloadScriptFor(videosBefore),
        onPhase: (phase) => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('sflow:chrome-phase', { accountId, phase });
          }
        },
      });
      broadcastState();
      return outcome;
    });

    ipcMain.handle('sflow:list-library', () => libraryCore.listLibrary(libraryDir));

    ipcMain.handle('sflow:import-video', async (_event, filePath) => {
      let source = filePath;
      if (!source) {
        const result = await dialog.showOpenDialog(mainWindow, {
          title: 'Video library mein import karein',
          properties: ['openFile'],
          filters: [{ name: 'Video', extensions: ['mp4', 'webm', 'mov', 'mkv'] }],
        });
        if (result.canceled || !result.filePaths.length) return buildState();
        [source] = result.filePaths;
      }
      libraryCore.importVideo(source, libraryDir);
      return broadcastState();
    });

    ipcMain.handle('sflow:show-in-folder', (_event, filePath) => {
      if (!filePath || !libraryCore.isPathInsideDir(filePath, libraryDir)) {
        throw new Error('Ye file library ke andar nahi hai.');
      }
      shell.showItemInFolder(filePath);
      return { ok: true };
    });

    ipcMain.handle('sflow:start-upscale', (_event, filePath, mode) => startUpscale(filePath, mode));
    ipcMain.handle('sflow:cancel-upscale', () => cancelUpscale());
    ipcMain.handle('sflow:pause-upscale', () => {
      if (!upscaleJob) return { ok: false, message: 'Abhi koi upscale nahi chal raha.' };
      if (upscaleJob.mode !== 'ai') {
        return { ok: false, message: 'Pause sirf PC AI mode mein hota hai. Server/Fast mode Roko se band hoga.' };
      }
      upscaleJob.paused = !upscaleJob.paused;
      return {
        ok: true, paused: upscaleJob.paused,
        message: upscaleJob.paused ? 'PC AI pause ho raha hai...' : 'PC AI dobara chal gaya hai.',
      };
    });

    ipcMain.handle('sflow:add-server', (_event, server) => {
      const endpoint = serverUpscaleCore.normalizeEndpoint(server && server.endpoint);
      if (!endpoint) {
        throw new Error('Server address sahi nahi hai. Masalan: https://ai.example.com');
      }
      if (upscaleServers.some((x) => x.endpoint === endpoint)) {
        throw new Error('Ye server pehle se laga hua hai.');
      }
      const token = server && typeof server.apiKey === 'string' ? server.apiKey : '';
      upscaleServers.push({
        name: ((server && server.name && String(server.name).trim().slice(0, 60))
          || `Server ${upscaleServers.length + 1}`),
        endpoint,
        token,
        tokenEncrypted: encryptToken(token),
      });
      saveSettings();
      return broadcastState();
    });

    ipcMain.handle('sflow:remove-server', (_event, index) => {
      if (Number.isInteger(index) && index >= 0 && index < upscaleServers.length) {
        upscaleServers.splice(index, 1);
        saveSettings();
      }
      return broadcastState();
    });

    ipcMain.handle('sflow:save-server-settings', (_event, settings) => {
      const endpoint = serverUpscaleCore.normalizeEndpoint(settings && settings.endpoint);
      if (settings && settings.endpoint && !endpoint) {
        throw new Error('Server address sahi nahi hai. Masalan: https://ai.example.com');
      }
      if (!endpoint) {
        upscaleServers = [];
      } else {
        const token = settings && typeof settings.apiKey === 'string' && settings.apiKey
          ? settings.apiKey
          : (upscaleServers[0] ? upscaleServers[0].token : '');
        const first = {
          name: upscaleServers[0] ? upscaleServers[0].name : 'Server 1',
          endpoint, token, tokenEncrypted: encryptToken(token),
        };
        upscaleServers = [first, ...upscaleServers.slice(1)];
      }
      saveSettings();
      return broadcastState();
    });

    ipcMain.handle('sflow:check-update', async () => {
      updateFailureCount = 0;
      return runUpdateCheck({ force: true });
    });
  }


  // Embedded Flow: har account ki alag persistent partition
  // (persist:sflow-<accountId>) — login app restart/update ke baad bhi
  // mehfooz rehta hai, dobara login nahi manga jata jab tak user khud
  // sign out na kare. Session yahan kabhi clear nahi hota.
  const downloadSessions = new WeakSet();
  function setupEmbeddedFlowContents(contents) {
    if (!contents || contents.getType() !== 'webview') return;
    try {
      const ua = contents.getUserAgent()
        .replace(/\sElectron\/[\d.]+/g, '')
        .replace(/\sS Flow Studio\/[\d.]+/g, '');
      contents.setUserAgent(ua);
    } catch (_) { /* ignore */ }
    const isAllowedHost = (url) => {
      let host = '';
      try { host = new URL(url).hostname.toLowerCase(); } catch (_) { host = ''; }
      return host === 'google.com' || host.endsWith('.google.com')
        || host === 'youtube.com' || host.endsWith('.youtube.com')
        || host === 'gstatic.com' || host.endsWith('.gstatic.com');
    };
    // Account session ke saath ajnabi site par navigation bhi na ho.
    contents.on('will-navigate', (event, url) => {
      if (!isAllowedHost(url)) event.preventDefault();
    });
    contents.setWindowOpenHandler(({ url }) => {
      // Google login popup bhi usi account partition mein khule, lekin
      // ajnabi site ko account session ke saath kabhi na kholo.
      if (!isAllowedHost(url)) return { action: 'deny' };
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 1100, height: 800, autoHideMenuBar: true,
          webPreferences: {
            session: contents.session,
            contextIsolation: true, nodeIntegration: false, sandbox: true,
          },
        },
      };
    });
    const ses = contents.session;
    if (ses && !downloadSessions.has(ses)) {
      downloadSessions.add(ses);
      ses.on('will-download', (_event, item) => {
        try {
          fs.mkdirSync(libraryDir, { recursive: true });
          let name = path.basename(String(item.getFilename() || 'flow-video.mp4'))
            .replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_') || 'flow-video.mp4';
          let dest = path.join(libraryDir, name);
          let n = 1;
          while (fs.existsSync(dest)) {
            const ext = path.extname(name);
            dest = path.join(libraryDir, path.basename(name, ext) + ' (' + n + ')' + ext);
            n += 1;
          }
          item.setSavePath(dest);
          item.once('done', (_e, state) => {
            if (state === 'completed') broadcastState();
          });
        } catch (_) { /* download apne default raste par jayega */ }
      });
    }
  }

  // -------------------------------------------------------------- window
  function createWindow() {
    mainWindow = new BrowserWindow({
      width: 1440,
      height: 900,
      minWidth: 1024,
      minHeight: 640,
      backgroundColor: '#0a0a0a',
      autoHideMenuBar: true,
      title: 'S Flow Studio',
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        webviewTag: true,
      },
    });
    mainWindow.webContents.on('did-attach-webview', (_event, contents) => {
      setupEmbeddedFlowContents(contents);
    });
    mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
    mainWindow.on('closed', () => { mainWindow = null; });
    // 0.1.9: renderer crash ho to window khud wapas bane, app band na ho.
    mainWindow.webContents.on('render-process-gone', (_e, details) => {
      logCrash('render-process-gone', new Error(details && details.reason));
      if (!updateQuitScheduled) setTimeout(() => { try { createWindow(); } catch (_) {} }, 1000);
    });
    // Window focus par roz ka reset + running status taaza ho jaye.
    mainWindow.on('focus', () => broadcastState());
  }

  // ---------------------------------------------------------------- boot
  // 0.1.8: koi bhi achanak ghalti app ko khud band na kare; wajah log
  // file mein likh jati hai taake masla pakra ja sake.
  const crashLogFile = path.join(userDataDir, 'crash.log');
  const logCrash = (kind, err) => {
    try {
      fs.appendFileSync(crashLogFile,
        `${new Date().toISOString()} ${kind}: ${String((err && err.stack) || err).slice(0, 2000)}\n`, 'utf8');
    } catch (_) { /* ignore */ }
  };
  process.on('uncaughtException', (err) => logCrash('uncaughtException', err));
  process.on('unhandledRejection', (err) => logCrash('unhandledRejection', err));
  loadSettings();
  applyDailyResetIfNeeded();
  if (!accounts.some((a) => a.id === selectedId)) {
    selectedId = accounts.length ? accounts[0].id : null;
  }

  const gotLock = app.requestSingleInstanceLock();
  if (!gotLock) {
    app.quit();
  } else {
    app.on('second-instance', (_event, argv) => {
      // 0.1.19 PAKKI KHAMI: pehle --updated wali dusri launch par
      // chalti app khud band ho jati thi. Lekin installer template
      // + helper + delayed checker teeno --updated se kholte thay,
      // is liye NAYI khuli app bhi dusri launch par band ho jati
      // thi aur wapas nahi khulti thi (Zafar PC 2026-12-27).
      // Ab --updated dusri launch kabhi quit nahi karti: sirf
      // window saamne aati hai. Purani app band karna installer
      // ka kaam hai (naam+folder shart ke saath), yahan nahi.
      // 0.1.9: purani process zinda ho lekin window na ho to nayi
      // window bane — warna dusri launch khud band hokar app band lagti thi.
      if (!mainWindow || mainWindow.isDestroyed()) createWindow();
      else {
        if (mainWindow.isMinimized()) mainWindow.restore();
        mainWindow.focus();
      }
    });

    app.whenReady().then(() => {
      registerIpc();
      createWindow();
      watchConnectivity();
      // Startup par server se connect + update check (thodi dair baad,
      // khamoshi se — published=false ho to sirf connected status aayega).
      scheduleUpdateCheck(3000);
      // App khuli rahe to aadhi raat ke baad bhi daily reset lag jaye.
      const resetTimer = setInterval(() => {
        if (applyDailyResetIfNeeded()) broadcastState();
      }, 60 * 1000);
      if (typeof resetTimer.unref === 'function') resetTimer.unref();
      // Green light asal halat dikhaye: har 4 second mein asal Chrome/Edge
      // process check, tabdeeli ho to UI khud taaza ho jati hai.
      refreshRunningStatus();
      const runningTimer = setInterval(refreshRunningStatus, 4000);
      if (typeof runningTimer.unref === 'function') runningTimer.unref();

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) createWindow();
      });
    });

    app.on('window-all-closed', () => {
      if (process.platform !== 'darwin') app.quit();
    });

    app.on('before-quit', () => {
      if (upscaleJob) {
        upscaleJob.cancelled = true;
        try { if (upscaleJob.abort) upscaleJob.abort.abort(); } catch (_) { /* ignore */ }
        try { if (upscaleJob.child) upscaleJob.child.kill(); } catch (_) { /* ignore */ }
      }
      // Browser profiles jaan boojh kar khuli rehti hain — user ka kaam
      // app band karne se band nahi hona chahiye.
    });
  }

  module.exports = { CURRENT_VERSION, UPDATE_MANIFEST_URL };
}
