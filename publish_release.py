"""
Script Auto-Publish ke GitHub (aizz-SolDev/monitoring-app)
Otomatis upload VERSION.txt ke branch main + Setup_MONITORING_by_aizztea.exe ke GitHub Releases.
Token disimpan lokal di github_token.txt (TIDAK ikut ter-bundle ke .exe).
"""
import os
import sys
import base64
import requests

REPO = "asdofficial/aerocast"
BRANCH = "main"
BASE_DIR = os.path.dirname(os.path.abspath(__file__))
TOKEN_FILE = os.path.join(BASE_DIR, "github_token.txt")
VERSION_FILE = os.path.join(BASE_DIR, "VERSION.txt")
INSTALLER_FILE = os.path.join(BASE_DIR, "installer", "Setup_AeroCast.exe")


def get_token():
    try:
        import subprocess
        out = subprocess.check_output(["gh", "auth", "token"], text=True, stderr=subprocess.DEVNULL).strip()
        if out:
            return out
    except Exception:
        pass
    if os.path.exists(TOKEN_FILE):
        with open(TOKEN_FILE, "r", encoding="utf-8") as f:
            tok = f.read().strip()
        if tok:
            return tok
    tok = input("Masukkan GitHub Personal Access Token (scope: repo): ").strip()
    if not tok:
        print("Token kosong, dibatalkan.")
        sys.exit(1)
    with open(TOKEN_FILE, "w", encoding="utf-8") as f:
        f.write(tok)
    print(f"Token disimpan ke {TOKEN_FILE}")
    return tok


def update_version_file(headers):
    with open(VERSION_FILE, "r", encoding="utf-8") as f:
        content = f.read().strip()
    ver = content.split("|")[0].strip()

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
    print(f"[OK] VERSION.txt ({content}) berhasil di-update di GitHub ({BRANCH}).")
    return ver


def create_and_upload_release(headers, ver):
    tag = f"v{ver}"
    rel_api = f"https://api.github.com/repos/{REPO}/releases"

    # Cek jika tag release sudah ada
    r_tag = requests.get(f"{rel_api}/tags/{tag}", headers=headers, timeout=15)
    if r_tag.status_code == 200:
        release = r_tag.json()
        print(f"[INFO] Release {tag} sudah ada, memperbarui asset...")
        # Hapus asset dengan nama sama jika sudah ada
        asset_name = os.path.basename(INSTALLER_FILE)
        for asset in release.get("assets", []):
            if asset.get("name") == asset_name:
                requests.delete(
                    f"{rel_api}/assets/{asset['id']}", headers=headers, timeout=15
                ).raise_for_status()
    else:
        payload = {
            "tag_name": tag,
            "target_commitish": BRANCH,
            "name": f"AeroCast v{ver}",
            "body": f"Update otomatis versi {ver}.",
            "draft": False,
            "prerelease": False,
        }
        r_create = requests.post(rel_api, headers=headers, json=payload, timeout=15)
        r_create.raise_for_status()
        release = r_create.json()
        print(f"[OK] Release {tag} berhasil dibuat.")

    upload_url = release["upload_url"].split("{")[0]
    asset_name = os.path.basename(INSTALLER_FILE)
    size_mb = os.path.getsize(INSTALLER_FILE) / (1024 * 1024)
    print(f"[...] Mengunggah {asset_name} ({size_mb:.1f} MB)...")

    upload_headers = dict(headers)
    upload_headers["Content-Type"] = "application/octet-stream"
    with open(INSTALLER_FILE, "rb") as f:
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

    token = get_token()
    headers = {
        "Authorization": f"Bearer {token}",
        "Accept": "application/vnd.github+json",
    }
    ver = update_version_file(headers)
    create_and_upload_release(headers, ver)
    print("\n[SELESAI] Semua user sekarang bisa langsung klik 'Cek Update' -> 'Ya'!")


if __name__ == "__main__":
    main()
