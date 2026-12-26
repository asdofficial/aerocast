import asyncio
import ctypes
import json
import os
import sys
import threading
import time
import unittest
from pathlib import Path
import requests
import uvicorn
import websockets

ROOT_DIR = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT_DIR))
sys.path.insert(0, str(ROOT_DIR / "installer"))

import server
import installer as ac_installer

PORT = 18772


class AeroCastSecurityAndCoreTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.config = uvicorn.Config(server.app, host="127.0.0.1", port=PORT, log_level="error")
        cls.srv = uvicorn.Server(cls.config)
        cls.thread = threading.Thread(target=cls.srv.run, daemon=True)
        cls.thread.start()
        for _ in range(50):
            try:
                r = requests.get(f"http://127.0.0.1:{PORT}/api/health", timeout=0.5)
                if r.status_code == 200:
                    break
            except Exception:
                time.sleep(0.1)

    @classmethod
    def tearDownClass(cls):
        cls.srv.should_exit = True
        cls.thread.join(timeout=3)

    def test_01_random_pin_and_min_length_policy(self):
        self.assertNotEqual(server.ACCESS_PIN, "1234")
        self.assertGreaterEqual(len(server.ACCESS_PIN), 6)
        self.assertTrue(server.ACCESS_PIN.isdigit())

        # Tolak PIN kurang dari 6 karakter
        r_short = requests.post(
            f"http://127.0.0.1:{PORT}/api/pin",
            headers={"X-Host-Token": server.HOST_SECRET},
            json={"pin": "1234"},
            timeout=2,
        )
        self.assertEqual(r_short.status_code, 400)

    def test_02_dpi_awareness_argtypes(self):
        if os.name == "nt":
            self.assertEqual(ctypes.windll.user32.SetProcessDpiAwarenessContext.argtypes, [ctypes.c_void_p])

    def test_03_monitors_header_auth_and_security_headers(self):
        r_no = requests.get(f"http://127.0.0.1:{PORT}/api/monitors", timeout=2)
        self.assertEqual(r_no.status_code, 401)

        # Query ?token= tidak lagi diterima
        r_q = requests.get(f"http://127.0.0.1:{PORT}/api/monitors?token=invalid", timeout=2)
        self.assertEqual(r_q.status_code, 401)

        # Host auth diterima
        r_host = requests.get(
            f"http://127.0.0.1:{PORT}/api/monitors",
            headers={"X-Host-Token": server.HOST_SECRET},
            timeout=2,
        )
        self.assertEqual(r_host.status_code, 200)
        self.assertIsInstance(r_host.json(), list)

        # Security headers wajib hadir di GET /
        r_idx = requests.get(f"http://127.0.0.1:{PORT}/", timeout=2)
        self.assertEqual(r_idx.status_code, 200)
        self.assertIn("Content-Security-Policy", r_idx.headers)
        self.assertEqual(r_idx.headers.get("X-Content-Type-Options"), "nosniff")
        self.assertEqual(r_idx.headers.get("X-Frame-Options"), "DENY")

    def test_04_host_info_opt_in_tunnel_and_bootstrap(self):
        r_no = requests.get(f"http://127.0.0.1:{PORT}/api/host-info", timeout=2)
        self.assertEqual(r_no.status_code, 403)

        r_hdr = requests.get(
            f"http://127.0.0.1:{PORT}/api/host-info",
            headers={"X-Host-Token": server.HOST_SECRET},
            timeout=2,
        )
        self.assertEqual(r_hdr.status_code, 200)
        info = r_hdr.json()
        self.assertEqual(info.get("version"), "0.2.0")
        # Tunnel wajib opt-in (default OFF saat startup)
        self.assertFalse(info.get("tunnelEnabled"))
        self.assertEqual(info.get("tunnelStatus"), "off")

        code = server.issue_host_bootstrap_code(ttl_sec=30.0)
        sess = requests.Session()
        r_init = sess.get(
            f"http://127.0.0.1:{PORT}/host-init?code={code}",
            allow_redirects=False,
            timeout=2,
        )
        self.assertEqual(r_init.status_code, 302)
        self.assertIn("aerocast_host_session", sess.cookies)

        r_cookie = sess.get(f"http://127.0.0.1:{PORT}/api/host-info", timeout=2)
        self.assertEqual(r_cookie.status_code, 200)

        # Replay of one-time bootstrap code must be rejected
        r_replay = requests.get(
            f"http://127.0.0.1:{PORT}/host-init?code={code}",
            allow_redirects=False,
            timeout=2,
        )
        self.assertEqual(r_replay.status_code, 403)

    def test_05_cswsh_bad_origin_rejected(self):
        async def _run():
            with self.assertRaises(Exception):
                async with websockets.connect(
                    f"ws://127.0.0.1:{PORT}/ws/control",
                    origin="https://evil.example",
                ) as ws:
                    await ws.recv()

        asyncio.run(_run())

    def test_06_rate_limit_lru_and_cf_ip_spoof_blocked(self):
        # 1. Uji batas memori LRU (anti-OOM DoS > 2000 IP)
        server.failed_auth_attempts.clear()
        now = time.time()
        for i in range(2500):
            server._record_auth_failure(f"10.0.{i // 256}.{i % 256}", now)
        self.assertLessEqual(len(server.failed_auth_attempts), server.MAX_RATE_LIMIT_IPS)
        server.failed_auth_attempts.clear()

        # 2. Saat Tunnel OFF, spoofing CF-Connecting-IP tidak boleh mem-bypass lockout
        self.assertFalse(server.tunnel_manager.is_active())

        async def _run():
            for i in range(5):
                async with websockets.connect(
                    f"ws://127.0.0.1:{PORT}/ws/control",
                    additional_headers={"CF-Connecting-IP": f"203.0.113.{i + 1}"},
                ) as ws:
                    await ws.send(json.dumps({"type": "auth", "pin": "000000"}))
                    resp = json.loads(await asyncio.wait_for(ws.recv(), timeout=2.0))
                    if i < 4:
                        self.assertEqual(resp.get("status"), "auth_fail")
                    else:
                        self.assertEqual(resp.get("status"), "auth_locked")

        asyncio.run(_run())
        server.failed_auth_attempts.clear()

    def test_07_first_frame_ws_auth_and_pin_change_revokes_sessions(self):
        server.failed_auth_attempts.clear()
        orig_pin = server.ACCESS_PIN

        async def _run():
            # /ws/stream tanpa first-frame auth valid harus diputus 4001
            async with websockets.connect(f"ws://127.0.0.1:{PORT}/ws/stream") as ws_bad:
                await ws_bad.send(json.dumps({"type": "auth_token", "token": "bad-token"}))
                with self.assertRaises(websockets.exceptions.ConnectionClosed) as ctx:
                    await asyncio.wait_for(ws_bad.recv(), timeout=2.0)
                self.assertEqual(ctx.exception.rcvd.code, 4001)

            # Valid auth -> first-frame stream auth -> terima JPEG -> ganti PIN harus revoke sesi
            async with websockets.connect(f"ws://127.0.0.1:{PORT}/ws/control") as ws_ctrl:
                await ws_ctrl.send(json.dumps({"type": "auth", "pin": orig_pin}))
                auth_resp = json.loads(await asyncio.wait_for(ws_ctrl.recv(), timeout=3.0))
                self.assertEqual(auth_resp.get("status"), "auth_ok")
                self.assertIn("monitors", auth_resp)
                self.assertIn("settings", auth_resp)
                token = auth_resp["token"]

                # Cek /api/monitors via X-Session-Token header
                r_mon = requests.get(
                    f"http://127.0.0.1:{PORT}/api/monitors",
                    headers={"X-Session-Token": token},
                    timeout=2,
                )
                self.assertEqual(r_mon.status_code, 200)

                # Cek set_fps & set_scale_filter
                await ws_ctrl.send(json.dumps({"type": "set_fps", "fps": 60}))
                fps_resp = json.loads(await asyncio.wait_for(ws_ctrl.recv(), timeout=2.0))
                self.assertEqual(fps_resp.get("fps"), 60)
                await ws_ctrl.send(json.dumps({"type": "set_fps", "fps": 30}))
                await asyncio.wait_for(ws_ctrl.recv(), timeout=2.0)

                await ws_ctrl.send(json.dumps({"type": "set_scale_filter", "scaleFilter": "sharp"}))
                flt_resp = json.loads(await asyncio.wait_for(ws_ctrl.recv(), timeout=2.0))
                self.assertEqual(flt_resp.get("scaleFilter"), "sharp")
                await ws_ctrl.send(json.dumps({"type": "set_scale_filter", "scaleFilter": "nearest"}))
                await asyncio.wait_for(ws_ctrl.recv(), timeout=2.0)

                async with websockets.connect(f"ws://127.0.0.1:{PORT}/ws/stream") as ws_stream:
                    await ws_stream.send(json.dumps({"type": "auth_token", "token": token}))
                    frame = await asyncio.wait_for(ws_stream.recv(), timeout=4.0)
                    self.assertTrue(isinstance(frame, (bytes, bytearray)) and frame[:2] == b"\xff\xd8")

                    # Ganti PIN -> wajib revoke semua active_sessions dan memutus socket klien
                    new_pin = "987654" if orig_pin != "987654" else "654321"
                    r_pin = requests.post(
                        f"http://127.0.0.1:{PORT}/api/pin",
                        headers={"X-Host-Token": server.HOST_SECRET},
                        json={"pin": new_pin},
                        timeout=2,
                    )
                    self.assertEqual(r_pin.status_code, 200)
                    self.assertTrue(r_pin.json().get("revoked"))
                    self.assertEqual(len(server.active_sessions), 0)

                    with self.assertRaises(websockets.exceptions.ConnectionClosed):
                        await asyncio.wait_for(ws_ctrl.recv(), timeout=2.0)

        try:
            asyncio.run(_run())
        finally:
            server.ACCESS_PIN = orig_pin

    def test_08_capture_benchmark_and_bounded_resize_cache(self):
        sm = server.stream_manager
        sm.dirty_frame_skip = False
        sm.scale_filter = "nearest"
        sm.force_frame = True
        sm._executor.submit(sm._capture_and_encode, time.perf_counter()).result()

        t0 = time.perf_counter()
        frames = 15
        for _ in range(frames):
            sm.force_frame = True
            b = sm._executor.submit(sm._capture_and_encode, time.perf_counter()).result()
            self.assertIsNotNone(b)
        elapsed = time.perf_counter() - t0
        fps = frames / elapsed
        ms_per_frame = (elapsed / frames) * 1000.0

        # Verifikasi filter "sharp" juga menghasilkan JPEG valid
        sm.scale_filter = "sharp"
        sm.force_frame = True
        b_sharp = sm._executor.submit(sm._capture_and_encode, time.perf_counter()).result()
        self.assertTrue(isinstance(b_sharp, bytes) and b_sharp[:2] == b"\xff\xd8")
        sm.scale_filter = "nearest"
        sm.dirty_frame_skip = True

        # Verifikasi _resize_cache terikat batas ukuran
        self.assertLessEqual(len(sm._resize_cache), server.MAX_RESIZE_CACHE)
        print(f"\n[BENCHMARK] backend={sm.capture_backend}/{sm.encoder_backend} {ms_per_frame:.2f} ms/frame ({fps:.1f} FPS)")
        self.assertGreaterEqual(fps, 45.0 if sm.encoder_backend == "simplejpeg" else 25.0)

    def test_09_installer_and_secret_hygiene(self):
        with self.assertRaises(ValueError):
            ac_installer._validate_target_dir(r"C:\Windows")
        with self.assertRaises(ValueError):
            ac_installer._validate_target_dir(r"C:\\")
        default_real = os.path.realpath(ac_installer.DEFAULT_DIR)
        self.assertEqual(ac_installer._validate_target_dir(default_real), default_real)
        self.assertTrue(os.path.isdir(ac_installer._get_desktop_dir()))
        if os.name == "nt":
            ps_path = ac_installer._get_powershell_exe()
            self.assertTrue(os.path.isabs(ps_path) and ps_path.lower().endswith("powershell.exe"))

        # Pastikan publish_release.py tidak lagi membuka/menulis github_token.txt
        pub_src = (ROOT_DIR / "publish_release.py").read_text(encoding="utf-8")
        self.assertNotIn("TOKEN_FILE", pub_src)
        self.assertNotIn('open(TOKEN_FILE', pub_src)

        # Pastikan tidak ada sisa branding legacy di installer.py
        inst_src = (ROOT_DIR / "installer" / "installer.py").read_text(encoding="utf-8")
        self.assertNotIn("aizztea", inst_src.lower())


if __name__ == "__main__":
    unittest.main()
