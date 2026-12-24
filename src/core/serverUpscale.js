'use strict';

/**
 * S Flow Studio — Server AI 2K client.
 *
 * Asal AI upscale server par hoga taake Zafar ke PC par load/lag na aye.
 * Abhi koi server endpoint tayyar NAHI hai — ye sirf client + contract hai.
 * Jab GPU server lagega, Settings mein us ka address + API key dalte hi
 * yehi client kaam karega. Jhoota "server chal raha hai" kabhi nahi dikhana.
 *
 * Job API contract (README mein bhi):
 *   POST {endpoint}/jobs            multipart: video=<file>, target=2K|4K
 *                                   -> 202 { id, status: "queued", ... }
 *   GET  {endpoint}/jobs/:id        -> { id, status, stage, stage_message,
 *                                        progress, target, error, result_ready }
 *                                   status: queued|running|done|error
 *   GET  {endpoint}/jobs/:id/result -> video file (mp4), tayyar na ho to 409
 *   Error: {"detail": "Roman Urdu wajah"}; token ghalat 401, video bari 413.
 *   Auth: Authorization: Bearer <API key> (agar key di gayi ho)
 */

const fs = require('fs');
const http = require('http');
const https = require('https');
const path = require('path');

function normalizeEndpoint(raw) {
  const value = String(raw || '').trim().replace(/\/+$/, '');
  if (!value) return null;
  let url;
  try {
    url = new URL(value);
  } catch (_) {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null; // credentials URL mein kabhi nahi
  const host = url.hostname.toLowerCase();
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (url.protocol === 'http:' && !isLocal) return null; // token plaintext par nahi jayega
  url.search = '';
  url.hash = '';
  return url.toString().replace(/\/+$/, '');
}

function jobUrls(endpoint, jobId) {
  const base = normalizeEndpoint(endpoint);
  if (!base) throw new Error('Server address sahi nahi hai.');
  return {
    create: `${base}/jobs`,
    status: jobId ? `${base}/jobs/${encodeURIComponent(jobId)}` : null,
    result: jobId ? `${base}/jobs/${encodeURIComponent(jobId)}/result` : null,
  };
}

/** Server status ko app ke progress percent mein badlo. */
function serverProgress(status, serverPercent) {
  // Upload 0-15, server ka apna progress 15-90 mein map, download 90-100.
  const s = String(status || '').toLowerCase();
  if (s === 'done') return 90;
  const p = Number(serverPercent);
  const frac = Number.isFinite(p) ? Math.max(0, Math.min(100, p)) / 100 : 0;
  if (s === 'queued') return 16;
  if (s === 'running') return Math.round(15 + frac * 75);
  return 15;
}

function parseJobStatus(raw) {
  let data = raw;
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw); } catch (_) { data = null; }
  }
  if (!data || typeof data !== 'object') return null;
  const status = String(data.status || '').toLowerCase();
  if (!['queued', 'running', 'done', 'error'].includes(status)) return null;
  return {
    id: data.id != null ? String(data.id) : null,
    status,
    stage: typeof data.stage === 'string' ? data.stage : null,
    stageMessage: typeof data.stage_message === 'string' ? data.stage_message : null,
    progress: Number.isFinite(Number(data.progress)) ? Number(data.progress) : null,
    target: typeof data.target === 'string' ? data.target : null,
    error: typeof data.error === 'string' ? data.error : null,
    resultReady: data.result_ready === true,
  };
}

function serverErrorMessage(err, httpStatus) {
  if (err && typeof err.detail === 'string' && err.detail) return err.detail;
  if (httpStatus === 401 || httpStatus === 403) {
    return 'Server ne API key qabool nahi ki. Settings mein sahi key dobara lagayein.';
  }
  if (httpStatus === 404) {
    return 'Server par ye job nahi mila. Dobara try karein.';
  }
  if (httpStatus === 409) {
    return 'Server par video abhi tayyar nahi hai. Thoda intezar karke dobara try karein.';
  }
  if (httpStatus === 413) {
    return 'Video server ki limit se bari hai (size ya lambai zyada hai). Chhoti video try karein.';
  }
  if (httpStatus >= 500) {
    return 'Server par masla aa gaya hai. Kuch dair baad dobara try karein.';
  }
  const code = err && err.code;
  if (code === 'ENOTFOUND' || code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'ECONNRESET') {
    return 'Server se connection nahi ho saka. Internet aur server address check karein.';
  }
  return 'Server AI upscale mukammal nahi ho saka. Dobara try karein.';
}

const NO_SERVER_MESSAGE = 'Abhi AI server tayyar nahi hai, is liye Server AI mode nahi chal sakta. '
  + 'Jab server lagega to Settings mein us ka address yahan lag jayega. '
  + 'Tab tak PC AI (halka mode) ya Fast 2K use karein.';

function requestJson(urlString, { method = 'GET', apiKey = '', signal } = {}) {
  return new Promise((resolve, reject) => {
    const url = new URL(urlString);
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(url, {
      method,
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
      signal,
    }, (res) => {
      const chunks = [];
      let received = 0;
      res.on('data', (c) => {
        received += c.length;
        if (received > 1024 * 1024) { req.destroy(new Error('Server jawab bohat bara hai.')); return; }
        chunks.push(c);
      });
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 200 && res.statusCode < 300) {
          try { resolve(JSON.parse(text)); } catch (_) { resolve({}); }
        } else {
          const err = new Error(`HTTP ${res.statusCode}`);
          err.httpStatus = res.statusCode;
          try { err.detail = JSON.parse(text).detail || null; } catch (_) { err.detail = null; }
          reject(err);
        }
      });
    });
    req.setTimeout(30000, () => req.destroy(new Error('Server jawab mein zyada waqt lag gaya.')));
    req.on('error', reject);
    req.end();
  });
}

/** Video multipart upload (field: video, target: 2K|4K), progress 0..15. */
function uploadVideo({ endpoint, apiKey = '', filePath, target = '2K', onProgress, signal }) {
  return new Promise((resolve, reject) => {
    const { create } = jobUrls(endpoint);
    const url = new URL(create);
    const lib = url.protocol === 'https:' ? https : http;
    const boundary = `----sflow${Date.now().toString(16)}`;
    const fileName = path.basename(filePath);
    const head = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="target"\r\n\r\n${target === '4K' ? '4K' : '2K'}\r\n`
      + `--${boundary}\r\nContent-Disposition: form-data; name="video"; filename="${fileName.replace(/[\r\n"]/g, '')}"\r\n`
      + `Content-Type: ${{ '.webm': 'video/webm', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska' }[path.extname(fileName).toLowerCase()] || 'video/mp4'}\r\n\r\n`,
    );
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`);
    const fileSize = fs.statSync(filePath).size;
    const req = lib.request(url, {
      method: 'POST',
      signal,
      headers: {
        'Content-Type': `multipart/form-data; boundary=${boundary}`,
        'Content-Length': head.length + fileSize + tail.length,
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
    }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode >= 200 && res.statusCode < 300) {
          let data = {};
          try { data = JSON.parse(text); } catch (_) { /* ignore */ }
          if (data.id == null) {
            reject(new Error('Server ne job id nahi diya.'));
          } else {
            resolve({ id: String(data.id) });
          }
        } else {
          const err = new Error(`HTTP ${res.statusCode}`);
          err.httpStatus = res.statusCode;
          try { err.detail = JSON.parse(text).detail || null; } catch (_) { err.detail = null; }
          reject(err);
        }
      });
    });
    req.setTimeout(120000, () => req.destroy(new Error('Upload ruk gaya, server jawab nahi de raha.')));
    req.on('error', reject);
    req.write(head);
    let sent = 0;
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => {
      sent += chunk.length;
      if (onProgress && fileSize > 0) {
        onProgress(Math.round((sent / fileSize) * 15));
      }
    });
    stream.on('error', (err) => { try { req.destroy(); } catch (_) {} reject(err); });
    stream.pipe(req, { end: false });
    stream.on('end', () => req.end(tail));
  });
}

/** Result download, progress 90..100 percent mein map hota hai. */
function downloadResult({ endpoint, apiKey = '', jobId, outputPath, onProgress, signal }) {
  return new Promise((resolve, reject) => {
    const { result } = jobUrls(endpoint, jobId);
    const url = new URL(result);
    const lib = url.protocol === 'https:' ? https : http;
    const req = lib.request(url, {
      method: 'GET',
      signal,
      headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    }, (res) => {
      if (res.statusCode < 200 || res.statusCode >= 300) {
        res.resume();
        const err = new Error(`HTTP ${res.statusCode}`);
        err.httpStatus = res.statusCode;
        reject(err);
        return;
      }
      const ctype = String(res.headers['content-type'] || '').toLowerCase();
      if (/text\/html|application\/json/.test(ctype)) {
        res.resume();
        reject(new Error('Server ne video ki jagah ghalat jawab bheja.'));
        return;
      }
      const total = Number(res.headers['content-length']) || 0;
      let done = 0;
      const out = fs.createWriteStream(outputPath);
      res.on('data', (chunk) => {
        done += chunk.length;
        if (onProgress && total > 0) {
          onProgress(Math.round(90 + (done / total) * 10));
        }
      });
      res.pipe(out);
      out.on('finish', () => {
        if (done <= 0) reject(new Error('Server se khaali file aayi, video nahi mili.'));
        else if (total > 0 && done !== total) reject(new Error('Server se video adhoori aayi hai. Dobara try karein.'));
        else resolve({ bytes: done });
      });
      out.on('error', (err) => { try { res.destroy(); } catch (_) {} reject(err); });
      res.on('error', (err) => { try { out.destroy(); } catch (_) {} reject(err); });
    });
    req.setTimeout(120000, () => req.destroy(new Error('Download ruk gaya, server jawab nahi de raha.')));
    req.on('error', reject);
    req.end();
  });
}

module.exports = {
  NO_SERVER_MESSAGE,
  normalizeEndpoint,
  jobUrls,
  serverProgress,
  parseJobStatus,
  serverErrorMessage,
  requestJson,
  uploadVideo,
  downloadResult,
  classifyServerError,
  runWithFallback,
  checkHealth,
};

/* ------------- multi-server fallback (apne alag providers) -------------
   Settings mein servers ki list hoti hai, tartib se try hote hain.
   Limit/quota/429/503/health-fail par agla server khud try hota hai.
   Ek server ek hi dafa try hota hai — loop kabhi nahi. */

function classifyServerError(err) {
  const status = err && err.httpStatus;
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) return 'fallback';
  const detail = String((err && (err.detail || err.message)) || '');
  if (/quota|limit|credit|rate.?limit|too many|capacity|busy|unavailable/i.test(detail)) {
    return 'fallback';
  }
  const code = err && err.code;
  if (['ENOTFOUND', 'ECONNREFUSED', 'ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN'].includes(code)) {
    return 'fallback';
  }
  return 'fatal'; // 401 token, 413 video bari, 400 ghalat request waghera
}

/**
 * Servers tartib se try karo. attemptFn(server, index) promise deta hai.
 * Fallback wali ghalti par agla server; fatal par foran ruk jao.
 * onSwitch(server, index, err) status dikhane ke liye.
 */
async function runWithFallback(servers, attemptFn, onSwitch) {
  const list = (servers || []).filter((s) => s && normalizeEndpoint(s.endpoint));
  if (!list.length) throw new Error(NO_SERVER_MESSAGE);
  let lastError = null;
  for (let i = 0; i < list.length; i += 1) {
    try {
      return await attemptFn(list[i], i);
    } catch (err) {
      if (err && err.cancelled) throw err;
      lastError = err;
      const isLast = i === list.length - 1;
      if (isLast || classifyServerError(err) !== 'fallback') throw err;
      if (onSwitch) onSwitch(list[i + 1], i + 1, err);
    }
  }
  throw lastError || new Error(NO_SERVER_MESSAGE);
}

/** Health check: /health par ok jawab aye to server zinda hai. */
async function checkHealth(endpoint, signal) {
  const base = normalizeEndpoint(endpoint);
  if (!base) return false;
  try {
    const data = await requestJson(`${base}/health`, { signal });
    return !!(data && data.ok);
  } catch (err) {
    if (signal && signal.aborted) {
      const e = new Error('cancelled');
      e.cancelled = true;
      throw e;
    }
    return false;
  }
}
