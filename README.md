<div align="center">

# AeroCast

Remote screen mirroring and control from any mobile or desktop browser, with no client app required.

Part of **ASD Open Source Project**.

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011-0284c7?style=flat-square)](https://github.com/asdofficial/aerocast)
[![Python](https://img.shields.io/badge/Python-3.10%2B-0ea5e9?style=flat-square)](requirements.txt)
[![License: MIT](https://img.shields.io/badge/License-MIT-64748b?style=flat-square)](LICENSE)

[Panduan Bahasa Indonesia](PANDUAN_PAKAI.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security Policy](SECURITY.md)

</div>

AeroCast turns a Windows PC into a browser-accessible remote desktop host. Scan the QR code or open the link in Safari, Chrome, or any modern browser to view the screen and send mouse, keyboard, and touch input.

## Features

- **LAN-first by default, opt-in Internet Tunnel**: starts on local Wi-Fi only so your desktop is never exposed publicly without explicit consent. Enable **Akses Internet (Tunnel)** from the Host Console whenever you need remote access outside local Wi-Fi.
- **High-FPS GPU capture & SIMD JPEG**: uses `dxcam` (DXGI Desktop Duplication) + `simplejpeg` (`libjpeg-turbo`) with automatic `mss`/`Pillow` fallback, supporting 15 / 30 / 45 / 60 FPS and Fast/Sharp scaling filters.
- **Native WASAPI Audio Loopback**: streams Windows 10/11 system audio directly via `pyaudiowpatch` without requiring Stereo Mix setup (with automatic fallback and client drift clamping).
- **Per-Monitor DPI v2 & Multi-Monitor**: accurate screen capture and pointer mapping across 100%, 125%, and 150% Windows scaling.
- **Session Security**: generates a random 6-digit PIN per session (minimum 6 characters; changing PIN immediately revokes active sessions), bounded LRU rate-limiting, Origin CSWSH checks, first-frame WebSocket token authentication, CSP headers, and SHA-256 verified auto-updates.
- **Compact Pro UI (Dark & Light Mode)**: follows your system theme automatically with a quick toggle and seamless thin custom titlebar.

## Architecture

- **Host Launcher (`app.py`)**: native `pywebview` (WebView2) desktop window with frameless thin titlebar, sleep prevention, and Edge/Chrome `--app` fallback.
- **Streaming Server (`server.py`)**: FastAPI + Uvicorn backend (`lifespan` managed) handling capture, WASAPI loopback audio, input injection, and opt-in Cloudflare Tunnel management.
- **Web Client (`src/`)**: React 19, TypeScript, Vite, and Tailwind CSS v4 bundled into a single-file output (`web_dist/index.html`).
- **Build & Packaging (`build_release.py`, `AeroCast.spec`, `installer/`)**: automated QA gate + clean PyInstaller packaging + `SHA256SUMS.txt`.

## Verification & Code Signing Notice

- **Authenticode status**: `NotSigned` (independent open-source build without a commercial EV code-signing certificate).
- **Integrity verification**: every release publishes `SHA256SUMS.txt` and `Setup_AeroCast.exe.sha256`. The built-in updater enforces mandatory SHA-256 verification before launching any update.

## Quick start

### Option 1: Portable launcher (Windows)

1. Ensure Python 3.10+ is installed on the host PC.
2. Run `Run AeroCast.bat` (installs packages from `requirements.txt` automatically on first run).
3. Scan the QR code on your phone (same Wi-Fi) and enter the **random 6-digit PIN** shown in the Host Console.

### Option 2: Run from source

```powershell
git clone https://github.com/asdofficial/aerocast.git
cd aerocast

# Build the web client
npm install
npm run build

# Install Python dependencies and start the host app
pip install -r requirements.txt
python app.py
```

## Development & Verification Gate

```powershell
# Frontend checks
npm run lint
npx tsc --noEmit
npm run build

# Python syntax & test suite
python -m py_compile app.py server.py publish_release.py installer/installer.py build_release.py
pytest -v
```

Licensed under the [MIT License](LICENSE) — **ASD Open Source Project**.
