'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const chromeFlow = require('../src/core/chromeFlow');
const flowAutomation = require('../src/core/flowAutomation');

const root = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('0.1.13 CDP send timeout: jawab na aaye to hamesha latka nahi rehta', async () => {
  class FakeWS {
    constructor() { this.listeners = {}; setTimeout(() => this.emit('open'), 1); }
    addEventListener(n, f) { this.listeners[n] = f; }
    emit(n, e) { if (this.listeners[n]) this.listeners[n](e || {}); }
    send() { /* jawab kabhi nahi */ }
    close() { this.emit('close'); }
  }
  const client = await chromeFlow.createCdpClient('ws://x', FakeWS);
  await assert.rejects(() => client.evaluate('1', 60), /timeout/);
});

test('0.1.13 Chrome band ho jaye to pending CDP foran fail', async () => {
  class FakeWS {
    constructor() { this.listeners = {}; setTimeout(() => this.emit('open'), 1); }
    addEventListener(n, f) { this.listeners[n] = f; }
    emit(n, e) { if (this.listeners[n]) this.listeners[n](e || {}); }
    send() { setTimeout(() => this.emit('close'), 10); }
    close() {}
  }
  const client = await chromeFlow.createCdpClient('ws://x', FakeWS);
  await assert.rejects(() => client.evaluate('1', 5000), /band ho gaya/);
});

test('0.1.13 hidden Chrome minimized nahi, timer-throttling band hai', () => {
  const args = chromeFlow.buildHiddenLaunchArgs({ profileDir: 'C:\\p', port: 19400 });
  assert.ok(!args.includes('--start-minimized'));
  assert.ok(args.includes('--disable-background-timer-throttling'));
  assert.ok(args.includes('--disable-renderer-backgrounding'));
  const src = read('src/core/chromeFlow.js');
  assert.match(src, /windowState: 'normal', left: -32000/);
  assert.match(src, /automationTimeoutMs = 210000/);
  assert.match(src, /generationTimeoutMs = 390000/);
});

test('0.1.13 download intezar 6 minute had, wajah mein credits saaf', () => {
  const script = flowAutomation.downloadScriptFor([]);
  assert.match(script, /360000/);
  assert.match(read('src/core/flowAutomation.js'), /6 minute mein video tayyar nazar nahi aayi/);
});

test('0.1.13 parallel premium option 1/2/3 bara saaf, guzra waqt loading par', () => {
  const html = read('src/renderer/index.html');
  assert.match(html, /parallel-card/);
  assert.match(html, /data-parallel="2"/);
  assert.match(html, /data-parallel="3"/);
  assert.match(html, /Ek Saath Kitni Videos/);
  const app = read('src/renderer/app.js');
  assert.match(app, /gen-time/);
  assert.match(app, /guzra/);
  assert.match(app, /210000/);
  assert.match(app, /390000/);
  assert.match(read('src/renderer/styles.css'), /\.parallel-opt\.selected/);
});

test('0.1.13 version', () => {
  assert.equal(require('../package.json').version, '0.1.15');
});

test('parallel 1 = sirf 1 active box, 3 = 3 active, baaki intezar list', () => {
  const active = (prompts, conc) => Math.min(prompts, Math.max(1, conc));
  assert.equal(active(1, 1), 1);
  assert.equal(active(10, 1), 1);
  assert.equal(active(10, 2), 2);
  assert.equal(active(10, 3), 3);
  const app = read('src/renderer/app.js');
  assert.match(app, /createGenerationBoxes\(prompts, concurrencyEarly\)/);
  assert.match(app, /gen-waiting/);
  assert.match(app, /intezar list mein hai/);
  assert.match(app, /classList\.remove\('gen-waiting'\)/);
  assert.match(read('src/renderer/styles.css'), /\.gen-box\.gen-waiting\{display:none\}/);
});
