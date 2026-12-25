'use strict';
/* 0.1.7 mocked tests: Flow dair se load, project khud khulna, login pehchan,
   shadow DOM prompt, credits wala ghalat click na hona.
   Ye mocked DOM hai, asal Google Flow test nahi. */
const test = require('node:test');
const assert = require('node:assert/strict');
const automation = require('../src/core/flowAutomation');

class El {
  constructor(text, opts = {}) {
    this.innerText = text; this.textContent = opts.textContent !== undefined ? opts.textContent : text;
    this.tagName = opts.tag || 'BUTTON';
    this.attrs = opts.attrs || {};
    this.value = opts.value;
    this.className = '';
    this.onClick = opts.onClick;
    this.parentElement = null;
    this.shadowRoot = opts.shadowRoot || null;
    this.rect = opts.rect || { width: 120, height: 44 };
  }
  getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
  setAttribute(n, v) { this.attrs[n] = v; }
  getBoundingClientRect() { return this.rect; }
  scrollIntoView() {}
  focus() {}
  dispatchEvent() { return true; }
  click() { this.clicked = (this.clicked || 0) + 1; if (this.onClick) this.onClick(this); }
  querySelectorAll() { return []; }
}
const win = () => ({
  HTMLInputElement: class {}, HTMLTextAreaElement: class {},
  Event: class { constructor(t) { this.type = t; } },
  InputEvent: class { constructor(t) { this.type = t; } },
  KeyboardEvent: class { constructor(t) { this.type = t; } },
  location: { href: 'https://flow.google.com/' },
});

/* Editor khulne ke baad wale aam Flow elements */
function editorEls(clicked, promptEl, body) {
  let menuOpen = false; let modelOpen = false;
  const chip = new El('Video · 720p · 8s crop_16_9 x1', { onClick: () => { menuOpen = true; } });
  const generate = new El('arrow_forward Create', { onClick: () => { clicked.push('generate'); body.innerText = 'Generating 10%'; } });
  const menu = () => {
    if (!menuOpen) return [];
    const els = [
      new El('videocam Video'), new El('crop_9_16 9:16'), new El('crop_16_9 16:9'),
      new El('360p'), new El('720p'), new El('4s'), new El('6s'), new El('8s'), new El('10s'),
      new El('x1'), new El('x2'),
      new El('Omni 1.2 Flash arrow_drop_down', { onClick: () => { modelOpen = true; } }),
    ];
    els.forEach((e) => {
      const orig = e.click.bind(e);
      e.click = () => { clicked.push(e.innerText); orig();
        if (/9:16/.test(e.innerText)) chip.innerText = chip.innerText.replace('crop_16_9', 'crop_9_16'); };
    });
    if (modelOpen) els.push(new El('Veo 3.1 - Lite'), new El('Omni 1.2 Flash'));
    return els;
  };
  return { chip, generate, menu };
}
function makeDoc(getState) {
  return {
    get body() { return getState().body; },
    querySelectorAll(sel) {
      const st = getState();
      if (sel === '*') return st.all || [];
      if (sel.includes('textarea')) return st.prompts || [];
      if (sel.includes('email')) return st.emails || [];
      if (sel === 'video' || sel.includes('range')) return [];
      return st.buttons || [];
    },
    dispatchEvent() { return true; },
    execCommand(cmd, _ui, val) {
      const st = getState();
      if (cmd === 'insertText' && st.promptEl) st.promptEl.textContent = val;
      return true;
    },
  };
}
const cfg = (extra) => automation.buildConfig('veo-3.1-lite',
  { aspect: '9:16', duration: 8, resolution: '720p' }, 'billi bagh mein khel rahi hai',
  Object.assign({ promptWaitMs: 6000, pollMs: 50 }, extra || {}));

test('0.1.7: Flow dair se load, project khud khula, Urdu placeholder contenteditable prompt', async () => {
  const clicked = [];
  const body = new El('Loading Flow');
  const promptEl = new El('', { tag: 'DIV', textContent: '',
    attrs: { contenteditable: 'true', 'data-placeholder': 'کیا بنانا ہے؟' },
    rect: { width: 640, height: 90 } });
  const search = new El('', { tag: 'INPUT', value: '',
    attrs: { placeholder: 'Search projects' }, rect: { width: 200, height: 36 } });
  const ed = editorEls(clicked, promptEl, body);
  let phase = 'loading';
  const newProject = new El('add_2 New project', { onClick: () => { clicked.push('new-project'); phase = 'editor'; body.innerText = 'Google Flow project'; } });
  setTimeout(() => { if (phase === 'loading') phase = 'list'; }, 350);
  const doc = makeDoc(() => ({
    body, promptEl,
    prompts: phase === 'editor' ? [search, promptEl] : [],
    buttons: phase === 'list' ? [newProject]
      : phase === 'editor' ? [ed.chip, ed.generate, ...ed.menu()] : [],
    all: [],
  }));
  const result = await automation.runInFlowPage(doc, win(), cfg());
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(clicked.includes('new-project'));
  assert.equal(promptEl.textContent, 'billi bagh mein khel rahi hai');
  assert.equal(clicked.filter((c) => c === 'generate').length, 1);
  assert.ok(result.steps.includes('project'));
});

test('0.1.7: login baqi ho to saaf wajah, koi click nahi', async () => {
  const body = new El('Sign in to continue');
  const email = new El('', { tag: 'INPUT', value: '', attrs: { type: 'email' } });
  const gen = new El('Generate');
  const doc = makeDoc(() => ({ body, prompts: [], emails: [email], buttons: [gen], all: [] }));
  const result = await automation.runInFlowPage(doc, win(), cfg({ promptWaitMs: 1500 }));
  assert.equal(result.ok, false);
  assert.equal(result.step, 'login');
  assert.match(result.error, /login baqi hai/);
  assert.match(result.error, /credits nahi kate/);
  assert.equal(gen.clicked || 0, 0);
});

test('0.1.7: prompt shadow DOM mein ho to bhi mil jaye', async () => {
  const clicked = [];
  const body = new El('Google Flow project');
  const promptEl = new El('', { tag: 'TEXTAREA', value: '',
    attrs: { placeholder: 'Describe your idea' }, rect: { width: 600, height: 80 } });
  const host = new El('', { tag: 'DIV', shadowRoot: {
    querySelectorAll(sel) { return sel.includes('textarea') ? [promptEl] : []; },
  } });
  const ed = editorEls(clicked, promptEl, body);
  const doc = makeDoc(() => ({
    body, promptEl, prompts: [], all: [host],
    buttons: [ed.chip, ed.generate, ...ed.menu()],
  }));
  const result = await automation.runInFlowPage(doc, win(), cfg());
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(promptEl.value, 'billi bagh mein khel rahi hai');
});

test('0.1.7: prompt na mile to Generate/Upgrade par ghalat click nahi', async () => {
  const body = new El('Google Flow home');
  const gen = new El('Generate video');
  const upgrade = new El('Upgrade for more credits');
  const doc = makeDoc(() => ({ body, prompts: [], buttons: [gen, upgrade], all: [] }));
  const result = await automation.runInFlowPage(doc, win(), cfg({ promptWaitMs: 700 }));
  assert.equal(result.ok, false);
  assert.equal(result.step, 'prompt-box');
  assert.equal(gen.clicked || 0, 0);
  assert.equal(upgrade.clicked || 0, 0);
});
