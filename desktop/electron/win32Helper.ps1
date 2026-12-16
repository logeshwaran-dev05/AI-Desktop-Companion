if (-not ([System.Management.Automation.PSTypeName]'VertexWin32').Type) {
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

    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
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
    [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)] public static extern IntPtr SendMessage(IntPtr hWnd, uint Msg, IntPtr wParam, IntPtr lParam);

    public const uint INPUT_KEYBOARD = 1;
    public const uint KEYEVENTF_KEYUP = 0x0002;
    public const uint KEYEVENTF_UNICODE = 0x0004;
    public const uint MOUSEEVENTF_LEFTDOWN = 0x0002;
    public const uint MOUSEEVENTF_LEFTUP = 0x0004;
    public const uint SWP_NOSIZE = 0x0001;
    public const uint SWP_SHOWWINDOW = 0x0040;
    public const uint WM_GETTEXTLENGTH = 0x000E;
    public const uint WM_CLOSE = 0x0010;
    public const int SW_MAXIMIZE = 3;
    public const int SW_SHOW = 5;
    public const int SW_MINIMIZE = 6;
    public const int SW_RESTORE = 9;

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

        if (wantsNotepad) {
            // Pass 1: Prefer Notepad window with detected RichEditD2DPT / Edit child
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
            if (found != IntPtr.Zero) return found;

            // Pass 2: Fallback for newer Win11 builds where RichEditD2DPT is nested/layered
            EnumWindows((hWnd, lParam) => {
                if (!IsWindowVisible(hWnd)) return true;
                StringBuilder sbClass = new StringBuilder(128);
                GetClassName(hWnd, sbClass, 128);
                StringBuilder sbTitle = new StringBuilder(512);
                GetWindowText(hWnd, sbTitle, 512);
                string tLow = sbTitle.ToString().ToLowerInvariant();
                if (tLow.Contains("omnicompanion") || tLow.Contains("jm vertex")) return true;
                if (sbClass.ToString().Equals("Notepad", StringComparison.OrdinalIgnoreCase) || tLow.Contains("notepad")) {
                    found = hWnd;
                    return false;
                }
                return true;
            }, IntPtr.Zero);
            return found;
        }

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
        try { SetProcessDPIAware(); } catch {}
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

        IntPtr clickTarget = FindEditorChild(hWnd);
        bool isMainFrame = false;
        if (clickTarget == IntPtr.Zero) {
            StringBuilder sbClass = new StringBuilder(128);
            GetClassName(hWnd, sbClass, 128);
            if (sbClass.ToString().Equals("Notepad", StringComparison.OrdinalIgnoreCase)) {
                clickTarget = hWnd;
                isMainFrame = true;
            }
        }

        if (clickTarget != IntPtr.Zero) {
            RECT r;
            if (GetWindowRect(clickTarget, out r) && (r.Right - r.Left) > 120 && (r.Bottom - r.Top) > 120) {
                int cx = (r.Left + r.Right) / 2;
                int cy = isMainFrame ? Math.Min(r.Bottom - 60, r.Top + 180) : (r.Top + r.Bottom) / 2;
                POINT pt = new POINT { X = cx, Y = cy };
                IntPtr hit = WindowFromPoint(pt);
                uint hitPid;
                GetWindowThreadProcessId(hit, out hitPid);
                if (hitPid != pidTgt) {
                    SetWindowPos(hWnd, IntPtr.Zero, 60, 60, 0, 0, SWP_NOSIZE | SWP_SHOWWINDOW);
                    System.Threading.Thread.Sleep(100);
                    GetWindowRect(clickTarget, out r);
                    cx = (r.Left + r.Right) / 2;
                    cy = isMainFrame ? Math.Min(r.Bottom - 60, r.Top + 180) : (r.Top + r.Bottom) / 2;
                    pt = new POINT { X = cx, Y = cy };
                    hit = WindowFromPoint(pt);
                    GetWindowThreadProcessId(hit, out hitPid);
                }
                if (hitPid == pidTgt) {
                    SetCursorPos(cx, cy);
                    System.Threading.Thread.Sleep(30);
                    mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, UIntPtr.Zero);
                    System.Threading.Thread.Sleep(20);
                    mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, UIntPtr.Zero);
                    System.Threading.Thread.Sleep(60);
                }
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

    public static void SendKeyCombo(byte[] vks) {
        if (vks == null || vks.Length == 0) return;
        foreach (byte vk in vks) {
            keybd_event(vk, 0, 0, UIntPtr.Zero);
            System.Threading.Thread.Sleep(25);
        }
        for (int i = vks.Length - 1; i >= 0; i--) {
            keybd_event(vks[i], 0, KEYEVENTF_KEYUP, UIntPtr.Zero);
            System.Threading.Thread.Sleep(25);
        }
    }

    public static bool CloseHwnd(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return false;
        return PostMessage(hWnd, WM_CLOSE, IntPtr.Zero, IntPtr.Zero);
    }

    public static bool SetWindowState(IntPtr hWnd, int cmdShow) {
        if (hWnd == IntPtr.Zero) hWnd = GetForegroundWindow();
        if (hWnd == IntPtr.Zero) return false;
        return ShowWindow(hWnd, cmdShow);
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
}
