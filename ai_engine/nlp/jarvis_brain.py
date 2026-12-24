"""
JARVIS Tool-Calling & Safe OS Brain for JM Vertex Python Engine.

Provides optional Ollama (`127.0.0.1:11434`) or OpenAI-compatible JSON action
synthesis for unseen natural-language commands, alongside deterministic safe
file/folder/CMD safety checks.
"""

import json
import os
import re
import urllib.request
from typing import Any, Dict, List, Optional


BLOCKED_SHELL_PATTERNS = [
    re.compile(r"\b(?:format|diskpart|bcdedit|vssadmin|cipher)\b", re.IGNORECASE),
    re.compile(r"\b(?:shutdown|restart-computer|stop-computer|logoff)\b", re.IGNORECASE),
    re.compile(r"\b(?:del|erase|rmdir|rd)\s+(?:/[sfq]\b|\*)", re.IGNORECASE),
    re.compile(r"\brm\s+-[rf]+", re.IGNORECASE),
    re.compile(r"\bremove-item\b.*\b(?:-recurse|-force)\b", re.IGNORECASE),
    re.compile(r"\breg\s+(?:delete|add)\b", re.IGNORECASE),
    re.compile(r"\b(?:iex|invoke-expression)\b", re.IGNORECASE),
]

JARVIS_SYSTEM_PROMPT = (
    "You are JARVIS for JM Vertex AI Desktop Companion on Windows 11.\n"
    "Convert the user request into valid JSON with keys:\n"
    '  "mode": "actions" | "answer"\n'
    '  "reply": concise spoken answer (<= 2 sentences)\n'
    '  "actions": list of executable JM Vertex commands (e.g. "open notepad and type <text>", '
    '"open calculator", "go to <url>", "play <song> on youtube", "close <app>", "press <hotkey>")\n'
    "Respond ONLY with valid JSON."
)


def is_dangerous_shell_command(command: str) -> bool:
    cmd = (command or "").strip()
    if not cmd:
        return True
    return any(p.search(cmd) for p in BLOCKED_SHELL_PATTERNS)


def detect_ollama_model(ollama_url: str = "http://127.0.0.1:11434") -> Optional[str]:
    try:
        req = urllib.request.Request(f"{ollama_url.rstrip('/')}/api/tags", method="GET")
        with urllib.request.urlopen(req, timeout=0.45) as resp:
            data = json.loads(resp.read().decode("utf-8"))
        models = [m.get("name", "") for m in data.get("models", []) if m.get("name")]
        if not models:
            return None
        for m in models:
            if any(k in m.lower() for k in ("qwen", "llama", "mistral", "gemma", "deepseek", "phi")):
                return m
        return models[0]
    except Exception:
        return None


def plan_with_jarvis_llm(user_text: str) -> Optional[Dict[str, Any]]:
    """Query local Ollama or configured OpenAI-compatible API for structured actions."""
    ollama_url = os.environ.get("OLLAMA_HOST", "http://127.0.0.1:11434")
    model = os.environ.get("OLLAMA_MODEL") or detect_ollama_model(ollama_url)

    raw_content: Optional[str] = None
    if model:
        try:
            payload = json.dumps({
                "model": model,
                "stream": False,
                "format": "json",
                "messages": [
                    {"role": "system", "content": JARVIS_SYSTEM_PROMPT},
                    {"role": "user", "content": user_text},
                ],
            }).encode("utf-8")
            req = urllib.request.Request(
                f"{ollama_url.rstrip('/')}/api/chat",
                data=payload,
                headers={"Content-Type": "application/json"},
                method="POST",
            )
            with urllib.request.urlopen(req, timeout=10.0) as resp:
                body = json.loads(resp.read().decode("utf-8"))
            raw_content = (body.get("message") or {}).get("content")
        except Exception:
            raw_content = None

    if not raw_content:
        api_key = os.environ.get("OPENAI_API_KEY", "").strip()
        if api_key:
            try:
                base = os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1").rstrip("/")
                payload = json.dumps({
                    "model": os.environ.get("JARVIS_MODEL", "gpt-4o-mini"),
                    "response_format": {"type": "json_object"},
                    "messages": [
                        {"role": "system", "content": JARVIS_SYSTEM_PROMPT},
                        {"role": "user", "content": user_text},
                    ],
                }).encode("utf-8")
                req = urllib.request.Request(
                    f"{base}/chat/completions",
                    data=payload,
                    headers={
                        "Content-Type": "application/json",
                        "Authorization": f"Bearer {api_key}",
                    },
                    method="POST",
                )
                with urllib.request.urlopen(req, timeout=10.0) as resp:
                    body = json.loads(resp.read().decode("utf-8"))
                choices: List[Dict[str, Any]] = body.get("choices") or []
                if choices:
                    raw_content = (choices[0].get("message") or {}).get("content")
            except Exception:
                raw_content = None

    if not raw_content:
        return None

    try:
        parsed = json.loads(raw_content)
        return {
            "mode": "actions" if parsed.get("mode") == "actions" else "answer",
            "reply": str(parsed.get("reply") or "").strip(),
            "actions": [str(a).strip() for a in (parsed.get("actions") or []) if str(a).strip()],
            "model": model or os.environ.get("JARVIS_MODEL", "api"),
        }
    except Exception:
        return None
