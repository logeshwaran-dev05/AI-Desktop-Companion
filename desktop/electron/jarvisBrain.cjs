/**
 * JARVIS TOOL-CALLING BRAIN & SAFE OS/CMD ENGINE (Electron Main Process)
 * ========================================================================
 * Gives JM Vertex JARVIS-level dynamic understanding & OS command capability
 * behind the existing UI:
 *  1. Built-in safe Windows File / Folder / Explorer & read-only CMD execution.
 *  2. Local Ollama auto-discovery (`http://127.0.0.1:11434`) or optional API key
 *     for general Q&A, content generation ("open notepad and write a poem"),
 *     and structured JSON tool-calling on completely unseen prompts.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const https = require('https');
const { exec } = require('child_process');

const CONFIG_FILE_NAME = 'jarvis-config.json';

const BLOCKED_SHELL_PATTERNS = [
  /\b(?:format|diskpart|bcdedit|vssadmin|cipher)\b/i,
  /\b(?:shutdown|restart-computer|stop-computer|logoff)\b/i,
  /\b(?:del|erase|rmdir|rd)\s+(?:\/[sfq]\b|\*)/i,
  /\brm\s+-[rf]+/i,
  /\bremove-item\b.*\b(?:-recurse|-force)\b/i,
  /\breg\s+(?:delete|add)\b/i,
  /\btaskkill\b.*(?:\*|explorer|svchost|lsass|csrss|winlogon)/i,
  /\b(?:iex|invoke-expression)\b/i,
  /\b(?:curl|wget|iwr|invoke-webrequest)\b.*\|.*\b(?:iex|powershell|cmd|sh|bash)\b/i,
  /\bnet\s+(?:user|localgroup)\b/i,
];

function getConfigPath() {
  try {
    const { app } = require('electron');
    if (app && typeof app.getPath === 'function') {
      return path.join(app.getPath('userData'), CONFIG_FILE_NAME);
    }
  } catch {
    // non-Electron unit test context
  }
  return path.join(os.tmpdir(), CONFIG_FILE_NAME);
}

function getJarvisConfig() {
  const defaults = {
    provider: 'auto', // 'auto' (Ollama first, then API if key set) | 'ollama' | 'openai' | 'gemini'
    ollamaUrl: process.env.OLLAMA_HOST || 'http://127.0.0.1:11434',
    ollamaModel: process.env.OLLAMA_MODEL || '',
    apiKey: process.env.OPENAI_API_KEY || process.env.GEMINI_API_KEY || '',
    apiBaseUrl: process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1',
    apiModel: process.env.JARVIS_MODEL || '',
    userName: '',
    memories: [],
  };
  try {
    const p = getConfigPath();
    if (fs.existsSync(p)) {
      const saved = JSON.parse(fs.readFileSync(p, 'utf8'));
      return { ...defaults, ...saved };
    }
  } catch {
    // ignore corrupt config
  }
  return defaults;
}

function setJarvisConfig(patch = {}) {
  const next = { ...getJarvisConfig(), ...patch };
  try {
    fs.writeFileSync(getConfigPath(), JSON.stringify(next, null, 2), 'utf8');
  } catch {
    // ignore write error
  }
  return next;
}

/**
 * Redacts API keys, private keys, JWTs, OTPs, Luhn-verified card numbers,
 * and password/cookie/auth tokens before external LLM calls or logging.
 * Adapted from OpenUltron ultron_safety.py (Apache License 2.0).
 */
function luhnCheck(digits) {
  let total = 0;
  let alt = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = Number(digits[i]);
    if (alt) {
      d = d * 2 > 9 ? d * 2 - 9 : d * 2;
    }
    total += d;
    alt = !alt;
  }
  return total % 10 === 0;
}

function redactSensitiveText(input) {
  let out = String(input ?? '');
  if (!out) return '';

  // 1. Private keys, provider tokens, GitHub/AWS/Google/Slack/Telegram/JWT tokens
  out = out
    .replace(/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(?:-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[hidden]')
    .replace(/\b(?:sk|rk|pk)-[A-Za-z0-9_-]{16,}/g, '[hidden]')
    .replace(/\bnvapi-[A-Za-z0-9_-]{20,}/g, '[hidden]')
    .replace(/\brm-[A-Za-z0-9_-]{16,}/g, '[hidden]')
    .replace(/\b(?:ghp|gho|ghu|ghs|github_pat)_[A-Za-z0-9_]{20,}/g, '[hidden]')
    .replace(/\bAKIA[0-9A-Z]{16}\b/g, '[hidden]')
    .replace(/\bAIza[0-9A-Za-z_-]{35}\b/g, '[hidden]')
    .replace(/\bxox[abpr]-[A-Za-z0-9-]{10,}/g, '[hidden]')
    .replace(/\b\d{8,10}:AA[A-Za-z0-9_-]{30,}/g, '[hidden]')
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g, '[hidden]');

  // 2. Labelled secrets & OTPs
  out = out
    .replace(/\b(password|passcode|passwd|pwd|pin|cvv|cvc|secret|api[ _-]?key|access[ _-]?token|auth[ _-]?token)(\s*(?:is|:|=|-)\s*)([^\s&"']+)/gi, '$1$2[hidden]')
    .replace(/\b(otp|one[- ]time|verification|security|login|sign[- ]?in|confirmation)(\s+(?:code|pin|number)?\s*(?:is|:|=)?\s*)(\d{4,8})\b/gi, '$1$2[hidden]');

  // 3. Headers, JSON secret fields, URL secret query parameters
  out = out
    .replace(/^([ \t]*(?:set-)?cookie[ \t]*:[ \t]*).*$/gim, '$1[hidden]')
    .replace(/^([ \t]*authorization[ \t]*:[ \t]*)(.+)$/gim, '$1[hidden]')
    .replace(/(\bBearer[ \t]+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1[hidden]')
    .replace(/(\"[A-Za-z0-9_.-]*(?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|session[_-]?id|secret|password|passwd|cookie|token|authorization)\"\s*:\s*\")((?:\\.|[^"\\]){4,})(\")/gi, '$1[hidden]$3')
    .replace(/([?&](?:access_token|refresh_token|id_token|api_key|apikey|key|token|password|passwd|secret|session|sessionid|auth|authorization|cookie)=)([^&#\s]+)/gi, '$1[hidden]');

  // 4. Luhn-validated payment card numbers (13-19 digits with optional spaces/dashes)
  out = out.replace(/\b(?:\d[ -]?){12,18}\d\b/g, (m) => {
    const digits = m.replace(/\D/g, '');
    return digits.length >= 13 && digits.length <= 19 && luhnCheck(digits) ? '[hidden]' : m;
  });

  return out;
}

const RISKY_ACTION_RX = /\b(delete|remove|erase|format|uninstall|send|post|publish|submit|buy|pay|purchase|order|transfer|empty\s+recycle|reset|sign\s*out|log\s*out|shut\s*down|restart|turn\s+off|clear\s+temp|clean\s+temp)\b/i;
const RISKY_HOTKEYS = new Set(['alt+f4', 'ctrl+w', 'ctrl+shift+w', 'shift+delete', 'ctrl+shift+delete', 'ctrl+alt+delete', 'win+l']);

function isRiskyUiOrOsAction(label, combo = '') {
  if (combo) {
    const norm = combo.toLowerCase().replace(/\bcontrol\b/g, 'ctrl').replace(/\bdel\b/g, 'delete').replace(/\s+/g, '');
    if (RISKY_HOTKEYS.has(norm)) return true;
  }
  return RISKY_ACTION_RX.test(String(label || ''));
}

let pendingConfirmation = null;
const PENDING_TTL_MS = 120 * 1000;

function setPendingConfirmation(item) {
  pendingConfirmation = item ? { ...item, ts: Date.now() } : null;
}

function getPendingConfirmation() {
  if (!pendingConfirmation) return null;
  if (Date.now() - pendingConfirmation.ts > PENDING_TTL_MS) {
    pendingConfirmation = null;
    return null;
  }
  return pendingConfirmation;
}

function clearPendingConfirmation() {
  pendingConfirmation = null;
}

function isDangerousShellCommand(cmd) {
  const s = String(cmd || '').trim();
  if (!s) return true;
  return BLOCKED_SHELL_PATTERNS.some((rx) => rx.test(s));
}

function resolveUserFolder(folderHint) {
  const home = os.homedir();
  const h = String(folderHint || 'desktop').trim().toLowerCase();
  let sub = 'Desktop';
  if (h === 'downloads' || h === 'download') sub = 'Downloads';
  else if (h === 'documents' || h === 'document' || h === 'docs') sub = 'Documents';
  else if (h === 'pictures' || h === 'photos') sub = 'Pictures';
  else if (h === 'music') sub = 'Music';
  else if (h === 'videos') sub = 'Videos';
  else if (h === 'home' || h === 'user') return home;

  const candidates = [
    path.join(home, sub),
    process.env.OneDrive ? path.join(process.env.OneDrive, sub) : '',
    path.join(home, 'OneDrive', sub),
  ].filter(Boolean);

  for (const cand of candidates) {
    if (fs.existsSync(cand)) return cand;
  }
  return candidates[0];
}

function sanitizeChildName(rawName) {
  const cleaned = String(rawName || '')
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/[<>:"/\\|?*]+/g, '');
  if (!cleaned || cleaned === '.' || cleaned === '..') return null;
  return path.basename(cleaned);
}

function runSafeCmd(command, timeoutMs = 8000) {
  return new Promise((resolve) => {
    if (isDangerousShellCommand(command)) {
      resolve({
        ok: false,
        blocked: true,
        output: '',
        error: 'Blocked potentially destructive system command for safety.',
      });
      return;
    }
    try {
      const child = exec(command, { windowsHide: true, timeout: timeoutMs, maxBuffer: 512 * 1024 }, (err, stdout, stderr) => {
        const out = (stdout || '').trim();
        const errOut = (stderr || '').trim();
        if (err && !out) {
          resolve({ ok: false, output: '', error: errOut || err.message });
          return;
        }
        resolve({ ok: true, output: out || errOut || 'Command executed with no output.' });
      });
      child.on('error', (err) => {
        resolve({ ok: false, output: '', error: (err && err.message) || 'Command spawn failed.' });
      });
    } catch (spawnErr) {
      resolve({ ok: false, output: '', error: (spawnErr && spawnErr.message) || 'Command spawn failed.' });
    }
  });
}

/**
 * Handles direct Windows File/Folder, Folder Open, and Safe CMD/PowerShell tasks
 * deterministically with zero external LLM required.
 */
async function tryBuiltInOsAndCmdTask(rawText, launchApp) {
  const text = String(rawText || '').trim();
  if (!text) return null;

  // 1. Open user folder ("open desktop", "open downloads", "open documents")
  const openDir = text.match(/^(?:(?:please|can you|could you)\s+)?(?:open|show)\s+(?:my\s+|the\s+)?(desktop|downloads?|documents?|pictures|music|videos)\s*(?:folder|dir(?:ectory)?)?$/i);
  if (openDir) {
    const targetDir = resolveUserFolder(openDir[1]);
    await new Promise((r) => exec(`explorer.exe "${targetDir}"`, { windowsHide: true }, r));
    return {
      success: true,
      displayName: `${openDir[1]} Folder`,
      message: `Opened ${targetDir} in File Explorer.`,
    };
  }

  // 2. Create folder ("create folder Demo on desktop")
  const mkDir = text.match(
    /^(?:(?:please|can you|could you)\s+)?(?:create|make|new)\s+(?:a\s+)?(?:folder|directory|dir)\s+(?:named\s+|called\s+)?(.+?)(?:\s+(?:on|in|inside|at)\s+(?:my\s+|the\s+)?(desktop|downloads?|documents?|pictures|home))?$/i
  );
  if (mkDir) {
    const safeName = sanitizeChildName(mkDir[1]);
    if (!safeName) {
      return { success: false, displayName: 'Create Folder', error: 'Invalid folder name.' };
    }
    const baseDir = resolveUserFolder(mkDir[2] || 'desktop');
    const fullPath = path.join(baseDir, safeName);
    fs.mkdirSync(fullPath, { recursive: true });
    return {
      success: true,
      displayName: `Folder: ${safeName}`,
      message: `Created folder at ${fullPath}.`,
    };
  }

  // 3. Create file ("create file notes.txt on desktop with text hello")
  const mkFile = text.match(
    /^(?:(?:please|can you|could you)\s+)?(?:create|make|new)\s+(?:a\s+)?file\s+(?:named\s+|called\s+)?([^\s]+?)(?:\s+(?:on|in|inside|at)\s+(?:my\s+|the\s+)?(desktop|downloads?|documents?|home))?(?:\s+(?:with\s+(?:text|content)|containing)\s+(.+))?$/i
  );
  if (mkFile) {
    const safeName = sanitizeChildName(mkFile[1]);
    if (!safeName) {
      return { success: false, displayName: 'Create File', error: 'Invalid file name.' };
    }
    const baseDir = resolveUserFolder(mkFile[2] || 'desktop');
    fs.mkdirSync(baseDir, { recursive: true });
    const fullPath = path.join(baseDir, safeName);
    const body = (mkFile[3] || '').trim();
    fs.writeFileSync(fullPath, body, 'utf8');
    return {
      success: true,
      displayName: `File: ${safeName}`,
      message: `Created file ${fullPath}${body ? ' with your content' : ''}.`,
    };
  }

  // 4. List files ("list files on desktop", "show downloads files")
  const listDir = text.match(
    /^(?:(?:please|can you|could you)\s+)?(?:list|show|check)\s+(?:the\s+)?files(?:\s+(?:in|on|at)\s+(?:my\s+|the\s+)?(desktop|downloads?|documents?|pictures|home))?$/i
  );
  if (listDir) {
    const baseDir = resolveUserFolder(listDir[1] || 'desktop');
    if (!fs.existsSync(baseDir)) {
      return { success: false, displayName: 'List Files', error: `Folder not found: ${baseDir}` };
    }
    const entries = fs.readdirSync(baseDir, { withFileTypes: true }).slice(0, 20);
    const preview = entries.map((e) => (e.isDirectory() ? `[DIR] ${e.name}` : e.name)).join(', ');
    return {
      success: true,
      displayName: `Files in ${path.basename(baseDir)}`,
      message: entries.length
        ? `${path.basename(baseDir)} (${entries.length}${entries.length === 20 ? '+' : ''} shown): ${preview}`
        : `${baseDir} is empty.`,
    };
  }

  // 5. Explicit safe CMD / PowerShell execution ("run cmd ipconfig", "run command whoami")
  const explicitCmd = text.match(/^(?:(?:please|can you|could you)\s+)?(?:run\s+(?:cmd|command|shell|terminal)|cmd|powershell)\s*:?\s+(.+)$/i);
  if (explicitCmd) {
    const cmdText = explicitCmd[1].trim();
    const usePs = /^powershell\b/i.test(text);
    const execLine = usePs ? `powershell.exe -NoProfile -NonInteractive -Command "${cmdText.replace(/"/g, '\\"')}"` : cmdText;
    const res = await runSafeCmd(execLine);
    const shortOut = (res.output || '').split(/\r?\n/).slice(0, 12).join('\n');
    return {
      success: res.ok,
      displayName: `CMD: ${cmdText.slice(0, 32)}`,
      message: res.ok ? shortOut : undefined,
      error: res.ok ? undefined : res.error,
    };
  }

  // 6. Common safe read-only developer/network diagnostic CLI commands directly
  if (/^(?:ipconfig|whoami|hostname|systeminfo|ver|git\s+status|node\s+-v|python\s+--version|ping\s+[a-z0-9.-]+|netstat(?:\s+-[a-z]+)*)$/i.test(text)) {
    const res = await runSafeCmd(text);
    const shortOut = (res.output || '').split(/\r?\n/).slice(0, 14).join('\n');
    return {
      success: res.ok,
      displayName: text.split(' ')[0].toUpperCase(),
      message: res.ok ? shortOut : undefined,
      error: res.ok ? undefined : res.error,
    };
  }

  // 7. Instant PC Care: Startup apps, Top memory apps, Clean temp (>24h), Brightness & Volume %
  if (/^(?:(?:list|show|check|what\s+are)\s+(?:my\s+)?)?startup\s+apps?$/i.test(text)) {
    const res = await runSafeCmd(
      'powershell.exe -NoProfile -Command "Get-CimInstance Win32_StartupCommand | Select-Object -First 15 -ExpandProperty Name"',
      6000
    );
    const items = (res.output || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    return {
      success: true,
      displayName: 'Startup Apps',
      message: items.length
        ? `Startup apps (${items.length}): ${items.join(', ')}`
        : 'No startup apps reported.',
    };
  }

  if (/^(?:top\s+apps?|memory\s+(?:hogs|usage)|heavy\s+apps?|which\s+apps?\s+are\s+using\s+ram)$/i.test(text)) {
    const res = await runSafeCmd(
      'powershell.exe -NoProfile -Command "Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 6 | ForEach-Object { \\"$($_.ProcessName) ($([math]::Round($_.WorkingSet64/1MB)) MB)\\" }"',
      6000
    );
    const lines = (res.output || '').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
    return {
      success: Boolean(lines.length),
      displayName: 'Top Memory Apps',
      message: lines.length ? `Top RAM processes: ${lines.join(', ')}` : 'Could not query running processes.',
    };
  }

  if (/^(?:(?:clean|clear|free|delete)\s+(?:my\s+)?temp(?:\s+files?)?)$/i.test(text)) {
    const scan = await runSafeCmd(
      'powershell.exe -NoProfile -Command "$cut=(Get-Date).AddDays(-1); $f=Get-ChildItem $env:TEMP -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt $cut }; $mb=[math]::Round(($f|Measure-Object Length -Sum).Sum/1MB,1); Write-Output \\"$($f.Count)|$mb\\""',
      7000
    );
    const [cntStr, mbStr] = (scan.output || '0|0').split('|');
    const count = Number(cntStr) || 0;
    const mb = Number(mbStr) || 0;
    if (count === 0) {
      return { success: true, displayName: 'Temp Cleanup', message: 'Your temp folder is already clean (0 stale files older than 24 hours).' };
    }
    setPendingConfirmation({
      type: 'clean_temp',
      description: `Delete ${count} temp files older than 24h (~${mb} MB)`,
      run: async () => {
        await runSafeCmd(
          'powershell.exe -NoProfile -Command "$cut=(Get-Date).AddDays(-1); Get-ChildItem $env:TEMP -Recurse -File -ErrorAction SilentlyContinue | Where-Object { $_.LastWriteTime -lt $cut } | Remove-Item -Force -ErrorAction SilentlyContinue"',
          10000
        );
        return {
          success: true,
          displayName: 'Temp Cleanup',
          message: `Cleaned stale temp files older than 24 hours (~${mb} MB freed).`,
        };
      },
    });
    return {
      success: true,
      requiresConfirmation: true,
      displayName: 'Confirm Temp Cleanup',
      message: `Found ${count} temp files older than 24 hours (~${mb} MB). Reply "yes" to delete them or "no" to cancel.`,
    };
  }

  const brightMatch = text.match(/^(?:set\s+)?brightness(?:\s+to)?\s+(\d{1,3})%?$/i)
    || text.match(/^(brightness\s+up|increase\s+brightness|brightness\s+down|decrease\s+brightness|lower\s+brightness)$/i);
  if (brightMatch) {
    let targetScript = '';
    let label = '';
    if (/^\d+$/.test(brightMatch[1])) {
      const pct = Math.max(0, Math.min(100, Number(brightMatch[1])));
      label = `Set brightness to ${pct}%`;
      targetScript = `(Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods -ErrorAction SilentlyContinue).WmiSetBrightness(1,${pct})`;
    } else {
      const up = /up|increase/i.test(text);
      label = up ? 'Increased brightness' : 'Decreased brightness';
      const delta = up ? 15 : -15;
      targetScript = `$b=(Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightness -ErrorAction SilentlyContinue).CurrentBrightness; if($null -ne $b){ $n=[math]::Max(0,[math]::Min(100,$b+(${delta}))); (Get-WmiObject -Namespace root/WMI -Class WmiMonitorBrightnessMethods).WmiSetBrightness(1,$n) }`;
    }
    const r = await runSafeCmd(`powershell.exe -NoProfile -Command "${targetScript}"`, 5000);
    return {
      success: r.ok,
      displayName: 'Display Brightness',
      message: r.ok ? `${label}.` : 'Hardware brightness control is unavailable on this monitor.',
      error: r.ok ? undefined : 'Hardware brightness control is unavailable on this monitor.',
    };
  }

  // Suppress unused warning when caller passes launchApp
  void launchApp;
  return null;
}

function httpJsonRequest(urlString, options = {}, bodyObj = null, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlString);
    const lib = parsed.protocol === 'https:' ? https : http;
    const bodyStr = bodyObj ? JSON.stringify(bodyObj) : null;
    const req = lib.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: parsed.pathname + parsed.search,
        method: options.method || (bodyStr ? 'POST' : 'GET'),
        headers: {
          'Content-Type': 'application/json',
          ...(bodyStr ? { 'Content-Length': Buffer.byteLength(bodyStr) } : {}),
          ...(options.headers || {}),
        },
        timeout: timeoutMs,
      },
      (res) => {
        let raw = '';
        res.on('data', (c) => { raw += c; });
        res.on('end', () => {
          if (res.statusCode < 200 || res.statusCode >= 300) {
            reject(new Error(`HTTP ${res.statusCode}: ${raw.slice(0, 200)}`));
            return;
          }
          try {
            resolve(JSON.parse(raw));
          } catch {
            reject(new Error('Invalid JSON response from LLM endpoint'));
          }
        });
      }
    );
    req.on('timeout', () => { req.destroy(new Error('LLM request timeout')); });
    req.on('error', reject);
    if (bodyStr) req.write(bodyStr);
    req.end();
  });
}

async function detectOllamaModel(cfg) {
  try {
    const tags = await httpJsonRequest(`${cfg.ollamaUrl.replace(/\/$/, '')}/api/tags`, { method: 'GET' }, null, 450);
    const models = (tags.models || []).map((m) => m.name).filter(Boolean);
    if (!models.length) return null;
    if (cfg.ollamaModel && models.includes(cfg.ollamaModel)) return cfg.ollamaModel;
    const preferred = models.find((n) => /qwen|llama|mistral|gemma|deepseek|phi/i.test(n));
    return preferred || models[0];
  } catch {
    return null;
  }
}

async function getJarvisStatus() {
  const cfg = getJarvisConfig();
  const ollamaModel = await detectOllamaModel(cfg);
  return {
    ollamaConnected: Boolean(ollamaModel),
    ollamaModel: ollamaModel || null,
    hasApiKey: Boolean(cfg.apiKey),
    provider: ollamaModel ? 'ollama' : cfg.apiKey ? 'api' : 'builtin',
  };
}

const JARVIS_SYSTEM_PROMPT = [
  'You are JARVIS inside JM Vertex AI Desktop Companion on Windows 11.',
  'Convert the user request into a compact JSON object with keys:',
  '  "mode": "actions" | "answer"',
  '  "reply": short natural spoken answer (<= 2 sentences)',
  '  "actions": array of strings where each string is an executable JM Vertex command such as:',
  '    - "open <app>" (notepad, calculator, chrome, vscode, whatsapp, spotify, youtube, gmail, settings, task manager)',
  '    - "open notepad and type <text>" (generate requested poem/email/code text directly when user asks AI to write in an app!)',
  '    - "go to <url>"',
  '    - "search <query> on <youtube|google|spotify|github>"',
  '    - "play <song/video> on youtube"',
  '    - "copy from <src> and paste at <dest>"',
  '    - "create folder <name> on <desktop|downloads|documents>"',
  '    - "press <hotkey>" / "click <button or control>" / "scroll <up|down>" / "close <app>" / "minimize <app>" / "maximize <app>"',
  '    - "what\'s on my screen" / "what buttons are on screen" / "startup apps" / "top apps"',
  '    - "run cmd <safe read-only windows command>"',
  'If the user only asks a question (no OS action requested), set "mode": "answer", "actions": [], and answer concisely in "reply".',
  'Respond ONLY with valid JSON.',
].join('\n');

/**
 * Calls local Ollama (if running) or configured OpenAI-compatible API to plan
 * unseen natural-language commands into validated JM Vertex actions or answers.
 */
async function planWithJarvisLLM(userText, history = []) {
  const cfg = getJarvisConfig();
  const ollamaModel = await detectOllamaModel(cfg);
  const usingExternalApi = !ollamaModel && Boolean(cfg.apiKey);
  const scrub = (s) => (usingExternalApi ? redactSensitiveText(s) : String(s || ''));
  const recentHistory = Array.isArray(history) ? history.slice(-4) : [];
  const chatMessages = [
    { role: 'system', content: JARVIS_SYSTEM_PROMPT },
    ...recentHistory.flatMap((turn) => [
      { role: 'user', content: scrub(turn.user) },
      { role: 'assistant', content: scrub(turn.assistant) },
    ]),
    { role: 'user', content: scrub(userText) },
  ];

  let rawJsonText = null;
  if (ollamaModel && (cfg.provider === 'auto' || cfg.provider === 'ollama')) {
    const resp = await httpJsonRequest(
      `${cfg.ollamaUrl.replace(/\/$/, '')}/api/chat`,
      { method: 'POST' },
      {
        model: ollamaModel,
        stream: false,
        format: 'json',
        messages: chatMessages,
      },
      12000
    );
    rawJsonText = resp?.message?.content || null;
  } else if (cfg.apiKey && (cfg.provider === 'auto' || cfg.provider === 'openai')) {
    const base = cfg.apiBaseUrl.replace(/\/$/, '');
    const resp = await httpJsonRequest(
      `${base}/chat/completions`,
      { method: 'POST', headers: { Authorization: `Bearer ${cfg.apiKey}` } },
      {
        model: cfg.apiModel || 'gpt-4o-mini',
        response_format: { type: 'json_object' },
        messages: chatMessages,
      },
      12000
    );
    rawJsonText = resp?.choices?.[0]?.message?.content || null;
  }

  if (!rawJsonText) return null;
  try {
    const parsed = JSON.parse(rawJsonText);
    return {
      mode: parsed.mode === 'actions' ? 'actions' : 'answer',
      reply: String(parsed.reply || '').trim(),
      actions: Array.isArray(parsed.actions) ? parsed.actions.map((a) => String(a || '').trim()).filter(Boolean) : [],
      modelUsed: ollamaModel || cfg.apiModel || 'api',
    };
  } catch {
    return null;
  }
}

module.exports = {
  getJarvisConfig,
  setJarvisConfig,
  getJarvisStatus,
  redactSensitiveText,
  isRiskyUiOrOsAction,
  setPendingConfirmation,
  getPendingConfirmation,
  clearPendingConfirmation,
  isDangerousShellCommand,
  tryBuiltInOsAndCmdTask,
  planWithJarvisLLM,
};
