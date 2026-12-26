# Changelog — AeroCast (ASD Open Source Project)

## [0.2.0] - 2026-12-26

### Security
- Hardened `publish_release.py`: removed all disk token file reads/writes (`github_token.txt`); now reads only from `GITHUB_TOKEN` env var or `gh auth token`. Blocked `*token*` in `.gitignore`.
- Made Cloudflare Tunnel strictly **opt-in** (default LAN-only at startup) with explicit risk warning and optional `cloudflared.exe.sha256` verification.
- Bounded rate-limiter (`failed_auth_attempts`) with LRU cap (max 2,000 IPs + automatic expiry pruning) to prevent OOM DoS, and restricted `CF-Connecting-IP` trust strictly to active Tunnel mode.
- Enforced minimum 6-character PIN on `/api/pin` and immediate revocation of all active client sessions when PIN changes.
- Removed plaintext `remote_pin` storage from browser `localStorage`; migrated `/ws/stream` and `/ws/audio` to first-frame JSON token auth (no `?token=` in URL query strings) and `/api/monitors` to header auth.
- Added strict HTTP security headers (`Content-Security-Policy`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer`) on `/`.
- Computed `HOST_BOOTSTRAP_EXPIRY` on browser fallback launch instead of module import, and switched PowerShell invocations to full system path (`%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe`).
- Added honest plain-HTTP LAN notice and optional local TLS support (`AEROCAST_TLS_CERT` / `AEROCAST_TLS_KEY`).

### UI/UX
- Redesigned Host Console & Remote UI to **ASD Taste Profile**: removed neon cyan/purple glow slop, applied neutral graphite/slate surfaces with light translucent glass, soft shadows, `120–180ms ease-out` micro-interactions, and AeroCast's official **Sky Blue** (`#0EA5E9` / `#0284C7`) accent.
- Added automatic system theme detection (fallback Dark Mode) with quick Dark/Light toggle.
- Replaced floating header with a seamless thin custom titlebar (`38px`) featuring crisp minimize, maximize/restore, and close controls with resizable window support.
- Removed fake latency placeholders (`12 ms`); latency and FPS now display `—` until real WebSocket measurements arrive.
- Displayed session PIN clearly on Host Console startup (with copy button and hide toggle for streamers).
- Added a one-time dismissible touch gesture guide for first-time mobile users.
- Removed emojis as primary icons in the Windows installer.

### Performance & Architecture
- Upgraded Windows audio capture to native WASAPI Loopback via `pyaudiowpatch` (no manual Stereo Mix setup required) with 250 ms client buffer drift clamping.
- Eliminated full-frame `.tobytes()` copies during CRC32 change detection (now samples ~2 KB via strided slicing), bounded `_resize_cache`, added `Cepat`/`Tajam` scale filter toggle, synchronized `mss`/`dxcam` monitor mapping, and migrated FastAPI startup to `lifespan`.
- Removed dead legacy Tkinter `AeroCastGUI` (~450 lines) from `app.py` and split `RemoteDeskView.tsx` into modular components under `src/components/remote/`.
- Unified version resolution from `VERSION.txt`, added `VERSION.txt` to `AeroCast.spec`, disabled UPX to avoid AV false positives, added `build_release.py` with automated test/packaging gates and `SHA256SUMS.txt`.
- Cleaned legacy branding across repo, lockfile, installer, docs, and updated GitHub Actions CI to run TypeScript check, ESLint, Vite build, Python compile, and `pytest`.

## [0.1.7] - 2026-12-17
- Fixed Start Menu and Desktop shortcut icons in `installer/installer.py` (`AeroCast.exe,0`) and OneDrive Desktop detection.

## [0.1.6] - 2026-12-17
- Added DXGI GPU capture (`dxcam`), `simplejpeg` SIMD encoding, 60 FPS support, Android UI improvements, and sleep wake auto-reconnect.
