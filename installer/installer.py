import os
import sys
import time
import ctypes
import shutil
import subprocess
import threading
import tkinter as tk
from tkinter import ttk, messagebox

# PyInstaller fix
if sys.stdout is None:
    sys.stdout = open(os.devnull, 'w')
if sys.stderr is None:
    sys.stderr = open(os.devnull, 'w')

APP_NAME    = "AeroCast"
BRAND_NAME  = "ASD Open Source Project"
DEFAULT_DIR = os.path.join(os.environ.get("LOCALAPPDATA", "C:\\Users\\Public"), "Programs", APP_NAME)
EXE_NAME    = "AeroCast.exe"
ICON_NAME   = "icon.ico"

# Cek mode auto-update: Setup_AeroCast.exe --auto-update "<target_dir>"
AUTO_UPDATE = "--auto-update" in sys.argv
TARGET_DIR  = os.path.realpath(DEFAULT_DIR)


def _get_powershell_exe() -> str:
    sys_root = os.environ.get("SystemRoot", r"C:\Windows")
    full = os.path.join(sys_root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    return full if os.path.isfile(full) else "powershell.exe"


def _validate_target_dir(candidate: str) -> str:
    real = os.path.realpath(candidate)
    default_real = os.path.realpath(DEFAULT_DIR)
    if real == default_real:
        return real
    drive, tail = os.path.splitdrive(real)
    if not tail or tail in ("\\", "/"):
        raise ValueError(f"Direktori target tidak valid: {real}")
    win_dir = os.path.realpath(os.environ.get("WINDIR", "C:\\Windows"))
    if real.lower().startswith(win_dir.lower()):
        raise ValueError(f"Direktori sistem tidak diizinkan: {real}")
    if os.path.isdir(real) and os.path.exists(os.path.join(real, EXE_NAME)):
        return real
    raise ValueError(f"Direktori update tidak dikenali: {real}")


if AUTO_UPDATE:
    idx = sys.argv.index("--auto-update")
    if idx + 1 < len(sys.argv) and sys.argv[idx + 1].strip():
        TARGET_DIR = _validate_target_dir(sys.argv[idx + 1].strip())


def get_bundle_dir() -> str:
    """Lokasi folder app yang di-embed oleh PyInstaller."""
    if getattr(sys, 'frozen', False):
        return os.path.join(sys._MEIPASS, "app_bundle")
    return os.path.join(os.path.dirname(__file__), "..", "dist", APP_NAME)


def _get_desktop_dir() -> str:
    if os.name == 'nt':
        try:
            buf = ctypes.create_unicode_buffer(260)
            if ctypes.windll.shell32.SHGetFolderPathW(0, 0x0010, 0, 0, buf) == 0 and buf.value:
                if os.path.isdir(buf.value):
                    return buf.value
        except Exception:
            pass
    return os.path.join(os.environ.get("USERPROFILE", ""), "Desktop")


def _resolve_icon_path(base_dir: str) -> str:
    for rel in (ICON_NAME, os.path.join("_internal", ICON_NAME)):
        p = os.path.join(base_dir, rel)
        if os.path.exists(p):
            return p
    return ""


def _refresh_shell_icons():
    if os.name == 'nt':
        try:
            ctypes.windll.shell32.SHChangeNotify(0x08000000, 0x0000, None, None)
        except Exception:
            pass


def create_shortcut(target, shortcut_path, icon=None, working_dir=None):
    try:
        ps = (
            '$ws = New-Object -ComObject WScript.Shell; '
            '$s = $ws.CreateShortcut($env:AC_LNK); '
            '$s.TargetPath = $env:AC_TARGET; '
            'if ($env:AC_WORKDIR) { $s.WorkingDirectory = $env:AC_WORKDIR }; '
            'if ($env:AC_ICON) { $s.IconLocation = $env:AC_ICON }; '
            '$s.Save()'
        )
        subprocess.run(
            [_get_powershell_exe(), "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps],
            env={
                **os.environ,
                "AC_LNK": shortcut_path,
                "AC_TARGET": target,
                "AC_WORKDIR": working_dir or "",
                "AC_ICON": icon or "",
            },
            capture_output=True,
            creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,
        )
        return True
    except Exception:
        return False


class InstallerApp:
    def __init__(self, root):
        self.root = root
        self.root.title(f"Pembaruan {APP_NAME}" if AUTO_UPDATE else f"Setup {APP_NAME}")
        self.root.geometry("460x320")
        self.root.resizable(False, False)
        self.root.configure(bg="#0E1117")

        try:
            icon_path = _resolve_icon_path(get_bundle_dir())
            if icon_path:
                self.root.iconbitmap(icon_path)
        except Exception:
            pass

        style = ttk.Style()
        try:
            style.theme_use("clam")
            style.configure(
                "AeroCast.Horizontal.TProgressbar",
                troughcolor="#161B22",
                background="#0EA5E9",
                bordercolor="#1F2937",
                lightcolor="#0EA5E9",
                darkcolor="#0EA5E9",
                thickness=8,
            )
        except Exception:
            pass

        title_text = f"Memperbarui {APP_NAME}" if AUTO_UPDATE else f"Instalasi {APP_NAME}"
        tk.Label(
            root, text=title_text,
            font=("Segoe UI", 14, "bold"), fg="#F1F5F9", bg="#0E1117"
        ).pack(pady=(22, 2))

        tk.Label(
            root, text=f"Remote Screen Mirroring & Control — {BRAND_NAME}",
            font=("Segoe UI", 9), fg="#94A3B8", bg="#0E1117"
        ).pack()

        frame = tk.Frame(root, bg="#161B22", padx=12, pady=10, highlightthickness=1, highlightbackground="#253041")
        frame.pack(fill="x", padx=24, pady=(16, 0))
        tk.Label(
            frame, text="Folder instalasi", font=("Segoe UI", 8),
            fg="#94A3B8", bg="#161B22", anchor="w"
        ).pack(fill="x")
        tk.Label(
            frame, text=TARGET_DIR, font=("Segoe UI", 9, "bold"),
            fg="#E2E8F0", bg="#161B22", anchor="w", wraplength=390
        ).pack(fill="x", pady=(2, 0))

        self.status_lbl = tk.Label(
            root, text="Memulai pembaruan..." if AUTO_UPDATE else "Siap memasang AeroCast.",
            font=("Segoe UI", 9), fg="#94A3B8", bg="#0E1117"
        )
        self.status_lbl.pack(pady=(14, 6))

        self.progress = ttk.Progressbar(
            root, length=412, mode="determinate", style="AeroCast.Horizontal.TProgressbar"
        )
        self.progress.pack(padx=24)

        self.btn = tk.Button(
            root, text="Install Sekarang",
            font=("Segoe UI", 10, "bold"),
            bg="#0EA5E9", fg="#FFFFFF", activebackground="#0284C7", activeforeground="#FFFFFF",
            relief="flat", cursor="hand2",
            command=self.start_install
        )
        self.btn.pack(pady=18, ipadx=20, ipady=6)

        tk.Label(
            root, text="Aplikasi portabel — tidak memerlukan Python tambahan.",
            font=("Segoe UI", 8), fg="#64748B", bg="#0E1117"
        ).pack()

        if AUTO_UPDATE:
            self.root.after(200, self.start_install)

    def start_install(self):
        self.btn.config(state="disabled", text="Memperbarui..." if AUTO_UPDATE else "Memasang...")
        threading.Thread(target=self.do_install, daemon=True).start()

    def do_install(self):
        try:
            if AUTO_UPDATE:
                self._set_status("Menutup aplikasi versi lama...")
                time.sleep(1.5)
                ps_kill = (
                    '$t = [System.IO.Path]::GetFullPath($env:AC_TARGET_DIR).TrimEnd("\\") + "\\"; '
                    'Get-CimInstance Win32_Process -ErrorAction SilentlyContinue | '
                    'Where-Object { $_.Name -in @("AeroCast.exe","cloudflared.exe") -and '
                    '$_.ExecutablePath -and $_.ExecutablePath.StartsWith($t, [System.StringComparison]::OrdinalIgnoreCase) } | '
                    'ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }'
                )
                subprocess.run(
                    [_get_powershell_exe(), "-NoProfile", "-ExecutionPolicy", "Bypass", "-Command", ps_kill],
                    env={**os.environ, "AC_TARGET_DIR": TARGET_DIR},
                    capture_output=True,
                    creationflags=subprocess.CREATE_NO_WINDOW if os.name == 'nt' else 0,
                )
                time.sleep(0.5)

            src = get_bundle_dir()
            dst = TARGET_DIR

            all_files = []
            for r, _, files in os.walk(src):
                for f in files:
                    all_files.append(os.path.join(r, f))
            total = len(all_files)
            if total == 0:
                raise RuntimeError("Bundle instalasi kosong.")

            self._set_status("Menyiapkan folder instalasi...")
            os.makedirs(dst, exist_ok=True)

            for i, src_file in enumerate(all_files):
                rel = os.path.relpath(src_file, src)
                dst_file = os.path.join(dst, rel)
                os.makedirs(os.path.dirname(dst_file), exist_ok=True)
                shutil.copy2(src_file, dst_file)
                pct = int((i + 1) / total * 90)
                self._set_progress(pct)
                self._set_status(f"Menyalin: {os.path.basename(src_file)}")

            target = os.path.join(dst, EXE_NAME)
            icon   = f"{target},0"

            self._set_status("Membuat shortcut...")
            desktop = _get_desktop_dir()
            if desktop:
                create_shortcut(target, os.path.join(desktop, f"{APP_NAME}.lnk"), icon=icon, working_dir=dst)

            start_menu = os.path.join(
                os.environ.get("APPDATA", ""), "Microsoft", "Windows", "Start Menu", "Programs"
            )
            create_shortcut(target, os.path.join(start_menu, f"{APP_NAME}.lnk"), icon=icon, working_dir=dst)
            _refresh_shell_icons()

            self._set_progress(100)
            self._set_status("Instalasi selesai.")
            self.root.after(0, self._done)

        except Exception as e:
            self.root.after(0, lambda err=str(e): messagebox.showerror("Error", err))
            self.root.after(0, lambda: self.btn.config(state="normal", text="Install Sekarang"))

    def _set_status(self, msg):
        self.root.after(0, lambda m=msg: self.status_lbl.config(text=m))

    def _set_progress(self, val):
        self.root.after(0, lambda v=val: self.progress.config(value=v))

    def _done(self):
        if AUTO_UPDATE:
            new_exe = os.path.join(TARGET_DIR, EXE_NAME)
            try:
                subprocess.Popen([new_exe], cwd=TARGET_DIR)
            except Exception:
                pass
            self.root.destroy()
            return

        messagebox.showinfo(
            "Instalasi Selesai",
            f"{APP_NAME} berhasil dipasang.\n\n"
            "Shortcut sudah dibuat di Desktop dan Start Menu.\n\n"
            "Klik OK untuk menutup installer."
        )
        self.root.destroy()


if __name__ == "__main__":
    root = tk.Tk()
    InstallerApp(root)
    root.mainloop()
