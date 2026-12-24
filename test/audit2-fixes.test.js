'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const accounts = require('../src/core/accounts');
const browser = require('../src/core/browser');
const library = require('../src/core/library');
const upscale = require('../src/core/upscale');
const automation = require('../src/core/flowAutomation');
const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

test('audit2: ghalat id wale accounts profile/partition takra nahi sakte', () => {
  const list = accounts.sanitizeAccounts([
    { id: 'a/b', name: 'X', credits: 50 },
    { id: 'ab', name: 'Y', credits: 50 },
    { id: 'good-id-1', name: 'z'.repeat(80), credits: 50 },
  ]);
  assert.deepEqual(list.map((a) => a.id), ['ab', 'good-id-1']);
  assert.equal(list[1].name.length, 60);
});

test('audit2: credits 0 par minus dabane se refresh use mark nahi hota', () => {
  const list = [{ id: 'a', name: 'A', credits: 0, lastResetDate: '2026-12-25', lastCreditUseDate: null, createdAt: 'x' }];
  const next = accounts.adjustCredits(list, 'a', -10, { now: new Date(2026, 11, 25) });
  assert.equal(next[0].credits, 0);
  assert.equal(next[0].lastCreditUseDate, null);
  const list2 = [{ ...list[0], credits: 5 }];
  assert.equal(accounts.adjustCredits(list2, 'a', -10, { now: new Date(2026, 11, 25) })[0].lastCreditUseDate, '2026-12-25');
});

test('audit2: running profile prefix takrao false green nahi deta', () => {
  const line = '"chrome.exe" --user-data-dir=C:\\Users\\A\\profiles\\abc2';
  assert.equal(browser.commandLinesIncludeProfile(line, 'C:\\Users\\A\\profiles\\abc'), false);
  assert.equal(browser.commandLinesIncludeProfile(line, 'C:\\Users\\A\\profiles\\abc2'), true);
  const quoted = '"chrome.exe" --user-data-dir="C:\\Users\\A\\profiles\\abc" --x';
  assert.equal(browser.commandLinesIncludeProfile(quoted, 'C:\\Users\\A\\profiles\\abc'), true);
});

test('audit2: library root path check aur output naam overwrite nahi', () => {
  assert.equal(library.isPathInsideDir('/v.mp4', '/'), true);
  assert.equal(library.isPathInsideDir('C:\\v.mp4', 'C:\\', 'win32'), true);
  const out = upscale.uniqueOutputPath('/v/video.mp4', () => true, '_2K');
  assert.notEqual(out, path.join('/v', 'video_2K.mp4'));
});

test('audit2: reencode fps absurd ho to mehfooz fps', () => {
  const args = upscale.buildReencodeArgs({ framesDir: '/f', fps: 90000, input: '/v.mp4', output: '/o.mp4' });
  assert.equal(args[args.indexOf('-framerate') + 1], '30');
});

test('audit2: automation x1 na mile aur x2 ho to generate nahi dabati', async () => {
  const clicked = [];
  class El {
    constructor(text, opts = {}) {
      this.innerText = text; this.textContent = text; this.tagName = opts.tag || 'BUTTON';
      this.attrs = opts.attrs || {}; this.value = opts.value; this.className = '';
      this.onClick = opts.onClick; this.parentElement = null;
    }
    getAttribute(n) { return this.attrs[n] || null; }
    setAttribute(n, v) { this.attrs[n] = v; }
    getBoundingClientRect() { return { width: 100, height: 40 }; }
    scrollIntoView() {} focus() {} dispatchEvent() { return true; }
    click() { clicked.push(this.innerText); if (this.onClick) this.onClick(this); }
    querySelectorAll() { return []; }
  }
  let menuOpen = false;
  const chip = new El('Video · 720p · 8s crop_9_16 x2', { onClick: () => { menuOpen = true; } });
  const prompt = new El('', { tag: 'TEXTAREA', attrs: { placeholder: 'What do you want to create?' }, value: '' });
  const menu = () => (menuOpen ? [
    new El('videocam Video'), new El('Veo 3.1 - Lite'), new El('crop_9_16 9:16'),
    new El('720p'), new El('8s'), new El('x2'),
  ] : []);
  const generate = new El('arrow_forward Create');
  const doc = {
    body: new El('Google Flow project'),
    querySelectorAll(sel) {
      if (sel.includes('textarea')) return [prompt];
      if (sel === 'video' || sel.includes('range')) return [];
      return [chip, generate, ...menu()];
    },
    dispatchEvent() { return true; }, execCommand() { return true; },
  };
  const win = {
    HTMLInputElement: class {}, HTMLTextAreaElement: class {},
    Event: class {}, InputEvent: class {}, KeyboardEvent: class {},
  };
  const cfg = automation.buildConfig('veo-3.1-lite',
    { aspect: '9:16', duration: 8, resolution: '720p' }, 'test prompt');
  const result = await automation.runInFlowPage(doc, win, cfg);
  assert.equal(result.ok, false, JSON.stringify(result));
  assert.match(result.error, /credits nahi kate/);
  assert.ok(!clicked.some((t) => t.includes('arrow_forward')));
});

test('audit2: renderer race guards — double upscale, generating mein account switch nahi', () => {
  const app = read('src/renderer/app.js');
  assert.match(app, /if \(upscaling \|\| batchRunning\)/);
  assert.match(app, /generatingVideo\) \{ toast\('Video ban rahi hai/);
  assert.match(app, /addingAccount/);
  // rename row aur library upscale options refresh par gum nahi hote
  assert.match(app, /preservedRename/);
  assert.match(app, /preservedUpscaleOpen/);
  // bridge fail par jhoota success toast nahi
  assert.match(app, /if \(bridge && !result\) return;/);
  // pause label job khatam par reset
  assert.match(app, /pauseUpscaleBtn\.textContent = 'Pause'/);
});

test('audit2: main embedded navigation guard, upscale sirf library se', () => {
  const main = read('src/main.js');
  assert.match(main, /will-navigate/);
  assert.match(main, /isPathInsideDir\(inputPath, libraryDir\)/);
});

test('audit2: server upload filename header injection nahi, download size verify', () => {
  const server = read('src/core/serverUpscale.js');
  assert.match(server, /replace\(\/\[\\r\\n"\]\/g, ''\)/);
  assert.match(server, /done !== total/);
});
