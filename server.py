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
import secrets
import socket
import asyncio
import ctypes
from concurrent.futures import ThreadPoolExecutor
from typing import Set

import mss
from PIL import Image
import pyautogui
from pynput.keyboard import Controller as KeyboardController, Key
import uvicorn
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, Request, HTTPException, Depends
from fastapi.responses import HTMLResponse, JSONResponse, FileResponse

# --------------------------------------------------------------------------- #
# Helper direktori aplikasi (kompatibel script biasa dan PyInstaller .exe)
# --------------------------------------------------------------------------- #
def get_app_dir():
    if getattr(sys, 'frozen', False):
        return os.path.dirname(sys.executable)
    return os.path.dirname(os.path.abspath(__file__))

# --------------------------------------------------------------------------- #
# DPI Awareness – Wajib diaktifkan agar Windows tidak memotong (crop) layar
# saat display scaling diatur ke 125%, 150%, dsb.
# --------------------------------------------------------------------------- #
def init_dpi_awareness():
    if os.name == 'nt':
        try:
            # Per-Monitor v2 (Windows 10 1607+)
            ctypes.windll.user32.SetProcessDpiAwarenessContext(-4)
        except Exception:
            try:
                # Per-Monitor (Windows 8.1+)
                ctypes.windll.shcore.SetProcessDpiAwareness(2)
            except Exception:
                try:
                    # System DPI Aware (Windows Vista+)
                    ctypes.windll.user32.SetProcessDPIAware()
                except Exception:
                    pass

init_dpi_awareness()

# PyAutoGUI config
pyautogui.FAILSAFE = False
pyautogui.PAUSE = 0.001

keyboard_ctrl = KeyboardController()
ACCESS_PIN = "1234"
PORT = 8765
HOST_SECRET = os.environ.get("AEROCAST_HOST_TOKEN") or os.environ.get("MONITORING_HOST_TOKEN") or secrets.token_urlsafe(24)

app = FastAPI()


def verify_host_request(request: Request):
    """Ensure administrative endpoints are only callable by the local Host UI."""
    client_host = request.client.host if request.client else ""
    if client_host not in ("127.0.0.1", "::1"):
        raise HTTPException(status_code=403, detail="Host access only")
    if request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for"):
        raise HTTPException(status_code=403, detail="Tunnel access forbidden for host API")
    token = request.headers.get("x-host-token", "")
    if not token or not hmac.compare_digest(token, HOST_SECRET):
        raise HTTPException(status_code=403, detail="Invalid host token")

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
# Client & Session tracking (with PIN rate-limiting)
# --------------------------------------------------------------------------- #
connected_clients: dict = {}
active_sessions: dict = {}  # session_token -> {"client_id", "ip", "device", "ssid", "route", "sockets": set}
failed_auth_attempts: dict = {}  # real_ip -> list[float]
MAX_AUTH_ATTEMPTS = 5
AUTH_WINDOW_SEC = 60.0


def _get_real_ws_ip(websocket: WebSocket) -> str:
    cf_ip = websocket.headers.get("cf-connecting-ip")
    if cf_ip:
        return cf_ip.strip()
    xff = websocket.headers.get("x-forwarded-for")
    if xff:
        return xff.split(",")[0].strip()
    return websocket.client.host if websocket.client else "unknown"


# --------------------------------------------------------------------------- #
# Screen streaming
# --------------------------------------------------------------------------- #
class StreamManager:
    def __init__(self):
        self.active_connections: Set[WebSocket] = set()
        self._sending: Set[WebSocket] = set()
        self.running = False
        self.sct = None
        self.fps = 25
        self.quality = 55
        self.scale = 0.75
        self.selected_monitor_idx = 1
        self.mon_cache = {"left": 0, "top": 0, "width": 1920, "height": 1080}
        self._executor = ThreadPoolExecutor(max_workers=1)
        self._last_sig = None
        self._last_frame_ts = 0.0
        self.force_frame = True
        self.refresh_monitor_cache()

    def refresh_monitor_cache(self):
        try:
            with mss.mss() as sct:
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
        with mss.mss() as sct:
            monitors_info = []
            for idx, m in enumerate(sct.monitors):
                if idx == 0:
                    monitors_info.append({"index": 0, "name": "Semua Layar (Gabungan)", "w": m["width"], "h": m["height"]})
                else:
                    monitors_info.append({"index": idx, "name": f"Layar {idx}", "w": m["width"], "h": m["height"]})
            return monitors_info

    def _capture_and_encode(self, now: float):
        if self.sct is None:
            self.sct = mss.mss()
        if self.selected_monitor_idx >= len(self.sct.monitors):
            self.selected_monitor_idx = 1
            self.refresh_monitor_cache()
        monitor = self.sct.monitors[self.selected_monitor_idx]
        sct_img = self.sct.grab(monitor)

        sig = (
            monitor["width"],
            monitor["height"],
            self.scale,
            self.quality,
            self.selected_monitor_idx,
            zlib.crc32(sct_img.bgra),
        )
        if not self.force_frame and sig == self._last_sig and (now - self._last_frame_ts) < 1.5:
            return None

        img = Image.frombytes("RGB", sct_img.size, sct_img.bgra, "raw", "BGRX")
        orig_w = monitor["width"]
        orig_h = monitor["height"]
        if self.scale != 1.0:
            target_w = max(1, int(orig_w * self.scale))
            target_h = max(1, int(orig_h * self.scale))
            img = img.resize((target_w, target_h), Image.Resampling.BILINEAR)

        buffer = io.BytesIO()
        img.save(buffer, format="JPEG", quality=self.quality, subsampling=2, optimize=False)
        self._last_sig = sig
        self._last_frame_ts = now
        self.force_frame = False
        return buffer.getvalue()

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
            sleep_time = max(0.005, (1.0 / self.fps) - elapsed)
            await asyncio.sleep(sleep_time)


stream_manager = StreamManager()


# --------------------------------------------------------------------------- #
# Audio capture (WASAPI loopback)
# --------------------------------------------------------------------------- #
AUDIO_SAMPLE_RATE = 44100
AUDIO_CHANNELS = 2
AUDIO_CHUNK = 2048


def _find_loopback_device():
    """Return the index of a WASAPI loopback/stereo-mix input device, or None."""
    try:
        import sounddevice as sd
        for i, d in enumerate(sd.query_devices()):
            name = d.get('name', '').lower()
            if d.get('max_input_channels', 0) > 0:
                if any(k in name for k in ('stereo mix', 'loopback', 'what u hear', 'wave out mix', 'mixagem')):
                    return i
        # Fallback: try default input
        return None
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
def get_monitors_list():
    return stream_manager.get_monitors()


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
    return {"status": "ok", "scale": stream_manager.scale, "fps": stream_manager.fps, "quality": stream_manager.quality}


@app.post("/api/pin", dependencies=[Depends(verify_host_request)])
def update_pin(payload: dict):
    global ACCESS_PIN
    new_pin = str(payload.get("pin", "")).strip()
    if len(new_pin) >= 4:
        ACCESS_PIN = new_pin
        return {"status": "ok", "pin": ACCESS_PIN}
    return JSONResponse(content={"status": "error", "message": "PIN minimal 4 karakter"}, status_code=400)


@app.get("/api/host-info", dependencies=[Depends(verify_host_request)])
def get_host_info():
    base_dir = get_app_dir()
    tunnel = _read_tunnel_url()

    ver, build_date = "0.1.1", "-"
    try:
        with open(os.path.join(base_dir, "VERSION.txt"), "r", encoding="utf-8") as f:
            parts = f.read().strip().split("|", 1)
            ver = parts[0].strip() or ver
            if len(parts) > 1:
                build_date = parts[1].strip()
    except Exception:
        pass

    preset = "sd"
    if stream_manager.scale <= 0.4:
        preset = "low"
    elif stream_manager.scale <= 0.6:
        preset = "hd"
    elif stream_manager.scale >= 0.95:
        preset = "full"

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


@app.get("/api/check-update", dependencies=[Depends(verify_host_request)])
def api_check_update():
    import requests
    base_dir = get_app_dir()
    local_ver = "0.1.1"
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
def api_trigger_update():
    import tempfile, subprocess, threading, requests
    url = "https://github.com/asdofficial/aerocast/releases/latest/download/Setup_AeroCast.exe"
    def _do():
        try:
            tmp_exe = os.path.join(tempfile.gettempdir(), "Setup_AeroCast.exe")
            with requests.get(url, stream=True, timeout=60) as resp:
                resp.raise_for_status()
                with open(tmp_exe, "wb") as f:
                    for chunk in resp.iter_content(chunk_size=65536):
                        if chunk:
                            f.write(chunk)
            subprocess.Popen([tmp_exe, "--auto-update", get_app_dir()])
            time.sleep(0.5)
            os._exit(0)
        except Exception:
            pass
    threading.Thread(target=_do, daemon=True).start()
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
        return HTMLResponse(content=f.read())


# --------------------------------------------------------------------------- #
# WebSocket – stream
# --------------------------------------------------------------------------- #
@app.websocket("/ws/stream")
async def websocket_stream(websocket: WebSocket):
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
@app.websocket("/ws/control")
async def websocket_control(websocket: WebSocket):
    await websocket.accept()
    real_ip = _get_real_ws_ip(websocket)
    is_tunnel = bool(websocket.headers.get("cf-connecting-ip"))
    authenticated = False
    session_token = None
    client_id = None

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
                    await websocket.send_text(json.dumps({
                        "status": "auth_ok",
                        "token": session_token,
                        "tunnel_url": _read_tunnel_url(),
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

            # ----- Info update -----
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

            # ----- Resolution / stream settings -----
            if cmd == "set_resolution":
                scale_map = {
                    "hd": 0.50,
                    "sd": 0.75,
                    "full": 1.0,
                    "low": 0.35,
                }
                key = str(data.get("preset", "sd")).lower()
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

            # ----- Monitor selection -----
            if cmd == "select_monitor":
                idx = int(data.get("index", 1))
                with mss.mss() as sct:
                    if 0 <= idx < len(sct.monitors):
                        stream_manager.selected_monitor_idx = idx
                        stream_manager.refresh_monitor_cache()
                        stream_manager.force_frame = True
                        await websocket.send_text(json.dumps({"status": "monitor_changed", "index": idx}))
                continue

            # ----- Mouse / keyboard (cached monitor bounds) -----
            mon_left = stream_manager.mon_cache["left"]
            mon_top = stream_manager.mon_cache["top"]
            mon_w = stream_manager.mon_cache["width"]
            mon_h = stream_manager.mon_cache["height"]

            if cmd == "mouse_move":
                norm_x = max(0.0, min(1.0, float(data.get("x", 0))))
                norm_y = max(0.0, min(1.0, float(data.get("y", 0))))
                px = int(mon_left + (norm_x * mon_w))
                py = int(mon_top  + (norm_y * mon_h))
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
# WebSocket – audio (WASAPI loopback)
# --------------------------------------------------------------------------- #
@app.websocket("/ws/audio")
async def websocket_audio(websocket: WebSocket):
    await websocket.accept()
    token = websocket.query_params.get("token", "")
    sess = active_sessions.get(token)
    if not sess:
        await websocket.close(code=4001, reason="Unauthorized")
        return

    sess["sockets"].add(websocket)
    loop = asyncio.get_event_loop()

    try:
        import sounddevice as sd
        import numpy as np

        loopback_idx = _find_loopback_device()

        # Send a header so the browser knows the sample rate and channels
        header = json.dumps({
            "type": "audio_init",
            "sample_rate": AUDIO_SAMPLE_RATE,
            "channels": AUDIO_CHANNELS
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
                channels=AUDIO_CHANNELS,
                samplerate=AUDIO_SAMPLE_RATE,
                blocksize=AUDIO_CHUNK,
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
    print(f" Default PIN: {ACCESS_PIN}")
    print("="*50)
    uvicorn.run(app, host="0.0.0.0", port=PORT, log_level="warning")
