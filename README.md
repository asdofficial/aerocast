<div align="center">

# AeroCast

Remote screen mirroring and control from any mobile or desktop browser, with no client app required.

[![Platform](https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011-2563eb?style=flat-square)](https://github.com/asdofficial/aerocast)
[![Python](https://img.shields.io/badge/Python-3.10%2B-3776ab?style=flat-square)](requirements.txt)
[![License: MIT](https://img.shields.io/badge/License-MIT-71717a?style=flat-square)](LICENSE)

[Indonesian Guide](PANDUAN_PAKAI.md) · [Contributing](CONTRIBUTING.md) · [Security Policy](SECURITY.md)

</div>

AeroCast turns a Windows PC into a browser-accessible remote desktop host. You scan a QR code or open the generated link in Safari, Chrome, or another modern browser to view the screen and send mouse, keyboard, and touch input.

## Features

- Smart connection routing: generates a single link and QR code that works on local Wi-Fi or over an external tunnel when you are away from the local network.
- DPI-aware full-frame capture: handles Windows display scaling (100%, 125%, 150%) without cropping edges.
- Anti-sleep host mode: keeps the Windows display and system awake while a session is active via `SetThreadExecutionState`.
- Audio streaming: supports WASAPI loopback audio streaming directly to the client browser.
- Multi-monitor and touch input: switch between individual monitors or combined views, with pinch-to-zoom and virtual pointer controls.
- PIN protection: requires a PIN on connection (defaults to `1234`, configurable in the host window).

## Architecture

- Host application (`app.py`): Tkinter desktop UI for starting the server, managing the PIN, and displaying the connection QR code.
- Streaming server (`server.py`): FastAPI and Uvicorn backend handling WebSocket frame/audio streaming and input injection (`mss`, `Pillow`, `pyautogui`, `pynput`, `sounddevice`).
- Web client (`src/`): React, TypeScript, Vite, and Tailwind CSS interface bundled into a single-file build (`vite-plugin-singlefile`).
- Packaging (`AeroCast.spec`, `installer/`): PyInstaller build configuration and Windows installer scripts.

## Quick start

### Option 1: Portable launcher (Windows)

1. Ensure Python 3.10 or newer is installed on the host PC.
2. Run `Run AeroCast.bat`. Missing Python packages from `requirements.txt` are installed automatically on first run.
3. Scan the QR code from your phone or open the displayed URL in a browser, then enter the PIN (`1234` by default).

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

## Development

```powershell
# Frontend dev server, typecheck, and lint
npm run dev
npm run lint
npm run build

# Quick Python syntax check
python -m py_compile app.py server.py installer/installer.py
```

See [PANDUAN_PAKAI.md](PANDUAN_PAKAI.md) for the Indonesian usage guide, [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines, and [SECURITY.md](SECURITY.md) for security notes. Licensed under the [MIT License](LICENSE).
