import os
import sys

# PyInstaller --noconsole sets sys.stdout and sys.stderr to None
if sys.stdout is None:
    sys.stdout = open(os.devnull, 'w')
if sys.stderr is None:
    sys.stderr = open(os.devnull, 'w')
import io
import time
import zlib
import json
import hmac
import hashlib
import secrets
import socket
import asyncio
import ctypes
import tempfile
import threading
from urllib.parse import urlparse
from concurrent.futures import ThreadPoolExecutor
from typing import Set, Optional, Tuple

import mss
import numpy as np
from PIL import Image
import pyautogui
from pynput.keyboard import Controller as KeyboardController, Key
import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Request, HTTPException, Depends, Query
from fastapi.responses import HTMLResponse, JSONResponse, FileResponse, RedirectResponse

try:
    import dxcam
except Exception:
    dxcam = None

try:
    import simplejpeg
except Exception:
    simplejpeg = None

# --------------------------------------------------------------------------- #
# Helper direktori aplikasi (kompatibel script biasa dan PyInstaller .exe)
# --------------------------------------------------------------------------- #
def get_app_dir():
    if getattr(sys, 'frozen', False):
        return os.path.dirname(sys.executable)
    return os.path.dirname(os.path.abspath(__file__))

# --------------------------------------------------------------------------- #
# DPI Awareness – Wajib diaktifkan agar Windows tidak memotong (crop) layar
# saat display scaling diatur ke 125%, 150%, dsb. (64-bit safe)
# --------------------------------------------------------------------------- #
def init_dpi_awareness():
    if os.name == 'nt':
        from ctypes import wintypes
        try:
            user32 = ctypes.windll.user32
            user32.SetProcessDpiAwarenessContext.argtypes = [ctypes.c_void_p]
            user32.SetProcessDpiAwarenessContext.restype = wintypes.BOOL
            if user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4)):
                return
        except Exception:
            pass
        try:
            ctypes.windll.shcore.SetProcessDpiAwareness(2)
        except Exception:
            try:
                ctypes.windll.user32.SetProcessDPIAware()
            except Exception:
                pass

init_dpi_awareness()

ES_CONTINUOUS       = 0x80000000
ES_SYSTEM_REQUIRED  = 0x00000001
ES_DISPLAY_REQUIRED = 0x00000002


def _set_sleep_prevention(enabled: bool):
    if os.name == 'nt':
        flags = ES_CONTINUOUS | ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED if enabled else ES_CONTINUOUS
        try:
            ctypes.windll.kernel32.SetThreadExecutionState(flags)
        except Exception:
            pass


# PyAutoGUI config
pyautogui.FAILSAFE = False
pyautogui.PAUSE = 0.001

keyboard_ctrl = KeyboardController()
ACCESS_PIN = f"{secrets.randbelow(900000) + 100000}"
PORT = 8765
HOST_SECRET = os.environ.get("AEROCAST_HOST_TOKEN") or secrets.token_urlsafe(24)
HOST_BOOTSTRAP_CODE = secrets.token_urlsafe(24)
HOST_BOOTSTRAP_EXPIRY = time.time() + 60.0
HOST_BOOTSTRAP_USED = False

app = FastAPI()


def _is_valid_host_request(request: Request) -> bool:
    client_host = request.client.host if request.client else ""
    if client_host not in ("127.0.0.1", "::1"):
        return False
    if request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for"):
        return False
    token = request.headers.get("x-host-token", "")
    cookie_token = request.cookies.get("aerocast_host_session", "")
    if token and hmac.compare_digest(token, HOST_SECRET):
        return True
    if cookie_token and hmac.compare_digest(cookie_token, HOST_SECRET):
        return True
    return False


def verify_host_request(request: Request):
    """Ensure administrative endpoints are only callable by the local Host UI."""
    client_host = request.client.host if request.client else ""
    if client_host not in ("127.0.0.1", "::1"):
        raise HTTPException(status_code=403, detail="Host access only")
    if request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for"):
        raise HTTPException(status_code=403, detail="Tunnel access forbidden for host API")
    if not _is_valid_host_request(request):
        raise HTTPException(status_code=403, detail="Invalid host token")


@app.get("/host-init")
def host_init(request: Request, code: str = Query(default="")):
    global HOST_BOOTSTRAP_USED
    client_host = request.client.host if request.client else ""
    if client_host not in ("127.0.0.1", "::1"):
        raise HTTPException(status_code=403, detail="Host access only")
    if request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for"):
        raise HTTPException(status_code=403, detail="Tunnel access forbidden")
    if HOST_BOOTSTRAP_USED or time.time() > HOST_BOOTSTRAP_EXPIRY:
        raise HTTPException(status_code=403, detail="Bootstrap code expired or already used")
    if not code or not hmac.compare_digest(code, HOST_BOOTSTRAP_CODE):
        raise HTTPException(status_code=403, detail="Invalid bootstrap code")

    HOST_BOOTSTRAP_USED = True
    resp = RedirectResponse(url="/?host=1", status_code=302)
    resp.set_cookie(
        key="aerocast_host_session",
        value=HOST_SECRET,
        httponly=True,
        samesite="strict",
        path="/",
    )
    return resp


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


# --------------------------------------------------------------------------- #
# Client & Session tracking (with PIN rate-limiting & CSWSH protection)
# --------------------------------------------------------------------------- #
connected_clients: dict = {}
active_sessions: dict = {}  # session_token -> {"client_id", "ip", "sockets": set}
failed_auth_attempts: dict = {}  # real_ip -> list[float]
MAX_AUTH_ATTEMPTS = 5
AUTH_WINDOW_SEC = 60.0


def _is_tunnel_ws(websocket: WebSocket) -> bool:
    peer = websocket.client.host if websocket.client else ""
    return peer in ("127.0.0.1", "::1") and bool(websocket.headers.get("cf-connecting-ip"))


def _get_real_ws_ip(websocket: WebSocket) -> str:
    peer = websocket.client.host if websocket.client else "unknown"
    if peer in ("127.0.0.1", "::1"):
        cf_ip = websocket.headers.get("cf-connecting-ip")
        if cf_ip:
            return cf_ip.strip()
    return peer


def _verify_ws_origin(websocket: WebSocket) -> bool:
    origin = websocket.headers.get("origin")
    if not origin:
        return True
    host = websocket.headers.get("host", "").lower()
    if not host:
        return False
    try:
        parsed = urlparse(origin)
        return parsed.netloc.lower() == host
    except Exception:
        return False


# --------------------------------------------------------------------------- #
# Screen streaming & Input Executor
# --------------------------------------------------------------------------- #
input_executor = ThreadPoolExecutor(max_workers=1)


class StreamManager:
    def __init__(self):
        self.active_connections: Set[WebSocket] = set()
        self._sending: Set[WebSocket] = set()
        self.running = False
        self.fps = 30
        self.quality = 55
        self.scale = 0.75
        self.dirty_frame_skip = True
        self.anti_sleep = True
        self.selected_monitor_idx = 1
        self.mon_cache = {"left": 0, "top": 0, "width": 1920, "height": 1080}
        self._executor = ThreadPoolExecutor(max_workers=1)
        self._capture_lock = threading.Lock()
        self._tls = threading.local()
        self._dx_cam = None
        self._dx_mon_idx: Optional[int] = None
        self._dx_disabled_mons: Set[int] = set()
        self._dx_thread_id: Optional[int] = None
        self._last_dx_frame = None
        self._resize_cache: dict = {}
        self.encoder_backend = "simplejpeg" if simplejpeg is not None else "pillow"
        self.capture_backend = "mss"
        self._last_sig = None
        self._last_frame_ts = 0.0
        self.force_frame = True
        self.refresh_monitor_cache()

    def _get_mss(self):
        sct = getattr(self._tls, "sct", None)
        if sct is None:
            sct = mss.MSS()
            self._tls.sct = sct
        return sct

    def refresh_monitor_cache(self):
        try:
            with mss.MSS() as sct:
                idx = self.selected_monitor_idx
                if idx >= len(sct.monitors):
                    idx = 1
                    self.selected_monitor_idx = 1
                m = sct.monitors[idx]
                self.mon_cache = {
                    "left": m["left"],
                    "top": m["top"],
                    "width": m["width"],
                    "height": m["height"],
                }
        except Exception:
            pass

    def get_monitors(self):
        with mss.MSS() as sct:
            monitors_info = []
            for idx, m in enumerate(sct.monitors):
                if idx == 0:
                    monitors_info.append({"index": 0, "name": "Gabungan", "w": m["width"], "h": m["height"]})
                else:
                    monitors_info.append({"index": idx, "name": f"Layar {idx}", "w": m["width"], "h": m["height"]})
            return monitors_info

    def _resize_bgra(self, frame: np.ndarray, scale: float) -> np.ndarray:
        if scale >= 0.999:
            return np.ascontiguousarray(frame)
        if abs(scale - 0.5) < 0.01:
            return np.ascontiguousarray(frame[::2, ::2])
        h, w = frame.shape[:2]
        th = max(1, int(h * scale))
        tw = max(1, int(w * scale))
        key = (h, w, th, tw)
        cached = self._resize_cache.get(key)
        if cached is None:
            yi = (np.arange(th, dtype=np.int32) * h) // th
            xi = (np.arange(tw, dtype=np.int32) * w) // tw
            cached = (yi, xi)
            self._resize_cache[key] = cached
        yi, xi = cached
        frame_u32 = np.ascontiguousarray(frame).view(np.uint32).reshape(h, w)
        sub_u32 = frame_u32[yi[:, None], xi]
        return sub_u32.view(np.uint8).reshape(th, tw, 4)

    def _encode_bgra(self, frame: np.ndarray, orig_w: int, orig_h: int) -> bytes:
        if simplejpeg is not None:
            resized = self._resize_bgra(frame, self.scale)
            return simplejpeg.encode_jpeg(
                resized,
                quality=self.quality,
                colorspace="BGRA",
                colorsubsampling="420",
                fastdct=True,
            )
        img = Image.frombytes("RGB", (orig_w, orig_h), frame.tobytes(), "raw", "BGRX")
        if self.scale != 1.0:
            target_w = max(1, int(orig_w * self.scale))
            target_h = max(1, int(orig_h * self.scale))
            img = img.resize((target_w, target_h), Image.Resampling.NEAREST)
        buffer = io.BytesIO()
        img.save(buffer, format="JPEG", quality=self.quality, subsampling=2, optimize=False)
        return buffer.getvalue()

    def _grab_dxcam(self, mon_idx: int):
        tid = threading.get_ident()
        if self._dx_cam is not None and self._dx_thread_id != tid:
            return "THREAD_MISMATCH"
        if self._dx_cam is None or self._dx_mon_idx != mon_idx:
            self._dx_cam = None
            self._last_dx_frame = None
            try:
                cam = dxcam.create(output_idx=mon_idx - 1, output_color="BGRA")
                if cam is None:
                    self._dx_disabled_mons.add(mon_idx)
                    return "FAILED"
                self._dx_cam = cam
                self._dx_mon_idx = mon_idx
                self._dx_thread_id = tid
            except Exception:
                self._dx_disabled_mons.add(mon_idx)
                return "FAILED"
        try:
            return self._dx_cam.grab()
        except Exception:
            self._dx_cam = None
            self._dx_disabled_mons.add(mon_idx)
            return "FAILED"

    def _capture_and_encode(self, now: float):
        with self._capture_lock:
            if dxcam is not None and self.selected_monitor_idx >= 1 and self.selected_monitor_idx not in self._dx_disabled_mons:
                res = self._grab_dxcam(self.selected_monitor_idx)
                if isinstance(res, np.ndarray):
                    self.capture_backend = "dxcam"
                    self._last_dx_frame = res
                    h, w = res.shape[:2]
                    sig = (
                        w,
                        h,
                        self.scale,
                        self.quality,
                        self.selected_monitor_idx,
                        zlib.crc32(res.reshape(-1)[::256].tobytes()),
                    )
                    if (
                        self.dirty_frame_skip
                        and not self.force_frame
                        and sig == self._last_sig
                        and (now - self._last_frame_ts) < 1.5
                    ):
                        return None
                    data = self._encode_bgra(res, w, h)
                    self._last_sig = sig
                    self._last_frame_ts = now
                    self.force_frame = False
                    return data
                if res is None:
                    if self.dirty_frame_skip and not self.force_frame and (now - self._last_frame_ts) < 1.5:
                        return None
                    if self._last_dx_frame is not None:
                        self.capture_backend = "dxcam"
                        h, w = self._last_dx_frame.shape[:2]
                        data = self._encode_bgra(self._last_dx_frame, w, h)
                        self._last_frame_ts = now
                        self.force_frame = False
                        return data

            self.capture_backend = "mss"
            sct = self._get_mss()
            if self.selected_monitor_idx >= len(sct.monitors):
                self.selected_monitor_idx = 1
                self.refresh_monitor_cache()
            monitor = sct.monitors[self.selected_monitor_idx]
            sct_img = sct.grab(monitor)

            sig = (
                monitor["width"],
                monitor["height"],
                self.scale,
                self.quality,
                self.selected_monitor_idx,
                zlib.crc32(sct_img.bgra[::64]),
            )
            if (
                self.dirty_frame_skip
                and not self.force_frame
                and sig == self._last_sig
                and (now - self._last_frame_ts) < 1.5
            ):
                return None

            if simplejpeg is not None:
                arr = np.frombuffer(sct_img.bgra, dtype=np.uint8).reshape(sct_img.height, sct_img.width, 4)
                data = self._encode_bgra(arr, sct_img.width, sct_img.height)
            else:
                img = Image.frombytes("RGB", sct_img.size, sct_img.bgra, "raw", "BGRX")
                orig_w = monitor["width"]
                orig_h = monitor["height"]
                if self.scale != 1.0:
                    target_w = max(1, int(orig_w * self.scale))
                    target_h = max(1, int(orig_h * self.scale))
                    img = img.resize((target_w, target_h), Image.Resampling.NEAREST)
                buffer = io.BytesIO()
                img.save(buffer, format="JPEG", quality=self.quality, subsampling=2, optimize=False)
                data = buffer.getvalue()

            self._last_sig = sig
            self._last_frame_ts = now
            self.force_frame = False
            return data

    async def _send_one(self, ws: WebSocket, frame_bytes: bytes):
        try:
            await asyncio.wait_for(ws.send_bytes(frame_bytes), timeout=1.5)
        except Exception:
            self.active_connections.discard(ws)
        finally:
            self._sending.discard(ws)

    async def start(self):
        self.running = True
        loop = asyncio.get_running_loop()
        while self.running:
            if not self.active_connections:
                await asyncio.sleep(0.1)
                continue

            t_start = time.perf_counter()
            try:
                frame_bytes = await loop.run_in_executor(
                    self._executor, self._capture_and_encode, t_start
                )
                if frame_bytes is not None:
                    for ws in list(self.active_connections):
                        if ws not in self._sending:
                            self._sending.add(ws)
                            asyncio.create_task(self._send_one(ws, frame_bytes))
            except Exception:
                pass

            elapsed = time.perf_counter() - t_start
            sleep_time = (1.0 / self.fps) - elapsed
            await asyncio.sleep(sleep_time if sleep_time > 0 else 0)


stream_manager = StreamManager()


# --------------------------------------------------------------------------- #
# Audio capture (WASAPI loopback only - never fallback to microphone)
# --------------------------------------------------------------------------- #
def _find_loopback_device() -> Optional[Tuple[int, int, int]]:
    """Return (index, sample_rate, channels) of a loopback/stereo-mix device, or None."""
    try:
        import sounddevice as sd
        hostapis = sd.query_hostapis()
        candidates = []
        for i, d in enumerate(sd.query_devices()):
            name = d.get('name', '').lower()
            max_in = int(d.get('max_input_channels', 0) or 0)
            if max_in > 0 and any(k in name for k in ('stereo mix', 'loopback', 'what u hear', 'wave out mix', 'mixagem')):
                api_idx = d.get('hostapi', 0)
                api_name = hostapis[api_idx].get('name', '').lower() if api_idx < len(hostapis) else ''
                # Prefer WASAPI / DirectSound / MME over WDM-KS
                priority = 0 if 'wasapi' in api_name else (1 if 'directsound' in api_name else (2 if 'mme' in api_name else 3))
                sr = int(d.get('default_samplerate') or 48000)
                ch = max(1, min(2, max_in))
                candidates.append((priority, i, sr, ch))
        if not candidates:
            return None
        candidates.sort(key=lambda x: x[0])
        _, idx, sr, ch = candidates[0]
        return idx, sr, ch
    except Exception:
        return None


@app.on_event("startup")
async def startup_event():
    asyncio.create_task(stream_manager.start())


# --------------------------------------------------------------------------- #
# REST endpoints
# --------------------------------------------------------------------------- #
def _read_tunnel_url() -> str:
    base_dir = get_app_dir()
    try:
        with open(os.path.join(base_dir, "tunnel.json"), "r", encoding="utf-8") as f:
            return json.load(f).get("url") or ""
    except Exception:
        return ""


@app.get("/api/health")
def health_check():
    return {"status": "ok", "app": "AeroCast"}


@app.get("/api/monitors")
def get_monitors_list(request: Request, token: str = Query(default="")):
    if (token and token in active_sessions) or _is_valid_host_request(request):
        return stream_manager.get_monitors()
    raise HTTPException(status_code=401, detail="Unauthorized")


@app.get("/api/clients", dependencies=[Depends(verify_host_request)])
def get_clients():
    return [
        {"id": cid, "ip": info["ip"], "ssid": info.get("ssid", "Unknown"), "device": info.get("device", "Unknown")}
        for cid, info in connected_clients.items()
    ]


@app.delete("/api/clients/{client_id:path}", dependencies=[Depends(verify_host_request)])
async def delete_client(client_id: str):
    removed = False
    if client_id in connected_clients:
        del connected_clients[client_id]
        removed = True

    tokens_to_revoke = [
        tok for tok, sess in active_sessions.items()
        if sess.get("client_id") == client_id or sess.get("ip") == client_id
    ]
    for tok in tokens_to_revoke:
        sess = active_sessions.pop(tok, None)
        if sess:
            removed = True
            for ws in list(sess.get("sockets", [])):
                stream_manager.active_connections.discard(ws)
                try:
                    await ws.close(code=4001, reason="Disconnected by host")
                except Exception:
                    pass

    if removed:
        return JSONResponse(content={"status": "removed", "id": client_id})
    return JSONResponse(content={"status": "not_found", "id": client_id}, status_code=404)


@app.post("/api/settings", dependencies=[Depends(verify_host_request)])
def update_settings(payload: dict):
    """Update stream quality settings from GUI."""
    if "scale" in payload:
        stream_manager.scale = max(0.25, min(1.0, float(payload["scale"])))
        stream_manager.force_frame = True
    if "fps" in payload:
        stream_manager.fps = max(5, min(60, int(payload["fps"])))
    if "quality" in payload:
        stream_manager.quality = max(20, min(95, int(payload["quality"])))
        stream_manager.force_frame = True
    if "dirtyFrameSkip" in payload:
        stream_manager.dirty_frame_skip = bool(payload["dirtyFrameSkip"])
    if "antiSleep" in payload:
        stream_manager.anti_sleep = bool(payload["antiSleep"])
        _set_sleep_prevention(stream_manager.anti_sleep)
    return {
        "status": "ok",
        "scale": stream_manager.scale,
        "fps": stream_manager.fps,
        "quality": stream_manager.quality,
        "dirtyFrameSkip": stream_manager.dirty_frame_skip,
        "antiSleep": stream_manager.anti_sleep,
    }


@app.post("/api/pin", dependencies=[Depends(verify_host_request)])
def update_pin(payload: dict):
    global ACCESS_PIN
    new_pin = str(payload.get("pin", "")).strip()
    if len(new_pin) >= 4:
        ACCESS_PIN = new_pin
        return {"status": "ok", "pin": ACCESS_PIN}
    return JSONResponse(content={"status": "error", "message": "PIN minimal 4 karakter"}, status_code=400)


def _scale_to_preset(scale: float) -> str:
    if scale <= 0.4:
        return "low"
    if scale <= 0.6:
        return "sd"
    if scale <= 0.85:
        return "hd"
    return "full"


@app.get("/api/host-info", dependencies=[Depends(verify_host_request)])
def get_host_info():
    base_dir = get_app_dir()
    tunnel = _read_tunnel_url()

    ver, build_date = "0.1.7", "-"
    try:
        with open(os.path.join(base_dir, "VERSION.txt"), "r", encoding="utf-8") as f:
            parts = f.read().strip().split("|")
            ver = parts[0].strip() or ver
            if len(parts) > 1:
                build_date = parts[1].strip()
    except Exception:
        pass

    preset = _scale_to_preset(stream_manager.scale)

    return {
        "hostName": socket.gethostname(),
        "localIp": get_local_ip(),
        "port": PORT,
        "tunnelUrl": tunnel or "",
        "pin": ACCESS_PIN,
        "version": ver,
        "buildDate": build_date,
        "settings": {
            "preset": preset,
            "scale": stream_manager.scale,
            "fps": stream_manager.fps,
            "quality": stream_manager.quality,
            "dirtyFrameSkip": stream_manager.dirty_frame_skip,
            "antiSleep": stream_manager.anti_sleep,
        },
        "clients": [
            {
                "id": cid,
                "ip": info["ip"],
                "ssid": info.get("ssid", "Unknown"),
                "device": info.get("device", "Unknown"),
                "route": info.get("route", "WiFi LAN"),
                "active": True,
            }
            for cid, info in connected_clients.items()
        ],
    }


def _fetch_expected_sha256(expected_sha256: str = "") -> str:
    import requests
    cand = (expected_sha256 or "").strip().lower()
    if len(cand) == 64 and all(c in "0123456789abcdef" for c in cand):
        return cand
    try:
        r = requests.get("https://raw.githubusercontent.com/asdofficial/aerocast/main/VERSION.txt", timeout=6)
        if r.status_code == 200:
            parts = r.text.strip().split("|")
            if len(parts) >= 3:
                h = parts[2].strip().lower()
                if len(h) == 64 and all(c in "0123456789abcdef" for c in h):
                    return h
    except Exception:
        pass
    try:
        r = requests.get("https://github.com/asdofficial/aerocast/releases/latest/download/Setup_AeroCast.exe.sha256", timeout=6)
        if r.status_code == 200:
            h = r.text.strip().split()[0].lower()
            if len(h) == 64 and all(c in "0123456789abcdef" for c in h):
                return h
    except Exception:
        pass
    raise RuntimeError("Hash SHA-256 rilis tidak ditemukan; pembaruan dibatalkan demi keamanan.")


def _download_and_verify_update(expected_sha256: str = "", progress_cb=None) -> str:
    import requests
    expected = _fetch_expected_sha256(expected_sha256)
    url = "https://github.com/asdofficial/aerocast/releases/latest/download/Setup_AeroCast.exe"
    updates_dir = os.path.join(os.environ.get("LOCALAPPDATA", get_app_dir()), "AeroCast", "updates")
    os.makedirs(updates_dir, exist_ok=True)

    tmp_path = ""
    hasher = hashlib.sha256()
    try:
        with tempfile.NamedTemporaryFile(dir=updates_dir, prefix="Setup_AeroCast_", suffix=".exe", delete=False) as tf:
            tmp_path = tf.name
            with requests.get(url, stream=True, timeout=60) as resp:
                resp.raise_for_status()
                total = int(resp.headers.get("content-length", 0))
                downloaded = 0
                for chunk in resp.iter_content(chunk_size=65536):
                    if not chunk:
                        continue
                    tf.write(chunk)
                    hasher.update(chunk)
                    downloaded += len(chunk)
                    if progress_cb and total > 0:
                        progress_cb(downloaded, total)
        actual = hasher.hexdigest().lower()
        if not hmac.compare_digest(actual, expected):
            raise RuntimeError("Verifikasi SHA-256 gagal! Pembaruan dibatalkan.")
        return tmp_path
    except Exception:
        if tmp_path and os.path.exists(tmp_path):
            try:
                os.remove(tmp_path)
            except Exception:
                pass
        raise


@app.get("/api/check-update", dependencies=[Depends(verify_host_request)])
def api_check_update():
    import requests
    base_dir = get_app_dir()
    local_ver = "0.1.7"
    try:
        with open(os.path.join(base_dir, "VERSION.txt"), "r", encoding="utf-8") as f:
            local_ver = f.read().strip().split("|")[0].strip()
    except Exception:
        pass
    try:
        r = requests.get("https://raw.githubusercontent.com/asdofficial/aerocast/main/VERSION.txt", timeout=5)
        r.raise_for_status()
        remote_ver = r.text.strip().split("|")[0].strip()
        remote_t = tuple(map(int, remote_ver.split(".")))
        local_t = tuple(map(int, local_ver.split(".")))
        return {"hasUpdate": remote_t > local_t, "remoteVersion": remote_ver, "localVersion": local_ver}
    except Exception as e:
        return {"hasUpdate": False, "remoteVersion": local_ver, "localVersion": local_ver, "error": str(e)}


@app.post("/api/trigger-update", dependencies=[Depends(verify_host_request)])
async def api_trigger_update():
    import subprocess
    try:
        tmp_exe = await asyncio.to_thread(_download_and_verify_update)
    except Exception as e:
        return JSONResponse(content={"status": "error", "message": str(e)}, status_code=502)

    subprocess.Popen([tmp_exe, "--auto-update", get_app_dir()])

    async def _delayed_exit():
        await asyncio.sleep(0.5)
        os._exit(0)

    asyncio.create_task(_delayed_exit())
    return {"status": "updating"}


@app.get("/logo.png")
def get_logo_png():
    base_dir = get_app_dir()
    p = os.path.join(base_dir, "logo.png")
    if not os.path.exists(p):
        p = os.path.join(getattr(sys, '_MEIPASS', base_dir), "logo.png")
    if os.path.exists(p):
        return FileResponse(p, media_type="image/png")
    return JSONResponse(content={"error": "not found"}, status_code=404)


@app.get("/icon.ico")
@app.get("/favicon.ico")
def get_icon_ico():
    base_dir = get_app_dir()
    p = os.path.join(base_dir, "icon.ico")
    if not os.path.exists(p):
        p = os.path.join(getattr(sys, '_MEIPASS', base_dir), "icon.ico")
    if os.path.exists(p):
        return FileResponse(p, media_type="image/x-icon")
    return JSONResponse(content={"error": "not found"}, status_code=404)


@app.get("/api/endpoints", dependencies=[Depends(verify_host_request)])
def get_endpoints():
    local = f"http://{get_local_ip()}:{PORT}"
    tunnel = _read_tunnel_url() or None
    return {"local": local, "tunnel": tunnel}


@app.get("/")
def get_index():
    base_dir = get_app_dir()
    candidates = [
        os.path.join(base_dir, "web_dist", "index.html"),
        os.path.join(base_dir, "index.html"),
        os.path.join(getattr(sys, '_MEIPASS', base_dir), "index.html"),
    ]
    html_path = next((p for p in candidates if os.path.exists(p)), candidates[-1])
    with open(html_path, "r", encoding="utf-8") as f:
        return HTMLResponse(
            content=f.read(),
            headers={"Cache-Control": "no-store, no-cache, must-revalidate"},
        )


# --------------------------------------------------------------------------- #
# WebSocket – stream
# --------------------------------------------------------------------------- #
@app.websocket("/ws/stream")
async def websocket_stream(websocket: WebSocket):
    if not _verify_ws_origin(websocket):
        await websocket.close(code=4003, reason="Invalid Origin")
        return
    await websocket.accept()
    token = websocket.query_params.get("token", "")
    sess = active_sessions.get(token)
    if not sess:
        await websocket.close(code=4001, reason="Unauthorized")
        return

    sess["sockets"].add(websocket)
    stream_manager.force_frame = True
    stream_manager.active_connections.add(websocket)
    try:
        while True:
            data = await websocket.receive_text()
            if data == "ping":
                await websocket.send_text("pong")
    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        stream_manager.active_connections.discard(websocket)
        sess["sockets"].discard(websocket)


# --------------------------------------------------------------------------- #
# WebSocket – control
# --------------------------------------------------------------------------- #
def _exec_input_cmd(cmd: str, data: dict):
    mon_left = stream_manager.mon_cache["left"]
    mon_top = stream_manager.mon_cache["top"]
    mon_w = stream_manager.mon_cache["width"]
    mon_h = stream_manager.mon_cache["height"]

    if cmd == "mouse_move":
        norm_x = max(0.0, min(1.0, float(data.get("x", 0))))
        norm_y = max(0.0, min(1.0, float(data.get("y", 0))))
        px = int(mon_left + (norm_x * mon_w))
        py = int(mon_top + (norm_y * mon_h))
        try:
            ctypes.windll.user32.SetCursorPos(px, py)
        except Exception:
            pyautogui.moveTo(px, py)
    elif cmd == "mouse_click":
        button = str(data.get("button", "left"))
        if button in ("left", "right", "middle"):
            pyautogui.click(button=button)
    elif cmd == "mouse_down":
        button = str(data.get("button", "left"))
        if button in ("left", "right", "middle"):
            pyautogui.mouseDown(button=button)
    elif cmd == "mouse_up":
        button = str(data.get("button", "left"))
        if button in ("left", "right", "middle"):
            pyautogui.mouseUp(button=button)
    elif cmd == "mouse_scroll":
        delta = max(-1200, min(1200, int(data.get("delta", 0))))
        pyautogui.scroll(delta)
    elif cmd == "key_press":
        handle_key(str(data.get("key", ""))[:32])
    elif cmd == "key_combo":
        raw_mods = data.get("mods", [])
        allowed_mods = {"ctrl", "alt", "shift", "win"}
        mods = [str(m).lower() for m in raw_mods if str(m).lower() in allowed_mods][:4]
        key = str(data.get("key", ""))[:20]
        if mods and key:
            try:
                pyautogui.hotkey(*mods, key)
            except Exception:
                pass
    elif cmd == "type_text":
        text = str(data.get("text", ""))[:2000]
        if text:
            try:
                keyboard_ctrl.type(text)
            except Exception:
                pyautogui.write(text)


@app.websocket("/ws/control")
async def websocket_control(websocket: WebSocket):
    if not _verify_ws_origin(websocket):
        await websocket.close(code=4003, reason="Invalid Origin")
        return
    await websocket.accept()
    real_ip = _get_real_ws_ip(websocket)
    is_tunnel = _is_tunnel_ws(websocket)
    authenticated = False
    session_token = None
    client_id = None
    loop = asyncio.get_running_loop()

    try:
        while True:
            message = await websocket.receive_text()
            data = json.loads(message)
            cmd = data.get("type")

            if not authenticated:
                now = time.time()
                attempts = [t for t in failed_auth_attempts.get(real_ip, []) if now - t < AUTH_WINDOW_SEC]
                failed_auth_attempts[real_ip] = attempts
                if len(attempts) >= MAX_AUTH_ATTEMPTS:
                    await websocket.send_text(json.dumps({
                        "status": "auth_locked",
                        "message": "Terlalu banyak percobaan PIN. Coba lagi 1 menit."
                    }))
                    await websocket.close(code=4003, reason="Too many failed PIN attempts")
                    return

                pin_attempt = str(data.get("pin", ""))
                if cmd == "auth" and ACCESS_PIN and hmac.compare_digest(pin_attempt, ACCESS_PIN):
                    failed_auth_attempts.pop(real_ip, None)
                    authenticated = True
                    session_token = secrets.token_urlsafe(24)
                    client_id = f"{real_ip}#{secrets.token_hex(3)}"
                    route_label = "Cloudflare Tunnel" if is_tunnel else "WiFi LAN"
                    connected_clients[client_id] = {
                        "ip": real_ip,
                        "ssid": "Unknown",
                        "device": "Unknown",
                        "route": route_label,
                    }
                    active_sessions[session_token] = {
                        "client_id": client_id,
                        "ip": real_ip,
                        "sockets": {websocket},
                    }
                    monitors = await loop.run_in_executor(input_executor, stream_manager.get_monitors)
                    await websocket.send_text(json.dumps({
                        "status": "auth_ok",
                        "token": session_token,
                        "tunnel_url": _read_tunnel_url(),
                        "monitors": monitors,
                        "settings": {
                            "fps": stream_manager.fps,
                            "scale": stream_manager.scale,
                            "preset": _scale_to_preset(stream_manager.scale),
                        },
                    }))
                else:
                    attempts.append(now)
                    failed_auth_attempts[real_ip] = attempts
                    if len(attempts) >= MAX_AUTH_ATTEMPTS:
                        await websocket.send_text(json.dumps({
                            "status": "auth_locked",
                            "message": "Terlalu banyak percobaan PIN. Coba lagi 1 menit."
                        }))
                        await websocket.close(code=4003, reason="Too many failed PIN attempts")
                        return
                    await websocket.send_text(json.dumps({"status": "auth_fail"}))
                continue

            if session_token not in active_sessions:
                await websocket.close(code=4001, reason="Session revoked")
                return

            if cmd == "ping":
                await websocket.send_text(json.dumps({"type": "pong", "ts": data.get("ts")}))
                continue

            if cmd == "set_ssid":
                if client_id in connected_clients:
                    connected_clients[client_id]["ssid"] = str(data.get("ssid", "Unknown"))[:64]
                await websocket.send_text(json.dumps({"status": "ssid_updated"}))
                continue

            if cmd == "set_device":
                if client_id in connected_clients:
                    connected_clients[client_id]["device"] = str(data.get("device", "Unknown"))[:80]
                await websocket.send_text(json.dumps({"status": "device_updated"}))
                continue

            if cmd == "set_fps":
                try:
                    stream_manager.fps = max(10, min(60, int(data.get("fps", 30))))
                    await websocket.send_text(json.dumps({
                        "status": "fps_updated",
                        "fps": stream_manager.fps
                    }))
                except Exception:
                    pass
                continue

            if cmd == "set_resolution":
                scale_map = {"low": 0.35, "sd": 0.50, "hd": 0.75, "full": 1.0}
                key = str(data.get("preset", "hd")).lower()
                if key in scale_map:
                    stream_manager.scale = scale_map[key]
                elif "scale" in data:
                    stream_manager.scale = max(0.25, min(1.0, float(data["scale"])))
                stream_manager.force_frame = True
                await websocket.send_text(json.dumps({
                    "status": "resolution_updated",
                    "scale": stream_manager.scale
                }))
                continue

            if cmd == "select_monitor":
                idx = int(data.get("index", 1))
                def _sel_mon():
                    with mss.MSS() as sct:
                        if 0 <= idx < len(sct.monitors):
                            stream_manager.selected_monitor_idx = idx
                            stream_manager._last_dx_frame = None
                            stream_manager._last_sig = None
                            stream_manager.refresh_monitor_cache()
                            stream_manager.force_frame = True
                            return True
                    return False
                if await loop.run_in_executor(input_executor, _sel_mon):
                    await websocket.send_text(json.dumps({"status": "monitor_changed", "index": idx}))
                continue

            if cmd in ("mouse_move", "mouse_click", "mouse_down", "mouse_up", "mouse_scroll", "key_press", "key_combo", "type_text"):
                await loop.run_in_executor(input_executor, _exec_input_cmd, cmd, data)

    except WebSocketDisconnect:
        pass
    except Exception:
        pass
    finally:
        if client_id:
            connected_clients.pop(client_id, None)
        if session_token:
            sess = active_sessions.pop(session_token, None)
            if sess:
                for ws in list(sess.get("sockets", [])):
                    if ws is not websocket:
                        stream_manager.active_connections.discard(ws)
                        try:
                            await ws.close(code=4001, reason="Control session closed")
                        except Exception:
                            pass


# --------------------------------------------------------------------------- #
# WebSocket – audio (WASAPI loopback only)
# --------------------------------------------------------------------------- #
@app.websocket("/ws/audio")
async def websocket_audio(websocket: WebSocket):
    if not _verify_ws_origin(websocket):
        await websocket.close(code=4003, reason="Invalid Origin")
        return
    await websocket.accept()
    token = websocket.query_params.get("token", "")
    sess = active_sessions.get(token)
    if not sess:
        await websocket.close(code=4001, reason="Unauthorized")
        return

    sess["sockets"].add(websocket)
    loop = asyncio.get_running_loop()

    try:
        import sounddevice as sd
        import numpy as np

        dev_info = _find_loopback_device()
        if dev_info is None:
            await websocket.send_text(json.dumps({
                "type": "audio_error",
                "message": "Perangkat audio loopback (Stereo Mix) tidak ditemukan. Aktifkan Stereo Mix di pengaturan Sound Windows."
            }))
            await websocket.close(code=1000, reason="No loopback device")
            return

        loopback_idx, sample_rate, channels = dev_info
        header = json.dumps({
            "type": "audio_init",
            "sample_rate": sample_rate,
            "channels": channels,
        })
        await websocket.send_text(header)

        stream_active = True
        audio_queue: asyncio.Queue = asyncio.Queue(maxsize=8)

        def _enqueue(raw_bytes: bytes):
            if audio_queue.full():
                try:
                    audio_queue.get_nowait()
                except asyncio.QueueEmpty:
                    pass
            try:
                audio_queue.put_nowait(raw_bytes)
            except asyncio.QueueFull:
                pass

        async def _audio_sender():
            while stream_active:
                chunk = await audio_queue.get()
                await websocket.send_bytes(chunk)

        sender_task = asyncio.create_task(_audio_sender())

        def audio_callback(indata, frames, time_info, status):
            if not stream_active:
                return
            pcm = (np.clip(indata, -1.0, 1.0) * 32767).astype(np.int16)
            loop.call_soon_threadsafe(_enqueue, pcm.tobytes())

        try:
            with sd.InputStream(
                device=loopback_idx,
                channels=channels,
                samplerate=sample_rate,
                blocksize=2048,
                dtype='float32',
                callback=audio_callback,
            ):
                while True:
                    try:
                        msg = await asyncio.wait_for(websocket.receive_text(), timeout=30)
                        if msg == "stop":
                            break
                    except asyncio.TimeoutError:
                        pass
        finally:
            stream_active = False
            sender_task.cancel()

    except WebSocketDisconnect:
        pass
    except Exception as e:
        try:
            await websocket.send_text(json.dumps({"type": "audio_error", "message": str(e)}))
        except Exception:
            pass
    finally:
        sess["sockets"].discard(websocket)


# --------------------------------------------------------------------------- #
# Key handler
# --------------------------------------------------------------------------- #
def handle_key(key_name: str):
    special_keys = {
        "enter": Key.enter,
        "backspace": Key.backspace,
        "tab": Key.tab,
        "esc": Key.esc,
        "space": Key.space,
        "up": Key.up,
        "down": Key.down,
        "left": Key.left,
        "right": Key.right,
        "cmd": Key.cmd,
        "win": Key.cmd,
    }
    if key_name in special_keys:
        k = special_keys[key_name]
        keyboard_ctrl.press(k)
        keyboard_ctrl.release(k)
    elif key_name == "copy":
        pyautogui.hotkey('ctrl', 'c')
    elif key_name == "paste":
        pyautogui.hotkey('ctrl', 'v')
    elif key_name == "select_all":
        pyautogui.hotkey('ctrl', 'a')
    elif key_name == "alt_f4":
        pyautogui.hotkey('alt', 'f4')
    elif key_name == "win_d":
        keyboard_ctrl.press(Key.cmd)
        keyboard_ctrl.press('d')
        keyboard_ctrl.release('d')
        keyboard_ctrl.release(Key.cmd)
    elif key_name == "win_key":
        keyboard_ctrl.press(Key.cmd)
        keyboard_ctrl.release(Key.cmd)
    elif key_name == "task_mgr":
        pyautogui.hotkey('ctrl', 'shift', 'esc')
    else:
        try:
            pyautogui.press(key_name)
        except Exception:
            pass


# --------------------------------------------------------------------------- #
# Entry point
# --------------------------------------------------------------------------- #
if __name__ == "__main__":
    local_ip = get_local_ip()
    print("\n" + "="*50)
    print(" [OK] AeroCast Server")
    print(f" Akses Lokal: http://{local_ip}:{PORT}")
    print(f" PIN Sesi   : {ACCESS_PIN}")
    print("="*50)
    uvicorn.run(app, host="0.0.0.0", port=PORT, log_level="warning")
