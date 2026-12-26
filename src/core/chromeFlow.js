'use strict';
/* S Flow Studio — generation usi Chrome profile se jahan Gmail login hai.
   Chrome peeche chhupa (minimized/offscreen) chalta hai, CDP se Flow tab
   mein wahi flowAutomation script chalti hai. Zafar ka apna Chrome/profile
   kabhi band nahi hota: sirf is account ki profile (--user-data-dir alag)
   chhooti hai, aur jo Chrome hum ne khola sirf wahi kaam ke baad band
   hota hai; pehle se khula tha to sirf minimize hota hai. */

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const browserCore = require('./browser');

/** Har account ka pakka alag debugging port (19400–19799). */
function debugPortForAccount(accountId) {
  const s = String(accountId || '');
  let h = 0;
  for (let i = 0; i < s.length; i++) h = ((h * 31) + s.charCodeAt(i)) >>> 0;
  return 19400 + (h % 400);
}

/** Peeche chhupa Chrome launch: minimized + screen se bahar window. */
function buildHiddenLaunchArgs({ profileDir, url = browserCore.FLOW_URL, port }) {
  if (!profileDir) throw new Error('Profile folder maloom nahi hai.');
  if (!port) throw new Error('Debugging port maloom nahi hai.');
  return [
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${port}`,
    '--remote-allow-origins=*',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--window-position=-32000,-32000',
    '--window-size=1280,900',
    url,
  ];
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, opts, fetchImpl) {
  const res = await fetchImpl(url, opts);
  if (!res || !res.ok) throw new Error('CDP jawab nahi aaya (' + (res && res.status) + ')');
  return res.json();
}

async function listTargets(port, fetchImpl) {
  return fetchJson(`http://127.0.0.1:${port}/json/list`, undefined, fetchImpl);
}

async function waitForCdp(port, { timeoutMs = 30000, pollMs = 500, fetchImpl = fetch } = {}) {
  const end = Date.now() + timeoutMs;
  let lastErr = null;
  while (Date.now() < end) {
    try { return await listTargets(port, fetchImpl); } catch (e) { lastErr = e; }
    await sleep(pollMs);
  }
  throw lastErr || new Error('Chrome se connect nahi ho saka.');
}

/** Flow wala page tab chuno; na ho to pehla page tab. */
function pickFlowTarget(targets) {
  const pages = (targets || []).filter((t) => t && t.type === 'page' && t.webSocketDebuggerUrl);
  return pages.find((t) => /flow\.google\.com/.test(t.url || '')) || pages[0] || null;
}

/** Chhota CDP client (WebSocket par JSON-RPC). */
function createCdpClient(wsUrl, WebSocketImpl) {
  const WS = WebSocketImpl || (typeof WebSocket !== 'undefined' ? WebSocket : null);
  if (!WS) return Promise.reject(new Error('WebSocket maujood nahi hai.'));
  return new Promise((resolve, reject) => {
    const ws = new WS(wsUrl);
    let seq = 0;
    const pending = new Map();
    const timer = setTimeout(() => reject(new Error('Chrome CDP connect timeout.')), 15000);
    ws.addEventListener('open', () => {
      clearTimeout(timer);
      resolve({
        send(method, params, timeoutMs = 30000) {
          return new Promise((res, rej) => {
            const id = ++seq;
            const t = setTimeout(() => {
              pending.delete(id);
              rej(new Error('Chrome CDP jawab timeout (' + method + ', '
                + Math.round(timeoutMs / 1000) + ' second)'));
            }, timeoutMs);
            if (t.unref) t.unref();
            pending.set(id, { res: (v) => { clearTimeout(t); res(v); },
              rej: (e) => { clearTimeout(t); rej(e); } });
            ws.send(JSON.stringify({ id, method, params: params || {} }));
          });
        },
        async evaluate(expression, timeoutMs = 30000) {
          const r = await this.send('Runtime.evaluate', {
            expression, awaitPromise: true, returnByValue: true,
          }, timeoutMs);
          if (r && r.exceptionDetails) {
            const msg = (r.exceptionDetails.exception && r.exceptionDetails.exception.description)
              || r.exceptionDetails.text || 'Page script fail ho gayi.';
            throw new Error(String(msg).slice(0, 300));
          }
          return r && r.result ? r.result.value : undefined;
        },
        close() { try { ws.close(); } catch (_) { /* ignore */ } },
      });
    });
    ws.addEventListener('message', (ev) => {
      let msg;
      try { msg = JSON.parse(typeof ev.data === 'string' ? ev.data : String(ev.data)); } catch (_) { return; }
      if (msg.id && pending.has(msg.id)) {
        const { res, rej } = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.error) rej(new Error(msg.error.message || 'CDP error'));
        else res(msg.result);
      }
    });
    ws.addEventListener('error', (e) => {
      clearTimeout(timer);
      reject(new Error('Chrome CDP connect fail: ' + ((e && e.message) || 'maloom nahi')));
      for (const p of pending.values()) p.rej(new Error('Chrome CDP connection toot gaya.'));
      pending.clear();
    });
    ws.addEventListener('close', () => {
      for (const p of pending.values()) p.rej(new Error('Chrome CDP connection band ho gaya.'));
      pending.clear();
    });
  });
}

function librarySnapshot(libraryDir, fsImpl = fs) {
  try {
    return new Map(fsImpl.readdirSync(libraryDir)
      .filter((n) => !/\.crdownload$/i.test(n))
      .map((n) => [n, fsImpl.statSync(path.join(libraryDir, n)).mtimeMs]));
  } catch (_) { return new Map(); }
}

/** Download ke baad Library mein nayi video file ka intezar. */
async function waitForNewLibraryFile(libraryDir, before, { timeoutMs = 90000, pollMs = 1000, fsImpl = fs } = {}) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    const now = librarySnapshot(libraryDir, fsImpl);
    for (const [name, mtime] of now) {
      if (!/\.(mp4|webm|mov)$/i.test(name)) continue;
      if (!before.has(name) || before.get(name) !== mtime) {
        // .crdownload saath ho to download abhi chal raha hai.
        let partial = false;
        try { partial = fsImpl.readdirSync(libraryDir).some((n) => /\.crdownload$/i.test(n)); } catch (_) {}
        if (!partial) return path.join(libraryDir, name);
      }
    }
    await sleep(pollMs);
  }
  return null;
}

/**
 * Asal generation Chrome profile se, peeche chhupa kar.
 * Return hamesha object: { ok, stage, error?, fallback?, result?, dl?, file?, launchedByUs }
 * fallback=true matlab Chrome raasta nahi chala, hidden webview try karo
 * (credits tab tak nahi kate hote jab stage chrome-connect ho).
 */
async function generateViaChrome(opts) {
  const {
    accountId, profileDir, libraryDir, script, downloadScriptFor,
    browserPath, onPhase,
    fetchImpl = fetch, spawnImpl = spawn, WebSocketImpl,
    cdpTimeoutMs = 30000, downloadWaitMs = 90000,
    automationTimeoutMs = 210000, generationTimeoutMs = 390000,
  } = opts || {};
  const phase = (p) => { try { if (onPhase) onPhase(p); } catch (_) {} };
  if (!browserPath) {
    return { ok: false, stage: 'chrome-missing', fallback: true,
      error: browserCore.BROWSER_NOT_FOUND_MESSAGE };
  }
  const port = debugPortForAccount(accountId);
  let launchedByUs = false;
  let targets = null;
  try { targets = await listTargets(port, fetchImpl); } catch (_) { targets = null; }
  if (!targets) {
    phase('chrome-launch');
    try {
      fs.mkdirSync(profileDir, { recursive: true });
      browserCore.writeDownloadPreference(profileDir, libraryDir);
      const child = spawnImpl(browserPath,
        buildHiddenLaunchArgs({ profileDir, port }),
        { detached: true, stdio: 'ignore', windowsHide: true });
      if (child && typeof child.unref === 'function') child.unref();
      launchedByUs = true;
    } catch (e) {
      return { ok: false, stage: 'chrome-launch', fallback: true,
        error: 'Account wala Chrome peeche nahi khul saka: ' + (e && e.message ? e.message : e) };
    }
    try {
      targets = await waitForCdp(port, { timeoutMs: cdpTimeoutMs, fetchImpl });
    } catch (_) {
      return { ok: false, stage: 'chrome-connect', fallback: true, launchedByUs,
        error: 'Account wale Chrome se peeche connect nahi ho saka. Ho sakta hai wo Chrome pehle se khula ho bina is raaste ke; use band karke dobara Video Banao dabao. Credits nahi kate.' };
    }
  }

  let automationStarted = false;
  let client = null;
  let browserClient = null;
  const closeOurs = async (keepOpen) => {
    try {
      if (launchedByUs && !keepOpen && browserClient) await browserClient.send('Browser.close');
    } catch (_) { /* band na ho to minimized reh jayega */ }
    if (client) client.close();
    if (browserClient) browserClient.close();
  };
  try {
    // Download seedha Library mein aaye.
    try {
      const version = await fetchJson(`http://127.0.0.1:${port}/json/version`, undefined, fetchImpl);
      if (version && version.webSocketDebuggerUrl) {
        browserClient = await createCdpClient(version.webSocketDebuggerUrl, WebSocketImpl);
        await browserClient.send('Browser.setDownloadBehavior',
          { behavior: 'allow', downloadPath: libraryDir, eventsEnabled: true });
      }
    } catch (_) { /* download preference pehle se lagi hai */ }

    let target = pickFlowTarget(targets);
    if (!target) {
      target = await fetchJson(
        `http://127.0.0.1:${port}/json/new?${encodeURIComponent(browserCore.FLOW_URL)}`,
        { method: 'PUT' }, fetchImpl);
    }
    if (!target || !target.webSocketDebuggerUrl) {
      return { ok: false, stage: 'chrome-tab', fallback: true, launchedByUs,
        error: 'Chrome mein Flow wala tab nahi khul saka. Credits nahi kate.' };
    }
    client = await createCdpClient(target.webSocketDebuggerUrl, WebSocketImpl);
    await client.send('Page.enable').catch(() => {});
    await client.send('Runtime.enable').catch(() => {});
    // Window peeche minimize karo taake S Flow Studio hi screen par rahe.
    try {
      const win = await client.send('Browser.getWindowForTarget');
      if (win && win.windowId !== undefined) {
        await client.send('Browser.setWindowBounds',
          { windowId: win.windowId, bounds: { windowState: 'normal', left: -32000, top: -32000, width: 1280, height: 900 } });
      }
    } catch (_) { /* minimize na ho to bhi kaam chalega */ }
    if (!/flow\.google\.com/.test(target.url || '')) {
      phase('flow-load');
      await client.send('Page.navigate', { url: browserCore.FLOW_URL });
      await sleep(2500);
    }

    automationStarted = true;
    phase('automation');
    const result = await client.evaluate(script, automationTimeoutMs);
    if (!result || !result.ok) {
      // Uncertain (Generate dab gaya ho sakta hai) par Chrome khula rakho.
      await closeOurs(Boolean(result && result.uncertain));
      return { ok: false, stage: (result && result.step) || 'automation',
        error: (result && result.error) || 'Video shuru nahi ho saki.',
        uncertain: Boolean(result && result.uncertain), result, launchedByUs };
    }
    phase('generating');
    const before = librarySnapshot(libraryDir);
    const dl = await client.evaluate(downloadScriptFor(result.videosBefore), generationTimeoutMs);
    if (!dl || !dl.ok) {
      await closeOurs(true); // video ban chuki ho sakti hai, Chrome minimized khula rahe
      return { ok: false, stage: (dl && dl.step) || 'download',
        error: (dl && dl.error) || 'Video tayyar honay par download khud nahi ho saka.',
        result, dl, launchedByUs };
    }
    phase('downloading');
    const file = await waitForNewLibraryFile(libraryDir, before, { timeoutMs: downloadWaitMs });
    await closeOurs(!file);
    if (!file) {
      return { ok: false, stage: 'download-file', result, dl, launchedByUs,
        error: 'Download dab gaya lekin file Library mein nazar nahi aayi. Thodi der baad Library check karo; dobara Video Banao mat dabao taake credits dobara na katein.' };
    }
    return { ok: true, stage: 'done', result, dl, file, launchedByUs };
  } catch (e) {
    await closeOurs(false);
    return { ok: false, stage: 'chrome-error', fallback: !automationStarted, uncertain: automationStarted, launchedByUs,
      error: 'Chrome backend mein masla aaya: ' + (e && e.message ? e.message : e)
        + (automationStarted
          ? '. Video confirm nahi hui; Generate dab gaya ho to credits kat sakte hain, dobara mat dabao, pehle Chrome Mein Flow Kholo se dekh lo.'
          : '. Credits nahi kate.') };
  }
}

/**
 * Flow page ki halat se login ka faisla (pure, testable).
 * Pakka connect sirf tab jab Flow khula ho aur sign-in wala khana na ho.
 */
function classifyFlowPage({ url = '', text = '' } = {}) {
  const u = String(url).toLowerCase();
  const body = String(text).toLowerCase();
  if (u.includes('accounts.google.com')) {
    return { state: 'login-baqi', connected: false, label: 'Login baqi hai — Chrome mein Gmail lagao' };
  }
  if (!u.includes('flow.google.com')) {
    return { state: 'unknown', connected: false, label: 'Chrome khula hai, Flow ki halat pakki nahi' };
  }
  if (/sign in|log in|email or phone|browser may not be secure/.test(body)
    && !/new project|what do you want to create|projects/.test(body)) {
    return { state: 'login-baqi', connected: false, label: 'Login baqi hai — Chrome mein Gmail lagao' };
  }
  if (/new project|what do you want to create|projects|create an ad/.test(body)) {
    return { state: 'connected', connected: true, label: 'Connect hai — Flow mein login pakka hai' };
  }
  return { state: 'unknown', connected: false, label: 'Flow khula hai, login pakka check ho raha hai' };
}

/**
 * Account wale Chrome se asal connect check (CDP). Chrome band ho ya
 * port na mile to jhooti green nahi — state 'chrome-band' aata hai.
 */
async function probeAccountConnection({ accountId, fetchImpl = fetch, WebSocketImpl } = {}) {
  const port = debugPortForAccount(accountId);
  let targets;
  try { targets = await listTargets(port, fetchImpl); } catch (_) {
    return { state: 'chrome-band', connected: false, chromeOpen: false,
      label: 'Chrome band hai' };
  }
  const target = pickFlowTarget(targets);
  if (!target) {
    return { state: 'unknown', connected: false, chromeOpen: true,
      label: 'Chrome khula hai, Flow tab nahi mila' };
  }
  if (/accounts\.google\.com/.test(target.url || '')) {
    return { ...classifyFlowPage({ url: target.url }), chromeOpen: true };
  }
  let client = null;
  try {
    client = await createCdpClient(target.webSocketDebuggerUrl, WebSocketImpl);
    const text = await client.evaluate(
      'document.body ? document.body.innerText.slice(0, 4000) : ""');
    return { ...classifyFlowPage({ url: target.url, text }), chromeOpen: true };
  } catch (_) {
    return { state: 'unknown', connected: false, chromeOpen: true,
      label: 'Chrome khula hai, login pakka check nahi ho saka' };
  } finally {
    if (client) client.close();
  }
}

module.exports = {
  debugPortForAccount,
  buildHiddenLaunchArgs,
  listTargets,
  waitForCdp,
  pickFlowTarget,
  createCdpClient,
  librarySnapshot,
  waitForNewLibraryFile,
  generateViaChrome,
  classifyFlowPage,
  probeAccountConnection,
};
