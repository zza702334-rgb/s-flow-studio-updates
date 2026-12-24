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
  ? Object.assign(sampleState(), {
      version: '',
      updateStatus: { state: 'checking', message: 'Server se connect ho raha hai…', percent: 0 }
    })
  : sampleState();
let selectedVideoPath = null;
let upscaleOutputPath = null;
let upscaling = false;
let upscaleMode = 'server-2k';
let selectedFlowModel = 'veo-3.1-lite';
try { selectedFlowModel = localStorage.getItem('sflow-model') || selectedFlowModel; } catch (e) {} // 'server' = Server AI (asal plan), 'ai' = PC Real-ESRGAN halka, 'fast' = ffmpeg (AI nahi)
let toastTimer = null;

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
      + totals.activeCount + ' active';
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
    card.setAttribute('role', 'button');
    card.setAttribute('tabindex', '0');
    const statusText = acc.running
      ? 'Connect hai — Flow khula hai'
      : 'Connect hai';
    const statusClass = acc.running ? 'status-active' : 'status-saved';
    const lightClass = acc.running ? 'light-active' : 'light-saved';
    card.innerHTML =
      '<div class="account-top">' +
        '<span class="avatar-wrap"><span class="account-avatar">' + (idx + 1) + '</span>' +
        '<span class="status-light ' + lightClass + '" aria-hidden="true"></span></span>' +
        '<span style="min-width:0">' +
          '<span class="account-name">' + escapeHtml(acc.name) + '</span><br>' +
          '<span class="account-sub ' + statusClass + '">' +
            '<span class="status-light ' + lightClass + '" aria-hidden="true"></span>' + statusText +
          '</span>' +
          (acc.loginSaved
            ? '<br><span class="account-sub login-saved">Login save lagta hai</span>' : '') +
        '</span>' +
        (sel && acc.id === sel.id ? '<span class="selected-tag">SELECTED</span>' : '') +
      '</div>' +
      '<div class="credits-row">' +
        '<span class="credits-label">Credits</span>' +
        '<span class="credits-track"><span class="credits-bar' + (credits <= 10 ? ' low' : '') +
          '" style="display:block;width:' + pct + '%"></span></span>' +
        '<span class="credits-num">' + credits + '</span>' +
      '</div>' +
      '<p class="account-refresh">' + escapeHtml(refreshTextFor(acc)) + '</p>' +
      '<div class="account-actions">' +
        '<button type="button" class="mini-btn" data-act="video">Video banayi &#10003;</button>' +
        '<button type="button" class="mini-btn" data-act="minus">− ' + CREDIT_STEP + ' Credits</button>' +
        '<button type="button" class="mini-btn" data-act="plus">+ ' + CREDIT_STEP + ' Credits</button>' +
        '<button type="button" class="mini-btn" data-act="rename">Naam Badlo</button>' +
        '<button type="button" class="mini-btn danger" data-act="delete">Delete</button>' +
      '</div>';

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
}

function renderLibrary() {
  const list = els.libraryList;
  list.innerHTML = '';
  const items = Array.isArray(state.library) ? state.library : [];
  if (!items.length) {
    list.innerHTML = '<div class="library-empty">Library khaali hai. Flow se video download karke ' +
      '&ldquo;Video Import Karo&rdquo; dabao, video yahan aa jayegi.</div>';
    return;
  }
  items.forEach((item) => {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'library-item' + (item.path === selectedVideoPath ? ' selected' : '');
    const meta = [formatSize(item.size), formatDate(item.modified)].filter(Boolean).join(' · ');
    btn.innerHTML =
      '<span class="library-play">&#9654;</span>' +
      '<span style="min-width:0"><span class="library-name">' + escapeHtml(item.name || item.path) + '</span>' +
      (meta ? '<br><span class="library-meta">' + escapeHtml(meta) + '</span>' : '') + '</span>';
    btn.addEventListener('click', () => selectVideo(item));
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
      error: 'Server/update mein masla aa gaya — dobara try karo'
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
      (st === 'offline' || st === 'error') ? 'Dobara Try Karo' : 'Check Update';
    els.checkUpdateBtn.disabled = (st === 'checking' || st === 'downloading' || st === 'retrying');
  }
  els.versionLabel.textContent = state.version ? 'v' + state.version : '';
}

function renderModelSelection() {
  document.querySelectorAll('[data-model]').forEach((card) => {
    const active = card.getAttribute('data-model') === selectedFlowModel;
    card.classList.toggle('selected', active);
    card.setAttribute('aria-pressed', active ? 'true' : 'false');
  });
}
function selectFlowModel(model) {
  selectedFlowModel = model;
  try { localStorage.setItem('sflow-model', model); } catch (e) {}
  renderModelSelection();
  toast(model === 'veo-3.1-lite' ? 'Veo 3.1 Lite select ho gaya' : 'Gemini Omni Flash 1.2 select ho gaya');
}
function renderAll() {
  renderTotals();
  renderAccounts();
  renderLibrary();
  renderModelSelection();
  renderUpdate(state.updateStatus);
  updateActionButtons();
}

function updateActionButtons() {
  const hasVideo = !!selectedVideoPath;
  els.upscaleBtn.disabled = !hasVideo || upscaling;
  els.cancelUpscaleBtn.disabled = !upscaling;
  if (els.pauseUpscaleBtn) els.pauseUpscaleBtn.disabled = !upscaling;
  els.downloadOriginalBtn.disabled = !hasVideo;
  els.download2kBtn.disabled = !upscaleOutputPath;
  const sel = selectedAccount();
  els.openFlowBtn.disabled = !sel;
  els.makeVideoBtn.disabled = !sel;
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
  state.selectedId = id;
  renderAccounts(); updateActionButtons();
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
  if (!window.confirm('"' + acc.name + '" delete kar dein? Ye wapas nahi aayega.')) return;
  const result = await callBridge('deleteAccount', () => {
    state.accounts = state.accounts.filter((a) => a.id !== acc.id);
    if (state.selectedId === acc.id) state.selectedId = state.accounts[0] ? state.accounts[0].id : null;
    return null;
  }, acc.id);
  if (result && typeof result === 'object') applyState(result);
  else if (bridge) await refreshState();
  else renderAll();
  toast(acc.name + ' delete ho gaya');
}

async function addAccount() {
  const input = els.newAccountName;
  const name = input.value.trim() || ('Account ' + (state.accounts.length + 1));
  const result = await callBridge('addAccount', () => {
    const acc = { id: 'sample-' + Date.now(), name, credits: 50, running: false };
    state.accounts.push(acc);
    state.selectedId = acc.id;
    return null;
  }, name);
  input.value = '';
  if (result && typeof result === 'object') applyState(result);
  else if (bridge) await refreshState();
  else renderAll();
  toast(name + ' add ho gaya');
}

async function openFlowForSelected(copyPrompt) {
  const sel = selectedAccount();
  if (!sel) { toast('Pehle ek account select karo'); return; }
  if (copyPrompt) {
    const prompt = els.promptInput.value.trim();
    if (!prompt) { toast('Pehle prompt likho, phir Video Banao dabao'); els.promptInput.focus(); return; }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(prompt);
        toast('Prompt copy ho gaya — Flow mein paste kar do');
      }
    } catch (e) { /* clipboard na mile to bhi Flow kholo */ }
  }
  const result = await callBridge('openFlow', () => {
    sel.running = true;
    toast('Preview mode: asal app mein ' + sel.name + ' ka Flow khulega');
    return null;
  }, sel.id);
  if (result && typeof result === 'object') applyState(result);
  else if (bridge) { toast(sel.name + ' ka Flow khul raha hai…'); await refreshState(); }
  else renderAll();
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

async function startUpscale() {
  if (!selectedVideoPath) { toast('Pehle Library se video chuno'); return; }
  upscaling = true;
  updateActionButtons();
  setUpscaleProgress(0, '2K upscale shuru ho raha hai…');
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

async function cancelUpscale() {
  await callBridge('cancelUpscale', null);
  upscaling = false;
  setUpscaleProgress(0, 'Upscale rok diya gaya');
  updateActionButtons();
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
   'promptInput', 'openFlowBtn', 'makeVideoBtn', 'videoPlayer', 'playerEmpty', 'nowPlaying',
   'upscaleBtn', 'cancelUpscaleBtn', 'upscaleProgressWrap', 'upscaleProgressBar',
   'upscaleProgressText', 'downloadOriginalBtn', 'download2kBtn', 'libraryList',
   'importBtn', 'updateStatus', 'updateDot', 'checkUpdateBtn', 'versionLabel', 'toast',
   'modeServer2kBtn', 'modeServer4kBtn', 'modePcHalka2kBtn', 'modePcHalka4kBtn', 'modePcFullBtn', 'modeFastBtn', 'modeHint', 'pauseUpscaleBtn',
   'serverName', 'serverEndpoint', 'serverApiKey', 'saveServerBtn', 'serverSettingsStatus', 'serverList',
   'totalCredits', 'totalAccounts', 'totalActive', 'appResetNote', 'openModelBtn'
  ].forEach((id) => { els[id] = $(id); });

  let savedTheme = 'peach';
  try { savedTheme = localStorage.getItem('sflow-theme') || 'peach'; } catch (e) { /* ignore */ }
  applyTheme(savedTheme);
  document.querySelectorAll('[data-theme-btn]').forEach((btn) => {
    btn.addEventListener('click', () => applyTheme(btn.getAttribute('data-theme-btn')));
  });

  els.addAccountBtn.addEventListener('click', addAccount);
  els.newAccountName.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') addAccount(); });
  els.openFlowBtn.addEventListener('click', () => openFlowForSelected(false));
  if (els.openModelBtn) {
    els.openModelBtn.addEventListener('click', () => openFlowForSelected(false));
  document.querySelectorAll('[data-model]').forEach((card) => card.addEventListener('click', () => selectFlowModel(card.getAttribute('data-model'))));
  }
  els.makeVideoBtn.addEventListener('click', () => openFlowForSelected(true));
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
  els.download2kBtn.addEventListener('click', () => showInFolder(upscaleOutputPath, '2K'));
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
            setUpscaleProgress(0, 'Masla aa gaya: ' + p.error);
            updateActionButtons();
            toast('Upscale mein masla: ' + p.error);
            return;
          }
          if (typeof p.percent === 'number') setUpscaleProgress(p.percent, p.message);
          else if (p.message) setUpscaleProgress(0, p.message);
          if (p.state === 'cancelled') {
            upscaling = false;
            setUpscaleProgress(0, p.message || 'Upscale rok diya gaya');
            updateActionButtons();
            return;
          }
          if (p.done) {
            upscaling = false;
            if (p.outputPath) upscaleOutputPath = p.outputPath;
            setUpscaleProgress(100, '2K video tayyar hai! 2K Download dabao.');
            updateActionButtons();
            toast('2K video tayyar hai!');
            await refreshState();
            updateActionButtons();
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
  setInterval(renderTotals, 30000);
  if (bridge) setInterval(() => { refreshState(); }, 15000);
});
