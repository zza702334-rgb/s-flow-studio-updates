'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const automation = require('../src/core/flowAutomation');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');

/* Mocked Flow DOM: settings chip, Video tab, model dropdown/options,
   aspect/resolution/duration/x1, prompt textarea, Generate button. */
function fakeFlow({ modelOptions = ['Veo 3.1 - Lite', 'Omni 1.2 Flash'] } = {}) {
  const clicked = [];
  class El {
    constructor(text, opts = {}) {
      this.innerText = text; this.textContent = text;
      this.tagName = opts.tag || 'BUTTON';
      this.attrs = opts.attrs || {};
      this.value = opts.value;
      this.className = '';
      this.onClick = opts.onClick;
      this.parentElement = null;
    }
    getAttribute(n) { return this.attrs[n] || null; }
    setAttribute(n, v) { this.attrs[n] = v; }
    getBoundingClientRect() { return { width: 100, height: 40 }; }
    scrollIntoView() {}
    focus() {}
    dispatchEvent() { return true; }
    click() { clicked.push(this.innerText); if (this.onClick) this.onClick(this); }
    querySelectorAll() { return []; }
  }
  let menuOpen = false; let modelOpen = false;
  const chip = new El('Video · 720p · 8s crop_16_9 x1', { onClick: () => { menuOpen = true; } });
  const prompt = new El('', { tag: 'TEXTAREA', attrs: { placeholder: 'What do you want to create?' }, value: '' });
  const body = new El('Google Flow project');
  const menuEls = () => {
    if (!menuOpen) return [];
    const els = [
      new El('videocam Video'), new El('crop_9_16 9:16'), new El('crop_16_9 16:9'),
      new El('360p'), new El('720p'), new El('4s'), new El('6s'), new El('8s'), new El('10s'),
      new El('x1'), new El('x2'),
      new El('Omni 1.2 Flash arrow_drop_down', { onClick: () => { modelOpen = true; } }),
    ];
    els.forEach((e) => {
      const orig = e.click.bind(e);
      e.click = () => {
        orig();
        if (/9:16/.test(e.innerText)) chip.innerText = chip.innerText.replace('crop_16_9', 'crop_9_16');
        if (/16:9/.test(e.innerText)) chip.innerText = chip.innerText.replace('crop_9_16', 'crop_16_9');
      };
    });
    if (modelOpen) els.push(...modelOptions.map((m) => new El(m)));
    return els;
  };
  const generate = new El('arrow_forward Create', { onClick: () => { body.innerText = 'Generating 10%'; } });
  const doc = {
    body,
    querySelectorAll(sel) {
      if (sel.includes('textarea')) return [prompt];
      if (sel === 'video') return [];
      if (sel.includes('range')) return [];
      return [chip, generate, ...menuEls()];
    },
    dispatchEvent() { return true; },
    execCommand() { return true; },
  };
  const win = {
    HTMLInputElement: class {}, HTMLTextAreaElement: class {},
    Event: class { constructor(t) { this.type = t; } },
    InputEvent: class { constructor(t) { this.type = t; } },
    KeyboardEvent: class { constructor(t) { this.type = t; } },
  };
  return { doc, win, clicked, prompt, chip };
}

test('automation: 9:16 select to Flow mein 9:16 khud apply, prompt+generate khud', async () => {
  const f = fakeFlow();
  const cfg = automation.buildConfig('veo-3.1-lite',
    { aspect: '9:16', duration: 8, resolution: '720p' }, 'billi bagh mein khel rahi hai');
  const result = await automation.runInFlowPage(f.doc, f.win, cfg);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(f.clicked.some((t) => t.includes('crop_9_16')), f.clicked.join('|'));
  assert.ok(f.clicked.some((t) => t.includes('Veo 3.1 - Lite')));
  assert.ok(f.clicked.some((t) => t.includes('arrow_forward')));
  assert.equal(f.prompt.value, 'billi bagh mein khel rahi hai');
  assert.ok(result.steps.includes('aspect:9:16'));
  assert.ok(result.steps.includes('generation-started'));
});

test('automation: Omni 16:9, 10s, 360p khud apply', async () => {
  const f = fakeFlow();
  const cfg = automation.buildConfig('gemini-omni-flash-1.2',
    { aspect: '16:9', duration: 10, resolution: '360p' }, 'samandar ki lehren');
  const result = await automation.runInFlowPage(f.doc, f.win, cfg);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(result.steps.includes('aspect:16:9'));
  assert.ok(result.steps.includes('duration:10s'));
  assert.ok(result.steps.includes('resolution:360p'));
});

test('automation: model na mile to fake success nahi, credits wali wajah', async () => {
  const f = fakeFlow({ modelOptions: ['Nano Banana 2'] });
  const cfg = automation.buildConfig('veo-3.1-lite',
    { aspect: '9:16', duration: 8, resolution: '720p' }, 'test prompt');
  const result = await automation.runInFlowPage(f.doc, f.win, cfg);
  assert.equal(result.ok, false);
  assert.match(result.error, /credits nahi kate/);
  assert.ok(!f.clicked.some((t) => t.includes('arrow_forward')));
});

test('prompt box + Video Banao saaf, executeJavaScript automation', () => {
  assert.match(html, /id="promptInput"/);
  assert.match(html, /id="generateVideoBtn"[^>]*>.*Video Banao/);
  assert.match(html, /sab khud hoga\. Flow mein kuch select nahi karna/);
  assert.match(app, /executeJavaScript\(\s*automationApi\.scriptFor/);
  assert.match(app, /downloadScriptFor/);
  assert.doesNotMatch(html, /Flow ke andar select karni hain/);
});

test('upscale flow: Upscale dabao, 2K/4K options, jo chuno wahi shuru', () => {
  assert.match(html, /id="upscaleMenuBtn"[^>]*>.*Upscale/);
  assert.match(html, /id="upscaleOptions"[^>]*hidden/);
  assert.match(html, /id="upscale2kBtn"[^>]*>2K Upscale/);
  assert.match(html, /id="upscale4kBtn"[^>]*>4K Upscale/);
  assert.match(app, /startUpscaleTarget\('2K'\)/);
  assert.match(app, /startUpscaleTarget\('4K'\)/);
  assert.match(app, /'server-4k'/);
  assert.match(app, /'pc-halka-4k'/);
  // Library har video par bhi Upscale -> 2K/4K
  assert.match(app, /library-upscale-btn/);
  assert.match(app, /data-upscale-target="2K"/);
  assert.match(app, /data-upscale-target="4K"/);
  // Original/2K/4K download
  assert.match(html, /Original Download/);
  assert.match(html, /2K Download/);
  assert.match(html, /4K Download/);
  // Batch select barqarar
  assert.match(html, /id="batchSelectAll"/);
});
