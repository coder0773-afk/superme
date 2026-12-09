#!/usr/bin/env bash
# One-time preparation of a fresh EC2 instance (Amazon Linux 2023 or Ubuntu 22.04/24.04) for Super Me.
# Run from the folder that holds compose.yml, as root:   sudo bash setup.sh
#
# What it does (each step is skipped if already done, so it is safe to run again):
#   1. installs Docker and the Compose plugin, and caps container log size;
#   2. adds 2 GB of swap (a t3.micro has 1 GB of memory);
#   3. installs the files into /opt/superme and creates .env from env.example with fresh random secrets;
#   4. installs a systemd timer that runs backup.sh every night.
# It does not open any port: that is the EC2 security group's job (docs/ops/SINGLE_SERVER.md).
set -euo pipefail

[ "$(id -u)" = 0 ] || { echo "Run as root: sudo bash setup.sh"; exit 1; }
SRC="$(cd "$(dirname "$0")" && pwd)"
DEST=/opt/superme
. /etc/os-release

echo "== 1. Docker"
if ! command -v docker >/dev/null; then
  case "$ID" in
    amzn) dnf install -y docker ;;
    ubuntu) apt-get update -y && apt-get install -y docker.io ;;
    *) echo "Unsupported OS: $ID (use Amazon Linux 2023 or Ubuntu)"; exit 1 ;;
  esac
fi
if ! docker compose version >/dev/null 2>&1; then
  case "$ID" in
    ubuntu) apt-get install -y docker-compose-v2 ;;
    amzn)
      # Not packaged on Amazon Linux 2023: the pinned release binary, checked against its published checksum.
      V=v2.29.7; A=$(uname -m); [ "$A" = aarch64 ] || A=x86_64
      mkdir -p /usr/local/lib/docker/cli-plugins && cd /usr/local/lib/docker/cli-plugins
      curl -fsSLo docker-compose "https://github.com/docker/compose/releases/download/$V/docker-compose-linux-$A"
      curl -fsSLo docker-compose.sha256 "https://github.com/docker/compose/releases/download/$V/docker-compose-linux-$A.sha256"
      echo "$(cut -d' ' -f1 docker-compose.sha256)  docker-compose" | sha256sum -c -
      chmod +x docker-compose && rm docker-compose.sha256 && cd - >/dev/null ;;
  esac
fi
# Rotate container logs (10 MB x 3 per container) so they cannot fill the 8 GB disk.
if [ ! -f /etc/docker/daemon.json ]; then
  mkdir -p /etc/docker
  printf '{\n  "log-driver": "json-file",\n  "log-opts": { "max-size": "10m", "max-file": "3" }\n}\n' > /etc/docker/daemon.json
fi
systemctl enable --now docker
systemctl restart docker
docker compose version

echo "== 2. Swap"
if ! swapon --show | grep -q .; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
  sysctl -w vm.swappiness=10 >/dev/null && echo 'vm.swappiness=10' > /etc/sysctl.d/90-superme-swap.conf
fi
swapon --show

echo "== 3. Files and secrets"
install -d -m 755 "$DEST"
for f in compose.yml Caddyfile env.example update.sh backup.sh; do install -m 644 "$SRC/$f" "$DEST/$f"; done
chmod 755 "$DEST/update.sh" "$DEST/backup.sh"
if [ ! -f "$DEST/.env" ]; then install -m 600 "$DEST/env.example" "$DEST/.env"; fi
chmod 600 "$DEST/.env"
for k in POSTGRES_PASSWORD REDIS_PASSWORD COOKIE_SECRET OTP_HMAC_KEY REVALIDATE_SECRET; do
  if grep -q "^$k=$" "$DEST/.env"; then
    sed -i "s|^$k=$|$k=$(openssl rand -hex 32)|" "$DEST/.env"
    echo "generated $k"
  fi
done

echo "== 4. Nightly backup timer"
cat > /etc/systemd/system/superme-backup.service <<EOF
[Unit]
Description=Super Me database backup
Requires=docker.service
After=docker.service
[Service]
Type=oneshot
WorkingDirectory=$DEST
ExecStart=$DEST/backup.sh
EOF
cat > /etc/systemd/system/superme-backup.timer <<'EOF'
[Unit]
Description=Nightly Super Me database backup
[Timer]
OnCalendar=*-*-* 20:30:00 UTC
Persistent=true
RandomizedDelaySec=10m
[Install]
WantedBy=timers.target
EOF
systemctl daemon-reload
systemctl enable --now superme-backup.timer

echo
echo "Done. Next: edit $DEST/.env (SITE_HOST, TURNSTILE_SECRET, ANTHROPIC_API_KEY, EMAIL_FROM, BACKUP_BUCKET),"
echo "log in to the image registry, then run: sudo $DEST/update.sh <commit-sha>   (docs/ops/SINGLE_SERVER.md)"
