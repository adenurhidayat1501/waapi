#!/usr/bin/env bash
# ==============================================================================
# OpenWA - One-Line Auto Installer for NAT VPS (LXC / OpenVZ / KVM)
# Stack: Native Node.js 22 LTS + Systemd + Baileys + SQLite + Bundled Dashboard
#        + Custom NAT Port + Optional Cloudflare Tunnel (HTTPS)
#
# Quick Install (Interactive):
#   curl -fsSL https://raw.githubusercontent.com/<USER>/<REPO>/main/install-nat.sh | sudo bash
#
# Non-Interactive Example:
#   curl -fsSL https://raw.githubusercontent.com/<USER>/<REPO>/main/install-nat.sh | \
#     sudo OPENWA_PORT=10250 NONINTERACTIVE=1 bash
# ==============================================================================

set -Eeuo pipefail
trap 'echo -e "\033[0;31m[ERROR]\033[0m Instalasi terhenti pada baris ${LINENO}: ${BASH_COMMAND}" >&2' ERR

# Wrap entire installer in main() so `curl ... | sudo bash` reads the full script
# into memory before executing any command.
main() {
  # AUTO_PUSH_REPO_URL_MARKER
  DEFAULT_REPO_URL="https://github.com/adenurhidayat1501/waapi.git"
  # AUTO_PUSH_BRANCH_MARKER
  DEFAULT_BRANCH="main"

  REPO_URL="${REPO_URL:-$DEFAULT_REPO_URL}"
  REPO_BRANCH="${REPO_BRANCH:-$DEFAULT_BRANCH}"
  APP_DIR="${OPENWA_DIR:-/opt/openwa}"
  APP_USER="${OPENWA_USER:-openwa}"
  NONINTERACTIVE="${NONINTERACTIVE:-0}"
  OPENWA_PORT="${OPENWA_PORT:-}"
  CF_TUNNEL_MODE="${CF_TUNNEL_MODE:-}"      # none | token | quick
  CF_TUNNEL_TOKEN="${CF_TUNNEL_TOKEN:-}"
  CF_TUNNEL_DOMAIN="${CF_TUNNEL_DOMAIN:-}"
  ENABLE_MCP="${ENABLE_MCP:-false}"

  RED='\033[0;31m'
  GREEN='\033[0;32m'
  YELLOW='\033[1;33m'
  CYAN='\033[0;36m'
  BOLD='\033[1m'
  NC='\033[0m'

  info()  { echo -e "${CYAN}[INFO]${NC} $*"; }
  ok()    { echo -e "${GREEN}[OK]${NC} $*"; }
  warn()  { echo -e "${YELLOW}[WARN]${NC} $*"; }
  err()   { echo -e "${RED}[ERROR]${NC} $*" >&2; }

  has_tty() {
    [[ "$NONINTERACTIVE" != "1" ]] && [[ -e /dev/tty ]] && (: </dev/tty) 2>/dev/null
  }

  prompt_tty() {
    local prompt_text="$1"
    local default_val="${2:-}"
    local result=""
    if has_tty; then
      if [[ -n "$default_val" ]]; then
        read -r -p "${prompt_text} [${default_val}]: " result </dev/tty || true
      else
        read -r -p "${prompt_text}: " result </dev/tty || true
      fi
    fi
    if [[ -z "$result" ]]; then
      echo "$default_val"
    else
      echo "$result"
    fi
  }

  echo ""
  echo -e "${BOLD}${CYAN}================================================================${NC}"
  echo -e "${BOLD}   OpenWA - Auto Installer Khusus VPS NAT (Baileys + Systemd)   ${NC}"
  echo -e "${BOLD}${CYAN}================================================================${NC}"
  echo ""

  # 1. Check root & Linux distro
  if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
    err "Script ini harus dijalankan sebagai root (gunakan: sudo bash install-nat.sh)."
    exit 1
  fi

  if [[ ! -f /etc/os-release ]]; then
    err "OS tidak dikenali (/etc/os-release tidak ditemukan). Gunakan Ubuntu 20.04+/Debian 11+."
    exit 1
  fi

  # shellcheck disable=SC1091
  . /etc/os-release
  if ! command -v apt-get >/dev/null 2>&1; then
    err "Installer ini membutuhkan distro berbasis Debian/Ubuntu (apt-get). Terdeteksi: ${PRETTY_NAME:-unknown}"
    exit 1
  fi

  VIRT_TYPE="$(systemd-detect-virt 2>/dev/null || echo "none")"
  ARCH_TYPE="$(uname -m)"
  RAM_MB="$(awk '/MemTotal/ {print int($2/1024)}' /proc/meminfo)"
  SWAP_MB="$(awk '/SwapTotal/ {print int($2/1024)}' /proc/meminfo)"
  FREE_DISK_MB="$(df -Pm / | awk 'NR==2 {print $4}')"

  info "Sistem       : ${PRETTY_NAME:-Debian/Ubuntu} (${ARCH_TYPE}, virt: ${VIRT_TYPE})"
  info "Resource VPS : RAM ${RAM_MB} MB | Swap ${SWAP_MB} MB | Disk Kosong ${FREE_DISK_MB} MB"

  if (( FREE_DISK_MB < 1500 )); then
    err "Ruang disk kosong kurang dari 1.5 GB (${FREE_DISK_MB} MB). Bersihkan disk terlebih dahulu."
    exit 1
  fi

  # Auto-detect git remote if installer is run directly inside an already cloned repo
  SCRIPT_SOURCE_DIR="$(cd "$(dirname "${BASH_SOURCE[0]:-.}")" 2>/dev/null && pwd || echo "")"
  if [[ -n "$SCRIPT_SOURCE_DIR" && -d "${SCRIPT_SOURCE_DIR}/.git" ]]; then
    DETECTED_REMOTE="$(git -C "$SCRIPT_SOURCE_DIR" remote get-url origin 2>/dev/null || true)"
    if [[ -n "$DETECTED_REMOTE" && "$REPO_URL" == "$DEFAULT_REPO_URL" ]]; then
      REPO_URL="$DETECTED_REMOTE"
    fi
  fi

  # 2. Interactive configuration (NAT Port & Cloudflare Tunnel)
  if [[ -z "$OPENWA_PORT" ]]; then
    local existing_port="2785"
    if [[ -f "${APP_DIR}/.env" ]]; then
      existing_port="$(grep -E '^PORT=' "${APP_DIR}/.env" | tail -n1 | cut -d'=' -f2- || echo "2785")"
    fi
    echo ""
    echo -e "${BOLD}--- Konfigurasi Port VPS NAT ---${NC}"
    echo "Masukkan Port Custom sesuai alokasi Port Forwarding IPv4 VPS NAT Anda"
    echo "(Contoh: 10250, atau tekan Enter untuk default ${existing_port})."
    while true; do
      OPENWA_PORT="$(prompt_tty "Port OpenWA (NAT)" "$existing_port")"
      if [[ "$OPENWA_PORT" =~ ^[0-9]+$ ]] && (( OPENWA_PORT >= 1 && OPENWA_PORT <= 65535 )); then
        break
      fi
      warn "Port tidak valid (${OPENWA_PORT}). Masukkan angka antara 1 - 65535."
      if ! has_tty; then
        OPENWA_PORT="2785"
        break
      fi
    done
  fi

  if [[ -z "$CF_TUNNEL_MODE" ]]; then
    if has_tty; then
      echo ""
      echo -e "${BOLD}--- Opsi Cloudflare Tunnel (HTTPS Gratis Tanpa Port 80/443) ---${NC}"
      echo "  1) Lewati (Hanya gunakan IPv4 NAT Port: ${OPENWA_PORT})"
      echo "  2) Pasang Cloudflare Managed Tunnel (Pakai Token & Domain sendiri)"
      echo "  3) Pasang Cloudflare Quick Tunnel (Domain gratis *.trycloudflare.com)"
      local cf_choice
      cf_choice="$(prompt_tty "Pilih mode akses tambahan [1-3]" "1")"
      case "$cf_choice" in
        2)
          CF_TUNNEL_MODE="token"
          CF_TUNNEL_TOKEN="$(prompt_tty "Masukkan Cloudflare Tunnel Token (eyJhIjoi...)" "")"
          CF_TUNNEL_TOKEN="$(echo "$CF_TUNNEL_TOKEN" | sed -E 's/.*--token[[:space:]]+//; s/[[:space:]]+//g')"
          CF_TUNNEL_DOMAIN="$(prompt_tty "Masukkan Hostname Domain Tunnel (mis. wa.domainanda.com)" "")"
          CF_TUNNEL_DOMAIN="$(echo "$CF_TUNNEL_DOMAIN" | sed -E 's|^https?://||; s|/.*$||; s/[[:space:]]+//g')"
          ;;
        3)
          CF_TUNNEL_MODE="quick"
          ;;
        *)
          CF_TUNNEL_MODE="none"
          ;;
      esac
    else
      CF_TUNNEL_MODE="none"
    fi
  fi

  # 3. Auto-Swap setup for low-RAM NAT VPS (graceful fallback on LXC/OpenVZ)
  TOTAL_MEM_MB=$(( RAM_MB + SWAP_MB ))
  if (( TOTAL_MEM_MB < 2048 )) && [[ ! -f /swapfile-openwa ]]; then
    if (( FREE_DISK_MB >= 3200 )); then
      info "Total memori (${TOTAL_MEM_MB} MB) < 2 GB. Mencoba membuat swap tambahan 1.5 GB..."
      if (fallocate -l 1536M /swapfile-openwa 2>/dev/null || dd if=/dev/zero of=/swapfile-openwa bs=1M count=1536 status=none 2>/dev/null) \
        && chmod 600 /swapfile-openwa \
        && mkswap /swapfile-openwa >/dev/null 2>&1 \
        && swapon /swapfile-openwa 2>/dev/null; then
        if ! grep -q '/swapfile-openwa' /etc/fstab 2>/dev/null; then
          echo '/swapfile-openwa none swap sw 0 0' >> /etc/fstab
        fi
        SWAP_MB="$(awk '/SwapTotal/ {print int($2/1024)}' /proc/meminfo)"
        TOTAL_MEM_MB=$(( RAM_MB + SWAP_MB ))
        ok "Swap 1.5 GB aktif! Total memori sekarang: ${TOTAL_MEM_MB} MB."
      else
        rm -f /swapfile-openwa
        info "Container (${VIRT_TYPE}) membatasi pembuatan swap kernel — menggunakan mode build hemat RAM."
      fi
    fi
  fi

  # 4. Install system dependencies
  info "Memperbarui repositori apt & menginstal paket sistem..."
  export DEBIAN_FRONTEND=noninteractive
  apt-get update -y -o Acquire::Retries=3 </dev/null

  BASE_PKGS=(
    ca-certificates
    curl
    gnupg
    git
    sqlite3
    python3
    make
    g++
    procps
    unzip
    sudo
    openssl
  )

  # Install ffmpeg only when disk has comfortable headroom (>= 3.5 GB free)
  if (( FREE_DISK_MB >= 3500 )); then
    BASE_PKGS+=(ffmpeg)
  else
    warn "Disk kosong < 3.5 GB: melewati instalasi opsional ffmpeg demi menghemat ~210 MB disk."
  fi

  apt-get install -y -o Acquire::Retries=3 --no-install-recommends "${BASE_PKGS[@]}" </dev/null

  # 5. Install Node.js 22 LTS if missing or < 22.19
  NEED_NODE=1
  if command -v node >/dev/null 2>&1; then
    NODE_VER="$(node -p 'process.versions.node' 2>/dev/null || echo "0.0.0")"
    NODE_MAJOR="${NODE_VER%%.*}"
    NODE_REST="${NODE_VER#*.}"
    NODE_MINOR="${NODE_REST%%.*}"
    if (( NODE_MAJOR > 22 )) || { (( NODE_MAJOR == 22 )) && (( NODE_MINOR >= 19 )); }; then
      NEED_NODE=0
      ok "Node.js sudah memenuhi syarat: v${NODE_VER}"
    fi
  fi

  if (( NEED_NODE == 1 )); then
    info "Menginstal Node.js 22 LTS dari NodeSource..."
    NS_SCRIPT="$(mktemp)"
    curl -fsSL https://deb.nodesource.com/setup_22.x -o "$NS_SCRIPT"
    bash "$NS_SCRIPT" </dev/null
    rm -f "$NS_SCRIPT"
    apt-get install -y -o Acquire::Retries=3 nodejs </dev/null
    ok "Node.js terinstal: $(node -v) | npm: $(npm -v)"
  fi

  # 6. Create dedicated system user & prepare /opt/openwa
  if ! id -u "$APP_USER" >/dev/null 2>&1; then
    info "Membuat system user '${APP_USER}'..."
    useradd --system --create-home --home-dir "$APP_DIR" --shell /bin/bash "$APP_USER"
  fi

  mkdir -p "$APP_DIR"
  chown -R "${APP_USER}:${APP_USER}" "$APP_DIR"

  # 7. Clone or update OpenWA source code
  if [[ -d "${APP_DIR}/.git" ]]; then
    info "Memperbarui repository OpenWA di ${APP_DIR}..."
    sudo -u "$APP_USER" git -C "$APP_DIR" remote set-url origin "$REPO_URL"
    sudo -u "$APP_USER" git -C "$APP_DIR" fetch --depth 1 origin "$REPO_BRANCH"
    sudo -u "$APP_USER" git -C "$APP_DIR" reset --hard "origin/${REPO_BRANCH}"
  else
    info "Mengunduh source code OpenWA dari ${REPO_URL} (branch: ${REPO_BRANCH})..."
    # Preserve existing .env and data/ if folder was non-empty
    TMP_BACKUP="$(mktemp -d)"
    if [[ -f "${APP_DIR}/.env" ]]; then
      cp -a "${APP_DIR}/.env" "${TMP_BACKUP}/.env"
    fi
    if [[ -d "${APP_DIR}/data" ]]; then
      mv "${APP_DIR}/data" "${TMP_BACKUP}/data"
    fi

    find "$APP_DIR" -mindepth 1 -maxdepth 1 -exec rm -rf {} +
    sudo -u "$APP_USER" git clone --depth 1 --branch "$REPO_BRANCH" "$REPO_URL" "$APP_DIR"

    if [[ -f "${TMP_BACKUP}/.env" ]]; then
      mv "${TMP_BACKUP}/.env" "${APP_DIR}/.env"
    fi
    if [[ -d "${TMP_BACKUP}/data" ]]; then
      mv "${TMP_BACKUP}/data" "${APP_DIR}/data"
    fi
    rm -rf "$TMP_BACKUP"
    chown -R "${APP_USER}:${APP_USER}" "$APP_DIR"
  fi

  mkdir -p "${APP_DIR}/data/sessions" "${APP_DIR}/data/media"
  chown -R "${APP_USER}:${APP_USER}" "${APP_DIR}/data"
  chmod 700 "${APP_DIR}/data"

  # 8. Build Backend + Bundled React Dashboard (skipping 450MB Chromium download!)
  # Alokasikan heap sesuai kapasitas RAM+Swap VPS (sisakan ~320MB untuk OS; 2GB VPS -> ~1728MB heap)
  BUILD_HEAP_MB=$(( TOTAL_MEM_MB - 320 ))
  if (( BUILD_HEAP_MB < 1024 )); then
    BUILD_HEAP_MB=1024
  elif (( BUILD_HEAP_MB > 3072 )); then
    BUILD_HEAP_MB=3072
  fi

  info "Menginstal dependencies & mem-build OpenWA + Dashboard (Max Heap: ${BUILD_HEAP_MB} MB, Baileys mode)..."
  info "Proses ini membutuhkan waktu ~1-2 menit tergantung CPU VPS NAT..."
  sudo -u "$APP_USER" env \
    HOME="${APP_DIR}" \
    PUPPETEER_SKIP_DOWNLOAD=true \
    NODE_OPTIONS="--max-old-space-size=${BUILD_HEAP_MB}" \
    bash -c "cd '${APP_DIR}' \
      && if [[ ! -x node_modules/.bin/tsc || ! -x dashboard/node_modules/.bin/vite ]]; then \
           npm ci --include=dev --no-audit --no-fund --fetch-retries=3 --fetch-retry-mintimeout=2000; \
         else \
           echo '[INFO] Menggunakan node_modules yang sudah terunduh sebelumnya...'; \
         fi \
      && echo '[INFO] Mengompilasi Backend NestJS (hemat memori tanpa .d.ts/sourcemap)...' \
      && rm -rf dist \
      && ./node_modules/.bin/tsc -p tsconfig.build.json --declaration false --sourceMap false --incremental false \
      && echo '[INFO] Mengompilasi Bundled Web Dashboard (Vite)...' \
      && (cd dashboard && ./node_modules/.bin/vite build) \
      && test -f dist/main.js \
      && test -f dashboard/dist/index.html \
      && OPENWA_SKIP_DASHBOARD_POSTINSTALL=1 npm prune --omit=dev \
      && OPENWA_SKIP_DASHBOARD_POSTINSTALL=1 node scripts/postinstall.js \
      && (node -e \"require('better-sqlite3')\" 2>/dev/null || (echo '[INFO] Rebuild better-sqlite3 dari source untuk glibc host ini...' && rm -rf node_modules/better-sqlite3/prebuilds && npm rebuild better-sqlite3 --build-from-source)) \
      && rm -rf dashboard/node_modules \
      && npm cache clean --force" </dev/null

  ok "Build Backend & Dashboard selesai (disk telah dibersihkan dari cache build)."

  # 9. Detect Public IPv4 & Generate NAT-optimized .env
  PUBLIC_IP=""
  for ip_url in "https://api.ipify.org" "https://ifconfig.me/ip" "https://icanhazip.com"; do
    PUBLIC_IP="$(curl -4 -fsSL --max-time 4 "$ip_url" 2>/dev/null | tr -d '[:space:]' || true)"
    if [[ "$PUBLIC_IP" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
      break
    fi
  done
  if [[ -z "$PUBLIC_IP" ]]; then
    PUBLIC_IP="$(hostname -I 2>/dev/null | awk '{print $1}' || echo "127.0.0.1")"
  fi

  CORS_LIST="http://${PUBLIC_IP}:${OPENWA_PORT},http://localhost:${OPENWA_PORT},http://127.0.0.1:${OPENWA_PORT}"
  if [[ -n "$CF_TUNNEL_DOMAIN" ]]; then
    CORS_LIST="${CORS_LIST},https://${CF_TUNNEL_DOMAIN}"
  fi

  ENV_PATH="${APP_DIR}/.env"
  if [[ ! -f "$ENV_PATH" ]]; then
    PEPPER_HEX="$(openssl rand -hex 32)"
    cat > "$ENV_PATH" <<EOF
# ==============================================================================
# OpenWA - Production Configuration for NAT VPS (Auto-generated)
# ==============================================================================
NODE_ENV=production
PORT=${OPENWA_PORT}
AUTO_START_SESSIONS=true

# WhatsApp Engine: Baileys (~30-80MB RAM/session, ideal untuk VPS NAT tanpa Chromium)
ENGINE_TYPE=baileys
SESSION_DATA_PATH=./data/sessions

# Dual SQLite Database (Zero-config & ringan)
MAIN_DATABASE_TYPE=sqlite
MAIN_DATABASE_NAME=./data/main.sqlite
DATABASE_TYPE=sqlite
DATABASE_NAME=./data/openwa.sqlite
DATABASE_SYNCHRONIZE=false
DATABASE_LOGGING=false
SQLITE_JOURNAL_MODE=WAL

# Local Media Storage
STORAGE_TYPE=local
STORAGE_LOCAL_PATH=./data/media

# Redis & Queue (off secara default agar hemat RAM di VPS NAT)
REDIS_ENABLED=false
QUEUE_ENABLED=false
CACHE_ENABLED=false

# Dashboard, Proxy & CSP Compatibility (HTTP NAT IP:PORT + HTTPS Cloudflare Tunnel)
SERVE_DASHBOARD=true
CSP_UPGRADE_INSECURE_REQUESTS=false
TRUSTED_PROXIES=127.0.0.1,::1
CORS_ORIGINS=${CORS_LIST}
ENABLE_SWAGGER=true

# Security: HMAC-SHA256 Pepper untuk API Key (jangan diubah setelah API key dibuat)
API_KEY_PEPPER=${PEPPER_HEX}

# AI MCP Server (set true jika ingin mengaktifkan endpoint POST /mcp)
MCP_ENABLED=${ENABLE_MCP}

# Anti-ban safe sending defaults
SIMULATE_TYPING=true
EOF
    chown "${APP_USER}:${APP_USER}" "$ENV_PATH"
    chmod 600 "$ENV_PATH"
    ok "File konfigurasi ${ENV_PATH} berhasil dibuat."
  else
    info "Mempertahankan ${ENV_PATH} yang sudah ada dan memperbarui PORT=${OPENWA_PORT}..."
    if grep -qE '^PORT=' "$ENV_PATH"; then
      sed -i "s|^PORT=.*|PORT=${OPENWA_PORT}|" "$ENV_PATH"
    else
      echo "PORT=${OPENWA_PORT}" >> "$ENV_PATH"
    fi
    if grep -qE '^CORS_ORIGINS=' "$ENV_PATH"; then
      sed -i "s|^CORS_ORIGINS=.*|CORS_ORIGINS=${CORS_LIST}|" "$ENV_PATH"
    else
      echo "CORS_ORIGINS=${CORS_LIST}" >> "$ENV_PATH"
    fi
    chown "${APP_USER}:${APP_USER}" "$ENV_PATH"
    chmod 600 "$ENV_PATH"
  fi

  # 10. Create LXC/OpenVZ & KVM compatible systemd service
  NODE_BIN="$(command -v node)"
  RUNTIME_HEAP_MB=512
  if (( RAM_MB >= 2048 )); then
    RUNTIME_HEAP_MB=1024
  elif (( RAM_MB < 600 )); then
    RUNTIME_HEAP_MB=384
  fi

  cat > /etc/systemd/system/openwa.service <<EOF
[Unit]
Description=OpenWA WhatsApp API Gateway (NAT VPS Baileys Edition)
Documentation=https://github.com/rmyndharis/OpenWA
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=${APP_USER}
Group=${APP_USER}
WorkingDirectory=${APP_DIR}
Environment=NODE_ENV=production
Environment=HOME=${APP_DIR}
Environment=NODE_OPTIONS=--max-old-space-size=${RUNTIME_HEAP_MB}
ExecStart=${NODE_BIN} ${APP_DIR}/dist/main
Restart=always
RestartSec=5
TimeoutStopSec=35
KillSignal=SIGTERM
StandardOutput=journal
StandardError=journal
SyslogIdentifier=openwa

[Install]
WantedBy=multi-user.target
EOF

  # Install `openwa` management CLI
  if [[ -f "${APP_DIR}/scripts/openwa-nat-cli.sh" ]]; then
    cp "${APP_DIR}/scripts/openwa-nat-cli.sh" /usr/local/bin/openwa
    chmod +x /usr/local/bin/openwa
    ok "CLI helper terpasang di /usr/local/bin/openwa"
  fi

  # Open UFW port if UFW is active
  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
    ufw allow "${OPENWA_PORT}/tcp" >/dev/null 2>&1 || true
    ok "Firewall UFW mengizinkan port ${OPENWA_PORT}/tcp."
  fi

  systemctl daemon-reload
  systemctl enable openwa >/dev/null 2>&1
  systemctl restart openwa

  # 11. Wait for first boot & SQLite migrations + .api-key generation
  info "Menunggu OpenWA pertama kali boot & menjalankan migrasi SQLite..."
  READY=0
  for _ in $(seq 1 45); do
    if curl -fsSL --max-time 2 "http://127.0.0.1:${OPENWA_PORT}/api/health" >/dev/null 2>&1; then
      READY=1
      break
    fi
    sleep 1
  done

  # 12. Optional Cloudflare Tunnel setup
  QUICK_TUNNEL_URL=""
  if [[ "$CF_TUNNEL_MODE" == "token" && -n "$CF_TUNNEL_TOKEN" ]]; then
    info "Menginstal & mengaktifkan Cloudflare Managed Tunnel..."
    if ! command -v cloudflared >/dev/null 2>&1; then
      CF_ARCH="amd64"
      [[ "$ARCH_TYPE" == "aarch64" || "$ARCH_TYPE" == "arm64" ]] && CF_ARCH="arm64"
      [[ "$ARCH_TYPE" == "armv7l" ]] && CF_ARCH="arm"
      curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${CF_ARCH}" \
        -o /usr/local/bin/cloudflared
      chmod +x /usr/local/bin/cloudflared
    fi
    systemctl disable --now openwa-quicktunnel 2>/dev/null || true
    cloudflared service uninstall 2>/dev/null || true
    cloudflared service install "$CF_TUNNEL_TOKEN"
    systemctl enable --now cloudflared
    ok "Cloudflare Managed Tunnel aktif!"
  elif [[ "$CF_TUNNEL_MODE" == "quick" ]]; then
    info "Menginstal & mengaktifkan Cloudflare Quick Tunnel (*.trycloudflare.com)..."
    if ! command -v cloudflared >/dev/null 2>&1; then
      CF_ARCH="amd64"
      [[ "$ARCH_TYPE" == "aarch64" || "$ARCH_TYPE" == "arm64" ]] && CF_ARCH="arm64"
      [[ "$ARCH_TYPE" == "armv7l" ]] && CF_ARCH="arm"
      curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${CF_ARCH}" \
        -o /usr/local/bin/cloudflared
      chmod +x /usr/local/bin/cloudflared
    fi
    cloudflared service uninstall 2>/dev/null || true
    cat > /etc/systemd/system/openwa-quicktunnel.service <<EOF
[Unit]
Description=Cloudflare Quick Tunnel for OpenWA
After=network-online.target openwa.service
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/cloudflared tunnel --no-autoupdate --url http://127.0.0.1:${OPENWA_PORT}
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
    systemctl daemon-reload
    systemctl enable --now openwa-quicktunnel
    sleep 5
    QUICK_TUNNEL_URL="$(journalctl -u openwa-quicktunnel --no-pager -n 50 2>/dev/null | grep -oE 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' | tail -n1 || true)"
  fi

  ADMIN_KEY="(cek dengan perintah: sudo openwa key)"
  if [[ -f "${APP_DIR}/data/.api-key" ]]; then
    ADMIN_KEY="$(tr -d '[:space:]' < "${APP_DIR}/data/.api-key")"
  fi

  echo ""
  echo -e "${BOLD}${GREEN}================================================================${NC}"
  if (( READY == 1 )); then
    echo -e "${BOLD}${GREEN}          INSTALASI OPENWA VPS NAT BERHASIL & AKTIF!            ${NC}"
  else
    echo -e "${BOLD}${YELLOW}     INSTALASI SELESAI (Service masih proses inisialisasi)      ${NC}"
  fi
  echo -e "${BOLD}${GREEN}================================================================${NC}"
  echo -e "  Dashboard & API (NAT) : ${CYAN}http://${PUBLIC_IP}:${OPENWA_PORT}${NC}"
  echo -e "  Swagger API Docs      : ${CYAN}http://${PUBLIC_IP}:${OPENWA_PORT}/api/docs${NC}"
  if [[ "$CF_TUNNEL_MODE" == "token" ]]; then
    if [[ -n "$CF_TUNNEL_DOMAIN" ]]; then
      echo -e "  Cloudflare HTTPS      : ${GREEN}https://${CF_TUNNEL_DOMAIN}${NC} (-> http://127.0.0.1:${OPENWA_PORT})"
    else
      echo -e "  Cloudflare Tunnel     : ${GREEN}Aktif${NC} (Arahkan Public Hostname ke http://127.0.0.1:${OPENWA_PORT})"
    fi
  elif [[ "$CF_TUNNEL_MODE" == "quick" ]]; then
    echo -e "  Quick Tunnel HTTPS    : ${GREEN}${QUICK_TUNNEL_URL:-cek via 'sudo openwa status'}${NC}"
  fi
  echo -e "  Engine WhatsApp       : ${BOLD}baileys${NC} (Hemat RAM + SQLite WAL)"
  echo ""
  echo -e "  ${BOLD}ADMIN API KEY (Simpan untuk Login Dashboard & X-API-Key):${NC}"
  echo -e "  ${YELLOW}${ADMIN_KEY}${NC}"
  echo ""
  echo -e "  ${BOLD}Perintah Manajemen Mudah di VPS:${NC}"
  echo -e "    sudo openwa status        # Cek status, URL, & health"
  echo -e "    sudo openwa key           # Tampilkan ulang Admin API Key"
  echo -e "    sudo openwa port <PORT>   # Ganti port NAT kapan saja"
  echo -e "    sudo openwa tunnel        # Pasang/ubah Cloudflare Tunnel HTTPS"
  echo -e "    sudo openwa update        # Update otomatis dari GitHub Anda"
  echo -e "    sudo openwa logs          # Pantau log real-time"
  echo -e "${BOLD}${GREEN}================================================================${NC}"
  echo ""
}

main "$@"
