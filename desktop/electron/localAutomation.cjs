/**
 * LOCAL WIN32 & MULTI-COMMAND AUTOMATION ENGINE (Electron Main Process)
 * =====================================================================
 * Executes typography-tolerant, multi-step, typing, copy/paste, AI prompting,
 * and arbitrary website destination tasks natively on Windows using ShellExecute
 * + Win32 SendInput/Clipboard via Base64-encoded STA PowerShell, even when the
 * optional Python FastAPI backend (port 8000) is offline or unavailable.
 */

const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { execFile, exec } = require('child_process');
const { APP_REGISTRY, launchApp } = require('./appLauncher.cjs');
const {
  getJarvisConfig,
  setJarvisConfig,
  tryBuiltInOsAndCmdTask,
  planWithJarvisLLM,
  redactSensitiveText,
  isRiskyUiOrOsAction,
  setPendingConfirmation,
  getPendingConfirmation,
  clearPendingConfirmation,
} = require('./jarvisBrain.cjs');

const PS_EXE_PATH = process.platform === 'win32'
  ? `${process.env.SystemRoot || 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
  : 'powershell.exe';

const WIN32_HELPER_PS1 = path.join(__dirname, 'win32Helper.ps1');
const OCR_PS1 = path.join(__dirname, 'ocr.ps1');

const TYPO_CONNECTORS = {
  adn: 'and',
  nad: 'and',
  abd: 'and',
  thne: 'then',
  tehn: 'then',
  thn: 'then',
};

const TYPO_VERBS = {
  opne: 'open',
  opn: 'open',
  oepn: 'open',
  opem: 'open',
  lauch: 'launch',
  launh: 'launch',
  launc: 'launch',
  lnch: 'launch',
  strt: 'start',
  statr: 'start',
  satrt: 'start',
  tpye: 'type',
  teyp: 'type',
  teype: 'type',
  tyep: 'type',
  typr: 'type',
  tye: 'type',
  typ: 'type',
  tyo: 'type',
  wirte: 'write',
  wriet: 'write',
  wtire: 'write',
  wrte: 'write',
  enetr: 'enter',
  entet: 'enter',
  serch: 'search',
  saerch: 'search',
  seach: 'search',
  srch: 'search',
  paly: 'play',
  plya: 'play',
  playe: 'play',
  aks: 'ask',
  sak: 'ask',
  psate: 'paste',
  paset: 'paste',
  patse: 'paste',
  pste: 'paste',
  coyp: 'copy',
  cpoy: 'copy',
  coopy: 'copy',
  clsoe: 'close',
  colse: 'close',
  clse: 'close',
  vist: 'visit',
  vsit: 'visit',
};

const TYPO_TARGETS = {
  notpad: 'notepad',
  notepd: 'notepad',
  noteapd: 'notepad',
  notepda: 'notepad',
  notepad: 'notepad',
  calclator: 'calculator',
  calculater: 'calculator',
  caluclator: 'calculator',
  youtbe: 'youtube',
  yuotube: 'youtube',
  yotube: 'youtube',
  chorme: 'chrome',
  chrone: 'chrome',
  whastapp: 'whatsapp',
  whatapp: 'whatsapp',
  gamil: 'gmail',
  gmal: 'gmail',
  mial: 'mail',
  emial: 'email',
  chagpt: 'chatgpt',
  chatgtp: 'chatgpt',
};

const PAYLOAD_VERBS = new Set(['type', 'write', 'enter', 'ask', 'tell', 'prompt']);
const ACTION_BREAK_VERBS = new Set([
  'open', 'launch', 'start', 'run', 'play', 'stream', 'search', 'find',
  'ask', 'tell', 'prompt', 'go', 'visit', 'navigate', 'press', 'hit',
  'copy', 'paste', 'message', 'send', 'close', 'type', 'write', 'enter',
  'click', 'scroll', 'check', 'startup', 'top', 'clean', 'clear', 'calculate', 'solve', 'do', 'add', 'multiply', 'divide', 'subtract',
]);

const DEFAULT_TYPED_SAMPLE =
  'Hello from OmniCompanion!\n' +
  'Your AI Desktop Companion is ready to help with your daily tasks.\n' +
  'Have a productive and awesome day!';

// Interactive multi-turn conversation & context state (preserves last target/AI/history)
const conversationState = {
  lastTarget: null,
  lastAiSource: null,
  history: [],
};

function rememberTarget(info) {
  if (!info || info.kind === 'active') return;
  conversationState.lastTarget = info;
  if (info.isAiWeb) {
    conversationState.lastAiSource = info;
  }
}

function resolveWithContext(rawTarget) {
  const clean = String(rawTarget || '').trim().toLowerCase();
  if (['it', 'that', 'this', 'this app', 'that app', 'that window', 'same window'].includes(clean)) {
    return conversationState.lastTarget || resolveTargetInfo('active_window');
  }
  return resolveTargetInfo(rawTarget);
}

function buildFollowUpSuggestions(clauses, results) {
  if (results.some((r) => r && r.requiresConfirmation)) {
    return ['Yes', 'Cancel'];
  }
  const explicitSug = results.map((r) => r && r.customSuggestions).find((s) => Array.isArray(s) && s.length);
  if (explicitSug) return explicitSug;

  const isPureChatOrTelemetry = results.length > 0 && results.every((r) => r && r.isChat);
  if (isPureChatOrTelemetry) {
    return ["What's on my screen", 'System status', 'Open Notepad and type hello'];
  }

  const actedId = results.map((r) => r && r.actedTargetId).find(Boolean);
  if (results.some((r) => String(r.displayName || '').includes('Diagnostics') || String(r.displayName || '').includes('Battery'))) {
    return ['Check IP', 'Open Task Manager', 'Startup apps and top apps'];
  }
  if (actedId === 'notepad') {
    return ['Type Hello World in it', 'Paste in it', 'Close it'];
  }
  if (actedId && ['chatgpt', 'gemini', 'claude'].includes(actedId)) {
    return ['Copy from GPT and paste at Gmail', 'Copy from GPT and paste at Notepad', 'Close it'];
  }
  if (actedId) {
    const last = conversationState.lastTarget;
    const label = (last && last.displayName) || actedId;
    return [`Minimize ${label}`, 'Take a screenshot', `Close ${label}`];
  }
  return ['System status', 'Open File Explorer', 'Open Notepad and type hello'];
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function escapePsSingle(str) {
  return String(str ?? '').replace(/'/g, "''");
}

function toBase64Utf8(str) {
  return Buffer.from(String(str ?? ''), 'utf8').toString('base64');
}

/**
 * Runs a PowerShell script via a temporary UTF-8 (BOM) `.ps1` file with `-STA -File`
 * so script length never hits the 32KB CreateProcessW limit (`ENAMETOOLONG`), avoids
 * `-WindowStyle Hidden -EncodedCommand` EPERM spawn issues, and catches spawn errors cleanly.
 */
function runPowerShellEncodedSta(scriptText, timeoutMs = 10000) {
  return new Promise((resolve) => {
    const token = crypto.randomBytes(6).toString('hex');
    const tmpFile = path.join(os.tmpdir(), `omni_ps_${process.pid}_${token}.ps1`);
    let settled = false;

    const cleanup = () => {
      try {
        if (fs.existsSync(tmpFile)) fs.unlinkSync(tmpFile);
      } catch {}
    };

    const done = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    try {
      fs.writeFileSync(tmpFile, '\uFEFF' + String(scriptText || ''), 'utf8');
    } catch (writeErr) {
      done({ ok: false, stdout: '', stderr: writeErr && writeErr.message ? writeErr.message : 'Failed to write temp ps1' });
      return;
    }

    const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', tmpFile];

    const runViaExecFallback = () => {
      try {
        const child = exec(
          `"${PS_EXE_PATH}" -NoProfile -ExecutionPolicy Bypass -STA -File "${tmpFile}"`,
          { windowsHide: true, timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 },
          (err, stdout, stderr) => {
            if (err) {
              done({ ok: false, stdout: (stdout || '').trim(), stderr: (stderr || err.message || '').trim() });
              return;
            }
            done({ ok: true, stdout: (stdout || '').trim(), stderr: (stderr || '').trim() });
          }
        );
        child.on('error', (err) => {
          done({ ok: false, stdout: '', stderr: (err && err.message) || 'PowerShell exec error' });
        });
      } catch (execErr) {
        done({ ok: false, stdout: '', stderr: (execErr && execErr.message) || 'PowerShell exec threw' });
      }
    };

    try {
      const child = execFile(
        PS_EXE_PATH,
        args,
        { windowsHide: true, timeout: timeoutMs, maxBuffer: 2 * 1024 * 1024 },
        (err, stdout, stderr) => {
          if (err && (err.code === 'EPERM' || err.code === 'ENOENT')) {
            runViaExecFallback();
            return;
          }
          if (err) {
            done({ ok: false, stdout: (stdout || '').trim(), stderr: (stderr || err.message || '').trim() });
            return;
          }
          done({ ok: true, stdout: (stdout || '').trim(), stderr: (stderr || '').trim() });
        }
      );
      child.on('error', (err) => {
        if (err && (err.code === 'EPERM' || err.code === 'ENOENT')) {
          runViaExecFallback();
          return;
        }
        done({ ok: false, stdout: '', stderr: (err && err.message) || 'PowerShell execFile error' });
      });
    } catch (spawnErr) {
      if (spawnErr && (spawnErr.code === 'EPERM' || spawnErr.code === 'ENOENT')) {
        runViaExecFallback();
        return;
      }
      done({ ok: false, stdout: '', stderr: (spawnErr && spawnErr.message) || 'PowerShell spawn threw' });
    }
  });
}

/**
 * Normalizes multi-word aliases and fast-typing typos in verbs, connectors,
 * and well-known app names without corrupting free-form text/prompts.
 */
function normalizeCommandTypos(rawText) {
  if (!rawText || typeof rawText !== 'string') return '';
  let text = rawText.trim().replace(/\s+/g, ' ');
  // Multi-word common aliases
  text = text
    .replace(/\bnote\s+pad\b/gi, 'notepad')
    .replace(/\bchat\s+gpt\b/gi, 'chatgpt')
    .replace(/\byou\s+tube\b/gi, 'youtube')
    .replace(/\bwhats\s+app\b/gi, 'whatsapp');

  const tokens = text.split(' ');
  const out = [];
  let inPayload = false;
  let expectVerb = true;

  for (let idx = 0; idx < tokens.length; idx += 1) {
    const tok = tokens[idx];
    if (!tok) continue;

    let trailing = '';
    let core = tok;
    while (core.length > 0 && (core.endsWith(',') || core.endsWith(';'))) {
      trailing = core[core.length - 1] + trailing;
      core = core.slice(0, -1);
    }

    let low = core.toLowerCase();

    if (inPayload && (low === 'and' || low === 'adn' || low === 'nad' || low === 'then' || low === 'thne' || low === 'tehn')) {
      const nextRaw = idx + 1 < tokens.length ? tokens[idx + 1].toLowerCase().replace(/[,;:]+$/, '') : '';
      const nextNorm = TYPO_VERBS[nextRaw] || TYPO_TARGETS[nextRaw] || nextRaw;
      if (ACTION_BREAK_VERBS.has(nextNorm) || nextNorm === 'paste' || nextNorm === 'copy') {
        inPayload = false;
        expectVerb = true;
      }
    }

    if (!inPayload) {
      if (TYPO_CONNECTORS[low]) {
        core = TYPO_CONNECTORS[low];
        low = core;
        expectVerb = true;
      } else if (expectVerb && TYPO_VERBS[low]) {
        core = TYPO_VERBS[low];
        low = core;
        expectVerb = false;
      } else if (TYPO_TARGETS[low]) {
        core = TYPO_TARGETS[low];
        low = core;
        expectVerb = false;
      } else if (low === 'and' || low === 'then' || low === 'next' || low === '&' || trailing.startsWith(',') || trailing.startsWith(';')) {
        expectVerb = true;
      } else if (!['please', 'can', 'you', 'could'].includes(low)) {
        expectVerb = false;
      }

      if (PAYLOAD_VERBS.has(low)) {
        inPayload = true;
      }
    } else if (
      trailing.includes(';') ||
      (trailing.endsWith(',') &&
        idx + 1 < tokens.length &&
        ACTION_BREAK_VERBS.has(
          TYPO_VERBS[tokens[idx + 1].toLowerCase().replace(/[,;:]+$/, '')] ||
            tokens[idx + 1].toLowerCase().replace(/[,;:]+$/, '')
        ))
    ) {
      inPayload = false;
      expectVerb = true;
    }

    out.push(core + trailing);
  }

  return out.join(' ');
}

/**
 * Resolves a human destination/source name ("notepad", "gpt", "docs.google.com",
 * "gmail", "reddit.com/r/python") into launch & Win32 window-title hints.
 */
function resolveTargetInfo(rawTarget) {
  let cleaned = String(rawTarget || '').trim();
  cleaned = cleaned.replace(/^the\s+/i, '').trim();
  cleaned = cleaned.replace(/\bnote\s+pad\b/gi, 'notepad').replace(/\bchat\s+gpt\b/gi, 'chatgpt');
  const low = cleaned.toLowerCase();

  if (!low || low === 'active_window' || low === 'current window' || low === 'here') {
    return { kind: 'active', id: 'active_window', displayName: 'Active Window', windowHints: [] };
  }

  if (['gpt', 'chatgpt', 'chat gpt', 'openai'].includes(low)) {
    return {
      kind: 'web',
      id: 'chatgpt',
      displayName: 'ChatGPT',
      webUrl: 'https://chatgpt.com',
      isAiWeb: true,
      windowHints: ['ChatGPT'],
    };
  }
  if (low === 'gemini' || low === 'bard' || low === 'google gemini') {
    return {
      kind: 'web',
      id: 'gemini',
      displayName: 'Google Gemini',
      webUrl: 'https://gemini.google.com',
      isAiWeb: true,
      windowHints: ['Gemini'],
    };
  }
  if (low === 'claude') {
    return {
      kind: 'web',
      id: 'claude',
      displayName: 'Claude',
      webUrl: 'https://claude.ai',
      isAiWeb: true,
      windowHints: ['Claude'],
    };
  }

  const mapped = TYPO_TARGETS[low] || low;
  const entry = APP_REGISTRY.find(
    (a) => a.id === mapped || (a.aliases && a.aliases.includes(mapped))
  );

  if (entry) {
    const hints = [entry.displayName, entry.id];
    if (entry.id === 'notepad') hints.push('Untitled');
    if (entry.id === 'vscode') hints.push('Visual Studio Code');
    return {
      kind: entry.type === 'web' ? 'web' : 'app',
      id: entry.id,
      displayName: entry.displayName,
      webUrl: entry.webUrl || entry.fallbackUrl || null,
      isAiWeb: ['chatgpt', 'gemini', 'claude', 'copilot'].includes(entry.id),
      windowHints: hints,
    };
  }

  // Explicit URL or website domain (e.g. docs.google.com, reddit.com, notion.so, http://...)
  if (/^(https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+(\/[^\s]*)?$/i.test(cleaned)) {
    const url = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
    let host = cleaned.replace(/^https?:\/\//i, '').split('/')[0];
    const parts = host.split('.').filter((p) => p !== 'www');
    const rootHint = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
    const extraHints = [host];
    if (rootHint && rootHint.length >= 2) extraHints.push(rootHint);
    if (host.includes('docs.google')) extraHints.push('Google Docs');
    if (host.includes('mail.google')) extraHints.push('Gmail');
    if (host.includes('notion.')) extraHints.push('Notion');
    return {
      kind: 'url',
      id: host,
      displayName: host,
      webUrl: url,
      isAiWeb: /chatgpt|openai|gemini|claude|perplexity/i.test(host),
      windowHints: extraHints,
    };
  }

  return {
    kind: 'window',
    id: mapped,
    displayName: cleaned,
    webUrl: null,
    isAiWeb: /gpt|gemini|claude/i.test(mapped),
    windowHints: [cleaned],
  };
}

/**
 * Loads the external Win32 C# helper module (`win32Helper.ps1`) cleanly so
 * `-EncodedCommand` arguments stay short and never hit Windows' 32KB command-line limit.
 */
const WIN32_CSHARP_TYPE = `. '${WIN32_HELPER_PS1.replace(/'/g, "''")}'`;

async function focusWindowByHints(hints, maxAttempts = 12, intervalMs = 250) {
  const hintArrayPs = hints
    .filter(Boolean)
    .map((h) => `'${escapePsSingle(h)}'`)
    .join(',');
  if (!hintArrayPs) return true;

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const script = `
${WIN32_CSHARP_TYPE}
$hWnd = [VertexWin32]::FindWindowByHints(@(${hintArrayPs}))
if ($hWnd -ne [IntPtr]::Zero) {
  [void][VertexWin32]::FocusHwnd($hWnd)
  Write-Output 'FOCUSED'
} else {
  Write-Output 'NOT_FOUND'
}
`;
    const res = await runPowerShellEncodedSta(script, 6000);
    if (res.ok && res.stdout.includes('FOCUSED')) {
      return true;
    }
    if (attempt < maxAttempts - 1) {
      await sleep(intervalMs);
    }
  }
  return false;
}

/**
 * Ensures target (native app, web app, or explicit domain URL) is open and focused.
 */
async function ensureTargetFocused(targetInfo) {
  if (!targetInfo || targetInfo.kind === 'active') return true;

  let focused = await focusWindowByHints(targetInfo.windowHints, 2, 200);
  if (focused) return true;

  if (targetInfo.kind === 'app' || targetInfo.kind === 'web') {
    await launchApp(targetInfo.id);
    await sleep(targetInfo.kind === 'web' ? 2200 : 1200);
    focused = await focusWindowByHints(targetInfo.windowHints, 16, 250);
    return focused;
  }

  if (targetInfo.kind === 'url' && targetInfo.webUrl) {
    await launchApp('chrome', {});
    // Also open explicit URL directly via ShellExecute
    await runPowerShellEncodedSta(
      `Start-Process '${escapePsSingle(targetInfo.webUrl)}'`,
      4000
    );
    await sleep(2400);
    focused = await focusWindowByHints(targetInfo.windowHints, 10, 250);
    return focused;
  }

  return false;
}

/**
 * Types or pastes UTF-8 text safely into targetInfo:
 * - For short non-clipboard typing (<= 200 chars), types via Win32 SendInput(KEYEVENTF_UNICODE).
 * - For longer text or clipboard pastes, writes UTF-8 text to Clipboard and sends Ctrl+V.
 * - For Notepad, verifies editor readiness & text insertion with automatic Ctrl+V retry.
 */
async function pasteTextToTarget(targetInfo, text, options = {}) {
  const { pressEnter = false, pasteExistingClipboard = false } = options;
  await ensureTargetFocused(targetInfo);
  await sleep(200);

  const hintArrayPs = (targetInfo && targetInfo.windowHints ? targetInfo.windowHints : [])
    .filter(Boolean)
    .map((h) => `'${escapePsSingle(h)}'`)
    .join(',');

  const strText = String(text || '');
  const isCalcTarget = Boolean(targetInfo && targetInfo.id === 'calculator');
  const isNotepadTarget = Boolean(targetInfo && targetInfo.id === 'notepad');
  const useDirectUnicode = !pasteExistingClipboard && isCalcTarget && strText.length > 0 && strText.length <= 200;
  const textB64 = pasteExistingClipboard ? '' : toBase64Utf8(strText);

  const script = `
Add-Type -AssemblyName System.Windows.Forms, UIAutomationClient, UIAutomationTypes
${WIN32_CSHARP_TYPE}
$h = [IntPtr]::Zero
$txt = ''
${
  hintArrayPs
    ? `$h = [VertexWin32]::FindWindowByHints(@(${hintArrayPs}))
if ($h -eq [IntPtr]::Zero) {
  Write-Output 'TARGET_NOT_FOUND'
  exit 0
}
[void][VertexWin32]::FocusHwnd($h)
Start-Sleep -Milliseconds 180`
    : `$h = [VertexWin32]::GetFrontExternalHwnd()
if ($h -ne [IntPtr]::Zero) {
  [void][VertexWin32]::FocusHwnd($h)
  Start-Sleep -Milliseconds 150
}`
}
$typed = $false
${
  pasteExistingClipboard
    ? `if ($h -ne [IntPtr]::Zero -and [VertexWin32]::PasteToEditorChild($h)) {
  $typed = $true
} else {
  Start-Sleep -Milliseconds 90
  [VertexWin32]::SendCtrlKey(0x56)
  $typed = $true
}`
    : `$bytes = [System.Convert]::FromBase64String('${textB64}')
$txt = [System.Text.Encoding]::UTF8.GetString($bytes)
if ($txt.Length -gt 0) {
  ${
    useDirectUnicode
      ? `$typed = [VertexWin32]::TypeUnicodeText($txt, 25)`
      : `[System.Windows.Forms.Clipboard]::SetText($txt)
  Start-Sleep -Milliseconds 90
  if ($h -ne [IntPtr]::Zero -and [VertexWin32]::PasteToEditorChild($h)) {
    $typed = $true
  } else {
    Start-Sleep -Milliseconds 70
    [VertexWin32]::SendCtrlKey(0x56)
    $typed = $true
  }`
  }
}`
}
${pressEnter ? 'Start-Sleep -Milliseconds 250\n[VertexWin32]::PressEnter()' : ''}
${
  isNotepadTarget
    ? `Start-Sleep -Milliseconds 200
$hasText = $false
if ($h -ne [IntPtr]::Zero) {
  try {
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($h)
    $tpCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::IsTextPatternAvailableProperty, $true)
    $docs = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $tpCond)
    for ($i = 0; $i -lt $docs.Count; $i++) {
      try {
        $pat = $docs.Item($i).GetCurrentPattern([System.Windows.Automation.TextPattern]::Pattern)
        $docStr = $pat.DocumentRange.GetText(-1)
        if ($docStr -and (-not $txt -or $docStr.Contains($txt))) { $hasText = $true; break }
      } catch {}
    }
  } catch {}
  if (-not $hasText) { $hasText = [VertexWin32]::VerifyEditorHasText($h) }
}
if (-not $hasText -and -not $typed) {
  Write-Output 'NOT_TYPED'
  exit 0
}`
    : ''
}
Write-Output 'PASTED'
`;
  const res = await runPowerShellEncodedSta(script, 11000);
  return res.ok && res.stdout.includes('PASTED');
}

/**
 * Copies selection (or full AI chat output cleaned of sidebar/footer chrome) from srcInfo.
 */
async function copyFromTarget(srcInfo, options = {}) {
  const { isAiCapture = false, promptSent = '' } = options;
  await ensureTargetFocused(srcInfo);
  await sleep(220);

  const hintArrayPs = (srcInfo && srcInfo.windowHints ? srcInfo.windowHints : [])
    .filter(Boolean)
    .map((h) => `'${escapePsSingle(h)}'`)
    .join(',');

  const script = `
Add-Type -AssemblyName System.Windows.Forms
${WIN32_CSHARP_TYPE}
${
  hintArrayPs
    ? `$h = [VertexWin32]::FindWindowByHints(@(${hintArrayPs}))\nif ($h -ne [IntPtr]::Zero) { [void][VertexWin32]::FocusHwnd($h); Start-Sleep -Milliseconds 180 }`
    : ''
}
$prev = ''
try { $prev = [System.Windows.Forms.Clipboard]::GetText() } catch {}
try { [System.Windows.Forms.Clipboard]::Clear() } catch {}
Start-Sleep -Milliseconds 60
${isAiCapture ? '[VertexWin32]::SendCtrlKey(0x41)\nStart-Sleep -Milliseconds 150\n' : ''}[VertexWin32]::SendCtrlKey(0x43)
Start-Sleep -Milliseconds 220
$copied = ''
try { $copied = [System.Windows.Forms.Clipboard]::GetText() } catch {}
if ([string]::IsNullOrWhiteSpace($copied)) {
  [VertexWin32]::SendCtrlKey(0x41)
  Start-Sleep -Milliseconds 150
  [VertexWin32]::SendCtrlKey(0x43)
  Start-Sleep -Milliseconds 220
  try { $copied = [System.Windows.Forms.Clipboard]::GetText() } catch {}
}
if ([string]::IsNullOrWhiteSpace($copied) -and -not [string]::IsNullOrWhiteSpace($prev)) {
  $copied = $prev
  try { [System.Windows.Forms.Clipboard]::SetText($copied) } catch {}
}
[System.Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes([string]$copied))
`;
  const res = await runPowerShellEncodedSta(script, 9000);
  let text = '';
  if (res.ok && res.stdout) {
    try {
      text = Buffer.from(res.stdout.split(/\r?\n/).pop().trim(), 'base64').toString('utf8');
    } catch {
      text = '';
    }
  }

  if (text && (isAiCapture || (srcInfo && srcInfo.isAiWeb))) {
    text = cleanAiCapturedText(text, promptSent);
    const b64 = toBase64Utf8(text);
    await runPowerShellEncodedSta(
      `Add-Type -AssemblyName System.Windows.Forms\n$t = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))\nif ($t.Length -gt 0) { [System.Windows.Forms.Clipboard]::SetText($t) }`,
      4000
    );
  }

  return { ok: Boolean(text), text };
}

function cleanAiCapturedText(rawText, promptSent) {
  let text = String(rawText || '').trim();
  if (promptSent && text.includes(promptSent)) {
    text = text.split(promptSent).pop().trim();
  } else {
    const youSaidParts = text.split(/\r?\n\s*You said:\s*/i);
    if (youSaidParts.length > 1) {
      text = youSaidParts.pop().trim();
    }
  }
  // Strip leading speaker/thinking badges copied by Ctrl+A in ChatGPT / Gemini / Claude
  text = text
    .replace(/^(?:ChatGPT|Gemini|Claude|Copilot)\s+said:?\s*/i, '')
    .replace(/^Thought\s+for\s+[^\r\n]+\r?\n+/i, '')
    .trim();

  const splitFooter = text.split(
    /\r?\n\s*(?:(?:ChatGPT|Gemini|Claude|Copilot|Perplexity)\s+can\s+make\s+mistakes|Ask\s+anything|Message\s+(?:ChatGPT|Claude|Gemini)|Get\s+Plus|Tools\s*\r?\n)\b/i
  );
  return (splitFooter[0] || text).trim();
}

function extractEmailSubjectAndBody(rawBody, fallbackTopic) {
  let body = String(rawBody || '').trim();
  let subject = '';
  const lines = body.split(/\r?\n/);
  const subIdx = lines.findIndex((l) => /^\*{0,2}Subject\*{0,2}\s*:/i.test(l.trim()));
  if (subIdx !== -1) {
    subject = lines[subIdx]
      .replace(/^\s*\*{0,2}Subject\*{0,2}\s*:\s*\*{0,2}/i, '')
      .replace(/\*+$/g, '')
      .trim();
    lines.splice(subIdx, 1);
    while (lines.length && !lines[0].trim()) lines.shift();
    body = lines.join('\n').trim();
  }
  if (!subject) {
    if (/\bleave\b/i.test(fallbackTopic) || /\bleave\b/i.test(body)) {
      subject = 'Leave Application';
    } else {
      subject = 'Drafted Email';
    }
  }
  return { subject, body };
}

async function openGmailComposeWithDraft({ to = '', subject = '', body = '' }) {
  const cleanBody = String(body || '').trim();
  if (cleanBody) {
    const b64 = toBase64Utf8(cleanBody);
    await runPowerShellEncodedSta(
      `Add-Type -AssemblyName System.Windows.Forms\n$t = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${b64}'))\nif ($t.Length -gt 0) { [System.Windows.Forms.Clipboard]::SetText($t) }`,
      4000
    );
  }
  const params = new URLSearchParams({ view: 'cm', fs: '1', su: subject || 'Drafted Email' });
  if (to) params.set('to', to);
  const useUrlBody = cleanBody && cleanBody.length <= 1500;
  if (useUrlBody) {
    params.set('body', cleanBody);
  }
  const composeUrl = `https://mail.google.com/mail/?${params.toString()}`;
  await runPowerShellEncodedSta(`Start-Process '${escapePsSingle(composeUrl)}'`, 5000);
  if (!useUrlBody && cleanBody) {
    await sleep(3200);
    const gmailTarget = resolveTargetInfo('gmail');
    await pasteTextToTarget(gmailTarget, cleanBody, { pressEnter: false });
  }
  return true;
}

/**
 * Parses natural AI->copy->paste workflows including:
 * - "ask gpt to write a leave mail and paste in mail"
 * - "type in gpt write a leave mail and get info and paste in mail"
 * - "type leave mail in gpt and paste in gmail"
 * - "open gpt and type write a leave mail and get response and paste at mail"
 */
function parseAiWorkflowCommand(text) {
  const aiGroup = '(chatgpt|chat\\s*gpt|gpt|gemini|google\\s*gemini|claude)';
  const patterns = [
    new RegExp(`^(?:(?:please|can you|could you)\\s+)?(?:open|launch|start|go\\s+to|visit)\\s+(?:the\\s+)?${aiGroup}\\s+and\\s+(?:ask|type|write|enter|prompt|tell(?:\\s+it)?(?:\\s+to)?)\\s+(.+)$`, 'i'),
    new RegExp(`^(?:(?:please|can you|could you)\\s+)?(?:ask|tell|prompt)\\s+(?:the\\s+)?${aiGroup}\\s+(?:to\\s+)?(.+)$`, 'i'),
    new RegExp(`^(?:(?:please|can you|could you)\\s+)?(?:type|write|enter|ask|search)\\s+(?:in|into|on|at)\\s+(?:the\\s+)?${aiGroup}\\s+(?:to\\s+|about\\s+|for\\s+)?(.+)$`, 'i'),
    new RegExp(`^(?:(?:please|can you|could you)\\s+)?(?:type|write|draft|compose|generate|ask(?:\\s+(?:about|for))?)\\s+(.+?)\\s+(?:in|into|on|using|from)\\s+(?:the\\s+)?${aiGroup}((?:\\s+(?:and|then)\\s+.+)?)$`, 'i'),
  ];

  let rawAi = null;
  let rest = null;
  let fromTopicPattern = false;
  for (let i = 0; i < patterns.length; i += 1) {
    const m = text.match(patterns[i]);
    if (m) {
      if (i === 3) {
        rawAi = m[2];
        rest = `${m[1]} ${m[3] || ''}`.trim();
        fromTopicPattern = true;
      } else {
        rawAi = m[1];
        rest = m[2].trim();
      }
      break;
    }
  }
  if (!rawAi || !rest) return null;

  let promptBody = rest.replace(/[?.!]+$/, '').trim();
  const recipientMatch = promptBody.match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
  const recipientEmail = recipientMatch ? recipientMatch[0] : '';

  let destRaw = null;
  const pasteChain = promptBody.match(
    /\s+(?:and|then)\s+(?:paste|put|send)\s+(?:it\s+)?(?:in|into|to|at|on|via)\s+([a-z0-9_.\-/: ]+?)(?:\s+like\b.*)?$/i
  );
  if (pasteChain) {
    destRaw = pasteChain[1].trim();
    promptBody = promptBody.slice(0, pasteChain.index).trim();
  }

  // Strip intermediate capture phrases like "and get info" / "and copy it"
  let changed = true;
  while (changed) {
    changed = false;
    const stripped = promptBody.replace(
      /\s+(?:and|then)\s+(?:get\s+(?:the\s+)?(?:info|information|response|reply|output|text|answer|it)|copy(?:\s+(?:it|that|the\s+(?:response|reply|output|text|info)))?)\s*$/i,
      ''
    );
    if (stripped !== promptBody) {
      promptBody = stripped.trim();
      changed = true;
    }
  }

  // Normalize "leve mail" -> "leave mail" before prompting AI
  promptBody = promptBody.replace(/\bleve(?=\s+(?:mail|e-?mail|letter|application|request|note)\b)/gi, 'leave');
  if (fromTopicPattern && promptBody && !/^(?:write|draft|create|generate|explain|summarize|give|make|compose|list)\b/i.test(promptBody)) {
    promptBody = `write ${/^(?:a|an|the|some|my)\b/i.test(promptBody) ? '' : 'a '}${promptBody}`;
  }

  if (!destRaw && /\b(?:e-?mail|mail|gmail)\b/i.test(promptBody)) {
    destRaw = 'gmail';
  }

  return {
    aiInfo: resolveTargetInfo(rawAi),
    promptBody,
    destTarget: destRaw ? resolveTargetInfo(destRaw) : null,
    recipientEmail,
  };
}

function resolveSampleOrLiteralText(rawContent) {
  const trimmed = String(rawContent || '').trim();
  if (
    /^(?:an?\s+)?(?:few\s+lines|something|anything|a\s+(?:short\s+)?note|some\s+text)(?:\s+(?:on\s+yo?ur\s+own|for\s+me|yourself))?$/i.test(
      trimmed
    )
  ) {
    return DEFAULT_TYPED_SAMPLE;
  }
  return trimmed;
}

const DURATION_WORD_NUMS = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5,
  six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11,
  twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60,
};

function parseDurationAndStrip(clauseText) {
  let cleaned = String(clauseText || '').trim();
  const halfHr = cleaned.match(/\s+for\s+half\s+(?:an\s+)?hours?\b/i);
  if (halfHr) {
    return {
      durationSeconds: 1800,
      cleaned: cleaned.replace(halfHr[0], '').trim(),
    };
  }
  const m = cleaned.match(
    /\s+(?:for|about)\s+(\d+|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|twenty|thirty|forty|fifty|sixty)\s*(seconds?|secs?|s|minutes?|mins?|m|hours?|hrs?|h)\b/i
  );
  if (!m) return { durationSeconds: 0, cleaned };
  const rawNum = m[1].toLowerCase();
  const num = /^\d+$/.test(rawNum) ? parseInt(rawNum, 10) : (DURATION_WORD_NUMS[rawNum] || 1);
  const unit = m[2].toLowerCase();
  let multiplier = 60;
  if (unit.startsWith('s')) multiplier = 1;
  else if (unit.startsWith('h')) multiplier = 3600;
  return {
    durationSeconds: num * multiplier,
    cleaned: cleaned.replace(m[0], '').trim(),
  };
}

const VK_MAP = {
  ctrl: 0x11, control: 0x11,
  alt: 0x12, menu: 0x12,
  shift: 0x10,
  win: 0x5B, windows: 0x5B,
  enter: 0x0D, return: 0x0D,
  tab: 0x09, esc: 0x1B, escape: 0x1B,
  space: 0x20, backspace: 0x08, delete: 0x2E, del: 0x2E,
  up: 0x26, down: 0x28, left: 0x25, right: 0x27,
  home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22,
  f1: 0x70, f2: 0x71, f3: 0x72, f4: 0x73, f5: 0x74, f11: 0x7A, f12: 0x7B,
  prtsc: 0x2C, printscreen: 0x2C,
  volume_mute: 0xAD, volume_down: 0xAE, volume_up: 0xAF,
  media_next: 0xB0, media_prev: 0xB1, media_play_pause: 0xB3,
};

function resolveVkCode(token) {
  const k = String(token || '').toLowerCase().trim();
  if (VK_MAP[k]) return VK_MAP[k];
  if (k.length === 1) {
    const code = k.toUpperCase().charCodeAt(0);
    if ((code >= 48 && code <= 57) || (code >= 65 && code <= 90)) return code;
  }
  return null;
}

async function sendWin32Hotkey(tokens) {
  const codes = tokens.map(resolveVkCode).filter(Boolean);
  if (!codes.length) return false;
  const byteArr = codes.map((c) => `[byte]${c}`).join(',');
  const script = `
${WIN32_CSHARP_TYPE}
[VertexWin32]::SendKeyCombo(@(${byteArr}))
Write-Output 'HOTKEY_OK'
`;
  const res = await runPowerShellEncodedSta(script, 6000);
  return res.ok && res.stdout.includes('HOTKEY_OK');
}

/**
 * Splits compound multitasking commands cleanly into ordered clauses without
 * breaking cohesive flows like "open notepad and type hi", "copy from gpt and paste at mail",
 * or "type in gpt write leave mail and get info and paste in mail".
 */
function splitCompoundClauses(normalizedText) {
  const splitRegex =
    /\s*(?:;|&&|\bthen\b|\bafter\s+that\b|\band\s+also\b|\bnext\b|,(?=\s*(?:and\s+)?(?:open|launch|start|run|play|stream|watch|scroll|search|find|ask|tell|prompt|type|write|enter|copy|paste|visit|go\s+to|navigate|close|minimize|maximize|mute|unmute|press|hit|click|take\s+(?:a\s+)?screenshot|screenshot|volume|brightness|startup\s+apps?|top\s+apps?|clean\s+temp|clear\s+temp|pause|resume|next\s+(?:song|track|video)|check|lock|message|send|do\s+[\d.(]|calculate|solve)\b)|\band\s+(?=(?:open|launch|start|run|play|stream|watch|scroll|search|find|look\s+up|ask|tell|prompt|go\s+to|visit|navigate|copy|close|minimize|maximize|mute|unmute|press|hit|click|double\s+click|right\s+click|take\s+(?:a\s+)?screenshot|screenshot|volume|brightness|startup\s+apps?|top\s+apps?|memory\s+(?:hogs|usage)|heavy\s+apps?|clean\s+temp|clear\s+temp|what(?:'s|\s+is)\s+on\s+(?:my\s+|the\s+)?screen|read\s+(?:my\s+|the\s+)?screen|pause|resume|next\s+(?:song|track|video)|check|lock|message|send|do\s+[\d.(]|calculate|solve|add\s+\d|subtract\s+\d|multiply\s+\d|divide\s+\d|notepad|calculator|chrome|edge|paint|vscode|youtube|spotify|whatsapp|gmail|mail|settings|task\s+manager)\b))/i;

  let rawParts = normalizedText
    .split(splitRegex)
    .map((s) => s.replace(/^[,\s;]+|[,\s;]+$/g, '').trim())
    .filter(Boolean);

  // Expand shorthand lists like "open notepad, calculator, and chrome" across all split parts
  const expandedParts = [];
  let activeListVerb = '';
  for (const part of rawParts) {
    const sh = part.match(/^(?:(?:please|can you|could you)\s+)?(open|launch|start|close)\s+(.+)$/i);
    if (sh && !/\b(?:type|write|enter|ask|tell|prompt|play|search|paste|copy)\b/i.test(sh[2])) {
      const verb = sh[1];
      activeListVerb = verb;
      const items = sh[2].split(/\s*(?:,|\band\b|&)\s*/i).map((x) => x.trim()).filter(Boolean);
      if (items.length > 1) {
        const validCount = items.filter((it) => {
          const info = resolveTargetInfo(it);
          return info.kind === 'app' || info.kind === 'web' || info.kind === 'url';
        }).length;
        if (validCount >= 2) {
          expandedParts.push(...items.map((it) => `${verb} ${it}`));
          continue;
        }
      }
      expandedParts.push(part);
      continue;
    }
    const bareInfo = resolveTargetInfo(part);
    if (
      activeListVerb &&
      !/\s/.test(part) &&
      (bareInfo.kind === 'app' || bareInfo.kind === 'web' || bareInfo.kind === 'url')
    ) {
      expandedParts.push(`${activeListVerb} ${part}`);
    } else {
      activeListVerb = '';
      expandedParts.push(part);
    }
  }
  rawParts = expandedParts;

  // Re-combine genuine atomic pairs ("open notepad" + "type hi", "open gpt" + "ask/type ...")
  const merged = [];
  for (let i = 0; i < rawParts.length; i += 1) {
    const cur = rawParts[i];
    const nxt = rawParts[i + 1];
    if (nxt) {
      const openAi = cur.match(/^(?:(?:please|can you|could you)\s+)?(?:open|launch|start|go\s+to|visit)\s+(?:the\s+)?(chatgpt|chat\s*gpt|gpt|gemini|google\s*gemini|claude)$/i);
      const isAiAct = /^(?:ask|tell|prompt|type|write|enter)\b/i.test(nxt);
      if (openAi && isAiAct) {
        merged.push(`${cur} and ${nxt}`);
        i += 1;
        continue;
      }
      const openApp = cur.match(/^(?:(?:please|can you|could you)\s+)?(?:open|launch|start|run)\s+([a-z0-9_.\s-]+)$/i);
      const isBareType = /^(?:type|write|enter)\s+(.+)$/i.test(nxt) && !/\s+(?:in|into|inside|at)\s+[a-z0-9_.-]+$/i.test(nxt);
      if (openApp && isBareType) {
        merged.push(`${cur} and ${nxt}`);
        i += 1;
        continue;
      }
    }
    merged.push(cur);
  }
  return merged;
}

function isParallelLaunchClause(clause) {
  const t = clause.trim();
  if (parseAiWorkflowCommand(t)) return false;
  if (/^(?:(?:please|can you|could you)\s+)?(?:open|launch|start|run)\s+.+?\s+and\s+(?:type|write|enter)\s+/i.test(t)) return false;
  if (/^(?:copy|paste|type|write|enter|press|hit|close|minimize|maximize|mute|unmute|volume|pause|resume|next|prev|screenshot|message)\b/i.test(t)) return false;
  if (/\b(?:whatsapp)\b/i.test(t) && /\bsaying\b/i.test(t)) return false;
  return /^(?:(?:please|can you|could you)\s+)?(?:open|launch|start|run|go\s+to|visit|navigate|play|stream|watch|scroll|search|send\s+(?:an?\s+)?e-?mail)/i.test(t) ||
    /^(?:https?:\/\/)?[a-z0-9-]+(\.[a-z0-9-]+)+/i.test(t);
}

function safeEvalArithmetic(expr) {
  const clean = String(expr || '')
    .replace(/×/g, '*')
    .replace(/÷/g, '/')
    .replace(/\s+/g, '');
  if (!clean || !/^[\d.+\-*/()%^]+$/.test(clean) || !/\d/.test(clean)) return null;
  let pos = 0;
  function peek() { return clean[pos]; }
  function consume() { return clean[pos++]; }
  function parseExpr() {
    let left = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = consume();
      const right = parseTerm();
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }
  function parseTerm() {
    let left = parsePower();
    while (peek() === '*' || peek() === '/' || peek() === '%') {
      const op = consume();
      const right = parsePower();
      if ((op === '/' || op === '%') && right === 0) throw new Error('Division by zero');
      left = op === '*' ? left * right : op === '/' ? left / right : left % right;
    }
    return left;
  }
  function parsePower() {
    const base = parseFactor();
    if (peek() === '^') {
      consume();
      return Math.pow(base, parsePower());
    }
    return base;
  }
  function parseFactor() {
    if (peek() === '+' || peek() === '-') {
      const sign = consume();
      return sign === '-' ? -parseFactor() : parseFactor();
    }
    if (peek() === '(') {
      consume();
      const val = parseExpr();
      if (consume() !== ')') throw new Error('Unmatched parenthesis');
      return val;
    }
    const start = pos;
    let dots = 0;
    while (pos < clean.length && ((clean[pos] >= '0' && clean[pos] <= '9') || clean[pos] === '.')) {
      if (clean[pos] === '.') dots += 1;
      pos += 1;
    }
    if (pos === start || dots > 1) throw new Error('Invalid number');
    return Number(clean.slice(start, pos));
  }
  try {
    const value = parseExpr();
    if (pos !== clean.length || !Number.isFinite(value)) return null;
    const rounded = Number.isInteger(value) ? value : Number(value.toPrecision(10));
    return { expr: clean, value: rounded };
  } catch {
    return null;
  }
}

function parseMathCommand(rawText) {
  let s = String(rawText || '').trim().replace(/[?!.=]+$/g, '').trim();
  if (!s) return null;
  s = s
    .replace(/^(?:(?:please|can you|could you)\s+)?(?:do|calculate|compute|solve|eval(?:uate)?|what(?:'s|\s+is))\s+/i, '')
    .trim();
  const wordOps = s
    .replace(/^add\s+([\d.]+)\s+(?:and|with|to|\+)\s+([\d.]+)$/i, '$1+$2')
    .replace(/^subtract\s+([\d.]+)\s+from\s+([\d.]+)$/i, '$2-$1')
    .replace(/^multiply\s+([\d.]+)\s+(?:by|with|and)\s+([\d.]+)$/i, '$1*$2')
    .replace(/^divide\s+([\d.]+)\s+by\s+([\d.]+)$/i, '$1/$2')
    .replace(/\b(?:plus)\b/gi, '+')
    .replace(/\b(?:minus)\b/gi, '-')
    .replace(/\b(?:times|multiplied\s+by)\b/gi, '*')
    .replace(/\b(?:divided\s+by)\b/gi, '/');
  if (!/[+\-*/%^×÷]/.test(wordOps)) return null;
  return safeEvalArithmetic(wordOps);
}

function normalizeChatSlang(raw) {
  return String(raw || '')
    .trim()
    .replace(/\s+/g, ' ')
    .replace(/\bhru\b/gi, 'how are you')
    .replace(/\bwyd\b/gi, 'what are you doing')
    .replace(/\b(?:wsp|wassup|whassup|sup)\b/gi, 'what is up')
    .replace(/\b(?:thx|ty)\b/gi, 'thank you')
    .replace(/\b(?:pls|plz)\b/gi, 'please')
    .replace(/\bwat\b|\bwht\b/gi, 'what')
    .replace(/\bdoin\b/gi, 'doing')
    .replace(/\bu\b/gi, 'you')
    .replace(/\br\b/gi, 'are')
    .replace(/\bur\b/gi, 'your');
}

async function tryJarvisSystemOrChatClause(rawText) {
  const expanded = normalizeChatSlang(rawText);
  const low = expanded.replace(/[?!.]+$/g, '').toLowerCase();
  if (!low) return null;

  const cfg = getJarvisConfig();
  const userName = cfg.userName ? String(cfg.userName).trim() : '';
  const nameTag = userName ? `, ${userName}` : '';

  // 0. Personal Companion Memory ("my name is ...", "remember ...", "what is my name", "what do you remember")
  const nameSetMatch = expanded.match(/^(?:my\s+name\s+is|call\s+me|i\s+am|i'm)\s+([a-z][a-z0-9 _'-]{1,28})$/i);
  if (nameSetMatch && !/^(?:ready|here|fine|good|ok|okay|tired|bored|back|working|busy|doing)/i.test(nameSetMatch[1].trim())) {
    const newName = nameSetMatch[1].trim();
    setJarvisConfig({ userName: newName });
    return {
      success: true,
      isChat: true,
      displayName: 'Doraemon Companion',
      message: `Nice to meet you, ${newName}! I'll remember your name. How can I help on your PC right now?`,
      customSuggestions: ['Who are you?', 'What can you do?', 'System status'],
    };
  }
  if (/^(?:what(?:'s|\s+is)\s+my\s+name|do\s+you\s+(?:know|remember)\s+my\s+name|who\s+am\s+i)$/i.test(low)) {
    return {
      success: true,
      isChat: true,
      displayName: 'Doraemon Memory',
      message: userName
        ? `Your name is ${userName}!`
        : "You haven't told me your name yet — just say \"my name is ...\" and I'll remember it!",
      customSuggestions: userName ? ['Remember a note', 'System status'] : ['My name is Friend', 'What can you do?'],
    };
  }
  const rememberMatch = expanded.match(/^(?:please\s+)?remember(?:\s+that)?\s+(.+)$/i);
  if (rememberMatch) {
    const note = redactSensitiveText(rememberMatch[1].trim());
    const nextMem = [...(Array.isArray(cfg.memories) ? cfg.memories : []), { note, at: new Date().toLocaleDateString() }].slice(-15);
    setJarvisConfig({ memories: nextMem });
    return {
      success: true,
      isChat: true,
      displayName: 'Doraemon Memory',
      message: `Got it${nameTag}, I'll remember: "${note}".`,
      customSuggestions: ['What do you remember?', 'System status', 'Open Notepad and type hello'],
    };
  }
  if (/^(?:what\s+(?:did\s+i\s+(?:say|tell\s+you)|do\s+you\s+remember)|show\s+memories|my\s+notes)$/i.test(low)) {
    const list = Array.isArray(cfg.memories) ? cfg.memories : [];
    return {
      success: true,
      isChat: true,
      displayName: 'Doraemon Memory',
      message: list.length
        ? `Here is what I remember${nameTag}: ${list.map((m, idx) => `${idx + 1}) ${m.note}`).join(' | ')}`
        : `Nothing saved in memory yet${nameTag}. Say "remember ..." anytime!`,
      customSuggestions: ['System status', "What's on my screen"],
    };
  }

  // 0.1 API key explanation ("why u need api key", "why do you need api key", "do i need api key")
  if (/(?:why\s+(?:(?:do|does)\s+)?(?:you|we|it)?\s*need\s+(?:an?\s+)?api\s*key|what\s+is\s+(?:the\s+)?api\s*key\s+for|do\s+i\s+need\s+(?:an?\s+)?api\s*key)/i.test(low)) {
    return {
      success: true,
      isChat: true,
      displayName: 'Offline Engine vs Optional API Key',
      message:
        `You do NOT need an API key${nameTag} for everyday Windows automation — opening apps, typing in Notepad, Calculator math, clicking buttons, OCR screen reading, YouTube, folders, and PC health all run 100% locally for free. An API key or free local Ollama is only optional if you want AI to invent original writing offline or answer general-knowledge trivia directly in chat.`,
    };
  }

  // 0.2 Safe Calculator & Math Engine ("do 1+1", "12 * 30", "add 12 and 30", "calculate ...")
  const mathRes = parseMathCommand(rawText);
  if (mathRes) {
    const calcScript = `
${WIN32_CSHARP_TYPE}
$h = [VertexWin32]::FindWindowByHints(@('Calculator', 'CalculatorApp'))
if ($h -ne [IntPtr]::Zero) {
  [void][VertexWin32]::FocusHwnd($h)
  Start-Sleep -Milliseconds 120
  [VertexWin32]::SendKeyCombo(@([byte]0x1B))
  Start-Sleep -Milliseconds 60
  [void][VertexWin32]::TypeUnicodeText('${escapePsSingle(mathRes.expr + '=')}', 28)
  Write-Output 'CALC_TYPED'
}
`;
    const calcTyped = await runPowerShellEncodedSta(calcScript, 4500);
    const onCalc = calcTyped.ok && calcTyped.stdout.includes('CALC_TYPED');
    return {
      success: true,
      isChat: true,
      displayName: 'Calculator',
      message: `${mathRes.expr} = ${mathRes.value}${onCalc ? ' (entered in Calculator)' : ''}`,
      customSuggestions: ['Open Calculator', 'Calculate 12 * 30', 'System status'],
    };
  }

  // 1. Conversational Identity, Combined Prompts ("who are you , what u do"), Greetings, & Small Talk
  const asksIdentity = /(?:who\s+are\s+you|who\s+is\s+this|introduce\s+yourself|what\s+is\s+your\s+name|about\s+yourself|are\s+you\s+(?:doraemon|ai|a\s+bot|real))/.test(low);
  const asksCaps = /(?:what\s+(?:can|do)\s+you\s+do|what\s+you\s+do|how\s+can\s+you\s+help|your\s+features|capabilities|^help$|^commands$)/.test(low);
  if (asksIdentity && asksCaps) {
    return {
      success: true,
      isChat: true,
      displayName: 'Doraemon Companion',
      message:
        `I'm Doraemon, your JM Vertex AI Desktop Companion${nameTag}! Right on your Windows PC, I can open apps and websites, type accurately into Notepad or emails, read what's on your screen, click buttons, calculate math, check PC health, and play YouTube or music with timers — all with voice or text.`,
      customSuggestions: ['Open Notepad and type hello team', "What's on my screen", 'Startup apps and top apps'],
    };
  }
  if (asksIdentity) {
    return {
      success: true,
      isChat: true,
      displayName: 'Doraemon Companion',
      message:
        `I'm Doraemon, your JM Vertex AI Desktop Companion${nameTag}! Think of me as your hands-free Windows buddy ready to chat, control apps, read your screen, and handle everyday PC work.`,
      customSuggestions: ['What can you do?', 'System status', 'Open Notepad and type hello'],
    };
  }
  if (asksCaps) {
    return {
      success: true,
      isChat: true,
      displayName: 'Capabilities',
      message:
        `Here's what we can do together${nameTag}: try "open notepad and type hello team", "do 12*30", "what's on my screen", "click Save", "startup apps and top apps", "copy from gpt and paste at mail", or "play yt shorts for 10 min".`,
      customSuggestions: ['Open Notepad and type hello team', "What's on my screen", 'Calculate 12 * 30'],
    };
  }

  if (/^(?:hi+|hello+|hey+|heyy+|good\s+(?:morning|afternoon|evening)|yo+|namaste|hola|greetings)(?:\s+(?:jarvis|doraemon|companion|buddy|friend|there))?$/.test(low)) {
    const hr = new Date().getHours();
    const part = hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';
    return {
      success: true,
      isChat: true,
      displayName: 'Doraemon Companion',
      message: `${part}${nameTag}! I'm wide awake and ready on your desktop. Want to open an app, check what's on your screen, or just chat?`,
      customSuggestions: ['What can you do?', 'System status', 'Open Notepad and type hello'],
    };
  }

  if (/(?:how\s+are\s+you|how\s+you\s+doing|what\s+is\s+up|what's\s+up|what\s+are\s+you\s+doing|are\s+you\s+(?:there|awake|ready|listening))/.test(low)) {
    return {
      success: true,
      isChat: true,
      displayName: 'Doraemon Companion',
      message: `I'm doing great and right here on your desktop${nameTag}! All Windows controls and voice are ready — what should we work on next?`,
      customSuggestions: ['Startup apps and top apps', "What's on my screen", 'Tell me a joke'],
    };
  }

  if (/^(?:(?:thanks?|thank\s+you)(?:\s+(?:a\s+lot|so\s+much|very\s+much|buddy|doraemon|friend|bro|mate))?|good\s+job|nice(?:\s+work)?|awesome|great(?:\s+job)?|well\s+done|super+|cool+|ok+|okay+|got\s+it|love\s+you|you\s+rock)$/.test(low)) {
    return {
      success: true,
      isChat: true,
      displayName: 'Doraemon Companion',
      message: `Anytime${nameTag}! Glad to help. Just tell me whenever you need anything else.`,
      customSuggestions: ['System status', "What's on my screen", 'Open Notepad and type hello'],
    };
  }

  if (/^(?:bye+|good\s*bye|good\s*night|gn|see\s+(?:you|ya)(?:\s+later)?|cya|take\s+care)$/.test(low)) {
    return {
      success: true,
      isChat: true,
      displayName: 'Doraemon Companion',
      message: `Take care${nameTag}! I'll stay right here in your tray whenever you call me.`,
    };
  }

  if (/(?:tell\s+me\s+(?:a\s+)?joke|make\s+me\s+laugh|say\s+something\s+funny)/.test(low)) {
    const jokes = [
      'Why do programmers prefer dark mode? Because light attracts bugs!',
      'I tried to catch some fog on Windows today... I mist.',
      'Why did the computer go to the doctor? Because it caught a byte and needed its cache cleared!',
    ];
    const picked = jokes[Math.floor(Math.random() * jokes.length)];
    return {
      success: true,
      isChat: true,
      displayName: 'Doraemon Companion',
      message: picked,
      customSuggestions: ['Tell me another joke', 'System status', 'Open Notepad and type hello'],
    };
  }

  // 2. Time & date
  if (/^(?:what(?:'s|\s+is)\s+(?:the\s+)?)?(?:current\s+)?time(?:\s+now|\s+is\s+it)?$|^what\s+time\s+is\s+it$/.test(low)) {
    const now = new Date();
    const tStr = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    return { success: true, displayName: 'Local Time', message: `It is currently ${tStr}.` };
  }
  if (/^(?:what(?:'s|\s+is)\s+(?:the\s+|today'?s\s+)?)?(?:date|day)(?:\s+today|\s+is\s+it)?$|^today'?s\s+date$/.test(low)) {
    const now = new Date();
    const dStr = now.toLocaleDateString([], { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' });
    return { success: true, displayName: 'Current Date', message: `Today is ${dStr}.` };
  }

  // 3. Quick system lock, sleep, restart, shutdown, & companion controls
  if (/^(?:lock\s+(?:the\s+)?(?:screen|pc|computer|workstation|windows))$/.test(low)) {
    await runPowerShellEncodedSta('rundll32.exe user32.dll,LockWorkStation', 3000);
    return { success: true, isChat: true, displayName: 'Lock Screen', message: 'Locked the Windows workstation.' };
  }
  if (/^(?:sleep\s+(?:the\s+)?(?:pc|computer|laptop|system)|put\s+(?:the\s+)?(?:pc|computer)\s+to\s+sleep)$/.test(low)) {
    setPendingConfirmation({
      type: 'pc_sleep',
      description: 'Put Windows PC to sleep',
      run: async () => {
        await runPowerShellEncodedSta('Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Application]::SetSuspendState([System.Windows.Forms.PowerState]::Suspend, $false, $false)', 4000);
        return { success: true, isChat: true, displayName: 'PC Sleep', message: 'Putting PC to sleep.' };
      },
    });
    return {
      success: true,
      requiresConfirmation: true,
      displayName: 'Confirm Sleep PC',
      message: 'Put this Windows PC to sleep? Reply "yes" to proceed or "no" to cancel.',
    };
  }
  if (/^(?:(?:shut\s*down|power\s*off|turn\s*off|restart|reboot)\s+(?:the\s+)?(?:pc|computer|laptop|system))$/.test(low)) {
    const isRestart = /restart|reboot/i.test(low);
    setPendingConfirmation({
      type: isRestart ? 'pc_restart' : 'pc_shutdown',
      description: isRestart ? 'Restart Windows PC' : 'Shut down Windows PC',
      run: async () => {
        const { exec } = require('child_process');
        exec(isRestart ? 'shutdown /r /t 5' : 'shutdown /s /t 5', { windowsHide: true }, () => {});
        return { success: true, isChat: true, displayName: isRestart ? 'Restart PC' : 'Shut Down PC', message: isRestart ? 'Restarting Windows in 5 seconds.' : 'Shutting down Windows in 5 seconds.' };
      },
    });
    return {
      success: true,
      requiresConfirmation: true,
      displayName: isRestart ? 'Confirm Restart PC' : 'Confirm Shut Down PC',
      message: `${isRestart ? 'Restart' : 'Shut down'} this Windows PC? Reply "yes" to proceed or "no" to cancel.`,
    };
  }
  if (/^(?:(?:close|quit|exit)\s+(?:companion|omnicompanion|jm\s*vertex|yourself|this\s+app))$/.test(low)) {
    setPendingConfirmation({
      type: 'quit_app',
      description: 'Close JM Vertex Companion app',
      run: async () => {
        const { app } = require('electron');
        setTimeout(() => { try { app.isQuitting = true; app.quit(); } catch {} }, 400);
        return { success: true, isChat: true, displayName: 'Close Companion', message: 'Closing JM Vertex AI Companion. Goodbye!' };
      },
    });
    return {
      success: true,
      requiresConfirmation: true,
      displayName: 'Confirm Close Companion',
      message: 'Close the JM Vertex AI Companion completely? Reply "yes" to quit or "no" to stay open.',
    };
  }

  // 4. Live Windows telemetry (Battery, RAM, CPU, Disk, IP, System Status)
  if (/^(?:check\s+|show\s+|get\s+|what(?:'s|\s+is)\s+(?:my\s+|the\s+)?)?(?:battery(?:\s+(?:level|status|percent(?:age)?))?|power\s+status)$/.test(low)) {
    const res = await runPowerShellEncodedSta(
      '$b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1; if ($b) { "$($b.EstimatedChargeRemaining)|$($b.BatteryStatus)" } else { "AC" }',
      4500
    );
    const raw = (res.stdout || '').trim();
    if (!raw || raw === 'AC') {
      return { success: true, displayName: 'Battery Status', message: 'Running on AC power (no battery sensor reported).' };
    }
    const [pct, stateCode] = raw.split('|');
    const charging = ['2', '6', '7', '8', '9'].includes(String(stateCode || '').trim()) ? 'Charging' : 'On battery';
    return { success: true, displayName: 'Battery Status', message: `Battery is at ${pct}% (${charging}).` };
  }

  if (/^(?:check\s+|show\s+|get\s+|what(?:'s|\s+is)\s+(?:my\s+|the\s+)?)?(?:ip(?:\s+address)?|network(?:\s+status)?)$/.test(low)) {
    const ifaces = os.networkInterfaces();
    const addrs = [];
    for (const [name, list] of Object.entries(ifaces)) {
      for (const item of list || []) {
        if (item.family === 'IPv4' && !item.internal) {
          addrs.push(`${name}: ${item.address}`);
        }
      }
    }
    return {
      success: true,
      displayName: 'Network IP',
      message: addrs.length ? `Active IPv4: ${addrs.join(' | ')}` : 'No active external IPv4 connection detected.',
    };
  }

  if (/^(?:check\s+|show\s+|get\s+|what(?:'s|\s+is)\s+(?:my\s+|the\s+)?)?(?:system\s+(?:status|health|info)|pc\s+status|cpu|ram|memory|disk(?:\s+space)?|storage)$/.test(low)) {
    const totalGb = (os.totalmem() / (1024 ** 3)).toFixed(1);
    const freeGb = (os.freemem() / (1024 ** 3)).toFixed(1);
    const usedGb = (Number(totalGb) - Number(freeGb)).toFixed(1);
    const cores = os.cpus().length;
    const upHrs = (os.uptime() / 3600).toFixed(1);
    const sysRes = await runPowerShellEncodedSta(
      '$d = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID=\'C:\'" -ErrorAction SilentlyContinue; $cpu = (Get-CimInstance Win32_Processor -ErrorAction SilentlyContinue | Measure-Object -Property LoadPercentage -Average).Average; $b = Get-CimInstance Win32_Battery -ErrorAction SilentlyContinue | Select-Object -First 1; "$cpu|$([math]::Round($d.FreeSpace/1GB,1))|$([math]::Round($d.Size/1GB,1))|$($b.EstimatedChargeRemaining)"',
      5000
    );
    const [cpuLoad, cFree, cTotal, bat] = (sysRes.stdout || '').trim().split('|');
    const parts = [
      `RAM: ${usedGb}/${totalGb} GB used (${freeGb} GB free)`,
      cpuLoad ? `CPU: ${cpuLoad}% across ${cores} logical cores` : `CPU: ${cores} logical cores`,
    ];
    if (cFree && cTotal) parts.push(`C: Drive: ${cFree}/${cTotal} GB free`);
    if (bat) parts.push(`Battery: ${bat}%`);
    parts.push(`Uptime: ${upHrs}h`);
    return { success: true, displayName: 'System Diagnostics', message: parts.join(' • ') };
  }

  return null;
}

/**
 * Captures the active external window (excluding our own companion UI) and reads
 * visible text with Windows 10/11 built-in WinRT OCR (`ocr.ps1`).
 */
async function readActiveScreenOcr() {
  const tmpPng = path.join(os.tmpdir(), `omni_ocr_${process.pid}_${crypto.randomBytes(4).toString('hex')}.png`);
  const script = `
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
${WIN32_CSHARP_TYPE}
[void][VertexWin32]::SetProcessDPIAware()
$h = [VertexWin32]::GetFrontExternalHwnd()
$bounds = [System.Windows.Forms.Screen]::PrimaryScreen.Bounds
$x = $bounds.X; $y = $bounds.Y; $w = $bounds.Width; $ht = $bounds.Height
if ($h -ne [IntPtr]::Zero) {
  $rect = New-Object VertexWin32+RECT
  if ([VertexWin32]::GetWindowRect($h, [ref]$rect)) {
    $rw = $rect.Right - $rect.Left
    $rh = $rect.Bottom - $rect.Top
    if ($rw -gt 80 -and $rh -gt 80) {
      $x = $rect.Left; $y = $rect.Top; $w = $rw; $ht = $rh
    }
  }
}
$bmp = New-Object System.Drawing.Bitmap($w, $ht)
$g = [System.Drawing.Graphics]::FromImage($bmp)
try {
  $g.CopyFromScreen($x, $y, 0, 0, $bmp.Size)
  $bmp.Save('${escapePsSingle(tmpPng)}', [System.Drawing.Imaging.ImageFormat]::Png)
} finally {
  $g.Dispose(); $bmp.Dispose()
}
& '${escapePsSingle(OCR_PS1)}' -Path '${escapePsSingle(tmpPng)}' -PlainText
`;
  try {
    const res = await runPowerShellEncodedSta(script, 12000);
    const cleaned = (res.stdout || '').trim();
    if (!res.ok || !cleaned) {
      return { ok: false, text: '', error: res.stderr || 'No readable text found on screen.' };
    }
    return { ok: true, text: cleaned };
  } finally {
    try { if (fs.existsSync(tmpPng)) fs.unlinkSync(tmpPng); } catch {}
  }
}

/**
 * Lists visible interactive UI Automation controls on the active external window.
 */
async function listUiElements() {
  const script = `
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
${WIN32_CSHARP_TYPE}
$h = [VertexWin32]::GetFrontExternalHwnd()
if ($h -eq [IntPtr]::Zero) { Write-Output '[]'; exit 0 }
$root = [System.Windows.Automation.AutomationElement]::FromHandle($h)
if (-not $root) { Write-Output '[]'; exit 0 }
$types = @(
  [System.Windows.Automation.ControlType]::Button,
  [System.Windows.Automation.ControlType]::Hyperlink,
  [System.Windows.Automation.ControlType]::MenuItem,
  [System.Windows.Automation.ControlType]::TabItem,
  [System.Windows.Automation.ControlType]::ListItem,
  [System.Windows.Automation.ControlType]::CheckBox,
  [System.Windows.Automation.ControlType]::RadioButton,
  [System.Windows.Automation.ControlType]::Edit,
  [System.Windows.Automation.ControlType]::ComboBox
)
$conds = @($types | ForEach-Object { New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, $_) })
$orCond = New-Object System.Windows.Automation.OrCondition($conds)
$found = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $orCond)
$out = @()
for ($i = 0; $i -lt $found.Count -and $out.Count -lt 60; $i++) {
  $el = $found.Item($i)
  try {
    if ($el.Current.IsOffscreen) { continue }
    $name = ($el.Current.Name -replace '\\s+', ' ').Trim()
    if (-not $name) { continue }
    $r = $el.Current.BoundingRectangle
    if ($r.Width -le 0 -or $r.Height -le 0) { continue }
    $out += [PSCustomObject]@{
      name = $name
      type = $el.Current.ControlType.ProgrammaticName -replace '^ControlType\\.', ''
      x = [int]($r.Left + $r.Width / 2)
      y = [int]($r.Top + $r.Height / 2)
      password = [bool]$el.Current.IsPassword
    }
  } catch {}
}
ConvertTo-Json -Compress -InputObject $out
`;
  const res = await runPowerShellEncodedSta(script, 10000);
  if (!res.ok || !res.stdout) return { ok: false, items: [] };
  try {
    const raw = JSON.parse(res.stdout);
    const items = Array.isArray(raw) ? raw : (raw && raw.name ? [raw] : []);
    return { ok: true, items };
  } catch {
    return { ok: false, items: [] };
  }
}

/**
 * Clicks a visible UI element by exact/partial UIA name (refusing password fields)
 * or falls back to Windows WinRT OCR word coordinates.
 */
async function clickUiOrOcrTarget(label, opts = {}) {
  const { dbl = false, right = false } = opts;
  const want = String(label || '').trim().toLowerCase();
  if (!want) {
    return { success: false, displayName: 'Click Target', error: 'Specify what to click.' };
  }

  const els = await listUiElements();
  if (els.ok && els.items.length) {
    const exact = els.items.find((it) => it.name.toLowerCase() === want);
    const partial = els.items.find((it) => it.name.toLowerCase().includes(want));
    const match = exact || partial;
    if (match) {
      if (match.password) {
        return {
          success: false,
          displayName: 'Password Protection',
          error: 'Refused to click or interact with a password field for safety.',
        };
      }
      const clickScript = `
${WIN32_CSHARP_TYPE}
$h = [VertexWin32]::GetFrontExternalHwnd()
if ($h -ne [IntPtr]::Zero) { [void][VertexWin32]::FocusHwnd($h); Start-Sleep -Milliseconds 120 }
[VertexWin32]::MouseClickAt(${match.x}, ${match.y}, $${dbl ? 'true' : 'false'}, $${right ? 'true' : 'false'})
Write-Output 'CLICKED'
`;
      const cr = await runPowerShellEncodedSta(clickScript, 6000);
      const ok = cr.ok && cr.stdout.includes('CLICKED');
      return {
        success: ok,
        displayName: `Click "${match.name}"`,
        message: ok ? `Clicked "${match.name}" (${match.type}).` : `Failed to click "${match.name}".`,
      };
    }
  }

  // OCR coordinate fallback when UI Automation tree does not expose the label
  const tmpPng = path.join(os.tmpdir(), `omni_clk_${process.pid}_${crypto.randomBytes(4).toString('hex')}.png`);
  const wantB64 = toBase64Utf8(want);
  const ocrClickScript = `
Add-Type -AssemblyName System.Drawing, System.Windows.Forms
${WIN32_CSHARP_TYPE}
[void][VertexWin32]::SetProcessDPIAware()
$h = [VertexWin32]::GetFrontExternalHwnd()
if ($h -eq [IntPtr]::Zero) { Write-Output 'NO_WIN'; exit 0 }
[void][VertexWin32]::FocusHwnd($h)
Start-Sleep -Milliseconds 120
$rect = New-Object VertexWin32+RECT
if (-not [VertexWin32]::GetWindowRect($h, [ref]$rect)) { Write-Output 'NO_RECT'; exit 0 }
$w = $rect.Right - $rect.Left; $ht = $rect.Bottom - $rect.Top
if ($w -le 40 -or $ht -le 40) { Write-Output 'BAD_RECT'; exit 0 }
$bmp = New-Object System.Drawing.Bitmap($w, $ht)
$g = [System.Drawing.Graphics]::FromImage($bmp)
try {
  $g.CopyFromScreen($rect.Left, $rect.Top, 0, 0, $bmp.Size)
  $bmp.Save('${escapePsSingle(tmpPng)}', [System.Drawing.Imaging.ImageFormat]::Png)
} finally {
  $g.Dispose(); $bmp.Dispose()
}
$wantText = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${wantB64}')).ToLowerInvariant()
$lines = & '${escapePsSingle(OCR_PS1)}' -Path '${escapePsSingle(tmpPng)}'
$hitX = -1; $hitY = -1
foreach ($ln in $lines) {
  if (-not $ln) { continue }
  $words = ConvertFrom-Json $ln
  foreach ($wd in $words) {
    $txt = ([string]$wd[0]).ToLowerInvariant()
    if ($txt -eq $wantText -or $txt.Contains($wantText)) {
      $hitX = [int]($rect.Left + $wd[1] + ($wd[3] / 2))
      $hitY = [int]($rect.Top + $wd[2] + ($wd[4] / 2))
      break
    }
  }
  if ($hitX -ge 0) { break }
}
if ($hitX -ge 0) {
  [VertexWin32]::MouseClickAt($hitX, $hitY, $${dbl ? 'true' : 'false'}, $${right ? 'true' : 'false'})
  Write-Output 'OCR_CLICKED'
} else {
  Write-Output 'NOT_FOUND'
}
`;
  try {
    const cr = await runPowerShellEncodedSta(ocrClickScript, 12000);
    const ok = cr.ok && cr.stdout.includes('OCR_CLICKED');
    return {
      success: ok,
      displayName: `Click "${label}"`,
      message: ok ? `Located "${label}" via screen OCR and clicked it.` : `Could not find "${label}" on screen.`,
      error: ok ? undefined : `Could not find "${label}" in controls or screen text.`,
    };
  } finally {
    try { if (fs.existsSync(tmpPng)) fs.unlinkSync(tmpPng); } catch {}
  }
}

/**
 * Scrolls the active external window with real mouse wheel events.
 */
async function scrollActiveWindow(direction = 'down', steps = 5) {
  const horiz = direction === 'left' || direction === 'right';
  const delta = (direction === 'up' || direction === 'right') ? 120 : -120;
  const script = `
Add-Type -AssemblyName System.Windows.Forms
${WIN32_CSHARP_TYPE}
$h = [VertexWin32]::GetFrontExternalHwnd()
$cx = [int]([System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Width / 2)
$cy = [int]([System.Windows.Forms.Screen]::PrimaryScreen.Bounds.Height / 2)
if ($h -ne [IntPtr]::Zero) {
  [void][VertexWin32]::FocusHwnd($h)
  $r = New-Object VertexWin32+RECT
  if ([VertexWin32]::GetWindowRect($h, [ref]$r) -and ($r.Right - $r.Left) -gt 80) {
    $cx = [int](($r.Left + $r.Right) / 2)
    $cy = [int](($r.Top + $r.Bottom) / 2)
  }
}
[VertexWin32]::MouseScrollAt($cx, $cy, ${delta}, ${steps}, $${horiz ? 'true' : 'false'})
Write-Output 'SCROLLED'
`;
  const res = await runPowerShellEncodedSta(script, 6000);
  const ok = res.ok && res.stdout.includes('SCROLLED');
  return {
    success: ok,
    displayName: `Scroll ${direction}`,
    message: ok ? `Scrolled ${direction}.` : `Could not scroll ${direction}.`,
  };
}

/**
 * Checks existing Chrome/Edge/Brave tabs via UI Automation and focuses a matching open tab
 * instead of spawning duplicate browser tabs.
 */
async function switchBrowserTabIfOpen(siteHint) {
  const hint = String(siteHint || '').trim().toLowerCase();
  if (!hint || hint.length < 3) return false;
  const hintB64 = toBase64Utf8(hint);
  const script = `
Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes
${WIN32_CSHARP_TYPE}
$want = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${hintB64}')).ToLowerInvariant()
$browsers = Get-Process chrome,msedge,brave -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 }
foreach ($b in $browsers) {
  try {
    $root = [System.Windows.Automation.AutomationElement]::FromHandle($b.MainWindowHandle)
    $cond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::TabItem)
    $tabs = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)
    for ($i = 0; $i -lt $tabs.Count; $i++) {
      $t = $tabs.Item($i)
      $nm = ($t.Current.Name -as [string])
      if ($nm -and $nm.ToLowerInvariant().Contains($want)) {
        [void][VertexWin32]::FocusHwnd($b.MainWindowHandle)
        Start-Sleep -Milliseconds 120
        $r = $t.Current.BoundingRectangle
        if ($r.Width -gt 4 -and $r.Height -gt 4) {
          [VertexWin32]::MouseClickAt([int]($r.Left + $r.Width / 2), [int]($r.Top + $r.Height / 2), $false, $false)
          Write-Output 'TAB_SWITCHED'
          exit 0
        }
      }
    }
  } catch {}
}
`;
  const res = await runPowerShellEncodedSta(script, 4500);
  return res.ok && res.stdout.includes('TAB_SWITCHED');
}

async function executeSingleClause(clause, allowLlm = true) {
  const text = clause.trim();

  // 0. Pending risky action confirmation ("yes" / "confirm" / "no" / "cancel")
  const activePending = getPendingConfirmation();
  if (activePending) {
    if (/^(?:yes|yeah|yep|confirm|ok|okay|sure|go\s+ahead|do\s+it|proceed)$/i.test(text)) {
      clearPendingConfirmation();
      try {
        return await activePending.run();
      } catch (err) {
        return { success: false, displayName: 'Confirmed Action', error: err && err.message ? err.message : 'Action failed.' };
      }
    }
    if (/^(?:no|nope|cancel|stop|abort|never\s*mind|don't|dont)$/i.test(text)) {
      clearPendingConfirmation();
      return { success: true, displayName: 'Cancelled', message: `Cancelled: ${activePending.description}.` };
    }
  }

  // 0.1 Instant JARVIS conversational & live Windows telemetry queries
  const jarvisRes = await tryJarvisSystemOrChatClause(text);
  if (jarvisRes) return jarvisRes;

  // 0.2 Built-in safe Windows File / Folder / Explorer / PC Care & CMD/PowerShell tasks
  const osCmdRes = await tryBuiltInOsAndCmdTask(text, launchApp);
  if (osCmdRes) return osCmdRes;

  // 0.3 Screen Reading via Windows Built-in WinRT OCR ("what's on my screen", "read screen")
  const readScreenMatch = text.match(/^(?:(?:please|can you|could you)\s+)?(?:what(?:'s|\s+is)\s+on\s+(?:my\s+|the\s+)?screen|read\s+(?:my\s+|the\s+)?(?:screen|active\s+window|notepad|browser))(?:\s+(?:and\s+(.+)|about\s+(.+)))?$/i);
  if (readScreenMatch) {
    const ocrRes = await readActiveScreenOcr();
    if (!ocrRes.ok) {
      return { success: false, displayName: 'Screen OCR', error: ocrRes.error || 'Could not read text from the active screen.' };
    }
    const preview = redactSensitiveText(ocrRes.text).slice(0, 750);
    if (allowLlm && /what(?:'s|\s+is)\s+on\s+(?:my\s+|the\s+)?screen/i.test(text)) {
      const llmAns = await planWithJarvisLLM(
        `User asked: "${text}". Visible text read from their active screen:\n${preview}\nSummarize concisely in 1-2 sentences.`,
        []
      );
      if (llmAns && llmAns.reply) {
        return { success: true, displayName: 'Screen Reader (OCR)', message: llmAns.reply };
      }
    }
    return {
      success: true,
      displayName: 'Screen Reader (OCR)',
      message: `Visible screen text: ${preview}`,
    };
  }

  // 0.4 UI Automation Controls Inspection ("what buttons are on screen", "list controls")
  if (/^(?:(?:what\s+)?(?:buttons?|controls?|elements?)\s+(?:are\s+)?on\s+(?:my\s+|the\s+)?screen|list\s+(?:screen\s+)?(?:buttons?|controls?|elements?))$/i.test(text)) {
    const els = await listUiElements();
    if (!els.ok || !els.items.length) {
      return { success: false, displayName: 'Screen Controls', error: 'No interactive controls detected in the active window.' };
    }
    const sample = els.items.slice(0, 20).map((it) => `${it.name} (${it.type})`).join(', ');
    return {
      success: true,
      displayName: 'Screen Controls',
      message: `Controls (${els.items.length} shown max 20): ${sample}`,
    };
  }

  // 0.5 Real Mouse Click via UI Automation + WinRT OCR fallback ("click Save", "double click Recycle Bin")
  const clickMatch = text.match(/^(?:(?:please|can you|could you)\s+)?(?:(double|right)\s+)?click(?:\s+(?:on|the))?\s+["']?(.+?)["']?$/i);
  if (clickMatch) {
    const clickMode = (clickMatch[1] || '').toLowerCase();
    const clickLabel = clickMatch[2].trim();
    if (isRiskyUiOrOsAction(clickLabel)) {
      setPendingConfirmation({
        type: 'ui_click',
        description: `Click "${clickLabel}"`,
        run: async () => clickUiOrOcrTarget(clickLabel, { dbl: clickMode === 'double', right: clickMode === 'right' }),
      });
      return {
        success: true,
        requiresConfirmation: true,
        displayName: `Confirm Click: ${clickLabel}`,
        message: `Clicking "${clickLabel}" may send, post, buy, or delete something. Reply "yes" to proceed or "no" to cancel.`,
      };
    }
    return await clickUiOrOcrTarget(clickLabel, { dbl: clickMode === 'double', right: clickMode === 'right' });
  }

  // 0.6 Real Mouse Wheel Scroll (for general windows; YouTube Shorts/Reels handled below)
  const scrollMatch = text.match(/^(?:(?:please|can you|could you)\s+)?scroll\s+(up|down|left|right)(?:\s+(\d+)\s*(?:times|steps|notches)?)?$/i);
  if (scrollMatch) {
    return await scrollActiveWindow(scrollMatch[1].toLowerCase(), Math.min(20, Math.max(1, Number(scrollMatch[2] || 5))));
  }

  // 1. AI prompt -> get response -> paste into mail / app / website
  const aiWorkflow = parseAiWorkflowCommand(text);
  if (aiWorkflow) {
    const { aiInfo, promptBody, destTarget, recipientEmail } = aiWorkflow;
    rememberTarget(destTarget || aiInfo);
    if (!destTarget) conversationState.lastAiSource = aiInfo;
    let submitted = false;

    if (aiInfo.id === 'chatgpt' && promptBody && promptBody.length <= 800) {
      // Open fresh foreground ChatGPT tab with pre-submitted ?q= prompt (bypasses wrong tab focus)
      const qUrl = `https://chatgpt.com/?q=${encodeURIComponent(promptBody)}`;
      await runPowerShellEncodedSta(`Start-Process '${escapePsSingle(qUrl)}'`, 5000);
      submitted = true;
    } else {
      await ensureTargetFocused(aiInfo);
      await sleep(1800);
      submitted = await pasteTextToTarget(aiInfo, promptBody, { pressEnter: true });
    }

    if (!submitted) {
      return {
        success: false,
        displayName: aiInfo.displayName,
        error: `Could not submit prompt to ${aiInfo.displayName}.`,
      };
    }

    if (destTarget) {
      // Wait for AI generation, then capture (retrying briefly if generation is still streaming)
      await sleep(8500);
      let cap = await copyFromTarget(aiInfo, { isAiCapture: true, promptSent: promptBody });
      if (!cap.text || cap.text.length < 35 || cap.text.toLowerCase() === promptBody.toLowerCase()) {
        await sleep(4000);
        const retryCap = await copyFromTarget(aiInfo, { isAiCapture: true, promptSent: promptBody });
        if (retryCap.text && retryCap.text.length > (cap.text || '').length) {
          cap = retryCap;
        }
      }

      if (destTarget.id === 'gmail') {
        const { subject, body } = extractEmailSubjectAndBody(cap.text || '', promptBody);
        if (!body) {
          return {
            success: false,
            displayName: `${aiInfo.displayName} → Gmail`,
            error: `Prompted ${aiInfo.displayName}, but could not capture the generated reply yet. Make sure you are signed into ChatGPT and try again.`,
          };
        }
        await openGmailComposeWithDraft({ to: recipientEmail, subject, body });
        return {
          success: true,
          displayName: `${aiInfo.displayName} → Gmail Compose`,
          message: `Asked ${aiInfo.displayName}, copied the drafted email, and opened Gmail Compose ("${subject}").`,
        };
      }

      const pastedOk = await pasteTextToTarget(destTarget, cap.text || '', {
        pasteExistingClipboard: !cap.text,
      });
      return {
        success: pastedOk,
        displayName: `${aiInfo.displayName} → ${destTarget.displayName}`,
        message: pastedOk
          ? `Asked ${aiInfo.displayName}, copied response, and pasted into ${destTarget.displayName}.`
          : `Asked ${aiInfo.displayName}, but pasting into ${destTarget.displayName} failed.`,
      };
    }

    return {
      success: true,
      displayName: aiInfo.displayName,
      message: `Sent "${promptBody.slice(0, 60)}" to ${aiInfo.displayName}.`,
    };
  }

  // 2. Open app and type text: "open notepad and type ho"
  const openTypeMatch = text.match(
    /^(?:(?:please|can you|could you)\s+)?(?:open|launch|start|run)\s+([a-z0-9_.\-/: ]+?)\s+and\s+(?:type|write|enter)\s+(.+)$/i
  );
  if (openTypeMatch) {
    const targetInfo = resolveWithContext(openTypeMatch[1]);
    rememberTarget(targetInfo);
    let content = resolveSampleOrLiteralText(openTypeMatch[2]);
    if (
      allowLlm &&
      /^(?:(?:a|an)\s+)?(?:poem|essay|story|song|quote|joke|letter|leave\s+letter|email|paragraph|summary|script)\b/i.test(content)
    ) {
      const gen = await planWithJarvisLLM(`Write concisely (plain text, no markdown fences): ${content}`);
      if (gen && gen.reply && gen.reply.length > 15) {
        content = gen.reply;
      }
    }
    await ensureTargetFocused(targetInfo);
    if (targetInfo.kind === 'app') await sleep(900);
    const ok = await pasteTextToTarget(targetInfo, content, { pressEnter: false });
    return {
      success: ok,
      actedTargetId: targetInfo.id,
      displayName: targetInfo.displayName,
      message: ok
        ? `Opened ${targetInfo.displayName} and typed "${content.slice(0, 60)}".`
        : `Opened ${targetInfo.displayName}, but could not verify typing.`,
    };
  }

  // 3. Cross-app / cross-website copy & paste: "copy from gpt and paste at notepad" / "paste at reddit.com"
  const copyPasteMatch = text.match(
    /^copy(?:\s+(?:from|of)\s+([a-z0-9_.\-/: ]+?))?\s+and\s+paste(?:\s+(?:it\s+)?(?:in|into|to|at|on)\s+([a-z0-9_.\-/: ]+))?$/i
  );
  if (copyPasteMatch) {
    const srcInfo = copyPasteMatch[1]
      ? resolveWithContext(copyPasteMatch[1])
      : (conversationState.lastAiSource || resolveTargetInfo('active_window'));
    const dstInfo = resolveWithContext(copyPasteMatch[2] || 'active_window');
    rememberTarget(dstInfo);
    const copied = await copyFromTarget(srcInfo, { isAiCapture: Boolean(srcInfo.isAiWeb) });
    if (!copied.ok) {
      return {
        success: false,
        displayName: `${srcInfo.displayName} → ${dstInfo.displayName}`,
        error: `Could not copy text from ${srcInfo.displayName}. Highlight text or generate a reply first.`,
      };
    }
    if (dstInfo.id === 'gmail') {
      const { subject, body } = extractEmailSubjectAndBody(copied.text, 'Copied Email');
      await openGmailComposeWithDraft({ subject, body });
      return {
        success: true,
        displayName: `${srcInfo.displayName} → Gmail Compose`,
        message: `Copied from ${srcInfo.displayName} and opened Gmail Compose ("${subject}").`,
      };
    }
    const pastedOk = await pasteTextToTarget(dstInfo, copied.text);
    return {
      success: pastedOk,
      displayName: `${srcInfo.displayName} → ${dstInfo.displayName}`,
      message: pastedOk
        ? `Copied from ${srcInfo.displayName} and pasted into ${dstInfo.displayName}.`
        : `Copied from ${srcInfo.displayName}, but paste into ${dstInfo.displayName} failed.`,
    };
  }

  // 4. Standalone copy
  if (/^copy(?:\s+(?:this|text|selection))?$/i.test(text)) {
    const copied = await copyFromTarget(resolveTargetInfo('active_window'));
    return {
      success: copied.ok,
      displayName: 'Clipboard Copy',
      message: copied.ok ? `Copied ${copied.text.length} characters to clipboard.` : 'No selected text found to copy.',
      error: copied.ok ? undefined : 'No selected text found to copy.',
    };
  }

  // 5. Standalone paste [in|into|to|at|on <dest>] (supports "now paste it in mail" or "paste in it")
  const pasteOnly = text.match(/^(?:now\s+)?paste(?:\s+(?:it|that))?(?:\s+(?:in|into|to|at|on)\s+([a-z0-9_.\-/: ]+))?$/i);
  if (pasteOnly) {
    const dstInfo = resolveWithContext(pasteOnly[1] || 'active_window');
    rememberTarget(dstInfo);
    // If previous turn asked ChatGPT/Gemini/Claude and user now asks "paste it in mail/notepad", capture AI response first!
    if (conversationState.lastAiSource && conversationState.lastAiSource.id !== dstInfo.id) {
      const cap = await copyFromTarget(conversationState.lastAiSource, { isAiCapture: true });
      if (cap.ok && dstInfo.id === 'gmail') {
        const { subject, body } = extractEmailSubjectAndBody(cap.text, 'Drafted Email');
        await openGmailComposeWithDraft({ subject, body });
        return {
          success: true,
          displayName: `${conversationState.lastAiSource.displayName} → Gmail Compose`,
          message: `Copied from ${conversationState.lastAiSource.displayName} and opened Gmail Compose ("${subject}").`,
        };
      }
      if (cap.ok) {
        const pastedOk = await pasteTextToTarget(dstInfo, cap.text);
        return {
          success: pastedOk,
          displayName: dstInfo.displayName,
          message: pastedOk ? `Captured from ${conversationState.lastAiSource.displayName} and pasted into ${dstInfo.displayName}.` : `Failed to paste into ${dstInfo.displayName}.`,
        };
      }
    }
    if (dstInfo.id === 'gmail') {
      const cp = await copyFromTarget(resolveTargetInfo('active_window'));
      const { subject, body } = extractEmailSubjectAndBody(cp.text || '', 'Drafted Email');
      await openGmailComposeWithDraft({ subject, body });
      return { success: true, displayName: 'Gmail Compose', message: `Opened Gmail Compose ("${subject}").` };
    }
    const pastedOk = await pasteTextToTarget(dstInfo, '', { pasteExistingClipboard: true });
    return {
      success: pastedOk,
      displayName: dstInfo.displayName,
      message: pastedOk ? `Pasted clipboard content into ${dstInfo.displayName}.` : `Failed to paste into ${dstInfo.displayName}.`,
    };
  }

  // 6. Standalone type / write [in|into|inside|at <dest|it>] (uses lastTarget when user opened an app right before!)
  const typeOnly = text.match(/^(?:(?:please|can you|could you)\s+)?(?:type|write|enter)\s+(.+)$/i);
  if (typeOnly) {
    let content = typeOnly[1].trim();
    let dstInfo =
      conversationState.lastTarget &&
      ['notepad', 'vscode', 'chatgpt', 'gemini', 'claude', 'whatsapp', 'docs'].includes(conversationState.lastTarget.id)
        ? conversationState.lastTarget
        : resolveTargetInfo('active_window');
    const inTarget = content.match(/^(.+?)\s+(?:in|into|inside|at)\s+([a-z0-9_.\-/: ]+)$/i);
    if (inTarget) {
      const cand = resolveWithContext(inTarget[2]);
      if (cand.kind === 'app' || cand.kind === 'web' || cand.kind === 'url') {
        content = inTarget[1].trim();
        dstInfo = cand;
      }
    }
    rememberTarget(dstInfo);
    const finalContent = resolveSampleOrLiteralText(content);
    const ok = await pasteTextToTarget(dstInfo, finalContent, { pressEnter: false });
    return {
      success: ok,
      actedTargetId: dstInfo.id,
      displayName: dstInfo.displayName,
      message: ok ? `Typed "${finalContent.slice(0, 60)}" into ${dstInfo.displayName}.` : `Failed to type into ${dstInfo.displayName}.`,
    };
  }

  // 7. Close / Minimize / Maximize windows (supports "close it", "minimize it", "maximize it")
  const closeMatch = text.match(/^(?:(?:please|can you|could you)\s+)?close\s+(.+)$/i);
  if (closeMatch) {
    const rawClose = closeMatch[1].trim().toLowerCase();
    const tgt = ['it', 'that', 'this app', 'that app', 'that window'].includes(rawClose) && conversationState.lastTarget
      ? conversationState.lastTarget
      : resolveTargetInfo(closeMatch[1].trim());
    if (tgt.kind === 'active' || ['window', 'tab', 'this'].includes(rawClose)) {
      const ok = await sendWin32Hotkey(['ctrl', 'w']);
      return {
        success: ok,
        displayName: 'Close Active Window/Tab',
        message: ok ? 'Closed active tab/window.' : 'Could not close active tab/window.',
      };
    }
    const hintArrayPs = tgt.windowHints.filter(Boolean).map((h) => `'${escapePsSingle(h)}'`).join(',');
    const res = await runPowerShellEncodedSta(
      `${WIN32_CSHARP_TYPE}\n$h = [VertexWin32]::FindWindowByHints(@(${hintArrayPs}))\nif ($h -ne [IntPtr]::Zero -and [VertexWin32]::CloseHwnd($h)) { Write-Output 'CLOSED' }`,
      5000
    );
    const closed = res.ok && res.stdout.includes('CLOSED');
    if (closed && conversationState.lastTarget && conversationState.lastTarget.id === tgt.id) {
      conversationState.lastTarget = null;
    }
    return {
      success: closed,
      displayName: tgt.displayName,
      message: closed ? `Closed ${tgt.displayName}.` : `${tgt.displayName} window was not open.`,
    };
  }

  const winStateMatch = text.match(/^(?:(?:please|can you|could you)\s+)?(minimize|maximize)(?:\s+(?:the\s+)?(?:window|app|(.+)))?$/i);
  if (winStateMatch) {
    const isMax = winStateMatch[1].toLowerCase() === 'maximize';
    const cmdShow = isMax ? 3 : 6;
    const rawTgt = (winStateMatch[2] || '').trim();
    const tgt = rawTgt ? resolveWithContext(rawTgt) : (conversationState.lastTarget || null);
    const hintArrayPs = tgt ? tgt.windowHints.filter(Boolean).map((h) => `'${escapePsSingle(h)}'`).join(',') : '';
    const script = hintArrayPs
      ? `${WIN32_CSHARP_TYPE}\n$h = [VertexWin32]::FindWindowByHints(@(${hintArrayPs}))\nif ([VertexWin32]::SetWindowState($h, ${cmdShow})) { Write-Output 'OK' }`
      : `${WIN32_CSHARP_TYPE}\nif ([VertexWin32]::SetWindowState([IntPtr]::Zero, ${cmdShow})) { Write-Output 'OK' }`;
    const res = await runPowerShellEncodedSta(script, 5000);
    const ok = res.ok && res.stdout.includes('OK');
    return {
      success: ok,
      displayName: tgt ? tgt.displayName : 'Window Control',
      message: ok ? `${isMax ? 'Maximized' : 'Minimized'} ${tgt ? tgt.displayName : 'active window'}.` : 'Could not update window state.',
    };
  }

  // 8. System, media, screenshot, and keyboard hotkeys
  if (/^(?:please\s+)?(?:take\s+(?:a\s+)?)?screenshot$/i.test(text)) {
    const ok = await sendWin32Hotkey(['win', 'shift', 's']);
    return { success: ok, displayName: 'Screenshot', message: 'Opened Windows Snipping Tool (Win+Shift+S).' };
  }
  if (/^(?:volume\s+up|increase\s+volume)$/i.test(text)) {
    await sendWin32Hotkey(['volume_up']);
    await sendWin32Hotkey(['volume_up']);
    return { success: true, displayName: 'Volume Up', message: 'Increased system volume.' };
  }
  if (/^(?:volume\s+down|decrease\s+volume|lower\s+volume)$/i.test(text)) {
    await sendWin32Hotkey(['volume_down']);
    await sendWin32Hotkey(['volume_down']);
    return { success: true, displayName: 'Volume Down', message: 'Decreased system volume.' };
  }
  if (/^(?:mute|unmute|mute\s+volume|unmute\s+volume)$/i.test(text)) {
    await sendWin32Hotkey(['volume_mute']);
    return { success: true, displayName: 'Volume Mute', message: 'Toggled audio mute.' };
  }
  if (/^(?:pause|resume|play\/pause|pause\s+(?:video|music|media)|resume\s+(?:video|music|media))$/i.test(text)) {
    await sendWin32Hotkey(['media_play_pause']);
    return { success: true, displayName: 'Media Play/Pause', message: 'Toggled media playback.' };
  }
  if (/^(?:next\s+(?:song|track|video)|skip\s+(?:song|track|video))$/i.test(text)) {
    await sendWin32Hotkey(['media_next']);
    return { success: true, displayName: 'Next Track', message: 'Skipped to next track.' };
  }
  const hotkeyMatch = text.match(/^(?:(?:please|can you|could you)\s+)?(?:press|hit)\s+([a-z0-9_+\-\s]+)$/i);
  if (hotkeyMatch) {
    const tokens = hotkeyMatch[1].split(/[+\s]+/).filter(Boolean);
    const comboStr = tokens.join('+').toLowerCase();
    if (isRiskyUiOrOsAction('', comboStr)) {
      setPendingConfirmation({
        type: 'hotkey',
        description: `Press hotkey ${comboStr.toUpperCase()}`,
        run: async () => {
          const ok = await sendWin32Hotkey(tokens);
          return {
            success: ok,
            displayName: `Hotkey ${comboStr}`,
            message: ok ? `Pressed ${comboStr}.` : `Unsupported hotkey: ${comboStr}.`,
          };
        },
      });
      return {
        success: true,
        requiresConfirmation: true,
        displayName: `Confirm Hotkey: ${comboStr.toUpperCase()}`,
        message: `Pressing ${comboStr.toUpperCase()} can close a window or delete an item. Reply "yes" to proceed or "no" to cancel.`,
      };
    }
    const ok = await sendWin32Hotkey(tokens);
    return {
      success: ok,
      displayName: `Hotkey ${tokens.join('+')}`,
      message: ok ? `Pressed ${tokens.join('+')}.` : `Unsupported hotkey: ${hotkeyMatch[1]}.`,
    };
  }

  // 9. Standalone Email Compose: "send email to hr@acme.com"
  const emailMatch = text.match(/^(?:(?:please|can you|could you)\s+)?(?:send|write|compose|draft)\s+(?:an?\s+)?e-?mail(?:\s+to\s+(.+))?$/i);
  if (emailMatch) {
    const addrM = (emailMatch[1] || '').match(/[\w.+-]+@[\w-]+\.[\w.-]+/);
    if (addrM) {
      await openGmailComposeWithDraft({ to: addrM[0], subject: '', body: '' });
      return { success: true, displayName: 'Gmail Compose', message: `Opened Gmail Compose addressed to ${addrM[0]}.` };
    }
    const gRes = await launchApp('gmail');
    return { success: gRes.success, displayName: 'Gmail', message: 'Opened Gmail.' };
  }

  // 10. WhatsApp message: "message <person> on whatsapp saying <msg>"
  const waMatch = text.match(/^(?:(?:please|can you|could you)\s+)?(?:message|text|send\s+(?:a\s+)?(?:whatsapp\s+)?message\s+to)\s+(.+?)\s+on\s+whatsapp(?:\s+(?:saying|that|:)\s+(.+))?$/i);
  if (waMatch && waMatch[2]) {
    const waInfo = resolveTargetInfo('whatsapp');
    await ensureTargetFocused(waInfo);
    await sleep(1600);
    const typed = await pasteTextToTarget(waInfo, waMatch[2].trim(), { pressEnter: true });
    return {
      success: typed,
      displayName: `WhatsApp → ${waMatch[1].trim()}`,
      message: typed ? `Typed WhatsApp message for ${waMatch[1].trim()}.` : 'Opened WhatsApp, but could not verify typing.',
    };
  }

  // 11. Timed playback + search across platforms + generic open/visit fallback
  const { durationSeconds, cleaned: textWithoutDur } = parseDurationAndStrip(text);

  const searchOnMatch = textWithoutDur.match(
    /^(?:(?:please|can you|could you)\s+)?(?:search(?:\s+for)?|look\s+up|find)\s+(.+?)\s+(?:on|in)\s+([a-z0-9_.\s-]+)$/i
  );
  if (searchOnMatch) {
    const query = searchOnMatch[1].trim();
    const svcInfo = resolveTargetInfo(searchOnMatch[2].trim());
    const res = await launchApp(svcInfo.kind === 'window' ? searchOnMatch[2].trim() : svcInfo.id, { query, actionType: 'search' });
    return {
      success: res.success,
      displayName: res.displayName,
      message: res.success ? `Searched "${query}" on ${res.displayName}.` : res.error,
      error: res.error,
    };
  }

  const playMatch = textWithoutDur.match(
    /^(?:(?:please|can you|could you)\s+)?(?:(?:open|launch|start)\s+and\s+)?(?:play|stream|listen\s+to|scroll|watch|browse)\s+(.+?)(?:\s+(?:on|in)\s+(youtube|yt|spotify))?$/i
  );
  if (playMatch) {
    const rawQuery = playMatch[1].trim();
    const svc = (playMatch[2] || 'youtube').toLowerCase() === 'spotify' ? 'spotify' : 'youtube';
    const res = await launchApp(svc, { query: rawQuery, actionType: 'play' });
    const isShorts = /\b(?:shorts|reels)\b/i.test(rawQuery);
    const durationWatch = durationSeconds > 0
      ? {
          targetHint: isShorts ? 'Shorts' : (svc === 'spotify' ? 'Spotify' : 'YouTube'),
          durationSeconds,
          autoScroll: isShorts,
        }
      : undefined;
    return {
      success: res.success,
      displayName: res.displayName,
      message: `Opened ${res.displayName}${durationSeconds > 0 ? ` (timer: ${durationSeconds}s)` : ''}.`,
      durationWatch,
      error: res.error,
    };
  }

  const openClean = textWithoutDur
    .replace(/^(?:(?:please|can you|could you)\s+)?(?:open|launch|start|run|go\s+to|visit|navigate\s+to)\s+/i, '')
    .trim();

  const targetInfo = resolveTargetInfo(openClean);
  if (targetInfo.kind === 'url' && targetInfo.webUrl) {
    await runPowerShellEncodedSta(`Start-Process '${escapePsSingle(targetInfo.webUrl)}'`, 4000);
    return {
      success: true,
      displayName: targetInfo.displayName,
      message: `Opened ${targetInfo.webUrl} in browser.`,
    };
  }

  // Try JARVIS LLM planning/answering for unrecognized commands or open-ended requests
  if (allowLlm && targetInfo.kind === 'window') {
    const llmPlan = await planWithJarvisLLM(text, conversationState.history);
    if (llmPlan) {
      if (llmPlan.mode === 'actions' && llmPlan.actions.length > 0) {
        const subResults = [];
        for (const act of llmPlan.actions.slice(0, 6)) {
          subResults.push(await executeSingleClause(act, false));
        }
        const okAny = subResults.some((s) => s.success);
        return {
          success: okAny,
          displayName: `JARVIS (${llmPlan.modelUsed})`,
          message: llmPlan.reply || subResults.map((s) => s.message || s.error).filter(Boolean).join(' '),
        };
      }
      if (llmPlan.reply) {
        return {
          success: true,
          displayName: `JARVIS (${llmPlan.modelUsed})`,
          message: llmPlan.reply,
        };
      }
    }
  }

  const hasExplicitLaunchVerb = /^(?:(?:please|can you|could you)\s+)?(?:open|launch|start|run|go\s+to|visit|navigate\s+to|search(?:\s+for)?|google|find|show|play)\b/i.test(textWithoutDur);
  const looksLikeBareSingleApp = targetInfo.kind === 'app' || targetInfo.kind === 'web' || targetInfo.kind === 'url';

  if (!hasExplicitLaunchVerb && !looksLikeBareSingleApp) {
    return {
      success: true,
      isChat: true,
      displayName: 'Doraemon Companion',
      message: `I heard "${text}". I'm running in offline desktop mode (no local Ollama or AI key connected for open-ended Q&A yet), so I didn't open your browser automatically. Want me to search Google for it or help with a Windows app instead?`,
      customSuggestions: [`Search ${text.slice(0, 36)} on Google`, 'What can you do?', 'System status'],
    };
  }

  rememberTarget(targetInfo);
  if (targetInfo.kind === 'web' && !durationSeconds) {
    const tabSwitched = await switchBrowserTabIfOpen(targetInfo.displayName || targetInfo.id);
    if (tabSwitched) {
      return {
        success: true,
        actedTargetId: targetInfo.id,
        displayName: targetInfo.displayName,
        message: `Switched to open ${targetInfo.displayName} tab.`,
      };
    }
  }
  const launchRes = await launchApp(targetInfo.kind === 'window' ? openClean : targetInfo.id);
  const durationWatch = durationSeconds > 0
    ? { targetHint: launchRes.displayName || 'YouTube', durationSeconds, autoScroll: /shorts/i.test(openClean) }
    : undefined;
  return {
    success: launchRes.success,
    actedTargetId: targetInfo.id,
    displayName: launchRes.displayName,
    message: launchRes.success
      ? `Opened ${launchRes.displayName}${durationSeconds > 0 ? ` (timer: ${durationSeconds}s)` : ''}.`
      : launchRes.error,
    durationWatch,
    error: launchRes.error,
  };
}

/**
 * Main entry point invoked when Python port-8000 backend is offline or unavailable.
 * Executes independent app/web launches concurrently in parallel while running
 * window-focus/typing/clipboard GUI actions cleanly in sequential order.
 */
async function executeLocalAutomation(rawText) {
  const normalized = normalizeCommandTypos(rawText);
  const clauses = splitCompoundClauses(normalized);

  const results = [];
  let i = 0;
  while (i < clauses.length) {
    // Batch consecutive parallelizable launches/URLs together for fast multitasking
    if (isParallelLaunchClause(clauses[i])) {
      const parallelBatch = [];
      while (i < clauses.length && isParallelLaunchClause(clauses[i])) {
        parallelBatch.push(clauses[i]);
        i += 1;
      }
      const batchRes = await Promise.all(parallelBatch.map((c) => executeSingleClause(c)));
      results.push(...batchRes);
    } else {
      const r = await executeSingleClause(clauses[i]);
      results.push(r);
      i += 1;
      if (!r.success && clauses.length === 1) break;
      if (i < clauses.length) await sleep(300);
    }
  }

  const allSucceeded = results.length > 0 && results.every((r) => r.success);
  const anySucceeded = results.some((r) => r.success);
  const combinedDisplay = results.map((r) => r.displayName).filter(Boolean).join(' + ') || rawText;
  const summaryMessages = results.map((r) => r.message || r.error).filter(Boolean);
  const explanation = summaryMessages.join(' ') || `Completed ${combinedDisplay}.`;
  const durationWatch = results.map((r) => r.durationWatch).find(Boolean);
  const suggestions = buildFollowUpSuggestions(clauses, results);

  conversationState.history.push({ user: rawText, assistant: explanation });
  if (conversationState.history.length > 6) conversationState.history.shift();

  return {
    success: allSucceeded || anySucceeded,
    verified: allSucceeded,
    displayName: combinedDisplay,
    mode: 'real',
    normalizedCommand: normalized,
    explanation,
    suggestions,
    durationWatch,
    error: allSucceeded ? undefined : summaryMessages.join(' '),
  };
}

module.exports = {
  normalizeCommandTypos,
  resolveTargetInfo,
  parseAiWorkflowCommand,
  extractEmailSubjectAndBody,
  splitCompoundClauses,
  executeLocalAutomation,
  readActiveScreenOcr,
  listUiElements,
  clickUiOrOcrTarget,
  scrollActiveWindow,
  switchBrowserTabIfOpen,
  conversationState,
};
