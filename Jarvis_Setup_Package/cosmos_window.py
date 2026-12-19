"""Show and close the COSMOS window, and check that it really happened. Windows only."""

import ctypes
import time
from ctypes import wintypes

_u = ctypes.WinDLL("user32", use_last_error=True)
_k = ctypes.WinDLL("kernel32", use_last_error=True)
for _name, _res, _args in (
    ("ShowWindow", wintypes.BOOL, (wintypes.HWND, ctypes.c_int)),
    ("SetWindowPos", wintypes.BOOL, (wintypes.HWND, wintypes.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wintypes.UINT)),
    ("SetForegroundWindow", wintypes.BOOL, (wintypes.HWND,)),
    ("BringWindowToTop", wintypes.BOOL, (wintypes.HWND,)),
    ("GetForegroundWindow", wintypes.HWND, ()),
    ("GetWindowThreadProcessId", wintypes.DWORD, (wintypes.HWND, ctypes.c_void_p)),
    ("AttachThreadInput", wintypes.BOOL, (wintypes.DWORD, wintypes.DWORD, wintypes.BOOL)),
    ("PostMessageW", wintypes.BOOL, (wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM)),
    ("IsWindow", wintypes.BOOL, (wintypes.HWND,)),
    ("IsIconic", wintypes.BOOL, (wintypes.HWND,)),
    ("IsWindowVisible", wintypes.BOOL, (wintypes.HWND,)),
    ("GetWindowTextLengthW", ctypes.c_int, (wintypes.HWND,)),
    ("GetWindowTextW", ctypes.c_int, (wintypes.HWND, wintypes.LPWSTR, ctypes.c_int)),
    ("SwitchToThisWindow", None, (wintypes.HWND, wintypes.BOOL)),
):
    _f = getattr(_u, _name)
    _f.restype, _f.argtypes = _res, _args

_ENUM = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)


def find(matches):
    """Every top-level window for which matches(hwnd) is true."""
    found = []

    def each(hwnd, _):
        if matches(hwnd):
            found.append(hwnd)
        return True

    _u.EnumWindows(_ENUM(each), 0)
    return found


def title(hwnd):
    buf = ctypes.create_unicode_buffer(_u.GetWindowTextLengthW(hwnd) + 1)
    _u.GetWindowTextW(hwnd, buf, len(buf))
    return buf.value


def show(hwnd):
    """Put the window in front of everything. Returns whether it is now visible."""
    if not _u.IsWindowVisible(hwnd):
        _u.ShowWindow(hwnd, 5)
    if _u.IsIconic(hwnd):
        _u.ShowWindow(hwnd, 9)
    keep = 0x0001 | 0x0002 | 0x0040                       # same size and place, shown
    _u.SetWindowPos(hwnd, -1, 0, 0, 0, 0, keep)           # above all windows even if Windows refuses the focus
    here, front = _k.GetCurrentThreadId(), _u.GetWindowThreadProcessId(_u.GetForegroundWindow(), None)
    joined = front and front != here and _u.AttachThreadInput(here, front, True)
    _u.BringWindowToTop(hwnd)
    _u.SetForegroundWindow(hwnd)
    if joined:
        _u.AttachThreadInput(here, front, False)
    if _u.GetForegroundWindow() != hwnd:
        _u.SwitchToThisWindow(hwnd, True)
    time.sleep(0.15)
    _u.SetWindowPos(hwnd, -2, 0, 0, 0, 0, keep)
    return bool(_u.IsWindowVisible(hwnd)) and not _u.IsIconic(hwnd)


def close(hwnd):
    """Close her window. A normal browser window may hold his other tabs, so that one is only minimised."""
    if title(hwnd).endswith((" - Google Chrome", "Edge")):
        _u.ShowWindow(hwnd, 6)
        return bool(_u.IsIconic(hwnd))
    _u.PostMessageW(hwnd, 0x0010, 0, 0)                   # WM_CLOSE
    for _ in range(30):
        if not _u.IsWindow(hwnd) or not _u.IsWindowVisible(hwnd):
            return True
        time.sleep(0.1)
    _u.ShowWindow(hwnd, 0)                                # the page would not close: hide it; show() brings it back
    return not _u.IsWindowVisible(hwnd)
