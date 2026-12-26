@echo off
cd /d "%~dp0"

:: 1. Deteksi executable Python
set "PY_EXE="
set "PYW_EXE="

where python.exe >nul 2>&1
if %errorlevel% equ 0 (
    set "PY_EXE=python"
)

if not defined PY_EXE (
    where py.exe >nul 2>&1
    if %errorlevel% equ 0 (
        set "PY_EXE=py"
    )
)

if not defined PY_EXE (
    for /d %%d in ("%LOCALAPPDATA%\Programs\Python\Python*") do (
        if exist "%%d\python.exe" set "PY_EXE=%%d\python.exe"
    )
)

if not defined PY_EXE (
    for /d %%d in ("%ProgramFiles%\Python*") do (
        if exist "%%d\python.exe" set "PY_EXE=%%d\python.exe"
    )
)

if not defined PY_EXE (
    echo ==========================================================
    echo  ERROR: Python belum terinstall di komputer ini.
    echo  Silakan download dan install Python dari https://python.org
    echo  Pastikan centang opsi Add Python to PATH saat menginstall.
    echo ==========================================================
    pause
    exit /b 1
)

:: Tentukan pythonw (tanpa console window)
if exist "%PY_EXE%" (
    for %%F in ("%PY_EXE%") do (
        if exist "%%~dpFpythonw.exe" set "PYW_EXE=%%~dpFpythonw.exe"
    )
)
if not defined PYW_EXE (
    where pythonw.exe >nul 2>&1
    if %errorlevel% equ 0 set "PYW_EXE=pythonw"
)
if not defined PYW_EXE (
    set "PYW_EXE=%PY_EXE%"
)

:: 2. Cek apakah modul sudah terinstall di PC ini
"%PY_EXE%" -c "import fastapi, uvicorn, mss, PIL, pyautogui, pynput, sounddevice, pyaudiowpatch, numpy, qrcode, requests, webview, dxcam, simplejpeg" >nul 2>&1
if %errorlevel% neq 0 (
    echo ============================================================
    echo  Mempersiapkan library AeroCast untuk komputer ini...
    echo  Mohon tunggu sebentar...
    echo ============================================================
    "%PY_EXE%" -m pip install -r requirements.txt
    if %errorlevel% neq 0 (
        echo [ERROR] Gagal menginstall library. Cek koneksi internet Anda.
        pause
        exit /b 1
    )
)

:: 3. Jalankan aplikasi AeroCast
start "" "%PYW_EXE%" "app.py"
exit
