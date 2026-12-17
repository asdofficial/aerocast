import os
import sys

# PyInstaller --noconsole sets sys.stdout and sys.stderr to None
if sys.stdout is None:
    sys.stdout = open(os.devnull, 'w')
if sys.stderr is None:
    sys.stderr = open(os.devnull, 'w')
import json
import socket
import threading
import subprocess
import ctypes
import requests
import tkinter as tk
from tkinter import messagebox, ttk
from datetime import datetime
import qrcode
from PIL import Image, ImageTk, ImageOps
import server
import uvicorn

# --------------------------------------------------------------------------- #
# Cegah sleep / screen-off selama app berjalan (Windows only)
# --------------------------------------------------------------------------- #
ES_CONTINUOUS        = 0x80000000
ES_SYSTEM_REQUIRED   = 0x00000001
ES_DISPLAY_REQUIRED  = 0x00000002

def prevent_sleep():
    if os.name == 'nt':
        ctypes.windll.kernel32.SetThreadExecutionState(
            ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED
        )

def set_app_user_model_id():
    if os.name == 'nt':
        try:
            ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID("ASDOfficial.AeroCast")
        except Exception:
            pass

def _apply_hd_window_icon(icon_path: str, stop_event: threading.Event):
    """Paksa ikon HD multi-DPI ke jendela Edge/Chrome --app via Win32 WM_SETICON."""
    if os.name != 'nt' or not os.path.exists(icon_path):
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

        GetSystemMetrics = user32.GetSystemMetrics
        IsWindowVisible = user32.IsWindowVisible
        GetWindowTextLengthW = user32.GetWindowTextLengthW
        GetWindowTextW = user32.GetWindowTextW

        EnumWindowsProc = ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
        EnumWindows = user32.EnumWindows
        EnumWindows.argtypes = [EnumWindowsProc, wintypes.LPARAM]
        EnumWindows.restype = wintypes.BOOL

        big_w = max(48, GetSystemMetrics(11))
        big_h = max(48, GetSystemMetrics(12))
        sml_w = max(24, GetSystemMetrics(49))
        sml_h = max(24, GetSystemMetrics(50))

        hicon_big = LoadImageW(None, icon_path, 1, big_w, big_h, 0x00000010)
        hicon_sml = LoadImageW(None, icon_path, 1, sml_w, sml_h, 0x00000010)
        if not hicon_big and not hicon_sml:
            return

        WM_SETICON = 0x0080

        def _cb(hwnd, _lparam):
            if IsWindowVisible(hwnd):
                length = GetWindowTextLengthW(hwnd)
                if 8 <= length <= 64:
                    buf = ctypes.create_unicode_buffer(length + 1)
                    GetWindowTextW(hwnd, buf, length + 1)
                    if buf.value.startswith("AeroCast"):
                        if hicon_big:
                            SendMessageW(hwnd, WM_SETICON, 1, hicon_big)
                        if hicon_sml:
                            SendMessageW(hwnd, WM_SETICON, 0, hicon_sml)
            return True

        cb_ref = EnumWindowsProc(_cb)
        for _ in range(32):
            if stop_event.is_set():
                break
            EnumWindows(cb_ref, 0)
            stop_event.wait(0.25)
    except Exception:
        pass

def allow_sleep():
    if os.name == 'nt':
        ctypes.windll.kernel32.SetThreadExecutionState(ES_CONTINUOUS)

# --------------------------------------------------------------------------- #
# Helper direktori aplikasi (kompatibel script biasa dan PyInstaller .exe)
# --------------------------------------------------------------------------- #
def get_app_dir():
    if getattr(sys, 'frozen', False):
        return os.path.dirname(sys.executable)
    return os.path.dirname(os.path.abspath(__file__))

# --------------------------------------------------------------------------- #
# Baca version + timestamp (read-only saat runtime, di-update saat build)
# --------------------------------------------------------------------------- #
VERSION_FILE = os.path.join(get_app_dir(), "VERSION.txt")

def get_version_info():
    """Baca versi & tanggal build dari VERSION.txt tanpa mengubahnya saat dibuka."""
    if os.path.exists(VERSION_FILE):
        try:
            with open(VERSION_FILE, "r", encoding="utf-8") as f:
                raw = f.read().strip()
            parts = raw.split("|", 1)
            ver_str = parts[0].strip() or "0.0.1"
            time_str = parts[1].strip() if len(parts) > 1 else "-"
            return ver_str, time_str
        except Exception:
            pass
    return "0.0.1", "-"

VERSION, UPDATE_TIME = get_version_info()

# --------------------------------------------------------------------------- #
# Helpers
# --------------------------------------------------------------------------- #
def get_local_ip():
    s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    try:
        s.connect(('10.255.255.255', 1))
        IP = s.getsockname()[0]
    except Exception:
        IP = '127.0.0.1'
    finally:
        s.close()
    return IP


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
            ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps_cmd],
            env={**os.environ, "AC_PORT": str(int(port))},
            capture_output=True,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,
        )
    except Exception:
        pass


def start_tunnel_watchdog(port: int, base_dir: str, stop_event: threading.Event, proc_holder: list, on_url_ready=None, on_error=None):
    """Jalankan cloudflared dengan auto-recovery jika terputus."""
    cf_bin = os.path.join(base_dir, "cloudflared.exe")
    if not os.path.exists(cf_bin):
        cf_bin = r"C:\Program Files (x86)\cloudflared\cloudflared.exe"

    log_path = os.path.join(base_dir, "tunnel.log")
    tunnel_json = os.path.join(base_dir, "tunnel.json")
    tunnel_tmp = os.path.join(base_dir, "tunnel.json.tmp")

    while not stop_event.is_set():
        try:
            proc = subprocess.Popen(
                [cf_bin, "tunnel", "--url", f"http://localhost:{port}"],
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,
            )
            proc_holder[0] = proc
            for line in iter(proc.stdout.readline, ''):
                if stop_event.is_set():
                    break
                if "trycloudflare.com" in line:
                    for part in line.split():
                        if "trycloudflare.com" in part and part.startswith("https://"):
                            url = part.strip()
                            try:
                                with open(tunnel_tmp, "w", encoding="utf-8") as f:
                                    json.dump({"url": url}, f)
                                os.replace(tunnel_tmp, tunnel_json)
                            except Exception:
                                pass
                            try:
                                with open(log_path, "a", encoding="utf-8") as lf:
                                    lf.write(f"[{datetime.now().strftime('%Y-%m-%d %H:%M:%S')}] Tunnel ready: {url}\n")
                            except Exception:
                                pass
                            if on_url_ready:
                                on_url_ready(url)
                            break
            proc.wait()
        except Exception as ex:
            if on_error and not stop_event.is_set():
                on_error(str(ex))
        finally:
            try:
                if proc and proc.stdout:
                    proc.stdout.close()
            except Exception:
                pass
            proc_holder[0] = None

        if stop_event.is_set():
            break
        stop_event.wait(4.0)

# Resolution presets (label -> scale value sent to server)
RESOLUTION_PRESETS = {
    "Hemat (35%)": 0.35,
    "Cepat (50%)": 0.50,
    "HD (75%)": 0.75,
    "Penuh (100%)": 1.0,
}

# --------------------------------------------------------------------------- #
# GUI
# --------------------------------------------------------------------------- #
class AeroCastGUI:
    def __init__(self, root):
        self.root = root
        self.root.title("AeroCast")
        self.root.geometry("480x800")
        self.root.resizable(False, False)
        self.root.configure(bg="#0f172a")

        # Set custom icon (kucing 🐱)
        try:
            icon_path = os.path.join(get_app_dir(), "icon.ico")
            if os.path.exists(icon_path):
                self.root.iconbitmap(icon_path)
        except Exception:
            pass

        self.server_process = None
        self.tunnel_holder = [None]
        self.stop_event = threading.Event()
        self.client_ids = []
        self.local_ip = get_local_ip()
        self.port = 8765
        self.local_url = f"http://{self.local_ip}:{self.port}"
        self.tunnel_url = ""

        self.setup_ui()
        self.start_backend_services()
        self.root.protocol("WM_DELETE_WINDOW", self.on_close)

        # Cegah laptop sleep selama app berjalan
        prevent_sleep()

        # Otomatis pastikan shortcut ada di Desktop komputer ini
        self.ensure_desktop_shortcut()

        # Cek update di background (tidak memblokir UI)
        threading.Thread(target=self._check_update, daemon=True).start()

    def ensure_desktop_shortcut(self):
        """Otomatis buat shortcut di Desktop komputer siapa pun jika belum ada."""
        if os.name != 'nt':
            return
        try:
            desktop = os.path.join(os.path.expanduser("~"), "Desktop")
            if not os.path.exists(desktop):
                return
            lnk_path = os.path.join(desktop, "AeroCast.lnk")
            if os.path.exists(lnk_path):
                return
            base_dir = get_app_dir()
            target_path = sys.executable if getattr(sys, 'frozen', False) else os.path.join(base_dir, "Run AeroCast.bat")
            icon_path = os.path.join(base_dir, "icon.ico")
            ps_script = (
                '$sh = New-Object -ComObject WScript.Shell; '
                '$s = $sh.CreateShortcut($env:AC_LNK); '
                '$s.TargetPath = $env:AC_TARGET; '
                '$s.WorkingDirectory = $env:AC_WORKDIR; '
                '$s.IconLocation = "$env:AC_ICON,0"; '
                '$s.Description = "AeroCast - Smart Remote Screen Mirroring"; '
                '$s.Save()'
            )
            subprocess.Popen(
                ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps_script],
                env={
                    **os.environ,
                    "AC_LNK": lnk_path,
                    "AC_TARGET": target_path,
                    "AC_WORKDIR": base_dir,
                    "AC_ICON": icon_path,
                },
                creationflags=subprocess.CREATE_NO_WINDOW,
            )
        except Exception:
            pass

    # ----------------------------------------------------------------------- #
    # UI setup
    # ----------------------------------------------------------------------- #
    def setup_ui(self):
        # Canvas background (clean dark slate)
        bg_canvas = tk.Canvas(self.root, width=480, height=800, highlightthickness=0, bd=0, bg="#0f172a")
        bg_canvas.pack(fill="both", expand=True)

        # Header
        header = tk.Frame(bg_canvas, bg="#1e293b", height=75)
        header.pack(fill="x")

        tk.Label(
            header,
            text="📱 AeroCast",
            font=("Segoe UI", 16, "bold"),
            fg="#f8fafc", bg="#1e293b"
        ).pack(pady=(12, 2))

        tk.Label(
            header,
            text="Remote Control & Screen Mirroring — Smart Auto-Connect",
            font=("Segoe UI", 9),
            fg="#38bdf8", bg="#1e293b"
        ).pack(pady=(0, 10))

        # Status dot
        status_box = tk.Frame(bg_canvas, bg="#1e293b", bd=1, relief="solid")
        status_box.pack(fill="x", padx=24, pady=(12, 10))
        self.status_dot = tk.Label(
            status_box,
            text="● AEROCAST AUTO-CONNECT AKTIF",
            font=("Segoe UI", 10, "bold"),
            fg="#22c55e", bg="#1e293b"
        )
        self.status_dot.pack(pady=8)

        # QR Code
        qr_container = tk.Frame(bg_canvas, bg="#ffffff", bd=3, relief="solid")
        qr_container.pack(pady=4)
        self.qr_label = tk.Label(qr_container, bg="#ffffff")
        self.qr_label.pack(padx=8, pady=8)
        self.render_qr(self.local_url)

        # URL Entry
        url_frame = tk.Frame(bg_canvas, bg="#0f172a")
        url_frame.pack(fill="x", padx=24, pady=(10, 4))
        self.url_entry = tk.Entry(
            url_frame, font=("Segoe UI", 10), justify="center",
            bg="#1e293b", fg="#38bdf8", relief="flat"
        )
        self.url_entry.insert(0, self.local_url)
        self.url_entry.config(state="readonly")
        self.url_entry.pack(fill="x", ipady=6)

        btn_row = tk.Frame(url_frame, bg="#0f172a")
        btn_row.pack(fill="x", pady=(8, 0))

        tk.Button(
            btn_row, text="📋 Salin Link AeroCast",
            font=("Segoe UI", 9, "bold"), bg="#2563eb", fg="#ffffff",
            activebackground="#1d4ed8", relief="flat", cursor="hand2",
            command=self.copy_active_url
        ).pack(fill="x", ipady=5)

        # PIN
        tk.Label(
            bg_canvas,
            text=f"🔑 PIN Keamanan: {server.ACCESS_PIN} (Acak tiap sesi)",
            font=("Segoe UI", 10, "bold"), fg="#facc15", bg="#0f172a", padx=10, pady=2
        ).pack(pady=6)

        # Jalur akses (Unified Smart Auto-Connect)
        dual_box = tk.LabelFrame(
            bg_canvas, text=" Jalur Auto-Connect ",
            font=("Segoe UI", 9, "bold"), fg="#94a3b8", bg="#0f172a", padx=10, pady=8
        )
        dual_box.pack(fill="x", padx=24, pady=4)

        self.auto_status_lbl = tk.Label(
            dual_box, text="● Wi-Fi Lokal aktif · Menyiapkan Auto-Connect Internet...",
            font=("Segoe UI", 8), fg="#eab308", bg="#0f172a", anchor="w"
        )
        self.auto_status_lbl.pack(fill="x")

        # ------------------------------------------------------------------- #
        # Settings box (resolusi + audio)
        # ------------------------------------------------------------------- #
        settings_box = tk.LabelFrame(
            bg_canvas, text=" ⚙️ Pengaturan Stream ",
            font=("Segoe UI", 9, "bold"), fg="#94a3b8", bg="#0f172a", padx=10, pady=8
        )
        settings_box.pack(fill="x", padx=24, pady=(6, 4))

        # Resolusi
        res_row = tk.Frame(settings_box, bg="#0f172a")
        res_row.pack(fill="x", pady=(2, 4))
        tk.Label(
            res_row, text="Resolusi:", font=("Segoe UI", 9),
            fg="#cbd5e1", bg="#0f172a"
        ).pack(side="left")

        self.res_var = tk.StringVar(value="HD (75%)")
        res_menu = ttk.Combobox(
            res_row, textvariable=self.res_var,
            values=list(RESOLUTION_PRESETS.keys()),
            state="readonly", width=14, font=("Segoe UI", 9)
        )
        res_menu.pack(side="left", padx=(8, 0))
        res_menu.bind("<<ComboboxSelected>>", self.on_resolution_change)

        # Info Audio & Resolusi
        tip_info = tk.Label(
            settings_box,
            text="✨ Resolusi & Audio kini dapat diatur langsung dari browser HP Anda.",
            font=("Segoe UI", 8),
            fg="#94a3b8",
            bg="#0f172a"
        )
        tip_info.pack(fill="x", pady=(2, 2))

        # ------------------------------------------------------------------- #
        # Versi
        # ------------------------------------------------------------------- #
        tk.Label(
            bg_canvas, text="💡 Scan QR Code di atas dengan Kamera HP untuk langsung mulai remote!",
            font=("Segoe UI", 8), fg="#94a3b8", bg="#0f172a",
            wraplength=420, justify="center", padx=8, pady=1
        ).pack(pady=(4, 2))

        ver_row = tk.Frame(bg_canvas, bg="#0f172a", padx=8, pady=2)
        ver_row.pack(pady=(3, 1))

        self.version_lbl = tk.Label(
            ver_row, text=f"Versi: {VERSION}  |  Update Terakhir: {UPDATE_TIME}",
            font=("Segoe UI", 8, "bold"), fg="#38bdf8", bg="#0f172a"
        )
        self.version_lbl.pack(side="left")

        self.check_update_btn = tk.Button(
            ver_row, text="🔄 Cek Update",
            font=("Segoe UI", 7, "bold"), bg="#1e293b", fg="#38bdf8",
            activebackground="#334155", activeforeground="#fff",
            relief="flat", cursor="hand2", padx=6, pady=1,
            command=self.manual_check_update
        )
        self.check_update_btn.pack(side="left", padx=(8, 0))

        # Indikator mode awake (cegah sleep)
        tk.Label(
            bg_canvas,
            text="☕ Mode Aktif: Laptop tidak akan sleep selama app berjalan",
            font=("Segoe UI", 8),
            fg="#22c55e",
            bg="#0f172a",
            wraplength=420,
            justify="center",
            padx=8, pady=1
        ).pack(pady=(2, 0))

        # ------------------------------------------------------------------- #
        # Perangkat terhubung
        # ------------------------------------------------------------------- #
        clients_box = tk.LabelFrame(
            bg_canvas, text=" 📡 Perangkat Terhubung ",
            font=("Segoe UI", 9, "bold"), fg="#a855f7", bg="#0f172a", padx=6, pady=6
        )
        clients_box.pack(fill="x", padx=24, pady=(8, 12))

        self.clients_listbox = tk.Listbox(
            clients_box, height=4,
            bg="#1e293b", fg="#c4b5fd",
            font=("Segoe UI", 9), relief="flat",
            selectbackground="#7c3aed", selectforeground="#fff"
        )
        self.clients_listbox.pack(fill="x")

        tk.Button(
            clients_box, text="🗑 Disconnect Perangkat Dipilih",
            font=("Segoe UI", 8, "bold"), bg="#dc2626", fg="#fff",
            activebackground="#b91c1c", relief="flat", cursor="hand2",
            command=self.disconnect_selected
        ).pack(fill="x", pady=(4, 0), ipady=4)

        # Start polling
        self.root.after(3000, self.update_clients)

    # ----------------------------------------------------------------------- #
    # Settings handlers
    # ----------------------------------------------------------------------- #
    def on_resolution_change(self, event=None):
        label = self.res_var.get()
        scale = RESOLUTION_PRESETS.get(label, 0.75)
        try:
            requests.post(
                f'http://127.0.0.1:{self.port}/api/settings',
                headers={"X-Host-Token": server.HOST_SECRET},
                json={"scale": scale}, timeout=3
            )
        except Exception:
            pass

    def on_audio_toggle(self):
        enabled = self.audio_var.get()
        messagebox.showinfo(
            "Suara",
            "Audio tidak tersedia melalui browser standar.\n"
            "Gunakan aplikasi native untuk streaming audio." if enabled else
            "Audio dinonaktifkan."
        )
        # Reset karena fitur belum tersedia
        self.audio_var.set(False)

    # ----------------------------------------------------------------------- #
    # Client list
    # ----------------------------------------------------------------------- #
    def update_clients(self):
        """Fetch connected clients from server and update the listbox."""
        try:
            resp = requests.get(
                f'http://127.0.0.1:{self.port}/api/clients',
                headers={"X-Host-Token": server.HOST_SECRET},
                timeout=5
            )
            if resp.status_code == 200:
                clients = resp.json()
                self.clients_listbox.delete(0, tk.END)
                self.client_ids = []
                if clients:
                    for c in clients:
                        cid = c.get('id', c.get('ip', '?'))
                        ip = c.get('ip', '?')
                        ssid = c.get('ssid', 'Unknown')
                        device = c.get('device', 'Unknown')
                        self.client_ids.append(cid)
                        self.clients_listbox.insert(
                            tk.END, f"  {device}  |  {ip}  |  {ssid}"
                        )
                else:
                    self.clients_listbox.insert(tk.END, "  — Belum ada perangkat —")
        except Exception:
            pass
        self.root.after(3000, self.update_clients)

    def disconnect_selected(self):
        sel = self.clients_listbox.curselection()
        if not sel:
            messagebox.showinfo("Info", "Pilih perangkat dari daftar terlebih dahulu.")
            return
        idx = sel[0]
        if idx >= len(self.client_ids):
            return
        cid = self.client_ids[idx]
        try:
            from urllib.parse import quote
            requests.delete(
                f'http://127.0.0.1:{self.port}/api/clients/{quote(cid, safe="")}',
                headers={"X-Host-Token": server.HOST_SECRET},
                timeout=3
            )
            messagebox.showinfo("Disconnect", f"Perangkat {cid} telah diputus.")
            self.update_clients()
        except Exception as e:
            messagebox.showerror("Error", str(e))

    # ----------------------------------------------------------------------- #
    # QR & URL
    # ----------------------------------------------------------------------- #
    def render_qr(self, data):
        qr = qrcode.QRCode(box_size=4, border=1)
        qr.add_data(data)
        qr.make(fit=True)
        img = qr.make_image(fill_color="black", back_color="white")
        self.qr_img = ImageTk.PhotoImage(img)
        self.qr_label.config(image=self.qr_img)

    def copy_active_url(self):
        url = self.tunnel_url or self.local_url
        self.root.clipboard_clear()
        self.root.clipboard_append(url)
        messagebox.showinfo("Berhasil", "Link AeroCast berhasil disalin ke clipboard!")

    # ----------------------------------------------------------------------- #
    # Port cleanup
    # ----------------------------------------------------------------------- #
    def clean_port(self, port):
        clean_port_if_busy(port)

    # ----------------------------------------------------------------------- #
    # Backend services
    # ----------------------------------------------------------------------- #
    def start_backend_services(self):
        self.clean_port(self.port)
        base_dir = get_app_dir()
        self.uvicorn_server = None

        # 1. Jalankan FastAPI server backend di background thread (terintegrasi langsung)
        def run_fastapi_server():
            try:
                config = uvicorn.Config(server.app, host="0.0.0.0", port=self.port, log_config=None)
                self.uvicorn_server = uvicorn.Server(config)
                self.uvicorn_server.run()
            except Exception:
                try:
                    with open(os.path.join(base_dir, "server_error.log"), "w", encoding="utf-8") as f:
                        import traceback
                        f.write(traceback.format_exc())
                except Exception:
                    pass

        self.server_thread = threading.Thread(target=run_fastapi_server, daemon=True)
        self.server_thread.start()

        def _on_url(url: str):
            self.tunnel_url = url
            self.root.after(0, self.on_tunnel_ready)

        def _on_err(err_str: str):
            self.root.after(
                0,
                lambda: self.auto_status_lbl.config(
                    text=f"● Wi-Fi Lokal aktif · Tunnel error ({err_str})", fg="#eab308"
                )
            )

        threading.Thread(
            target=start_tunnel_watchdog,
            args=(self.port, base_dir, self.stop_event, self.tunnel_holder, _on_url, _on_err),
            daemon=True,
        ).start()

    def on_tunnel_ready(self):
        self.auto_status_lbl.config(
            text="● Auto-Connect Aktif (Wi-Fi Kos, Data Seluler & Jaringan Luar)", fg="#22c55e"
        )
        self.render_qr(self.tunnel_url)
        self.url_entry.config(state="normal")
        self.url_entry.delete(0, tk.END)
        self.url_entry.insert(0, self.tunnel_url)
        self.url_entry.config(state="readonly")

    # ----------------------------------------------------------------------- #
    # Check Update & Auto-Update 1-Klik
    # ----------------------------------------------------------------------- #
    REMOTE_VERSION_URL = "https://raw.githubusercontent.com/asdofficial/aerocast/main/VERSION.txt"
    DIRECT_UPDATE_URL  = "https://github.com/asdofficial/aerocast/releases/latest/download/Setup_AeroCast.exe"

    def manual_check_update(self):
        self.check_update_btn.config(state="disabled", text="⏳ Mengecek...")
        threading.Thread(target=self._check_update, args=(True,), daemon=True).start()

    def _check_update(self, manual=False):
        try:
            r = requests.get(self.REMOTE_VERSION_URL, timeout=5)
            r.raise_for_status()
            remote = tuple(map(int, r.text.strip().split("|")[0].split(".")))
            local  = tuple(map(int, VERSION.split("|")[0].split(".")))
            if remote > local:
                def _ask():
                    ver_str = ".".join(map(str, remote))
                    if messagebox.askyesno(
                        "🔄 Update Tersedia",
                        f"Versi baru {ver_str} tersedia!\n"
                        f"Versi kamu: {VERSION.split('|')[0].strip()}\n\n"
                        "Update otomatis sekarang?"
                    ):
                        self._start_auto_update()
                self.root.after(0, _ask)
            elif manual:
                self.root.after(0, lambda: messagebox.showinfo(
                    "Cek Update",
                    f"Aplikasi sudah versi terbaru ({VERSION})."
                ))
        except Exception:
            if manual:
                self.root.after(0, lambda: messagebox.showwarning(
                    "Cek Update",
                    "Gagal memeriksa update.\nPastikan internet aktif & file VERSION.txt sudah ada di GitHub."
                ))
        finally:
            if manual:
                self.root.after(0, lambda: self.check_update_btn.config(
                    state="normal", text="🔄 Cek Update"
                ))

    def _start_auto_update(self):
        """Download installer terbaru & jalankan auto-update tanpa ribet."""
        win = tk.Toplevel(self.root)
        win.title("Mengunduh Update...")
        win.geometry("360x130")
        win.resizable(False, False)
        win.configure(bg="#0f172a")
        win.transient(self.root)
        win.grab_set()

        lbl = tk.Label(win, text="⏳ Menghubungkan ke server...", font=("Segoe UI", 9),
                       fg="#e2e8f0", bg="#0f172a")
        lbl.pack(pady=(20, 8))

        bar = ttk.Progressbar(win, length=300, mode="determinate")
        bar.pack(pady=(0, 12))

        def _download():
            try:
                def _on_prog(done, total):
                    pct = int(done * 100 / total)
                    mb_done = done / (1024 * 1024)
                    mb_tot = total / (1024 * 1024)
                    self.root.after(0, lambda p=pct, d=mb_done, t=mb_tot: (
                        bar.config(value=p),
                        lbl.config(text=f"⬇️ Mengunduh & verifikasi... {p}% ({d:.1f}/{t:.1f} MB)")
                    ))
                tmp_exe = server._download_and_verify_update(progress_cb=_on_prog)
                self.root.after(0, lambda: lbl.config(text="🚀 Memasang pembaruan..."))
                subprocess.Popen([tmp_exe, "--auto-update", get_app_dir()])
                self.root.after(300, self.on_close)
            except Exception as ex:
                err_msg = str(ex)
                self.root.after(0, lambda: (
                    win.destroy(),
                    messagebox.showerror("Gagal Update", f"Gagal mengunduh/verifikasi update:\n{err_msg}")
                ))

        threading.Thread(target=_download, daemon=True).start()

    def on_close(self):
        # Kembalikan pengaturan sleep normal
        allow_sleep()
        self.stop_event.set()
        if self.tunnel_holder[0]:
            try:
                self.tunnel_holder[0].terminate()
            except Exception:
                pass
        if hasattr(self, 'uvicorn_server') and self.uvicorn_server:
            try:
                self.uvicorn_server.should_exit = True
            except Exception:
                pass
        self.clean_port(self.port)
        self.root.destroy()
        sys.exit(0)


def find_app_browser():
    candidates = [
        r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        r"C:\Program Files\Google\Chrome\Application\chrome.exe",
        r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
    ]
    for p in candidates:
        if os.path.exists(p):
            return p
    return None


class WindowAPI:
    def __init__(self):
        self._win = None

    def get_host_token(self):
        return server.HOST_SECRET

    def minimize(self):
        if self._win:
            try:
                self._win.minimize()
            except Exception:
                pass

    def close(self):
        if self._win:
            try:
                self._win.destroy()
            except Exception:
                pass


def _enable_win11_acrylic(win, icon_path: str):
    """Aktifkan Windows 11 DWM Acrylic (True Liquid Glass) + sudut membulat + ikon HD."""
    if os.name != 'nt':
        return
    try:
        import time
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

        # Set WinForms BackColor ke Black agar DWM Acrylic transparan bersih
        try:
            from System import Action
            from System.Drawing import Color
            form.Invoke(Action(lambda: setattr(form, 'BackColor', Color.Black)))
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
        dwmapi.DwmSetWindowAttribute(hwnd, 20, ctypes.byref(ctypes.c_int(1)), 4)  # Dark mode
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

        accent = ACCENT_POLICY(4, 2, 0x10100A06, 0)  # ACCENT_ENABLE_ACRYLICBLURBEHIND (~6% base)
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
            user32 = ctypes.windll.user32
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


def run_desktop_app():
    import time
    port = 8765
    base_dir = get_app_dir()

    clean_port_if_busy(port)
    set_app_user_model_id()
    prevent_sleep()

    # Remove stale tunnel.json before launching cloudflared
    tunnel_json_path = os.path.join(base_dir, "tunnel.json")
    if os.path.exists(tunnel_json_path):
        try:
            os.remove(tunnel_json_path)
        except Exception:
            pass

    # Start FastAPI server
    uvicorn_srv = [None]
    def _run_srv():
        try:
            config = uvicorn.Config(server.app, host="0.0.0.0", port=port, log_config=None)
            uvicorn_srv[0] = uvicorn.Server(config)
            uvicorn_srv[0].run()
        except Exception:
            pass
    threading.Thread(target=_run_srv, daemon=True).start()

    # Start Cloudflare Tunnel with auto-recovery watchdog
    stop_event = threading.Event()
    tunnel_proc = [None]
    threading.Thread(
        target=start_tunnel_watchdog,
        args=(port, base_dir, stop_event, tunnel_proc),
        daemon=True,
    ).start()

    # Wait for FastAPI to be ready (0.1s polling, max 6s)
    for _ in range(60):
        try:
            r = requests.get(
                f"http://127.0.0.1:{port}/api/health",
                timeout=0.5,
            )
            if r.status_code == 200:
                break
        except Exception:
            time.sleep(0.1)

    icon_path = os.path.join(base_dir, "icon.ico")
    if not os.path.exists(icon_path):
        icon_path = os.path.join(getattr(sys, "_MEIPASS", base_dir), "icon.ico")

    # 1. Utamakan native pywebview + Windows 11 DWM Acrylic (True Liquid Glass)
    try:
        import webview
        api = WindowAPI()
        url = f"http://127.0.0.1:{port}/?host=1&glass=1&v={VERSION}"
        win = webview.create_window(
            "AeroCast",
            url=url,
            js_api=api,
            width=780,
            height=546,
            resizable=False,
            frameless=True,
            easy_drag=False,
            transparent=True,
            background_color="#000000",
        )
        api._win = win
        storage_dir = os.path.join(os.environ.get("LOCALAPPDATA", base_dir), "AeroCast", "webview2_data")
        os.makedirs(storage_dir, exist_ok=True)
        webview.start(
            _enable_win11_acrylic,
            (win, icon_path),
            gui="edgechromium",
            private_mode=False,
            storage_path=storage_dir,
            icon=icon_path,
        )
        allow_sleep()
        stop_event.set()
        if tunnel_proc[0]:
            try:
                tunnel_proc[0].terminate()
            except Exception:
                pass
        if uvicorn_srv[0]:
            try:
                uvicorn_srv[0].should_exit = True
            except Exception:
                pass
        sys.exit(0)
    except Exception:
        pass

    # 2. Fallback: Edge / Chrome --app
    browser_exe = find_app_browser()
    if browser_exe:
        profile_dir = os.path.join(os.environ.get("LOCALAPPDATA", base_dir), "AeroCast", "app_profile")
        os.makedirs(profile_dir, exist_ok=True)
        ui_proc = subprocess.Popen([
            browser_exe,
            f"--app=http://127.0.0.1:{port}/host-init?code={server.HOST_BOOTSTRAP_CODE}",
            f"--user-data-dir={profile_dir}",
            "--window-size=800,560",
            "--no-first-run",
            "--no-default-browser-check",
        ])
        threading.Thread(
            target=_apply_hd_window_icon,
            args=(icon_path, stop_event),
            daemon=True,
        ).start()
        ui_proc.wait()
        allow_sleep()
        stop_event.set()
        if tunnel_proc[0]:
            try:
                tunnel_proc[0].terminate()
            except Exception:
                pass
        if uvicorn_srv[0]:
            try:
                uvicorn_srv[0].should_exit = True
            except Exception:
                pass
        sys.exit(0)
    stop_event.set()
    return False


if __name__ == "__main__":
    try:
        if run_desktop_app() is False:
            root = tk.Tk()
            app = AeroCastGUI(root)
            root.mainloop()
    except Exception as e:
        import traceback
        err_str = traceback.format_exc()
        try:
            with open(os.path.join(get_app_dir(), "app_error.log"), "w", encoding="utf-8") as f:
                f.write(err_str)
        except Exception:
            pass
        try:
            from tkinter import messagebox
            r = tk.Tk()
            r.withdraw()
            messagebox.showerror("Error Start AeroCast", f"Aplikasi gagal dibuka:\n\n{err_str}")
            r.destroy()
        except Exception:
            pass
