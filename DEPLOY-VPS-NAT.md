# Panduan Auto-Push GitHub & Auto-Install VPS NAT (OpenWA)

Panduan ini dirancang khusus untuk men-deploy **OpenWA** di **VPS NAT** (LXC, OpenVZ, maupun KVM dengan RAM terbatas 512 MB – 2 GB+) menggunakan engine ringan **Baileys + SQLite WAL + Systemd**, lengkap dengan dukungan **Port Custom NAT IPv4** dan **Cloudflare Tunnel (HTTPS)**.

---

## 1. Auto-Push dari Windows ke GitHub

Jalankan `auto-push-github.bat` langsung lewat **double-click** di Windows Explorer, atau melalui terminal CMD / PowerShell:

```bat
.\auto-push-github.bat
```

### Fitur `auto-push-github.bat`:
1. **Bypass PowerShell ExecutionPolicy** secara otomatis.
2. **Otomatis `git init`** (branch `main`) dan mengunci line-ending `LF` tanpa BOM untuk seluruh file `.sh` agar tidak error saat dijalankan di Linux.
3. **2 Pilihan Setup Repo GitHub Public**:
   - **`[1]` Pakai Repo GitHub yang sudah ada** — cukup ketik `username/nama-repo` atau URL HTTPS GitHub.
   - **`[2]` Buat Repo Public baru otomatis** — masukkan Personal Access Token GitHub (scope `repo` / `public_repo`), script otomatis membuat repo via GitHub API tanpa menyimpan token ke `.git/config`.
4. **Auto-Stamp URL Repo** — otomatis menyuntikkan URL repo GitHub Anda ke dalam `install-nat.sh` sebelum push.
5. **Menampilkan One-Line Command** yang siap di-copy ke terminal SSH VPS NAT Anda.

### Update Kode di Kemudian Hari:
Setiap kali Anda mengubah kode di PC Windows, cukup jalankan:

```bat
.\auto-push-github.bat "update fitur baru"
```

---

## 2. Auto-Install 1 Baris di VPS NAT (Ubuntu / Debian)

Login SSH ke VPS NAT Anda (mis. `ssh root@IP_NAT -p PORT_SSH_NAT`), lalu jalankan perintah satu baris yang dihasilkan oleh `auto-push-github.bat`:

```bash
curl -fsSL https://raw.githubusercontent.com/<USERNAME>/<REPO>/main/install-nat.sh | sudo bash
```

### Mode Non-Interaktif (Tanpa Tanya Jawab)
Jika ingin langsung menginstal tanpa prompt interaktif (misalnya alokasi port forwarding NAT Anda adalah `10250`):

```bash
curl -fsSL https://raw.githubusercontent.com/<USERNAME>/<REPO>/main/install-nat.sh | \
  sudo OPENWA_PORT=10250 NONINTERACTIVE=1 bash
```

Atau sekaligus mengaktifkan **Cloudflare Managed Tunnel**:

```bash
curl -fsSL https://raw.githubusercontent.com/<USERNAME>/<REPO>/main/install-nat.sh | \
  sudo OPENWA_PORT=10250 CF_TUNNEL_MODE=token CF_TUNNEL_TOKEN="eyJhIjoi..." CF_TUNNEL_DOMAIN="wa.domainanda.com" NONINTERACTIVE=1 bash
```

---

## 3. Apa Saja yang Dikonfigurasi Otomatis di VPS NAT?

- **Hemat RAM & Disk**:
  - Memakai `ENGINE_TYPE=baileys` (~30–80 MB RAM/sesi) dan `PUPPETEER_SKIP_DOWNLOAD=true` (menghemat ~450 MB download Chromium).
  - Membersihkan `dashboard/node_modules` dan cache npm setelah static bundle `dashboard/dist` selesai di-build (menghemat ~350 MB disk).
  - Otomatis membuat swap 1.5 GB di VPS KVM dengan RAM < 2 GB, atau fallback ke mode *low-memory heap* jika berjalan di container LXC/OpenVZ yang membatasi swap kernel.
- **Kompatibilitas Penuh HTTP NAT & HTTPS Cloudflare Tunnel**:
  - `CSP_UPGRADE_INSECURE_REQUESTS=false`: mencegah bug halaman Dashboard blank ketika diakses melalui HTTP langsung (`http://IP_NAT:PORT_NAT`).
  - `TRUSTED_PROXIES=127.0.0.1,::1`: memastikan cookie login Dashboard otomatis memakai flag `Secure` ketika diakses via HTTPS Cloudflare Tunnel, namun tetap bisa login via HTTP `IP_NAT:PORT_NAT`.
  - `API_KEY_PEPPER`: di-generate acak 64-karakter hex secara otomatis saat instalasi pertama.
- **Systemd Service (`openwa.service`)**:
  - Kompatibel dengan LXC/OpenVZ maupun KVM (bebas error `226/NAMESPACE`), berjalan sebagai non-root user `openwa`, dan otomatis menyala saat VPS reboot.

---

## 4. Perintah Manajemen Mudah di VPS (`openwa` CLI)

Setelah terinstal, gunakan perintah `sudo openwa` kapan saja di terminal VPS:

| Perintah | Fungsi |
| :--- | :--- |
| `sudo openwa status` | Cek status service OpenWA, status Cloudflare Tunnel, URL akses, & health check |
| `sudo openwa key` | Menampilkan **Admin API Key** (`data/.api-key`) untuk login Dashboard & header `X-API-Key` |
| `sudo openwa port <PORT>` | Mengganti port NAT OpenWA, memperbarui `CORS_ORIGINS` & firewall UFW, lalu restart |
| `sudo openwa tunnel` | Menu interaktif untuk pasang/ubah/hapus **Cloudflare Tunnel** (Token Domain Sendiri / Quick Tunnel `*.trycloudflare.com`) |
| `sudo openwa update` | Menarik commit terbaru dari repo GitHub Anda, rebuild otomatis, dan restart tanpa menghapus session/database |
| `sudo openwa backup` | Menjalankan backup online SQLite & session WhatsApp (`scripts/backup.sh`) |
| `sudo openwa logs` | Memantau log aplikasi secara *real-time* (`Ctrl+C` untuk keluar) |
| `sudo openwa restart` | Me-restart service OpenWA |
