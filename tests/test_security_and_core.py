import asyncio
import ctypes
import json
import os
import sys
import threading
import time
import unittest
import requests
import uvicorn
import websockets

ROOT_DIR = r"C:\Users\diori\Downloads\Coding\AeroCast"
sys.path.insert(0, ROOT_DIR)
sys.path.insert(0, os.path.join(ROOT_DIR, "installer"))

import server
import installer as ac_installer

PORT = 18770


class AeroCastSecurityAndCoreTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.config = uvicorn.Config(server.app, host="127.0.0.1", port=PORT, log_level="error")
        cls.srv = uvicorn.Server(cls.config)
        cls.thread = threading.Thread(target=cls.srv.run, daemon=True)
        cls.thread.start()
        for _ in range(40):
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

    def test_01_random_pin_not_1234(self):
        self.assertNotEqual(server.ACCESS_PIN, "1234")
        self.assertEqual(len(server.ACCESS_PIN), 6)
        self.assertTrue(server.ACCESS_PIN.isdigit())

    def test_02_dpi_awareness_argtypes(self):
        if os.name == "nt":
            self.assertEqual(ctypes.windll.user32.SetProcessDpiAwarenessContext.argtypes, [ctypes.c_void_p])

    def test_03_monitors_requires_auth(self):
        r = requests.get(f"http://127.0.0.1:{PORT}/api/monitors", timeout=2)
        self.assertEqual(r.status_code, 401)

    def test_04_host_info_and_cookie_bootstrap(self):
        r_no = requests.get(f"http://127.0.0.1:{PORT}/api/host-info", timeout=2)
        self.assertEqual(r_no.status_code, 403)

        r_hdr = requests.get(
            f"http://127.0.0.1:{PORT}/api/host-info",
            headers={"X-Host-Token": server.HOST_SECRET},
            timeout=2,
        )
        self.assertEqual(r_hdr.status_code, 200)
        self.assertEqual(r_hdr.json().get("version"), "0.1.7")

        sess = requests.Session()
        r_init = sess.get(
            f"http://127.0.0.1:{PORT}/host-init?code={server.HOST_BOOTSTRAP_CODE}",
            allow_redirects=False,
            timeout=2,
        )
        self.assertEqual(r_init.status_code, 302)
        self.assertIn("aerocast_host_session", sess.cookies)

        r_cookie = sess.get(f"http://127.0.0.1:{PORT}/api/host-info", timeout=2)
        self.assertEqual(r_cookie.status_code, 200)

        # Replay of one-time bootstrap code must be rejected
        r_replay = requests.get(
            f"http://127.0.0.1:{PORT}/host-init?code={server.HOST_BOOTSTRAP_CODE}",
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

    def test_06_rate_limit_and_stream_delivery(self):
        async def _run():
            # Trigger 5 failed PIN attempts -> 4003 lockout
            async with websockets.connect(f"ws://127.0.0.1:{PORT}/ws/control") as ws:
                for i in range(5):
                    await ws.send(json.dumps({"type": "auth", "pin": "000000"}))
                    resp = json.loads(await asyncio.wait_for(ws.recv(), timeout=2.0))
                    if i < 4:
                        self.assertEqual(resp.get("status"), "auth_fail")
                    else:
                        self.assertEqual(resp.get("status"), "auth_locked")

            # Clear rate-limit for 127.0.0.1 and test valid auth + stream
            server.failed_auth_attempts.clear()
            async with websockets.connect(f"ws://127.0.0.1:{PORT}/ws/control") as ws_ctrl:
                await ws_ctrl.send(json.dumps({"type": "auth", "pin": server.ACCESS_PIN}))
                auth_resp = json.loads(await asyncio.wait_for(ws_ctrl.recv(), timeout=3.0))
                self.assertEqual(auth_resp.get("status"), "auth_ok")
                self.assertIn("monitors", auth_resp)
                self.assertIn("settings", auth_resp)
                token = auth_resp["token"]

                await ws_ctrl.send(json.dumps({"type": "set_fps", "fps": 60}))
                fps_resp = json.loads(await asyncio.wait_for(ws_ctrl.recv(), timeout=2.0))
                self.assertEqual(fps_resp.get("status"), "fps_updated")
                self.assertEqual(fps_resp.get("fps"), 60)
                self.assertEqual(server.stream_manager.fps, 60)
                await ws_ctrl.send(json.dumps({"type": "set_fps", "fps": 30}))
                await asyncio.wait_for(ws_ctrl.recv(), timeout=2.0)

                async with websockets.connect(f"ws://127.0.0.1:{PORT}/ws/stream?token={token}") as ws_stream:
                    frame = await asyncio.wait_for(ws_stream.recv(), timeout=4.0)
                    self.assertTrue(isinstance(frame, (bytes, bytearray)) and frame[:2] == b"\xff\xd8")

        asyncio.run(_run())

    def test_07_capture_benchmark_25plus_fps(self):
        sm = server.stream_manager
        sm.dirty_frame_skip = False
        # Warmup on executor thread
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
        sm.dirty_frame_skip = True
        print(f"\n[BENCHMARK] backend={sm.capture_backend}/{sm.encoder_backend} {ms_per_frame:.2f} ms/frame ({fps:.1f} FPS)")
        self.assertGreaterEqual(fps, 45.0 if sm.encoder_backend == "simplejpeg" else 25.0)

    def test_08_installer_target_dir_validation(self):
        with self.assertRaises(ValueError):
            ac_installer._validate_target_dir(r"C:\Windows")
        with self.assertRaises(ValueError):
            ac_installer._validate_target_dir(r"C:\\")
        default_real = os.path.realpath(ac_installer.DEFAULT_DIR)
        self.assertEqual(ac_installer._validate_target_dir(default_real), default_real)
        self.assertTrue(os.path.isdir(ac_installer._get_desktop_dir()))
        icon_p = ac_installer._resolve_icon_path(os.path.join(ROOT_DIR, "dist", "AeroCast"))
        self.assertTrue(icon_p.endswith("icon.ico") and os.path.exists(icon_p))


if __name__ == "__main__":
    unittest.main()
