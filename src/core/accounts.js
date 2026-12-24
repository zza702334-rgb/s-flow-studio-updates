'use strict';

/**
 * S Flow Studio — accounts store (pure logic + file persistence).
 *
 * Har account alag Google/Flow profile hai. Credits har account ke apne hain
 * (50/day, manual +/-), koi pooled balance nahi, koi auto switching nahi.
 * Password kabhi read/store nahi hota — login user khud browser profile mein
 * karta hai, yahan sirf naam + credits + reset date save hoti hai.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_ACCOUNTS = 24; // hard limit; UI 12 slots dikhati hai
const DAILY_CREDITS = 50;
const MIN_CREDITS = 0;
const MAX_CREDITS = 999;

/** Local date YYYY-MM-DD (user ke timezone ke hisaab se, UTC nahi). */
function localDateString(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function clampCredits(value) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return DAILY_CREDITS;
  return Math.min(MAX_CREDITS, Math.max(MIN_CREDITS, n));
}

function newId() {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  return crypto.randomBytes(16).toString('hex');
}

/** Agla default naam: "Account 01", "Account 02", ... (sab se chhota khaali number). */
function nextDefaultName(accounts) {
  const used = new Set();
  for (const a of accounts || []) {
    const match = /^Account (\d+)$/.exec(String(a && a.name ? a.name : ''));
    if (match) used.add(parseInt(match[1], 10));
  }
  let n = 1;
  while (used.has(n)) n += 1;
  return `Account ${String(n).padStart(2, '0')}`;
}

/**
 * Naya account object banata hai. `existing` sirf default naam ke liye hai.
 * opts: { id, name, now } — tests ke liye injectable.
 */
function createAccount(existing = [], opts = {}) {
  const now = opts.now instanceof Date ? opts.now : new Date();
  const name = typeof opts.name === 'string' && opts.name.trim()
    ? opts.name.trim().slice(0, 60)
    : nextDefaultName(existing);
  return {
    id: opts.id || newId(),
    name,
    credits: DAILY_CREDITS,
    lastResetDate: localDateString(now),
    lastCreditUseDate: null,
    createdAt: now.toISOString(),
  };
}

/** Account add karta hai (nayi array return). Limit par Roman Urdu error. */
function addAccount(accounts, opts = {}) {
  const list = Array.isArray(accounts) ? accounts : [];
  if (list.length >= MAX_ACCOUNTS) {
    throw new Error(`Zyada se zyada ${MAX_ACCOUNTS} accounts ban sakte hain. Pehle koi purana account delete karein.`);
  }
  const account = createAccount(list, opts);
  return { accounts: [...list, account], account };
}

function findAccount(accounts, id) {
  return (accounts || []).find((a) => a.id === id) || null;
}

function requireAccount(accounts, id) {
  const account = findAccount(accounts, id);
  if (!account) throw new Error('Ye account nahi mila. List refresh karke dobara koshish karein.');
  return account;
}

function renameAccount(accounts, id, name) {
  const clean = String(name == null ? '' : name).trim();
  if (!clean) throw new Error('Account ka naam khaali nahi ho sakta.');
  if (clean.length > 60) throw new Error('Account ka naam bohat lamba hai (zyada se zyada 60 harf).');
  requireAccount(accounts, id);
  return accounts.map((a) => (a.id === id ? { ...a, name: clean } : a));
}

function deleteAccount(accounts, id) {
  requireAccount(accounts, id);
  return accounts.filter((a) => a.id !== id);
}

/**
 * Credits manual +/- ; hamesha 0..999 ke andar clamp.
 * Credits kam hon (video bani) to lastCreditUseDate aaj ki date ho jati hai,
 * taake refresh ka andaza dikhaya ja sake. opts.now tests ke liye hai.
 */
function adjustCredits(accounts, id, delta, opts = {}) {
  const step = Math.trunc(Number(delta));
  if (!Number.isFinite(step) || step === 0) {
    throw new Error('Credits mein tabdeeli sahi number mein likhein (masalan +1 ya -1).');
  }
  requireAccount(accounts, id);
  const now = opts.now instanceof Date ? opts.now : new Date();
  return accounts.map((a) => {
    if (a.id !== id) return a;
    const next = { ...a, credits: clampCredits(a.credits + step) };
    // Use tabhi mark karo jab credits asal mein ghate hon (0 par minus
    // dabane se refresh ka andaza ghalat nahi hona chahiye).
    if (step < 0 && next.credits < clampCredits(a.credits)) {
      next.lastCreditUseDate = localDateString(now);
    }
    return next;
  });
}

/** "Video banayi" mark: credits ghataaye baghair use ki date note kar do. */
function markCreditUse(accounts, id, opts = {}) {
  requireAccount(accounts, id);
  const now = opts.now instanceof Date ? opts.now : new Date();
  return accounts.map((a) => (
    a.id === id ? { ...a, lastCreditUseDate: localDateString(now) } : a
  ));
}

/**
 * Kul credits waghera — SIRF nazar ke liye jama hai. Asal credits har
 * account ke alag rehte hain, ye koi pooled balance nahi hai.
 * runningIds: Set ya array un account ids ka jin ki Flow window khuli hai.
 */
function accountTotals(accounts, runningIds) {
  const list = Array.isArray(accounts) ? accounts : [];
  const running = runningIds instanceof Set ? runningIds : new Set(runningIds || []);
  return {
    totalCredits: list.reduce((sum, a) => sum + clampCredits(a && a.credits), 0),
    accountCount: list.length,
    activeCount: list.filter((a) => running.has(a.id)).length,
  };
}

function isDateString(value) {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

/** Date string mein din jodo (local calendar hisaab, DST se mehfooz). */
function addDaysToDateString(dateStr, days) {
  if (!isDateString(dateStr)) return null;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + days);
  return localDateString(dt);
}

/**
 * Flow credits refresh ka andaza:
 * Google Flow mein roz ke 50 credits pehli video banane se shuru hote hain,
 * agle din fresh 50 milte hain, bache hue credits agle din nahi jate.
 * Is liye expected refresh = aakhri use wale din ke agla din.
 * Use kabhi mark na hua ho to null (pehli video ke baad pata chalega).
 */
function expectedRefreshDate(account) {
  if (!account || !isDateString(account.lastCreditUseDate)) return null;
  return addDaysToDateString(account.lastCreditUseDate, 1);
}

/** App ke apne hisaab se agla reset: aaj ki aadhi raat (local midnight). */
function nextLocalMidnight(now = new Date()) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0, 0);
}

function msUntilLocalMidnight(now = new Date()) {
  return Math.max(0, nextLocalMidnight(now).getTime() - now.getTime());
}

/** "5 ghante 12 minute" jaisi saaf Roman Urdu muddat. */
function formatCountdown(ms) {
  const totalMinutes = Math.max(0, Math.round(Number(ms) / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return `${minutes} minute`;
  if (minutes === 0) return `${hours} ghante`;
  return `${hours} ghante ${minutes} minute`;
}

/**
 * Daily reset: agar lastResetDate aaj se mukhtalif hai to credits wapas 50.
 * Sirf usi account ka reset hota hai jis ki date badli ho.
 * Return: { accounts, changed }
 */
function applyDailyReset(accounts, today = localDateString()) {
  let changed = false;
  const next = (accounts || []).map((a) => {
    if (a.lastResetDate !== today) {
      changed = true;
      // Fresh 50 se kam ho to 50 kar do; 50 se zyada (paid/manual) kabhi
      // daily reset se kam nahi karna.
      return { ...a, credits: Math.max(clampCredits(a.credits), DAILY_CREDITS), lastResetDate: today };
    }
    return a;
  });
  return { accounts: next, changed };
}

/** Disk se aayi hui raw entry ko saaf/safe account banata hai, ya null. */
function sanitizeAccount(raw) {
  if (!raw || typeof raw !== 'object') return null;
  // Id sirf mehfooz haroof mein ho: profile folder aur embedded partition
  // isi id se bante hain, 'a/b' aur 'ab' takra kar account mix kar sakte hain.
  if (typeof raw.id !== 'string' || !/^[A-Za-z0-9-]+$/.test(raw.id)) return null;
  const name = typeof raw.name === 'string' && raw.name.trim()
    ? raw.name.trim().slice(0, 60) : 'Account';
  const lastResetDate = /^\d{4}-\d{2}-\d{2}$/.test(String(raw.lastResetDate || ''))
    ? raw.lastResetDate
    : localDateString();
  const lastCreditUseDate = isDateString(raw.lastCreditUseDate)
    ? raw.lastCreditUseDate
    : null;
  const createdAt = typeof raw.createdAt === 'string' && raw.createdAt
    ? raw.createdAt
    : new Date().toISOString();
  return {
    id: raw.id,
    name,
    credits: clampCredits(raw.credits),
    lastResetDate,
    lastCreditUseDate,
    createdAt,
  };
}

function sanitizeAccounts(raw) {
  if (!Array.isArray(raw)) return null; // shape ghalat = corruption
  const seen = new Set();
  const out = [];
  for (const entry of raw) {
    const account = sanitizeAccount(entry);
    if (!account || seen.has(account.id)) continue;
    seen.add(account.id);
    out.push(account);
    if (out.length >= MAX_ACCOUNTS) break;
  }
  return out;
}

/**
 * accounts.json load karta hai.
 * - File na ho: khaali list.
 * - File corrupt ho: asal file ki copy `.bak` mein rakh kar khaali list
 *   return karta hai (app crash nahi hoti, purana data backup mein mehfooz).
 */
function loadAccounts(filePath, fsImpl = fs) {
  let text;
  try {
    text = fsImpl.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err && err.code === 'ENOENT') return [];
    return [];
  }
  try {
    const parsed = JSON.parse(text);
    const accounts = sanitizeAccounts(parsed);
    if (accounts === null) throw new Error('accounts.json ka format sahi nahi');
    return accounts;
  } catch (err) {
    try {
      const bakPath = fsImpl.existsSync && fsImpl.existsSync(`${filePath}.bak`)
        ? `${filePath}.bak-${Date.now()}` : `${filePath}.bak`;
      fsImpl.copyFileSync(filePath, bakPath);
    } catch (_) { /* backup na ban sake to bhi app chalti rahe */ }
    return [];
  }
}

/** Atomic save: pehle temp file, phir rename — aadhi likhi file kabhi nahi banti. */
function saveAccounts(filePath, accounts, fsImpl = fs) {
  const dir = path.dirname(filePath);
  fsImpl.mkdirSync(dir, { recursive: true });
  const safe = sanitizeAccounts(accounts) || [];
  const tmpPath = `${filePath}.tmp-${process.pid}-${crypto.randomBytes(4).toString('hex')}`;
  fsImpl.writeFileSync(tmpPath, `${JSON.stringify(safe, null, 2)}\n`, 'utf8');
  try {
    fsImpl.renameSync(tmpPath, filePath);
  } catch (err) {
    try { fsImpl.unlinkSync(tmpPath); } catch (_) { /* ignore */ }
    throw err;
  }
  return safe;
}

module.exports = {
  MAX_ACCOUNTS,
  DAILY_CREDITS,
  MIN_CREDITS,
  MAX_CREDITS,
  localDateString,
  clampCredits,
  nextDefaultName,
  createAccount,
  addAccount,
  findAccount,
  renameAccount,
  deleteAccount,
  adjustCredits,
  markCreditUse,
  accountTotals,
  isDateString,
  addDaysToDateString,
  expectedRefreshDate,
  nextLocalMidnight,
  msUntilLocalMidnight,
  formatCountdown,
  applyDailyReset,
  sanitizeAccount,
  sanitizeAccounts,
  loadAccounts,
  saveAccounts,
};
