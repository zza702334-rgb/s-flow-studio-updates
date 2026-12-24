'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const upscale = require('../src/core/upscale');
const browser = require('../src/core/browser');
const library = require('../src/core/library');

function tmpDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sflow-core-'));
}

// ---------------------------------------------------------------- upscale
test('upscale args: 2560x1440 fit, lanczos, even dimensions, unsharp/hqdn3d', () => {
  const args = upscale.buildUpscaleArgs({ input: 'in.mp4', output: 'in_2K.mp4' });
  const joined = args.join(' ');
  assert.match(joined, /scale=2560:1440/);
  assert.match(joined, /force_original_aspect_ratio=decrease/);
  assert.match(joined, /force_divisible_by=2/);
  assert.match(joined, /flags=lanczos/);
  assert.match(joined, /hqdn3d/);
  assert.match(joined, /unsharp/);
  assert.ok(args.includes('-i') && args.includes('in.mp4'));
  assert.equal(args[args.length - 1], 'in_2K.mp4');
});

test('upscale engine imaan-daari: AI sirf Real-ESRGAN available honay par', () => {
  const fast = upscale.getUpscaleEngine();
  assert.equal(fast.isAI, false);
  assert.equal(fast.aiAvailable, false);
  const ai = upscale.getUpscaleEngine(true);
  assert.equal(ai.isAI, true);
  assert.equal(ai.id, 'realesrgan-x4plus');
});

test('outputPathFor: *_2K.mp4, dobara _2K nahi lagta', () => {
  assert.equal(upscale.outputPathFor('/v/video.mp4'), path.join('/v', 'video_2K.mp4'));
  assert.equal(upscale.outputPathFor('/v/video.webm'), path.join('/v', 'video_2K.mp4'));
  assert.equal(upscale.outputPathFor('/v/video_2K.mp4'), path.join('/v', 'video_2K.mp4'));
});

test('uniqueOutputPath: maujooda file par (1) lagta hai', () => {
  const exists = (p) => p.endsWith('video_2K.mp4');
  assert.equal(upscale.uniqueOutputPath('/v/video.mp4', exists), path.join('/v', 'video_2K (1).mp4'));
  assert.equal(upscale.uniqueOutputPath('/v/video.mp4', () => false), path.join('/v', 'video_2K.mp4'));
});

test('parseFfmpegProgress: time= se percent', () => {
  const line = 'frame=  300 fps= 30 q=28.0 size=    1024kB time=00:00:30.00 bitrate=279.6kbits/s';
  assert.deepEqual(upscale.parseFfmpegProgress(line, 60), { timeSec: 30, percent: 50 });
  assert.equal(upscale.parseFfmpegProgress(line, null).percent, null);
  assert.equal(upscale.parseFfmpegProgress('koi progress nahi', 60), null);
  assert.equal(upscale.parseFfmpegProgress('time=00:02:00.00', 60).percent, 100);
});

test('parseDurationSeconds: Duration line se seconds', () => {
  assert.equal(upscale.parseDurationSeconds('  Duration: 00:01:23.45, start: 0.000000'), 83.45);
  assert.equal(upscale.parseDurationSeconds('kuch nahi'), null);
});

test('ffmpeg resolution: bundled pehle, warna system, env sab se pehle', () => {
  const bundled = upscale.resolveFfmpegBinary({
    platform: 'win32',
    resourcesPath: 'C:\\App\\resources',
    env: {},
    existsSync: () => true,
  });
  assert.equal(bundled.source, 'bundled');
  assert.match(bundled.path, /ffmpeg\.exe$/);

  const system = upscale.resolveFfmpegBinary({
    platform: 'win32',
    resourcesPath: 'C:\\App\\resources',
    env: {},
    existsSync: () => false,
  });
  assert.deepEqual(system, { path: 'ffmpeg.exe', source: 'system' });

  const fromEnv = upscale.resolveFfmpegBinary({
    platform: 'linux',
    resourcesPath: '/app/resources',
    env: { S_FLOW_FFMPEG: '/usr/bin/ffmpeg' },
    existsSync: (p) => p === '/usr/bin/ffmpeg',
  });
  assert.deepEqual(fromEnv, { path: '/usr/bin/ffmpeg', source: 'env' });
});

test('upscale error messages Roman Urdu mein hain', () => {
  assert.match(upscale.upscaleErrorMessage('', { code: 'ENOENT' }), /FFmpeg nahi mila/);
  assert.match(upscale.upscaleErrorMessage('Invalid data found when processing input'), /kharab/);
  assert.match(upscale.upscaleErrorMessage('moov atom not found'), /kharab/);
});

// ---------------------------------------------------------------- browser
test('chrome/edge candidate paths Windows standard maqamat', () => {
  const env = {
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)',
    LOCALAPPDATA: 'C:\\Users\\Z\\AppData\\Local',
  };
  const chrome = browser.chromeCandidatePaths(env, 'win32');
  assert.ok(chrome[0].endsWith('Google\\Chrome\\Application\\chrome.exe'));
  assert.equal(chrome.length, 3);
  const edge = browser.edgeCandidatePaths(env, 'win32');
  assert.ok(edge[0].endsWith('Microsoft\\Edge\\Application\\msedge.exe'));
});

test('findBrowser: Chrome ko tarjeeh, na mile to Edge, warna null', () => {
  const env = { ProgramFiles: 'C:\\Program Files', 'ProgramFiles(x86)': 'C:\\PF86' };
  const both = browser.findBrowser({ env, platform: 'win32', existsSync: () => true });
  assert.equal(both.kind, 'chrome');
  const edgeOnly = browser.findBrowser({
    env,
    platform: 'win32',
    existsSync: (p) => p.includes('Edge'),
  });
  assert.equal(edgeOnly.kind, 'edge');
  assert.equal(browser.findBrowser({ env, platform: 'win32', existsSync: () => false }), null);
});

test('buildLaunchArgs: alag user-data-dir + Flow URL', () => {
  const args = browser.buildLaunchArgs({ profileDir: 'C:\\profiles\\abc' });
  assert.ok(args.includes('--user-data-dir=C:\\profiles\\abc'));
  assert.ok(args.includes('--no-first-run'));
  assert.equal(args[args.length - 1], 'https://flow.google.com/?pli=1');
});

test('mergeDownloadPrefs: download dir lagta hai, baaki settings mehfooz', () => {
  const existing = {
    homepage: 'https://example.com',
    download: { prompt_for_download: true, directory_upgrade: true },
    profile: { name: 'Person 1' },
  };
  const merged = browser.mergeDownloadPrefs(existing, 'C:\\Users\\Z\\Documents\\S Flow Studio');
  assert.equal(merged.download.default_directory, 'C:\\Users\\Z\\Documents\\S Flow Studio');
  assert.equal(merged.download.prompt_for_download, false);
  assert.equal(merged.download.directory_upgrade, true);
  assert.equal(merged.homepage, 'https://example.com');
  assert.equal(merged.profile.name, 'Person 1');
  // asal object change nahi hua
  assert.equal(existing.download.prompt_for_download, true);
});

test('writeDownloadPreference: nayi profile mein prefs banti hai', () => {
  const profile = tmpDir();
  const result = browser.writeDownloadPreference(profile, '/library');
  assert.equal(result.ok, true);
  const prefs = JSON.parse(fs.readFileSync(path.join(profile, 'Default', 'Preferences'), 'utf8'));
  assert.equal(prefs.download.default_directory, '/library');
});

test('writeDownloadPreference: corrupt prefs ko haath nahi lagata', () => {
  const profile = tmpDir();
  const defaultDir = path.join(profile, 'Default');
  fs.mkdirSync(defaultDir, { recursive: true });
  fs.writeFileSync(path.join(defaultDir, 'Preferences'), '{corrupt!!!', 'utf8');
  const result = browser.writeDownloadPreference(profile, '/library');
  assert.equal(result.ok, false);
  assert.equal(fs.readFileSync(path.join(defaultDir, 'Preferences'), 'utf8'), '{corrupt!!!');
});

test('running tracker: mark/exit par saaf', () => {
  const tracker = browser.createRunningTracker();
  const listeners = {};
  const fakeChild = { once: (event, fn) => { listeners[event] = fn; } };
  tracker.markRunning('a1', fakeChild);
  assert.equal(tracker.isRunning('a1'), true);
  listeners.exit();
  assert.equal(tracker.isRunning('a1'), false);
});

// ---------------------------------------------------------------- library
test('isVideoFile: sirf mp4/webm/mov/mkv', () => {
  assert.equal(library.isVideoFile('a.mp4'), true);
  assert.equal(library.isVideoFile('a.WEBM'), true);
  assert.equal(library.isVideoFile('a.mov'), true);
  assert.equal(library.isVideoFile('a.mkv'), true);
  assert.equal(library.isVideoFile('a.txt'), false);
  assert.equal(library.isVideoFile('a.mp4.exe'), false);
  assert.equal(library.isVideoFile(''), false);
});

test('listLibrary: sirf videos, nayi sab se upar', () => {
  const dir = tmpDir();
  fs.writeFileSync(path.join(dir, 'purani.mp4'), 'x');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'x');
  fs.writeFileSync(path.join(dir, 'nayi.webm'), 'yy');
  const old = new Date(Date.now() - 60000);
  fs.utimesSync(path.join(dir, 'purani.mp4'), old, old);
  const list = library.listLibrary(dir);
  assert.deepEqual(list.map((v) => v.name), ['nayi.webm', 'purani.mp4']);
  assert.equal(list[0].size, 2);
  assert.deepEqual(library.listLibrary(path.join(dir, 'nahi-hai')), []);
});

test('dedupeName: takraav par (1), (2), case-insensitive', () => {
  assert.equal(library.dedupeName([], 'video.mp4'), 'video.mp4');
  assert.equal(library.dedupeName(['video.mp4'], 'video.mp4'), 'video (1).mp4');
  assert.equal(library.dedupeName(['VIDEO.MP4', 'video (1).mp4'], 'video.mp4'), 'video (2).mp4');
});

test('importVideo: copy hota hai, overwrite nahi, dedupe naam milta hai', () => {
  const srcDir = tmpDir();
  const libDir = path.join(tmpDir(), 'library');
  const src = path.join(srcDir, 'clip.mp4');
  fs.writeFileSync(src, 'pehli');
  const first = library.importVideo(src, libDir);
  assert.equal(first.name, 'clip.mp4');
  fs.writeFileSync(src, 'dusri-video');
  const second = library.importVideo(src, libDir);
  assert.equal(second.name, 'clip (1).mp4');
  assert.equal(fs.readFileSync(first.path, 'utf8'), 'pehli');
  assert.equal(fs.readFileSync(second.path, 'utf8'), 'dusri-video');
  // asal file waisi ki waisi
  assert.equal(fs.readFileSync(src, 'utf8'), 'dusri-video');
});

test('importVideo: ghalat file par Roman Urdu error', () => {
  const dir = tmpDir();
  const txt = path.join(dir, 'a.txt');
  fs.writeFileSync(txt, 'x');
  assert.throws(() => library.importVideo(txt, dir), /Sirf video file/);
  assert.throws(() => library.importVideo(path.join(dir, 'gayab.mp4'), dir), /nahi mili/);
});

test('isPathInsideDir: traversal rokta hai', () => {
  assert.equal(library.isPathInsideDir('/lib/video.mp4', '/lib'), true);
  assert.equal(library.isPathInsideDir('/lib/../secret.mp4', '/lib'), false);
  assert.equal(library.isPathInsideDir('/library2/video.mp4', '/lib'), false);
});
