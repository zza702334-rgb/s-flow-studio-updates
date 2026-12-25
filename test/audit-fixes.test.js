'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const accounts = require('../src/core/accounts');
const library = require('../src/core/library');
const browser = require('../src/core/browser');
const upscale = require('../src/core/upscale');
const server = require('../src/core/serverUpscale');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

test('audit: daily reset 50 se zyada credits kam nahi karta', () => {
  const list = [{ id: 'a', name: 'A', credits: 200, lastResetDate: '2026-12-23', lastCreditUseDate: null, createdAt: 'x' },
    { id: 'b', name: 'B', credits: 20, lastResetDate: '2026-12-23', lastCreditUseDate: null, createdAt: 'x' }];
  const { accounts: next } = accounts.applyDailyReset(list, '2026-12-24');
  assert.equal(next[0].credits, 200);
  assert.equal(next[1].credits, 50);
});

test('audit: addAccount typed naam rakhta hai, 60 harf tak', () => {
  const { account } = accounts.addAccount([], { name: '  Mera Channel  ' });
  assert.equal(account.name, 'Mera Channel');
  assert.equal(accounts.addAccount([], { name: 'x'.repeat(80) }).account.name.length, 60);
});

test('audit: library path check Windows par case-insensitive', () => {
  assert.equal(library.isPathInsideDir('C:\\Users\\A\\Library\\v.mp4', 'c:\\users\\a\\library', 'win32'), true);
  assert.equal(library.isPathInsideDir('C:\\Users\\A\\Library2\\v.mp4', 'C:\\Users\\A\\Library', 'win32'), false);
});

test('audit: vertical video ka 2K/4K portrait hota hai, landscape canvas nahi', () => {
  assert.deepEqual(upscale.targetDimensions('2K', 720, 1280), [1440, 2560]);
  assert.deepEqual(upscale.targetDimensions('4K', 720, 1280), [2160, 3840]);
  assert.deepEqual(upscale.targetDimensions('2K', 1280, 720), [2560, 1440]);
  assert.match(upscale.buildPadFilter('2K', 720, 1280), /scale=1440:2560/);
  assert.equal(upscale.chooseAiScale(720, 1280, '2K'), 2);
  assert.equal(upscale.chooseAiScale(720, 1280, '4K'), 3);
  assert.equal(upscale.chooseAiScale(1280, 720, '4K'), 3);
});

test('audit: output naam target ke hisaab se badalta hai', () => {
  assert.equal(upscale.outputPathFor('/v/video_2K.mp4', '_4K'), path.join('/v', 'video_4K.mp4'));
  assert.equal(upscale.outputPathFor('/v/video_4K.mp4', '_2K'), path.join('/v', 'video_2K.mp4'));
});

test('audit: server endpoint https lazmi, localhost http chalega, credentials reject', () => {
  assert.equal(server.normalizeEndpoint('http://ai.example.com'), null);
  assert.equal(server.normalizeEndpoint('http://localhost:8080'), 'http://localhost:8080');
  assert.equal(server.normalizeEndpoint('https://user:pass@ai.example.com'), null);
  assert.equal(server.normalizeEndpoint('https://ai.example.com/?x=1#y'), 'https://ai.example.com');
  assert.equal(server.classifyServerError({ httpStatus: 500 }), 'fallback');
});

test('audit: embedded partition login file bhi pehchani jati hai', () => {
  const fsImpl = { statSync: (p) => { if (p.endsWith(path.join('Network', 'Cookies'))) return { size: 10 }; throw new Error('no'); } };
  assert.equal(browser.hasSavedLogin('/part/sflow-a', fsImpl), true);
});

test('audit: renderer TDZ bug nahi, naam plumbing, status imaandari', () => {
  const app = read('src/renderer/app.js');
  const fn = app.slice(app.indexOf('function updateActionButtons'));
  assert.ok(fn.indexOf('const sel = selectedAccount()') < fn.indexOf('!sel'));
  assert.match(app, /Login baqi hai/);
  assert.match(read('src/preload.js'), /addAccount: \(name\)/);
  assert.match(read('src/main.js'), /sflow:add-account', \(_event, name\)/);
  // Real app mein sample 12 accounts flash nahi hote
  assert.match(app, /accounts: \[\], selectedId: null/);
});

test('audit: automation chip summary ko option nahi samajhti, Generate project button nahi dabata', () => {
  const auto = read('src/core/flowAutomation.js');
  assert.match(auto, /isChipSummary/);
  // 0.1.7: naya project khud khulta hai (credits nahi), lekin Generate
  // wala button project/new/upgrade wala kabhi nahi hota.
  assert.match(auto, /!\/project\|new\|upgrade\|subscribe\//);
});

test('audit: main popup sirf google domains, token plain save nahi', () => {
  const main = read('src/main.js');
  assert.match(main, /action: 'deny'/);
  assert.doesNotMatch(main, /row\.token = x\.token/);
});
