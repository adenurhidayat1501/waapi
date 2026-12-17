#!/usr/bin/env bash
# ==============================================================================
# OpenWA - Management CLI for Native NAT VPS Deployments
# Installed automatically to /usr/local/bin/openwa by install-nat.sh
# ==============================================================================
set -Eeuo pipefail

APP_DIR="${OPENWA_DIR:-/opt/openwa}"
APP_USER="${OPENWA_USER:-openwa}"
ENV_FILE="${APP_DIR}/.env"
API_KEY_FILE="${APP_DIR}/data/.api-key"
SERVICE_NAME="openwa"
QUICK_TUNNEL_SERVICE="openwa-quicktunnel"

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

require_root() {
  if [[ "${EUID:-$(id -u)}" -ne 0 ]]; then
    err "Perintah ini membutuhkan akses root. Jalankan dengan: sudo openwa $*"
    exit 1
  fi
}

get_env_val() {
  local key="$1"
  local default_val="${2:-}"
  if [[ -f "$ENV_FILE" ]]; then
    local val
    val="$(grep -E "^${key}=" "$ENV_FILE" | tail -n1 | cut -d'=' -f2- || true)"
    if [[ -n "$val" ]]; then
      echo "$val"
      return 0
    fi
  fi
  echo "$default_val"
}

set_env_val() {
  local key="$1"
  local val="$2"
  if [[ ! -f "$ENV_FILE" ]]; then
    echo "${key}=${val}" > "$ENV_FILE"
    return 0
  fi
  if grep -qE "^${key}=" "$ENV_FILE"; then
    local tmp
    tmp="$(mktemp)"
    awk -v k="$key" -v v="$val" 'BEGIN{FS=OFS="="} $1==k {$0=k"="v} {print}' "$ENV_FILE" > "$tmp"
    cat "$tmp" > "$ENV_FILE"
    rm -f "$tmp"
  else
    echo "${key}=${val}" >> "$ENV_FILE"
  fi
  chown "${APP_USER}:${APP_USER}" "$ENV_FILE" 2>/dev/null || true
  chmod 600 "$ENV_FILE" 2>/dev/null || true
}

detect_public_ip() {
  local ip=""
  for url in "https://api.ipify.org" "https://ifconfig.me/ip" "https://icanhazip.com"; do
    ip="$(curl -4 -fsSL --max-time 4 "$url" 2>/dev/null | tr -d '[:space:]' || true)"
    if [[ "$ip" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
      echo "$ip"
      return 0
    fi
  done
  hostname -I 2>/dev/null | awk '{print $1}' || echo "127.0.0.1"
}

install_cloudflared_binary() {
  if command -v cloudflared >/dev/null 2>&1; then
    return 0
  fi
  info "Mengunduh binary resmi cloudflared..."
  local arch
  arch="$(uname -m)"
  local cf_arch=""
  case "$arch" in
    x86_64|amd64) cf_arch="amd64" ;;
    aarch64|arm64) cf_arch="arm64" ;;
    armv7l) cf_arch="arm" ;;
    *)
      err "Arsitektur CPU tidak didukung oleh cloudflared: $arch"
      return 1
      ;;
  esac
  curl -fsSL "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${cf_arch}" \
    -o /usr/local/bin/cloudflared
  chmod +x /usr/local/bin/cloudflared
  ok "cloudflared terinstal: $(cloudflared --version | head -n1)"
}

cmd_status() {
  local port
  port="$(get_env_val PORT 2785)"
  local pub_ip
  pub_ip="$(detect_public_ip)"

  echo -e "${BOLD}=== OpenWA NAT VPS Status ===${NC}"
  if systemctl is-active --quiet "$SERVICE_NAME"; then
    echo -e "Service OpenWA    : ${GREEN}ACTIVE (running)${NC}"
  else
    echo -e "Service OpenWA    : ${RED}INACTIVE / STOPPED${NC}"
  fi

  if systemctl is-active --quiet cloudflared 2>/dev/null; then
    echo -e "Cloudflare Tunnel : ${GREEN}ACTIVE (Managed Token Tunnel)${NC}"
  elif systemctl is-active --quiet "$QUICK_TUNNEL_SERVICE" 2>/dev/null; then
    local qt_url
    qt_url="$(journalctl -u "$QUICK_TUNNEL_SERVICE" --no-pager -n 50 2>/dev/null | grep -oE 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' | tail -n1 || true)"
    echo -e "Cloudflare Tunnel : ${GREEN}ACTIVE (Quick Tunnel)${NC} ${qt_url:-}"
  else
    echo -e "Cloudflare Tunnel : ${YELLOW}OFF${NC}"
  fi

  echo -e "Install Directory : ${APP_DIR}"
  echo -e "Port Lokal / NAT  : ${BOLD}${port}${NC}"
  echo -e "URL NAT (HTTP)    : ${CYAN}http://${pub_ip}:${port}${NC}"
  echo -e "Swagger Docs      : ${CYAN}http://${pub_ip}:${port}/api/docs${NC}"

  local cors
  cors="$(get_env_val CORS_ORIGINS "")"
  if [[ "$cors" == *"https://"* ]]; then
    echo -e "Allowed Origins   : ${cors}"
  fi

  if curl -fsSL --max-time 3 "http://127.0.0.1:${port}/api/health" >/dev/null 2>&1; then
    echo -e "Health Check Lokal: ${GREEN}HEALTHY (200 OK)${NC}"
  else
    echo -e "Health Check Lokal: ${YELLOW}Belum merespons di 127.0.0.1:${port}${NC}"
  fi
}

cmd_key() {
  require_root "key"
  if [[ -f "$API_KEY_FILE" ]]; then
    local key
    key="$(tr -d '[:space:]' < "$API_KEY_FILE")"
    echo ""
    echo -e "${BOLD}Admin API Key OpenWA:${NC}"
    echo -e "${GREEN}${key}${NC}"
    echo ""
    echo "Gunakan key di atas untuk login ke Dashboard Web atau header X-API-Key."
  else
    warn "File ${API_KEY_FILE} belum ditemukan."
    info "Pastikan service sudah berjalan pertama kali (cek: sudo openwa logs)."
  fi
}

cmd_port() {
  require_root "port"
  local new_port="${1:-}"
  if [[ -z "$new_port" ]]; then
    read -r -p "Masukkan Port NAT baru (1-65535): " new_port
  fi
  if ! [[ "$new_port" =~ ^[0-9]+$ ]] || (( new_port < 1 || new_port > 65535 )); then
    err "Port tidak valid: ${new_port} (harus angka 1-65535)."
    exit 1
  fi

  local old_port
  old_port="$(get_env_val PORT 2785)"
  local pub_ip
  pub_ip="$(detect_public_ip)"

  set_env_val "PORT" "$new_port"

  # Perbarui CORS_ORIGINS agar menyertakan port baru
  local old_cors
  old_cors="$(get_env_val CORS_ORIGINS "")"
  local new_cors="http://${pub_ip}:${new_port},http://localhost:${new_port},http://127.0.0.1:${new_port}"
  if [[ -n "$old_cors" ]]; then
    # Pertahankan domain https:// custom jika sebelumnya sudah diset
    local https_origins
    https_origins="$(echo "$old_cors" | tr ',' '\n' | grep -E '^https://' | paste -sd',' - || true)"
    if [[ -n "$https_origins" ]]; then
      new_cors="${new_cors},${https_origins}"
    fi
  fi
  set_env_val "CORS_ORIGINS" "$new_cors"

  # Update Quick Tunnel jika sedang dipakai
  if [[ -f "/etc/systemd/system/${QUICK_TUNNEL_SERVICE}.service" ]]; then
    sed -i "s|http://127.0.0.1:${old_port}|http://127.0.0.1:${new_port}|g" "/etc/systemd/system/${QUICK_TUNNEL_SERVICE}.service" || true
    systemctl daemon-reload
    if systemctl is-active --quiet "$QUICK_TUNNEL_SERVICE"; then
      systemctl restart "$QUICK_TUNNEL_SERVICE"
    fi
  fi

  if command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then
    ufw allow "${new_port}/tcp" >/dev/null 2>&1 || true
    info "UFW firewall dibuka untuk port ${new_port}/tcp."
  fi

  systemctl restart "$SERVICE_NAME"
  ok "Port OpenWA berhasil diubah dari ${old_port} ke ${new_port} dan service di-restart!"
  echo -e "Akses sekarang di: ${CYAN}http://${pub_ip}:${new_port}${NC}"
}

cmd_tunnel() {
  require_root "tunnel"
  local port
  port="$(get_env_val PORT 2785)"

  echo ""
  echo -e "${BOLD}=== Pengaturan Cloudflare Tunnel (HTTPS untuk VPS NAT) ===${NC}"
  echo "1) Pasang Managed Tunnel dengan Token (Domain sendiri di Cloudflare Zero Trust)"
  echo "2) Jalankan Quick Tunnel gratis (*.trycloudflare.com tanpa perlu domain)"
  echo "3) Matikan / Hapus Cloudflare Tunnel"
  echo "0) Batal"
  read -r -p "Pilih opsi [0-3]: " choice

  case "$choice" in
    1)
      install_cloudflared_binary
      read -r -p "Masukkan Cloudflare Tunnel Token (eyJhIjoi...): " cf_token
      cf_token="$(echo "$cf_token" | sed -E 's/.*--token[[:space:]]+//; s/[[:space:]]+//g')"
      if [[ -z "$cf_token" ]]; then
        err "Token tidak boleh kosong."
        exit 1
      fi
      read -r -p "Masukkan hostname publik tunnel Anda (contoh: wa.domainanda.com): " cf_domain
      cf_domain="$(echo "$cf_domain" | sed -E 's|^https?://||; s|/.*$||; s/[[:space:]]+//g')"

      systemctl disable --now "$QUICK_TUNNEL_SERVICE" 2>/dev/null || true
      cloudflared service uninstall 2>/dev/null || true
      cloudflared service install "$cf_token"
      systemctl enable --now cloudflared

      if [[ -n "$cf_domain" ]]; then
        local cur_cors
        cur_cors="$(get_env_val CORS_ORIGINS "")"
        if [[ "$cur_cors" != *"https://${cf_domain}"* ]]; then
          if [[ -n "$cur_cors" ]]; then
            set_env_val "CORS_ORIGINS" "${cur_cors},https://${cf_domain}"
          else
            set_env_val "CORS_ORIGINS" "https://${cf_domain}"
          fi
          systemctl restart "$SERVICE_NAME"
        fi
        echo ""
        ok "Cloudflare Managed Tunnel aktif!"
        info "Pastikan di dashboard Cloudflare Zero Trust -> Public Hostname:"
        echo -e "  Hostname : ${BOLD}${cf_domain}${NC}"
        echo -e "  Service  : ${BOLD}http://127.0.0.1:${port}${NC}"
      else
        ok "Cloudflare Managed Tunnel aktif! Arahkan Public Hostname ke http://127.0.0.1:${port}"
      fi
      ;;
    2)
      install_cloudflared_binary
      cloudflared service uninstall 2>/dev/null || true
      cat > "/etc/systemd/system/${QUICK_TUNNEL_SERVICE}.service" <<EOF
[Unit]
Description=Cloudflare Quick Tunnel for OpenWA
After=network-online.target ${SERVICE_NAME}.service
Wants=network-online.target

[Service]
Type=simple
ExecStart=/usr/local/bin/cloudflared tunnel --no-autoupdate --url http://127.0.0.1:${port}
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF
      systemctl daemon-reload
      systemctl enable --now "$QUICK_TUNNEL_SERVICE"
      info "Menunggu URL Quick Tunnel dibuat (5 detik)..."
      sleep 5
      local qt_url
      qt_url="$(journalctl -u "$QUICK_TUNNEL_SERVICE" --no-pager -n 50 2>/dev/null | grep -oE 'https://[a-zA-Z0-9-]+\.trycloudflare\.com' | tail -n1 || true)"
      ok "Quick Tunnel berjalan!"
      if [[ -n "$qt_url" ]]; then
        echo -e "URL HTTPS Publik : ${GREEN}${qt_url}${NC}"
      else
        info "Cek URL dengan perintah: journalctl -u ${QUICK_TUNNEL_SERVICE} -n 30"
      fi
      ;;
    3)
      systemctl disable --now "$QUICK_TUNNEL_SERVICE" 2>/dev/null || true
      rm -f "/etc/systemd/system/${QUICK_TUNNEL_SERVICE}.service"
      cloudflared service uninstall 2>/dev/null || true
      systemctl daemon-reload
      ok "Cloudflare Tunnel telah dimatikan."
      ;;
    *)
      info "Dibatalkan."
      ;;
  esac
}

cmd_update() {
  require_root "update"
  if [[ ! -d "${APP_DIR}/.git" ]]; then
    err "${APP_DIR} bukan git repository. Jalankan ulang installer jika ingin re-deploy."
    exit 1
  fi
  info "Menarik pembaruan kode dari GitHub..."
  local old_lock_hash=""
  local new_lock_hash=""
  [[ -f "${APP_DIR}/package-lock.json" ]] && old_lock_hash="$(sha256sum "${APP_DIR}/package-lock.json" | awk '{print $1}')"

  local branch
  branch="$(sudo -u "$APP_USER" git -C "$APP_DIR" rev-parse --abbrev-ref HEAD 2>/dev/null || echo "main")"
  sudo -u "$APP_USER" git -C "$APP_DIR" fetch --depth 1 origin "$branch"
  sudo -u "$APP_USER" git -C "$APP_DIR" reset --hard "origin/${branch}"

  [[ -f "${APP_DIR}/package-lock.json" ]] && new_lock_hash="$(sha256sum "${APP_DIR}/package-lock.json" | awk '{print $1}')"

  local total_mem_mb
  total_mem_mb="$(awk '/MemTotal|SwapTotal/ {sum += $2} END {print int(sum/1024)}' /proc/meminfo)"
  local build_heap=$(( total_mem_mb - 320 ))
  if (( build_heap < 1024 )); then
    build_heap=1024
  elif (( build_heap > 3072 )); then
    build_heap=3072
  fi

  info "Mem-build ulang OpenWA (NODE_OPTIONS max-old-space-size=${build_heap}MB)..."
  sudo -u "$APP_USER" env \
    HOME="${APP_DIR}" \
    OLD_LOCK="${old_lock_hash}" \
    NEW_LOCK="${new_lock_hash}" \
    PUPPETEER_SKIP_DOWNLOAD=true \
    NODE_OPTIONS="--max-old-space-size=${build_heap}" \
    bash -c "cd '${APP_DIR}' && if [[ \"\$OLD_LOCK\" != \"\$NEW_LOCK\" || ! -x node_modules/.bin/tsc || ! -x dashboard/node_modules/.bin/vite ]]; then npm ci --include=dev --no-audit --no-fund --fetch-retries=3; else echo '[INFO] Lockfile tidak berubah, melewati npm ci...'; fi && rm -rf dist && ./node_modules/.bin/tsc -p tsconfig.build.json --declaration false --sourceMap false --incremental false && (cd dashboard && ./node_modules/.bin/vite build) && OPENWA_SKIP_DASHBOARD_POSTINSTALL=1 npm prune --omit=dev && OPENWA_SKIP_DASHBOARD_POSTINSTALL=1 node scripts/postinstall.js && (node -e \"require('better-sqlite3')\" 2>/dev/null || (rm -rf node_modules/better-sqlite3/prebuilds && npm rebuild better-sqlite3 --build-from-source)) && rm -rf dashboard/node_modules && npm cache clean --force"

  if [[ -f "${APP_DIR}/scripts/openwa-nat-cli.sh" ]]; then
    cp "${APP_DIR}/scripts/openwa-nat-cli.sh" /usr/local/bin/openwa
    chmod +x /usr/local/bin/openwa
  fi

  systemctl restart "$SERVICE_NAME"
  ok "OpenWA berhasil diperbarui dan di-restart!"
}

cmd_backup() {
  require_root "backup"
  if [[ ! -x "${APP_DIR}/scripts/backup.sh" ]] && [[ ! -f "${APP_DIR}/scripts/backup.sh" ]]; then
    err "Script backup.sh tidak ditemukan di ${APP_DIR}/scripts/backup.sh"
    exit 1
  fi
  info "Menjalankan backup OpenWA..."
  sudo -u "$APP_USER" bash -c "cd '${APP_DIR}' && bash scripts/backup.sh"
}

cmd_help() {
  cat <<EOF
${BOLD}OpenWA NAT VPS CLI Helper${NC}

Penggunaan:
  sudo openwa status          Cek status service, port NAT, tunnel, & health check
  sudo openwa key             Tampilkan Admin API Key untuk login Dashboard
  sudo openwa logs            Lihat live log OpenWA (Ctrl+C untuk keluar)
  sudo openwa port <PORT>     Ubah port NAT OpenWA & restart otomatis
  sudo openwa tunnel          Setup / kelola Cloudflare Tunnel (Domain / Quick Tunnel)
  sudo openwa update          Tarik update terbaru dari GitHub & rebuild otomatis
  sudo openwa backup          Backup database SQLite & session WhatsApp
  sudo openwa restart         Restart service OpenWA
  sudo openwa stop            Hentikan service OpenWA
  sudo openwa start           Jalankan service OpenWA
EOF
}

case "${1:-status}" in
  status)  cmd_status ;;
  key)     cmd_key ;;
  logs)    journalctl -u "$SERVICE_NAME" -f -n 100 ;;
  port)    shift; cmd_port "${1:-}" ;;
  tunnel)  cmd_tunnel ;;
  update)  cmd_update ;;
  backup)  cmd_backup ;;
  restart) require_root "restart"; systemctl restart "$SERVICE_NAME"; ok "Service OpenWA di-restart." ;;
  stop)    require_root "stop"; systemctl stop "$SERVICE_NAME"; ok "Service OpenWA dihentikan." ;;
  start)   require_root "start"; systemctl start "$SERVICE_NAME"; ok "Service OpenWA dijalankan." ;;
  help|-h|--help) cmd_help ;;
  *)
    err "Subcommand tidak dikenal: $1"
    cmd_help
    exit 1
    ;;
esac
