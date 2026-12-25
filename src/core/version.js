'use strict';

/**
 * S Flow Studio — version compare + update manifest validation (pure logic).
 *
 * Live manifest: https://s-flow-studio-updates.zza702334.workers.dev/stable/latest.json
 * Abhi published=false hai, is liye koi update offer nahi hoti.
 */

const CURRENT_VERSION = '0.1.11';
const UPDATE_MANIFEST_URL = 'https://s-flow-studio-updates.zza702334.workers.dev/stable/latest.json';
// 0.1.9 fallback: workers.dev kisi PC/ISP par na pohonche to wahi
// manifest GitHub repo se, phir jsDelivr mirror se milega. Publish ke
// waqt repo root mein latest.json (wahi manifest) lazmi rakhna hai.
const UPDATE_MANIFEST_FALLBACK_URLS = [
  'https://raw.githubusercontent.com/zza702334-rgb/s-flow-studio-updates/main/latest.json',
  'https://cdn.jsdelivr.net/gh/zza702334-rgb/s-flow-studio-updates@main/latest.json',
];
const UPDATE_MANIFEST_URLS = [UPDATE_MANIFEST_URL, ...UPDATE_MANIFEST_FALLBACK_URLS];

/** "1.2.3" / "v1.2" / "1.2.3-beta.1" parse karta hai; ghalat ho to null. */
function parseVersion(value) {
  if (typeof value !== 'string') return null;
  const match = /^v?(\d+)\.(\d+)(?:\.(\d+))?(?:-([0-9A-Za-z.-]+))?$/.exec(value.trim());
  if (!match) return null;
  return {
    major: parseInt(match[1], 10),
    minor: parseInt(match[2], 10),
    patch: match[3] === undefined ? 0 : parseInt(match[3], 10),
    prerelease: match[4] || null,
  };
}

function isValidVersion(value) {
  return parseVersion(value) !== null;
}

/**
 * Semver-ish compare: -1 (a chhota), 0 (barabar), 1 (a bara).
 * Release version apni prerelease se bari hoti hai (1.0.0 > 1.0.0-beta).
 * Ghalat version par throw karta hai taake khamoshi se ghalat faisla na ho.
 */
function compareVersions(a, b) {
  const pa = parseVersion(a);
  const pb = parseVersion(b);
  if (!pa || !pb) throw new Error(`Version samajh nahi aaya: "${a}" / "${b}"`);
  for (const key of ['major', 'minor', 'patch']) {
    if (pa[key] !== pb[key]) return pa[key] > pb[key] ? 1 : -1;
  }
  if (pa.prerelease === pb.prerelease) return 0;
  if (pa.prerelease === null) return 1;
  if (pb.prerelease === null) return -1;
  return pa.prerelease > pb.prerelease ? 1 : -1;
}

function isNewerVersion(remote, local) {
  return compareVersions(remote, local) > 0;
}

/**
 * Manifest validate + normalize karta hai. Kabhi throw nahi karta.
 * Return: { ok, errors: [...], manifest: normalized|null }
 * Normalized: { published, version, download: {url,size,sha512}|null, notes }
 */
function validateManifest(raw) {
  const errors = [];
  let data = raw;
  if (typeof raw === 'string') {
    try {
      data = JSON.parse(raw);
    } catch (_) {
      return { ok: false, errors: ['Manifest JSON sahi nahi hai.'], manifest: null };
    }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, errors: ['Manifest khaali ya ghalat format mein hai.'], manifest: null };
  }

  const published = data.published === true;
  const version = typeof data.version === 'string' ? data.version.trim() : '';
  if (!isValidVersion(version)) errors.push('Manifest mein sahi version nahi hai.');

  let download = null;
  if (data.download != null) {
    const d = data.download;
    if (typeof d !== 'object' || Array.isArray(d)) {
      errors.push('Manifest ka download hissa sahi nahi hai.');
    } else if (d.url == null || d.url === '') {
      // Live server shape: published=false par download ke tamam field null
      // hote hain {url:null,fileName:null,size:null,sha512:null}.
      // Ye ghalti nahi hai — bas abhi koi download tayyar nahi.
      download = null;
    } else {
      const url = typeof d.url === 'string' ? d.url.trim() : '';
      // Sakhti (0.1.6): download link sirf https, size aur sha512
      // dono lazmi — bina in ke update kabhi offer/install nahi hogi.
      let urlOk = false;
      try {
        const parsed = new URL(url);
        urlOk = parsed.protocol === 'https:';
      } catch (_) { urlOk = false; }
      if (!urlOk) errors.push('Manifest ka download link https nahi hai.');

      let size = null;
      if (d.size != null) {
        size = Number(d.size);
        if (!Number.isInteger(size) || size <= 0) {
          errors.push('Manifest mein download size sahi nahi hai.');
          size = null;
        }
      }
      if (size == null) errors.push('Manifest mein download size lazmi hai.');
      let sha512 = null;
      if (d.sha512 != null) {
        sha512 = typeof d.sha512 === 'string' && d.sha512.trim() ? d.sha512.trim() : null;
        if (sha512 && !/^[0-9a-fA-F]{128}$/.test(sha512)
          && !/^[A-Za-z0-9+/]{86}==$/.test(sha512)) {
          errors.push('Manifest mein sha512 sahi format mein nahi hai.');
          sha512 = null;
        }
      }
      if (!sha512) errors.push('Manifest mein sha512 lazmi hai.');
      const fileName = typeof d.fileName === 'string' && d.fileName.trim() ? d.fileName.trim() : null;
      if (urlOk && size != null && sha512) download = { url, fileName, size, sha512 };
    }
  }

  // published=true ho to download lazmi hai, warna update lag hi nahi sakti.
  if (published && !download) {
    errors.push('Update published hai lekin download link maujood nahi hai.');
  }

  const notes = typeof data.notes === 'string' ? data.notes : '';
  const manifest = {
    product: typeof data.product === 'string' ? data.product : 'S Flow Studio',
    channel: typeof data.channel === 'string' ? data.channel : 'stable',
    published,
    version,
    download,
    minimumVersion: isValidVersion(data.minimumVersion) ? data.minimumVersion : null,
    mandatory: data.mandatory === true,
    notes,
  };
  return { ok: errors.length === 0, errors, manifest };
}

/** validateManifest ka throwing version (tests / sakht jagah ke liye). */
function parseManifest(raw) {
  const { ok, errors, manifest } = validateManifest(raw);
  if (!ok) throw new Error(errors.join(' '));
  return manifest;
}

/**
 * Update ka faisla. Return:
 * { available, reason, version, download, message }
 * reason: 'update-available' | 'not-published' | 'up-to-date' |
 *         'no-download' | 'invalid-manifest'
 */
function decideUpdate(rawManifest, currentVersion = CURRENT_VERSION) {
  const { ok, errors, manifest } = validateManifest(rawManifest);
  if (!manifest || !isValidVersion(manifest.version)) {
    return {
      available: false,
      reason: 'invalid-manifest',
      version: null,
      download: null,
      message: errors[0] || 'Update ki maloomat sahi nahi aayi.',
    };
  }
  if (!manifest.published) {
    return {
      available: false,
      reason: 'not-published',
      version: manifest.version,
      serverVersion: manifest.version,
      mandatory: manifest.mandatory,
      minimumVersion: manifest.minimumVersion,
      download: null,
      message: 'Abhi koi naya update published nahi hai.',
    };
  }
  if (!isNewerVersion(manifest.version, currentVersion)) {
    return {
      available: false,
      reason: 'up-to-date',
      version: manifest.version,
      serverVersion: manifest.version,
      mandatory: manifest.mandatory,
      minimumVersion: manifest.minimumVersion,
      download: null,
      message: `S Flow Studio pehle se latest version (${currentVersion}) par hai.`,
    };
  }
  if (!ok || !manifest.download || !manifest.download.url) {
    return {
      available: false,
      reason: 'no-download',
      version: manifest.version,
      serverVersion: manifest.version,
      mandatory: manifest.mandatory,
      minimumVersion: manifest.minimumVersion,
      download: null,
      message: 'Naya version hai lekin us ka download link abhi tayyar nahi hai.',
    };
  }
  return {
    available: true,
    reason: 'update-available',
    version: manifest.version,
    serverVersion: manifest.version,
    mandatory: manifest.mandatory,
    minimumVersion: manifest.minimumVersion,
    download: manifest.download,
    message: `Naya update ${manifest.version} dastiyab hai.`,
  };
}

module.exports = {
  CURRENT_VERSION,
  UPDATE_MANIFEST_URL,
  UPDATE_MANIFEST_FALLBACK_URLS,
  UPDATE_MANIFEST_URLS,
  parseVersion,
  isValidVersion,
  compareVersions,
  isNewerVersion,
  validateManifest,
  parseManifest,
  decideUpdate,
};
