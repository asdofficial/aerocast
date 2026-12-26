"""
Reproducible Build & Verification Gate — AeroCast (ASD Open Source Project).
1. Menjalankan gate lint, typecheck, build frontend, py_compile, dan pytest.
2. Membersihkan file runtime kotor (tunnel.json, tunnel.log, *.log) di dist/AeroCast.
3. Mem-build AeroCast.exe dan Setup_AeroCast.exe (UPX nonaktif untuk hindari false-positive AV).
4. Memverifikasi VERSION.txt ter-bundle, tidak ada tunnel.json/tunnel.log/cv2 di paket,
   serta menghasilkan SHA256SUMS.txt dan Setup_AeroCast.exe.sha256.
"""
import os
import sys
import shutil
import hashlib
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent
DIST_APP = ROOT / "dist" / "AeroCast"
INSTALLER_DIR = ROOT / "installer"
SETUP_EXE = INSTALLER_DIR / "Setup_AeroCast.exe"
SHA_SUMS = ROOT / "SHA256SUMS.txt"


def run_step(cmd, cwd=ROOT, label=""):
    print(f"\n[STEP] {label or cmd}")
    res = subprocess.run(cmd, cwd=str(cwd), shell=isinstance(cmd, str))
    if res.returncode != 0:
        raise RuntimeError(f"Langkah gagal ({res.returncode}): {label or cmd}")


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest().lower()


def clean_runtime_junk(target: Path):
    if not target.exists():
        return
    junk_names = {"tunnel.json", "tunnel.json.tmp", "tunnel.log", "app_error.log", "server_error.log"}
    for p in target.rglob("*"):
        if p.is_file() and (p.name in junk_names or p.suffix == ".log"):
            p.unlink(missing_ok=True)


def main():
    dry_run = "--skip-pyinstaller" in sys.argv

    # 1. Automated QA/QC gate
    run_step("npm run lint", label="ESLint")
    run_step("npx tsc --noEmit", label="TypeScript strict check")
    run_step("npm run build", label="Vite single-file build")
    run_step(
        [sys.executable, "-m", "py_compile", "app.py", "server.py", "publish_release.py", "installer/installer.py", "build_release.py"],
        label="Python syntax check",
    )
    run_step([sys.executable, "-m", "pytest", "-v"], label="Pytest suite")

    if not dry_run:
        # 2. Clean old dist & rebuild AeroCast.exe
        clean_runtime_junk(DIST_APP)
        run_step([sys.executable, "-m", "PyInstaller", "AeroCast.spec", "--noconfirm"], label="Build AeroCast.exe")
        clean_runtime_junk(DIST_APP)

        # Verify bundle cleanliness BEFORE building Setup_AeroCast.exe
        bundled_ver = DIST_APP / "_internal" / "VERSION.txt"
        if not bundled_ver.exists():
            raise RuntimeError("VERSION.txt tidak ditemukan di dist/AeroCast/_internal/")
        if (DIST_APP / "_internal" / "cv2").exists():
            raise RuntimeError("Bloat cv2 terdeteksi di dist/AeroCast/_internal/")
        for bad in ("tunnel.json", "tunnel.log"):
            if (DIST_APP / bad).exists():
                raise RuntimeError(f"File runtime kotor ditemukan di dist/AeroCast/: {bad}")

        # 3. Build Setup_AeroCast.exe
        run_step(
            [sys.executable, "-m", "PyInstaller", "Setup_AeroCast.spec", "--noconfirm"],
            cwd=INSTALLER_DIR,
            label="Build Setup_AeroCast.exe",
        )
        shutil.copy2(INSTALLER_DIR / "dist" / "Setup_AeroCast.exe", SETUP_EXE)

        # 4. Generate SHA256SUMS.txt & Setup_AeroCast.exe.sha256
        setup_sha = sha256_file(SETUP_EXE)
        app_sha = sha256_file(DIST_APP / "AeroCast.exe")
        (INSTALLER_DIR / "Setup_AeroCast.exe.sha256").write_text(
            f"{setup_sha}  Setup_AeroCast.exe\n", encoding="utf-8", newline="\n"
        )
        SHA_SUMS.write_text(
            f"# AeroCast Release Checksums (Authenticode: NotSigned)\n"
            f"{setup_sha}  Setup_AeroCast.exe\n"
            f"{app_sha}  AeroCast.exe\n",
            encoding="utf-8",
            newline="\n",
        )
        size_mb = SETUP_EXE.stat().st_size / (1024 * 1024)
        print(f"\n[OK] Build & verifikasi selesai! Setup_AeroCast.exe = {size_mb:.2f} MB")
        print(f"[OK] SHA256SUMS.txt diperbarui (Authenticode: NotSigned).")


if __name__ == "__main__":
    main()
