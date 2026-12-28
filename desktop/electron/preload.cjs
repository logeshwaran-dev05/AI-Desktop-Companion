const { contextBridge, ipcRenderer } = require('electron');

// Securely expose narrowly scoped companion APIs to renderer.
// nodeIntegration is disabled; contextIsolation is enabled.
// Only explicitly listed channels are bridged.
contextBridge.exposeInMainWorld('companionAPI', {
  openDashboard: () => ipcRenderer.invoke('companion:open-dashboard'),
  closeDashboard: () => ipcRenderer.invoke('companion:close-dashboard'),
  minimizeDashboard: () => ipcRenderer.invoke('companion:minimize-dashboard'),
  powerAction: (action) => ipcRenderer.invoke('companion:power-action', action),
  sleepAvatar: () => ipcRenderer.invoke('companion:sleep-avatar'),
  wakeAvatar: () => ipcRenderer.invoke('companion:wake-avatar'),
  quitApp: () => ipcRenderer.invoke('companion:quit-app'),
  onSyncState: (callback) => {
    const subscription = (_event, data) => callback(data);
    ipcRenderer.on('companion:sync-state', subscription);
    return () => ipcRenderer.removeListener('companion:sync-state', subscription);
  },
  sendSyncState: (data) => ipcRenderer.invoke('companion:sync-state', data),
  moveAvatar: (deltaX, deltaY) => ipcRenderer.invoke('companion:move-avatar', { deltaX, deltaY }),
  isElectron: true,

  /**
   * Launch a real Windows application by allowlist identifier.
   */
  launchApp: (appId, options) => ipcRenderer.invoke('companion:launch-app', appId, options),

  /**
   * Physical Desktop Movement & Launch Pipeline
   */
  startDesktopTask: (data) => ipcRenderer.invoke('companion:start-desktop-task', data),
  resolveDestination: (query) => ipcRenderer.invoke('companion:resolve-destination', query),
  cancelMovement: () => ipcRenderer.invoke('companion:cancel-movement'),
  cancelTask: () => ipcRenderer.invoke('companion:cancel-task'),
  cancelActiveMovement: () => ipcRenderer.invoke('companion:cancel-active-movement'),
  returnHome: () => ipcRenderer.invoke('companion:return-home'),
  setExecutionMode: (mode) => ipcRenderer.invoke('companion:set-execution-mode', mode),
  getExecutionMode: () => ipcRenderer.invoke('companion:get-execution-mode'),
  triggerVoiceTyping: () => ipcRenderer.invoke('companion:trigger-voice-typing'),
  setChatboxOpen: (isOpen) => ipcRenderer.invoke('companion:set-chatbox-open', isOpen),

  onTaskProgress: (callback) => {
    const sub = (_e, data) => callback(data);
    ipcRenderer.on('companion:task-progress', sub);
    return () => ipcRenderer.removeListener('companion:task-progress', sub);
  },
  onMovementProgress: (callback) => {
    const sub = (_e, data) => callback(data);
    ipcRenderer.on('companion:movement-progress', sub);
    return () => ipcRenderer.removeListener('companion:movement-progress', sub);
  },

  /**
   * Auto-Updater & Version Management APIs
   */
  checkUpdates: () => ipcRenderer.invoke('companion:check-updates'),
  applyUpdate: (updateInfo) => ipcRenderer.invoke('companion:apply-update', updateInfo),
  openExternal: (url) => ipcRenderer.invoke('companion:open-external', url),
  getCurrentVersion: () => ipcRenderer.invoke('companion:get-current-version'),
  relaunchApp: () => ipcRenderer.invoke('companion:relaunch-app'),
  onUpdateAvailable: (callback) => {
    const sub = (_e, data) => callback(data);
    ipcRenderer.on('companion:update-available', sub);
    return () => ipcRenderer.removeListener('companion:update-available', sub);
  },
  onUpdateCompleted: (callback) => {
    const sub = (_e, data) => callback(data);
    ipcRenderer.on('companion:update-completed', sub);
    return () => ipcRenderer.removeListener('companion:update-completed', sub);
  },

  /**
   * Local Win32 & Multi-Command Automation Fallback + JARVIS Brain Config
   */
  executeLocalAutomation: (rawCommand) => ipcRenderer.invoke('companion:execute-local-automation', rawCommand),
  getJarvisStatus: () => ipcRenderer.invoke('companion:jarvis-status'),
  setJarvisConfig: (patch) => ipcRenderer.invoke('companion:jarvis-config', patch),

  /**
   * Timed Media Alert & Extension Controls
   */
  startDurationWatch: (data) => ipcRenderer.invoke('companion:start-duration-watch', data),
  respondDurationAlert: (decision, extendSeconds) => ipcRenderer.invoke('companion:duration-alert-response', { decision, extendSeconds }),
  onDurationAlert: (callback) => {
    const sub = (_e, data) => callback(data);
    ipcRenderer.on('companion:duration-alert', sub);
    return () => ipcRenderer.removeListener('companion:duration-alert', sub);
  },
  onDurationResolved: (callback) => {
    const sub = (_e, data) => callback(data);
    ipcRenderer.on('companion:duration-resolved', sub);
    return () => ipcRenderer.removeListener('companion:duration-resolved', sub);
  },
});
