/**
 * Doraemon TTS Service
 * ====================
 * Provides an expressive, low-latency spoken voice for the Doraemon companion avatar.
 *
 * Primary Engine:
 * - Local Neural TTS via FastAPI backend (`POST http://127.0.0.1:8000/tts`),
 *   powered by Kokoro-ONNX v1.0 with a custom blended character voice style
 *   vector (warm, youthful, playful, non-generic character timbre).
 *
 * Fallback Engine:
 * - Web Speech API (`window.speechSynthesis`), used ONLY if the local neural
 *   TTS backend is unavailable or unreachable.
 *
 * Synchronizes `onSpeakingChange` listeners with actual audio playback so
 * Doraemon's speaking animation matches real speech output.
 */

export type DoraemonEmotion =
  | 'greeting'
  | 'excited'
  | 'working'
  | 'success'
  | 'error'
  | 'thinking'
  | 'neutral'
  | 'concern';

interface EmotionProfile {
  rate: number;
  pitch: number;
  volume: number;
}

// Fallback Web Speech API profiles (used only when neural backend is unreachable)
const EMOTION_PROFILES: Record<DoraemonEmotion, EmotionProfile> = {
  greeting:  { rate: 1.04, pitch: 1.25, volume: 1.0 },
  excited:   { rate: 1.12, pitch: 1.32, volume: 1.0 },
  working:   { rate: 1.06, pitch: 1.20, volume: 0.95 },
  success:   { rate: 1.08, pitch: 1.28, volume: 1.0 },
  error:     { rate: 0.95, pitch: 1.14, volume: 0.92 },
  thinking:  { rate: 0.98, pitch: 1.18, volume: 0.92 },
  concern:   { rate: 0.94, pitch: 1.15, volume: 0.90 },
  neutral:   { rate: 1.03, pitch: 1.22, volume: 0.96 },
};

const PREFERRED_VOICE_NAMES: string[] = [
  'Microsoft Zira',
  'Microsoft Eva',
  'Google UK English Female',
  'Google US English Female',
  'Samantha',
  'Karen',
];

const TTS_ENDPOINT = 'http://127.0.0.1:8000/tts';

// Doraemon's character phrases keyed by emotion
export const DORAEMON_PHRASES: Record<DoraemonEmotion, string[]> = {
  greeting: [
    "Hey there! I'm Doraemon, your desktop companion! What shall we do today?",
    "Hello! I'm here and ready to help! What would you like to do?",
    "Hi! Doraemon is online! Let's get things rolling today!",
    "Good to see you! I'm all set and ready. What's on your mind?",
  ],
  excited: [
    "Oh, how exciting! Let me take care of that right away!",
    "Wow! That's a great idea! On it!",
    "Ooh, I love this! Let's go!",
    "Yay! This is going to be fun!",
  ],
  working: [
    "Okay! Give me just a moment. I'll take care of it!",
    "On it! Just a second!",
    "Sure thing! I'm on my way!",
    "Roger that! Heading over now!",
    "Leave it to me! Just watch!",
  ],
  success: [
    "Yay! We did it! All done!",
    "Ta-da! Mission complete!",
    "Perfect! That worked out great!",
    "Done! Wasn't that fast?",
    "All finished! Is there anything else?",
  ],
  error: [
    "Oops! Something didn't quite work. Let's try again!",
    "Hmm, that didn't go as planned. No worries though, we'll figure it out!",
    "Oh dear, I ran into a little problem. Want me to try again?",
    "That was tricky! I'm sorry about that. Let me know how I can help!",
  ],
  thinking: [
    "Let me think about that for a moment...",
    "Hmm, good question. Give me just a second!",
    "Processing... I'm working on it!",
  ],
  concern: [
    "I want to make sure I do this right for you.",
    "Let me be careful here. I want to get this perfect.",
    "Hmm, I'm not entirely sure about this one. Let me check.",
  ],
  neutral: [
    "Sure thing!",
    "Of course!",
    "Got it!",
    "Understood!",
    "No problem!",
  ],
};

class DoraemonTTSService {
  private selectedVoice: SpeechSynthesisVoice | null = null;
  private voiceLoadAttempts = 0;
  private isSpeaking = false;
  private isLoading = false;
  private isTTSEnabled = true;
  private activeAudio: HTMLAudioElement | null = null;
  private activeAudioUrl: string | null = null;
  private activeAbortController: AbortController | null = null;
  private activeRequestId = 0;
  private lastEngine: 'kokoro-onnx' | 'web-speech-fallback' | null = null;
  private speakingListeners = new Set<(speaking: boolean) => void>();

  private setSpeaking(speaking: boolean): void {
    if (this.isSpeaking === speaking) return;
    this.isSpeaking = speaking;
    this.speakingListeners.forEach((cb) => {
      try {
        cb(speaking);
      } catch {
        // ignore listener errors
      }
    });
  }

  /** Subscribe to live speech playback state changes. Returns an unsubscribe function. */
  public onSpeakingChange(cb: (speaking: boolean) => void): () => void {
    this.speakingListeners.add(cb);
    return () => {
      this.speakingListeners.delete(cb);
    };
  }

  constructor() {
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      this.loadVoices();
      window.speechSynthesis.onvoiceschanged = () => {
        this.loadVoices();
      };
    }
  }

  // ── Fallback Voice Selection ──────────────────────────────────────────────

  private loadVoices(): void {
    const voices = window.speechSynthesis?.getVoices() ?? [];
    if (voices.length === 0) {
      if (this.voiceLoadAttempts < 5) {
        this.voiceLoadAttempts++;
        setTimeout(() => this.loadVoices(), 300);
      }
      return;
    }
    this.selectedVoice = this.pickBestVoice(voices);
  }

  private pickBestVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
    for (const name of PREFERRED_VOICE_NAMES) {
      const match = voices.find((v) => v.name === name);
      if (match) return match;
    }
    const anyEnglish = voices.find((v) => v.lang.startsWith('en'));
    return anyEnglish ?? null;
  }

  // ── Core Speak API ────────────────────────────────────────────────────────

  /**
   * Speaks text using the local Kokoro-ONNX neural TTS backend, falling back
   * to Web Speech API only if the backend is unavailable.
   */
  public speak(
    text: string,
    emotion: DoraemonEmotion = 'neutral',
    onEnd?: () => void
  ): void {
    if (!this.isTTSEnabled) {
      onEnd?.();
      return;
    }

    const cleanText = this.sanitizeForSpeech(text);
    if (!cleanText) {
      onEnd?.();
      return;
    }

    // Cancel any in-progress request or audio playback
    this.cancel();

    const requestId = ++this.activeRequestId;
    void this.speakViaNeuralBackend(cleanText, emotion, requestId, onEnd);
  }

  private async speakViaNeuralBackend(
    cleanText: string,
    emotion: DoraemonEmotion,
    requestId: number,
    onEnd?: () => void
  ): Promise<void> {
    const controller = new AbortController();
    this.activeAbortController = controller;
    this.isLoading = true;

    try {
      const resp = await fetch(TTS_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: cleanText, emotion }),
        signal: controller.signal,
      });

      if (requestId !== this.activeRequestId) {
        return;
      }

      if (!resp.ok) {
        throw new Error(`Neural TTS HTTP ${resp.status}`);
      }

      const wavBlob = await resp.blob();
      if (requestId !== this.activeRequestId) {
        return;
      }

      this.isLoading = false;
      this.activeAbortController = null;
      this.lastEngine = 'kokoro-onnx';

      await this.playWavBlob(wavBlob, requestId, onEnd);
    } catch (err: unknown) {
      this.isLoading = false;
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      if (requestId !== this.activeRequestId) {
        return;
      }
      console.warn('[DoraemonTTS] Neural TTS unavailable, using Web Speech fallback:', err);
      this.speakFallbackWebSpeech(cleanText, emotion, onEnd);
    }
  }

  private async playWavBlob(
    wavBlob: Blob,
    requestId: number,
    onEnd?: () => void
  ): Promise<void> {
    if (typeof window === 'undefined' || typeof Audio === 'undefined') {
      onEnd?.();
      return;
    }

    const url = URL.createObjectURL(wavBlob);
    const audio = new Audio(url);
    this.activeAudio = audio;
    this.activeAudioUrl = url;

    const cleanup = () => {
      if (this.activeAudio === audio) {
        this.activeAudio = null;
      }
      if (this.activeAudioUrl === url) {
        URL.revokeObjectURL(url);
        this.activeAudioUrl = null;
      } else {
        URL.revokeObjectURL(url);
      }
      this.setSpeaking(false);
    };

    audio.onplay = () => {
      if (requestId === this.activeRequestId) {
        this.setSpeaking(true);
      }
    };

    audio.onended = () => {
      cleanup();
      onEnd?.();
    };

    audio.onerror = () => {
      cleanup();
      onEnd?.();
    };

    try {
      this.setSpeaking(true);
      await audio.play();
    } catch (playErr) {
      console.warn('[DoraemonTTS] Audio playback failed:', playErr);
      cleanup();
      onEnd?.();
    }
  }

  private speakFallbackWebSpeech(
    cleanText: string,
    emotion: DoraemonEmotion,
    onEnd?: () => void
  ): void {
    if (typeof window === 'undefined' || !window.speechSynthesis) {
      onEnd?.();
      return;
    }

    this.lastEngine = 'web-speech-fallback';
    const profile = EMOTION_PROFILES[emotion];
    const utterance = new SpeechSynthesisUtterance(cleanText);

    if (this.selectedVoice) {
      utterance.voice = this.selectedVoice;
      utterance.lang = this.selectedVoice.lang;
    } else {
      utterance.lang = 'en-US';
    }

    utterance.rate = profile.rate;
    utterance.pitch = profile.pitch;
    utterance.volume = profile.volume;

    utterance.onstart = () => this.setSpeaking(true);
    utterance.onend = () => {
      this.setSpeaking(false);
      onEnd?.();
    };
    utterance.onerror = (evt) => {
      this.setSpeaking(false);
      if (evt.error !== 'interrupted' && evt.error !== 'canceled') {
        console.warn('[DoraemonTTS] Fallback speech error:', evt.error);
      }
      onEnd?.();
    };

    this.setSpeaking(true);
    window.speechSynthesis.speak(utterance);
  }

  /**
   * Speaks a random Doraemon phrase for the given emotion.
   */
  public speakEmotion(emotion: DoraemonEmotion, onEnd?: () => void): void {
    const phrases = DORAEMON_PHRASES[emotion];
    const phrase = phrases[Math.floor(Math.random() * phrases.length)];
    this.speak(phrase, emotion, onEnd);
  }

  /**
   * Speaks an app-specific success message.
   */
  public speakSuccess(appName: string, onEnd?: () => void): void {
    const templates = [
      `${appName} is open! Ready when you are!`,
      `Done! I've opened ${appName} for you!`,
      `${appName} is up and running!`,
      `Ta-da! ${appName} is ready!`,
    ];
    const text = templates[Math.floor(Math.random() * templates.length)];
    this.speak(text, 'success', onEnd);
  }

  /**
   * Speaks an app-specific failure message.
   */
  public speakFailure(appName: string, onEnd?: () => void): void {
    const templates = [
      `Oops! I couldn't open ${appName}. I'm sorry about that!`,
      `Hmm, ${appName} didn't open. Let's try again!`,
      `I ran into trouble with ${appName}. No worries, let me know if you'd like to try again!`,
    ];
    const text = templates[Math.floor(Math.random() * templates.length)];
    this.speak(text, 'error', onEnd);
  }

  /**
   * Speaks a clarification question from the AI backend.
   */
  public speakClarification(question: string, onEnd?: () => void): void {
    this.speak(question, 'concern', onEnd);
  }

  /**
   * Announces that Doraemon is starting a task.
   */
  public speakWorking(appName?: string, onEnd?: () => void): void {
    if (appName) {
      const templates = [
        `Sure! Opening ${appName} now!`,
        `On my way to ${appName}!`,
        `Opening ${appName}! Just a moment!`,
        `Let me find ${appName} for you!`,
      ];
      const text = templates[Math.floor(Math.random() * templates.length)];
      this.speak(text, 'working', onEnd);
    } else {
      this.speakEmotion('working', onEnd);
    }
  }

  // ── Utility ───────────────────────────────────────────────────────────────

  /** Cancel any in-progress synthesis request or audio playback immediately. */
  public cancel(): void {
    this.activeRequestId++;
    this.isLoading = false;

    if (this.activeAbortController) {
      try {
        this.activeAbortController.abort();
      } catch {
        // ignore
      }
      this.activeAbortController = null;
    }

    if (this.activeAudio) {
      try {
        this.activeAudio.pause();
        this.activeAudio.src = '';
      } catch {
        // ignore
      }
      this.activeAudio = null;
    }

    if (this.activeAudioUrl) {
      URL.revokeObjectURL(this.activeAudioUrl);
      this.activeAudioUrl = null;
    }

    if (typeof window !== 'undefined' && window.speechSynthesis) {
      window.speechSynthesis.cancel();
    }

    this.setSpeaking(false);
  }

  /** Enable or disable TTS output. */
  public setEnabled(enabled: boolean): void {
    this.isTTSEnabled = enabled;
    if (!enabled) this.cancel();
  }

  /** Returns whether TTS is enabled. */
  public isEnabled(): boolean {
    return this.isTTSEnabled;
  }

  /** Returns whether speech is currently playing. */
  public getIsSpeaking(): boolean {
    return this.isSpeaking;
  }

  /** Returns whether neural TTS is currently synthesizing audio. */
  public getIsLoading(): boolean {
    return this.isLoading;
  }

  /** Returns the active engine used for the most recent utterance. */
  public getLastEngine(): 'kokoro-onnx' | 'web-speech-fallback' | null {
    return this.lastEngine;
  }

  /** Returns available fallback voices for diagnostics. */
  public getAvailableVoices(): { name: string; lang: string; isSelected: boolean }[] {
    if (typeof window === 'undefined' || !window.speechSynthesis) return [];
    return window.speechSynthesis.getVoices().map((v) => ({
      name: v.name,
      lang: v.lang,
      isSelected: this.selectedVoice?.name === v.name,
    }));
  }

  /** Returns the currently active voice label. */
  public getSelectedVoiceName(): string | null {
    if (this.lastEngine === 'kokoro-onnx') {
      return 'Kokoro-ONNX v1.0 (Doraemon Character Blend)';
    }
    return this.selectedVoice?.name ?? null;
  }

  /** Strips emojis and UI symbols for clean TTS pronunciation. */
  private sanitizeForSpeech(text: string): string {
    return text
      .replace(/[\u{1F300}-\u{1FAFF}]/gu, '')
      .replace(/[\u{2600}-\u{27BF}]/gu, '')
      .replace(/[✦§✔✖❹⚠⊘◈◷⚙📋🎙🔊🎵🎶]/gu, '')
      .replace(/\bTTS\b/gi, 'text to speech')
      .replace(/\bSTT\b/gi, 'speech to text')
      .replace(/\bAPI\b/gi, 'A P I')
      .replace(/\bUI\b/gi, 'interface')
      .replace(/\s+/g, ' ')
      .trim();
  }
}

export const ttsService = new DoraemonTTSService();
