#!/usr/bin/env bash
# One-time setup of the DandoEV server on a fresh Ubuntu 24.04 machine (AWS EC2).
# Safe to run again: each step checks what is already there.
#
#   sudo bash /srv/dandoev/app-a/deploy/aws/setup.sh <domain>
#   e.g.  sudo bash /srv/dandoev/app-a/deploy/aws/setup.sh 13-62-34-128.sslip.io
#   later sudo bash /srv/dandoev/current/deploy/aws/setup.sh api.dandoev.com
#
# Before running it, follow deploy/aws/README.md steps 1-3 (user, GitHub deploy key, first clone).
# It installs Node.js 24, nginx and a free HTTPS certificate, runs the app as a service that
# restarts by itself, pings /api/health every 5 minutes (this also starts the daily payment
# collection at the time set in Admin), and deploys new commits on the branch automatically.
set -euo pipefail

DOMAIN="${1:-}"
BASE=/srv/dandoev
ENV_DIR=/etc/dandoev
ENV_FILE=$ENV_DIR/app.env
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

[ "$(id -u)" -eq 0 ] || { echo "Run with sudo."; exit 1; }
[ -n "$DOMAIN" ] || { echo "Usage: sudo bash $0 <domain>   (e.g. 13-62-34-128.sslip.io)"; exit 1; }
id dandoev >/dev/null 2>&1 || { echo "The dandoev user is missing: do README step 1 first."; exit 1; }
[ -d "$BASE/app-a/.git" ] || { echo "$BASE/app-a is missing: do README step 3 first."; exit 1; }

step() { echo; echo "==> $*"; }

# --- Settings file -----------------------------------------------------------------------
if [ ! -f "$ENV_FILE" ]; then
  install -d -m 750 -o root -g dandoev "$ENV_DIR"
  cat > "$ENV_FILE" <<EOF
# DandoEV server settings. Paste every variable from Render (Dashboard -> dandoevapp ->
# Environment) below, one per line: NAME=value
# Put a value in single quotes if it has spaces, quotes, # or \$ in it:  NAME='a value'
# A multi-line value (a private key) goes on one line with \n where the line breaks were.
# Leave out PORT and HOSTNAME: this server sets them.

NEXT_PUBLIC_APP_URL=https://$DOMAIN
EOF
  chown root:dandoev "$ENV_FILE"; chmod 640 "$ENV_FILE"
  echo
  echo "Created $ENV_FILE. Fill it in:"
  echo "   sudo nano $ENV_FILE"
  echo "then run this script again."
  exit 0
fi
missing=""
for k in DATABASE_URL FIELD_ENCRYPTION_KEY NEXT_PUBLIC_APP_URL; do
  grep -qE "^${k}=." "$ENV_FILE" || missing="$missing $k"
done
[ -z "$missing" ] || { echo "Missing in $ENV_FILE:$missing"; echo "Add them (sudo nano $ENV_FILE) and run again."; exit 1; }
# Not saved in Admin -> Integrations today, so they must come from Render. Warn only: a few may be unused.
optional=""
for k in REDIS_URL UPSTASH_REDIS_REST_URL UPSTASH_REDIS_REST_TOKEN NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_SUPABASE_ANON_KEY \
         SUPABASE_SERVICE_ROLE_KEY INVOICE_LINK_SECRET PAYSTACK_SECRET_KEY TERMII_API_KEY TERMII_SENDER_ID \
         RESEND_API_KEY RESEND_FROM_EMAIL FCM_SERVICE_ACCOUNT_JSON; do
  grep -qE "^${k}=." "$ENV_FILE" || optional="$optional $k"
done
if ! grep -qxE "NEXT_PUBLIC_APP_URL=['\"]?https://$DOMAIN/?['\"]?" "$ENV_FILE"; then
  echo "WARNING: NEXT_PUBLIC_APP_URL in $ENV_FILE is not https://$DOMAIN (copied from Render?). Fix it, then: sudo dandoev-deploy"
fi
if [ -n "$optional" ]; then
  echo "WARNING: not in $ENV_FILE (check Render has them; copy any it has):$optional"
fi
chown root:dandoev "$ENV_FILE"; chmod 640 "$ENV_FILE"

# --- Swap (the build needs more than the 2 GB of memory) ------------------------------------
if ! swapon --show | grep -q /swapfile; then
  step "Adding 2 GB of swap"
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap -q /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi
avail_gb=$(df -BG --output=avail / | tail -1 | tr -dc 0-9)
if [ "$avail_gb" -lt 5 ]; then
  echo "WARNING: only ${avail_gb} GB of disk free. Two builds need about 5 GB: make the disk 20-30 GB"
  echo "(EC2 -> Volumes -> Modify volume; the free plan includes 30 GB), then: sudo growpart /dev/nvme0n1 1 && sudo resize2fs /dev/nvme0n1p1"
fi

# --- Packages ---------------------------------------------------------------------------
step "Installing nginx, certbot, git and Node.js 24"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq nginx certbot python3-certbot-nginx git curl ca-certificates >/dev/null
if ! node -v 2>/dev/null | grep -q '^v24\.'; then
  curl -fsSL https://deb.nodesource.com/setup_24.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
echo "node $(node -v), npm $(npm -v)"
timedatectl set-timezone Africa/Lagos || true

# --- Deploy script, service, scheduled jobs -----------------------------------------------
step "Installing the app service and scheduled jobs"
sudo -u dandoev git -C "$BASE/app-a" remote get-url origin > "$BASE/repo"
[ -f "$BASE/branch" ] || sudo -u dandoev git -C "$BASE/app-a" rev-parse --abbrev-ref HEAD > "$BASE/branch"
install -m 755 "$HERE/deploy.sh" /usr/local/bin/dandoev-deploy

cat > /etc/systemd/system/dandoev.service <<EOF
[Unit]
Description=DandoEV website, API and background workers
After=network-online.target
Wants=network-online.target

[Service]
User=dandoev
WorkingDirectory=$BASE/current
Environment=NODE_ENV=production PORT=3000 HOSTNAME=127.0.0.1 NODE_OPTIONS=--max-old-space-size=1024
ExecStart=/usr/bin/node --env-file=$ENV_FILE node_modules/next/dist/bin/next start -H 127.0.0.1 -p 3000
Restart=always
RestartSec=5
TimeoutStopSec=20

[Install]
WantedBy=multi-user.target
EOF
systemctl daemon-reload
systemctl enable -q dandoev

cat > /etc/cron.d/dandoev <<'EOF'
# Health ping: keeps an eye on the app and starts the daily collection at the time set in Admin.
*/5 * * * * root curl -fsS -m 60 -o /dev/null http://127.0.0.1:3000/api/health
# Deploy new commits on the branch.
*/5 * * * * root /usr/local/bin/dandoev-deploy --if-changed >> /var/log/dandoev-deploy.log 2>&1
EOF
cat > /etc/logrotate.d/dandoev <<'EOF'
/var/log/dandoev-deploy.log { weekly rotate 8 compress missingok notifempty }
EOF

# --- nginx and HTTPS ----------------------------------------------------------------------
step "Setting up nginx for $DOMAIN"
cat > /etc/nginx/sites-available/dandoev <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN;

    client_max_body_size 25m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection \$connection_upgrade;
        proxy_read_timeout 300s;
        proxy_send_timeout 300s;
    }
}
EOF
cat > /etc/nginx/conf.d/dandoev-upgrade.conf <<'EOF'
map $http_upgrade $connection_upgrade { default upgrade; '' close; }
EOF
ln -sfn /etc/nginx/sites-available/dandoev /etc/nginx/sites-enabled/dandoev
rm -f /etc/nginx/sites-enabled/default
nginx -t -q
systemctl reload nginx

step "Getting a free HTTPS certificate for $DOMAIN"
if certbot --nginx -d "$DOMAIN" --non-interactive --agree-tos --register-unsafely-without-email --redirect -q; then
  echo "HTTPS is on."
else
  echo "WARNING: no certificate yet. Check that the AWS security group allows ports 80 and 443"
  echo "from anywhere and that $DOMAIN points to this server, then run this script again."
fi

# --- First build ------------------------------------------------------------------------
if [ ! -L "$BASE/current" ]; then
  step "First build (10-15 minutes)"
  /usr/local/bin/dandoev-deploy | tee -a /var/log/dandoev-deploy.log
else
  systemctl restart dandoev
fi

echo
echo "Done. Check: https://$DOMAIN/api/health"
echo "Logs:   journalctl -u dandoev -f        Deploys: tail -f /var/log/dandoev-deploy.log"
echo "Deploy now: sudo dandoev-deploy"
