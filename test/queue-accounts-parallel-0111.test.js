'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const queue = require('../src/core/promptQueue');
const acc = (id, credits, loginSaved = true) => ({ id, name: 'Account ' + id, credits, loginSaved });
const prompts10 = Array.from({ length: 10 }, (_, i) => 'prompt ' + (i + 1));

test('0.1.11 queue max 10 prompts', () => {
  assert.equal(queue.MAX_PROMPTS, 10);
  assert.equal(queue.parsePrompts(prompts10.concat('extra').join('\n')).prompts.length, 10);
});

test('0.1.11 plan: 2 accounts 50+50, Veo 10 each = 10 videos dono se', () => {
  const plan = queue.planAccountsQueue(prompts10, [acc('01', 50), acc('02', 50)], 10, '01');
  assert.equal(plan.affordableCount, 10);
  assert.equal(plan.items.filter((i) => i.accountId === '01').length, 5);
  assert.equal(plan.items.filter((i) => i.accountId === '02').length, 5);
  assert.equal(plan.items[5].accountName, 'Account 02');
});

test('0.1.11 ek account 50 credits = 5 videos, 6th par rukna', async () => {
  const r = await queue.runAccountsQueue(prompts10, [acc('01', 50)], 10,
    async () => ({ ok: true }), '01');
  assert.equal(r.done, 5);
  assert.equal(r.stoppedAt, 5);
});

test('0.1.11 account fail to agla account wahi video', async () => {
  const r = await queue.runAccountsQueue(prompts10.slice(0, 3),
    [acc('01', 50), acc('02', 50)], 10,
    async (p, a) => (a.id === '01' ? { ok: false, error: 'login baqi' } : { ok: true }), '01');
  assert.equal(r.done, 3);
  assert.ok(r.results.filter((x) => x.ok).every((x) => x.accountId === '02'));
});

test('0.1.11 uncertain par rukna, double try nahi', async () => {
  let calls = 0;
  const r = await queue.runAccountsQueue(prompts10.slice(0, 3),
    [acc('01', 50), acc('02', 50)], 10,
    async () => { calls += 1; return { ok: false, uncertain: true, error: 'confirm nahi' }; }, '01');
  assert.equal(calls, 1);
  assert.equal(r.done, 0);
});

test('0.1.11 parallel 3: ek saath 3, har video alag account, 10 videos', async () => {
  let active = 0; let maxActive = 0; const activeAccounts = new Set(); let clash = false;
  const accounts = [acc('01', 50), acc('02', 50), acc('03', 50)];
  const r = await queue.runParallelQueue(prompts10, accounts, 10, 3, async (p, a) => {
    if (activeAccounts.has(a.id)) clash = true;
    activeAccounts.add(a.id); active += 1; maxActive = Math.max(maxActive, active);
    await new Promise((res) => setTimeout(res, 15));
    active -= 1; activeAccounts.delete(a.id);
    return { ok: true };
  }, '01');
  assert.equal(r.done, 10);
  assert.equal(maxActive, 3);
  assert.equal(clash, false);
});

test('0.1.11 parallel fail account skip, baaki accounts se mukammal', async () => {
  const r = await queue.runParallelQueue(prompts10.slice(0, 6),
    [acc('01', 50), acc('02', 50), acc('03', 50)], 10, 2,
    async (p, a) => (a.id === '01' ? { ok: false, error: 'fail' } : { ok: true }), '01');
  assert.equal(r.done, 6);
});

test('0.1.11 UI: 5-10 prompts, parallel 1/2/3 default 2, risk likha', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/index.html'), 'utf8');
  const app = fs.readFileSync(path.join(__dirname, '..', 'src/renderer/app.js'), 'utf8');
  assert.match(html, /5 se 10 prompts/);
  assert.match(html, /Ek Saath Kitni Videos/);
  assert.match(html, /value="2" selected/);
  assert.match(html, /PC lag karega aur Google rok sakta hai/);
  assert.match(app, /parallelSelect/);
  assert.match(app, /failedAccounts/);
  assert.match(app, /busyAccounts/);
});
