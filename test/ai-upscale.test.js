'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const upscale = require('../src/core/upscale');

test('AI engine: Real-ESRGAN available ho to AI, warna fast fallback saaf label', () => {
  const ai = upscale.getUpscaleEngine(true);
  assert.equal(ai.isAI, true);
  assert.equal(ai.aiAvailable, true);
  assert.match(ai.label, /Real-ESRGAN/);
  const fast = upscale.getUpscaleEngine(false);
  assert.equal(fast.isAI, false);
  assert.match(fast.label, /AI nahi/);
});

test('chooseAiScale: 2K target tak pohanchne wala scale', () => {
  assert.equal(upscale.chooseAiScale(1920, 1080), 2);
  assert.equal(upscale.chooseAiScale(1280, 720), 2);
  assert.equal(upscale.chooseAiScale(854, 480), 3);
  assert.equal(upscale.chooseAiScale(640, 360), 4);
  assert.equal(upscale.chooseAiScale(2560, 1440), 2);
  assert.equal(upscale.chooseAiScale(720, 1280), 2); // vertical 2K = 1440x2560, scale 2 kaafi
  assert.equal(upscale.chooseAiScale(null, null), 4);
});

test('parseVideoInfo: size aur fps ffmpeg stderr se', () => {
  const text = 'Stream #0:0: Video: h264 (High), yuv420p, 1280x720, 30 fps, 30 tbr';
  assert.deepEqual(upscale.parseVideoInfo(text), { width: 1280, height: 720, fps: 30 });
  assert.deepEqual(upscale.parseVideoInfo('kuch nahi'), { width: null, height: null, fps: null });
});

test('stageProgress: extract 0-10, AI 10-85, encode 85-100', () => {
  assert.equal(upscale.stageProgress('extract', 0), 0);
  assert.equal(upscale.stageProgress('extract', 1), 10);
  assert.equal(upscale.stageProgress('ai', 0), 10);
  assert.equal(upscale.stageProgress('ai', 0.5), 48);
  assert.equal(upscale.stageProgress('ai', 1), 85);
  assert.equal(upscale.stageProgress('encode', 0), 85);
  assert.equal(upscale.stageProgress('encode', 1), 100);
  assert.equal(upscale.stageProgress('ai', 5), 85); // clamp
});

test('AI pipeline commands: frames -> Real-ESRGAN x4plus -> audio ke saath 2K', () => {
  const extract = upscale.buildExtractFramesArgs({ input: 'in.mp4', framesDir: '/tmp/fin' });
  assert.ok(extract.join(' ').includes('frame_%06d.png'));
  assert.ok(extract.includes('in.mp4'));

  const ai = upscale.buildAiUpscaleArgs({
    inputDir: '/tmp/fin', outputDir: '/tmp/fout', scale: 2, modelDir: '/res/realesrgan/models',
  });
  assert.deepEqual(ai, [
    '-i', '/tmp/fin', '-o', '/tmp/fout',
    '-n', 'realesrgan-x4plus', '-s', '2', '-f', 'png',
    '-m', '/res/realesrgan/models', '-t', '256',
  ]);

  const enc = upscale.buildReencodeArgs({
    framesDir: '/tmp/fout', fps: 30, input: 'in.mp4', output: 'in_2K.mp4',
  });
  const joined = enc.join(' ');
  assert.match(joined, /scale=2560:1440/);
  assert.match(joined, /gblur=sigma=40/); // blurred pad, crop nahi
  assert.match(joined, /overlay=/);
  assert.ok(enc.includes('1:a?')); // original audio
  assert.ok(enc.includes('-framerate') && enc.includes('30'));
  assert.equal(enc[enc.length - 1], 'in_2K.mp4');
});

test('Real-ESRGAN resolution: bundled binary + model dono hon tabhi AI', () => {
  const found = upscale.resolveRealesrganBinary({
    platform: 'win32',
    resourcesPath: 'C:\\App\\resources',
    env: {},
    existsSync: () => true,
  });
  assert.equal(found.source, 'bundled');
  assert.match(found.path, /realesrgan-ncnn-vulkan\.exe$/);
  assert.ok(found.modelDir.endsWith(path.join('realesrgan', 'models')));

  const missingModel = upscale.resolveRealesrganBinary({
    platform: 'win32',
    resourcesPath: 'C:\\App\\resources',
    env: {},
    existsSync: (p) => !p.endsWith('.bin'),
  });
  assert.equal(missingModel, null);

  const missingAll = upscale.resolveRealesrganBinary({
    platform: 'win32', resourcesPath: 'C:\\App\\resources', env: {}, existsSync: () => false,
  });
  assert.equal(missingAll, null);
});

test('AI error messages: GPU na mile to saaf Roman Urdu + fast fallback ishara', () => {
  assert.match(
    upscale.aiErrorMessage('vkCreateInstance failed -9\ninvalid gpu device'),
    /GPU\/Vulkan nahi mila/,
  );
  assert.match(upscale.aiErrorMessage('', { code: 'ENOENT' }), /Real-ESRGAN nahi mila/);
  assert.match(upscale.aiErrorMessage('failed to load model'), /model file nahi mili/);
});


test('PC AI Halka default: low priority, chhota tile, 1 thread, chhote chunks', () => {
  const halka = upscale.pcAiMode('halka');
  assert.equal(halka.lowPriority, true);
  assert.equal(halka.tileSize, 128);
  assert.equal(halka.threads, '1:1:1');
  assert.equal(halka.chunkSize, 24);
  const full = upscale.pcAiMode('full');
  assert.equal(full.lowPriority, false);
  assert.ok(full.tileSize > halka.tileSize);
  assert.equal(upscale.pcAiMode('ajeeb').id, 'halka'); // default halka
  const args = upscale.buildAiUpscaleArgs({
    inputDir: '/in', outputDir: '/out', scale: 2,
    tileSize: halka.tileSize, threads: halka.threads,
  });
  assert.ok(args.includes('-t') && args.includes('128'));
  assert.ok(args.includes('-j') && args.includes('1:1:1'));
});

test('chunkFrames: pause/resume ke liye ek ek chunk, koi frame gum nahi', () => {
  const frames = Array.from({ length: 50 }, (_, i) => `frame_${i}.png`);
  const chunks = upscale.chunkFrames(frames, 24);
  assert.deepEqual(chunks.map((c) => c.length), [24, 24, 2]);
  assert.deepEqual(chunks.flat(), frames);
  assert.deepEqual(upscale.chunkFrames([], 24), []);
});

test('blurred-pad exact 2K aur 4K', () => {
  assert.match(upscale.buildPadFilter('2K'), /scale=2560:1440/);
  assert.match(upscale.buildPadFilter('4K'), /scale=3840:2160/);
  assert.match(upscale.buildPadFilter('4K'), /crop=3840:2160/);
  const enc4k = upscale.buildReencodeArgs({
    framesDir: '/f', fps: 24, input: 'in.mp4', output: 'in_4K.mp4', target: '4K',
  });
  assert.match(enc4k.join(' '), /3840:2160/);
  assert.equal(upscale.outputPathFor('/v/video.mp4', '_4K'), path.join('/v', 'video_4K.mp4'));
});
