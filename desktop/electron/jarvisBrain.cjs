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
  '    - "press <hotkey>" / "close <app>" / "minimize <app>" / "maximize <app>"',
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
  const recentHistory = Array.isArray(history) ? history.slice(-4) : [];
  const chatMessages = [
    { role: 'system', content: JARVIS_SYSTEM_PROMPT },
    ...recentHistory.flatMap((turn) => [
      { role: 'user', content: String(turn.user || '') },
      { role: 'assistant', content: String(turn.assistant || '') },
    ]),
    { role: 'user', content: userText },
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
  isDangerousShellCommand,
  tryBuiltInOsAndCmdTask,
  planWithJarvisLLM,
};
