'use strict';

/**
 * S Flow Studio — preload bridge.
 * Renderer ko sirf ye mehfooz API milti hai (contextIsolation on,
 * nodeIntegration off). Password ya Node ki koi cheez renderer tak nahi jati.
 */

const { contextBridge, ipcRenderer } = require('electron');

function subscribe(channel, callback) {
  if (typeof callback !== 'function') return () => {};
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

contextBridge.exposeInMainWorld('sflow', {
  /** Poori state: { accounts, selectedId, library, version, updateStatus } */
  getState: () => ipcRenderer.invoke('sflow:get-state'),
  addAccount: (name) => ipcRenderer.invoke('sflow:add-account', name),
  renameAccount: (id, name) => ipcRenderer.invoke('sflow:rename-account', id, name),
  deleteAccount: (id) => ipcRenderer.invoke('sflow:delete-account', id),
  selectAccount: (id) => ipcRenderer.invoke('sflow:select-account', id),
  adjustCredits: (id, delta) => ipcRenderer.invoke('sflow:adjust-credits', id, delta),
  markCreditUse: (id) => ipcRenderer.invoke('sflow:mark-credit-use', id),
  /** Account ki alag Chrome/Edge profile mein Flow kholta hai. */
  openFlow: (id) => ipcRenderer.invoke('sflow:open-flow', id),
  /** Generation account wale Chrome profile se peeche chhupa kar. */
  generateViaChrome: (payload) => ipcRenderer.invoke('sflow:generate-via-chrome', payload),
  onChromePhase: (callback) => subscribe('sflow:chrome-phase', callback),
  listLibrary: () => ipcRenderer.invoke('sflow:list-library'),
  /** filePath diya jaye to seedha import, warna file dialog khulta hai. */
  importVideo: (filePath) => ipcRenderer.invoke('sflow:import-video', filePath),
  showInFolder: (filePath) => ipcRenderer.invoke('sflow:show-in-folder', filePath),
  /** 2K upscale shuru karta hai; progress onUpscaleProgress se milti hai. */
  startUpscale: (filePath, mode) => ipcRenderer.invoke('sflow:start-upscale', filePath, mode || 'server'),
  saveServerSettings: (settings) => ipcRenderer.invoke('sflow:save-server-settings', settings),
  addServer: (server) => ipcRenderer.invoke('sflow:add-server', server),
  removeServer: (index) => ipcRenderer.invoke('sflow:remove-server', index),
  cancelUpscale: () => ipcRenderer.invoke('sflow:cancel-upscale'),
  pauseUpscale: () => ipcRenderer.invoke('sflow:pause-upscale'),
  checkUpdate: () => ipcRenderer.invoke('sflow:check-update'),
  onUpscaleProgress: (callback) => subscribe('sflow:upscale-progress', callback),
  onUpdateStatus: (callback) => subscribe('sflow:update-status', callback),
  onStateChanged: (callback) => subscribe('sflow:state-changed', callback),
});
