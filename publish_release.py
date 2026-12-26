"""
Script Auto-Publish ke GitHub (asdofficial/aerocast) — ASD Open Source Project.
Otomatis upload VERSION.txt ke branch main + Setup_AeroCast.exe & SHA256SUMS.txt ke GitHub Releases.

Aturan Keamanan Token:
- Script ini TIDAK PERNAH membaca atau menulis token ke file disk (seperti github_token.txt).
- Token hanya dibaca dari environment variable `GITHUB_TOKEN` atau CLI `gh auth token`.
"""
import os
import sys
import base64
import hashlib
import subprocess
import requests

REPO = "asdofficial/aerocast"
BRANCH = "main"
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
VERSION_FILE = os.path.join(BASE_DIR, "VERSION.txt")
INSTALLER_FILE = os.path.join(BASE_DIR, "installer", "Setup_AeroCast.exe")
SHA256SUMS_FILE = os.path.join(BASE_DIR, "SHA256SUMS.txt")


def get_token() -> str:
    """Ambil GitHub token hanya dari env GITHUB_TOKEN atau `gh auth token` (tanpa file disk)."""
    env_tok = os.environ.get("GITHUB_TOKEN", "").strip()
    if env_tok:
        return env_tok
    try:
        out = subprocess.check_output(
            ["gh", "auth", "token"], text=True, stderr=subprocess.DEVNULL
        ).strip()
        if out:
            return out
    except Exception:
        pass
    print(
        "[ERROR] GitHub token tidak ditemukan.\n"
        "Set environment variable GITHUB_TOKEN atau login lewat `gh auth login`.\n"
        "(Script ini menolak menyimpan/membaca token plaintext dari disk demi keamanan.)"
    )
    sys.exit(1)


def compute_sha256(path: str) -> str:
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest().lower()


def update_version_file(headers: dict, exe_sha256: str) -> str:
    with open(VERSION_FILE, "r", encoding="utf-8") as f:
        raw = f.read().strip().lstrip("\ufeff")
    parts = raw.split("|")
    ver = parts[0].strip()
    date_part = parts[1].strip() if len(parts) > 1 else ""
    content = f"{ver}|{date_part}|{exe_sha256}"

    api_url = f"https://api.github.com/repos/{REPO}/contents/VERSION.txt"
    r = requests.get(api_url, headers=headers, params={"ref": BRANCH}, timeout=15)
    sha = r.json().get("sha") if r.status_code == 200 else None

    payload = {
        "message": f"Release AeroCast v{ver}",
        "content": base64.b64encode(content.encode("utf-8")).decode("ascii"),
        "branch": BRANCH,
    }
    if sha:
        payload["sha"] = sha

    put_r = requests.put(api_url, headers=headers, json=payload, timeout=15)
    put_r.raise_for_status()
    print(f"[OK] VERSION.txt ({ver}) berhasil di-update di GitHub ({BRANCH}).")
    return ver


def create_and_upload_release(headers: dict, ver: str):
    tag = f"v{ver}"
    rel_api = f"https://api.github.com/repos/{REPO}/releases"

    sha_file = INSTALLER_FILE + ".sha256"
    upload_paths = [INSTALLER_FILE, sha_file]
    if os.path.exists(SHA256SUMS_FILE):
        upload_paths.append(SHA256SUMS_FILE)
    asset_names = {os.path.basename(p) for p in upload_paths}

    r_tag = requests.get(f"{rel_api}/tags/{tag}", headers=headers, timeout=15)
    if r_tag.status_code == 200:
        release = r_tag.json()
        print(f"[INFO] Release {tag} sudah ada, memperbarui asset...")
        for asset in release.get("assets", []):
            if asset.get("name") in asset_names:
                requests.delete(
                    f"{rel_api}/assets/{asset['id']}", headers=headers, timeout=15
                ).raise_for_status()
    else:
        payload = {
            "tag_name": tag,
            "target_commitish": BRANCH,
            "name": f"AeroCast v{ver}",
            "body": (
                f"Rilis AeroCast v{ver} (ASD Open Source Project).\n\n"
                "Status Tanda Tangan Digital (Authenticode): NotSigned (proyek open-source tanpa sertifikat EV komersial). "
                "Selalu verifikasi integritas file menggunakan SHA256SUMS.txt atau Setup_AeroCast.exe.sha256."
            ),
            "draft": False,
            "prerelease": False,
        }
        r_create = requests.post(rel_api, headers=headers, json=payload, timeout=15)
        r_create.raise_for_status()
        release = r_create.json()
        print(f"[OK] Release {tag} berhasil dibuat.")

    upload_url = release["upload_url"].split("{")[0]
    for upload_path in upload_paths:
        asset_name = os.path.basename(upload_path)
        size_mb = os.path.getsize(upload_path) / (1024 * 1024)
        print(f"[...] Mengunggah {asset_name} ({size_mb:.2f} MB)...")
        upload_headers = dict(headers)
        upload_headers["Content-Type"] = "application/octet-stream"
        with open(upload_path, "rb") as f:
            r_up = requests.post(
                upload_url,
                headers=upload_headers,
                params={"name": asset_name},
                data=f,
                timeout=300,
            )
        r_up.raise_for_status()
        print(f"[OK] {asset_name} berhasil di-upload ke Release {tag}!")


def main():
    if not os.path.exists(VERSION_FILE) or not os.path.exists(INSTALLER_FILE):
        print("Error: VERSION.txt atau Setup_AeroCast.exe belum ada.")
        sys.exit(1)

    exe_sha256 = compute_sha256(INSTALLER_FILE)
    with open(INSTALLER_FILE + ".sha256", "w", encoding="utf-8", newline="\n") as sf:
        sf.write(f"{exe_sha256}  {os.path.basename(INSTALLER_FILE)}\n")

    token = get_token()
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
    }
    ver = update_version_file(headers, exe_sha256)
    create_and_upload_release(headers, ver)
    print("\n[SELESAI] Rilis berhasil dipublikasikan.")


if __name__ == "__main__":
    main()
