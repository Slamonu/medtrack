#!/usr/bin/env bash
# One-time MedTrack setup for a Raspberry Pi (Raspberry Pi OS / Debian).
#   curl -fsSL https://raw.githubusercontent.com/Slamonu/medtrack/main/deploy/pi/install.sh | bash
# Safe to run again: it keeps an existing server/.env and data.
# After this, the Pi follows GitHub by itself (see docs/hosting.md).
set -euo pipefail

REPO_URL="${MEDTRACK_REPO:-https://github.com/Slamonu/medtrack.git}"
BRANCH="${MEDTRACK_BRANCH:-main}"
APP_DIR="${MEDTRACK_DIR:-$HOME/medtrack}"
APP_USER="$(id -un)"
INTERVAL="${MEDTRACK_UPDATE_EVERY:-5min}"

say() { printf '\n\033[1m==> %s\033[0m\n' "$*"; }

if [ "$APP_USER" = "root" ]; then
  echo "Run this as your normal user (it uses sudo when needed), not as root." >&2
  exit 1
fi

say "Installing git, curl and Node.js 22"
sudo apt-get update -qq
sudo apt-get install -y -qq git curl openssl ca-certificates
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y -qq nodejs
fi
node --version

say "Getting the code into $APP_DIR"
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" fetch --quiet origin "$BRANCH"
  git -C "$APP_DIR" reset --quiet --hard "origin/$BRANCH"
else
  git clone --quiet --branch "$BRANCH" "$REPO_URL" "$APP_DIR"
fi
cd "$APP_DIR"

say "Installing packages and building the app (a few minutes on a Pi)"
npm install --no-audit --no-fund --loglevel=error
npm run --silent build

ENV_FILE="$APP_DIR/server/.env"
if [ ! -f "$ENV_FILE" ]; then
  say "Creating server/.env with new keys"
  cp server/.env.example "$ENV_FILE"
  KEYS="$(npm run --silent vapid)"
  PUB="$(echo "$KEYS" | sed -n 's/^VAPID_PUBLIC_KEY=//p')"
  PRIV="$(echo "$KEYS" | sed -n 's/^VAPID_PRIVATE_KEY=//p')"
  TOKEN="$(openssl rand -hex 24)"
  sed -i \
    -e "s|^VAPID_PUBLIC_KEY=.*|VAPID_PUBLIC_KEY=$PUB|" \
    -e "s|^VAPID_PRIVATE_KEY=.*|VAPID_PRIVATE_KEY=$PRIV|" \
    -e "s|^VAPID_SUBJECT=.*|VAPID_SUBJECT=https://github.com/Slamonu/medtrack|" \
    -e "s|^ACCESS_TOKEN=.*|ACCESS_TOKEN=$TOKEN|" \
    "$ENV_FILE"
  chmod 600 "$ENV_FILE"
else
  say "Keeping your existing server/.env"
fi

say "Installing the systemd services"
SYSTEMCTL="$(command -v systemctl)"
NPM="$(command -v npm)"

sudo tee /etc/systemd/system/medtrack.service >/dev/null <<UNIT
[Unit]
Description=MedTrack reminder server
After=network-online.target
Wants=network-online.target

[Service]
User=$APP_USER
WorkingDirectory=$APP_DIR/server
ExecStart=$NPM start
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
UNIT

sudo tee /etc/systemd/system/medtrack-update.service >/dev/null <<UNIT
[Unit]
Description=Update MedTrack from GitHub
After=network-online.target
Wants=network-online.target

[Service]
Type=oneshot
User=$APP_USER
Environment=MEDTRACK_DIR=$APP_DIR
Environment=MEDTRACK_BRANCH=$BRANCH
Environment=HOME=$HOME
Environment=PATH=$(dirname "$NPM"):/usr/local/bin:/usr/bin:/bin
ExecStart=/bin/bash $APP_DIR/deploy/pi/update.sh
UNIT

sudo tee /etc/systemd/system/medtrack-update.timer >/dev/null <<UNIT
[Unit]
Description=Check GitHub for MedTrack updates every $INTERVAL

[Timer]
OnBootSec=2min
OnUnitActiveSec=$INTERVAL
RandomizedDelaySec=30
Persistent=true

[Install]
WantedBy=timers.target
UNIT

# Let the updater restart the server, and nothing else, without a password.
echo "$APP_USER ALL=(root) NOPASSWD: $SYSTEMCTL restart medtrack" | sudo tee /etc/sudoers.d/medtrack-update >/dev/null
sudo chmod 440 /etc/sudoers.d/medtrack-update
sudo visudo -cf /etc/sudoers.d/medtrack-update >/dev/null

sudo systemctl daemon-reload
sudo systemctl enable --now medtrack.service
sudo systemctl restart medtrack.service
sudo systemctl enable --now medtrack-update.timer

say "Checking the server"
for _ in $(seq 1 30); do
  curl -fsS --max-time 3 http://localhost:8787/api/health >/dev/null 2>&1 && break
  sleep 2
done
if curl -fsS --max-time 3 http://localhost:8787/api/health >/dev/null 2>&1; then
  echo "MedTrack is running on http://localhost:8787"
else
  echo "The server didn't answer yet. Check: journalctl -u medtrack -n 50" >&2
fi

cat <<DONE

Done. The Pi now checks GitHub every $INTERVAL and updates itself.
  Your access token (enter it in the app's Settings):
    $(sed -n 's/^ACCESS_TOKEN=//p' "$ENV_FILE")
  Update log:      journalctl -u medtrack-update -f
  Update now:      sudo systemctl start medtrack-update
  Server log:      journalctl -u medtrack -f

Next: give it an HTTPS address with Tailscale Funnel (docs/hosting.md, step 3).
DONE
