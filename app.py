import os
import sys

# PyInstaller --noconsole sets sys.stdout and sys.stderr to None
if sys.stdout is None:
    sys.stdout = open(os.devnull, 'w')
if sys.stderr is None:
    sys.stderr = open(os.devnull, 'w')

import time
import socket
import ctypes
import threading
import subprocess
import requests
import uvicorn
import server


# --------------------------------------------------------------------------- #
# Sleep Prevention & Windows Shell Helpers
# --------------------------------------------------------------------------- #
ES_CONTINUOUS        = 0x80000000
ES_SYSTEM_REQUIRED   = 0x00000001
ES_DISPLAY_REQUIRED  = 0x00000002


def prevent_sleep():
    if os.name == 'nt':
        try:
            ctypes.windll.kernel32.SetThreadExecutionState(
                ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
            )
        except Exception:
            pass


def allow_sleep():
    if os.name == 'nt':
        try:
            ctypes.windll.kernel32.SetThreadExecutionState(ES_CONTINUOUS)
        except Exception:
            pass


def set_app_user_model_id():
    if os.name == 'nt':
        try:
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("ASDOfficial.AeroCast")
        except Exception:
            pass


def get_powershell_exe() -> str:
    sys_root = os.environ.get("SystemRoot", r"C:\Windows")
    full = os.path.join(sys_root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    return full if os.path.isfile(full) else "powershell.exe"


def is_port_in_use(port: int) -> bool:
    try:
        with socket.create_connection(("127.0.0.1", port), timeout=0.25):
            return True
    except Exception:
        return False


def clean_port_if_busy(port: int):
    if not is_port_in_use(port):
        return
    try:
        ps_cmd = (
            'Get-NetTCPConnection -LocalPort ([int]$env:AC_PORT) -ErrorAction SilentlyContinue | '
            'ForEach-Object { $p = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue; '
            'if ($p -and $p.ProcessName -in @("AeroCast","python","pythonw")) { '
            'Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue } }'
        )
        subprocess.run(
            [get_powershell_exe(), "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps_cmd],
            env={**os.environ, "AC_PORT": str(int(port))},
            capture_output=True,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,
        )
    except Exception:
        pass


def _resolve_icon_path() -> str:
    base_dir = server.get_app_dir()
    meipass = getattr(sys, "_MEIPASS", base_dir)
    for p in (
        os.path.join(base_dir, "icon.ico"),
        os.path.join(meipass, "icon.ico"),
        os.path.join(base_dir, "_internal", "icon.ico"),
    ):
        if os.path.exists(p):
            return p
    return ""


def _apply_hd_window_icon(icon_path: str, stop_event: threading.Event):
    """Set ikon HD multi-DPI pada jendela Edge/Chrome fallback via Win32 WM_SETICON."""
    if os.name != 'nt' or not icon_path or not os.path.exists(icon_path):
        return
    try:
        from ctypes import wintypes
        user32 = ctypes.windll.user32
        LoadImageW = user32.LoadImageW
        LoadImageW.argtypes = [wintypes.HINSTANCE, wintypes.LPCWSTR, wintypes.UINT, ctypes.c_int, ctypes.c_int, wintypes.UINT]
        LoadImageW.restype = wintypes.HANDLE

        SendMessageW = user32.SendMessageW
        SendMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
        SendMessageW.restype = wintypes.LPARAM

        EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        EnumWindows = user32.EnumWindows
        EnumWindows.argtypes = [EnumWindowsProc, wintypes.LPARAM]
        EnumWindows.restype = wintypes.BOOL

        big_w = max(48, user32.GetSystemMetrics(11))
        big_h = max(48, user32.GetSystemMetrics(12))
        sml_w = max(24, user32.GetSystemMetrics(49))
        sml_h = max(24, user32.GetSystemMetrics(50))

        hicon_big = LoadImageW(None, icon_path, 1, big_w, big_h, 0x00000010)
        hicon_sml = LoadImageW(None, icon_path, 1, sml_w, sml_h, 0x00000010)
        if not hicon_big and not hicon_sml:
            return

        def _cb(hwnd, _lparam):
            if user32.IsWindowVisible(hwnd):
                length = user32.GetWindowTextLengthW(hwnd)
                if 8 <= length <= 64:
                    buf = ctypes.create_unicode_buffer(length + 1)
                    user32.GetWindowTextW(hwnd, buf, length + 1)
                    if buf.value.startswith("AeroCast"):
                        if hicon_big:
                            SendMessageW(hwnd, 0x0080, 1, hicon_big)
                        if hicon_sml:
                            SendMessageW(hwnd, 0x0080, 0, hicon_sml)
            return True

        cb_ref = EnumWindowsProc(_cb)
        for _ in range(32):
            if stop_event.is_set():
                break
            EnumWindows(cb_ref, 0)
            stop_event.wait(0.25)
    except Exception:
        pass


def find_app_browser() -> str:
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    for p in candidates:
        if os.path.exists(p):
            return p
    return ""


# --------------------------------------------------------------------------- #
# PyWebView Bridge & Windows 11 Neutral Glass Setup
# --------------------------------------------------------------------------- #
class WindowAPI:
    def __init__(self):
        self._win = None
        self._maximized = False

    def get_host_token(self) -> str:
        return server.HOST_SECRET

    def minimize(self):
        if self._win:
            try:
                self._win.minimize()
            except Exception:
                pass

    def toggle_maximize(self) -> bool:
        if not self._win:
            return False
        try:
            if self._maximized:
                self._win.restore()
                self._maximized = False
            else:
                self._win.maximize()
                self._maximized = True
        except Exception:
            pass
        return self._maximized

    def is_maximized(self) -> bool:
        return self._maximized

    def close(self):
        if self._win:
            try:
                self._win.destroy()
            except Exception:
                pass


def _enable_win11_surface(win, icon_path: str):
    """Konfigurasi permukaan jendela Windows 11 (translucent netral + sudut membulat + ikon HD)."""
    if os.name != 'nt':
        return
    try:
        from ctypes import wintypes
        import webview.platforms.winforms as wf

        form = None
        for _ in range(40):
            form = wf.BrowserView.instances.get(win.uid)
            if form is not None:
                break
            time.sleep(0.1)
        if form is None:
            return

        try:
            from System import Action
            from System.Drawing import Color
            form.Invoke(Action(lambda: setattr(form, 'BackColor', Color.FromArgb(14, 17, 23))))
        except Exception:
            pass

        hwnd = int(form.Handle.ToInt64())

        class MARGINS(ctypes.Structure):
            _fields_ = [
                ("cxLeftWidth", ctypes.c_int),
                ("cxRightWidth", ctypes.c_int),
                ("cyTopHeight", ctypes.c_int),
                ("cyBottomHeight", ctypes.c_int),
            ]

        dwmapi = ctypes.windll.dwmapi
        dwmapi.DwmExtendFrameIntoClientArea.argtypes = [wintypes.HWND, ctypes.POINTER(MARGINS)]
        dwmapi.DwmExtendFrameIntoClientArea.restype = ctypes.c_long
        dwmapi.DwmSetWindowAttribute.argtypes = [wintypes.HWND, wintypes.DWORD, ctypes.c_void_p, wintypes.DWORD]
        dwmapi.DwmSetWindowAttribute.restype = ctypes.c_long

        margins = MARGINS(-1, -1, -1, -1)
        dwmapi.DwmExtendFrameIntoClientArea(hwnd, ctypes.byref(margins))
        dwmapi.DwmSetWindowAttribute(hwnd, 20, ctypes.byref(ctypes.c_int(1)), 4)  # Immersive Dark Mode
        dwmapi.DwmSetWindowAttribute(hwnd, 33, ctypes.byref(ctypes.c_int(2)), 4)  # DWMWCP_ROUND
        dwmapi.DwmSetWindowAttribute(hwnd, 38, ctypes.byref(ctypes.c_int(1)), 4)  # DWMSBT_NONE

        class ACCENT_POLICY(ctypes.Structure):
            _fields_ = [
                ("AccentState", ctypes.c_int),
                ("AccentFlags", ctypes.c_int),
                ("GradientColor", ctypes.c_uint32),
                ("AnimationId", ctypes.c_int),
            ]

        class WINDOWCOMPOSITIONATTRIBDATA(ctypes.Structure):
            _fields_ = [
                ("Attrib", ctypes.c_int),
                ("pvData", ctypes.c_void_p),
                ("cbData", ctypes.c_size_t),
            ]

        user32 = ctypes.windll.user32
        SetWindowCompositionAttribute = user32.SetWindowCompositionAttribute
        SetWindowCompositionAttribute.argtypes = [wintypes.HWND, ctypes.POINTER(WINDOWCOMPOSITIONATTRIBDATA)]
        SetWindowCompositionAttribute.restype = wintypes.BOOL

        # Neutral graphite acrylic tint (A=0x16, B=0x17, G=0x11, R=0x0E)
        accent = ACCENT_POLICY(4, 2, 0x1617110E, 0)
        data = WINDOWCOMPOSITIONATTRIBDATA(19, ctypes.cast(ctypes.byref(accent), ctypes.c_void_p), ctypes.sizeof(accent))
        SetWindowCompositionAttribute(hwnd, ctypes.byref(data))

        def _reapply():
            time.sleep(0.4)
            try:
                dwmapi.DwmSetWindowAttribute(hwnd, 38, ctypes.byref(ctypes.c_int(1)), 4)
                SetWindowCompositionAttribute(hwnd, ctypes.byref(data))
            except Exception:
                pass

        threading.Thread(target=_reapply, daemon=True).start()

        if icon_path and os.path.exists(icon_path):
            LoadImageW = user32.LoadImageW
            LoadImageW.argtypes = [wintypes.HINSTANCE, wintypes.LPCWSTR, wintypes.UINT, ctypes.c_int, ctypes.c_int, wintypes.UINT]
            LoadImageW.restype = wintypes.HANDLE
            SendMessageW = user32.SendMessageW
            SendMessageW.argtypes = [wintypes.HWND, wintypes.UINT, wintypes.WPARAM, wintypes.LPARAM]
            SendMessageW.restype = wintypes.LPARAM

            big_w = max(48, user32.GetSystemMetrics(11))
            big_h = max(48, user32.GetSystemMetrics(12))
            sml_w = max(24, user32.GetSystemMetrics(49))
            sml_h = max(24, user32.GetSystemMetrics(50))
            hicon_big = LoadImageW(None, icon_path, 1, big_w, big_h, 0x00000010)
            hicon_sml = LoadImageW(None, icon_path, 1, sml_w, sml_h, 0x00000010)
            if hicon_big:
                SendMessageW(hwnd, 0x0080, 1, hicon_big)
            if hicon_sml:
                SendMessageW(hwnd, 0x0080, 0, hicon_sml)
    except Exception:
        pass


# --------------------------------------------------------------------------- #
# Entry Point — Default LAN-Only (Cloudflare Tunnel Opt-In dari Host Console)
# --------------------------------------------------------------------------- #
def run_desktop_app():
    port = server.PORT
    ver, _ = server.read_version_info()

    clean_port_if_busy(port)
    set_app_user_model_id()
    prevent_sleep()

    # Mulai FastAPI server di background thread (LAN-only default; tunnel opt-in)
    uvicorn_srv = [None]

    def _run_srv():
        try:
            cfg_kwargs = {"host": "0.0.0.0", "port": port, "log_config": None}
            if server.TLS_ENABLED:
                cfg_kwargs["ssl_certfile"] = os.environ["AEROCAST_TLS_CERT"]
                cfg_kwargs["ssl_keyfile"] = os.environ["AEROCAST_TLS_KEY"]
            config = uvicorn.Config(server.app, **cfg_kwargs)
            uvicorn_srv[0] = uvicorn.Server(config)
            uvicorn_srv[0].run()
        except Exception:
            try:
                import traceback
                with open(os.path.join(server.get_runtime_dir(), "server_error.log"), "w", encoding="utf-8") as f:
                    f.write(traceback.format_exc())
            except Exception:
                pass

    threading.Thread(target=_run_srv, daemon=True).start()

    scheme = "https" if server.TLS_ENABLED else "http"
    for _ in range(60):
        try:
            r = requests.get(f"{scheme}://127.0.0.1:{port}/api/health", timeout=0.5, verify=False)
            if r.status_code == 200:
                break
        except Exception:
            time.sleep(0.1)

    icon_path = _resolve_icon_path()

    def _shutdown():
        allow_sleep()
        server.tunnel_manager.stop()
        if uvicorn_srv[0]:
            try:
                uvicorn_srv[0].should_exit = True
            except Exception:
                pass

    # 1. Utamakan native pywebview + custom thin titlebar (resizable)
    try:
        import webview
        api = WindowAPI()
        url = f"{scheme}://127.0.0.1:{port}/?host=1&glass=1&v={ver}"
        win = webview.create_window(
            "AeroCast",
            url=url,
            js_api=api,
            width=820,
            height=584,
            min_size=(700, 500),
            resizable=True,
            frameless=True,
            easy_drag=False,
            transparent=True,
            background_color="#0E1117",
        )
        api._win = win
        storage_dir = os.path.join(os.environ.get("LOCALAPPDATA", server.get_runtime_dir()), "AeroCast", "webview2_data")
        os.makedirs(storage_dir, exist_ok=True)
        webview.start(
            _enable_win11_surface,
            (win, icon_path),
            gui="edgechromium",
            private_mode=False,
            storage_path=storage_dir,
            icon=icon_path or None,
        )
        _shutdown()
        sys.exit(0)
    except Exception:
        pass

    # 2. Fallback: Edge / Chrome --app dengan bootstrap code yang expiry-nya dihitung saat launch
    browser_exe = find_app_browser()
    if browser_exe:
        stop_event = threading.Event()
        bootstrap_code = server.issue_host_bootstrap_code(ttl_sec=60.0)
        profile_dir = os.path.join(os.environ.get("LOCALAPPDATA", server.get_runtime_dir()), "AeroCast", "app_profile")
        os.makedirs(profile_dir, exist_ok=True)
        ui_proc = subprocess.Popen([
            browser_exe,
            f"--app={scheme}://127.0.0.1:{port}/host-init?code={bootstrap_code}",
            f"--user-data-dir={profile_dir}",
            "--window-size=840,600",
            "--no-first-run",
            "--no-default-browser-check",
        ])
        threading.Thread(
            target=_apply_hd_window_icon,
            args=(icon_path, stop_event),
            daemon=True,
        ).start()
        ui_proc.wait()
        stop_event.set()
        _shutdown()
        sys.exit(0)

    _shutdown()
    raise RuntimeError("Tidak ditemukan WebView2 maupun browser Edge/Chrome untuk membuka antarmuka AeroCast.")


if __name__ == "__main__":
    try:
        run_desktop_app()
    except Exception:
        import traceback
        err_str = traceback.format_exc()
        try:
            with open(os.path.join(server.get_runtime_dir(), "app_error.log"), "w", encoding="utf-8") as f:
                f.write(err_str)
        except Exception:
            pass
        if os.name == 'nt':
            try:
                ctypes.windll.user32.MessageBoxW(
                    0,
                    f"AeroCast gagal dibuka.\nDetail disimpan di %LOCALAPPDATA%\\AeroCast\\runtime\\app_error.log\n\n{err_str[:600]}",
                    "AeroCast",
                    0x10,
                )
            except Exception:
                pass
        sys.exit(1)
