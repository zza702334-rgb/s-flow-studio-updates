'use strict';
/* 0.1.11: generation usi Chrome profile se peeche chhupa kar (CDP),
   jahan Gmail login hai. Mocked CDP — asal Chrome/Flow test PC par hoga. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const chromeFlow = require('../src/core/chromeFlow');
const browserCore = require('../src/core/browser');

const root = path.join(__dirname, '..');

function tmpDirs() {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'sflow-chrome-'));
  const profileDir = path.join(base, 'profile');
  const libraryDir = path.join(base, 'library');
  fs.mkdirSync(profileDir, { recursive: true });
  fs.mkdirSync(libraryDir, { recursive: true });
  return { base, profileDir, libraryDir };
}

/* Fake CDP WebSocket: method/expression par jawab deta hai, saari calls yaad. */
function makeFakeWs(behavior, calls) {
  return class FakeWs {
    constructor(url) {
      this.url = url;
      this.listeners = {};
      setTimeout(() => this.emit('open', {}), 0);
    }
    addEventListener(name, fn) { (this.listeners[name] = this.listeners[name] || []).push(fn); }
    emit(name, ev) { (this.listeners[name] || []).forEach((fn) => fn(ev)); }
    send(text) {
      const msg = JSON.parse(text);
      calls.push({ url: this.url, method: msg.method, params: msg.params });
      let result = {};
      if (msg.method === 'Runtime.evaluate') {
        const expr = msg.params.expression;
        const value = expr.includes('DOWNLOAD_SCRIPT')
          ? behavior.onDownload()
          : behavior.onAutomation();
        result = { result: { value } };
      } else if (msg.method === 'Browser.getWindowForTarget') {
        result = { windowId: 7 };
      }
      setTimeout(() => this.emit('message', { data: JSON.stringify({ id: msg.id, result }) }), 0);
    }
    close() {}
  };
}

function makeFetch({ chromeUp }) {
  let up = chromeUp;
  const fetchImpl = async (url) => {
    if (!up) throw new Error('connect ECONNREFUSED');
    if (url.endsWith('/json/list')) {
      return { ok: true, json: async () => [
        { type: 'page', url: 'https://flow.google.com/?pli=1', webSocketDebuggerUrl: 'ws://tab' },
      ] };
    }
    if (url.endsWith('/json/version')) {
      return { ok: true, json: async () => ({ webSocketDebuggerUrl: 'ws://browser' }) };
    }
    throw new Error('unexpected ' + url);
  };
  return { fetchImpl, setUp: () => { up = true; } };
}

const okBehavior = (libraryDir) => ({
  onAutomation: () => ({ ok: true, steps: ['generate-clicked'], videosBefore: [] }),
  onDownload: () => {
    fs.writeFileSync(path.join(libraryDir, 'flow-video.mp4'), 'video');
    return { ok: true, step: 'download-clicked' };
  },
});

test('port har account ka alag pakka, hidden args minimized/offscreen', () => {
  assert.equal(chromeFlow.debugPortForAccount('acc-1'), chromeFlow.debugPortForAccount('acc-1'));
  assert.notEqual(chromeFlow.debugPortForAccount('acc-1'), chromeFlow.debugPortForAccount('acc-2'));
  const args = chromeFlow.buildHiddenLaunchArgs({ profileDir: 'C:\\p\\acc-1', port: 19401 });
  assert.ok(args.includes('--user-data-dir=C:\\p\\acc-1'));
  assert.ok(args.includes('--remote-debugging-port=19401'));
  assert.ok(!args.includes('--start-minimized'));
  assert.ok(args.includes('--disable-background-timer-throttling'));
  assert.ok(args.some((a) => a.startsWith('--window-position=-32000')));
  // Add Account wala Chrome bhi port ke saath khulta hai.
  const visible = browserCore.buildLaunchArgs({ profileDir: 'C:\\p\\acc-1', debugPort: 19401 });
  assert.ok(visible.includes('--remote-debugging-port=19401'));
  assert.ok(visible.includes('--start-maximized'));
});

test('pehle se khula Chrome: generation + download Library, Chrome band NAHI, minimize hua', async () => {
  const { profileDir, libraryDir } = tmpDirs();
  const calls = [];
  const { fetchImpl } = makeFetch({ chromeUp: true });
  const outcome = await chromeFlow.generateViaChrome({
    accountId: 'acc-1', profileDir, libraryDir,
    browserPath: 'chrome.exe', script: 'AUTOMATION_SCRIPT',
    downloadScriptFor: () => 'DOWNLOAD_SCRIPT',
    fetchImpl, WebSocketImpl: makeFakeWs(okBehavior(libraryDir), calls),
    spawnImpl: () => { throw new Error('spawn nahi hona chahiye tha'); },
  });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.launchedByUs, false);
  assert.ok(outcome.file.endsWith('flow-video.mp4'));
  assert.ok(!calls.some((c) => c.method === 'Browser.close'), 'Zafar ka khula Chrome band nahi hona chahiye');
  assert.ok(calls.some((c) => c.method === 'Browser.setWindowBounds'
    && c.params.bounds.windowState === 'normal' && c.params.bounds.left === -32000));
  assert.ok(calls.some((c) => c.method === 'Browser.setDownloadBehavior'
    && c.params.downloadPath === libraryDir));
});

test('Chrome band tha: peeche hidden launch, kaam ke baad sirf apna Chrome band', async () => {
  const { profileDir, libraryDir } = tmpDirs();
  const calls = [];
  const { fetchImpl, setUp } = makeFetch({ chromeUp: false });
  let spawnArgs = null;
  const outcome = await chromeFlow.generateViaChrome({
    accountId: 'acc-1', profileDir, libraryDir,
    browserPath: 'chrome.exe', script: 'AUTOMATION_SCRIPT',
    downloadScriptFor: () => 'DOWNLOAD_SCRIPT',
    fetchImpl, WebSocketImpl: makeFakeWs(okBehavior(libraryDir), calls),
    spawnImpl: (exe, args) => { spawnArgs = args; setUp(); return { unref() {} }; },
  });
  assert.equal(outcome.ok, true);
  assert.equal(outcome.launchedByUs, true);
  assert.ok(!spawnArgs.includes('--start-minimized'));
  assert.ok(calls.some((c) => c.method === 'Browser.close'));
});

test('CDP connect na ho: fallback=true, credits nahi kate wali wajah', async () => {
  const { profileDir, libraryDir } = tmpDirs();
  const { fetchImpl } = makeFetch({ chromeUp: false });
  const outcome = await chromeFlow.generateViaChrome({
    accountId: 'acc-1', profileDir, libraryDir,
    browserPath: 'chrome.exe', script: 'AUTOMATION_SCRIPT',
    downloadScriptFor: () => 'DOWNLOAD_SCRIPT',
    fetchImpl, WebSocketImpl: makeFakeWs(okBehavior(libraryDir), []),
    spawnImpl: () => ({ unref() {} }),
    cdpTimeoutMs: 300,
  });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.fallback, true);
  assert.match(outcome.error, /Credits nahi kate/);
});

test('login baqi: fallback NAHI (dobara credits risk nahi), Gmail wali wajah', async () => {
  const { profileDir, libraryDir } = tmpDirs();
  const calls = [];
  const { fetchImpl } = makeFetch({ chromeUp: true });
  const outcome = await chromeFlow.generateViaChrome({
    accountId: 'acc-1', profileDir, libraryDir,
    browserPath: 'chrome.exe', script: 'AUTOMATION_SCRIPT',
    downloadScriptFor: () => 'DOWNLOAD_SCRIPT',
    fetchImpl,
    WebSocketImpl: makeFakeWs({
      onAutomation: () => ({ ok: false, step: 'login', error: 'Gmail lagao, credits nahi kate.' }),
      onDownload: () => { throw new Error('download nahi chalni chahiye'); },
    }, calls),
  });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.stage, 'login');
  assert.ok(!outcome.fallback);
});

test('automation darmiyan error: uncertain, fallback NAHI (double Generate nahi)', async () => {
  const { profileDir, libraryDir } = tmpDirs();
  const { fetchImpl } = makeFetch({ chromeUp: true });
  const outcome = await chromeFlow.generateViaChrome({
    accountId: 'acc-1', profileDir, libraryDir,
    browserPath: 'chrome.exe', script: 'AUTOMATION_SCRIPT',
    downloadScriptFor: () => 'DOWNLOAD_SCRIPT',
    fetchImpl,
    WebSocketImpl: makeFakeWs({
      onAutomation: () => { throw new Error('page crash'); },
      onDownload: () => ({ ok: true }),
    }, []),
  });
  assert.equal(outcome.ok, false);
  assert.equal(outcome.fallback, false);
  assert.equal(outcome.uncertain, true);
});

test('Chrome hi na mile: fallback=true saaf wajah', async () => {
  const outcome = await chromeFlow.generateViaChrome({
    accountId: 'acc-1', profileDir: 'x', libraryDir: 'y',
    browserPath: null, script: 's', downloadScriptFor: () => 'd',
  });
  assert.equal(outcome.fallback, true);
  assert.match(outcome.error, /Chrome ya Microsoft Edge nahi mila/);
});

test('renderer: Chrome raasta pehle, fallback webview, loading box phases', () => {
  const app = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
  const main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');
  assert.ok(app.indexOf('generateViaChrome') < app.indexOf('automationApi.scriptFor'),
    'Chrome raasta webview se pehle hona chahiye');
  assert.match(app, /outcome\.fallback/);
  assert.match(app, /onChromePhase/);
  assert.match(app, /video ban rahi hai/);
  assert.match(main, /sflow:generate-via-chrome/);
  assert.match(main, /debugPort: chromeFlowCore\.debugPortForAccount\(id\)/);
  // Flow panel screen par nahi (loading box waisa hi).
  const html = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
  assert.doesNotMatch(html, /embedded-flow/);
  assert.match(html, /id="generationStage"/);
});
