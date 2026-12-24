#!/usr/bin/env node
/*
 * S Flow Studio — environment check (phase 1 packaging prep).
 * Run:  node scripts/check-env.js
 * Sirf report karta hai, kuch install/change nahi karta.
 * Exit code: 0 = bunyadi tooling (node/npm) mil gayi,
 *            1 = node ya npm missing hai.
 * Wine/ffmpeg/ImageMagick missing hona sirf warning hai, kyunke
 * Windows installer Linux par wine ke baghair nahi banta (packaging-notes.md dekhen).
 */
'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');

function probe(cmd, args) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', shell: process.platform === 'win32' });
  if (r.error || r.status !== 0) return null;
  const out = `${r.stdout || ''}${r.stderr || ''}`.trim().split('\n')[0].trim();
  return out || '(present)';
}

const checks = [
  { name: 'Node.js', cmd: 'node', args: ['-v'], required: true },
  { name: 'npm', cmd: 'npm', args: ['-v'], required: true },
  { name: 'Wine (Linux par Windows NSIS build ke liye)', cmd: 'wine', args: ['--version'], required: false },
  { name: 'ffmpeg (dev machine par upscale test ke liye)', cmd: 'ffmpeg', args: ['-version'], required: false },
  { name: 'ImageMagick convert (icon ke liye, optional)', cmd: 'convert', args: ['-version'], required: false },
  { name: 'ImageMagick magick (icon ke liye, optional)', cmd: 'magick', args: ['-version'], required: false },
  { name: 'Python 3 (icon generation ke liye, optional)', cmd: 'python3', args: ['--version'], required: false },
];

console.log(`S Flow Studio env check — platform: ${process.platform} ${process.arch}`);
let missingRequired = 0;
for (const c of checks) {
  const v = probe(c.cmd, c.args);
  if (v) {
    console.log(`  OK      ${c.name}: ${v}`);
  } else {
    console.log(`  MISSING ${c.name}${c.required ? '  <-- zaroori hai' : '  (optional / warning)'}`);
    if (c.required) missingRequired += 1;
  }
}

// Python PIL alag se, kyunke icon isi se bana hai.
const pil = probe('python3', ['-c', 'import PIL; print(PIL.__version__)']);
console.log(pil ? `  OK      Python PIL: ${pil}` : '  MISSING Python PIL (optional / warning)');

// Icon files maujood hain ya nahi.
const root = path.join(__dirname, '..');
for (const rel of ['build/icon.png', 'build/icon.ico', 'package.json']) {
  const p = path.join(root, rel);
  console.log(fs.existsSync(p)
    ? `  OK      ${rel} (${fs.statSync(p).size} bytes)`
    : `  MISSING ${rel}`);
}

if (process.platform !== 'win32') {
  const wine = probe('wine', ['--version']);
  console.log(wine
    ? 'Note: Linux + Wine hai, electron-builder se Windows NSIS build try ho sakta hai.'
    : 'Note: Linux par Wine nahi hai — Windows NSIS installer yahan nahi banega. packaging-notes.md ka "Installer feasibility" hissa dekhen.');
}

process.exit(missingRequired > 0 ? 1 : 0);
