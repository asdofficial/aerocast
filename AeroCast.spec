# -*- mode: python ; coding: utf-8 -*-
from PyInstaller.utils.hooks import collect_all

datas = [
    ('web_dist/index.html', '.'),
    ('icon.ico', '.'),
    ('logo.png', '.'),
    ('VERSION.txt', '.'),
]
binaries = []
hiddenimports = []

for _pkg in (
    'uvicorn',
    'fastapi',
    'sounddevice',
    'pyaudiowpatch',
    'mss',
    'pynput',
    'webview',
    'clr_loader',
    'pythonnet',
    'dxcam',
    'comtypes',
    'simplejpeg',
):
    tmp_ret = collect_all(_pkg)
    datas += tmp_ret[0]
    binaries += tmp_ret[1]
    hiddenimports += tmp_ret[2]


a = Analysis(
    ['app.py'],
    pathex=[],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=[
        'cv2', 'jedi', 'IPython', 'matplotlib', 'scipy', 'pandas', 'pytest',
        'docutils', 'sphinx', 'torch', 'tensorflow', 'sklearn', 'PyQt5',
        'PyQt6', 'PySide6', 'wx', 'notebook', 'jupyter',
    ],
    noarchive=False,
    optimize=0,
)
pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name='AeroCast',
    debug=False,
    bootloader_ignore_signals=False,
    strip=False,
    upx=False,
    console=False,
    disable_windowed_traceback=False,
    argv_emulation=False,
    target_arch=None,
    codesign_identity=None,
    entitlements_file=None,
    icon=['icon.ico'],
)
coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    upx_exclude=[],
    name='AeroCast',
)
