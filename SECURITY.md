# Security Policy — AeroCast (ASD Open Source Project)

## Supported versions

| Version | Supported |
| --- | --- |
| 0.2.x | Yes |
| 0.1.x | Upgrade to 0.2.x |

## Security model & operational notes

- **Random 6-digit session PIN**: AeroCast generates a fresh random 6-digit PIN on every startup (no static default PIN). Changing the PIN in the Host Console enforces a minimum of 6 characters and immediately revokes all active client sessions.
- **LAN-only by default (Opt-in Tunnel)**: Cloudflare Tunnel is disabled at startup. Only enable **Akses Internet (Tunnel)** when you need remote access outside your local network, and disable it afterward.
- **Plain HTTP on LAN**: Local Wi-Fi connections use HTTP unless local TLS certificates (`AEROCAST_TLS_CERT` and `AEROCAST_TLS_KEY`) are configured. Use LAN mode only on trusted private Wi-Fi networks.
- **WebSocket & Host API protections**:
  - Host administrative endpoints accept only loopback connections authenticated via in-memory `X-Host-Token` or single-use `HttpOnly; SameSite=Strict` session cookies, rejecting proxied headers (`CF-Connecting-IP` / `X-Forwarded-For`).
  - Client WebSockets enforce Origin checks (CSWSH protection), bounded LRU IP rate-limiting (max 2,000 entries), and first-frame token authentication (session tokens are not placed in URL query strings).
  - Plaintext PINs are never persisted to browser `localStorage`.
- **Release integrity & Authenticode status**:
  - Windows binaries are currently **NotSigned** (no commercial Authenticode certificate).
  - Always verify downloaded binaries against `SHA256SUMS.txt` / `Setup_AeroCast.exe.sha256`. The built-in updater verifies SHA-256 before executing any downloaded installer.

## Reporting a vulnerability

Report security issues privately through [GitHub Security Advisories](https://github.com/asdofficial/aerocast/security/advisories/new) or email [asdbusiness.official@gmail.com](mailto:asdbusiness.official@gmail.com). Please do not open public issues for unpatched vulnerabilities.
