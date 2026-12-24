'use strict';

/**
 * S Flow Studio — 2K upscale, do mode:
 *
 * 1. AI 2K (asal feature): Real-ESRGAN ncnn-vulkan, model realesrgan-x4plus.
 *    Pipeline: ffmpeg frames nikaalta hai -> Real-ESRGAN har frame ko AI se
 *    upscale karta hai -> ffmpeg frames ko 2560x1440 ke andar fit karke
 *    original audio ke saath dobara video banata hai. GPU (Vulkan) chahiye.
 * 2. Fast 2K (fallback): sirf ffmpeg lanczos scale + halki denoise/sharpen.
 *    Ye AI NAHI hai; UI mein hamesha alag naam se dikhta hai. AI binary ya
 *    GPU na mile to user ko saaf bata kar ye mode pesh hota hai.
 */

const fs = require('fs');
const path = require('path');

const TARGET_WIDTH = 2560;
const TARGET_HEIGHT = 1440;

const AI_MODEL = 'realesrgan-x4plus';

/** Kaun sa upscale engine asal mein available hai (imaan-daari ke liye). */
function getUpscaleEngine(aiAvailable = false) {
  return {
    id: aiAvailable ? 'realesrgan-x4plus' : 'ffmpeg-lanczos',
    isAI: !!aiAvailable,
    label: aiAvailable
      ? 'AI 2K Upscale (Real-ESRGAN)'
      : 'Fast 2K (FFmpeg, AI nahi hai)',
    aiAvailable: !!aiAvailable,
    fastAvailable: true,
  };
}

/**
 * ffmpeg filter chain:
 * hqdn3d (halki noise safai) -> lanczos scale 2560x1440 ke andar fit,
 * aspect ratio barqarar, dimensions hamesha even (force_divisible_by=2)
 * -> unsharp (halki sharpening).
 */
function buildFilterChain() {
  return [
    'hqdn3d=1.5:1.5:6:6',
    `scale=${TARGET_WIDTH}:${TARGET_HEIGHT}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos`,
    'unsharp=5:5:0.6:5:5:0.0',
  ].join(',');
}

function buildUpscaleArgs({ input, output, width = null, height = null }) {
  if (!input || !output) throw new Error('Upscale ke liye input aur output dono chahiyein.');
  return [
    '-hide_banner',
    '-y',
    '-i', input,
    '-filter_complex', buildPadFilter('2K', width, height),
    '-map', '[vout]',
    '-map', '0:a?',
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '17',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-movflags', '+faststart',
    output,
  ];
}

/** "video.mp4" -> "video_2K.mp4" (usi folder mein). */
function outputPathFor(inputPath, suffix = '_2K') {
  const dir = path.dirname(inputPath);
  const ext = path.extname(inputPath);
  const base = path.basename(inputPath, ext);
  const cleanBase = `${base.replace(/_(2K|4K)$/, '')}${suffix}`;
  return path.join(dir, `${cleanBase}.mp4`);
}

/** Agar output pehle se maujood ho to "video_2K (1).mp4" jaisa naya naam. */
function uniqueOutputPath(inputPath, existsSync = fs.existsSync, suffix = '_2K') {
  const first = outputPathFor(inputPath, suffix);
  if (!existsSync(first)) return first;
  const dir = path.dirname(first);
  const base = path.basename(first, '.mp4');
  for (let n = 1; n < 1000; n += 1) {
    const candidate = path.join(dir, `${base} (${n}).mp4`);
    if (!existsSync(candidate)) return candidate;
  }
  // 999 naam bhar jayein to bhi maujooda file overwrite kabhi nahi.
  return path.join(dir, `${base} (${Date.now()}).mp4`);
}

/** ffmpeg stderr ki "Duration: 00:01:23.45" line se seconds. */
function parseDurationSeconds(text) {
  const match = /Duration:\s*(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(String(text || ''));
  if (!match) return null;
  const seconds = (parseInt(match[1], 10) * 3600)
    + (parseInt(match[2], 10) * 60)
    + parseFloat(match[3]);
  return seconds > 0 ? seconds : null;
}

/**
 * ffmpeg progress line ("... time=00:00:12.34 ...") se percent.
 * Duration maloom na ho to percent null, sirf timeSec milta hai.
 */
function parseFfmpegProgress(line, durationSec) {
  const match = /time=(\d+):(\d{2}):(\d{2}(?:\.\d+)?)/.exec(String(line || ''));
  if (!match) return null;
  const timeSec = (parseInt(match[1], 10) * 3600)
    + (parseInt(match[2], 10) * 60)
    + parseFloat(match[3]);
  let percent = null;
  if (durationSec && durationSec > 0) {
    percent = Math.min(100, Math.max(0, Math.round((timeSec / durationSec) * 100)));
  }
  return { timeSec, percent };
}

/**
 * ffmpeg binary kahan se milega:
 * 1. S_FLOW_FFMPEG env (agar set ho)
 * 2. Bundled: <resourcesPath>/ffmpeg/ffmpeg.exe (Windows) / ffmpeg (baaki)
 * 3. System PATH par "ffmpeg"
 * Binary download kabhi nahi hota. Spawn fail ho to Roman Urdu error milta hai.
 */
function ffmpegCandidates({ platform = process.platform, resourcesPath = '', env = process.env } = {}) {
  const candidates = [];
  if (env && env.S_FLOW_FFMPEG) {
    candidates.push({ path: env.S_FLOW_FFMPEG, source: 'env' });
  }
  if (resourcesPath) {
    const bundledName = platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg';
    candidates.push({ path: path.join(resourcesPath, 'ffmpeg', bundledName), source: 'bundled' });
  }
  candidates.push({ path: platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg', source: 'system' });
  return candidates;
}

function resolveFfmpegBinary(opts = {}) {
  const existsSync = opts.existsSync || fs.existsSync;
  for (const candidate of ffmpegCandidates(opts)) {
    if (candidate.source === 'system') return candidate; // PATH par bharosa, spawn par check hoga
    if (existsSync(candidate.path)) return candidate;
  }
  return { path: 'ffmpeg', source: 'system' };
}

const FFMPEG_NOT_FOUND_MESSAGE = 'FFmpeg nahi mila, is liye 2K upscale nahi ho sakta. '
  + 'App dobara install karein taake bundled FFmpeg aa jaye, ya system par FFmpeg install karein.';

/** ffmpeg fail hone par user ko samajh aane wala Roman Urdu message. */
function upscaleErrorMessage(stderrText, spawnError) {
  if (spawnError && spawnError.code === 'ENOENT') return FFMPEG_NOT_FOUND_MESSAGE;
  const text = String(stderrText || '');
  if (/Invalid data found|moov atom not found/i.test(text)) {
    return 'Ye video file kharab lagti hai ya is ka format sahi nahi hai. Koi dusri video try karein.';
  }
  if (/No such file or directory/i.test(text)) {
    return 'Video file nahi mili. Shayad file move ya delete ho gayi hai.';
  }
  if (/Permission denied/i.test(text)) {
    return 'Output file likhne ki ijazat nahi mili. Library folder ki permission check karein.';
  }
  if (/Unknown encoder|Encoder .* not found/i.test(text)) {
    return 'FFmpeg mein zaroori video encoder (libx264) maujood nahi hai. Bundled FFmpeg wala installer dobara chalayein.';
  }
  return '2K upscale mukammal nahi ho saka. Video dobara try karein; masla barqarar rahe to dusri video par test karein.';
}

/* ---------------- AI pipeline (Real-ESRGAN ncnn-vulkan) ---------------- */

/**
 * PC AI modes — shart: PC lag nahi karna chahiye.
 * halka (default): low priority, chhota tile, 1 thread, chhote chunks
 *   (pause/resume chunk ke darmiyan hota hai).
 * full (sirf user chune to): normal priority, bara tile, zyada threads.
 */
const PC_AI_MODES = {
  halka: { id: 'halka', label: 'PC AI Halka (lag nahi hoga)', tileSize: 128, threads: '1:1:1', chunkSize: 24, lowPriority: true },
  full: { id: 'full', label: 'PC AI Full (tez, zyada load)', tileSize: 512, threads: '1:2:2', chunkSize: 96, lowPriority: false },
};

function pcAiMode(name) {
  return PC_AI_MODES[name] || PC_AI_MODES.halka;
}

/** Frames ko chunks mein banto (pause/resume + queue ek ek karke). */
function chunkFrames(frames, chunkSize) {
  const size = Math.max(1, Number(chunkSize) || 24);
  const chunks = [];
  for (let i = 0; i < frames.length; i += size) {
    chunks.push(frames.slice(i, i + size));
  }
  return chunks;
}

const TARGETS = { '2K': [2560, 1440], '4K': [3840, 2160] };

/** Exact 2K/4K blurred-pad filter: crop nahi, kaale kinare nahi. */
function targetDimensions(target = '2K', width = null, height = null) {
  const [longSide, shortSide] = TARGETS[target] || TARGETS['2K'];
  // Vertical (9:16) video ka 2K matlab 1440x2560 hai, landscape canvas
  // par blurred kinare nahi. Square/unknown par landscape default.
  if (width && height && height > width) return [shortSide, longSide];
  return [longSide, shortSide];
}

function buildPadFilter(target = '2K', width = null, height = null) {
  const [w, h] = targetDimensions(target, width, height);
  return `[0:v]split=2[fg][bg];`
    + `[bg]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h},gblur=sigma=40[bgb];`
    + `[fg]scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2:flags=lanczos[fgs];`
    + `[bgb][fgs]overlay=(main_w-overlay_w)/2:(main_h-overlay_h)/2,format=yuv420p[vout]`;
}

/** ffmpeg stderr se video size + fps: "Video: h264, 1280x720, 30 fps". */
function parseVideoInfo(text) {
  const s = String(text || '');
  const size = /Video:[^\n]*?(\d{2,5})x(\d{2,5})/.exec(s);
  const fps = /(\d+(?:\.\d+)?)\s*fps/.exec(s);
  return {
    width: size ? parseInt(size[1], 10) : null,
    height: size ? parseInt(size[2], 10) : null,
    fps: fps ? parseFloat(fps[1]) : null,
  };
}

/**
 * AI scale chuno taake frame 2560x1440 target tak pohanch jaye.
 * Model x4plus hai; ncnn -s 2/3/4 leta hai. Chhoti video par bara scale,
 * 720p/1080p par 2 (phir ffmpeg exact 2K fit karta hai). Size maloom na
 * ho to 4 (sab se zyada detail, sust lekin pakka).
 */
function chooseAiScale(width, height, target = '2K') {
  if (!width || !height) return 4;
  const [tw, th] = targetDimensions(target, width, height);
  const needed = Math.max(tw / width, th / height);
  if (needed <= 2) return 2;
  if (needed <= 3) return 3;
  return 4;
}

/** Stage progress: frames 0-10%, AI 10-85%, encode 85-100%. */
function stageProgress(stage, fraction) {
  const f = Math.max(0, Math.min(1, Number(fraction) || 0));
  const ranges = { extract: [0, 10], ai: [10, 85], encode: [85, 100] };
  const range = ranges[stage] || [0, 100];
  return Math.round(range[0] + (range[1] - range[0]) * f);
}

/** Stage 1: saare frames PNG mein nikaalo. */
function buildExtractFramesArgs({ input, framesDir }) {
  if (!input || !framesDir) throw new Error('Frames ke liye input aur folder chahiyein.');
  return [
    '-hide_banner', '-y',
    '-i', input,
    '-map', '0:v:0',
    '-vsync', '0',
    path.join(framesDir, 'frame_%06d.png'),
  ];
}

/** Stage 2: Real-ESRGAN har frame AI upscale kare. */
function buildAiUpscaleArgs({ inputDir, outputDir, scale, modelDir, model = AI_MODEL, tileSize = 256, threads = null }) {
  if (!inputDir || !outputDir) throw new Error('AI upscale ke liye frames folder chahiyein.');
  const args = [
    '-i', inputDir,
    '-o', outputDir,
    '-n', model,
    '-s', String(scale || 4),
    '-f', 'png',
  ];
  if (modelDir) args.push('-m', modelDir);
  // Chhota tile = GPU/PC par halka load, lag kam (PC AI optional mode hai).
  if (tileSize) args.push('-t', String(tileSize));
  if (threads) args.push('-j', threads); // load:proc:save threads (halka: 1:1:1)
  return args;
}

/** Stage 3: AI frames + original audio -> exact 2K fit video. */
function buildReencodeArgs({ framesDir, fps, input, output, target = '2K', width = null, height = null }) {
  if (!framesDir || !input || !output) throw new Error('Re-encode ke liye frames, input aur output chahiyein.');
  return [
    '-hide_banner', '-y',
    // fps parse kabhi tbr (90000) pakad leta hai; absurd fps par 30 mehfooz hai.
    '-framerate', String(fps && fps >= 1 && fps <= 60 ? fps : 30),
    '-i', path.join(framesDir, 'frame_%06d.png'),
    '-i', input,
    '-filter_complex', buildPadFilter(target, width, height),
    '-map', '[vout]',
    '-map', '1:a?',
    '-c:v', 'libx264',
    '-preset', 'medium',
    '-crf', '17',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-shortest',
    '-movflags', '+faststart',
    output,
  ];
}

/** Real-ESRGAN binary + models kahan milenge (bundled pehle). */
function realesrganCandidates({ platform = process.platform, resourcesPath = '', env = process.env } = {}) {
  const candidates = [];
  if (env && env.S_FLOW_REALESRGAN) {
    candidates.push({ path: env.S_FLOW_REALESRGAN, modelDir: env.S_FLOW_REALESRGAN_MODELS || null, source: 'env' });
  }
  if (resourcesPath) {
    const name = platform === 'win32' ? 'realesrgan-ncnn-vulkan.exe' : 'realesrgan-ncnn-vulkan';
    candidates.push({
      path: path.join(resourcesPath, 'realesrgan', name),
      modelDir: path.join(resourcesPath, 'realesrgan', 'models'),
      source: 'bundled',
    });
  }
  return candidates;
}

function resolveRealesrganBinary(opts = {}) {
  const existsSync = opts.existsSync || fs.existsSync;
  for (const candidate of realesrganCandidates(opts)) {
    const modelOk = !candidate.modelDir
      || existsSync(path.join(candidate.modelDir, `${AI_MODEL}.bin`));
    if (existsSync(candidate.path) && modelOk) return candidate;
  }
  return null;
}

const AI_NOT_AVAILABLE_MESSAGE = 'AI 2K ke liye Real-ESRGAN nahi mila. '
  + 'App dobara install karein, ya Fast 2K mode use karein (wo AI nahi hai).';

/** AI fail ho to Roman Urdu wajah, GPU wali surat saaf batao. */
function aiErrorMessage(stderrText, spawnError) {
  if (spawnError && spawnError.code === 'ENOENT') return AI_NOT_AVAILABLE_MESSAGE;
  const text = String(stderrText || '');
  if (/vkCreateInstance failed|invalid gpu device|no vulkan|vulkan.*not/i.test(text)) {
    return 'Is PC par AI 2K ke liye GPU/Vulkan nahi mila, is liye AI upscale nahi chal saka. '
      + 'Graphics driver update karke dobara try karein, ya Fast 2K mode use karein (wo AI nahi hai).';
  }
  if (/failed to load model|model.*not found/i.test(text)) {
    return 'AI model file nahi mili. App dobara install karein taake model aa jaye.';
  }
  return 'AI 2K upscale mukammal nahi ho saka. Dobara try karein, ya Fast 2K mode use karein (wo AI nahi hai).';
}

module.exports = {
  TARGET_WIDTH,
  TARGET_HEIGHT,
  AI_MODEL,
  FFMPEG_NOT_FOUND_MESSAGE,
  AI_NOT_AVAILABLE_MESSAGE,
  getUpscaleEngine,
  buildFilterChain,
  buildUpscaleArgs,
  outputPathFor,
  uniqueOutputPath,
  parseDurationSeconds,
  parseFfmpegProgress,
  ffmpegCandidates,
  resolveFfmpegBinary,
  upscaleErrorMessage,
  parseVideoInfo,
  chooseAiScale,
  stageProgress,
  buildExtractFramesArgs,
  buildAiUpscaleArgs,
  buildReencodeArgs,
  realesrganCandidates,
  resolveRealesrganBinary,
  aiErrorMessage,
  PC_AI_MODES,
  pcAiMode,
  chunkFrames,
  TARGETS,
  targetDimensions,
  buildPadFilter,
};
