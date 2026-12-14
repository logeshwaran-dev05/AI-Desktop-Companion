"""
Windows Native GUI Automation Primitives.
=========================================
Implements pure Windows Win32 API interactions via ctypes:
- Unicode keyboard typing (SendInput)
- Hotkeys and special keys (Ctrl+C, Ctrl+V, Enter, etc.)
- Native Windows Unicode Clipboard Read/Write
- Window focusing and elevation
- Simulated mouse clicks

Zero third-party pip dependencies required; works natively on Windows 10 and 11.
"""

import time
import ctypes
from ctypes import wintypes
from typing import Any, Dict, List, Optional, Tuple

# Win32 Constants
INPUT_KEYBOARD = 1
INPUT_MOUSE = 0
KEYEVENTF_KEYUP = 0x0002
KEYEVENTF_UNICODE = 0x0004
CF_UNICODETEXT = 13
GMEM_MOVEABLE = 0x0002

# Mouse flags
MOUSEEVENTF_ABSOLUTE = 0x8000
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004

user32 = ctypes.windll.user32 if hasattr(ctypes, "windll") else None
kernel32 = ctypes.windll.kernel32 if hasattr(ctypes, "windll") else None

if kernel32:
    kernel32.GlobalAlloc.argtypes = [wintypes.UINT, ctypes.c_size_t]
    kernel32.GlobalAlloc.restype = wintypes.HGLOBAL
    kernel32.GlobalLock.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalLock.restype = ctypes.c_void_p
    kernel32.GlobalUnlock.argtypes = [wintypes.HGLOBAL]
    kernel32.GlobalUnlock.restype = wintypes.BOOL

if user32:
    user32.GetClipboardData.argtypes = [wintypes.UINT]
    user32.GetClipboardData.restype = wintypes.HANDLE
    user32.SetClipboardData.argtypes = [wintypes.UINT, wintypes.HANDLE]
    user32.SetClipboardData.restype = wintypes.HANDLE
    user32.OpenClipboard.argtypes = [wintypes.HWND]
    user32.OpenClipboard.restype = wintypes.BOOL
    user32.CloseClipboard.restype = wintypes.BOOL
    user32.EmptyClipboard.restype = wintypes.BOOL
    if hasattr(user32, "GetForegroundWindow"):
        user32.GetForegroundWindow.restype = wintypes.HWND
    if hasattr(user32, "SetForegroundWindow"):
        user32.SetForegroundWindow.argtypes = [wintypes.HWND]
        user32.SetForegroundWindow.restype = wintypes.BOOL
    if hasattr(user32, "BringWindowToTop"):
        user32.BringWindowToTop.argtypes = [wintypes.HWND]
        user32.BringWindowToTop.restype = wintypes.BOOL
    if hasattr(user32, "GetWindowThreadProcessId"):
        user32.GetWindowThreadProcessId.argtypes = [wintypes.HWND, ctypes.POINTER(wintypes.DWORD)]
        user32.GetWindowThreadProcessId.restype = wintypes.DWORD
    if hasattr(user32, "AttachThreadInput"):
        user32.AttachThreadInput.argtypes = [wintypes.DWORD, wintypes.DWORD, wintypes.BOOL]
        user32.AttachThreadInput.restype = wintypes.BOOL
    if hasattr(user32, "ShowWindow"):
        user32.ShowWindow.argtypes = [wintypes.HWND, ctypes.c_int]
        user32.ShowWindow.restype = wintypes.BOOL
    if hasattr(user32, "SetCursorPos"):
        user32.SetCursorPos.argtypes = [ctypes.c_int, ctypes.c_int]
        user32.SetCursorPos.restype = wintypes.BOOL
    if hasattr(user32, "SendInput"):
        user32.SendInput.argtypes = [wintypes.UINT, ctypes.c_void_p, ctypes.c_int]
        user32.SendInput.restype = wintypes.UINT


class KEYBDINPUT(ctypes.Structure):
    _fields_ = [
        ("wVk", wintypes.WORD),
        ("wScan", wintypes.WORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.c_void_p),
    ]


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", wintypes.LONG),
        ("dy", wintypes.LONG),
        ("mouseData", wintypes.DWORD),
        ("dwFlags", wintypes.DWORD),
        ("time", wintypes.DWORD),
        ("dwExtraInfo", ctypes.c_void_p),
    ]


class INPUT(ctypes.Structure):
    class _INPUT(ctypes.Union):
        _fields_ = [("ki", KEYBDINPUT), ("mi", MOUSEINPUT)]
    _anonymous_ = ("_input",)
    _fields_ = [("type", wintypes.DWORD), ("_input", _INPUT)]


VK_CODES = {
    "enter": 0x0D,
    "return": 0x0D,
    "tab": 0x09,
    "esc": 0x1B,
    "escape": 0x1B,
    "space": 0x20,
    "backspace": 0x08,
    "delete": 0x2E,
    "del": 0x2E,
    "insert": 0x2D,
    "home": 0x24,
    "end": 0x23,
    "pageup": 0x21,
    "pgup": 0x21,
    "pagedown": 0x22,
    "pgdn": 0x22,
    "up": 0x26,
    "down": 0x28,
    "left": 0x25,
    "right": 0x27,
    "capslock": 0x14,
    "printscreen": 0x2C,
    "media_next": 0xB0,
    "media_prev": 0xB1,
    "media_stop": 0xB2,
    "media_play_pause": 0xB3,
    "win": 0x5B,
    "lwin": 0x5B,
    "windows": 0x5B,
    "meta": 0x5B,
    "ctrl": 0x11,
    "control": 0x11,
    "alt": 0x12,
    "shift": 0x10,
    **{f"f{i}": 0x6F + i for i in range(1, 13)},
    **{chr(c).lower(): c for c in range(ord("A"), ord("Z") + 1)},
    **{str(d): ord("0") + d for d in range(10)},
}


def send_unicode_char(char: str) -> None:
    """Send a single Unicode character using SendInput."""
    if not user32:
        return

    code = ord(char)
    inp1 = INPUT(type=INPUT_KEYBOARD)
    inp1.ki.wVk = 0
    inp1.ki.wScan = code
    inp1.ki.dwFlags = KEYEVENTF_UNICODE

    inp2 = INPUT(type=INPUT_KEYBOARD)
    inp2.ki.wVk = 0
    inp2.ki.wScan = code
    inp2.ki.dwFlags = KEYEVENTF_UNICODE | KEYEVENTF_KEYUP

    arr = (INPUT * 2)(inp1, inp2)
    user32.SendInput(2, arr, ctypes.sizeof(INPUT))


def press_vk_key(vk_code: int) -> None:
    """Simulate keydown and keyup for a virtual key code."""
    if not user32:
        return

    inp1 = INPUT(type=INPUT_KEYBOARD)
    inp1.ki.wVk = vk_code
    inp1.ki.dwFlags = 0

    inp2 = INPUT(type=INPUT_KEYBOARD)
    inp2.ki.wVk = vk_code
    inp2.ki.dwFlags = KEYEVENTF_KEYUP

    arr = (INPUT * 2)(inp1, inp2)
    user32.SendInput(2, arr, ctypes.sizeof(INPUT))


def type_text(text: str, press_enter: bool = True, delay: float = 0.01) -> None:
    """
    Type a string into the currently focused window with optional trailing Enter.
    Uses Win32 Unicode clipboard paste for multi-character strings when delay > 0
    to guarantee 100% exact character fidelity on Windows 11 WinUI apps (Notepad, etc.),
    falling back to SendInput Unicode events.
    """
    if delay > 0 and len(text) > 0 and set_clipboard_text(text):
        time.sleep(0.12)
        press_hotkey("ctrl", "v")
        if press_enter:
            time.sleep(0.35)
            press_vk_key(VK_CODES["enter"])
        return

    for ch in text:
        if ch == "\n":
            press_vk_key(VK_CODES["enter"])
        elif ch == "\t":
            press_vk_key(VK_CODES["tab"])
        else:
            send_unicode_char(ch)
        if delay > 0:
            time.sleep(delay)

    if press_enter:
        time.sleep(0.05)
        press_vk_key(VK_CODES["enter"])


def press_hotkey(*keys: str) -> None:
    """
    Simulate a hotkey combination like press_hotkey('ctrl', 'c') or press_hotkey('ctrl', 'v').
    """
    if not user32:
        return

    vk_list = [VK_CODES[k.lower()] if k.lower() in VK_CODES else ord(k.upper()[0]) for k in keys]
    has_map_vk = hasattr(user32, "MapVirtualKeyW")

    # Key down all
    for vk in vk_list:
        inp = INPUT(type=INPUT_KEYBOARD)
        inp.ki.wVk = vk
        if has_map_vk:
            inp.ki.wScan = user32.MapVirtualKeyW(vk, 0)
        inp.ki.dwFlags = 0
        user32.SendInput(1, (INPUT * 1)(inp), ctypes.sizeof(INPUT))
        time.sleep(0.02)

    time.sleep(0.05)

    # Key up in reverse
    for vk in reversed(vk_list):
        inp = INPUT(type=INPUT_KEYBOARD)
        inp.ki.wVk = vk
        if has_map_vk:
            inp.ki.wScan = user32.MapVirtualKeyW(vk, 0)
        inp.ki.dwFlags = KEYEVENTF_KEYUP
        user32.SendInput(1, (INPUT * 1)(inp), ctypes.sizeof(INPUT))
        time.sleep(0.02)


def get_clipboard_text() -> str:
    """Read UTF-16 Unicode text from the Windows Clipboard."""
    if not user32 or not kernel32:
        return ""

    if not user32.OpenClipboard(0):
        return ""

    try:
        h = user32.GetClipboardData(CF_UNICODETEXT)
        if not h:
            return ""
        ptr = kernel32.GlobalLock(h)
        if not ptr:
            return ""
        text = ctypes.wstring_at(ptr)
        kernel32.GlobalUnlock(h)
        return text
    finally:
        user32.CloseClipboard()


def set_clipboard_text(text: str) -> bool:
    """Write UTF-16 Unicode text to the Windows Clipboard."""
    if not user32 or not kernel32:
        return False

    opened = False
    for _ in range(5):
        if user32.OpenClipboard(0):
            opened = True
            break
        time.sleep(0.02)
    if not opened:
        return False

    try:
        user32.EmptyClipboard()
        data = text.encode("utf-16le") + b"\x00\x00"
        h = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(data))
        if not h:
            return False
        ptr = kernel32.GlobalLock(h)
        if not ptr:
            return False
        ctypes.memmove(ptr, data, len(data))
        kernel32.GlobalUnlock(h)
        user32.SetClipboardData(CF_UNICODETEXT, h)
        return True
    finally:
        user32.CloseClipboard()


def focus_window_by_title(title_substring: str) -> bool:
    """
    Search all top-level windows for one matching title_substring (case-insensitive)
    and bring it to the foreground with Win32 foreground lock bypass.
    """
    if not user32:
        return False

    if title_substring and title_substring.lower().startswith("app_"):
        title_substring = title_substring[4:]

    def _find_hwnd(needle: str):
        target_hwnd = None

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        def enum_windows_callback(hwnd, _lparam):
            nonlocal target_hwnd
            if user32.IsWindowVisible(hwnd):
                length = user32.GetWindowTextLengthW(hwnd)
                if length > 0:
                    buf = ctypes.create_unicode_buffer(length + 1)
                    user32.GetWindowTextW(hwnd, buf, length + 1)
                    if needle.lower() in buf.value.lower():
                        target_hwnd = hwnd
                        return False  # stop enumeration
            return True

        user32.EnumWindows(enum_windows_callback, 0)
        return target_hwnd

    found_hwnd = _find_hwnd(title_substring)
    if not found_hwnd and title_substring.lower() == "notepad":
        # Windows 11 Notepad tabs often have title "Untitled" without "- Notepad"; match Win32 class "Notepad"
        class_hwnd = None

        @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        def enum_notepad_class(hwnd, _lparam):
            nonlocal class_hwnd
            if user32.IsWindowVisible(hwnd):
                cls_buf = ctypes.create_unicode_buffer(64)
                user32.GetClassNameW(hwnd, cls_buf, 64)
                if cls_buf.value.lower() == "notepad":
                    class_hwnd = hwnd
                    return False
            return True

        user32.EnumWindows(enum_notepad_class, 0)
        found_hwnd = class_hwnd or _find_hwnd("Untitled")

    if not found_hwnd:
        # Dynamically check if target corresponds to any web/hybrid app in catalogue or looks like a web domain
        sub_lower = title_substring.lower().strip()
        is_web_target = "." in sub_lower or sub_lower in ("browser", "web")
        if not is_web_target:
            try:
                from ai_engine.catalogue import get_installed_apps
                for app_meta in get_installed_apps():
                    if app_meta.get("type") in ("web", "hybrid"):
                        names = [app_meta["app_name"].lower(), app_meta["app_id"].lower(), *[a.lower() for a in app_meta.get("aliases", [])]]
                        if sub_lower in names:
                            is_web_target = True
                            break
            except Exception:
                is_web_target = sub_lower in ("chatgpt", "gemini", "youtube", "claude", "gmail")
        if is_web_target:
            for browser_needle in ("Chrome", "Edge", "Brave", "Firefox", "Opera"):
                found_hwnd = _find_hwnd(browser_needle)
                if found_hwnd:
                    break

    if found_hwnd:
        # Restore window if minimized
        SW_RESTORE = 9
        user32.ShowWindow(found_hwnd, SW_RESTORE)
        # Prefer AttachThreadInput over tapping Alt so Win11 WinUI apps (e.g. Notepad) do not enter menu-key focus
        attached = False
        fg_tid = 0
        target_tid = 0
        try:
            fg_hwnd = user32.GetForegroundWindow()
            if fg_hwnd and fg_hwnd != found_hwnd:
                fg_tid = user32.GetWindowThreadProcessId(fg_hwnd, None)
                target_tid = user32.GetWindowThreadProcessId(found_hwnd, None)
                if fg_tid and target_tid and fg_tid != target_tid:
                    attached = bool(user32.AttachThreadInput(fg_tid, target_tid, True))
            user32.BringWindowToTop(found_hwnd)
            user32.SetForegroundWindow(found_hwnd)
        finally:
            if attached:
                user32.AttachThreadInput(fg_tid, target_tid, False)

        if user32.GetForegroundWindow() != found_hwnd:
            VK_MENU = 0x12
            user32.keybd_event(VK_MENU, 0, 0, 0)
            user32.SetForegroundWindow(found_hwnd)
            user32.keybd_event(VK_MENU, 0, KEYEVENTF_KEYUP, 0)
        time.sleep(0.15)
        return True

    return False


def mouse_move(x: int, y: int) -> None:
    """Move mouse cursor to absolute screen coordinates (x, y)."""
    if not user32:
        return
    user32.SetCursorPos(int(x), int(y))


def mouse_click(x: Optional[int] = None, y: Optional[int] = None) -> None:
    """Simulate a left mouse click at optional (x, y) coordinates."""
    if not user32:
        return
    if x is not None and y is not None:
        user32.SetCursorPos(int(x), int(y))
        time.sleep(0.05)
    user32.mouse_event(MOUSEEVENTF_LEFTDOWN, 0, 0, 0, 0)
    time.sleep(0.05)
    user32.mouse_event(MOUSEEVENTF_LEFTUP, 0, 0, 0, 0)


def clipboard_copy() -> str:
    """
    Triggers Ctrl+C on the active window and captures the copied text via
    native Win32 clipboard reading.
    """
    press_hotkey("ctrl", "c")
    time.sleep(0.1)
    return get_clipboard_text()


def clipboard_paste(target_app: Optional[str] = None, text: Optional[str] = None) -> bool:
    """
    Focuses the target window (if specified) and triggers Ctrl+V.
    If text is provided, copies text to clipboard before pasting via native Win32 clipboard.
    """
    if text:
        set_clipboard_text(text)
        time.sleep(0.05)

    if target_app and target_app not in {"active_window", ""}:
        focus_window_by_title(target_app)
        time.sleep(0.1)

    press_hotkey("ctrl", "v")
    return True


def click_youtube_result(ordinal_index: int = 1, target: Optional[str] = None) -> bool:
    """
    Focuses the YouTube/browser window and clicks the N-th video in search results
    using dynamic Win32 window/screen geometry (no static pixel coordinates).
    ordinal_index: 1-based index (e.g. 1 for 1st video, 2 for 2nd video).
    """
    if target and target not in {"active_window", ""}:
        focus_window_by_title(target)
    else:
        focus_window_by_title("YouTube") or focus_window_by_title("Chrome") or focus_window_by_title("Edge")
    time.sleep(0.5)

    idx = max(1, int(ordinal_index))
    # Compute click position proportionally from active foreground window rect or dynamic screen metrics
    click_x, click_y = 520, 280 + (idx - 1) * 180
    if user32:
        try:
            hwnd = user32.GetForegroundWindow()
            rect = wintypes.RECT()
            if hwnd and user32.GetWindowRect(hwnd, ctypes.byref(rect)):
                win_w = max(400, rect.right - rect.left)
                win_h = max(300, rect.bottom - rect.top)
                # Proportions of desktop YouTube search result cards inside browser viewport
                click_x = rect.left + int(win_w * 0.35)
                click_y = rect.top + int(win_h * 0.28) + (idx - 1) * int(win_h * 0.18)
            else:
                scr_w = user32.GetSystemMetrics(0) or 1920
                scr_h = user32.GetSystemMetrics(1) or 1080
                click_x = int(scr_w * 0.35)
                click_y = int(scr_h * 0.28) + (idx - 1) * int(scr_h * 0.18)
        except Exception:
            pass

    mouse_click(click_x, click_y)
    return True


def get_foreground_window_title() -> str:
    """Return the title of the currently focused Win32 foreground window."""
    if not user32:
        return ""
    try:
        hwnd = user32.GetForegroundWindow()
        if not hwnd:
            return ""
        length = user32.GetWindowTextLengthW(hwnd)
        if length <= 0:
            return ""
        buf = ctypes.create_unicode_buffer(length + 1)
        user32.GetWindowTextW(hwnd, buf, length + 1)
        return buf.value
    except Exception:
        return ""


def close_or_stop_media_window(target_hint: str = "YouTube") -> Dict[str, Any]:
    """
    Safely stop media playback when a duration timer expires.
    Emits system VK_MEDIA_STOP and closes the active browser tab only if
    the focused window matches the target media hint.
    """
    result: Dict[str, Any] = {
        "media_stop_sent": False,
        "tab_closed": False,
        "focused_title": "",
    }
    if not user32:
        return result

    try:
        press_vk_key(VK_CODES["media_stop"])
        result["media_stop_sent"] = True
    except Exception:
        pass

    needles = [n.strip().lower() for n in (target_hint, "shorts", "youtube") if n and n.strip()]
    focused = False
    for needle in needles:
        if focus_window_by_title(needle):
            focused = True
            break

    if focused:
        time.sleep(0.1)
        fg_title = get_foreground_window_title()
        result["focused_title"] = fg_title
        fg_low = fg_title.lower()
        if any(n in fg_low for n in needles if n):
            press_hotkey("ctrl", "w")
            result["tab_closed"] = True

    return result

