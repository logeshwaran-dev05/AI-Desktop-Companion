import { useCallback, useEffect, useRef, useState } from 'react'
import type { PointerEvent } from 'react'
import './App.css'
import './avatarAnimations.css'
import AvatarCharacter from './AvatarCharacter'
import type { AvatarAnimState } from './AvatarCharacter'
import { AVATAR_CONFIG } from './avatarConfig'
import {
  resolveAppIntent,
  isLaunchIntent,
  createInitialTaskProgress,
  type LaunchState,
  type LaunchResult,
  type LiveTaskProgress,
  type TaskStage,
  type TaskStageId,
} from './launchStateMachine'
import { voiceService } from './services/voiceService'
import { ttsService } from './services/ttsService'

// ── Types ─────────────────────────────────────────────────────────────────────

export type DashboardPage =
  | 'Mission Control'
  | 'Apps & Launch'
  | 'Voice Settings'
  | 'History'
  | 'Avatar Settings'
  | 'General Settings'

/** Visual avatar state (mapped to animation state for rendering) */
export type AvatarState =
  | 'Idle'
  | 'Listening'
  | 'Thinking'
  | 'Working'
  | 'Approval Required'
  | 'Greeting'
  | 'Success'
  | 'Warning'
  | 'Error'

export type TaskStatus = 'Pending' | 'Stopped' | 'Completed' | 'Failed' | 'Cancelled'

export type Task = {
  id: number
  title: string
  status: TaskStatus
  time?: string
  launchResult?: LaunchResult
}

export type Message = {
  id: number
  author: 'You' | 'Companion'
  text: string
  time: string
  launchResult?: LaunchResult
  matches?: Array<{ name: string; path: string; isFolder?: boolean; extension?: string }>
  suggestions?: string[]
  phase?: string
  step?: number
}

// ── Constants ─────────────────────────────────────────────────────────────────

const avatarStates: AvatarState[] = [
  'Idle', 'Listening', 'Thinking', 'Working',
  'Approval Required', 'Success', 'Warning', 'Error',
]

const NAV_ITEMS: { label: DashboardPage; icon: string; desc: string }[] = [
  { label: 'Mission Control', icon: '✦', desc: 'Active execution & overview' },
  { label: 'Apps & Launch', icon: '🚀', desc: 'Allowlisted desktop applications' },
  { label: 'Voice Settings', icon: '🎙️', desc: 'Hardware meter & recognition lab' },
  { label: 'History', icon: '📜', desc: 'Task execution log & verification' },
  { label: 'Avatar Settings', icon: '🤖', desc: 'Companion states & speed' },
  { label: 'General Settings', icon: '⚙️', desc: 'System configuration' },
]

const ALLOWLISTED_APPS_INFO = [
  { id: 'notepad', name: 'Notepad', icon: '📝', desc: 'Windows text & code scratchpad', exe: 'notepad.exe' },
  { id: 'calculator', name: 'Calculator', icon: '🔢', desc: 'Standard & scientific calculations', exe: 'calc.exe' },
  { id: 'explorer', name: 'File Explorer', icon: '📁', desc: 'File manager and drives', exe: 'explorer.exe' },
  { id: 'chrome', name: 'Google Chrome', icon: '🌐', desc: 'Fast, secure web browsing', exe: 'chrome.exe' },
  { id: 'vscode', name: 'Visual Studio Code', icon: '💻', desc: 'Code editing and development', exe: 'code.cmd' },
  { id: 'whatsapp', name: 'WhatsApp', icon: '💬', desc: 'Desktop messaging application', exe: 'WhatsApp.exe' },
  { id: 'youtube', name: 'YouTube', icon: '▶️', desc: 'Video streaming & web player', exe: 'youtube.com' },
  { id: 'spotify', name: 'Spotify', icon: '🎵', desc: 'Music & podcasts streaming', exe: 'Spotify.exe' },
  { id: 'chatgpt', name: 'ChatGPT', icon: '🤖', desc: 'AI assistant & search', exe: 'chatgpt.com' },
  { id: 'github', name: 'GitHub', icon: '🐙', desc: 'Repositories & code review', exe: 'github.com' },
  { id: 'paint', name: 'Paint', icon: '🎨', desc: 'Drawing & image editing', exe: 'mspaint.exe' },
]

/** Map the high-level AvatarState to an animation state for Doraemon */
function toAnimState(
  avatarState: AvatarState | string,
  isSleeping: boolean,
  launchState: LaunchState,
  isVoiceRecording: boolean,
  isInTransit: boolean = false,
  isSpeaking: boolean = false
): AvatarAnimState {
  if (isSleeping) return 'sleeping'
  if (isVoiceRecording) return 'listening'
  // CRITICAL: Doraemon only plays the walking animation when he is physically in transit!
  if (isInTransit) return 'walking'
  if (isSpeaking) return 'speaking'
  if (launchState === 'resolving' || launchState === 'planning') return 'thinking'
  if (launchState === 'success') return 'success'
  if (launchState === 'error' || launchState === 'failed' || launchState === 'not-allowed' || launchState === 'not-in-electron') return 'error'
  if (launchState === 'cancelled') return 'cancelled'
  switch (avatarState) {
    case 'Listening':          return 'listening'
    case 'Thinking':           return 'thinking'
    case 'Working':            return isInTransit ? 'walking' : 'idle'
    case 'Greeting':           return 'greeting'
    case 'Approval Required':  return 'waiting'
    case 'Success':            return 'success'
    case 'Warning':            return 'waiting'
    case 'Error':              return 'error'
    default:                   return 'idle'
  }
}

// ── Launch Banner Component ───────────────────────────────────────────────────

function LaunchBanner({ result, onCancel }: { result: LaunchResult; onCancel?: () => void }) {
  const stateKey = result.state

  const icon =
    stateKey === 'success'         ? '✔' :
    stateKey === 'error' || stateKey === 'failed' ? '✖' :
    stateKey === 'cancelled'       ? '⏹' :
    stateKey === 'not-in-electron' ? '⚠' :
    stateKey === 'not-allowed'     ? '⊘' :
    '⧗'

  const title =
    stateKey === 'success'         ? `${result.displayName} launched!` :
    stateKey === 'error' || stateKey === 'failed' ? `Failed to open ${result.displayName}` :
    stateKey === 'cancelled'       ? `Movement cancelled` :
    stateKey === 'not-in-electron' ? `Cannot launch apps in browser mode` :
    stateKey === 'not-allowed'     ? `"${result.displayName}" is not in the allowed list` :
    stateKey === 'launching'       ? `Doraemon is traveling to ${result.displayName}…` :
    `Resolving application…`

  const body =
    stateKey === 'error' || stateKey === 'failed' ? result.errorMessage :
    stateKey === 'cancelled'       ? 'Doraemon stopped safely and returned home.' :
    stateKey === 'launching'       ? (result.targetInfo?.explanation || 'Traveling across visible Windows desktop to target...') :
    stateKey === 'not-in-electron' ? 'Run the app with npm run app to launch real Windows applications.' :
    stateKey === 'not-allowed'     ? `Supported apps: Notepad, Calculator, File Explorer, Chrome, VS Code, WhatsApp.` :
    result.targetInfo?.explanation || undefined

  return (
    <div className={`launch-status-banner launch-${stateKey}`} role="status" aria-live="polite">
      <span className="launch-status-icon" aria-hidden="true">{icon}</span>
      <div className="launch-status-text">
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
          <strong>{title}</strong>
          {result.mockSimulated && (
            <span style={{ fontSize: 10, background: '#F59E0B', color: '#FFF', borderRadius: 4, padding: '1px 5px', fontWeight: 'bold' }}>
              MOCK MODE
            </span>
          )}
          {result.realLaunch && (
            <span style={{ fontSize: 10, background: '#10B981', color: '#FFF', borderRadius: 4, padding: '1px 5px', fontWeight: 'bold' }}>
              REAL WINDOWS
            </span>
          )}
        </div>
        {body && <div style={{ fontSize: 12, lineHeight: 1.45, wordBreak: 'break-word', marginTop: 2 }}>{body}</div>}
        {stateKey === 'launching' && onCancel && (
          <div>
            <button type="button" className="cancel-move-btn" onClick={onCancel}>
              ⏹ Cancel Movement
            </button>
          </div>
        )}
        {stateKey === 'success' && !result.verified && (
          <span className="launch-unverified-note">
            Note: Process started successfully. Window visibility is not verifiable from Electron.
          </span>
        )}
      </div>
    </div>
  )
}

function DurationAlertCard({
  alert,
  secondsLeft,
  onContinue,
  onClose,
}: {
  alert: import('./companion').DurationAlertInfo
  secondsLeft: number
  onContinue: () => void
  onClose: () => void
}) {
  const mins = Math.max(1, Math.round(alert.durationSeconds / 60))
  const extendLabel = alert.durationSeconds >= 60 ? `${mins} min` : `${alert.durationSeconds}s`
  return (
    <div
      style={{
        background: 'linear-gradient(135deg, rgba(245, 158, 11, 0.16), rgba(239, 68, 68, 0.14))',
        border: '1px solid rgba(245, 158, 11, 0.7)',
        borderRadius: 12,
        padding: '12px 14px',
        margin: '8px 0',
        boxShadow: '0 4px 16px rgba(245, 158, 11, 0.2)',
      }}
      role="alertdialog"
      aria-live="assertive"
    >
      <div style={{ fontWeight: 700, fontSize: 13, color: '#fbbf24' }}>
        ⏱️ Time&apos;s up on {alert.targetHint}
      </div>
      <div style={{ fontSize: 12, color: 'var(--mc-text-main)', marginTop: 4 }}>
        Continue for another <strong>{extendLabel}</strong> or close now? Auto-closing in{' '}
        <strong>{Math.max(0, secondsLeft)}s</strong> if no command is received.
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <button
          type="button"
          onClick={onContinue}
          style={{
            background: '#10b981',
            color: '#fff',
            border: 'none',
            borderRadius: 6,
            padding: '6px 12px',
            fontSize: 12,
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          ▶ Continue (+{extendLabel})
        </button>
        <button
          type="button"
          onClick={onClose}
          style={{
            background: '#ef4444',
            color: '#fff',
            border: 'none',
            borderRadius: 6,
            padding: '6px 12px',
            fontSize: 12,
            fontWeight: 700,
            cursor: 'pointer',
          }}
        >
          ✕ Close Now
        </button>
      </div>
    </div>
  )
}

// ── App Component ─────────────────────────────────────────────────────────────

export default function App() {
  const [viewMode] = useState<'avatar' | 'dashboard'>(() => {
    if (typeof window === 'undefined') return 'dashboard'
    const params = new URLSearchParams(window.location.search)
    if (params.get('view') === 'avatar' || window.location.hash === '#avatar') {
      return 'avatar'
    }
    return 'dashboard'
  })

  // ── Dashboard and Navigation state ──
  const [activeTab, setActiveTab] = useState<DashboardPage>('Mission Control')
  const [message, setMessage] = useState('')
  const [messages, setMessages] = useState<Message[]>([])
  const [tasks, setTasks] = useState<Task[]>([])
  const [avatarState, setAvatarState] = useState<AvatarState>('Idle')
  const [isSleeping, setIsSleeping] = useState(false)
  const [notice, setNotice] = useState('')
  const [executionMode, setExecutionMode] = useState<'real' | 'mock'>('real')
  const [facing, setFacing] = useState<'left' | 'right'>('right')
  const [isInTransit, setIsInTransit] = useState(false)
  const [pendingPowerAction, setPendingPowerAction] = useState<'sleep' | 'restart' | 'shutdown' | null>(null)

  // ── Floating Chatbox toggle (in avatar mode) ──
  const [isChatboxOpen, setIsChatboxOpen] = useState(false)

  // ── Theme & Speech Playback Sync ──
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    if (typeof window === 'undefined') return 'light'
    try {
      const saved = window.localStorage.getItem('omnicompanion-theme')
      if (saved === 'dark' || saved === 'light') return saved
      if (window.matchMedia?.('(prefers-color-scheme: dark)').matches) return 'dark'
    } catch {
      // ignore storage errors
    }
    return 'light'
  })
  const [isSpeaking, setIsSpeaking] = useState(false)

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme)
    try {
      window.localStorage.setItem('omnicompanion-theme', theme)
    } catch {
      // ignore storage errors
    }
  }, [theme])

  useEffect(() => {
    return ttsService.onSpeakingChange(setIsSpeaking)
  }, [])

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next = prev === 'light' ? 'dark' : 'light'
      window.companionAPI?.sendSyncState?.({ theme: next })
      return next
    })
  }, [])

  // ── Voice interaction state ──
  const [isVoiceRecording, setIsVoiceRecording] = useState(false)
  const [voiceTranscript, setVoiceTranscript] = useState('')
  const [audioLevel, setAudioLevel] = useState(0)
  const [voiceError, setVoiceError] = useState<string | null>(null)

  // ── Voice Testing & Diagnostic state ──
  const [isTestingMic, setIsTestingMic] = useState(false)
  const [micTestLevel, setMicTestLevel] = useState(0)
  const [micTestMsg, setMicTestMsg] = useState('')
  const [isTestingSpeech, setIsTestingSpeech] = useState(false)
  const [speechTestTranscript, setSpeechTestTranscript] = useState('')
  const [isTestingTTS, setIsTestingTTS] = useState(false)
  const micTestCleanupRef = useRef<(() => void) | null>(null)

  // ── Live task progress ──
  const [liveProgress, setLiveProgress] = useState<LiveTaskProgress | null>(null)
  const taskCancelledRef = useRef<boolean>(false)
  const isTaskActiveRef = useRef<boolean>(false)
  const returnHomeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const [launchState, setLaunchState] = useState<LaunchState>('idle')
  const [currentLaunchResult, setCurrentLaunchResult] = useState<LaunchResult | null>(null)

  // ── Timed Media Alert & Extension state ──
  const [durationAlert, setDurationAlert] = useState<import('./companion').DurationAlertInfo | null>(null)
  const [durationGraceLeft, setDurationGraceLeft] = useState<number>(20)
  const durationAlertRef = useRef<import('./companion').DurationAlertInfo | null>(null)
  durationAlertRef.current = durationAlert

  // ── Auto-Updater & Software Versioning ──
  const [updateInfo, setUpdateInfo] = useState<import('./companion').UpdateInfo | null>(null)
  const [isUpdating, setIsUpdating] = useState(false)
  const [isUpdateReadyToRestart, setIsUpdateReadyToRestart] = useState(false)
  const [updateStatusMsg, setUpdateStatusMsg] = useState('')
  const [appVersion, setAppVersion] = useState('1.0.1')

  useEffect(() => {
    if (window.companionAPI?.getCurrentVersion) {
      window.companionAPI.getCurrentVersion().then((v) => {
        if (v) setAppVersion(v)
      }).catch(() => {})
    }
    if (window.companionAPI?.onUpdateAvailable) {
      const unsub = window.companionAPI.onUpdateAvailable((info) => {
        setUpdateInfo(info)
        if (info.updateAvailable) {
          setUpdateStatusMsg(`Update available: v${info.remoteVersion || ''}`)
        }
      })
      return unsub
    }
  }, [])

  const handleCheckUpdates = useCallback(async () => {
    if (!window.companionAPI?.checkUpdates) return
    setIsUpdating(true)
    setUpdateStatusMsg('Checking for updates…')
    try {
      const res = await window.companionAPI.checkUpdates()
      setUpdateInfo(res)
      if (res.updateAvailable) {
        setUpdateStatusMsg(`Update available: v${res.remoteVersion || ''}`)
      } else {
        setUpdateStatusMsg('You are running the latest version.')
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      setUpdateStatusMsg(`Update check failed: ${msg}`)
    } finally {
      setIsUpdating(false)
    }
  }, [])

  const handleApplyUpdate = useCallback(async () => {
    if (!window.companionAPI?.applyUpdate || !updateInfo) return
    setIsUpdating(true)
    setUpdateStatusMsg('Downloading and applying update…')
    try {
      const res = await window.companionAPI.applyUpdate(updateInfo)
      if (res.success) {
        setIsUpdateReadyToRestart(true)
        setUpdateStatusMsg('Update applied! Restart to complete.')
      } else {
        setUpdateStatusMsg(`Update failed: ${res.error || 'Unknown error'}`)
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err)
      setUpdateStatusMsg(`Update failed: ${msg}`)
    } finally {
      setIsUpdating(false)
    }
  }, [updateInfo])

  const handleRelaunch = useCallback(async () => {
    if (window.companionAPI?.relaunchApp) {
      await window.companionAPI.relaunchApp()
    }
  }, [])

  // ── Refs ──
  const avatarDragStart = useRef<{ screenX: number; screenY: number; moved: boolean } | null>(null)
  const messageInputRef = useRef<HTMLTextAreaElement>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const voiceAutoEndTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const latestSpeechRef = useRef<string>('')

  const clearVoiceAutoEndTimer = useCallback(() => {
    if (voiceAutoEndTimerRef.current) {
      clearTimeout(voiceAutoEndTimerRef.current)
      voiceAutoEndTimerRef.current = null
    }
  }, [])

  // Sync mode classes with document root
  useEffect(() => {
    if (viewMode === 'avatar') {
      document.documentElement.classList.add('avatar-window-mode')
      document.body.classList.add('avatar-window-mode')
    } else {
      document.documentElement.classList.remove('avatar-window-mode')
      document.body.classList.remove('avatar-window-mode')
    }
  }, [viewMode])

  // IPC Event subscriptions
  useEffect(() => {
    if (window.companionAPI) {
      const cleanup = window.companionAPI.onSyncState((data) => {
        if (data.avatarState && avatarStates.includes(data.avatarState as AvatarState)) {
          setAvatarState(data.avatarState as AvatarState)
        }
        if (typeof data.isSleeping === 'boolean') {
          setIsSleeping(data.isSleeping)
        }
        if (data.facing) {
          setFacing(data.facing)
        }
        if (typeof data.isMoving === 'boolean') {
          setIsInTransit(data.isMoving)
        }
        if (data.taskState) {
          setLaunchState(data.taskState as LaunchState)
        }
        if (typeof data.chatboxOpen === 'boolean') {
          setIsChatboxOpen(data.chatboxOpen)
        }
        if (data.theme === 'light' || data.theme === 'dark') {
          setTheme(data.theme)
        }
      })

      const cleanupMove = window.companionAPI.onMovementProgress?.((step) => {
        if (step.facing) setFacing(step.facing)
      })

      const cleanupProgress = window.companionAPI.onTaskProgress?.((progressData: any) => {
        const timeNow = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        setMessages((prev) => {
          if (prev.length > 0 && prev[prev.length - 1].text === progressData.message) {
            return prev
          }
          return [
            ...prev,
            {
              id: Date.now() + Math.random(),
              author: 'Companion',
              text: progressData.message || '',
              time: timeNow,
              matches: progressData.matches,
              phase: progressData.phase,
              step: progressData.step,
            },
          ]
        })

        if (progressData.phase === 'finding' || progressData.phase === 'searching') {
          setAvatarState('Thinking')
        } else if (progressData.phase === 'clarification_required') {
          setAvatarState('Approval Required')
          setLaunchState('awaiting_approval')
          setIsChatboxOpen(true)
          window.companionAPI?.setChatboxOpen?.(true)
        } else if (
          progressData.phase === 'walking' ||
          progressData.phase === 'moving_to_search_field' ||
          progressData.phase === 'moving_to_result'
        ) {
          setAvatarState('Working')
          setIsInTransit(true)
        } else if (progressData.phase === 'opening' || progressData.phase === 'opening_search') {
          setAvatarState('Working')
          setIsInTransit(false)
        } else if (progressData.phase === 'results_found') {
          setAvatarState('Working')
          setIsInTransit(false)
        } else if (progressData.phase === 'success') {
          setAvatarState('Success')
          setIsInTransit(false)
        } else if (progressData.phase === 'failed') {
          setAvatarState('Error')
          setIsInTransit(false)
        }
      })

      window.companionAPI.getExecutionMode?.().then((mode) => {
        if (mode) setExecutionMode(mode)
      })

      const cleanupDurationAlert = window.companionAPI.onDurationAlert?.((info) => {
        setDurationAlert(info)
        setDurationGraceLeft(Math.max(1, Math.ceil((info.expiresAtEpoch - Date.now()) / 1000)))
        setIsChatboxOpen(true)
        setAvatarState('Approval Required')
        const durText = info.durationSeconds >= 60 ? `${Math.round(info.durationSeconds / 60)} minutes` : `${info.durationSeconds} seconds`
        voiceService.speakResponse(`Your ${durText} session on ${info.targetHint} is up. Say continue to keep watching, or close to stop.`)
      })

      const cleanupDurationResolved = window.companionAPI.onDurationResolved?.((res) => {
        setDurationAlert(null)
        const timeNow = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
        const msgText =
          res.action === 'continued'
            ? `▶ Extended ${res.targetHint || 'session'} for another ${Math.round((res.durationSeconds || 600) / 60) >= 1 && (res.durationSeconds || 0) >= 60 ? `${Math.round((res.durationSeconds || 600) / 60)} min` : `${res.durationSeconds}s`}.`
            : res.action === 'auto_closed'
            ? `⏹ Closed ${res.targetHint || 'media'} automatically (no command received).`
            : `⏹ Closed ${res.targetHint || 'media'} cleanly.`
        setMessages((prev) => [...prev, { id: Date.now() + Math.random(), author: 'Companion', text: msgText, time: timeNow }])
        setAvatarState(res.action === 'continued' ? 'Success' : 'Idle')
      })

      return () => {
        cleanup()
        if (cleanupMove) cleanupMove()
        if (cleanupProgress) cleanupProgress()
        if (cleanupDurationAlert) cleanupDurationAlert()
        if (cleanupDurationResolved) cleanupDurationResolved()
      }
    }
  }, [])

  useEffect(() => {
    if (!durationAlert) return
    const tick = setInterval(() => {
      const rem = Math.max(0, Math.ceil((durationAlert.expiresAtEpoch - Date.now()) / 1000))
      setDurationGraceLeft(rem)
    }, 500)
    return () => clearInterval(tick)
  }, [durationAlert])

  const handleDurationDecision = useCallback(async (decision: 'continue' | 'close', extendSeconds?: number) => {
    if (!durationAlertRef.current) return
    const targetExt = extendSeconds || durationAlertRef.current.durationSeconds || 600
    setDurationAlert(null)
    await window.companionAPI?.respondDurationAlert?.(decision, targetExt)
  }, [])

  // Cleanup mic & voice on unmount
  useEffect(() => {
    return () => {
      clearVoiceAutoEndTimer()
      voiceService.stopListening()
      ttsService.cancel()
      if (micTestCleanupRef.current) {
        micTestCleanupRef.current()
        micTestCleanupRef.current = null
      }
      if (returnHomeTimerRef.current) {
        clearTimeout(returnHomeTimerRef.current)
        returnHomeTimerRef.current = null
      }
    }
  }, [clearVoiceAutoEndTimer])

  // Doraemon greeting on first mount — plays after a short delay to let voices load
  useEffect(() => {
    const greetTimer = setTimeout(() => {
      ttsService.speakEmotion('greeting')
    }, 1800)
    return () => clearTimeout(greetTimer)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps

  // Auto-scroll chatbox to newest message
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  // Helper to update Live Task Progress
  const updateProgressStage = useCallback((
    stageId: TaskStageId,
    status: TaskStage['status'],
    detail?: string,
    percent?: number
  ) => {
    const timeNow = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
    setLiveProgress((prev) => {
      if (!prev) return null
      const stages = prev.stages.map((st) => {
        if (st.id === stageId) {
          return {
            ...st,
            status,
            timestamp: timeNow,
            detail: detail || st.detail,
          }
        }
        return st
      })
      return {
        ...prev,
        currentStageId: stageId,
        percent: percent !== undefined ? percent : prev.percent,
        stages,
      }
    })
  }, [])

  // ── Cancellation Handler ────────────────────────────────────────────────────
  const cancelActiveTask = useCallback(() => {
    taskCancelledRef.current = true
    isTaskActiveRef.current = false
    if (returnHomeTimerRef.current) {
      clearTimeout(returnHomeTimerRef.current)
      returnHomeTimerRef.current = null
    }
    clearVoiceAutoEndTimer()

    if (isVoiceRecording) {
      voiceService.stopListening()
      setIsVoiceRecording(false)
      setAudioLevel(0)
    }

    if (window.companionAPI?.cancelTask) {
      window.companionAPI.cancelTask()
    } else if (window.companionAPI?.cancelMovement) {
      window.companionAPI.cancelMovement()
    }

    setLaunchState('cancelled')
    setAvatarState('Error')
    setNotice('Task cancelled by user request.')

    setLiveProgress((prev) => {
      if (!prev) return null
      const updatedStages: TaskStage[] = prev.stages.map((st) => {
        if (st.status === 'in_progress') {
          return { ...st, status: 'cancelled' as const, detail: 'Stopped by user cancellation.' }
        }
        return st
      })
      return {
        ...prev,
        currentStageId: 'cancelled',
        stages: updatedStages,
        error: 'Operation cancelled by user.',
      }
    })

    returnHomeTimerRef.current = setTimeout(() => {
      if (window.companionAPI?.returnHome) {
        window.companionAPI.returnHome()
      }
      setAvatarState('Idle')
      setLaunchState('idle')
    }, 2500)
  }, [clearVoiceAutoEndTimer, isVoiceRecording])

  // ── Unified Launch & Automation Execution Flow ──────────────────────────────
  const handleLaunchApp = useCallback(async (
    rawText: string,
    specificChoice?: { name: string; path: string }
  ) => {
    if (durationAlertRef.current) {
      const low = rawText.trim().toLowerCase()
      if (/\b(continue|yes|extend|more|keep|resume|yep|yeah)\b/.test(low)) {
        await handleDurationDecision('continue')
        return
      }
      if (/\b(close|stop|no|exit|quit|end|cancel)\b/.test(low)) {
        await handleDurationDecision('close')
        return
      }
    }

    const isInteractiveChatCmd =
      !specificChoice &&
      /^(?:hi|hello|hey(?:\s+(?:jarvis|doraemon|companion|there))?|good\s+(?:morning|afternoon|evening)|who\s+are\s+you|what\s+can\s+you\s+do|help|capabilities|what(?:'s|\s+is)\s+(?:the\s+|today'?s\s+)?(?:time|date|day)|what\s+time\s+is\s+it|today'?s\s+date|(?:check\s+|show\s+|get\s+|what(?:'s|\s+is)\s+(?:my\s+|the\s+)?)?(?:battery|power\s+status|system\s+(?:status|health|info)|pc\s+status|cpu|ram|memory|disk|storage|ip(?:\s+address)?|network(?:\s+status)?)|(?:list|show|check)\s+(?:the\s+)?files\b|(?:run\s+(?:cmd|command)|whoami|hostname|ipconfig|git\s+status)|(?:explain|define|summarize|tell\s+me))/i.test(
        rawText.trim()
      )

    // When a physical desktop task is launched from the floating chatbox, collapse it so Doraemon travels alone;
    // keep chatbox open for conversational replies, telemetry, and interactive queries
    if (isChatboxOpen && !isInteractiveChatCmd) {
      setIsChatboxOpen(false)
      if (window.companionAPI?.setChatboxOpen) {
        window.companionAPI.setChatboxOpen(false)
      }
    }

    if (returnHomeTimerRef.current) {
      clearTimeout(returnHomeTimerRef.current)
      returnHomeTimerRef.current = null
    }
    isTaskActiveRef.current = true
    if (window.companionAPI?.cancelActiveMovement) {
      window.companionAPI.cancelActiveMovement()
    }

    taskCancelledRef.current = false
    setMessage('')
    setVoiceTranscript('')
    latestSpeechRef.current = ''

    const now = new Date()
    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

    const taskId = String(Date.now())
    const initialProgress = createInitialTaskProgress(taskId, rawText, executionMode)
    setLiveProgress(initialProgress)

    updateProgressStage('request_received', 'completed', `Received command: "${rawText}"`, 15)

    setLaunchState('resolving')
    setAvatarState('Thinking')
    updateProgressStage('understanding', 'in_progress', 'Analyzing natural language intent…', 30)

    const intent = resolveAppIntent(rawText)
    let appId = ''
    let displayName = rawText.trim()
    let rawCommand = rawText.trim()
    let query = ''
    let actionType: 'open' | 'play' | 'search' = 'open'

    if (specificChoice) {
      displayName = specificChoice.name
      rawCommand = specificChoice.path
    } else if (intent) {
      appId = intent.appId
      displayName = intent.displayName
      rawCommand = rawText.trim()
      query = intent.query || ''
      actionType = intent.actionType || 'open'
    } else {
      // Clean up common action prefixes (e.g. "open pokedex" -> "pokedex", "show folder Design thinking" -> "Design thinking")
      const cleaned = rawText
        .replace(/^(?:please\s+)?(?:can\s+you\s+)?(?:could\s+you\s+)?(?:i\s+want\s+to\s+)?(?:open|launch|start|run|show|access|find|goto)\s+(?:the\s+)?(?:folder\s+|file\s+|app\s+|application\s+)?/i, '')
        .trim()
        .replace(/[?.!]+$/, '')
      if (cleaned) {
        displayName = cleaned
        rawCommand = cleaned
      }
    }

    const isFileExplorerApp = Boolean(rawText.match(/\b(?:file\s+explorer|explorer|my\s+computer|file\s+manager)\b/i))
    const isExplicitFileSearch = !isFileExplorerApp && (Boolean(specificChoice) || Boolean(rawText.match(/\b(folder|file|document|dir)\b/i)))
    const isAppTarget = isFileExplorerApp || (!isExplicitFileSearch && (Boolean(intent) || Boolean(rawText.match(/\b(app|application|program|software|tool|calc|calculator|notepad|chrome|code|vscode|whatsapp|spotify|netflix|browser)\b/i))))
    const targetKind: 'application' | 'file_or_folder' | 'auto' = isExplicitFileSearch ? 'file_or_folder' : (isAppTarget ? 'application' : 'auto')

    if (taskCancelledRef.current) return
    updateProgressStage('understanding', 'completed', `Identified target: ${displayName}`, 45)

    updateProgressStage('validating', 'in_progress', isAppTarget ? `Searching installed applications & shortcuts for ${displayName}…` : `Locating coordinates for ${displayName}…`, 55)
    await new Promise((r) => setTimeout(r, 200))

    if (taskCancelledRef.current) return
    updateProgressStage('validating', 'completed', `Target "${displayName}" verified. Ready to dispatch.`, 65)

    setLaunchState('planning')
    setAvatarState('Thinking')
    updateProgressStage('waiting_execution', 'in_progress', 'Preparing companion coordinates…', 70)
    setMessages((prev) => [
      ...prev,
      { id: Date.now(), author: 'You', text: specificChoice ? `Selected: ${specificChoice.name}` : rawText, time: timeStr },
    ])
    await new Promise((r) => setTimeout(r, 250))

    if (taskCancelledRef.current) return
    updateProgressStage('waiting_execution', 'completed', 'Companion positioned. Motion trajectory generated.', 75)

    setLaunchState('launching')
    setAvatarState('Working')
    if (intent || /^(?:open|launch|start|play|search|run)\b/i.test(rawText.trim())) {
      ttsService.speakWorking(displayName)
    }
    updateProgressStage('launch_attempted', 'in_progress', `Processing "${displayName}"…`, 85)

    let taskResult: import('./companion').DesktopTaskResult | null = null

    const typoPreCheck = rawText
      .trim()
      .replace(/\bnote\s+pad\b/gi, 'notepad')
      .replace(/\bchat\s+gpt\b/gi, 'chatgpt')
      .replace(/\byou\s+tube\b/gi, 'youtube')
      .replace(/\bwhats\s+app\b/gi, 'whatsapp')
      .replace(/\b(?:notpad|notepd|noteapd|notepda)\b/gi, 'notepad')
      .replace(/\b(?:adn|nad|abd)\b/gi, 'and')
      .replace(/\b(?:thne|tehn)\b/gi, 'then')
      .replace(/\b(?:opne|opn|oepn|opem)\b/gi, 'open')
      .replace(/\b(?:tpye|teyp|teype|tyep|typr|typ|tyo)\b/gi, 'type')
      .replace(/\b(?:wirte|wriet|wtire)\b/gi, 'write')
      .replace(/\b(?:serch|saerch|seach)\b/gi, 'search')
      .replace(/\b(?:paly|plya)\b/gi, 'play')
      .replace(/\b(?:aks|sak)\b/gi, 'ask')
      .replace(/\b(?:psate|paset|patse|pste)\b/gi, 'paste')
      .replace(/\b(?:coyp|cpoy|coopy)\b/gi, 'copy')
      .replace(/\b(?:vist|vsit)\b/gi, 'visit')
      .replace(/\b(?:mial|emial)\b/gi, 'mail')
      .replace(/\b(?:gmal|gamil)\b/gi, 'gmail')
      .replace(/\bleve(?=\s+(?:mail|e-?mail|letter|application|request)\b)/gi, 'leave')

    const isMultiClause =
      !specificChoice &&
      (/\b(?:and)\s+(?:open|launch|start|play|search|type|write|enter|ask|click|paste|go\s+to|visit|close|minimize|maximize|mute|unmute|press|hit|screenshot|check|lock|create|make|list|run|copy|get\s+(?:the\s+)?info(?:rmation)?|notepad|calc(?:ulator)?|chrome|edge|paint|code|vscode|youtube|spotify|whatsapp|gmail|mail|settings|task\s+manager)\b|[;&]|(?:\bthen\b|\bafter\s+that\b|\bnext\b)|,\s*(?:open|launch|start|play|search|type|write|close|minimize|maximize|create|make|run|calc(?:ulator)?|notepad|chrome|paint|youtube|spotify|whatsapp|gmail)/i.test(
        typoPreCheck
      ))

    const startsWithExplicitActionVerb =
      /^(?:(?:please|can\s+you|could\s+you)\s+)?(?:open|launch|start|run|play|stream|watch|scroll|search|google|find|look\s+up|go\s+to|visit|navigate)\b/i.test(
        typoPreCheck
      )
    const isConversationalSentence =
      !specificChoice &&
      ((!intent && !startsWithExplicitActionVerb) ||
        /\b(?:who\s+are\s+you|who\s+r\s+u|what\s+u\s+do|what\s+do\s+u\s+do|how\s+are\s+you|how\s+r\s+u|hru|wyd|wsp|wassup|tell\s+me|my\s+name\s+is|call\s+me|remember\s+|what\s+do\s+you\s+remember|thank\s+you|thanks|thx|good\s+job|nice|awesome|cool|sorry|bye|good\s*night|joke)\b/i.test(
          typoPreCheck
        ) ||
        /[?]|,/.test(typoPreCheck)) &&
      !startsWithExplicitActionVerb

    const isJarvisQuery =
      !specificChoice &&
      (isConversationalSentence ||
        /^(?:hi|hello|hey(?:\s+(?:jarvis|doraemon|companion|there))?|good\s+(?:morning|afternoon|evening)|who\s+are\s+you|what\s+can\s+you\s+do|help|capabilities|what(?:'s|\s+is)\s+(?:the\s+|today'?s\s+)?(?:time|date|day)|what\s+time\s+is\s+it|today'?s\s+date|(?:check\s+|show\s+|get\s+|what(?:'s|\s+is)\s+(?:my\s+|the\s+)?)?(?:battery(?:\s+(?:level|status|percent(?:age)?))?|power\s+status|system\s+(?:status|health|info)|pc\s+status|cpu|ram|memory|disk(?:\s+space)?|storage|ip(?:\s+address)?|network(?:\s+status)?|startup\s+apps?|top\s+apps?|memory\s+(?:hogs|usage)|heavy\s+apps?)|(?:lock|sleep|shut\s*down|power\s*off|turn\s*off|restart|reboot)\s+(?:the\s+)?(?:screen|pc|computer|laptop|workstation|windows)|put\s+(?:the\s+)?(?:pc|computer)\s+to\s+sleep|(?:close|quit|exit)\s+(?:companion|omnicompanion|jm\s*vertex|yourself|this\s+app)|what(?:'s|\s+is)\s+on\s+(?:my\s+|the\s+)?screen|what\s+(?:buttons?|controls?|elements?)\s+(?:are\s+)?on\s+(?:my\s+|the\s+)?screen|read\s+(?:my\s+|the\s+)?(?:screen|active\s+window|notepad|browser)|(?:yes|yeah|yep|confirm|go\s+ahead|do\s+it|proceed|no|nope|cancel|abort))[?.!]*$/i.test(
          typoPreCheck
        ) ||
        /(?:why\s+(?:do\s+you|u|we|does\s+it)?\s*need\s+(?:an?\s+)?api\s*key|what\s+is\s+(?:the\s+)?api\s*key\s+for|do\s+i\s+need\s+(?:an?\s+)?api\s*key)/i.test(typoPreCheck) ||
        /^(?:(?:please|can you|could you)\s+)?(?:do|calculate|compute|solve|eval(?:uate)?|what(?:'s|\s+is))?\s*[\d.]+\s*(?:[+\-*/%^×÷]|plus|minus|times|divided\s+by)\s*[\d.\s+\-*/()%^]+$|^(?:add|subtract|multiply|divide)\s+\d+/i.test(typoPreCheck) ||
        /^(?:(?:please|can you|could you)\s+)?(?:create|make|new|list|show|check|open|clean|clear)\s+(?:a\s+|the\s+|my\s+)?(?:folder|directory|dir|file|files|desktop|downloads?|documents?|pictures|temp(?:\s+files?)?|startup\s+apps?|(?:screen\s+)?(?:buttons?|controls?|elements?))\b/i.test(
          typoPreCheck
        ) ||
        /^(?:(?:please|can you|could you)\s+)?(?:run\s+(?:cmd|command|shell|terminal)|cmd|powershell)\s*:?\s+.+$/i.test(typoPreCheck) ||
        /^(?:ipconfig|whoami|hostname|systeminfo|ver|git\s+status|node\s+-v|python\s+--version|ping\s+[a-z0-9.-]+|netstat(?:\s+-[a-z]+)*)$/i.test(typoPreCheck) ||
        /^(?:explain|define|summarize|tell\s+me\s+(?:a\s+joke|about)|why\s+|how\s+(?:do|to|does)|what\s+(?:is|are)\s+)/i.test(typoPreCheck))

    const shouldRunLocalFallback =
      !specificChoice &&
      (isMultiClause || isJarvisQuery || /\b(?:type|write|enter|ask|tell|prompt|copy|paste|click|double\s+click|right\s+click|scroll|brightness|clean\s+temp|clear\s+temp|startup\s+apps?|top\s+apps?|calculate|solve|add\s+\d|multiply\s+\d|divide\s+\d|subtract\s+\d|go\s+to|visit|navigate|close|minimize|maximize|mute|unmute|volume|screenshot|press|hit|pause|next\s+track|previous\s+track|gpt|chatgpt|gemini|claude|gmail|battery|system\s+status|lock\s+screen|folder|cmd|powershell)\b|\b(?:close|minimize|maximize|paste\s+in|type\s+in)\s+(?:it|that)\b/i.test(typoPreCheck))

    const isHumanActivityCmd =
      !specificChoice &&
      (isMultiClause ||
        isJarvisQuery ||
        /\b(type|write|enter|ask|tell|prompt|download|loop\s+download|batch\s+download|copy|paste|click|double\s+click|right\s+click|brightness|clean\s+temp|clear\s+temp|startup\s+apps?|top\s+apps?|calculate|solve|add\s+\d|multiply\s+\d|divide\s+\d|subtract\s+\d|press|hit|close|minimize|maximize|mute|unmute|volume|screenshot|pause|next\s+track|previous\s+track|lock|create|make|list|run\s+cmd|powershell|message|e-?mail|mail|go\s+to|visit|navigate|compose|draft)\b|\bfor\s+(?:\d+|half\s+an?|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty)\s*(?:seconds?|secs?|minutes?|mins?|hours?|hrs?)\b|\b(?:yt\s*shorts|youtube\s*shorts|yt\s*reels|youtube\s*reels|reels|scroll)\b|^[\w.+-]+@[\w-]+\.[\w.-]+$/i.test(
          typoPreCheck
        ))

    if (isHumanActivityCmd) {
      const normalizedCmd = /^[\w.+-]+@[\w-]+\.[\w.-]+$/.test(rawText.trim())
        ? `send an email to ${rawText.trim()}`
        : rawText.trim()

      const runElectronLocalFallback = async (reason?: string) => {
        if (!shouldRunLocalFallback) return
        let localErrMsg = ''
        if (window.companionAPI?.executeLocalAutomation) {
          try {
            const localRes = await window.companionAPI.executeLocalAutomation(normalizedCmd)
            if (localRes?.success && localRes.durationWatch && window.companionAPI?.startDurationWatch) {
              window.companionAPI.startDurationWatch(localRes.durationWatch)
            }
            taskResult = {
              success: Boolean(localRes?.success),
              verified: Boolean(localRes?.verified),
              displayName: localRes?.displayName || displayName,
              mode: 'real',
              taskState: localRes?.success ? 'success' : 'failed',
              executionMode: 'real',
              error: localRes?.success ? undefined : localRes?.error || reason || 'Local automation could not complete the command.',
              targetInfo: {
                foundShortcut: Boolean(localRes?.success),
                shortcutPath: null,
                destination: { x: 0, y: 0 },
                destinationType: 'taskbar-fallback',
                explanation: localRes?.explanation || (localRes?.success ? `${localRes.displayName || displayName} completed.` : localRes?.error || reason || ''),
                suggestions: localRes?.suggestions,
              },
            }
            return
          } catch (localErr) {
            localErrMsg = localErr instanceof Error ? localErr.message : String(localErr)
            console.warn('[App] Local automation fallback failed:', localErr)
          }
        }
        if (isMultiClause || shouldRunLocalFallback) {
          const failureDetail = localErrMsg
            ? `Local automation error: ${localErrMsg}`
            : reason || 'Automation backend is unavailable to process this command.'
          taskResult = {
            success: false,
            verified: false,
            displayName,
            mode: 'real',
            taskState: 'failed',
            executionMode: 'real',
            error: failureDetail,
            targetInfo: {
              foundShortcut: false,
              shortcutPath: null,
              destination: { x: 0, y: 0 },
              destinationType: 'taskbar-fallback',
              explanation: failureDetail,
            },
          }
        }
      }

      try {
        // Fast health check avoids 2s Chromium TCP refusal wait when Python port 8000 is offline
        const healthProbe = await fetch('http://127.0.0.1:8000/health', {
          signal: AbortSignal.timeout(350),
        })
        if (!healthProbe.ok) {
          throw new Error(`Backend health HTTP ${healthProbe.status}`)
        }
        const backendResp = await fetch('http://127.0.0.1:8000/tasks/run', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text: normalizedCmd,
            auto_approve: true,
            timeout_seconds: isMultiClause ? 45 : 30,
          }),
        })
        if (backendResp.ok) {
          const data = await backendResp.json()
          if (data && (data.status === 'completed' || data.requires_clarification)) {
            const outputText =
              data.result?.output_text ||
              data.result?.verification?.details?.captured_text ||
              data.result?.verification?.details?.copied_text ||
              ''
            const durSecs = data.result?.verification?.details?.duration_seconds
            const isAutoScroll = Boolean(data.result?.verification?.details?.auto_scroll_enabled)
            if (durSecs && window.companionAPI?.startDurationWatch) {
              window.companionAPI.startDurationWatch({
                targetHint: data.selected_application || displayName || 'YouTube',
                durationSeconds: Number(durSecs),
                autoScroll: isAutoScroll,
              })
            }
            const timerNote = durSecs ? `\n⏱️ Auto-stop timer active for ${durSecs}s.` : ''
            const replyMsg =
              (data.clarification_question ||
              data.message ||
              `Completed ${data.steps?.length || 1}-step workflow.`) + timerNote
            taskResult = {
              success: true,
              verified: true,
              displayName: data.selected_application || displayName,
              mode: 'real',
              taskState: 'success',
              executionMode: 'real',
              targetInfo: {
                foundShortcut: true,
                shortcutPath: null,
                destination: { x: 0, y: 0 },
                destinationType: 'taskbar-fallback',
                explanation: outputText ? `${replyMsg}\n\n📋 Captured Output:\n${outputText}` : replyMsg,
              },
            }
            if (data.requires_clarification && data.clarification_question) {
              ttsService.speakClarification(data.clarification_question)
            }
          } else if (data && (isMultiClause || (data.steps && data.steps.length > 1) || data.status === 'failed')) {
            const failMsg = data.error || data.message || 'Multi-step command execution failed.'
            await runElectronLocalFallback(failMsg)
          }
        } else if (shouldRunLocalFallback) {
          await runElectronLocalFallback(`Automation backend returned HTTP ${backendResp.status}.`)
        }
      } catch (backendErr) {
        console.warn('[App] Python multi-step backend unreachable:', backendErr)
        await runElectronLocalFallback('Python automation backend on port 8000 is unreachable.')
      }
    }

    if (taskResult) {
      // Handled by Python multi-step orchestrator
    } else if (window.companionAPI?.startDesktopTask) {
      try {
        taskResult = await window.companionAPI.startDesktopTask({
          appId,
          displayName,
          query: query || intent?.query,
          actionType,
          rawCommand,
          pathChoice: specificChoice?.path,
          targetKind,
        })
      } catch (err: unknown) {
        taskResult = {
          success: false,
          verified: false,
          displayName,
          mode: executionMode,
          taskState: 'failed',
          executionMode,
          error: err instanceof Error ? err.message : String(err),
        }
      }
    } else {
      // Browser preview mode -> forward to local dev server backend
      const candidateUrls = [
        `/api/launch-app?appId=${encodeURIComponent(appId || displayName)}`,
        `http://127.0.0.1:5173/api/launch-app?appId=${encodeURIComponent(appId || displayName)}`,
        `http://localhost:5173/api/launch-app?appId=${encodeURIComponent(appId || displayName)}`,
      ]

      let fetchedResult: import('./companion').IpcLaunchResult | null = null
      let lastError: Error | null = null

      for (const candidate of candidateUrls) {
        try {
          const resp = await fetch(candidate)
          if (resp.ok) {
            fetchedResult = await resp.json()
            break
          }
        } catch (err: unknown) {
          lastError = err instanceof Error ? err : new Error(String(err))
        }
      }

      if (fetchedResult) {
        taskResult = {
          ...fetchedResult,
          taskState: fetchedResult.success ? 'success' : 'failed',
          executionMode: 'real',
        }
      } else {
        taskResult = {
          success: false,
          verified: false,
          displayName,
          mode: 'real',
          taskState: 'failed',
          executionMode: 'real',
          error: lastError ? lastError.message : 'Failed to reach local launcher service.',
        }
      }
    }

    if (taskCancelledRef.current || taskResult.cancelled) {
      updateProgressStage('launch_verified', 'cancelled', 'Task cancelled by user before verification.', 85)
      const result: LaunchResult = {
        state: 'cancelled',
        displayName,
        appId,
        realLaunch: false,
        cancelled: true,
        errorMessage: 'Movement cancelled by user request.',
      }
      setLaunchState('cancelled')
      setCurrentLaunchResult(result)
      setAvatarState('Error')
      setTimeout(() => { setLaunchState('idle'); setAvatarState('Idle') }, 3500)
      return
    }

    if (taskResult.clarificationRequired) {
      setLaunchState('awaiting_approval')
      setAvatarState('Approval Required')
      setIsChatboxOpen(true)
      if (window.companionAPI?.setChatboxOpen) {
        window.companionAPI.setChatboxOpen(true)
      }
      return
    }

    updateProgressStage('launch_attempted', 'completed', 'Process launch command issued.', 90)

    if (taskResult.success) {
      const isMock = taskResult.mode === 'mock' || taskResult.mockSimulated
      const verifiedText = taskResult.verified
        ? 'Process verified running'
        : isMock
        ? 'Simulated in mock mode'
        : 'Process started successfully'

      updateProgressStage('launch_verified', 'completed', verifiedText, 100)

      const result: LaunchResult = {
        state: 'success',
        displayName: taskResult.displayName,
        appId,
        realLaunch: !isMock,
        verified: taskResult.verified,
        targetInfo: taskResult.targetInfo,
        executionMode: taskResult.executionMode,
        mockSimulated: isMock,
      }

      setLaunchState('success')
      setCurrentLaunchResult(result)
      setAvatarState('Success')

      const backendReply = taskResult.targetInfo?.destinationType === 'taskbar-fallback'
        ? taskResult.targetInfo.explanation
        : null
      if (backendReply) {
        const sug = taskResult.targetInfo?.suggestions
        setMessages((prev) => [...prev, { id: Date.now() + 1, author: 'Companion', text: backendReply, suggestions: sug, time: timeStr }])
        ttsService.speak(backendReply, 'success')
      } else {
        ttsService.speakSuccess(taskResult.displayName)
      }
      setTasks((prev) => [...prev, { id: Date.now() + 2, title: rawText, status: 'Completed', time: timeStr, launchResult: result }])

      returnHomeTimerRef.current = setTimeout(() => {
        isTaskActiveRef.current = false
        setLaunchState('idle')
        setAvatarState('Idle')
        setFacing('right')
        if (window.companionAPI?.returnHome) {
          window.companionAPI.returnHome()
        }
      }, 4000)
    } else {
      const failureReason = taskResult.error ?? 'Destination not found or process failed to start.'
      updateProgressStage('launch_verified', 'failed', failureReason, 90)

      const result: LaunchResult = {
        state: 'failed',
        displayName: taskResult.displayName,
        appId,
        realLaunch: taskResult.mode === 'real',
        errorMessage: failureReason,
        targetInfo: taskResult.targetInfo,
        executionMode: taskResult.executionMode,
      }

      setLaunchState('failed')
      setCurrentLaunchResult(result)
      setAvatarState('Error')
      if (!taskResult.targetInfo || taskResult.targetInfo.destinationType === 'taskbar-fallback') {
        setMessages((prev) => [...prev, { id: Date.now() + 1, author: 'Companion', text: `⚠️ ${failureReason}`, time: timeStr }])
      }
      ttsService.speakFailure(taskResult.displayName)

      setTasks((prev) => [...prev, { id: Date.now() + 2, title: rawText, status: 'Failed', time: timeStr, launchResult: result }])
      returnHomeTimerRef.current = setTimeout(() => {
        isTaskActiveRef.current = false
        setLaunchState('idle')
        setAvatarState('Idle')
        setFacing('right')
        if (window.companionAPI?.returnHome) {
          window.companionAPI.returnHome()
        }
      }, 4000)
    }
  }, [executionMode, isChatboxOpen, updateProgressStage])

  // ── Voice Input Handler ─────────────────────────────────────────────────────
  const handleToggleVoice = useCallback(async () => {
    if (isSleeping) return
    if (messageInputRef.current) {
      messageInputRef.current.focus()
    }

    if (isVoiceRecording) {
      clearVoiceAutoEndTimer()
      voiceService.stopListening()
      setIsVoiceRecording(false)
      setAudioLevel(0)
      setAvatarState('Idle')
      return
    }

    clearVoiceAutoEndTimer()
    latestSpeechRef.current = ''
    setVoiceError(null)
    setVoiceTranscript('')
    setMessage('')
    setIsVoiceRecording(true)
    setAvatarState('Listening')

    const started = await voiceService.startListening({
      onTranscript: (text, isFinal) => {
        setVoiceTranscript(text)
        setMessage(text)
        latestSpeechRef.current = text
        clearVoiceAutoEndTimer()

        const dispatchVoiceCommand = (rawCmd: string) => {
          const cmd = rawCmd.trim()
          if (!cmd) return

          // Allow hands-free voice command to turn off the always-on mic intentionally
          if (/^(stop listening|turn off mic|mute mic|mic off|go to sleep)$/i.test(cmd)) {
            voiceService.stopListening()
            setIsVoiceRecording(false)
            setAudioLevel(0)
            setVoiceTranscript('')
            setMessage('')
            latestSpeechRef.current = ''
            setAvatarState('Idle')
            return
          }

          // Keep mic ON continuously for the next voice command!
          latestSpeechRef.current = ''
          setVoiceTranscript('')
          setMessage('')
          setAvatarState('Thinking')
          handleLaunchApp(cmd)
        }

        if (isFinal) {
          dispatchVoiceCommand(text)
        } else {
          voiceAutoEndTimerRef.current = setTimeout(() => {
            const finalCmd = latestSpeechRef.current.trim()
            if (finalCmd) {
              dispatchVoiceCommand(finalCmd)
            }
          }, 1300)
        }
      },
      onAudioLevel: (level) => {
        setAudioLevel(level)
      },
      onNotice: (noticeMsg) => {
        setNotice(noticeMsg)
      },
      onError: (err) => {
        clearVoiceAutoEndTimer()
        if (err.type === 'network') {
          setNotice('🎤 Always-on microphone listening... Speak your command.')
          setAvatarState('Listening')
        } else {
          setVoiceError(err.message)
          setIsVoiceRecording(false)
          setAvatarState('Error')
        }
      },
      onEnd: () => {
        clearVoiceAutoEndTimer()
        setIsVoiceRecording(false)
        setAudioLevel(0)
        setAvatarState((prev) => (prev === 'Listening' ? 'Idle' : prev))
      },
    })

    if (!started) {
      clearVoiceAutoEndTimer()
      setIsVoiceRecording(false)
      setAvatarState('Idle')
    }
  }, [clearVoiceAutoEndTimer, handleLaunchApp, isSleeping, isVoiceRecording])

  // ── Voice Testing & Diagnostic Helpers ──────────────────────────────────────
  const toggleMicTest = useCallback(async () => {
    if (isTestingMic) {
      if (micTestCleanupRef.current) {
        micTestCleanupRef.current()
        micTestCleanupRef.current = null
      }
      setIsTestingMic(false)
      setMicTestLevel(0)
      setMicTestMsg('Microphone hardware test stopped.')
    } else {
      try {
        setIsTestingMic(true)
        setMicTestMsg('Listening... Speak into your microphone to verify input level.')
        const cleanup = await voiceService.testMicrophone((level) => {
          setMicTestLevel(level)
          if (level > 15) {
            setMicTestMsg(`Audio Signal Detected! Level: ${level}%`)
          }
        })
        micTestCleanupRef.current = cleanup
      } catch (err: unknown) {
        setIsTestingMic(false)
        setMicTestMsg(`Microphone unavailable: ${err instanceof Error ? err.message : 'Permission denied or device not found'}`)
      }
    }
  }, [isTestingMic])

  const toggleSpeechTest = useCallback(async () => {
    if (isTestingSpeech) {
      voiceService.stopListening()
      setIsTestingSpeech(false)
    } else {
      setIsTestingSpeech(true)
      setSpeechTestTranscript('Listening... Speak a phrase now.')
      const started = await voiceService.startListening({
        onTranscript: (t, isFinal) => {
          setSpeechTestTranscript(t)
          if (isFinal) {
            setTimeout(() => setIsTestingSpeech(false), 900)
          }
        },
        onAudioLevel: (lvl) => setMicTestLevel(lvl),
        onError: (err) => {
          setSpeechTestTranscript(`Speech engine note: ${err.message}`)
          setIsTestingSpeech(false)
        },
        onEnd: () => {
          setIsTestingSpeech(false)
        },
      })
      if (!started) {
        setIsTestingSpeech(false)
        setSpeechTestTranscript('Speech recognition unavailable. Press Win+H for Windows Voice Typing.')
      }
    }
  }, [isTestingSpeech])

  const handleTestTTS = useCallback(() => {
    if (isTestingTTS) return
    setIsTestingTTS(true)
    ttsService.speak(
      "Hello! I'm Doraemon, your desktop companion! I'm here to help you open apps, search the web, and make your computer feel alive. Ready for an adventure?",
      'greeting',
      () => { setIsTestingTTS(false) }
    )
  }, [isTestingTTS])

  const handleSimulatedVoiceTest = useCallback(async (commandText: string) => {
    clearVoiceAutoEndTimer()
    setVoiceError(null)
    setVoiceTranscript('')
    setIsVoiceRecording(true)
    setAvatarState('Listening')

    await voiceService.simulateVoiceCommand(commandText, {
      onTranscript: (text, isFinal) => {
        setVoiceTranscript(text)
        setMessage(text)
        latestSpeechRef.current = text
        if (isFinal) {
          setIsVoiceRecording(false)
          setAudioLevel(0)
          setAvatarState('Thinking')
          handleLaunchApp(text)
        }
      },
      onAudioLevel: (level) => {
        setAudioLevel(level)
      },
      onError: (err) => {
        setVoiceError(err.message)
        setIsVoiceRecording(false)
        setAudioLevel(0)
        setAvatarState('Error')
      },
      onEnd: () => {
        setIsVoiceRecording(false)
        setAudioLevel(0)
      },
    })
  }, [clearVoiceAutoEndTimer, handleLaunchApp])

  // ── Dragging in Standalone Avatar Window ─────────────────────────────────────
  function beginAvatarDrag(event: PointerEvent<HTMLDivElement>) {
    if (event.button !== 0) return
    if ((event.target as HTMLElement).closest('button, select, input, a, option, textarea, .no-drag-region')) return
    avatarDragStart.current = { screenX: event.screenX, screenY: event.screenY, moved: false }
    try { event.currentTarget.setPointerCapture(event.pointerId) } catch { /* ok */ }
  }

  function moveAvatarDrag(event: PointerEvent<HTMLDivElement>) {
    if (!avatarDragStart.current) return
    const dx = event.screenX - avatarDragStart.current.screenX
    const dy = event.screenY - avatarDragStart.current.screenY
    if (Math.hypot(dx, dy) > 3) {
      avatarDragStart.current.moved = true
    }
    if (dx !== 0 || dy !== 0) {
      avatarDragStart.current.screenX = event.screenX
      avatarDragStart.current.screenY = event.screenY
      if (window.companionAPI?.moveAvatar) window.companionAPI.moveAvatar(dx, dy)
    }
  }

  function handleToggleSleep() {
    const next = !isSleeping
    setIsSleeping(next)

    if (next) {
      // Entering sleep: hide chatbox, silence mic/TTS, keep floating avatar visible and running tasks untouched
      clearVoiceAutoEndTimer()
      if (isVoiceRecording) {
        try { voiceService.stopListening() } catch { /* ok */ }
        setIsVoiceRecording(false)
        setAudioLevel(0)
      }
      ttsService.cancel()
      if (isChatboxOpen) {
        setIsChatboxOpen(false)
        window.companionAPI?.setChatboxOpen?.(false)
      }
      window.companionAPI?.sendSyncState?.({ isSleeping: true, chatboxOpen: false })
    } else {
      // Waking up: restore idle animation; keep chatbox closed until user opens it
      window.companionAPI?.sendSyncState?.({ isSleeping: false })
    }
  }

  function handleToggleFloatingChatbox() {
    if (isSleeping) return

    const next = !isChatboxOpen
    setIsChatboxOpen(next)
    if (window.companionAPI?.setChatboxOpen) {
      window.companionAPI.setChatboxOpen(next)
    }
  }

  function endAvatarDrag(event: PointerEvent<HTMLDivElement>) {
    if (avatarDragStart.current) {
      const wasMoved = avatarDragStart.current.moved
      try { event.currentTarget.releasePointerCapture(event.pointerId) } catch { /* ok */ }
      avatarDragStart.current = null

      if (!wasMoved) {
        // Click on Doraemon avatar in floating window -> toggle Chatbox!
        handleToggleFloatingChatbox()
      }
    }
  }

  // ── Send typed message ──────────────────────────────────────────────────────
  function sendMessage() {
    clearVoiceAutoEndTimer()
    if (isVoiceRecording) {
      // Keep always-on mic active; just reset pending speech buffer
      latestSpeechRef.current = ''
      setVoiceTranscript('')
    }
    const text = message.trim()
    if (!text || isSleeping) return
    setMessage('')

    const isGreeting = /^(hi|hello|hey|help|howdy|sup|greetings)\b/i.test(text)
    if (isLaunchIntent(text) || !isGreeting) {
      handleLaunchApp(text)
      return
    }

    const now = new Date()
    const timeStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    setMessages((prev) => [
      ...prev,
      { id: Date.now(), author: 'You', text, time: timeStr },
      {
        id: Date.now() + 1,
        author: 'Companion',
        text: 'Hello! I am Doraemon, your desktop companion. Type or say "Open <app or folder name>" (e.g. "Open Notepad" or "Open pokedex") and I will walk over and open it for you!',
        time: timeStr,
      },
    ])
    setTasks((prev) => [...prev, { id: Date.now() + 2, title: text, status: 'Pending', time: timeStr }])
    setAvatarState('Idle')
    ttsService.speakEmotion('greeting')
  }

  const currentAvatarState = isSleeping ? 'Sleeping' : avatarState
  const animState = toAnimState(currentAvatarState, isSleeping, launchState, isVoiceRecording, isInTransit, isSpeaking)

  // ═════════════════════════════════════════════════════════════════════════════
  // VIEW MODE: REAL FLOATING DORAEMON AVATAR (avatarWindow)
  // ═════════════════════════════════════════════════════════════════════════════
  if (viewMode === 'avatar') {
    return (
      <div
        className={`avatar-companion-desktop-root ${isChatboxOpen ? 'chatbox-expanded' : 'compact-mode'}`}
        onPointerDown={beginAvatarDrag}
        onPointerMove={moveAvatarDrag}
        onPointerUp={endAvatarDrag}
        onPointerCancel={endAvatarDrag}
      >
        {!isChatboxOpen ? (
          // Compact Floating Doraemon
          <div
            className="avatar-compact-stage"
            title={isSleeping ? 'Doraemon is sleeping — click Wake Up' : 'Click Doraemon to open Chatbox'}
          >
            <div className="avatar-image-wrapper">
              <AvatarCharacter state={animState} size={AVATAR_CONFIG.characterWidth} facing={facing} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4, alignItems: 'center' }}>
              {!isSleeping && updateInfo && updateInfo.updateAvailable && (
                <button
                  type="button"
                  className="avatar-hint-pill"
                  style={{
                    background: 'linear-gradient(135deg, #00E676, #00B4D8)',
                    color: '#000',
                    fontWeight: 700,
                    boxShadow: '0 0 12px rgba(0, 230, 118, 0.7)',
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (window.companionAPI?.openDashboard) window.companionAPI.openDashboard()
                  }}
                  title={`New update v${updateInfo.remoteVersion} available! Click to open Mission Control`}
                >
                  ℹ️ Update v{updateInfo.remoteVersion}
                </button>
              )}
              <div className="avatar-controls-row">
                {!isSleeping && (
                  <button
                    type="button"
                    className="avatar-hint-pill"
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={(e) => {
                      e.stopPropagation()
                      handleToggleFloatingChatbox()
                    }}
                  >
                    ✦ Chat
                  </button>
                )}
                <button
                  type="button"
                  className={`avatar-sleep-pill ${isSleeping ? 'is-sleeping' : ''}`}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => {
                    e.stopPropagation()
                    handleToggleSleep()
                  }}
                  title={isSleeping ? 'Wake up Doraemon' : 'Put Doraemon to sleep'}
                  aria-label={isSleeping ? 'Wake up Doraemon' : 'Put Doraemon to sleep'}
                  aria-pressed={isSleeping}
                >
                  <span className="avatar-sleep-pill-icon" aria-hidden="true">
                    {isSleeping ? '☀️' : '🌙'}
                  </span>
                  <span>{isSleeping ? 'Wake Up' : 'Sleep'}</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          // Expanded Avatar + Chatbox
          <div className="avatar-chatbox-expanded-layout">
            {/* Doraemon on the LEFT side of the small chatbox */}
            <div className="avatar-compact-stage" title="Click Doraemon to collapse Chatbox">
              <div className="avatar-image-wrapper">
                <AvatarCharacter state={animState} size={AVATAR_CONFIG.characterWidth} facing="right" />
              </div>
              <button
                type="button"
                className={`avatar-sleep-pill ${isSleeping ? 'is-sleeping' : ''}`}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  handleToggleSleep()
                }}
                title={isSleeping ? 'Wake up Doraemon' : 'Put Doraemon to sleep'}
                aria-label={isSleeping ? 'Wake up Doraemon' : 'Put Doraemon to sleep'}
                aria-pressed={isSleeping}
              >
                <span className="avatar-sleep-pill-icon" aria-hidden="true">
                  {isSleeping ? '☀️' : '🌙'}
                </span>
                <span>{isSleeping ? 'Wake Up' : 'Sleep'}</span>
              </button>
            </div>

            <div className="avatar-floating-chatbox">
              {/* Header */}
              <div className="floating-chat-header">
                <div className="floating-chat-brand">
                  <AvatarCharacter state={animState} size={28} facing="right" />
                  <div className="floating-chat-title-group">
                    <strong>OmniCompanion</strong>
                    <span className="floating-status-badge">{isVoiceRecording ? '🎤 Listening…' : currentAvatarState}</span>
                  </div>
                </div>
                <div className="floating-chat-actions">
                  <button
                    type="button"
                    className="floating-action-btn"
                    onClick={() => {
                      if (window.companionAPI?.openDashboard) window.companionAPI.openDashboard()
                    }}
                    title="Open Main Mission Control"
                  >
                    ✦ Dashboard
                  </button>
                  <button
                    type="button"
                    className="floating-action-btn floating-action-btn-icon"
                    onClick={() => {
                      setActiveTab('Avatar Settings')
                      if (window.companionAPI?.openDashboard) window.companionAPI.openDashboard()
                    }}
                    title="Avatar Settings"
                  >
                    ⚙️
                  </button>
                  <button
                    type="button"
                    className="floating-close-btn"
                    onClick={handleToggleFloatingChatbox}
                    title="Collapse chatbox"
                  >
                    ✕
                  </button>
                </div>
              </div>

              {/* Messages & Content */}
              <div className="floating-chat-messages">
                {messages.length === 0 ? (
                  <div style={{ textAlign: 'center', padding: '20px 10px' }}>
                    <h3 style={{ fontSize: 16, margin: '0 0 6px', color: 'var(--mc-text-main)' }}>Hey there! 👋</h3>
                    <p style={{ fontSize: 12, color: 'var(--mc-text-muted)', margin: 0 }}>
                      Try opening an app — speak or type <em>"Open Notepad"</em> or <em>"Open Calculator"</em>
                    </p>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center', marginTop: 14 }}>
                      {['Open Notepad', 'Open Calculator', 'Open File Explorer', 'Open Chrome'].map((cmd) => (
                        <button
                          key={cmd}
                          type="button"
                          className="mc-chip-btn"
                          onClick={() => handleLaunchApp(cmd)}
                        >
                          {cmd}
                        </button>
                      ))}
                    </div>
                  </div>
                ) : (
                  messages.map((item) => (
                    <div
                      key={item.id}
                      className={`floating-chat-bubble ${item.author === 'You' ? 'floating-chat-bubble-user' : 'floating-chat-bubble-companion'}`}
                      style={{
                        alignSelf: item.author === 'You' ? 'flex-end' : 'flex-start',
                        maxWidth: '85%',
                        borderRadius: 14,
                        padding: '9px 12px',
                        fontSize: 13,
                        boxShadow: 'var(--mc-shadow-sm)',
                      }}
                    >
                      <div>{item.text}</div>
                      {item.matches && item.matches.length > 0 && (
                        <div className="clarification-chip-list">
                          {item.matches.map((m, idx) => (
                            <button
                              key={idx}
                              type="button"
                              className="clarification-chip-btn"
                              onClick={() => {
                                handleLaunchApp(m.name, m)
                              }}
                            >
                              <span className="clarification-chip-name">{m.isFolder ? '📁 ' : '📄 '}{m.name}</span>
                              <span className="clarification-chip-path">{m.path}</span>
                            </button>
                          ))}
                        </div>
                      )}
                      {item.suggestions && item.suggestions.length > 0 && (
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 8 }}>
                          {item.suggestions.map((sug) => (
                            <button
                              key={sug}
                              type="button"
                              className="mc-chip-btn"
                              style={{ fontSize: 10, padding: '3px 8px' }}
                              onClick={() => handleLaunchApp(sug)}
                            >
                              {sug}
                            </button>
                          ))}
                        </div>
                      )}
                      {item.launchResult && (
                        <div style={{ marginTop: 6 }}>
                          <LaunchBanner result={item.launchResult} onCancel={cancelActiveTask} />
                        </div>
                      )}
                      <div style={{ fontSize: 9, color: 'var(--text-muted)', textAlign: 'right', marginTop: 4 }}>
                        {item.time}
                      </div>
                    </div>
                  ))
                )}

                {/* Active Duration Alert Prompt (Continue or Auto-Close) */}
                {durationAlert && (
                  <DurationAlertCard
                    alert={durationAlert}
                    secondsLeft={durationGraceLeft}
                    onContinue={() => handleDurationDecision('continue')}
                    onClose={() => handleDurationDecision('close')}
                  />
                )}

                {/* Voice recording card if listening */}
                {(isVoiceRecording || voiceTranscript) && (
                  <div className="chat-voice-card">
                    <div className="chat-voice-header">
                      <span className="voice-recording-dot" aria-hidden="true" />
                      <span>{isVoiceRecording ? 'Listening…' : 'Recognized Speech'}</span>
                      {isVoiceRecording && (
                        <div className="voice-waveform" aria-hidden="true" style={{ marginLeft: 'auto' }}>
                          {[1, 2, 3, 4, 5].map((i) => (
                            <span
                              key={i}
                              className="waveform-bar"
                              style={{ height: `${Math.max(4, Math.min(18, (audioLevel / 100) * 16 + i * 2))}px` }}
                            />
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="chat-voice-transcript">
                      {voiceTranscript || <span style={{ opacity: 0.5 }}>Speak your command now…</span>}
                    </div>
                    <div className="voice-card-actions">
                      <button
                        type="button"
                        className="voice-card-btn primary"
                        onClick={() => {
                          clearVoiceAutoEndTimer()
                          voiceService.stopListening()
                          setIsVoiceRecording(false)
                          const finalCmd = latestSpeechRef.current.trim()
                          if (finalCmd) handleLaunchApp(finalCmd)
                        }}
                      >
                        ⏹ Stop &amp; Launch
                      </button>
                      <button
                        type="button"
                        className="voice-card-btn danger"
                        onClick={() => {
                          clearVoiceAutoEndTimer()
                          voiceService.stopListening()
                          setIsVoiceRecording(false)
                          setVoiceTranscript('')
                        }}
                      >
                        ✕ Cancel
                      </button>
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Composer */}
              <div className="floating-chat-composer">
                <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                  <textarea
                    ref={messageInputRef}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        sendMessage()
                      }
                    }}
                    placeholder='Ask Doraemon or type an app…'
                    rows={1}
                    style={{
                      flex: 1,
                      borderRadius: 10,
                      padding: '8px 10px',
                      fontSize: 13,
                      lineHeight: '1.4',
                      height: 38,
                      minHeight: 38,
                      overflow: 'hidden',
                      overflowY: 'hidden',
                      resize: 'none',
                      outline: 'none',
                    }}
                  />
                  <button
                    type="button"
                    className={`mc-mic-btn ${isVoiceRecording ? 'recording' : ''}`}
                    onClick={handleToggleVoice}
                    title="Toggle Voice Input"
                  >
                    {isVoiceRecording ? '⏹' : '🎤'}
                  </button>
                  <button
                    type="button"
                    className="mc-send-btn"
                    onClick={sendMessage}
                    disabled={!message.trim()}
                    title="Send"
                  >
                    ↑
                  </button>
                </div>
                <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: 'var(--mc-text-subtle)' }}>
                  <span>↵ Send | Shift+↵ Newline</span>
                  <button
                    type="button"
                    style={{ background: 'none', border: 'none', color: 'var(--mc-accent-blue)', cursor: 'pointer', fontSize: 10, fontWeight: 600 }}
                    onClick={() => handleSimulatedVoiceTest('Open Notepad')}
                  >
                    🎙️ Test Voice
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    )
  }

  // ═════════════════════════════════════════════════════════════════════════════
  // VIEW MODE: MAIN MISSION CONTROL DASHBOARD (dashboardWindow)
  // ═════════════════════════════════════════════════════════════════════════════
  return (
    <div className="mission-control-shell" data-theme={theme}>
      <div className="ambient-backdrop" aria-hidden="true">
        <div className="ambient-orb ambient-orb-1" />
        <div className="ambient-orb ambient-orb-2" />
        <div className="ambient-orb ambient-orb-3" />
        <div className="ambient-particles" />
      </div>
      {/* ── Left Sidebar Navigation ── */}
      <aside className="mc-sidebar" aria-label="Dashboard Navigation">
        <div className="mc-brand">
          <div className="mc-brand-avatar">
            <AvatarCharacter state={animState} size={34} facing="right" />
          </div>
          <div className="mc-brand-text">
            <h1>OmniCompanion</h1>
            <span>Mission Control</span>
          </div>
        </div>

        <nav className="mc-nav-group">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.label}
              type="button"
              className={`mc-nav-btn ${activeTab === item.label ? 'active' : ''}`}
              onClick={() => setActiveTab(item.label)}
            >
              <span className="mc-nav-icon">{item.icon}</span>
              <span>{item.label}</span>
              {item.label === 'History' && tasks.length > 0 && (
                <span className="mc-nav-badge">{tasks.length}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="mc-sidebar-footer">
          <div className="mc-avatar-mini-status">
            <div className="mc-mini-left">
              <span className={`mc-mini-dot ${isSleeping ? 'sleeping' : ''}`} />
              <div className="mc-mini-info">
                <strong>Doraemon Avatar</strong>
                <span>{isSleeping ? 'Sleeping (Zzz)' : 'Floating Active'}</span>
              </div>
            </div>
            <button
              type="button"
              className="mc-mini-sleep-btn"
              onClick={() => {
                if (isSleeping) window.companionAPI?.wakeAvatar?.()
                handleToggleSleep()
              }}
            >
              {isSleeping ? 'Wake' : 'Sleep'}
            </button>
          </div>

            <div className="mc-mode-toggle-row">
            <span>Execution Mode</span>
            <button
              type="button"
              className={`mc-mode-pill ${executionMode}`}
              onClick={async () => {
                const next = executionMode === 'real' ? 'mock' : 'real'
                setExecutionMode(next)
                if (window.companionAPI?.setExecutionMode) {
                  await window.companionAPI.setExecutionMode(next)
                }
              }}
              title="Toggle Real Windows Execution vs Mock Simulation"
            >
              {executionMode === 'real' ? 'Real Windows' : 'Simulation'}
            </button>
          </div>
        </div>
      </aside>

      {/* ── Main Dashboard Workspace ── */}
      <main className="mc-main">
        {/* Topbar Header */}
        <header className="mc-topbar">
          <div>
            <h2 className="mc-greeting-title">
              {activeTab === 'Mission Control' ? 'Command Studio' : activeTab}
            </h2>
            <p className="mc-greeting-sub">
              {activeTab === 'Mission Control'
                ? 'Local Windows control, screen OCR, typing, and voice automation — no API key required.'
                : NAV_ITEMS.find((n) => n.label === activeTab)?.desc}
            </p>
          </div>

          <div className="mc-topbar-actions">
            <span className="mc-badge live">
              ● Live · {voiceService.isRecognitionSupported() ? 'Voice ready' : 'Windows bridge'}
            </span>
            <button
              type="button"
              className="mc-btn-pill"
              onClick={handleCheckUpdates}
              style={updateInfo && updateInfo.updateAvailable ? {
                background: 'linear-gradient(135deg, #00E676, #00B4D8)',
                color: '#000',
                fontWeight: 700,
                border: 'none',
                boxShadow: '0 0 12px rgba(0, 230, 118, 0.6)'
              } : {}}
              title={updateInfo && updateInfo.updateAvailable ? `Update v${updateInfo.remoteVersion} is available! Click to inspect.` : "Check for software updates"}
            >
              {updateInfo && updateInfo.updateAvailable ? `ℹ️ Update Available (v${updateInfo.remoteVersion})` : `🔄 v${appVersion}`}
            </button>
            <button
              type="button"
              className="mc-btn-pill theme-toggle-btn"
              onClick={handleToggleTheme}
              aria-label={`Switch to ${theme === 'light' ? 'dark' : 'light'} mode`}
              title={`Switch to ${theme === 'light' ? 'Dark' : 'Light'} Mode`}
            >
              {theme === 'light' ? '🌙 Dark' : '☀️ Light'}
            </button>
            <button
              type="button"
              className="mc-btn-pill"
              onClick={() => {
                if (window.companionAPI?.wakeAvatar) {
                  window.companionAPI.wakeAvatar()
                }
              }}
              title="Show Doraemon avatar floating on desktop"
            >
              ✦ Show Avatar
            </button>
            <button
              type="button"
              className="mc-btn-pill"
              onClick={() => window.companionAPI?.minimizeDashboard?.()}
              title="Minimize Dashboard"
            >
              — Minimize
            </button>
            <button
              type="button"
              className="mc-btn-pill"
              onClick={() => window.companionAPI?.closeDashboard?.()}
              title="Hide Dashboard to System Tray"
            >
              ✕ Hide to Tray
            </button>
            <button
              type="button"
              className="mc-btn-pill"
              style={{ borderColor: 'var(--status-danger)', color: 'var(--status-danger)' }}
              onClick={() => window.companionAPI?.quitApp?.()}
              title="Close JM Vertex Companion completely"
            >
              ⏻ Close App
            </button>
          </div>
        </header>

        {/* Dynamic Content Views */}
        <div className="mc-scroll-area">
          {durationAlert && (
            <DurationAlertCard
              alert={durationAlert}
              secondsLeft={durationGraceLeft}
              onContinue={() => handleDurationDecision('continue')}
              onClose={() => handleDurationDecision('close')}
            />
          )}
          {/* ════ SOFTWARE AUTO-UPDATE BANNER ════ */}
          {((updateInfo && updateInfo.updateAvailable) || isUpdateReadyToRestart) && (
            <div
              className="mc-update-banner"
              style={{
                background: 'linear-gradient(90deg, rgba(0, 230, 118, 0.12), rgba(0, 180, 216, 0.12))',
                border: '1px solid rgba(0, 230, 118, 0.65)',
                borderRadius: 10,
                padding: '12px 18px',
                marginBottom: 16,
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: 12,
                boxShadow: '0 4px 20px rgba(0, 230, 118, 0.15)',
              }}
            >
              <div style={{ flex: 1 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <strong style={{ color: '#00E676', fontSize: 14 }}>
                    {isUpdateReadyToRestart
                      ? '🎉 Update Ready to Apply'
                      : `🚀 New Update Available: v${updateInfo?.remoteVersion}`}
                  </strong>
                  <span style={{ fontSize: 11, background: 'rgba(0, 230, 118, 0.2)', color: '#00E676', padding: '1px 6px', borderRadius: 4 }}>
                    Current: v{appVersion}
                  </span>
                </div>
                <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--mc-text-muted)' }}>
                  {isUpdateReadyToRestart
                    ? 'Update downloaded and extracted in background. Restart companion to activate.'
                    : (updateInfo?.releaseNotes || 'Automatic background improvements.')}
                </p>
                {updateStatusMsg && (
                  <div style={{ fontSize: 12, color: updateStatusMsg.includes('failed') || updateStatusMsg.includes('error') ? '#EF4444' : '#00E676', marginTop: 4, fontWeight: 600 }}>
                    {updateStatusMsg}
                  </div>
                )}
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                {isUpdateReadyToRestart ? (
                  <button
                    type="button"
                    onClick={handleRelaunch}
                    style={{
                      background: '#00E676',
                      color: '#000',
                      fontWeight: 700,
                      fontSize: 12,
                      padding: '8px 18px',
                      borderRadius: 6,
                      border: 'none',
                      cursor: 'pointer',
                      boxShadow: '0 2px 10px rgba(0, 230, 118, 0.3)',
                    }}
                  >
                    ⚡ Restart Companion
                  </button>
                ) : isUpdating ? (
                  <span style={{ fontSize: 12, color: '#00E676', fontWeight: 600, padding: '8px 12px' }}>
                    ⏳ Updating silently in background…
                  </span>
                ) : (
                  <button
                    type="button"
                    disabled={isUpdating}
                    onClick={handleApplyUpdate}
                    style={{
                      background: '#00E676',
                      color: '#000',
                      fontWeight: 700,
                      fontSize: 12,
                      padding: '8px 16px',
                      borderRadius: 6,
                      border: 'none',
                      cursor: isUpdating ? 'wait' : 'pointer',
                      boxShadow: '0 2px 10px rgba(0, 230, 118, 0.3)',
                    }}
                  >
                    ⚡ Update Now
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => { setUpdateInfo(null); setIsUpdateReadyToRestart(false); }}
                  style={{ background: 'none', border: 'none', color: '#888', cursor: 'pointer', fontSize: 18, padding: '0 4px' }}
                  title="Dismiss update banner"
                >
                  ✕
                </button>
              </div>
            </div>
          )}
          {(notice || voiceError) && (
            <div className="chat-notice" role="status" style={{ margin: 0 }}>
              <span>ℹ</span> {voiceError || notice}
              <button onClick={() => { setNotice(''); setVoiceError(null) }} aria-label="Dismiss">×</button>
            </div>
          )}

          {/* ════ TAB 1: MISSION CONTROL ════ */}
          {activeTab === 'Mission Control' && (
            <div className="page-transition-wrap">
              {/* Primary Focal Command Studio Hero */}
              <section className="mc-composer-section" aria-label="Command Studio">
                <div className="mc-composer-headline">
                  <h3>Run a Windows command or multi-step workflow</h3>
                  <span>Works offline for apps, typing, OCR, UI clicking &amp; math</span>
                </div>
                <div className="mc-composer-box">
                  <textarea
                    ref={messageInputRef}
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault()
                        sendMessage()
                      }
                    }}
                    placeholder='Try "open notepad and type hello team", "do 12*30", "read screen", or "startup apps and top apps"…'
                    rows={1}
                    className="mc-composer-input"
                  />
                  <button
                    type="button"
                    className={`mc-mic-btn ${isVoiceRecording ? 'recording' : ''}`}
                    onClick={handleToggleVoice}
                    title={isVoiceRecording ? 'Stop Recording' : 'Start Voice Input'}
                  >
                    {isVoiceRecording ? '⏹' : '🎤'}
                  </button>
                  <button
                    type="button"
                    className="mc-send-btn"
                    onClick={sendMessage}
                    disabled={!message.trim()}
                    title="Run Command"
                  >
                    ↑
                  </button>
                </div>

                <div className="mc-chips-row">
                  <span className="mc-chip-label">Common tasks:</span>
                  {[
                    ['📝', 'Open Notepad and type hello team'],
                    ['🎵', 'Play Believer on Spotify'],
                    ['👁️', "What's on my screen"],
                    ['🚀', 'Startup apps and top apps'],
                    ['🔢', 'Calculate 12 * 30'],
                    ['📁', 'Open File Explorer'],
                  ].map(([icon, label]) => (
                    <button
                      key={label}
                      type="button"
                      className="mc-chip-btn"
                      onClick={() => handleLaunchApp(label)}
                    >
                      <span>{icon}</span>
                      <span>{label}</span>
                    </button>
                  ))}
                </div>

                {/* Companion & Windows Quick Controls */}
                <div className="mc-chips-row" style={{ paddingTop: 4, borderTop: '1px solid var(--glass-border)' }}>
                  <span className="mc-chip-label">System &amp; App:</span>
                  <button
                    type="button"
                    className="mc-chip-btn"
                    onClick={() => {
                      if (isSleeping) window.companionAPI?.wakeAvatar?.()
                      handleToggleSleep()
                    }}
                  >
                    <span>{isSleeping ? '☀️' : '🌙'}</span>
                    <span>{isSleeping ? 'Wake Avatar' : 'Sleep Avatar'}</span>
                  </button>
                  <button
                    type="button"
                    className="mc-chip-btn"
                    onClick={() => window.companionAPI?.powerAction?.('lock')}
                  >
                    <span>🔒</span>
                    <span>Lock PC</span>
                  </button>
                  <button
                    type="button"
                    className="mc-chip-btn"
                    onClick={() => setPendingPowerAction('sleep')}
                  >
                    <span>💤</span>
                    <span>Sleep PC</span>
                  </button>
                  <button
                    type="button"
                    className="mc-chip-btn"
                    onClick={() => setPendingPowerAction('restart')}
                  >
                    <span>🔄</span>
                    <span>Restart PC</span>
                  </button>
                  <button
                    type="button"
                    className="mc-chip-btn"
                    onClick={() => setPendingPowerAction('shutdown')}
                  >
                    <span>⏻</span>
                    <span>Shut Down PC</span>
                  </button>
                  <button
                    type="button"
                    className="mc-chip-btn"
                    onClick={() => window.companionAPI?.relaunchApp?.()}
                  >
                    <span>⚡</span>
                    <span>Restart App</span>
                  </button>
                  <button
                    type="button"
                    className="mc-chip-btn"
                    onClick={() => window.companionAPI?.quitApp?.()}
                  >
                    <span>✕</span>
                    <span>Close App</span>
                  </button>
                </div>

                {pendingPowerAction && (
                  <div
                    role="alertdialog"
                    aria-label="Confirm power action"
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 12,
                      padding: '10px 14px',
                      borderRadius: 10,
                      background: 'var(--status-warning-soft)',
                      border: '1px solid var(--status-warning)',
                      fontSize: 12,
                    }}
                  >
                    <strong>
                      Confirm {pendingPowerAction === 'sleep' ? 'Sleep PC' : pendingPowerAction === 'restart' ? 'Restart PC' : 'Shut Down PC'}?
                    </strong>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button
                        type="button"
                        className="mc-btn-pill"
                        style={{ background: 'var(--status-danger)', color: '#fff', border: 'none' }}
                        onClick={async () => {
                          const act = pendingPowerAction
                          setPendingPowerAction(null)
                          const res = await window.companionAPI?.powerAction?.(act)
                          if (res?.message) setNotice(res.message)
                        }}
                      >
                        Yes, proceed
                      </button>
                      <button
                        type="button"
                        className="mc-btn-pill"
                        onClick={() => setPendingPowerAction(null)}
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </section>

              {/* Top 3-Panel Status Strip */}
              <div className="mc-cards-grid">
                {/* 1. Doraemon Avatar Representation */}
                <div className="mc-card">
                  <div className="mc-card-header">
                    <span className="mc-card-title">Doraemon Companion</span>
                    <span className="mc-card-tag">{isSleeping ? 'Asleep' : 'Active'}</span>
                  </div>
                  <div className="mc-avatar-card-body">
                    <div className="mc-avatar-stage-preview">
                      <AvatarCharacter state={animState} size={84} facing={facing} />
                    </div>
                    <div className="mc-avatar-details">
                      <span className="mc-avatar-state-badge">{currentAvatarState}</span>
                      <span className="mc-avatar-meta">Facing {facing}</span>
                      <span className="mc-avatar-meta">{isInTransit ? 'Moving across desktop' : 'Stationary'}</span>
                      <span className="mc-avatar-meta" style={{ fontSize: 11, color: 'var(--status-success)', fontWeight: 600 }}>
                        Floating overlay window
                      </span>
                    </div>
                  </div>
                </div>

                {/* 2. Voice Interaction Indicator */}
                <div className="mc-card">
                  <div className="mc-card-header">
                    <span className="mc-card-title">Voice Input</span>
                    <span className={`mc-card-tag ${isVoiceRecording ? 'live' : ''}`}>
                      {isVoiceRecording ? 'Listening' : 'Idle'}
                    </span>
                  </div>
                  <div className="mc-voice-body">
                    <div className="mc-mic-level-row">
                      <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--mc-text-muted)' }}>Mic level</span>
                      <div className="mc-level-track">
                        <div className="mc-level-bar" style={{ width: `${Math.min(100, Math.max(0, audioLevel))}%` }} />
                      </div>
                      <span className="mc-level-value" style={{ fontVariantNumeric: 'tabular-nums' }}>{audioLevel}%</span>
                    </div>
                    <div className="mc-voice-transcript-preview">
                      {voiceTranscript ? (
                        <strong>"{voiceTranscript}"</strong>
                      ) : (
                        <span>Spoken words appear here when listening.</span>
                      )}
                    </div>
                    <div style={{ display: 'flex', gap: 6, marginTop: 'auto' }}>
                      <button
                        type="button"
                        className="mc-btn-pill"
                        style={{ flex: 1, justifyContent: 'center' }}
                        onClick={handleToggleVoice}
                      >
                        {isVoiceRecording ? '⏹ Stop Mic' : '🎤 Push to Talk'}
                      </button>
                      <button
                        type="button"
                        className="mc-btn-pill"
                        style={{ fontSize: 11 }}
                        onClick={() => {
                          if (window.companionAPI?.triggerVoiceTyping) {
                            window.companionAPI.triggerVoiceTyping()
                            setNotice('🎤 Windows Voice Typing active (Win+H).')
                          }
                        }}
                        title="Trigger Windows Voice Typing via software"
                      >
                        Win+H
                      </button>
                    </div>
                  </div>
                </div>

                {/* 3. Automation Engine & Privacy */}
                <div className="mc-card">
                  <div className="mc-card-header">
                    <span className="mc-card-title">Automation Engine</span>
                    <span className="mc-card-tag" style={{ background: 'var(--mc-accent-green-soft)', color: 'var(--mc-accent-green)' }}>
                      Local Ready
                    </span>
                  </div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 9, fontSize: 12 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ color: 'var(--mc-text-muted)' }}>Cost / API Key:</span>
                      <strong>Free · No key required</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ color: 'var(--mc-text-muted)' }}>Screen Vision:</span>
                      <strong>Windows UIA + WinRT OCR</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ color: 'var(--mc-text-muted)' }}>Safety Guard:</span>
                      <strong>Secret redaction + Confirm</strong>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ color: 'var(--mc-text-muted)' }}>Mode:</span>
                      <strong style={{ color: executionMode === 'real' ? 'var(--mc-accent-green)' : 'var(--mc-accent-amber)' }}>
                        {executionMode === 'real' ? 'Real Windows' : 'Simulation'}
                      </strong>
                    </div>
                  </div>
                </div>
              </div>

              {/* Task Execution Pipeline */}
              <section className="mc-pipeline-section">
                <div className="mc-pipeline-header">
                  <h2>Execution Progress</h2>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: 'var(--mc-accent-blue)', fontVariantNumeric: 'tabular-nums' }}>
                      {liveProgress ? `${liveProgress.percent}%` : 'Ready'}
                    </span>
                    {launchState === 'launching' && (
                      <button
                        type="button"
                        style={{ background: 'var(--mc-accent-red)', color: '#fff', border: 'none', borderRadius: 6, padding: '3px 8px', fontSize: 11, fontWeight: 600, cursor: 'pointer' }}
                        onClick={cancelActiveTask}
                      >
                        ⏹ Cancel Task
                      </button>
                    )}
                  </div>
                </div>

                <div className="mc-pipeline-stages">
                  <div className="mc-pipeline-track">
                    <div
                      className="mc-pipeline-track-fill"
                      style={{ width: `${liveProgress ? liveProgress.percent : 0}%` }}
                    />
                  </div>

                  {/* 5 Distinct Stages */}
                  {[
                    { id: 'request_received', label: 'Listening' },
                    { id: 'understanding', label: 'Transcribing' },
                    { id: 'validating', label: 'Understanding' },
                    { id: 'launch_attempted', label: 'Executing' },
                    { id: 'launch_verified', label: 'Verified' },
                  ].map((stageDef, idx) => {
                    const st = liveProgress?.stages.find((s) => s.id === stageDef.id)
                    const status = st?.status || 'pending'
                    return (
                      <div key={stageDef.id} className={`mc-pipeline-node ${status}`}>
                        <div className="mc-node-dot">
                          {status === 'completed' ? '✓' : status === 'failed' ? '✕' : idx + 1}
                        </div>
                        <span className="mc-node-label">{stageDef.label}</span>
                      </div>
                    )
                  })}
                </div>

                {liveProgress && (
                  <div className="mc-pipeline-details">
                    <span>
                      {liveProgress.stages.find((s) => s.id === liveProgress.currentStageId)?.detail || 'Working…'}
                    </span>
                    <span style={{ color: 'var(--mc-text-subtle)', fontVariantNumeric: 'tabular-nums' }}>
                      #{liveProgress.taskId.slice(-4)}
                    </span>
                  </div>
                )}
              </section>

              {/* Split lower grid: Current Task & Recent Activities */}
              <div className="mc-split-section">
                {/* Current Task */}
                <div className="mc-current-task-card">
                  <div className="mc-card-header">
                    <span className="mc-card-title">📌 Current Task</span>
                    {liveProgress && (
                      <span className="mc-card-tag" style={{ background: 'var(--mc-accent-blue-soft)', color: 'var(--mc-accent-blue)' }}>
                        In Progress
                      </span>
                    )}
                  </div>
                  {currentLaunchResult ? (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      <LaunchBanner result={currentLaunchResult} onCancel={cancelActiveTask} />
                      {currentLaunchResult.targetInfo && (
                        <div style={{ fontSize: 11, color: 'var(--mc-text-muted)', background: 'var(--mc-bg)', padding: '8px 10px', borderRadius: 8 }}>
                          <strong>Target Location:</strong> X: {currentLaunchResult.targetInfo.destination.x}, Y: {currentLaunchResult.targetInfo.destination.y} ({currentLaunchResult.targetInfo.destinationType})
                        </div>
                      )}
                    </div>
                  ) : (
                    <p style={{ fontSize: 12, color: 'var(--mc-text-muted)', margin: 'auto 0' }}>
                      No active task running. Speak or type an application name above.
                    </p>
                  )}
                </div>

                {/* Recent Activities */}
                <div className="mc-recent-activities-card">
                  <div className="mc-card-header">
                    <span className="mc-card-title">🕒 Recent Activities</span>
                    <button
                      type="button"
                      style={{ background: 'none', border: 'none', color: 'var(--mc-accent-blue)', fontSize: 11, fontWeight: 700, cursor: 'pointer' }}
                      onClick={() => setActiveTab('History')}
                    >
                      View All History →
                    </button>
                  </div>
                  {tasks.length === 0 ? (
                    <p style={{ fontSize: 12, color: 'var(--mc-text-muted)', margin: 'auto 0' }}>
                      No recent activities recorded yet.
                    </p>
                  ) : (
                    <div className="mc-recent-list">
                      {tasks.slice(-3).reverse().map((t) => (
                        <div key={t.id} className="mc-recent-item">
                          <div>
                            <strong style={{ fontSize: 12, color: 'var(--mc-text-main)' }}>{t.title}</strong>
                            <div style={{ fontSize: 10, color: 'var(--mc-text-subtle)' }}>{t.time}</div>
                          </div>
                          <span
                            style={{
                              fontSize: 10,
                              fontWeight: 700,
                              padding: '2px 8px',
                              borderRadius: 6,
                              background: t.status === 'Completed' ? 'var(--mc-accent-green-soft)' : 'var(--mc-accent-red-soft)',
                              color: t.status === 'Completed' ? 'var(--mc-accent-green)' : 'var(--mc-accent-red)',
                            }}
                          >
                            {t.status}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* ════ TAB 2: APPS & LAUNCH ════ */}
              {activeTab === 'Apps & Launch' && (
            <div className="page-transition-wrap" style={{ gap: 16 }}>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 14 }}>
                {ALLOWLISTED_APPS_INFO.map((app) => (
                  <div
                    key={app.id}
                    className="mc-card"
                    style={{ gap: 12 }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <span style={{ fontSize: 28 }}>{app.icon}</span>
                      <div>
                        <strong style={{ fontSize: 14, color: 'var(--mc-text-main)' }}>{app.name}</strong>
                        <div style={{ fontSize: 10, color: 'var(--mc-text-muted)' }}>{app.exe}</div>
                      </div>
                    </div>
                    <p style={{ fontSize: 12, color: 'var(--mc-text-muted)', margin: 0, flex: 1 }}>
                      {app.desc}
                    </p>
                    <button
                      type="button"
                      className="mc-btn-pill"
                      style={{ justifyContent: 'center', background: 'var(--mc-peach-deep)', fontWeight: 700 }}
                      onClick={() => handleLaunchApp(`Open ${app.name}`)}
                    >
                      🚀 Launch &amp; Send Doraemon
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* ════ TAB 3: VOICE SETTINGS & TESTING LAB ════ */}
          {activeTab === 'Voice Settings' && (
            <div className="voice-lab-card page-transition-wrap" style={{ maxWidth: 'none', margin: 0, gap: 0 }}>
              <div className="voice-lab-header">
                <span style={{ fontSize: 18 }}>🎙️</span>
                <strong>Voice &amp; Audio Testing Lab</strong>
                <span className="voice-test-badge live">READY</span>
              </div>
              <p className="voice-lab-subtitle">
                Diagnostic testing suite for microphone hardware, speech recognition, spoken responses, and automated voice tasks.
              </p>

              <div className="voice-lab-grid">
                {/* 1. Microphone Hardware Test */}
                <div className="voice-test-section">
                  <div className="voice-test-row">
                    <div>
                      <div className="voice-test-title">1. Microphone Hardware &amp; Audio Meter</div>
                      <div className="voice-test-desc">Real-time volume metering via Web Audio API AnalyserNode</div>
                    </div>
                    <button
                      type="button"
                      className={`voice-test-btn ${isTestingMic ? 'danger' : 'primary'}`}
                      onClick={toggleMicTest}
                    >
                      {isTestingMic ? '⏹ Stop Mic Test' : '🎙️ Test Microphone'}
                    </button>
                  </div>

                  <div className="voice-meter-container">
                    <div className="voice-meter-bar">
                      <div
                        className="voice-meter-fill"
                        style={{ width: `${Math.min(100, Math.max(0, isTestingMic ? micTestLevel : 0))}%` }}
                      />
                    </div>
                    <div className="voice-meter-labels">
                      <span>0 dB (Silence)</span>
                      <span style={{ fontWeight: 600, color: isTestingMic && micTestLevel > 15 ? '#0284c7' : '#64748b' }}>
                        Level: {isTestingMic ? `${micTestLevel}%` : 'Idle'}
                      </span>
                      <span>Peak (100%)</span>
                    </div>
                  </div>

                  {micTestMsg && (
                    <div className="voice-test-msg" role="status">
                      {micTestMsg}
                    </div>
                  )}
                </div>

                {/* 2. Speech-to-Text Recognition Test */}
                <div className="voice-test-section">
                  <div className="voice-test-row">
                    <div>
                      <div className="voice-test-title">2. Speech Recognition (STT)</div>
                      <div className="voice-test-desc">
                        Engine: {voiceService.isRecognitionSupported() ? 'Web Speech Recognition (Active)' : 'Automated Windows Voice Bridge'}
                      </div>
                    </div>
                    <button
                      type="button"
                      className={`voice-test-btn ${isTestingSpeech ? 'danger' : 'primary'}`}
                      onClick={toggleSpeechTest}
                    >
                      {isTestingSpeech ? '⏹ Stop Listening' : '🗣️ Test Speech Recognition'}
                    </button>
                  </div>

                  <div className="voice-transcript-box">
                    {speechTestTranscript ? (
                      `"${speechTestTranscript}"`
                    ) : (
                      <span style={{ color: '#94a3b8' }}>Live speech transcript will appear here when speaking...</span>
                    )}
                  </div>
                </div>

                {/* 3. Spoken TTS Test */}
                <div className="voice-test-section">
                  <div className="voice-test-row">
                    <div>
                      <div className="voice-test-title">3. Spoken Voice Output (TTS)</div>
                      <div className="voice-test-desc">Audible companion speech via Web SpeechSynthesis</div>
                    </div>
                    <button
                      type="button"
                      className="voice-test-btn secondary"
                      onClick={handleTestTTS}
                      disabled={isTestingTTS}
                    >
                      {isTestingTTS ? '🔊 Speaking...' : '🔊 Test Doraemon Voice'}
                    </button>
                  </div>
                </div>

                {/* 4. Windows Voice Typing Engine */}
                <div className="voice-test-section">
                  <div className="voice-test-row">
                    <div>
                      <div className="voice-test-title">4. Native Windows Voice Typing Engine</div>
                      <div className="voice-test-desc">Software-automated dictation bridge (zero keyboard actions required)</div>
                    </div>
                    <button
                      type="button"
                      className="voice-test-btn secondary"
                      onClick={() => {
                        if (window.companionAPI?.triggerVoiceTyping) {
                          window.companionAPI.triggerVoiceTyping()
                          setNotice('🎤 Windows Voice Typing active.')
                        } else {
                          setNotice('Available in Electron desktop mode.')
                        }
                      }}
                    >
                      🎙️ Trigger Voice Engine
                    </button>
                  </div>
                </div>

                {/* 5. End-to-End Voice Simulator */}
                <div className="voice-test-section">
                  <div>
                    <div className="voice-test-title">5. Voice Command Simulator (Full Workflow)</div>
                    <div className="voice-test-desc">
                      Simulate voice waveform, streaming transcript, Doraemon flight, and Windows app launch:
                    </div>
                  </div>
                  <div className="voice-simulator-chips">
                    {(['Open Notepad', 'Open Calculator', 'Open Chrome', 'Open File Explorer', 'Open VS Code'] as const).map((simCmd) => (
                      <button
                        key={simCmd}
                        type="button"
                        className="voice-sim-chip"
                        onClick={() => {
                          setActiveTab('Mission Control')
                          handleSimulatedVoiceTest(simCmd)
                        }}
                      >
                        🎙️ "{simCmd}"
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* ════ TAB 4: HISTORY ════ */}
          {activeTab === 'History' && (
            <div className="page-transition-wrap" style={{ gap: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                <span style={{ fontSize: 13, fontWeight: 700, color: 'var(--mc-text-main)' }}>
                  Total Tasks Executed: {tasks.length}
                </span>
                {tasks.length > 0 && (
                  <button
                    type="button"
                    style={{ background: 'none', border: 'none', color: 'var(--mc-accent-red)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                    onClick={() => setTasks([])}
                  >
                    Clear History
                  </button>
                )}
              </div>

              {tasks.length === 0 ? (
                <div className="mc-card" style={{ textAlign: 'center', padding: '40px 20px' }}>
                  <p style={{ fontSize: 13, color: 'var(--mc-text-muted)', margin: 0 }}>
                    No tasks executed yet. Try launching an application from Mission Control.
                  </p>
                </div>
              ) : (
                tasks.slice().reverse().map((t) => (
                  <div key={t.id} className="mc-card" style={{ gap: 8 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <strong style={{ fontSize: 14, color: 'var(--mc-text-main)' }}>{t.title}</strong>
                      <span
                        style={{
                          fontSize: 11,
                          fontWeight: 700,
                          padding: '2px 8px',
                          borderRadius: 6,
                          background: t.status === 'Completed' ? 'var(--mc-accent-green-soft)' : 'var(--mc-accent-red-soft)',
                          color: t.status === 'Completed' ? 'var(--mc-accent-green)' : 'var(--mc-accent-red)',
                        }}
                      >
                        {t.status}
                      </span>
                    </div>
                    {t.launchResult && (
                      <LaunchBanner result={t.launchResult} />
                    )}
                    <div style={{ fontSize: 11, color: 'var(--mc-text-subtle)' }}>{t.time}</div>
                  </div>
                ))
              )}
            </div>
          )}

          {/* ════ TAB 5: AVATAR SETTINGS ════ */}
          {activeTab === 'Avatar Settings' && (
            <div className="page-transition-wrap" style={{ gap: 14 }}>
              <div className="mc-card" style={{ gap: 12 }}>
                <strong style={{ fontSize: 14 }}>Doraemon Physical Avatar Controls</strong>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <strong style={{ fontSize: 12 }}>Desktop Avatar Visibility</strong>
                    <div style={{ fontSize: 11, color: 'var(--mc-text-muted)' }}>
                      Keep Doraemon floating on top of all desktop windows
                    </div>
                  </div>
                  <button
                    type="button"
                    className="mc-btn-pill"
                    onClick={() => {
                      const next = !isSleeping
                      setIsSleeping(next)
                      if (window.companionAPI) {
                        if (next) window.companionAPI.sleepAvatar()
                        else window.companionAPI.wakeAvatar()
                        window.companionAPI.sendSyncState({ isSleeping: next })
                      }
                    }}
                  >
                    {isSleeping ? 'Wake Avatar' : 'Put to Sleep'}
                  </button>
                </div>

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', paddingTop: 8, borderTop: '1px solid var(--mc-border-light)' }}>
                  <div>
                    <strong style={{ fontSize: 12 }}>Reset Home Position</strong>
                    <div style={{ fontSize: 11, color: 'var(--mc-text-muted)' }}>
                      Move Doraemon back to bottom-right resting location
                    </div>
                  </div>
                  <button
                    type="button"
                    className="mc-btn-pill"
                    onClick={() => {
                      if (window.companionAPI?.returnHome) window.companionAPI.returnHome()
                    }}
                  >
                    Return Home
                  </button>
                </div>
              </div>

              <div className="mc-card" style={{ gap: 10 }}>
                <strong style={{ fontSize: 14 }}>Companion FAQ &amp; Guidelines</strong>
                <div style={{ fontSize: 12, color: 'var(--mc-text-muted)', lineHeight: 1.5 }}>
                  <p><strong>Q: What can Doraemon do?</strong><br />
                  Doraemon recognizes your voice and typed commands to physically walk to desktop shortcuts and open allowed Windows applications.</p>
                  <p><strong>Q: How do I click him?</strong><br />
                  Single-clicking Doraemon on your Windows desktop opens the interactive floating chatbox right beside him without closing any windows.</p>
                </div>
              </div>
            </div>
          )}

                    {/* ════ TAB 6: GENERAL SETTINGS ════ */}
          {activeTab === 'General Settings' && (
            <div className="page-transition-wrap" style={{ gap: 14 }}>
              <div className="mc-card" style={{ gap: 12 }}>
                <strong style={{ fontSize: 14 }}>Appearance &amp; Theme</strong>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
                  <div>
                    <strong style={{ fontSize: 12 }}>Interface Theme</strong>
                    <div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>
                      Switch between warm cream glassmorphism (Light) and deep graphite ambient glow (Dark)
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button
                      type="button"
                      className="mc-btn-pill"
                      onClick={() => {
                        setTheme('light')
                        window.companionAPI?.sendSyncState?.({ theme: 'light' })
                      }}
                      style={theme === 'light' ? {
                        background: 'var(--accent-primary-soft)',
                        borderColor: 'var(--accent-primary)',
                      } : {}}
                    >
                      ☀️ Light
                    </button>
                    <button
                      type="button"
                      className="mc-btn-pill theme-toggle-btn"
                      onClick={() => {
                        setTheme('dark')
                        window.companionAPI?.sendSyncState?.({ theme: 'dark' })
                      }}
                      style={theme === 'dark' ? {
                        background: 'var(--accent-secondary-soft)',
                        borderColor: 'var(--accent-secondary)',
                      } : {}}
                    >
                      🌙 Dark
                    </button>
                  </div>
                </div>
              </div>

              <div className="mc-card" style={{ gap: 12 }}>
                <strong style={{ fontSize: 14 }}>System &amp; Application Information</strong>
                <div style={{ fontSize: 12, color: 'var(--mc-text-muted)', display: 'flex', flexDirection: 'column', gap: 6 }}>
                  <div><strong>Application:</strong> JM Vertex AI Desktop Companion</div>
                  <div><strong>Installed Version:</strong> v{appVersion} (Smart Auto-Update Enabled)</div>
                  <div><strong>Architecture:</strong> Electron Multi-Window (Mission Control + Transparent Overlay)</div>
                  <div><strong>Windows Automation:</strong> ShellExecute + Allowlist Security Enforcement</div>
                </div>
              </div>

              <div className="mc-card" style={{ gap: 12 }}>
                <strong style={{ fontSize: 14 }}>Software Update &amp; Maintenance</strong>
                <p style={{ fontSize: 12, color: 'var(--mc-text-muted)', margin: 0, lineHeight: 1.5 }}>
                  {updateInfo && updateInfo.updateAvailable
                    ? `ℹ️ Update v${updateInfo.remoteVersion} is available! (Current: v${appVersion}). ${updateInfo.releaseNotes}`
                    : `You are running version v${appVersion}. Updates are checked automatically on startup and apply silently in the background with zero administrator prompts.`}
                </p>
                {updateStatusMsg && (
                  <div style={{ fontSize: 12, color: updateStatusMsg.includes('failed') || updateStatusMsg.includes('error') ? '#EF4444' : '#00E676', fontWeight: 600 }}>
                    {updateStatusMsg}
                  </div>
                )}
                <div style={{ display: 'flex', gap: 10, marginTop: 4 }}>
                  {isUpdateReadyToRestart ? (
                    <button
                      type="button"
                      className="mc-btn-pill"
                      onClick={handleRelaunch}
                      style={{ background: '#00E676', color: '#000', fontWeight: 700 }}
                    >
                      ⚡ Restart Companion
                    </button>
                  ) : updateInfo && updateInfo.updateAvailable ? (
                    <>
                      <button
                        type="button"
                        className="mc-btn-pill"
                        disabled={isUpdating}
                        onClick={handleApplyUpdate}
                        style={{ background: '#00E676', color: '#000', fontWeight: 700 }}
                      >
                        {isUpdating ? '⏳ Updating in Background…' : `⚡ Update Now (v${updateInfo.remoteVersion})`}
                      </button>
                      <button
                        type="button"
                        className="mc-btn-pill"
                        onClick={handleCheckUpdates}
                        disabled={isUpdating}
                      >
                        🔄 Re-check
                      </button>
                    </>
                  ) : (
                    <button
                      type="button"
                      className="mc-btn-pill"
                      onClick={handleCheckUpdates}
                      disabled={isUpdating}
                      style={{ background: '#00E676', color: '#000', fontWeight: 700 }}
                    >
                      {isUpdating ? '⏳ Checking…' : '🔄 Check for Updates Now'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  )
}