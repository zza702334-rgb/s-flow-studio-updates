'use strict';
/* S Flow Studio renderer.
   Real data comes from the preload bridge window.sflow (main process).
   If the bridge is absent (plain browser screenshot testing), a clearly
   marked sample fallback is used so the UI still renders standalone. */

const bridge = (typeof window !== 'undefined' && window.sflow) ? window.sflow : null;
const CREDIT_STEP = 10;
const CREDIT_BAR_MAX = 100;

function localDateKey(d) {
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0')
    + '-' + String(d.getDate()).padStart(2, '0');
}

function sampleState() {
  const accounts = [];
  for (let i = 1; i <= 12; i++) {
    accounts.push({
      id: 'sample-' + i,
      name: 'Account ' + i,
      credits: 50,
      running: i === 1,
      loginSaved: i <= 3,
      lastCreditUseDate: i === 1 ? localDateKey(new Date()) : null,
      expectedRefreshDate: i === 1
        ? localDateKey(new Date(Date.now() + 86400000)) : null
    });
  }
  return {
    accounts,
    totals: { totalCredits: 600, accountCount: 12, activeCount: 1 },
    creditRefresh: {
      note: 'Credits refresh: pehli video banane ke agle din fresh 50 milte hain; bache hue credits agle din nahi jate.',
      appResetAt: new Date(new Date().setHours(24, 0, 0, 0)).toISOString(),
      appResetIn: ''
    },
    selectedId: accounts[0].id,
    library: [],
    version: 'preview',
    updateStatus: { state: 'idle', message: 'Preview mode — asal app mein update yahan dikhega', percent: 0 }
  };
}

/* Asal Electron app mein preview wali sample status kabhi flash na ho:
   bridge ho to shuru se hi asal "connect ho raha hai" status dikhao,
   version aur server status main process se aate hi bhar jayenge. */
let state = bridge
  ? {
      accounts: [], selectedId: null, library: [], version: '',
      totals: { totalCredits: 0, accountCount: 0, activeCount: 0 },
      creditRefresh: null, serverSettings: null,
      updateStatus: { state: 'checking', message: 'Server se connect ho raha hai…', percent: 0 }
    }
  : sampleState();
let selectedVideoPath = null;
let upscaleOutputPath = null;
let upscaleOutputs = { '2K': null, '4K': null };
let generatingVideo = false;
const automationApi = (typeof window !== 'undefined' && window.SFlowAutomation) || null;
const promptQueueApi = (typeof window !== 'undefined' && window.SFlowPromptQueue) || null;
let upscaling = false;
let upscaleMode = 'server-2k';
let selectedFlowModel = 'veo-3.1-lite';
try { selectedFlowModel = localStorage.getItem('sflow-model') || selectedFlowModel; } catch (e) {}
if (!['veo-3.1-lite', 'gemini-omni-flash-1.2'].includes(selectedFlowModel)) {
  selectedFlowModel = 'veo-3.1-lite';
} // 'server' = Server AI (asal plan), 'ai' = PC Real-ESRGAN halka, 'fast' = ffmpeg (AI nahi)
const modelSettingsApi = (typeof window !== 'undefined' && window.SFlowModelSettings) || null;
let selectedModelSettings = { aspect: '9:16', duration: 8, resolution: '720p' };
try {
  const savedSettings = JSON.parse(localStorage.getItem('sflow-model-settings') || 'null');
  if (savedSettings && modelSettingsApi) {
    selectedModelSettings = modelSettingsApi.normalizeSettings(selectedFlowModel, savedSettings);
  }
} catch (e) { /* ghalat saved settings par default chalega */ }
let toastTimer = null;
let hiddenFlowAccountId = null;
let generationBoxes = [];
let generationBoxIndex = 0;
let generationBoxTotal = 0;
let batchSelected = new Set();
let batchQueue = [];
let batchRunning = false;
let batchCancelled = false;
let batchDoneCount = 0;
let batchTotalCount = 0;
let batchIndexCount = 0;
let addingAccount = false;

const $ = (id) => document.getElementById(id);
const els = {};

/* ---------- helpers ---------- */
function toast(msg) {
  if (!els.toast) return;
  els.toast.textContent = msg;
  els.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => els.toast.classList.remove('show'), 3600);
}

async function callBridge(fnName, fallbackFn, ...args) {
  if (bridge && typeof bridge[fnName] === 'function') {
    try {
      const result = await bridge[fnName](...args);
      return result;
    } catch (err) {
      toast('Masla aa gaya: ' + (err && err.message ? err.message : fnName));
      return undefined;
    }
  }
  if (fallbackFn) return fallbackFn(...args);
  return undefined;
}

function selectedAccount() {
  return state.accounts.find((a) => a.id === state.selectedId) || state.accounts[0] || null;
}

function formatSize(bytes) {
  const n = Number(bytes);
  if (!isFinite(n) || n <= 0) return '';
  if (n < 1024) return n + ' B';
  if (n < 1024 * 1024) return (n / 1024).toFixed(1) + ' KB';
  if (n < 1024 * 1024 * 1024) return (n / (1024 * 1024)).toFixed(1) + ' MB';
  return (n / (1024 * 1024 * 1024)).toFixed(2) + ' GB';
}

function formatDate(value) {
  if (!value) return '';
  const d = new Date(value);
  if (isNaN(d.getTime())) return '';
  return d.toLocaleDateString() + ' ' + d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

/* Windows path (C:\Videos\my file.mp4) ya POSIX path ko file:// URL banao */
function pathToFileUrl(p) {
  if (!p) return '';
  let s = String(p).replace(/\\/g, '/');
  if (/^[a-zA-Z]:\//.test(s)) s = '/' + s;          // C:/... -> /C:/...
  else if (!s.startsWith('/')) s = '/' + s;
  return 'file://' + s.split('/').map((seg, i) =>
    (i === 1 && /^[a-zA-Z]:$/.test(seg)) ? seg : encodeURIComponent(seg)
  ).join('/');
}

function escapeHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/* ---------- theme ---------- */
function applyTheme(theme) {
  const valid = ['pearl', 'peach', 'sunset'];
  const t = valid.includes(theme) ? theme : 'peach';
  document.documentElement.setAttribute('data-theme', t);
  document.querySelectorAll('[data-theme-btn]').forEach((btn) => {
    btn.classList.toggle('active', btn.getAttribute('data-theme-btn') === t);
  });
  try { localStorage.setItem('sflow-theme', t); } catch (e) { /* ignore */ }
}

/* ---------- render ---------- */

function formatCountdownMs(ms) {
  const totalMinutes = Math.max(0, Math.round(ms / 60000));
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (hours <= 0) return minutes + ' minute';
  if (minutes === 0) return hours + ' ghante';
  return hours + ' ghante ' + minutes + ' minute';
}

function formatCountdownHMS(ms) {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const minutes = Math.floor((totalSec % 3600) / 60);
  const seconds = totalSec % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return pad(hours) + ':' + pad(minutes) + ':' + pad(seconds)
    + ' (' + hours + ' ghante ' + minutes + ' minute ' + seconds + ' second)';
}
function nextMidnightMs(now) {
  const d = new Date(now || Date.now());
  d.setHours(24, 0, 0, 0);
  return d.getTime();
}
function accountRefreshTargetMs(acc) {
  if (acc && acc.expectedRefreshDate) {
    const parts = String(acc.expectedRefreshDate).split('-').map(Number);
    if (parts.length === 3 && parts.every((n) => isFinite(n))) {
      return new Date(parts[0], parts[1] - 1, parts[2]).getTime();
    }
  }
  return nextMidnightMs();
}
function renderRefreshCountdowns() {
  renderTotals();
  const now = Date.now();
  // Overall timer: sab se pehle refresh hone wale account ka andaza,
  // warna aadhi raat tak ka waqt.
  let target = nextMidnightMs(now);
  const targets = state.accounts
    .filter((acc) => acc.expectedRefreshDate)
    .map((acc) => accountRefreshTargetMs(acc))
    .filter((t) => t > now);
  if (targets.length) target = Math.min.apply(null, targets);
  if (els.refreshCountdown) {
    els.refreshCountdown.textContent = formatCountdownHMS(target - now);
  }
  document.querySelectorAll('[data-refresh-countdown]').forEach((el) => {
    const acc = state.accounts.find((a) => a.id === el.getAttribute('data-refresh-countdown'));
    if (!acc) return;
    el.textContent = acc.expectedRefreshDate
      ? (accountRefreshTargetMs(acc) > now
        ? 'Fresh 50 mein baqi (andaza): ' + formatCountdownHMS(accountRefreshTargetMs(acc) - now)
        : 'Fresh 50 aa chuke honge (andaza) — video banane par pata chalega')
      : 'Refresh countdown pehli video ke baad shuru hoga · Aadhi raat tak: '
        + formatCountdownHMS(nextMidnightMs(now) - now);
  });
}

function renderTotals() {
  const totals = state.totals || {
    totalCredits: state.accounts.reduce((sum, a) => sum + (Number(a.credits) || 0), 0),
    accountCount: state.accounts.length,
    activeCount: state.accounts.filter((a) => a.running).length
  };
  if (els.totalCredits) els.totalCredits.textContent = totals.totalCredits;
  if (els.totalAccounts) els.totalAccounts.textContent = totals.accountCount + ' accounts';
  if (els.totalActive) {
    els.totalActive.innerHTML = '<span class="status-light light-active" aria-hidden="true"></span>'
      + (totals.connectedCount != null ? totals.connectedCount : totals.activeCount) + ' connect';
  }
  if (els.appResetNote) {
    const resetAt = state.creditRefresh && state.creditRefresh.appResetAt
      ? new Date(state.creditRefresh.appResetAt) : null;
    if (resetAt && !isNaN(resetAt.getTime())) {
      els.appResetNote.textContent = 'App ke hisaab se credits aadhi raat ko fresh honge — '
        + formatCountdownMs(resetAt.getTime() - Date.now()) + ' baqi. '
        + '(Asal Flow refresh pehli video ke agle din hota hai.)';
    } else {
      els.appResetNote.textContent = '';
    }
  }
}

function refreshTextFor(acc) {
  if (acc.expectedRefreshDate) {
    return 'Fresh 50 ka andaza: ' + acc.expectedRefreshDate + ' (pehli video ke agle din)';
  }
  return 'Refresh: pehli video ke baad pata chalega';
}

function renderAccounts() {
  const list = els.accountList;
  // Periodic refresh rename wala khana gum na kare.
  const preservedRename = list.querySelector('.rename-row');
  const preservedRenameId = preservedRename && preservedRename.closest('[data-account-id]')
    ? preservedRename.closest('[data-account-id]').getAttribute('data-account-id') : null;
  const preservedRenameFocus = preservedRename
    && preservedRename.contains(document.activeElement);
  list.innerHTML = '';
  const headerTotal = state.accounts.reduce(
    (sum, a) => sum + (Number(a.credits) || 0), 0);
  els.accountCount.textContent = state.accounts.length
    + ' accounts \u2022 Kul ' + headerTotal + ' credits';
  const sel = selectedAccount();
  els.selectedLabel.textContent = sel
    ? 'Selected: ' + sel.name + ' · ' + sel.credits + ' credits'
    : 'Koi account select nahi';

  if (!state.accounts.length) {
    list.innerHTML = '<div class="library-empty">Abhi koi account nahi hai. Upar naam likh kar Add Account dabao.</div>';
    return;
  }

  state.accounts.forEach((acc, idx) => {
    const credits = Math.max(0, Number(acc.credits) || 0);
    const pct = Math.min(100, Math.round((credits / CREDIT_BAR_MAX) * 100));
    const card = document.createElement('div');
    card.className = 'account-card' + (sel && acc.id === sel.id ? ' selected' : '');
    card.setAttribute('data-account-id', acc.id);
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    // 0.1.12: green light sirf pakke connect par (asal login check).
    const conn = acc.connection || {};
    const statusText = conn.label
      || (acc.loginSaved ? 'Login save lagta hai — pakka check Chrome khulne par hoga' : 'Login baqi hai');
    const statusClass = conn.connected ? 'status-active'
      : conn.state === 'saved' ? 'status-saved' : 'status-off';
    const lightClass = conn.connected ? 'light-active'
      : conn.state === 'saved' ? 'light-saved' : 'light-off';
    card.innerHTML =
      '<div class="account-top">' +
        '<span class="avatar-wrap"><span class="account-avatar">' + (idx + 1) + '</span>' +
        '<span class="status-light ' + lightClass + '" aria-hidden="true"></span></span>' +
        '<span class="min-w-0">' +
          '<span class="account-name">' + escapeHtml(acc.name) + '</span><br>' +
          '<span class="account-sub ' + statusClass + '">' +
            '<span class="status-light ' + lightClass + '" aria-hidden="true"></span>' + statusText +
          '</span>' +
          (acc.running
            ? '<br><span class="account-sub login-saved">Chrome khula hai</span>' : '') +
        '</span>' +
        (sel && acc.id === sel.id ? '<span class="selected-tag">SELECTED</span>' : '') +
      '</div>' +
      '<div class="credits-row">' +
        '<span class="credits-label">Credits</span>' +
        '<span class="credits-track"><span class="credits-bar' + (credits <= 10 ? ' low' : '') +
          '"></span></span>' +
        '<span class="credits-num">' + credits + '</span>' +
      '</div>' +
      '<p class="account-refresh">' + escapeHtml(refreshTextFor(acc)) + '</p>' +
      '<p class="account-refresh account-countdown" data-refresh-countdown="' + escapeHtml(acc.id) + '"></p>' +
      '<div class="account-actions">' +
        '<button type="button" class="mini-btn" data-act="video">Video banayi &#10003;</button>' +
        '<button type="button" class="mini-btn" data-act="minus">− ' + CREDIT_STEP + ' Credits</button>' +
        '<button type="button" class="mini-btn" data-act="plus">+ ' + CREDIT_STEP + ' Credits</button>' +
        '<button type="button" class="mini-btn" data-act="rename">Naam Badlo</button>' +
        '<button type="button" class="mini-btn danger" data-act="delete">Delete</button>' +
      '</div>';

    const bar = card.querySelector('.credits-bar');
    if (bar) bar.style.width = pct + '%';
    card.addEventListener('click', (ev) => {
      if (ev.target.closest('[data-act]')) return;
      selectAccount(acc.id);
    });
    card.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); selectAccount(acc.id); }
    });
    card.querySelectorAll('[data-act]').forEach((btn) => {
      btn.addEventListener('click', async (ev) => {
        ev.stopPropagation();
        const act = btn.getAttribute('data-act');
        if (act === 'video') await markVideoBanayi(acc);
        else if (act === 'plus') await adjustCredits(acc.id, CREDIT_STEP);
        else if (act === 'minus') await adjustCredits(acc.id, -CREDIT_STEP);
        else if (act === 'rename') renameAccount(acc, card);
        else if (act === 'delete') await deleteAccount(acc);
      });
    });
    list.appendChild(card);
  });
  if (preservedRename && preservedRenameId) {
    const host = list.querySelector('[data-account-id="' + preservedRenameId + '"]');
    if (host) {
      host.appendChild(preservedRename);
      if (preservedRenameFocus) {
        const input = preservedRename.querySelector('input');
        if (input) input.focus();
      }
    }
  }
}

function renderLibrary() {
  const list = els.libraryList;
  // Refresh khule hue 2K/4K options band na kare.
  const preservedUpscaleOpen = new Set();
  list.querySelectorAll('.library-item').forEach((el) => {
    const opts = el.querySelector('.library-upscale-options');
    if (opts && !opts.hidden) preservedUpscaleOpen.add(el.getAttribute('data-path'));
  });
  list.innerHTML = '';
  const items = Array.isArray(state.library) ? state.library : [];
  if (!items.length) {
    list.innerHTML = '<div class="library-empty">Library khaali hai. Flow se video download karke ' +
      '&ldquo;Video Import Karo&rdquo; dabao, video yahan aa jayegi.</div>';
    return;
  }
  items.forEach((item) => {
    const btn = document.createElement('div');
    btn.className = 'library-item' + (item.path === selectedVideoPath ? ' selected' : '');
    btn.setAttribute('data-path', item.path);
    btn.setAttribute('role', 'button'); btn.setAttribute('tabindex', '0');
    const meta = [formatSize(item.size), formatDate(item.modified)].filter(Boolean).join(' · ');
    btn.innerHTML =
      '<input type="checkbox" class="library-batch-check" aria-label="Batch upscale ke liye select karo">' +
      '<span class="library-play">&#9654;</span>' +
      '<span class="min-w-0"><span class="library-name">' + escapeHtml(item.name || item.path) + '</span>' +
      (meta ? '<br><span class="library-meta">' + escapeHtml(meta) + '</span>' : '') + '</span>';
    const upWrap = document.createElement('span');
    upWrap.className = 'library-upscale-wrap';
    upWrap.innerHTML = '<button type="button" class="btn btn-primary btn-small library-upscale-btn">&#10022; Upscale</button>'
      + '<span class="library-upscale-options" hidden>'
      + '<button type="button" class="btn btn-gold btn-small" data-upscale-target="2K">2K</button>'
      + '<button type="button" class="btn btn-coral btn-small" data-upscale-target="4K">4K</button></span>';
    upWrap.addEventListener('click', (ev) => ev.stopPropagation());
    const upBtn = upWrap.querySelector('.library-upscale-btn');
    const upOptions = upWrap.querySelector('.library-upscale-options');
    if (preservedUpscaleOpen.has(item.path)) upOptions.hidden = false;
    upBtn.addEventListener('click', () => {
      upOptions.hidden = !upOptions.hidden;
      upBtn.setAttribute('aria-expanded', upOptions.hidden ? 'false' : 'true');
    });
    upWrap.querySelectorAll('[data-upscale-target]').forEach((opt) => {
      opt.addEventListener('click', () => {
        selectVideo(item);
        startUpscaleTarget(opt.getAttribute('data-upscale-target'));
      });
    });
    btn.appendChild(upWrap);
    const check = btn.querySelector('.library-batch-check');
    check.checked = batchSelected.has(item.path);
    check.addEventListener('click', (ev) => ev.stopPropagation());
    check.addEventListener('change', () => {
      if (check.checked) batchSelected.add(item.path); else batchSelected.delete(item.path);
      renderBatchControls();
    });
    btn.addEventListener('click', () => selectVideo(item));
    btn.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') selectVideo(item); });
    list.appendChild(btn);
  });
}

/* Cloudflare server connection + update status, chhoti si line mein.
   States: connected/online (server version ke saath), checking,
   offline/retry, available, downloading (MB + percent), downloaded, error. */
function renderUpdate(status) {
  const s = status || state.updateStatus || {};
  const st = String(s.state || 'idle').toLowerCase();
  const serverVersion = s.serverVersion || s.latestVersion || s.version || null;
  let text = s.message || '';
  if (!text) {
    const labels = {
      idle: 'Server se connected hai',
      connected: 'Server se connected hai',
      online: 'Server se connected hai',
      checking: 'Server se update check ho raha hai…',
      available: 'Naya update mil gaya hai, download shuru ho raha hai…',
      downloading: 'Update download ho raha hai…',
      downloaded: 'Update tayyar hai, app band karke dobara kholo',
      'not-available': 'Server se connected hai · App bilkul latest hai',
      offline: 'Internet/server se connection nahi — dobara try karo',
      retry: 'Connection dobara try ho raha hai…',
      retrying: 'Connection dobara try ho raha hai…',
      error: 'Server/update mein masla aa gaya — dobara try karo',
      'update-blocked': 'Server se connect hai — update install ruka hai, Dobara Try Karo',
      installing: 'Update install ho raha hai, app khud wapas khulegi…'
    };
    text = labels[st] || ('Server: ' + st);
  }
  if (serverVersion && !text.includes(String(serverVersion))) {
    text += ' · Server version v' + serverVersion;
  }
  const pct = Number(s.percent);
  if (st === 'downloading' || (isFinite(pct) && pct > 0 && pct < 100)) {
    if (isFinite(pct)) text += ' · ' + Math.round(pct) + '%';
    if (s.mbTotal) text += ' (' + (s.mbDone || 0) + ' / ' + s.mbTotal + ' MB)';
    else if (s.mbDone) text += ' (' + s.mbDone + ' MB)';
  }
  els.updateStatus.textContent = text;
  if (els.updateDot) els.updateDot.setAttribute('data-state', st);
  if (els.checkUpdateBtn) {
    els.checkUpdateBtn.textContent =
      (st === 'offline' || st === 'error' || st === 'update-blocked') ? 'Dobara Try Karo' : 'Check Update';
    els.checkUpdateBtn.disabled = (st === 'downloading' || st === 'installing');
  }
  els.versionLabel.textContent = state.version ? 'v' + state.version : '';
}

function saveModelSettings() {
  try {
    localStorage.setItem('sflow-model', selectedFlowModel);
    localStorage.setItem('sflow-model-settings', JSON.stringify(selectedModelSettings));
  } catch (e) { /* storage band ho to selection is session mein rahegi */ }
}
function settingButton(setting, value, label) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'setting-btn';
  btn.setAttribute('data-setting', setting);
  btn.setAttribute('data-value', String(value));
  btn.textContent = label;
  const active = String(selectedModelSettings[setting]) === String(value);
  btn.classList.toggle('selected', active);
  btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  btn.addEventListener('click', () => selectModelSetting(setting, value));
  return btn;
}
function renderModelSelection() {
  document.querySelectorAll('[data-model]').forEach((card) => {
    const active = card.getAttribute('data-model') === selectedFlowModel;
    card.classList.toggle('selected', active);
    card.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  if (!modelSettingsApi) return;
  selectedModelSettings = modelSettingsApi.normalizeSettings(
    selectedFlowModel, selectedModelSettings);
  document.querySelectorAll('[data-setting="aspect"]').forEach((btn) => {
    const active = btn.getAttribute('data-value') === selectedModelSettings.aspect;
    btn.classList.toggle('selected', active);
    btn.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
  const cfg = modelSettingsApi.modelConfig(selectedFlowModel);
  if (els.durationOptions) {
    els.durationOptions.innerHTML = '';
    cfg.durations.forEach((seconds) => {
      els.durationOptions.appendChild(
        settingButton('duration', seconds, seconds + ' sec'));
    });
  }
  if (els.resolutionOptions) {
    els.resolutionOptions.innerHTML = '';
    cfg.resolutions.forEach((resolution) => {
      els.resolutionOptions.appendChild(
        settingButton('resolution', resolution, resolution));
    });
  }
  const summary = modelSettingsApi.summaryText(selectedFlowModel, selectedModelSettings);
  if (els.modelSettingsSummary) els.modelSettingsSummary.textContent = 'Selected: ' + summary;
  if (els.promptSettingsSummary) els.promptSettingsSummary.textContent = 'Selected: ' + summary;
}
function selectModelSetting(setting, value) {
  selectedModelSettings[setting] = setting === 'duration' ? Number(value) : value;
  if (modelSettingsApi) {
    selectedModelSettings = modelSettingsApi.normalizeSettings(
      selectedFlowModel, selectedModelSettings);
  }
  saveModelSettings();
  renderModelSelection();
}
function selectFlowModel(model) {
  selectedFlowModel = model;
  if (modelSettingsApi) {
    selectedModelSettings = modelSettingsApi.normalizeSettings(
      selectedFlowModel, selectedModelSettings);
  }
  saveModelSettings();
  renderModelSelection();
  toast(model === 'veo-3.1-lite' ? 'Veo 3.1 Lite select ho gaya' : 'Gemini Omni Flash 1.2 select ho gaya');
}
function renderAll() {
  renderAccounts();
  renderRefreshCountdowns();
  renderLibrary();
  renderModelSelection();
  updateFlowBackendStatus();
  renderBatchControls();
  renderUpdate(state.updateStatus);
  updateActionButtons();
}

function updateActionButtons() {
  const sel = selectedAccount();
  const hasVideo = !!selectedVideoPath;
  els.upscaleBtn.disabled = !hasVideo || upscaling;
  els.cancelUpscaleBtn.disabled = !upscaling;
  if (els.pauseUpscaleBtn) els.pauseUpscaleBtn.disabled = !upscaling;
  els.downloadOriginalBtn.disabled = !hasVideo;
  els.download2kBtn.disabled = !upscaleOutputs['2K'];
  if (els.download4kBtn) els.download4kBtn.disabled = !upscaleOutputs['4K'];
  if (els.generateVideoBtn) els.generateVideoBtn.disabled = generatingVideo || !sel;
  if (els.upscaleMenuBtn) els.upscaleMenuBtn.disabled = !hasVideo || upscaling;
  if (els.upscale2kBtn) els.upscale2kBtn.disabled = !hasVideo || upscaling;
  if (els.upscale4kBtn) els.upscale4kBtn.disabled = !hasVideo || upscaling;
  els.openFlowBtn.disabled = !sel;
  if (els.openModelBtn) els.openModelBtn.disabled = !sel;
}

function applyState(newState) {
  if (!newState || typeof newState !== 'object') return;
  state = {
    accounts: Array.isArray(newState.accounts) ? newState.accounts : state.accounts,
    selectedId: newState.selectedId != null ? newState.selectedId : state.selectedId,
    library: Array.isArray(newState.library) ? newState.library : state.library,
    version: newState.version != null ? newState.version : state.version,
    updateStatus: newState.updateStatus || state.updateStatus,
    totals: newState.totals || state.totals,
    creditRefresh: newState.creditRefresh || state.creditRefresh,
    serverSettings: newState.serverSettings || state.serverSettings
  };
  if (state.serverSettings && els.serverList) {
    const servers = state.serverSettings.servers || [];
    els.serverList.innerHTML = '';
    servers.forEach((srv, index) => {
      const row = document.createElement('div');
      row.className = 'server-row';
      const label = document.createElement('span');
      label.textContent = `${index + 1}. ${srv.name} — ${srv.endpoint}${srv.hasKey ? ' · token save hai' : ''}`;
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'mini-btn danger';
      remove.textContent = 'Hatao';
      remove.addEventListener('click', async () => {
        await callBridge('removeServer', null, index);
        await refreshState();
      });
      row.appendChild(label);
      row.appendChild(remove);
      els.serverList.appendChild(row);
    });
    els.serverSettingsStatus.textContent = servers.length
      ? `${servers.length} server lage hue hain, tartib se try honge.`
      : 'Abhi koi AI server nahi laga.';
  }
  ['2K', '4K'].forEach((target) => {
    if (upscaleOutputs[target]
        && !state.library.some((v) => v.path === upscaleOutputs[target])) {
      upscaleOutputs[target] = null;
    }
  });
  if (selectedVideoPath && !state.library.some((v) => v.path === selectedVideoPath)) {
    /* video library se gayi to player saaf karo, lekin 2K output rehne do */
    selectedVideoPath = null;
    els.videoPlayer.removeAttribute('src');
    els.videoPlayer.load();
    els.playerEmpty.hidden = false;
    els.nowPlaying.textContent = '';
  }
  renderAll();
}

async function refreshState() {
  if (bridge && typeof bridge.getState === 'function') {
    const fresh = await callBridge('getState');
    if (fresh) { applyState(fresh); return; }
  }
  renderAll();
}

/* ---------- actions ---------- */
async function selectAccount(id) {
  if (generatingVideo) { toast('Video ban rahi hai, account abhi mat badlo. Tayyar honay do.'); return; }
  state.selectedId = id;
  renderAccounts(); updateFlowBackendStatus(); updateActionButtons();
  const result = await callBridge('selectAccount', null, id);
  if (result && typeof result === 'object') applyState(result);
  const sel = selectedAccount();
  if (sel) toast(sel.name + ' select ho gaya · ' + sel.credits + ' credits');
}

async function adjustCredits(id, delta) {
  const result = await callBridge('adjustCredits', () => {
    const acc = state.accounts.find((a) => a.id === id);
    if (acc) acc.credits = Math.max(0, (Number(acc.credits) || 0) + delta);
    return null;
  }, id, delta);
  if (result && typeof result === 'object') applyState(result);
  else if (bridge) await refreshState();
  else renderAll();
}

async function markVideoBanayi(acc) {
  const result = await callBridge('markCreditUse', () => {
    acc.lastCreditUseDate = localDateKey(new Date());
    acc.expectedRefreshDate = localDateKey(new Date(Date.now() + 86400000));
    return null;
  }, acc.id);
  if (bridge && !result) return;
  if (result && typeof result === 'object') applyState(result);
  else if (bridge) await refreshState();
  else renderAll();
  toast(acc.name + ': video banayi mark ho gaya, fresh 50 kal ka andaza hai');
}

/* Electron mein window.prompt kaam nahi karta, is liye naam card ke andar hi badlo */
function renameAccount(acc, card) {
  if (card.querySelector('.rename-row')) return;
  const row = document.createElement('div');
  row.className = 'add-row rename-row';
  row.style.margin = '11px 0 0';
  const input = document.createElement('input');
  input.type = 'text';
  input.value = acc.name;
  input.maxLength = 60;
  input.setAttribute('aria-label', 'Account ka naya naam');
  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn btn-primary btn-small';
  saveBtn.textContent = 'Save Karo';
  row.appendChild(input);
  row.appendChild(saveBtn);
  card.appendChild(row);
  input.focus();
  input.select();
  const commit = async () => {
    const name = input.value.trim();
    if (!name || name === acc.name) { row.remove(); return; }
    const result = await callBridge('renameAccount', () => { acc.name = name; return null; }, acc.id, name);
    if (bridge && !result) return;
    if (result && typeof result === 'object') applyState(result);
    else if (bridge) await refreshState();
    else renderAll();
    toast('Naam badal gaya: ' + name);
  };
  saveBtn.addEventListener('click', commit);
  input.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') commit();
    if (ev.key === 'Escape') row.remove();
  });
  row.addEventListener('click', (ev) => ev.stopPropagation());
}

async function deleteAccount(acc) {
  if (generatingVideo) { toast('Video ban rahi hai, account abhi delete mat karo.'); return; }
  if (!window.confirm('"' + acc.name + '" delete kar dein? Ye wapas nahi aayega.')) return;
  if (hiddenFlowAccountId === acc.id && els.hiddenFlowHost) {
    hiddenFlowAccountId = null;
    els.hiddenFlowHost.innerHTML = '';
  }
  const result = await callBridge('deleteAccount', () => {
    state.accounts = state.accounts.filter((a) => a.id !== acc.id);
    if (state.selectedId === acc.id) state.selectedId = state.accounts[0] ? state.accounts[0].id : null;
    return null;
  }, acc.id);
  if (bridge && !result) return;
  if (result && typeof result === 'object') applyState(result);
  else if (bridge) await refreshState();
  else renderAll();
  toast(acc.name + ' delete ho gaya');
}

async function addAccount() {
  if (addingAccount) return;
  if (generatingVideo) { toast('Video ban rahi hai, naya account thodi dair baad banao.'); return; }
  addingAccount = true;
  try {
  const input = els.newAccountName;
  const name = input.value.trim() || ('Account ' + (state.accounts.length + 1));
  const result = await callBridge('addAccount', () => {
    const acc = { id: 'sample-' + Date.now(), name, credits: 50, running: false };
    state.accounts.push(acc);
    state.selectedId = acc.id;
    return null;
  }, name);
  if (bridge && !result) return;
  input.value = '';
  if (result && typeof result === 'object') applyState(result);
  else if (bridge) await refreshState();
  else renderAll();
  toast(name + ' add ho gaya — Chrome mein Flow khul raha hai, wahan Gmail lagao');
  // Chrome main process khud kholta hai (Add Account par direct Flow).
  } finally { addingAccount = false; }
}

async function openFlowForSelected() {
  const sel = selectedAccount();
  if (!sel) { toast('Pehle ek account select karo'); return; }
  const result = await callBridge('openFlow', () => {
    toast('Preview mode: asal app mein Chrome mein Flow khulega');
    return null;
  }, sel.id);
  if (bridge && !result) return;
  if (result && typeof result === 'object') applyState(result);
  else if (bridge) { toast(sel.name + ' ka Flow Chrome mein khul raha hai — wahan Gmail lagao'); await refreshState(); }
  else renderAll();
}

function updateFlowBackendStatus() {
  if (!els.flowBackendStatus) return;
  const sel = selectedAccount();
  if (!sel) {
    els.flowBackendStatus.textContent = 'Pehle ek account select karo. Video peeche backend mein banegi, Flow yahan nazar nahi aayega.';
  } else if (sel.connection && sel.connection.connected) {
    els.flowBackendStatus.textContent = sel.name + ' connect hai (green light, login pakka). Prompt likho, video peeche backend mein khud banegi.';
  } else if (sel.connection && sel.connection.state === 'saved') {
    els.flowBackendStatus.textContent = sel.name + ' ka login save lagta hai. Video Banao dabane par asal check hoga; login na ho to Chrome wala button dabakar Gmail lagao.';
  } else {
    els.flowBackendStatus.textContent = sel.name + ' ka login baqi hai: "Chrome Mein Flow Kholo — Gmail Lagao" dabakar Gmail lagao, phir green light aa jayegi.';
  }
}

/* Flow screen par NAHI dikhta: hidden webview screen se bahar peeche
   chalta hai, sirf Video Banao par banta hai. Har account ki alag
   persistent partition, login mehfooz rehta hai. */
function ensureHiddenFlow() {
  if (!els.hiddenFlowHost) return null;
  const sel = selectedAccount();
  if (!sel) { hiddenFlowAccountId = null; els.hiddenFlowHost.innerHTML = ''; return null; }
  if (hiddenFlowAccountId === sel.id && els.hiddenFlowHost.firstChild) {
    return els.hiddenFlowHost.firstChild;
  }
  hiddenFlowAccountId = sel.id;
  els.hiddenFlowHost.innerHTML = '';
  let view;
  if (bridge) {
    view = document.createElement('webview');
    view.setAttribute('partition', 'persist:sflow-' + String(sel.id).replace(/[^A-Za-z0-9-]/g, ''));
    view.setAttribute('allowpopups', '');
    view.setAttribute('webpreferences', 'contextIsolation=yes,nodeIntegration=no,sandbox=yes');
  } else {
    view = document.createElement('iframe');
    view.setAttribute('title', 'Google Flow backend');
  }
  view.setAttribute('src', 'https://flow.google.com/?pli=1');
  view.addEventListener('did-fail-load', (ev) => {
    if (ev && ev.errorCode === -3) return;
    if (els.flowBackendStatus) els.flowBackendStatus.textContent = 'Flow peeche load nahi ho saka' + (ev && ev.errorDescription ? ': ' + ev.errorDescription : '') + '. Internet check karke dobara Video Banao dabao.';
  });
  els.hiddenFlowHost.appendChild(view);
  return view;
}

/* Generation loading boxes: har video ka apna khoobsurat video-size box.
   Asal percent maloom nahi hota, is liye jhoota percent nahi — sirf
   asal marhala likha aata hai. Tayyar video usi box mein chalti hai. */
function createGenerationBoxes(prompts, concurrency) {
  const activeLimit = Math.min(prompts.length, Math.max(1, Number(concurrency) || 1));
  generationBoxes = [];
  if (!els.generationStage) return;
  els.generationStage.innerHTML = '';
  els.generationStage.hidden = false;
  const ratio = selectedModelSettings && selectedModelSettings.aspect === '16:9'
    ? 'ratio-16-9' : 'ratio-9-16';
  prompts.forEach((prompt, i) => {
    const box = document.createElement('div');
    box.className = 'gen-box ' + ratio;
    box.innerHTML = '<div class="gen-loading">'
      + '<svg class="gen-waves" viewBox="0 0 400 400" preserveAspectRatio="none" aria-hidden="true">'
      + '<path d="M-20 90 C 90 40, 180 140, 300 90 S 430 60, 440 90"/>'
      + '<path d="M-20 300 C 90 250, 200 350, 310 300 S 430 270, 440 300"/>'
      + '<path d="M-20 190 C 110 150, 230 230, 440 180"/>'
      + '<path d="M-20 140 C 100 100, 220 190, 440 130"/>'
      + '<path d="M-20 350 C 110 310, 240 390, 440 340"/></svg>'
      + '<span class="gen-spark s1"></span><span class="gen-spark s2"></span>'
      + '<span class="gen-spark s3"></span><span class="gen-spark s4"></span>'
      + '<span class="gen-spark s5"></span><span class="gen-spark s6"></span>'
      + '<div class="gen-inner">'
      + '<span class="gen-logo-wrap"><span class="gen-halo"></span><span class="gen-ring"></span><span class="gen-ring2"></span>'
      + '<span class="gen-orbit"><i class="o1"></i><i class="o2"></i><i class="o3"></i></span>'
      + '<img src="../../assets/logo-spectacular.webp" alt="">'
      + '<span class="gen-play"></span></span>'
      + '<p class="gen-status">Video ' + (i + 1) + '/' + prompts.length + ' — intezar mein hai</p>'
      + '<p class="gen-sub"></p><p class="gen-time">0:00 guzra</p>'
      + '<span class="gen-steps"><i></i><i></i><i></i><i></i></span>'
      + '<span class="gen-bar"><span class="gen-bar-fill"></span></span>'
      + '</div></div>';
    box.querySelector('.gen-sub').textContent = prompt.slice(0, 90);
    if (i >= activeLimit) {
      box.classList.add('gen-waiting');
      box.querySelector('.gen-status').textContent =
        'Video ' + (i + 1) + '/' + prompts.length + ' — intezar list mein hai';
    }
    els.generationStage.appendChild(box);
    generationBoxes.push(box);
  });
  if (prompts.length > activeLimit) {
    const wait = document.createElement('p');
    wait.className = 'gen-waiting-list';
    wait.textContent = 'Intezar list: ' + (prompts.length - activeLimit)
      + ' prompts — ek video khatam hogi to agli khud chalegi.';
    els.generationStage.appendChild(wait);
  }
  if (window.__genTicker) clearInterval(window.__genTicker);
  window.__genTicker = setInterval(() => {
    generationBoxes.forEach((box) => {
      const el = box.querySelector('.gen-time');
      if (!el || box.classList.contains('done') || box.classList.contains('failed')) return;
      const start = Number(box.dataset.startedAt || 0);
      if (!start) return;
      const sec = Math.floor((Date.now() - start) / 1000);
      el.textContent = Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0') + ' guzra';
    });
  }, 1000);
}
function setGenerationBox(i, status, cls) {
  const box = generationBoxes[i];
  if (!box) return;
  if (!box.dataset.startedAt) box.dataset.startedAt = String(Date.now());
  if (cls) box.classList.add(cls);
  box.classList.toggle('downloading', /download/i.test(status || ''));
  const el = box.querySelector('.gen-status');
  if (el) { el.textContent = status; el.classList.add('gen-dots'); }
}
function showVideoInGenerationBox(i, item) {
  const box = generationBoxes[i];
  if (!box || !item || !item.path) return;
  box.classList.add('done');
  box.innerHTML = '';
  const vid = document.createElement('video');
  vid.controls = true;
  vid.autoplay = true;
  vid.playsInline = true;
  vid.src = pathToFileUrl(item.path);
  box.appendChild(vid);
  const playPromise = vid.play && vid.play();
  if (playPromise && playPromise.catch) playPromise.catch(() => {});
}

async function generateVideoInsideFlow() {
  const startSel = selectedAccount();
  if (!startSel) { toast('Pehle ek account select karo'); return; }
  const rawPrompt = els.promptInput ? els.promptInput.value : '';
  const parsed = promptQueueApi
    ? promptQueueApi.parsePrompts(rawPrompt)
    : { prompts: rawPrompt.trim() ? [rawPrompt.trim()] : [], truncated: false, max: 10 };
  const prompts = parsed.prompts;
  if (!prompts.length) { toast('Pehle prompt likho'); if (els.promptInput) els.promptInput.focus(); return; }
  if (generatingVideo) return;
  const concurrencyEarly = Math.min(3, Math.max(1,
    Number(els.parallelSelect && els.parallelSelect.value) || 2));
  createGenerationBoxes(prompts, concurrencyEarly);
  if (!bridge || !automationApi) {
    if (els.generateStatus) els.generateStatus.textContent = 'Preview mode hai: asal app mein videos peeche backend mein accounts par baneingi.';
    return;
  }
  generatingVideo = true;
  updateActionButtons();
  const summary = modelSettingsApi ? modelSettingsApi.summaryText(selectedFlowModel, selectedModelSettings) : '';
  const estimate = modelSettingsApi
    ? modelSettingsApi.estimateCredits(selectedFlowModel, selectedModelSettings) : 0;
  const concurrency = Math.min(3, Math.max(1,
    Number(els.parallelSelect && els.parallelSelect.value) || 2));
  generationBoxTotal = prompts.length;
  let doneCount = 0;
  let stopReason = '';
  const failedAccounts = new Set();
  const busyAccounts = new Set();
  const reserved = new Map();
  let nextIndex = 0;
  let webviewLock = Promise.resolve();
  const label = (i, acc, phase) => 'Video ' + (i + 1) + '/' + prompts.length
    + ' · ' + (acc ? acc.name : 'Account') + ' — ' + phase;
  const say = (text) => { if (els.generateStatus) els.generateStatus.textContent = text; };

  async function deduct(acc) {
    const now = state.accounts.find((a) => a.id === acc.id) || acc;
    if (estimate > 0 && now.credits > 0) {
      await callBridge('adjustCredits', null, acc.id, -Math.min(estimate, now.credits));
    } else {
      await callBridge('markCreditUse', null, acc.id);
    }
    await refreshState();
  }

  /* Ek video ek account par. Natija: ok / fail (agla account try) /
     uncertain (sab rukna, double Generate nahi). */
  async function runOne(i, prompt, acc) {
    generationBoxIndex = i;
    if (generationBoxes[i]) generationBoxes[i].classList.remove('gen-waiting');
    setGenerationBox(i, label(i, acc, 'prompt aur settings lag rahi hain'));
    say(label(i, acc, acc.name + ' ke Chrome se peeche video ban rahi hai (' + summary
      + '). Ek saath ' + concurrency + ' tak videos chalengi, har video alag account par.'));
    if (bridge && typeof bridge.generateViaChrome === 'function') {
      let outcome = null;
      try {
        outcome = await bridge.generateViaChrome({
          accountId: acc.id, model: selectedFlowModel,
          settings: selectedModelSettings, prompt,
        });
      } catch (e) { outcome = null; }
      if (outcome && outcome.ok) {
        await deduct(acc);
        doneCount += 1;
        if (state.library && state.library[0]) {
          showVideoInGenerationBox(i, state.library[0]); selectVideo(state.library[0]);
        }
        say(label(i, acc, 'Video tayyar hai, Library mein aa gayi hai. '
          + doneCount + '/' + prompts.length + ' ho gayin.'));
        return { ok: true };
      }
      if (outcome && !outcome.fallback) {
        if (outcome.uncertain) {
          await callBridge('markCreditUse', null, acc.id);
          return { ok: false, uncertain: true, error: outcome.error || 'Video confirm nahi hui.' };
        }
        return { ok: false, error: outcome.error || 'Video shuru nahi ho saki.' };
      }
      say(label(i, acc, 'Chrome wala raasta nahi chala, dusre backend se koshish ho rahi hai…'));
    }
    /* Hidden webview fallback: ek waqt mein ek hi (lock), account
       select karke usi ki partition. */
    const runWebview = async () => {
      state.selectedId = acc.id;
      const view = ensureHiddenFlow();
      if (!view || typeof view.executeJavaScript !== 'function') {
        return { ok: false, error: 'Backend Flow nahi khul saka.' };
      }
      if (typeof view.isLoading === 'function') {
        const deadline = Date.now() + 45000;
        while (view.isLoading() && Date.now() < deadline) {
          say(label(i, acc, acc.name + ' ka Flow load ho raha hai, khud intezar ho raha hai…'));
          await new Promise((r) => setTimeout(r, 600));
        }
      }
      let result;
      try {
        result = await Promise.race([
          view.executeJavaScript(
            automationApi.scriptFor(selectedFlowModel, selectedModelSettings, prompt), true),
          new Promise((_, rej) => setTimeout(() => rej(new Error(
            'Backend Flow 3.5 minute mein jawab nahi de raha, rok diya gaya. Generate confirm nahi hua.')), 210000)),
        ]);
      } catch (err) {
        return { ok: false, uncertain: true, error: 'Automation ruk gayi: ' + (err && err.message ? err.message : err) };
      }
      if (!result || !result.ok) {
        if (result && result.uncertain) {
          await callBridge('markCreditUse', null, acc.id);
          return { ok: false, uncertain: true, error: result.error || 'Video confirm nahi hui.' };
        }
        return { ok: false, error: (result && result.error) || 'Video shuru nahi ho saki.' };
      }
      await deduct(acc);
      setGenerationBox(i, label(i, acc, 'video ban rahi hai'));
      let dl = null;
      try {
        dl = await Promise.race([
          view.executeJavaScript(automationApi.downloadScriptFor(result.videosBefore), true),
          new Promise((res) => setTimeout(() => res({ ok: false, error:
            '6 minute mein video tayyar nazar nahi aayi. Credits kat sakte hain, dobara mat dabao.' }), 390000)),
        ]);
      } catch (e) { dl = null; }
      if (!dl || !dl.ok) {
        return { ok: false, uncertain: true,
          error: (dl && dl.error) || 'Video bani lekin download khud nahi ho saka.' };
      }
      doneCount += 1;
      setGenerationBox(i, label(i, acc, 'download ho rahi hai'));
      await refreshState();
      if (state.library && state.library[0]) {
        showVideoInGenerationBox(i, state.library[0]); selectVideo(state.library[0]);
      }
      say(label(i, acc, 'Video tayyar hai, Library mein aa gayi hai. '
        + doneCount + '/' + prompts.length + ' ho gayin.'));
      return { ok: true };
    };
    const chained = webviewLock.then(runWebview, runWebview);
    webviewLock = chained.catch(() => {});
    return chained;
  }

  async function worker() {
    while (!stopReason && nextIndex < prompts.length) {
      const i = nextIndex; nextIndex += 1;
      let settled = false;
      while (!settled && !stopReason) {
        await refreshState();
        const pool = promptQueueApi
          ? promptQueueApi.orderedAccounts(state.accounts, startSel.id) : state.accounts;
        const acc = pool.find((a) => !busyAccounts.has(a.id) && !failedAccounts.has(a.id)
          && (a.loginSaved || a.running)
          && (!(estimate > 0) || (a.credits - (reserved.get(a.id) || 0)) >= estimate));
        if (!acc) {
          if (busyAccounts.size) { await new Promise((r) => setTimeout(r, 700)); continue; }
          stopReason = 'Credits/login wala account nahi bacha (har video andaza '
            + estimate + ' credits). ' + doneCount + '/' + prompts.length
            + ' videos ban gayin. Naya account add karke ya credits refresh ke baad baaki prompts chalao.';
          setGenerationBox(i, 'Video ' + (i + 1) + '/' + prompts.length
            + ' — credits/login wala account nahi bacha', 'failed');
          break;
        }
        busyAccounts.add(acc.id);
        reserved.set(acc.id, (reserved.get(acc.id) || 0) + estimate);
        let r;
        try { r = await runOne(i, prompts[i], acc); }
        catch (e) { r = { ok: false, uncertain: true, error: String(e && e.message ? e.message : e) }; }
        busyAccounts.delete(acc.id);
        reserved.set(acc.id, Math.max(0, (reserved.get(acc.id) || 0) - estimate));
        if (r && r.ok) { settled = true; }
        else if (r && r.uncertain) {
          stopReason = label(i, acc, r.error || 'Video confirm nahi hui.')
            + ' Queue ruk gayi hai taake double Generate/credits na lagein. '
            + doneCount + '/' + prompts.length + ' videos ban gayin.';
          setGenerationBox(i, label(i, acc, 'video ruk gayi — wajah upar likhi hai'), 'failed');
        } else {
          failedAccounts.add(acc.id);
          say(label(i, acc, (r && r.error) || 'Account fail ho gaya.')
            + (/login/i.test((r && r.error) || '')
              ? ' "Chrome Mein Flow Kholo — Gmail Lagao" dabakar is account ka Gmail lagao. Credits nahi kate.'
              : '')
            + ' Ye account chhod kar agle account se wahi video try ho rahi hai…');
          setGenerationBox(i, label(i, acc, 'account fail, agla account try ho raha hai'));
        }
      }
    }
  }

  try {
    if (parsed.truncated) {
      say('Queue mein pehle ' + parsed.max + ' prompts liye gaye hain, baaki agli dafa.');
    }
    await Promise.all(Array.from(
      { length: Math.min(concurrency, prompts.length) }, () => worker()));
    if (stopReason) { say(stopReason); toast('Queue ruk gayi, wajah upar likhi hai'); }
    else if (doneCount === prompts.length) {
      say('Saari ' + doneCount + '/' + prompts.length
        + ' videos tayyar hain, Library mein aa gayin. Ab Upscale dabakar 2K ya 4K chuno.');
      toast('Queue mukammal: ' + doneCount + '/' + prompts.length + ' videos ban gayin');
    }
  } finally {
    generatingVideo = false;
    updateActionButtons();
  }
}
function renderBatchControls() {
  const paths = state.library.map((item) => item.path);
  batchSelected = new Set([...batchSelected].filter((path) => paths.includes(path)));
  if (els.batchSelectedCount) els.batchSelectedCount.textContent = batchSelected.size + ' select';
  if (els.batchSelectAll) {
    els.batchSelectAll.checked = paths.length > 0 && batchSelected.size === paths.length;
    els.batchSelectAll.indeterminate = batchSelected.size > 0 && batchSelected.size < paths.length;
  }
  if (els.batchUpscaleBtn) els.batchUpscaleBtn.disabled = batchRunning || upscaling || batchSelected.size === 0;
  if (els.batchCancelBtn) els.batchCancelBtn.disabled = !batchRunning;
}

function selectVideo(item) {
  if (!item || !item.path) return;
  selectedVideoPath = item.path;
  els.videoPlayer.src = pathToFileUrl(item.path);
  els.playerEmpty.hidden = true;
  els.nowPlaying.textContent = item.name || 'Video';
  renderLibrary();
  updateActionButtons();
}

async function importVideo() {
  const result = await callBridge('importVideo', () => {
    toast('Preview mode: asal app mein video choose karne ki window khulegi');
    return null;
  });
  if (result && typeof result === 'object' && Array.isArray(result.library)) applyState(result);
  else if (bridge) {
    const lib = await callBridge('listLibrary');
    if (Array.isArray(lib)) { state.library = lib; renderLibrary(); }
    else await refreshState();
    if (state.library.length) selectVideo(state.library[0]);
  }
}

function setUpscaleProgress(percent, message) {
  els.upscaleProgressWrap.hidden = false;
  const pct = Math.max(0, Math.min(100, Number(percent) || 0));
  els.upscaleProgressBar.style.width = pct + '%';
  els.upscaleProgressText.textContent = (message || '2K upscale ho raha hai…') + ' · ' + Math.round(pct) + '%';
}

function startUpscaleTarget(target) {
  if (upscaling || batchRunning) { toast('Ek upscale pehle se chal raha hai, usay mukammal honay do.'); return; }
  /* Upscale -> 2K/4K: jo chuna wahi shuru. Server mode select ho to server,
     warna PC Halka (lag nahi). Fast mode sirf 2K hai. */
  if (target === '4K') {
    upscaleMode = upscaleMode.startsWith('server') ? 'server-4k' : 'pc-halka-4k';
  } else if (upscaleMode === 'server-4k') upscaleMode = 'server-2k';
  else if (upscaleMode === 'pc-halka-4k') upscaleMode = 'pc-halka-2k';
  setUpscaleProgress(0, target + ' upscale shuru ho raha hai…');
  startUpscale();
}
async function startUpscale() {
  if (upscaling || batchRunning) { toast('Ek upscale pehle se chal raha hai, usay mukammal honay do.'); return; }
  if (!selectedVideoPath) { toast('Pehle Library se video chuno'); return; }
  upscaling = true;
  updateActionButtons();
  setUpscaleProgress(0, 'Upscale shuru ho raha hai…');
  if (!bridge || typeof bridge.startUpscale !== 'function') {
    /* preview-only demo progress so the bar can be screenshot-tested */
    let p = 0;
    const timer = setInterval(() => {
      p += 10;
      setUpscaleProgress(Math.min(p, 100), 'Preview mode: 2K upscale ho raha hai…');
      if (p >= 100) {
        clearInterval(timer);
        upscaling = false;
        setUpscaleProgress(100, 'Preview mode: 2K tayyar hai');
        updateActionButtons();
      }
    }, 300);
    els.cancelUpscaleBtn.onclick = () => {
      clearInterval(timer); upscaling = false;
      setUpscaleProgress(0, 'Upscale rok diya gaya');
      updateActionButtons();
    };
    return;
  }
  const result = await callBridge('startUpscale', null, selectedVideoPath, upscaleMode);
  if (!result) { upscaling = false; updateActionButtons(); }
  /* warna progress onUpscaleProgress se aayegi */
}

function batchMode() {
  return upscaleMode === 'pc-halka-4k' ? 'pc-halka-4k' : 'pc-halka-2k';
}
function setBatchProgress(text) {
  if (els.batchProgressText) els.batchProgressText.textContent = text;
}
async function startNextBatchItem() {
  if (!batchRunning) return;
  if (batchCancelled || !batchQueue.length) {
    batchRunning = false;
    setBatchProgress(batchCancelled
      ? 'Batch queue rok di gayi. Tayyar videos: ' + batchDoneCount + '/' + batchTotalCount
      : 'Batch mukammal ho gaya. Tayyar videos: ' + batchDoneCount + '/' + batchTotalCount);
    renderBatchControls(); updateActionButtons();
    return;
  }
  const nextPath = batchQueue.shift();
  batchIndexCount += 1;
  const item = state.library.find((x) => x.path === nextPath);
  if (item) selectVideo(item); else selectedVideoPath = nextPath;
  setBatchProgress('Batch queue: ' + batchIndexCount + '/' + batchTotalCount
    + ' — ' + (item ? item.name : nextPath) + ' Halka mode mein upscale ho rahi hai. Baaki line mein hain, PC lag nahi karega.');
  renderLibrary(); renderBatchControls();
  upscaling = true; updateActionButtons();
  setUpscaleProgress(0, 'Batch Halka upscale shuru ho raha hai…');
  if (!bridge || typeof bridge.startUpscale !== 'function') {
    setTimeout(() => handleBatchItemFinished(true), 600);
    return;
  }
  const result = await callBridge('startUpscale', null, nextPath, batchMode());
  if (!result) {
    // Ek video shuru na ho to baaki queue na roko, agli par jao.
    upscaling = false;
    setBatchProgress('Ek video shuru nahi ho saki, agli video par ja raha hai…');
    renderBatchControls(); updateActionButtons();
    startNextBatchItem();
  }
}
function handleBatchItemFinished(success) {
  if (!batchRunning) return;
  if (success) batchDoneCount += 1;
  upscaling = false;
  renderBatchControls(); updateActionButtons();
  startNextBatchItem();
}
async function startBatchUpscale() {
  if (batchRunning || upscaling || !batchSelected.size) return;
  batchQueue = state.library.map((item) => item.path).filter((path) => batchSelected.has(path));
  batchTotalCount = batchQueue.length;
  batchDoneCount = 0;
  batchIndexCount = 0;
  batchCancelled = false;
  batchRunning = true;
  renderBatchControls();
  await startNextBatchItem();
}
async function cancelBatchUpscale() {
  batchCancelled = true;
  batchQueue = [];
  if (upscaling) {
    const result = await callBridge('cancelUpscale', null);
    if (!result || !result.ok) upscaling = false;
    // warna cancelled progress event upscaling band karega
  }
  batchRunning = false;
  setBatchProgress('Batch queue rok di gayi. Tayyar videos: ' + batchDoneCount + '/' + batchTotalCount);
  renderBatchControls(); updateActionButtons();
}

async function cancelUpscale() {
  if (batchRunning) { await cancelBatchUpscale(); return; }
  const result = await callBridge('cancelUpscale', null);
  if (!result || !result.ok) {
    upscaling = false;
    setUpscaleProgress(0, 'Upscale rok diya gaya');
    updateActionButtons();
  }
  // warna cancelled progress event par upscaling band hoga; tab tak naya
  // upscale shuru karne se main process mana kar deta tha.
  toast('Upscale rok diya gaya');
}

async function showInFolder(path, label) {
  if (!path) { toast(label + ' abhi tayyar nahi hai'); return; }
  await callBridge('showInFolder', () => {
    toast('Preview mode: asal app mein folder khulega');
    return null;
  }, path);
  if (bridge) toast(label + ' wala folder khul gaya');
}

/* ---------- init ---------- */
document.addEventListener('DOMContentLoaded', async () => {
  ['accountList', 'accountCount', 'selectedLabel', 'newAccountName', 'addAccountBtn',
   'openFlowBtn', 'hiddenFlowHost', 'flowBackendStatus', 'generationStage', 'videoPlayer', 'playerEmpty', 'nowPlaying',
   'upscaleBtn', 'cancelUpscaleBtn', 'upscaleProgressWrap', 'upscaleProgressBar',
   'upscaleProgressText', 'downloadOriginalBtn', 'download2kBtn', 'libraryList',
   'importBtn', 'updateStatus', 'updateDot', 'checkUpdateBtn', 'versionLabel', 'toast',
   'modeServer2kBtn', 'modeServer4kBtn', 'modePcHalka2kBtn', 'modePcHalka4kBtn', 'modePcFullBtn', 'modeFastBtn', 'modeHint', 'pauseUpscaleBtn',
   'serverName', 'serverEndpoint', 'serverApiKey', 'saveServerBtn', 'serverSettingsStatus', 'serverList',
   'totalCredits', 'totalAccounts', 'totalActive', 'appResetNote', 'refreshCountdown', 'openModelBtn',
   'durationOptions', 'resolutionOptions', 'modelSettingsSummary', 'promptSettingsSummary',
   'batchSelectAll', 'batchSelectedCount', 'batchUpscaleBtn', 'batchCancelBtn', 'batchProgressText',
   'promptInput', 'parallelSelect', 'generateVideoBtn', 'generateStatus', 'upscaleMenuBtn', 'upscaleOptions',
   'upscale2kBtn', 'upscale4kBtn', 'download4kBtn'
  ].forEach((id) => { els[id] = $(id); });

  let savedTheme = 'peach';
  try { savedTheme = localStorage.getItem('sflow-theme') || 'peach'; } catch (e) { /* ignore */ }
  applyTheme(savedTheme);
  document.querySelectorAll('[data-theme-btn]').forEach((btn) => {
    btn.addEventListener('click', () => applyTheme(btn.getAttribute('data-theme-btn')));
  });

  els.addAccountBtn.addEventListener('click', addAccount);
  els.newAccountName.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') addAccount(); });
  els.openFlowBtn.addEventListener('click', () => openFlowForSelected());
  if (els.generateVideoBtn) els.generateVideoBtn.addEventListener('click', generateVideoInsideFlow);
  if (els.upscaleMenuBtn) els.upscaleMenuBtn.addEventListener('click', () => {
    const open = els.upscaleOptions.hidden;
    els.upscaleOptions.hidden = !open;
    els.upscaleMenuBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  });
  if (els.upscale2kBtn) els.upscale2kBtn.addEventListener('click', () => startUpscaleTarget('2K'));
  if (els.upscale4kBtn) els.upscale4kBtn.addEventListener('click', () => startUpscaleTarget('4K'));
  if (els.openModelBtn) {
    els.openModelBtn.addEventListener('click', () => {
      const panel = document.querySelector('.prompt-panel');
      if (panel) panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
      updateFlowBackendStatus();
    });
  }
  document.querySelectorAll('[data-model]').forEach((card) => card.addEventListener('click', () => selectFlowModel(card.getAttribute('data-model'))));
  document.querySelectorAll('[data-setting="aspect"]').forEach((btn) => {
    btn.addEventListener('click', () => selectModelSetting('aspect', btn.getAttribute('data-value')));
  });
  if (els.batchSelectAll) els.batchSelectAll.addEventListener('change', () => {
    batchSelected = els.batchSelectAll.checked
      ? new Set(state.library.map((item) => item.path)) : new Set();
    renderLibrary(); renderBatchControls();
  });
  if (els.batchUpscaleBtn) els.batchUpscaleBtn.addEventListener('click', startBatchUpscale);
  if (els.batchCancelBtn) els.batchCancelBtn.addEventListener('click', cancelBatchUpscale);
  els.importBtn.addEventListener('click', importVideo);
  const modeInfo = {
    'server-2k': {
      btn: '&#10022; Server AI 2K Karo',
      hint: 'Server AI asal AI se video 2K karega, tumhare PC par koi load nahi parega. Server lagne par neeche us ka address aur token dalna hoga.',
    },
    'server-4k': {
      btn: '&#10022; Server AI 4K Karo',
      hint: 'Server AI asal AI se video 4K karega, tumhare PC par koi load nahi parega. 4K mein waqt 2K se zyada lagega.',
    },
    'pc-halka-2k': {
      btn: '&#10022; PC AI 2K Halka Karo',
      hint: 'PC AI Halka: isi PC par Real-ESRGAN, halki priority + chhota tile, PC lag nahi karega. Pause bhi kar sakte ho. Khud kabhi shuru nahi hota.',
    },
    'pc-halka-4k': {
      btn: '&#10022; PC AI 4K Halka Karo',
      hint: 'PC AI 4K Halka: isi PC par Real-ESRGAN halki priority se, PC lag nahi karega. 4K mein waqt zyada lagega, pause kar sakte ho.',
    },
    'pc-full-2k': {
      btn: '&#10022; PC AI Full 2K Karo',
      hint: 'PC AI Full: tez hai lekin PC par zyada load parega. Sirf tab chuno jab PC khaali ho.',
    },
    fast: {
      btn: 'Fast 2K Karo (AI nahi)',
      hint: 'Fast mode sirf video ko 2K size mein bara karta hai, AI nahi hai — tez hai lekin AI wali safai nahi milegi.',
    },
  };
  function setUpscaleMode(mode) {
    upscaleMode = mode;
    [['server-2k', els.modeServer2kBtn], ['server-4k', els.modeServer4kBtn], ['pc-halka-2k', els.modePcHalka2kBtn], ['pc-halka-4k', els.modePcHalka4kBtn], ['pc-full-2k', els.modePcFullBtn], ['fast', els.modeFastBtn]]
      .forEach(([name, btn]) => {
        const active = name === mode;
        btn.classList.toggle('active', active);
        btn.classList.toggle('btn-primary', active);
        btn.classList.toggle('btn-ghost', !active);
      });
    els.upscaleBtn.innerHTML = modeInfo[mode].btn;
    els.modeHint.textContent = modeInfo[mode].hint;
  }
  els.modeServer2kBtn.addEventListener('click', () => setUpscaleMode('server-2k'));
  els.modeServer4kBtn.addEventListener('click', () => setUpscaleMode('server-4k'));
  els.modePcHalka2kBtn.addEventListener('click', () => setUpscaleMode('pc-halka-2k'));
  els.modePcHalka4kBtn.addEventListener('click', () => setUpscaleMode('pc-halka-4k'));
  els.modePcFullBtn.addEventListener('click', () => setUpscaleMode('pc-full-2k'));
  els.modeFastBtn.addEventListener('click', () => setUpscaleMode('fast'));
  setUpscaleMode('server-2k');
  els.saveServerBtn.addEventListener('click', async () => {
    const name = els.serverName.value.trim();
    const endpoint = els.serverEndpoint.value.trim();
    const apiKey = els.serverApiKey.value;
    if (!endpoint) { toast('Pehle server ka address likho'); return; }
    const result = await callBridge('addServer', null, { name, endpoint, apiKey });
    if (result) {
      els.serverName.value = '';
      els.serverEndpoint.value = '';
      els.serverApiKey.value = '';
      toast('Server add ho gaya hai');
      await refreshState();
    }
  });
  els.upscaleBtn.addEventListener('click', startUpscale);
  els.cancelUpscaleBtn.addEventListener('click', cancelUpscale);
  els.pauseUpscaleBtn.addEventListener('click', async () => {
    const result = await callBridge('pauseUpscale', null);
    if (result && result.ok) {
      els.pauseUpscaleBtn.textContent = result.paused ? 'Resume' : 'Pause';
      toast(result.message);
    }
  });
  els.downloadOriginalBtn.addEventListener('click', () => showInFolder(selectedVideoPath, 'Original'));
  els.download2kBtn.addEventListener('click', () => showInFolder(upscaleOutputs['2K'], '2K'));
  if (els.download4kBtn) els.download4kBtn.addEventListener('click', () => showInFolder(upscaleOutputs['4K'], '4K'));
  els.checkUpdateBtn.addEventListener('click', async () => {
    renderUpdate({ state: 'checking' });
    const result = await callBridge('checkUpdate', () => {
      renderUpdate({ state: 'offline', message: 'Preview mode — asal app Cloudflare server se connected hoga' });
      return null;
    });
    if (bridge && !(result && typeof result === 'object')) {
      /* asal status onUpdateStatus se aayega; button wapas enable kar do */
      els.checkUpdateBtn.disabled = false;
    }
    if (result && typeof result === 'object') {
      if (result.state || result.message) renderUpdate(result);
      else applyState(result);
    }
  });

  if (bridge) {
    if (typeof bridge.onStateChanged === 'function') {
      try { bridge.onStateChanged((s) => applyState(s)); } catch (e) { /* ignore */ }
    }
    if (typeof bridge.onChromePhase === 'function') {
      try {
        bridge.onChromePhase(({ phase }) => {
          const label = {
            'chrome-launch': 'Chrome peeche khul raha hai',
            'flow-load': 'Flow load ho raha hai',
            automation: 'prompt aur settings lag rahi hain',
            generating: 'video ban rahi hai',
            downloading: 'download ho rahi hai',
          }[phase];
          if (label && generationBoxes[generationBoxIndex]) {
            setGenerationBox(generationBoxIndex,
              'Video ' + (generationBoxIndex + 1) + '/' + generationBoxTotal + ' — ' + label);
          }
        });
      } catch (e) { /* ignore */ }
    }
    if (typeof bridge.onUpdateStatus === 'function') {
      try {
        bridge.onUpdateStatus((s) => { state.updateStatus = s; renderUpdate(s); });
      } catch (e) { /* ignore */ }
    }
    if (typeof bridge.onUpscaleProgress === 'function') {
      try {
        bridge.onUpscaleProgress(async (p) => {
          if (!p) return;
          if (p.error) {
            upscaling = false;
            if (els.pauseUpscaleBtn) els.pauseUpscaleBtn.textContent = 'Pause';
            setUpscaleProgress(0, 'Masla aa gaya: ' + p.error);
            updateActionButtons();
            toast('Upscale mein masla: ' + p.error);
            if (batchRunning) handleBatchItemFinished(false);
            return;
          }
          if (typeof p.percent === 'number') setUpscaleProgress(p.percent, p.message);
          else if (p.message) setUpscaleProgress(0, p.message);
          if (p.state === 'cancelled') {
            upscaling = false;
            if (els.pauseUpscaleBtn) els.pauseUpscaleBtn.textContent = 'Pause';
            setUpscaleProgress(0, p.message || 'Upscale rok diya gaya');
            updateActionButtons();
            if (batchRunning && !batchCancelled) handleBatchItemFinished(false);
            return;
          }
          if (p.done) {
            upscaling = false;
            if (els.pauseUpscaleBtn) els.pauseUpscaleBtn.textContent = 'Pause';
            if (p.outputPath) {
              upscaleOutputPath = p.outputPath;
              const target = /_4K(\s|\.|$)/.test(p.outputPath) || upscaleMode.includes('4k') ? '4K' : '2K';
              upscaleOutputs[target] = p.outputPath;
              setUpscaleProgress(100, target + ' video tayyar hai! ' + target + ' Download dabao.');
              toast(target + ' video tayyar hai!');
            } else {
              setUpscaleProgress(100, 'Upscale tayyar hai!');
            }
            updateActionButtons();
            await refreshState();
            updateActionButtons();
            if (batchRunning) handleBatchItemFinished(true);
          } else {
            upscaling = true;
            updateActionButtons();
          }
        });
      } catch (e) { /* ignore */ }
    }
  }

  renderAll();
  await refreshState();
  /* Countdown taaza rakho; asal app mein green light main process khud
     broadcast karta hai, phir bhi halka sa periodic refresh mehfooz hai. */
  document.querySelectorAll('.parallel-opt').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.parallel-opt').forEach((b) => b.classList.toggle('selected', b === btn));
      if (els.parallelSelect) els.parallelSelect.value = btn.dataset.parallel;
    });
  });
  setInterval(renderRefreshCountdowns, 1000);
  if (bridge) setInterval(() => { refreshState(); }, 15000);
});
