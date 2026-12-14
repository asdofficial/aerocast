# Contributing to AeroCast

Thanks for taking the time to contribute to AeroCast.

## Prerequisites

- Windows 10 or Windows 11 (for host screen capture, WASAPI loopback, and input control)
- Python 3.10+
- Node.js 20+ and npm

## Local setup

```powershell
npm install
npm run build
pip install -r requirements.txt
python app.py
```

For frontend-only UI work:

```powershell
npm run dev
```

## Checks before opening a PR

```powershell
npm run lint
npm run build
python -m py_compile app.py server.py installer/installer.py
```

## Guidelines

- Keep changes focused on one fix or feature per pull request.
- Test screen scaling (100%, 125%, 150%) and touch/mouse input if modifying `server.py` or `RemoteDeskView.tsx`.
- Do not commit local build artifacts (`dist/`, `build/`, `.venv/`).
