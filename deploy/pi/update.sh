#!/usr/bin/env bash
# MedTrack auto-update: run by medtrack-update.timer every few minutes.
# If GitHub's main branch has new commits, it installs, tests and builds them,
# restarts the server and checks it's healthy. If any step fails, it goes back
# to the version that was running, so a bad commit never takes reminders down.
set -euo pipefail

APP_DIR="${MEDTRACK_DIR:-$HOME/medtrack}"
BRANCH="${MEDTRACK_BRANCH:-main}"
SERVICE="${MEDTRACK_SERVICE:-medtrack}"
PORT="${MEDTRACK_PORT:-8787}"
RESTART_CMD="${MEDTRACK_RESTART_CMD:-sudo -n systemctl restart $SERVICE}"
HEALTH_URL="${MEDTRACK_HEALTH_URL:-http://localhost:$PORT/api/health}"

log() { echo "[medtrack-update] $*"; }

# Only one update at a time.
exec 9>"${TMPDIR:-/tmp}/medtrack-update.lock"
flock -n 9 || { log "another update is running"; exit 0; }

cd "$APP_DIR"
git fetch --quiet origin "$BRANCH"
OLD=$(git rev-parse HEAD)
NEW=$(git rev-parse "origin/$BRANCH")
if [ "$OLD" = "$NEW" ] && [ "${1:-}" != "--force" ]; then
  exit 0
fi
# Don't retry a commit that already failed; wait for the next push.
FAILED_FILE="$APP_DIR/.git/medtrack-failed-commit"
if [ "${1:-}" != "--force" ] && [ -f "$FAILED_FILE" ] && [ "$(cat "$FAILED_FILE")" = "$NEW" ]; then
  exit 0
fi
log "updating ${OLD:0:7} -> ${NEW:0:7}"

# Chained with && on purpose: set -e is ignored inside a function called with ||.
build() {
  npm install --no-audit --no-fund --loglevel=error &&
  npm run --silent typecheck &&
  npm test --silent &&
  npm run --silent build
}

healthy() {
  for _ in $(seq 1 30); do
    if curl -fsS --max-time 3 "$HEALTH_URL" >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  return 1
}

rollback() {
  log "update to ${NEW:0:7} failed: going back to ${OLD:0:7} (it won't be retried; push a fix, or run with --force)"
  echo "$NEW" > "$FAILED_FILE"
  git reset --quiet --hard "$OLD"
  build || log "WARNING: rebuilding ${OLD:0:7} also failed"
  $RESTART_CMD || true
  if healthy; then log "back on ${OLD:0:7}"; else log "WARNING: server is not healthy after rollback"; fi
  exit 1
}

# server/.env and server/data/ are git-ignored, so this keeps your settings and data.
git reset --quiet --hard "$NEW"
build || rollback
$RESTART_CMD || rollback
healthy || rollback
rm -f "$FAILED_FILE"
log "now running ${NEW:0:7}: $(git log -1 --format=%s)"
