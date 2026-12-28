/** Shape returned by the Electron main process companion:launch-app IPC handler */
export interface IpcLaunchResult {
  success: boolean;
  /** Always false — we cannot verify GUI window visibility from main process */
  verified: boolean;
  displayName: string;
  mode: 'real' | 'not-found' | 'not-allowed' | 'mock';
  error?: string;
  mockSimulated?: boolean;
  message?: string;
}

export interface TargetInfo {
  foundShortcut: boolean;
  shortcutPath: string | null;
  destination: { x: number; y: number };
  destinationType: 'desktop-shortcut' | 'taskbar-fallback' | 'grid-fallback';
  explanation: string;
  suggestions?: string[];
}

export interface DesktopTaskResult extends IpcLaunchResult {
  taskState?: 'success' | 'failed' | 'cancelled';
  targetInfo?: TargetInfo;
  executionMode?: 'real' | 'mock';
  cancelled?: boolean;
  clarificationRequired?: boolean;
  matches?: Array<{ name: string; path: string; directory: string; extension: string }>;
}

export interface MovementStep {
  currentX: number;
  currentY: number;
  progress: number;
  facing: 'left' | 'right';
}

export interface CompanionSyncData {
  avatarState?: string;
  isSleeping?: boolean;
  facing?: 'left' | 'right';
  taskState?: string;
  isMoving?: boolean;
  chatboxOpen?: boolean;
  theme?: 'light' | 'dark';
}

export interface UpdateInfo {
  updateAvailable: boolean;
  currentVersion: string;
  remoteVersion?: string;
  releaseNotes?: string;
  downloadUrl?: string;
  setupExeUrl?: string;
  manualUrl?: string;
  error?: string;
}

export interface UpdateApplyResult {
  success: boolean;
  newVersion?: string;
  error?: string;
  manualUrl?: string;
}

export interface DurationAlertInfo {
  targetHint: string;
  durationSeconds: number;
  graceSeconds: number;
  expiresAtEpoch: number;
  autoScroll?: boolean;
}

export interface DurationResolvedInfo {
  action: 'continued' | 'closed' | 'auto_closed';
  targetHint?: string;
  durationSeconds?: number;
  reason?: string;
}

export interface CompanionAPI {
  openDashboard: () => Promise<boolean>;
  closeDashboard: () => Promise<boolean>;
  minimizeDashboard?: () => Promise<boolean>;
  powerAction?: (action: 'lock' | 'sleep' | 'restart' | 'shutdown') => Promise<{ ok: boolean; message?: string; error?: string }>;
  sleepAvatar: () => Promise<boolean>;
  wakeAvatar: () => Promise<boolean>;
  quitApp: () => Promise<void>;
  onSyncState: (callback: (data: CompanionSyncData) => void) => () => void;
  sendSyncState: (data: CompanionSyncData) => Promise<boolean>;
  moveAvatar?: (deltaX: number, deltaY: number) => Promise<boolean>;
  launchApp: (appId: string, options?: { query?: string; actionType?: 'open' | 'play' | 'search' }) => Promise<IpcLaunchResult>;

  startDesktopTask: (data: {
    appId?: string;
    displayName?: string;
    query?: string;
    actionType?: 'open' | 'play' | 'search';
    rawCommand?: string;
    pathChoice?: string;
    targetKind?: 'application' | 'file_or_folder' | 'auto';
  }) => Promise<DesktopTaskResult>;
  resolveDestination?: (query: string) => Promise<any>;
  cancelMovement: () => Promise<boolean>;
  cancelTask?: () => Promise<boolean>;
  cancelActiveMovement?: () => Promise<boolean>;
  returnHome: () => Promise<boolean>;
  setExecutionMode: (mode: 'real' | 'mock') => Promise<'real' | 'mock'>;
  getExecutionMode: () => Promise<'real' | 'mock'>;
  triggerVoiceTyping?: () => Promise<boolean>;
  setChatboxOpen?: (isOpen: boolean) => Promise<boolean>;

  onTaskProgress: (callback: (data: any) => void) => () => void;
  onMovementProgress: (callback: (data: MovementStep) => void) => () => void;

  checkUpdates?: () => Promise<UpdateInfo>;
  applyUpdate?: (updateInfo: UpdateInfo) => Promise<UpdateApplyResult>;
  openExternal?: (url?: string) => Promise<boolean>;
  getCurrentVersion?: () => Promise<string>;
  relaunchApp?: () => Promise<void>;
  onUpdateAvailable?: (callback: (info: UpdateInfo) => void) => () => void;
  onUpdateCompleted?: (callback: (res: UpdateApplyResult) => void) => () => void;

  startDurationWatch?: (data: { targetHint: string; durationSeconds: number; autoScroll?: boolean }) => Promise<boolean>;
  executeLocalAutomation?: (rawCommand: string) => Promise<IpcLaunchResult & { explanation?: string; normalizedCommand?: string; suggestions?: string[]; durationWatch?: { targetHint: string; durationSeconds: number; autoScroll?: boolean } }>;
  getJarvisStatus?: () => Promise<{ ollamaConnected: boolean; ollamaModel: string | null; hasApiKey: boolean; provider: string }>;
  setJarvisConfig?: (patch: { provider?: string; ollamaUrl?: string; ollamaModel?: string; apiKey?: string; apiBaseUrl?: string; apiModel?: string }) => Promise<any>;
  respondDurationAlert?: (decision: 'continue' | 'close', extendSeconds?: number) => Promise<{ success: boolean; action: string; durationSeconds?: number }>;
  onDurationAlert?: (callback: (info: DurationAlertInfo) => void) => () => void;
  onDurationResolved?: (callback: (info: DurationResolvedInfo) => void) => () => void;

  isElectron: boolean;
}

declare global {
  interface Window {
    companionAPI?: CompanionAPI;
  }
}
