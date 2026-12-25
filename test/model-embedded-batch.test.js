'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const settings = require('../src/core/modelSettings');
const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');

test('aspect ratio sirf asal Flow wale: 9:16 aur 16:9, 1:1 nahi', () => {
  assert.deepEqual(settings.ASPECT_RATIOS, ['9:16', '16:9']);
  assert.equal(settings.normalizeSettings('veo-3.1-lite', { aspect: '1:1' }).aspect, '9:16');
  assert.match(html, /1:1 Flow mein nahi hai/);
});

test('Veo settings: 4/6/8 sec, 720p, flat 10 credits', () => {
  assert.deepEqual(settings.modelConfig('veo-3.1-lite').durations, [4, 6, 8]);
  assert.deepEqual(settings.modelConfig('veo-3.1-lite').resolutions, ['720p']);
  for (const duration of [4, 6, 8]) {
    assert.equal(settings.estimateCredits('veo-3.1-lite',
      { aspect: '9:16', duration, resolution: '720p' }), 10);
  }
  // Omni wali 10 sec Veo par aaye to 8 sec par normalize ho
  assert.equal(settings.normalizeSettings('veo-3.1-lite', { duration: 10 }).duration, 8);
});

test('Omni settings: 3-10 sec, 360p 1/sec, 720p 3/sec', () => {
  assert.deepEqual(settings.modelConfig('gemini-omni-flash-1.2').durations,
    [3, 4, 5, 6, 7, 8, 9, 10]);
  assert.equal(settings.estimateCredits('gemini-omni-flash-1.2',
    { duration: 10, resolution: '360p' }), 10);
  assert.equal(settings.estimateCredits('gemini-omni-flash-1.2',
    { duration: 10, resolution: '720p' }), 30);
  assert.equal(settings.estimateCredits('gemini-omni-flash-1.2',
    { duration: 5, resolution: '720p' }), 15);
  assert.match(settings.summaryText('gemini-omni-flash-1.2',
    { aspect: '16:9', duration: 10, resolution: '720p' }),
  /16:9 · 10 second · 720p · Andaza: 30 credits/);
});

test('settings selection save hoti hai, summary prompt/Flow ke paas hai', () => {
  assert.match(app, /sflow-model-settings/);
  assert.match(html, /id="modelSettingsSummary"/);
  assert.match(html, /id="promptSettingsSummary"/);
  assert.match(html, /baaki sab khud hoga/);
});

test('hidden Flow backend: har account alag persistent partition, panel nazar nahi aata', () => {
  assert.match(app, /createElement\('webview'\)/);
  assert.match(app, /'persist:sflow-' \+ String\(sel\.id\)/);
  assert.match(main, /webviewTag: true/);
  assert.match(main, /did-attach-webview/);
  // Restart/update par session clear nahi hota; sirf account delete par.
  const clearCount = (main.match(/clearStorageData/g) || []).length;
  assert.equal(clearCount, 1);
  assert.match(main, /Sirf account delete karne par us ki embedded partition saaf/);
  // Flow panel screen par nahi; Add Account par Chrome khulta hai.
  assert.doesNotMatch(html, /Prompt Copy/);
  assert.doesNotMatch(html, /embedded-flow/);
  assert.match(html, /Chrome Mein Flow Kholo — Gmail Lagao/);
  assert.match(html, /hidden-flow-host/);
});

test('batch upscale: select-all, queue ek ek karke Halka, pause/cancel', () => {
  assert.match(html, /id="batchSelectAll"/);
  assert.match(html, /id="batchUpscaleBtn"/);
  assert.match(html, /id="batchCancelBtn"/);
  assert.match(app, /function startBatchUpscale/);
  assert.match(app, /batchQueue\.shift\(\)/);
  assert.match(app, /'pc-halka-2k'/);
  assert.match(app, /handleBatchItemFinished/);
  assert.match(html, /ek ek karke Halka mode mein upscale hongi, PC lag nahi karega/);
});

test('credits refresh live countdown har second, ghante minute second', () => {
  assert.match(html, /id="refreshCountdown"/);
  assert.match(html, /Credits refresh mein baqi waqt \(andaza\)/);
  assert.match(app, /setInterval\(renderRefreshCountdowns, 1000\)/);
  assert.match(app, /ghante .* minute .* second/);
  assert.match(app, /data-refresh-countdown/);
  assert.match(app, /Fresh 50 mein baqi \(andaza\)/);
});
