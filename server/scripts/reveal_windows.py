"""Open a directory or reveal one existing file using the Windows Shell."""
import ctypes as ct
import os
import sys
import time
from ctypes import wintypes as win


def present_folder(folder):
    """Bring an existing Explorer window back into view when the Shell reuses it."""
    user = ct.windll.user32
    user.FindWindowExW.argtypes = (win.HWND, win.HWND, win.LPCWSTR, win.LPCWSTR)
    user.FindWindowExW.restype = win.HWND
    user.GetForegroundWindow.restype = win.HWND
    user.GetWindowTextW.argtypes = (win.HWND, win.LPWSTR, ct.c_int)
    user.SetForegroundWindow.argtypes = (win.HWND,)
    user.GetWindowLongW.argtypes = (win.HWND, ct.c_int)
    user.ShowWindow.argtypes = (win.HWND, ct.c_int)
    user.IsIconic.argtypes = (win.HWND,)
    user.IsWindowVisible.argtypes = (win.HWND,)
    user.SetWindowPos.argtypes = (win.HWND, win.HWND, ct.c_int, ct.c_int, ct.c_int, ct.c_int, win.UINT)

    # Explorer may display a localized known-folder name, e.g. Downloads.
    display = win.LPWSTR()
    get_name = ct.windll.shell32.SHGetNameFromIDList
    get_name.argtypes = (ct.c_void_p, win.DWORD, ct.POINTER(win.LPWSTR))
    pidl = ct.c_void_p()
    names = {folder, os.path.basename(os.path.normpath(folder))}
    if ct.windll.shell32.SHParseDisplayName(folder, None, ct.byref(pidl), 0, None) == 0:
        if get_name(pidl, 0, ct.byref(display)) == 0:
            names.add(display.value)
            ct.windll.ole32.CoTaskMemFree(display)
        ct.windll.ole32.CoTaskMemFree(pidl)
    names.discard('')
    title = ct.create_unicode_buffer(1024)
    for _ in range(12):
        time.sleep(0.08)
        matches = []
        hwnd = None
        while True:
            hwnd = user.FindWindowExW(None, hwnd, "CabinetWClass", None)
            if not hwnd:
                break
            if not user.IsWindowVisible(hwnd):
                continue
            user.GetWindowTextW(hwnd, title, len(title))
            if any(title.value == name or title.value.startswith(name + " - ") for name in names):
                matches.append(hwnd)
        if not matches:
            continue
        if len(matches) != 1:
            return  # Never guess between folders that share a display name.
        hwnd = matches[0]
        if user.IsIconic(hwnd):
            user.ShowWindow(hwnd, 9)  # SW_RESTORE
        if user.GetForegroundWindow() != hwnd:
            user.SetForegroundWindow(hwnd)
            if user.GetForegroundWindow() != hwnd and not user.GetWindowLongW(hwnd, -20) & 8:
                # The foreground application owns keyboard focus. Present Explorer
                # above it without activating it or leaving the window pinned.
                flags = 0x0013  # SWP_NOSIZE | SWP_NOMOVE | SWP_NOACTIVATE
                try:
                    user.SetWindowPos(hwnd, -1, 0, 0, 0, 0, flags)
                finally:
                    user.SetWindowPos(hwnd, -2, 0, 0, 0, 0, flags)
        return


def reveal(filename):
    shell = ct.OleDLL("shell32")
    pidl = ct.c_void_p()
    try:
        parse = shell.SHParseDisplayName
        parse.argtypes = (win.LPCWSTR, ct.c_void_p, ct.POINTER(ct.c_void_p), win.DWORD, ct.c_void_p)
        parse(filename, None, ct.byref(pidl), 0, None)
        # With zero child IDs, Explorer selects the absolute item in its parent.
        select = shell.SHOpenFolderAndSelectItems
        select.argtypes = (ct.c_void_p, win.UINT, ct.c_void_p, win.DWORD)
        select(pidl, 0, None, 0)
    finally:
        if pidl.value:
            ct.windll.ole32.CoTaskMemFree(pidl)


def main(mode, target):
    if mode == "select" and os.path.isfile(target):
        reveal(target)
    elif mode == "folder" and os.path.isdir(target):
        os.startfile(target, "open", show_cmd=1)
    else:
        raise FileNotFoundError(target)
    present_folder(os.path.dirname(target) if mode == "select" else target)


if __name__ == "__main__":
    ct.OleDLL("ole32").CoInitializeEx(None, 2)
    try:
        main(*sys.argv[1:])
    finally:
        ct.windll.ole32.CoUninitialize()
