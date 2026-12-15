"""
Neural TTS Service for Doraemon (Kokoro-ONNX)
=============================================
Generates expressive, low-latency, offline neural speech for OmniCompanion AI
using Kokoro v1.0 ONNX with a custom blended character voice style vector.

Design rationale:
- Combines American English Kokoro style embeddings (`af_bella`, `af_sky`,
  `am_puck`, `af_heart`) in latent style space rather than pitch-shifting a
  generic OS voice. Blending `am_puck` (playful, youthful, slightly mischievous
  character timbre) with `af_bella` / `af_sky` / `af_heart` (bright, warm,
  expressive articulation) produces a distinct, lively animated-companion voice
  without sounding like a generic AI assistant.
- Supports emotion-aware speaking rate and natural punctuation phrasing.
- Runs 100% offline on CPU via ONNX Runtime.
"""

from __future__ import annotations

import io
import logging
import re
import threading
import time
from pathlib import Path
from typing import Dict, Optional, Tuple

import numpy as np
import soundfile as sf

logger = logging.getLogger(__name__)

MODEL_DIR = Path(__file__).resolve().parent / "models" / "kokoro"
MODEL_PATH = MODEL_DIR / "kokoro-v1.0.onnx"
VOICES_PATH = MODEL_DIR / "voices-v1.0.bin"

# Emotion-specific speaking rates and subtle style blend nudges.
# Keeping speed close to 1.0 preserves natural prosody and articulation.
EMOTION_CONFIG: Dict[str, Dict[str, float]] = {
    "greeting": {"speed": 1.04, "energy": 1.02},
    "excited": {"speed": 1.11, "energy": 1.08},
    "working": {"speed": 1.06, "energy": 1.00},
    "success": {"speed": 1.08, "energy": 1.06},
    "error": {"speed": 0.96, "energy": 0.94},
    "thinking": {"speed": 0.98, "energy": 0.95},
    "concern": {"speed": 0.95, "energy": 0.94},
    "neutral": {"speed": 1.03, "energy": 1.00},
}


class NeuralTTSService:
    """Thread-safe singleton wrapper around Kokoro-ONNX for Doraemon speech."""

    def __init__(self) -> None:
        self._kokoro = None
        self._lock = threading.Lock()
        self._doraemon_voice: Optional[np.ndarray] = None
        self._load_error: Optional[str] = None

    def is_available(self) -> bool:
        """Return True if model files exist and Kokoro can be loaded."""
        return MODEL_PATH.exists() and VOICES_PATH.exists()

    def get_status(self) -> Dict[str, object]:
        """Return diagnostic status for /tts/health."""
        return {
            "available": self.is_available(),
            "loaded": self._kokoro is not None,
            "engine": "kokoro-onnx-v1.0",
            "model_exists": MODEL_PATH.exists(),
            "voices_exists": VOICES_PATH.exists(),
            "error": self._load_error,
        }

    def _ensure_loaded(self) -> None:
        if self._kokoro is not None:
            return
        with self._lock:
            if self._kokoro is not None:
                return
            if not self.is_available():
                self._load_error = (
                    f"Kokoro model files not found in {MODEL_DIR}. "
                    "Expected kokoro-v1.0.onnx and voices-v1.0.bin."
                )
                raise RuntimeError(self._load_error)

            from kokoro_onnx import Kokoro

            t0 = time.perf_counter()
            kokoro = Kokoro(str(MODEL_PATH), str(VOICES_PATH))

            # Blend latent style embeddings for an original, bright, youthful,
            # playful cartoon-companion character voice:
            # - af_sky   (0.34): bright, youthful, lively tone
            # - af_bella (0.30): warm, expressive American English articulation
            # - af_nova  (0.24): crisp, energetic conversational clarity
            # - am_puck  (0.12): playful, slightly mischievous character texture
            v_sky = kokoro.get_voice_style("af_sky")
            v_bella = kokoro.get_voice_style("af_bella")
            v_nova = kokoro.get_voice_style("af_nova")
            v_puck = kokoro.get_voice_style("am_puck")

            blended = (0.34 * v_sky) + (0.30 * v_bella) + (0.24 * v_nova) + (0.12 * v_puck)
            self._doraemon_voice = blended.astype(np.float32)

            # kokoro-onnx 0.4.7 passes speed as int32 for onnx-community `input_ids` exports,
            # whereas those ONNX graphs expect float32 speed. Patch _create_audio if needed.
            input_types = {inp.name: inp.type for inp in kokoro.sess.get_inputs()}
            if "input_ids" in input_types and input_types.get("speed") == "tensor(float)":
                orig_sess = kokoro.sess
                orig_tokenizer = kokoro.tokenizer

                def _patched_create_audio(phonemes: str, voice: np.ndarray, speed: float):
                    phonemes = phonemes[:510]
                    tokens = np.array(orig_tokenizer.tokenize(phonemes), dtype=np.int64)
                    voice_vec = voice[len(tokens)]
                    inputs = {
                        "input_ids": np.array([[0, *tokens, 0]], dtype=np.int64),
                        "style": np.array(voice_vec, dtype=np.float32),
                        "speed": np.array([speed], dtype=np.float32),
                    }
                    audio = orig_sess.run(None, inputs)[0]
                    return np.asarray(audio, dtype=np.float32).squeeze(), 24000

                kokoro._create_audio = _patched_create_audio

            self._kokoro = kokoro
            self._load_error = None
            logger.info(
                "Kokoro-ONNX loaded with blended Doraemon character voice in %.2fs",
                time.perf_counter() - t0,
            )

    @staticmethod
    def sanitize_text(text: str) -> str:
        """Clean UI symbols/emojis while preserving punctuation for natural pauses."""
        cleaned = re.sub(r"[\U0001F300-\U0001FAFF\u2600-\u27BF]", "", text)
        cleaned = re.sub(r"[✦§✔✖❹⚠⊘◈◷⚙📋🎙🔊🎵🎶]", "", cleaned)
        cleaned = re.sub(r"\bTTS\b", "text to speech", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\bSTT\b", "speech to text", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\bUI\b", "interface", cleaned, flags=re.IGNORECASE)
        cleaned = re.sub(r"\s+", " ", cleaned).strip()
        return cleaned

    def synthesize_wav(
        self,
        text: str,
        emotion: str = "neutral",
        speed_override: Optional[float] = None,
    ) -> Tuple[bytes, Dict[str, float]]:
        """
        Synthesize WAV audio bytes for the given text and emotion.
        Returns (wav_bytes, metrics_dict).
        """
        clean_text = self.sanitize_text(text)
        if not clean_text:
            raise ValueError("Text is empty after sanitization.")

        self._ensure_loaded()
        assert self._kokoro is not None
        assert self._doraemon_voice is not None

        cfg = EMOTION_CONFIG.get(emotion, EMOTION_CONFIG["neutral"])
        speed = float(speed_override) if speed_override is not None else cfg["speed"]
        speed = max(0.75, min(1.35, speed))

        t0 = time.perf_counter()
        samples, sample_rate = self._kokoro.create(
            clean_text,
            voice=self._doraemon_voice,
            speed=speed,
            lang="en-us",
        )
        synth_ms = (time.perf_counter() - t0) * 1000.0

        # Normalize peak gently to -1.5 dBFS to prevent clipping while keeping full dynamics
        audio = np.asarray(samples, dtype=np.float32)
        if audio.size > 0:
            peak = float(np.max(np.abs(audio)))
            if peak > 0:
                target_peak = 0.84 * cfg["energy"]
                target_peak = min(0.92, max(0.65, target_peak))
                if peak > target_peak or peak < 0.35:
                    audio = audio * (target_peak / peak)

            # Apply a short 8ms fade-in/fade-out to prevent click/pop at boundaries
            fade_len = min(int(0.008 * sample_rate), audio.size // 4)
            if fade_len > 1:
                fade_in = np.linspace(0.0, 1.0, fade_len, dtype=np.float32)
                fade_out = np.linspace(1.0, 0.0, fade_len, dtype=np.float32)
                audio[:fade_len] *= fade_in
                audio[-fade_len:] *= fade_out

        buf = io.BytesIO()
        sf.write(buf, audio, sample_rate, format="WAV", subtype="PCM_16")
        wav_bytes = buf.getvalue()

        duration_s = float(audio.size) / float(sample_rate) if sample_rate else 0.0
        rms = float(np.sqrt(np.mean(np.square(audio)))) if audio.size else 0.0
        peak_after = float(np.max(np.abs(audio))) if audio.size else 0.0

        metrics = {
            "synth_ms": round(synth_ms, 1),
            "duration_s": round(duration_s, 3),
            "sample_rate": float(sample_rate),
            "rms": round(rms, 4),
            "peak": round(peak_after, 4),
        }
        return wav_bytes, metrics


tts_engine = NeuralTTSService()
