'use strict';
/* 0.1.8 asal Flow UI (reference video) + Prompts Queue mocked tests.
   Homepage 'Hi ... What should we create?' + homepage prompt
   'Create an ad, short film, moodboard' par rukna nahi: Projects tab ->
   New project card -> project prompt 'What do you want to create?',
   Video mode, Frames, aspect, 'Veo 3.1 - Lite [Lower Priority]',
   duration, x1; 'x2 & x3 Upgrade' kabhi nahi dabta.
   Ye mocked DOM hai, asal Google Flow test nahi. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const automation = require('../src/core/flowAutomation');
const queue = require('../src/core/promptQueue');

class El {
  constructor(text, opts = {}) {
    this.innerText = text; this.textContent = opts.textContent !== undefined ? opts.textContent : text;
    this.tagName = opts.tag || 'BUTTON';
    this.attrs = opts.attrs || {};
    this.value = opts.value;
    this.className = opts.className || '';
    this.onClick = opts.onClick;
    this.parentElement = null;
    this.shadowRoot = null;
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

test('0.1.8 asal UI: homepage se Projects -> New project -> project prompt, settings, Generate ek dafa', async () => {
  const clicked = [];
  const body = new El('Hi Zafar, What should we create?');
  const homePrompt = new El('', { tag: 'TEXTAREA', value: '',
    attrs: { placeholder: 'Create an ad, short film, moodboard' },
    rect: { width: 700, height: 80 } });
  const projectPrompt = new El('', { tag: 'DIV', textContent: '',
    attrs: { contenteditable: 'true', 'data-placeholder': 'What do you want to create?' },
    rect: { width: 640, height: 90 } });
  let phase = 'home';
  let menuOpen = false; let modelOpen = false;
  const chip = new El('Video · Veo 3.1 - Lite · 16:9 · 8s x1 crop_16_9',
    { onClick: () => { clicked.push('chip'); menuOpen = true; } });
  const generate = new El('arrow_forward', {
    onClick: () => { clicked.push('generate'); body.innerText = 'Generating 5%'; },
  });
  const menu = () => {
    if (!menuOpen) return [];
    const mk = (text, opts) => {
      const e = new El(text, opts);
      const orig = e.click.bind(e);
      e.click = () => { clicked.push(text); orig(); };
      return e;
    };
    const els = [
      mk('image Image'), mk('videocam Video', { attrs: { 'aria-pressed': 'true' } }),
      mk('Frames', { attrs: { 'aria-pressed': 'false' } }),
      mk('Ingredients'),
      mk('crop_16_9 16:9'), mk('crop_9_16 9:16'),
      mk('4s'), mk('6s'), mk('8s'),
      mk('x1', { attrs: { 'aria-pressed': 'true' } }),
      mk('x2 & x3 Upgrade'),
      mk('Veo 3.1 - Lite [Lower Priority] arrow_drop_down', { onClick: () => { modelOpen = true; } }),
    ];
    els.forEach((e) => {
      if (/9:16/.test(e.innerText)) {
        const orig = e.click.bind(e);
        e.click = () => { orig(); chip.innerText = chip.innerText.replace('crop_16_9', 'crop_9_16').replace('16:9', '9:16'); };
      }
    });
    if (modelOpen) {
      els.push(mk('Veo 3.1 - Lite [Lower Priority]', { attrs: { 'aria-pressed': 'true' } }));
      els.push(mk('Omni 1.2 Flash'));
    }
    return els;
  };
  const projectsTab = new El('Projects', {
    onClick: () => { clicked.push('projects-tab'); phase = 'projects'; },
  });
  const newProjectCard = new El('add_2 New project', { tag: 'DIV',
    onClick: () => { clicked.push('new-project'); phase = 'editor'; body.innerText = 'Untitled project'; } });
  const doc = makeDoc(() => ({
    body, promptEl: projectPrompt,
    prompts: phase === 'editor' ? [projectPrompt] : [homePrompt],
    buttons: phase === 'home' ? [projectsTab]
      : phase === 'projects' ? [projectsTab, newProjectCard]
        : [chip, generate, ...menu()],
    all: [],
  }));
  const cfg = automation.buildConfig('veo-3.1-lite',
    { aspect: '9:16', duration: 8, resolution: '720p' }, 'billi bagh mein khel rahi hai',
    { promptWaitMs: 6000, pollMs: 50 });
  const result = await automation.runInFlowPage(doc, win(), cfg);
  assert.equal(result.ok, true, JSON.stringify(result) + ' clicked=' + clicked.join('|'));
  assert.equal(homePrompt.value, '', 'homepage prompt mein kuch nahi gaya');
  assert.equal(projectPrompt.textContent, 'billi bagh mein khel rahi hai');
  assert.ok(clicked.includes('projects-tab'));
  assert.ok(clicked.includes('new-project'));
  assert.ok(clicked.includes('Frames'));
  assert.ok(clicked.some((c) => /crop_9_16/.test(c)));
  assert.equal(clicked.filter((c) => c === 'generate').length, 1);
  assert.ok(!clicked.some((c) => /Upgrade/.test(c)), 'x2 & x3 Upgrade kabhi nahi');
  assert.ok(!clicked.some((c) => /Ingredients/.test(c)));
  for (const step of ['project', 'video-tab', 'frames', 'model', 'aspect:9:16', 'duration:8s', 'outputs:x1', 'prompt', 'generation-started']) {
    assert.ok(result.steps.includes(step), 'step missing: ' + step + ' in ' + result.steps.join(','));
  }
});

test('0.1.8 queue: ek line ek prompt, khaali lines ignore, had saaf', () => {
  const parsed = queue.parsePrompts('pehla prompt\n\n  dusra prompt  \r\nteesra');
  assert.deepEqual(parsed.prompts, ['pehla prompt', 'dusra prompt', 'teesra']);
  assert.equal(parsed.truncated, false);
  const many = queue.parsePrompts(Array.from({ length: 25 }, (_, i) => 'p' + i).join('\n'));
  assert.equal(many.prompts.length, queue.MAX_PROMPTS);
  assert.equal(many.truncated, true);
  assert.deepEqual(queue.parsePrompts('  \n ').prompts, []);
});

test('0.1.8 queue: credits hisaab, rukne ki jagah pehle se saaf', () => {
  // 50 credits, Veo 10/video: 10 prompts mein 5 banengi, 6th par rukegi
  const prompts = Array.from({ length: 10 }, (_, i) => 'prompt ' + (i + 1));
  const plan = queue.planQueue(prompts, 50, 10);
  assert.equal(plan.affordableCount, 5);
  assert.equal(plan.stopAtIndex, 5);
  assert.equal(plan.totalEstimate, 100);
  assert.equal(plan.items[4].creditsAfter, 0);
  assert.equal(plan.items[5].affordable, false);
  const okPlan = queue.planQueue(prompts.slice(0, 3), 50, 10);
  assert.equal(okPlan.stopAtIndex, -1);
  assert.equal(okPlan.creditsLeft, 20);
  assert.equal(queue.queueStatusText(1, 10, 'Video ban rahi hai'), 'Queue 2/10: Video ban rahi hai');
  assert.equal(queue.queueStatusText(0, 1, 'Video ban rahi hai'), 'Video ban rahi hai');
});

test('0.1.8 queue renderer: ek ek karke, credits check, fail par rukna', () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'app.js'), 'utf8');
  const html = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'index.html'), 'utf8');
  assert.match(html, /promptQueue\.js/);
  assert.match(html, /ek line mein ek prompt/);
  assert.match(app, /parsePrompts/);
  assert.match(app, /for \(let i = 0; i < prompts\.length; i\+\+\)/);
  assert.match(app, /credits kam hain.*queue yahin ruk gayi/s);
  assert.match(app, /Queue yahin ruk gayi hai/);
  // Download ka intezar karke hi agli video (await, fire-and-forget nahi)
  assert.match(app, /dl = await view\.executeJavaScript\(automationApi\.downloadScriptFor/);
});
