#!/usr/bin/env bash
# Build the latest DandoEV code and switch the live server to it.
#
#   sudo dandoev-deploy               build the deploy branch now
#   sudo dandoev-deploy --if-changed  only if GitHub has a newer commit (cron runs this every 5 min)
#
# Two checkouts take turns (app-a, app-b). The new code is built in the one that isn't live,
# so the site keeps running during the build; then /srv/dandoev/current is pointed at it and
# the app restarts (about 10 seconds). If the new version doesn't answer /api/health, the
# previous one is put back. A commit whose build fails is not tried again until a newer one.
set -euo pipefail

BASE=/srv/dandoev
ENV_FILE=/etc/dandoev/app.env
BRANCH=$(cat "$BASE/branch" 2>/dev/null || echo main)
REPO=$(cat "$BASE/repo")

exec 9>/run/lock/dandoev-deploy.lock
flock -n 9 || { echo "Another deploy is running."; exit 0; }

as_app() { sudo -u dandoev -H "$@"; }
log() { echo "$(date '+%F %T') $*"; }

cur=$(readlink -f "$BASE/current" 2>/dev/null || true)
[ -d "$cur" ] || cur=""
next="$BASE/app-a"
[ "$cur" = "$BASE/app-a" ] && next="$BASE/app-b"

[ -d "$next/.git" ] || as_app git clone -q --branch "$BRANCH" "$REPO" "$next"
as_app git -C "$next" fetch -q origin "$BRANCH"
want=$(as_app git -C "$next" rev-parse FETCH_HEAD)

if [ "${1:-}" = "--if-changed" ]; then
  if [ -n "$cur" ] && [ "$(as_app git -C "$cur" rev-parse HEAD)" = "$want" ]; then exit 0; fi
  if [ "$(cat "$BASE/failed" 2>/dev/null)" = "$want" ]; then exit 0; fi
fi

log "Building ${want:0:7} ($BRANCH) in $next"
as_app git -C "$next" checkout -q --force --detach "$want"
as_app git -C "$next" clean -qfdx -e node_modules
if ! as_app bash -c "cd '$next' && npm ci --include=dev --no-audit --no-fund --loglevel=error && node --env-file='$ENV_FILE' scripts/build.js"; then
  echo "$want" > "$BASE/failed"
  log "Build of ${want:0:7} FAILED; the live site was not changed."
  exit 1
fi

ln -sfn "$next" "$BASE/current"
systemctl restart dandoev
for _ in $(seq 1 45); do
  sleep 2
  if curl -fsS -m 5 -o /dev/null http://127.0.0.1:3000/api/health; then
    rm -f "$BASE/failed"
    log "Live: ${want:0:7}"
    exit 0
  fi
done

echo "$want" > "$BASE/failed"
if [ -n "$cur" ]; then
  log "${want:0:7} did not start; putting the previous version back."
  ln -sfn "$cur" "$BASE/current"
  systemctl restart dandoev
else
  log "${want:0:7} did not start. See: journalctl -u dandoev -n 100"
fi
exit 1
