/**
 * LOCAL WIN32 & MULTI-COMMAND AUTOMATION ENGINE (Electron Main Process)
 * =====================================================================
 * Executes typography-tolerant, multi-step, typing, copy/paste, AI prompting,
 * and arbitrary website destination tasks natively on Windows using ShellExecute
 * + Win32 SendInput/Clipboard via Base64-encoded STA PowerShell, even when the
 * optional Python FastAPI backend (port 8000) is offline or unavailable.
 */

const { execFile } = require('child_process');
const { APP_REGISTRY, launchApp } = require('./appLauncher.cjs');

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
]);

const DEFAULT_TYPED_SAMPLE =
  'Hello from OmniCompanion!\n' +
  'Your AI Desktop Companion is ready to help with your daily tasks.\n' +
  'Have a productive and awesome day!';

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
 * Runs a PowerShell script with `-STA -EncodedCommand` (UTF-16LE Base64) so
 * System.Windows.Forms.Clipboard and nested quotes behave reliably.
 */
function runPowerShellEncodedSta(scriptText, timeoutMs = 8000) {
  return new Promise((resolve) => {
    const encoded = Buffer.from(String(scriptText), 'utf16le').toString('base64');
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-STA', '-WindowStyle', 'Hidden', '-EncodedCommand', encoded],
      { windowsHide: true, timeout: timeoutMs },
      (err, stdout, stderr) => {
        if (err) {
          resolve({ ok: false, stdout: (stdout || '').trim(), stderr: (stderr || err.message || '').trim() });
          return;
        }
        resolve({ ok: true, stdout: (stdout || '').trim(), stderr: (stderr || '').trim() });
      }
    );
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
 * Win32 C# helper embedded into STA PowerShell so window enumeration, class matching
 * (e.g. `Notepad` class), thread focus attach, and SendInput Ctrl+V/Ctrl+C/Enter
 * execute cleanly without external Python or native addons.
 */
const WIN32_CSHARP_TYPE = `
Add-Type -TypeDefinition @"
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

public class VertexWin32 {
    public delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    public struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct MOUSEINPUT {
        public int dx;
        public int dy;
        public uint mouseData;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct KEYBDINPUT {
        public ushort wVk;
        public ushort wScan;
        public uint dwFlags;
        public uint time;
        public IntPtr dwExtraInfo;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct HARDWAREINPUT {
        public uint uMsg;
        public ushort wParamL;
        public ushort wParamH;
    }

    [StructLayout(LayoutKind.Explicit)]
    public struct INPUTUNION {
        [FieldOffset(0)] public MOUSEINPUT mi;
        [FieldOffset(0)] public KEYBDINPUT ki;
        [FieldOffset(0)] public HARDWAREINPUT hi;
    }

    [StructLayout(LayoutKind.Sequential)]
    public struct INPUT {
        public uint type;
        public INPUTUNION u;
    }

    [DllImport("user32.dll")] public static extern bool EnumWindows(EnumWindowsProc enumProc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool EnumChildWindows(IntPtr hWndParent, EnumWindowsProc enumProc, IntPtr lParam);
    [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern void SwitchToThisWindow(IntPtr hWnd, bool fAltTab);
    [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr hWnd, int nCmdShow);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hWnd, IntPtr hWndInsertAfter, int X, int Y, int cx, int cy, uint uFlags);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT Point);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);
    [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);
    [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
    [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool fAttach);
    [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();
    [DllImport("user32.dll")] public static extern void keybd_event(byte bVk, byte bScan, uint dwFlags, UIntPtr dwExtraInfo);
    [DllImport("user32.dll", SetLastError=true)] public static extern uint SendInput(uint nInputs, INPUT[] pInputs, int cbSize);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    public const uint INPUT_KEYBOARD = 1;
    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const uint KEYEVENTF_UNICODE = 0x0004;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint SWP_NOSIZE = 0x0001;
    public const uint SWP_SHOWWINDOW = 0x0040;
    public const uint WM_GETTEXTLENGTH = 0x000E;
    public const int SW_RESTORE = 9;
    public const int SW_SHOW = 5;

    public static IntPtr FindEditorChild(IntPtr parent) {
        if (parent == IntPtr.Zero) return IntPtr.Zero;
        IntPtr editor = IntPtr.Zero;
        EnumChildWindows(parent, (child, lParam) => {
            if (!IsWindowVisible(child)) return true;
            StringBuilder sb = new StringBuilder(128);
            GetClassName(child, sb, 128);
            string cls = sb.ToString();
            if (cls.Equals("RichEditD2DPT", StringComparison.OrdinalIgnoreCase) ||
                cls.Equals("Edit", StringComparison.OrdinalIgnoreCase)) {
                editor = child;
                return false;
            }
            return true;
        }, IntPtr.Zero);
        return editor;
    }

    public static IntPtr FindWindowByHints(string[] hints) {
        IntPtr found = IntPtr.Zero;
        bool wantsNotepad = false;
        foreach (string h in hints) {
            if (!string.IsNullOrWhiteSpace(h) && h.Trim().Equals("notepad", StringComparison.OrdinalIgnoreCase)) {
                wantsNotepad = true;
                break;
            }
        }

        // Pass 1: Prefer native Notepad window whose editor child (RichEditD2DPT/Edit) is mounted
        if (wantsNotepad) {
            EnumWindows((hWnd, lParam) => {
                if (!IsWindowVisible(hWnd)) return true;
                StringBuilder sbClass = new StringBuilder(128);
                GetClassName(hWnd, sbClass, 128);
                if (sbClass.ToString().Equals("Notepad", StringComparison.OrdinalIgnoreCase)) {
                    if (FindEditorChild(hWnd) != IntPtr.Zero) {
                        found = hWnd;
                        return false;
                    }
                }
                return true;
            }, IntPtr.Zero);
            return found;
        }

        // Pass 2: Title substring match (skipping JM Vertex / OmniCompanion windows)
        EnumWindows((hWnd, lParam) => {
            if (!IsWindowVisible(hWnd)) return true;
            StringBuilder sbTitle = new StringBuilder(512);
            GetWindowText(hWnd, sbTitle, 512);
            string title = sbTitle.ToString();
            if (string.IsNullOrWhiteSpace(title)) return true;
            string tLow = title.ToLowerInvariant();
            if (tLow.Contains("omnicompanion") || tLow.Contains("jm vertex")) return true;

            foreach (string h in hints) {
                if (string.IsNullOrWhiteSpace(h)) continue;
                string hl = h.Trim().ToLowerInvariant();
                if (tLow.Contains(hl)) {
                    found = hWnd;
                    return false;
                }
            }
            return true;
        }, IntPtr.Zero);
        return found;
    }

    public static bool FocusHwnd(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return false;
        if (IsIconic(hWnd)) ShowWindow(hWnd, SW_RESTORE);
        else ShowWindow(hWnd, SW_SHOW);

        IntPtr fg = GetForegroundWindow();
        uint pidFg;
        uint fgThread = fg != IntPtr.Zero ? GetWindowThreadProcessId(fg, out pidFg) : 0;
        uint pidTgt;
        uint tgtThread = GetWindowThreadProcessId(hWnd, out pidTgt);
        uint curThread = GetCurrentThreadId();

        bool attachedFg = false;
        bool attachedTgt = false;
        try {
            if (fgThread != 0 && fgThread != curThread) attachedFg = AttachThreadInput(curThread, fgThread, true);
            if (tgtThread != 0 && tgtThread != curThread) attachedTgt = AttachThreadInput(curThread, tgtThread, true);
            BringWindowToTop(hWnd);
            SetForegroundWindow(hWnd);
            SwitchToThisWindow(hWnd, true);
        } finally {
            if (attachedTgt) AttachThreadInput(curThread, tgtThread, false);
            if (attachedFg) AttachThreadInput(curThread, fgThread, false);
        }

        // If editor child exists (e.g. Notepad RichEditD2DPT), ensure window is un-occluded & click editor
        IntPtr editor = FindEditorChild(hWnd);
        if (editor != IntPtr.Zero) {
            RECT r;
            if (GetWindowRect(editor, out r) && (r.Right - r.Left) > 40 && (r.Bottom - r.Top) > 40) {
                int cx = r.Left + Math.Min(100, (r.Right - r.Left) / 3);
                int cy = r.Top + Math.Min(80, (r.Bottom - r.Top) / 3);
                POINT pt = new POINT { X = cx, Y = cy };
                IntPtr hit = WindowFromPoint(pt);
                uint hitPid;
                GetWindowThreadProcessId(hit, out hitPid);
                if (hitPid != pidTgt) {
                    SetWindowPos(hWnd, IntPtr.Zero, 60, 60, 0, 0, SWP_NOSIZE | SWP_SHOWWINDOW);
                    System.Threading.Thread.Sleep(80);
                    GetWindowRect(editor, out r);
                    cx = r.Left + Math.Min(100, (r.Right - r.Left) / 3);
                    cy = r.Top + Math.Min(80, (r.Bottom - r.Top) / 3);
                }
                SetCursorPos(cx, cy);
                System.Threading.Thread.Sleep(30);
                mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
                System.Threading.Thread.Sleep(20);
                mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
                System.Threading.Thread.Sleep(50);
            }
        }
        return GetForegroundWindow() == hWnd;
    }

    public static void SendCtrlKey(byte vk) {
        keybd_event(0x11, 0, 0, UIntPtr.Zero);
        System.Threading.Thread.Sleep(25);
        keybd_event(vk, 0, 0, UIntPtr.Zero);
        System.Threading.Thread.Sleep(25);
        keybd_event(vk, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
        System.Threading.Thread.Sleep(25);
        keybd_event(0x11, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }

    public static void PressEnter() {
        keybd_event(0x0D, 0, 0, UIntPtr.Zero);
        System.Threading.Thread.Sleep(25);
        keybd_event(0x0D, 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
    }

    public static bool TypeUnicodeText(string text, int delayMs) {
        if (string.IsNullOrEmpty(text)) return false;
        int cbSize = Marshal.SizeOf(typeof(INPUT));
        foreach (char ch in text) {
            if (ch == '\r') continue;
            if (ch == '\n') {
                PressEnter();
                if (delayMs > 0) System.Threading.Thread.Sleep(delayMs);
                continue;
            }
            INPUT[] inputs = new INPUT[2];
            inputs[0].type = INPUT_KEYBOARD;
            inputs[0].u.ki.wVk = 0;
            inputs[0].u.ki.wScan = (ushort)ch;
            inputs[0].u.ki.dwFlags = KEYEVENTF_UNICODE;
            inputs[1].type = INPUT_KEYBOARD;
            inputs[1].u.ki.wVk = 0;
            inputs[1].u.ki.wScan = (ushort)ch;
            inputs[1].u.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP;
            uint sent = SendInput(2, inputs, cbSize);
            if (sent == 0) return false;
            if (delayMs > 0) System.Threading.Thread.Sleep(delayMs);
        }
        return true;
    }

    public static bool VerifyEditorHasText(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return false;
        StringBuilder sbTitle = new StringBuilder(512);
        GetWindowText(hWnd, sbTitle, 512);
        string title = sbTitle.ToString().Trim();
        if (title.StartsWith("*")) return true;
        IntPtr editor = FindEditorChild(hWnd);
        if (editor != IntPtr.Zero) {
            int len = (int)SendMessage(editor, WM_GETTEXTLENGTH, IntPtr.Zero, IntPtr.Zero);
            if (len > 0) return true;
        }
        return false;
    }
}
"@
`;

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
  const useDirectUnicode = !pasteExistingClipboard && strText.length > 0 && strText.length <= 200;
  const isNotepadTarget = Boolean(targetInfo && targetInfo.id === 'notepad');
  const textB64 = pasteExistingClipboard ? '' : toBase64Utf8(strText);

  const script = `
Add-Type -AssemblyName System.Windows.Forms
${WIN32_CSHARP_TYPE}
$h = [IntPtr]::Zero
${
  hintArrayPs
    ? `$h = [VertexWin32]::FindWindowByHints(@(${hintArrayPs}))\nif ($h -ne [IntPtr]::Zero) { [void][VertexWin32]::FocusHwnd($h); Start-Sleep -Milliseconds 180 }`
    : ''
}
${
  pasteExistingClipboard
    ? `Start-Sleep -Milliseconds 90\n[VertexWin32]::SendCtrlKey(0x56)`
    : `$bytes = [System.Convert]::FromBase64String('${textB64}')\n$txt = [System.Text.Encoding]::UTF8.GetString($bytes)\n$typed = $false\n${
        useDirectUnicode
          ? `if ($txt.Length -gt 0) { $typed = [VertexWin32]::TypeUnicodeText($txt, 10) }\nif (-not $typed -and $txt.Length -gt 0) { [System.Windows.Forms.Clipboard]::SetText($txt); Start-Sleep -Milliseconds 90; [VertexWin32]::SendCtrlKey(0x56) }`
          : `if ($txt.Length -gt 0) { [System.Windows.Forms.Clipboard]::SetText($txt); Start-Sleep -Milliseconds 90; [VertexWin32]::SendCtrlKey(0x56) }`
      }`
}
${pressEnter ? 'Start-Sleep -Milliseconds 280\n[VertexWin32]::PressEnter()' : ''}
${
  isNotepadTarget
    ? `Start-Sleep -Milliseconds 180
if ($h -ne [IntPtr]::Zero -and -not [VertexWin32]::VerifyEditorHasText($h)) {
  [void][VertexWin32]::FocusHwnd($h)
  Start-Sleep -Milliseconds 160
  if (-not '${pasteExistingClipboard ? '1' : ''}' -and $txt.Length -gt 0) {
    [System.Windows.Forms.Clipboard]::SetText($txt)
  }
  Start-Sleep -Milliseconds 90
  [VertexWin32]::SendCtrlKey(0x56)
  Start-Sleep -Milliseconds 160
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

/**
 * Splits compound commands (";", "then", "and <verb>") unless the command is an
 * atomic paired flow ("open X and type Y", "copy from X and paste at Y", "ask AI ... and paste at Y").
 */
function splitCompoundClauses(normalizedText) {
  // Check atomic flows first so we don't prematurely tear them apart
  if (/^(?:please\s+)?(?:open|launch|start|run)\s+.+?\s+and\s+(?:type|write|enter)\s+.+$/i.test(normalizedText)) {
    if (!parseAiWorkflowCommand(normalizedText)) {
      return [normalizedText];
    }
  }
  if (/^copy\s+(?:(?:from|of)\s+.+?\s+)?and\s+paste\s+(?:(?:it\s+)?(?:in|into|to|at|on)\s+.+)?$/i.test(normalizedText)) {
    return [normalizedText];
  }
  if (parseAiWorkflowCommand(normalizedText)) {
    return [normalizedText];
  }

  const rawParts = normalizedText
    .split(
      /\s*(?:;|&&|\bthen\b|\bafter\s+that\b|\bnext\b|,(?=\s*(?:open|launch|start|play|search|type|write|enter|ask|copy|paste|visit|go|close)\b)|\band\s+(?=(?:open|launch|start|run|play|search|find|ask|tell|prompt|go|visit|navigate|copy|paste|close|type|write|enter|notepad|calculator|chrome|edge|paint|vscode|youtube|spotify|whatsapp|gmail)\b))/i
    )
    .map((s) => s.trim())
    .filter(Boolean);

  // Merge adjacent ["open notepad", "type hello"] into one atomic open+type clause
  const merged = [];
  for (let i = 0; i < rawParts.length; i += 1) {
    const cur = rawParts[i];
    const nxt = rawParts[i + 1];
    if (
      nxt &&
      /^(?:open|launch|start)\s+([a-z0-9_.\s-]+)$/i.test(cur) &&
      /^(?:type|write|enter)\s+(.+)$/i.test(nxt) &&
      !/\s+(?:in|into|inside|at)\s+/i.test(nxt)
    ) {
      merged.push(`${cur} and ${nxt}`);
      i += 1;
    } else {
      merged.push(cur);
    }
  }
  return merged;
}

async function executeSingleClause(clause) {
  const text = clause.trim();

  // 1. AI prompt -> get response -> paste into mail / app / website
  const aiWorkflow = parseAiWorkflowCommand(text);
  if (aiWorkflow) {
    const { aiInfo, promptBody, destTarget, recipientEmail } = aiWorkflow;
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
    const targetInfo = resolveTargetInfo(openTypeMatch[1]);
    const content = resolveSampleOrLiteralText(openTypeMatch[2]);
    await ensureTargetFocused(targetInfo);
    if (targetInfo.kind === 'app') await sleep(900);
    const ok = await pasteTextToTarget(targetInfo, content, { pressEnter: false });
    return {
      success: ok,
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
    const srcInfo = resolveTargetInfo(copyPasteMatch[1] || 'active_window');
    const dstInfo = resolveTargetInfo(copyPasteMatch[2] || 'active_window');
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

  // 5. Standalone paste [in|into|to|at|on <dest>]
  const pasteOnly = text.match(/^paste(?:\s+(?:it\s+)?(?:in|into|to|at|on)\s+([a-z0-9_.\-/: ]+))?$/i);
  if (pasteOnly) {
    const dstInfo = resolveTargetInfo(pasteOnly[1] || 'active_window');
    const pastedOk = await pasteTextToTarget(dstInfo, '', { pasteExistingClipboard: true });
    return {
      success: pastedOk,
      displayName: dstInfo.displayName,
      message: pastedOk ? `Pasted clipboard content into ${dstInfo.displayName}.` : `Failed to paste into ${dstInfo.displayName}.`,
    };
  }

  // 6. Standalone type / write [in|into|inside|at <dest>]
  const typeOnly = text.match(/^(?:(?:please|can you|could you)\s+)?(?:type|write|enter)\s+(.+)$/i);
  if (typeOnly) {
    let content = typeOnly[1].trim();
    let dstInfo = resolveTargetInfo('active_window');
    const inTarget = content.match(/^(.+?)\s+(?:in|into|inside|at)\s+([a-z0-9_.\-/: ]+)$/i);
    if (inTarget) {
      const cand = resolveTargetInfo(inTarget[2]);
      if (cand.kind === 'app' || cand.kind === 'web' || cand.kind === 'url') {
        content = inTarget[1].trim();
        dstInfo = cand;
      }
    }
    const finalContent = resolveSampleOrLiteralText(content);
    const ok = await pasteTextToTarget(dstInfo, finalContent, { pressEnter: false });
    return {
      success: ok,
      displayName: dstInfo.displayName,
      message: ok ? `Typed "${finalContent.slice(0, 60)}" into ${dstInfo.displayName}.` : `Failed to type into ${dstInfo.displayName}.`,
    };
  }

  // 7. Generic open / launch / play / visit / fallback clause -> launchApp
  const openClean = text
    .replace(/^(?:(?:please|can you|could you)\s+)?(?:open|launch|start|run|go\s+to|visit|navigate\s+to)\s+/i, '')
    .trim();

  const playMatch = openClean.match(/^play\s+(.+?)(?:\s+on\s+(youtube|yt|spotify))?$/i);
  if (playMatch) {
    const svc = (playMatch[2] || 'youtube').toLowerCase() === 'spotify' ? 'spotify' : 'youtube';
    const res = await launchApp(svc, { query: playMatch[1].trim() });
    return {
      success: res.success,
      displayName: res.displayName,
      message: `Opened ${res.displayName}.`,
      error: res.error,
    };
  }

  const targetInfo = resolveTargetInfo(openClean);
  if (targetInfo.kind === 'url' && targetInfo.webUrl) {
    await runPowerShellEncodedSta(`Start-Process '${escapePsSingle(targetInfo.webUrl)}'`, 4000);
    return {
      success: true,
      displayName: targetInfo.displayName,
      message: `Opened ${targetInfo.webUrl} in browser.`,
    };
  }

  const launchRes = await launchApp(targetInfo.kind === 'window' ? openClean : targetInfo.id);
  return {
    success: launchRes.success,
    displayName: launchRes.displayName,
    message: launchRes.success ? `Opened ${launchRes.displayName}.` : launchRes.error,
    error: launchRes.error,
  };
}

/**
 * Main entry point invoked when Python port-8000 backend is offline or unavailable.
 */
async function executeLocalAutomation(rawText) {
  const normalized = normalizeCommandTypos(rawText);
  const clauses = splitCompoundClauses(normalized);

  const results = [];
  for (let i = 0; i < clauses.length; i += 1) {
    const r = await executeSingleClause(clauses[i]);
    results.push(r);
    if (!r.success && clauses.length === 1) break;
    if (i < clauses.length - 1) await sleep(350);
  }

  const allSucceeded = results.length > 0 && results.every((r) => r.success);
  const anySucceeded = results.some((r) => r.success);
  const combinedDisplay = results.map((r) => r.displayName).filter(Boolean).join(' + ') || rawText;
  const summaryMessages = results.map((r) => r.message || r.error).filter(Boolean);

  return {
    success: allSucceeded || anySucceeded,
    verified: allSucceeded,
    displayName: combinedDisplay,
    mode: 'real',
    normalizedCommand: normalized,
    explanation: summaryMessages.join(' ') || `Completed ${combinedDisplay}.`,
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
};
