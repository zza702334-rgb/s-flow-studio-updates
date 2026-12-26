/* 0.1.11: Flow panel screen par nahi, Add Account par Chrome khulta hai,
   generation hidden backend + khoobsurat loading box mein hoti hai. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'src/renderer/index.html'), 'utf8');
const css = fs.readFileSync(path.join(root, 'src/renderer/styles.css'), 'utf8');
const app = fs.readFileSync(path.join(root, 'src/renderer/app.js'), 'utf8');
const main = fs.readFileSync(path.join(root, 'src/main.js'), 'utf8');

test('0.1.11: Flow panel screen par bilkul nahi, sirf prompt panel hai', () => {
  assert.doesNotMatch(html, /embedded-flow/);
  assert.doesNotMatch(html, /Flow Dobara Load/);
  assert.doesNotMatch(css, /\.embedded-flow-wrap\{height:620px/);
  assert.match(html, /class="panel prompt-panel"/);
  assert.match(html, /id="hiddenFlowHost" class="hidden-flow-host" aria-hidden="true"/);
  // Hidden host screen se bahar hai, nazar nahi aata.
  assert.match(css, /\.hidden-flow-host\{position:fixed;left:-10000px/);
});

test('0.1.11: Add Account par direct Chrome mein Flow khulta hai', () => {
  assert.match(main, /function launchFlowInChrome\(id\)/);
  assert.match(main, /url: browserCore\.FLOW_URL/);
  const addHandler = main.slice(main.indexOf("ipcMain.handle('sflow:add-account'"));
  assert.match(addHandler.slice(0, 900), /launchFlowInChrome\(result\.account\.id\)/);
  assert.match(html, /Chrome Mein Flow Kholo — Gmail Lagao/);
  assert.match(app, /Chrome mein Flow khul raha hai, wahan Gmail lagao/);
});

test('0.1.11: generation hidden webview mein, login na ho to saaf wajah + Chrome raasta', () => {
  assert.match(app, /function ensureHiddenFlow\(\)/);
  assert.match(app, /'persist:sflow-' \+ String\(sel\.id\)/);
  assert.match(app, /const view = ensureHiddenFlow\(\)/);
  assert.match(app, /Chrome Mein Flow Kholo — Gmail Lagao.*dabakar is account ka Gmail lagao/);
  assert.match(app, /login baqi hai/);
  // Jhoota connect nahi: green sirf loginSaved/running par.
  assert.match(app, /sel\.connection && sel\.connection\.connected/);
});

test('0.1.11: loading box video-size, logo, asal marhala, jhoota percent nahi', () => {
  assert.match(html, /id="generationStage"/);
  assert.match(css, /\.gen-box\.ratio-9-16\{aspect-ratio:9\/16/);
  assert.match(css, /\.gen-box\.ratio-16-9\{aspect-ratio:16\/9/);
  assert.match(css, /@keyframes genSpin/);
  assert.match(css, /@keyframes genShine/);
  assert.match(app, /function createGenerationBoxes\(prompts, concurrency\)/);
  assert.match(app, /logo-spectacular\.webp/);
  assert.match(app, /prompt aur settings lag rahi hain/);
  assert.match(app, /video ban rahi hai/);
  assert.match(app, /download ho rahi hai/);
  // Queue: har prompt ka apna box.
  assert.match(app, /prompts\.forEach\(\(prompt, i\)/);
  // Tayyar video usi box mein play hoti hai.
  assert.match(app, /function showVideoInGenerationBox\(i, item\)/);
  assert.match(app, /vid\.autoplay = true/);
});
