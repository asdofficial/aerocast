# Panduan Penggunaan AeroCast (ASD Open Source Project)

Aplikasi remote screen mirroring dan kontrol laptop dari browser HP, tablet, atau laptop lain tanpa perlu memasang aplikasi tambahan di perangkat penerima.

## Fitur Utama
- **Default Aman Wi-Fi Lokal (LAN) + Tunnel Opt-In**: Saat dibuka, AeroCast hanya aktif di Wi-Fi lokal. Jika ingin akses dari luar jaringan/data seluler, aktifkan saklar **Akses Internet (Tunnel)** secara sadar dari Host Console.
- **Streaming Cepat hingga 60 FPS**: Capture GPU DXGI (`dxcam`) + encoding JPEG SIMD (`simplejpeg`) dengan fallback otomatis (`mss`/`Pillow`), mendukung preset resolusi, 15/30/45/60 FPS, dan filter skala Cepat/Tajam.
- **Audio Native WASAPI**: Suara sistem Windows 10/11 langsung dialirkan lewat WASAPI loopback tanpa perlu mengatur *Stereo Mix* manual.
- **Per-Monitor DPI v2 & Multi-Monitor**: Tampilan dan klik tetap presisi di scaling Windows 100%, 125%, atau 150%.
- **Keamanan Sesi**: PIN acak 6 digit setiap sesi (ganti PIN langsung memutus semua perangkat aktif), rate-limit anti brute-force, serta verifikasi SHA-256 pada pembaruan otomatis.

## Cara Menjalankan
1. Buka **`AeroCast.exe`** (versi instalasi/portabel) atau **`Run AeroCast.bat`** (jika menjalankan dari source dengan Python 3.10+).
2. Pastikan HP terhubung ke Wi-Fi yang sama (atau aktifkan **Akses Internet (Tunnel)** bila perlu akses jarak jauh).
3. Scan QR Code atau buka tautan yang tampil di Host Console menggunakan browser HP (Safari / Chrome).
4. Masukkan **PIN 6 digit** yang tampil di layar laptop.

## Catatan Tanda Tangan Digital (Windows SmartScreen)
Binary rilis open-source AeroCast saat ini berstatus **NotSigned** (belum memakai sertifikat Authenticode komersial). Pastikan selalu memverifikasi hash file dengan `SHA256SUMS.txt` sebelum memasang.
