'use strict';

/**
 * S Flow Studio — video library (Flow se download ki hui videos).
 * Library folder mein sirf video files list hoti hain; import copy hota hai,
 * asal file kabhi move/delete nahi hoti, aur maujooda file overwrite nahi hoti.
 */

const fs = require('fs');
const path = require('path');

const VIDEO_EXTENSIONS = new Set(['.mp4', '.webm', '.mov', '.mkv']);

function isVideoFile(fileName) {
  if (typeof fileName !== 'string' || !fileName) return false;
  return VIDEO_EXTENSIONS.has(path.extname(fileName).toLowerCase());
}

/** Library list: nayi video sab se upar (modified desc). Folder na ho to []. */
function listLibrary(libraryDir, fsImpl = fs) {
  let entries;
  try {
    entries = fsImpl.readdirSync(libraryDir, { withFileTypes: true });
  } catch (_) {
    return [];
  }
  const videos = [];
  for (const entry of entries) {
    if (!entry.isFile() || !isVideoFile(entry.name)) continue;
    const fullPath = path.join(libraryDir, entry.name);
    try {
      const stat = fsImpl.statSync(fullPath);
      videos.push({
        name: entry.name,
        path: fullPath,
        size: stat.size,
        modified: stat.mtimeMs,
      });
    } catch (_) { /* file darmiyan mein gayab ho jaye to skip */ }
  }
  videos.sort((a, b) => b.modified - a.modified);
  return videos;
}

/**
 * Naam takraye to "video (1).mp4", "video (2).mp4" ... banata hai.
 * existingNames: Set ya array (case-insensitive muqabla, Windows ki tarah).
 */
function dedupeName(existingNames, fileName) {
  const taken = new Set(
    [...(existingNames || [])].map((n) => String(n).toLowerCase()),
  );
  if (!taken.has(fileName.toLowerCase())) return fileName;
  const ext = path.extname(fileName);
  const base = path.basename(fileName, ext);
  for (let n = 1; n < 10000; n += 1) {
    const candidate = `${base} (${n})${ext}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return fileName;
}

/**
 * Video library mein copy karta hai. Overwrite kabhi nahi (COPYFILE_EXCL),
 * naam takraye to dedupe naam milta hai.
 * Return: { name, path, size, modified }
 */
function importVideo(sourcePath, libraryDir, fsImpl = fs) {
  if (!sourcePath || !isVideoFile(sourcePath)) {
    throw new Error('Sirf video file import ho sakti hai (mp4, webm, mov ya mkv).');
  }
  let sourceStat;
  try {
    sourceStat = fsImpl.statSync(sourcePath);
  } catch (_) {
    throw new Error('Video file nahi mili. Shayad file move ya delete ho gayi hai.');
  }
  if (!sourceStat.isFile()) {
    throw new Error('Ye file nahi hai. Sahi video file chunein.');
  }
  fsImpl.mkdirSync(libraryDir, { recursive: true });

  // Agar file pehle se library ke andar hai to copy ki zaroorat nahi.
  const resolvedSource = path.resolve(sourcePath);
  const resolvedLibrary = path.resolve(libraryDir);
  if (path.dirname(resolvedSource) === resolvedLibrary) {
    return {
      name: path.basename(resolvedSource),
      path: resolvedSource,
      size: sourceStat.size,
      modified: sourceStat.mtimeMs,
    };
  }

  const existingNames = (() => {
    try { return fsImpl.readdirSync(libraryDir); } catch (_) { return []; }
  })();
  let destName = dedupeName(existingNames, path.basename(sourcePath));

  for (let attempt = 0; attempt < 100; attempt += 1) {
    const destPath = path.join(libraryDir, destName);
    try {
      fsImpl.copyFileSync(sourcePath, destPath, fs.constants.COPYFILE_EXCL);
      const stat = fsImpl.statSync(destPath);
      return { name: destName, path: destPath, size: stat.size, modified: stat.mtimeMs };
    } catch (err) {
      if (err && err.code === 'EEXIST') {
        // Darmiyan mein kisi ne wahi naam bana liya — agla dedupe naam try karo.
        destName = dedupeName([...existingNames, destName], path.basename(sourcePath));
        continue;
      }
      throw new Error('Video library mein copy nahi ho saki. Folder ki permission aur disk space check karein.');
    }
  }
  throw new Error('Video library mein copy nahi ho saki. Dobara koshish karein.');
}

/** Path library folder ke andar hai ya nahi (path traversal se hifazat). */
function isPathInsideDir(filePath, dir, platform = process.platform) {
  if (!filePath || !dir) return false;
  const pathImpl = platform === 'win32' ? path.win32 : path;
  let resolvedFile = pathImpl.resolve(filePath);
  let resolvedDir = pathImpl.resolve(dir);
  if (platform === 'win32') {
    resolvedFile = resolvedFile.toLowerCase();
    resolvedDir = resolvedDir.toLowerCase();
  }
  const prefix = resolvedDir.endsWith(pathImpl.sep)
    ? resolvedDir : resolvedDir + pathImpl.sep;
  return resolvedFile === resolvedDir || resolvedFile.startsWith(prefix);
}

module.exports = {
  VIDEO_EXTENSIONS,
  isVideoFile,
  listLibrary,
  dedupeName,
  importVideo,
  isPathInsideDir,
};
