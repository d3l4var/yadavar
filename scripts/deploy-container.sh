#!/usr/bin/env bash
# Build and (re)deploy the Yadavar API inside the Incus container.
# Usage: scripts/deploy-container.sh [container-name]   (default: yadavar)
set -euo pipefail
C="${1:-yadavar}"

echo "==> syncing working tree -> $C:/srv/yadavar"
"$(cd "$(dirname "$0")" && pwd)/sync-to-container.sh" "$C"

echo "==> installing dependencies (npm ci when lockfile changed)"
incus exec "$C" -- bash -lc '
set -euo pipefail
cd /srv/yadavar/backend
if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm ci --no-audit --no-fund
fi
npx prisma generate >/dev/null
'

echo "==> typecheck + build"
incus exec "$C" -- bash -lc '
set -euo pipefail
cd /srv/yadavar/backend
npx tsc --noEmit
rm -rf dist
npm run build >/dev/null
test -f dist/main.js
'

# The web app is served by nginx from frontend/dist, so a deploy that skips this
# step leaves the browser on an old bundle while the API is already new.
echo "==> frontend build"
incus exec "$C" -- bash -lc '
set -euo pipefail
cd /srv/yadavar/frontend
if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm ci --no-audit --no-fund >/dev/null
fi
npm run build >/dev/null
test -f dist/index.html
'

echo "==> restarting service"
incus exec "$C" -- bash -lc '
set -euo pipefail
systemctl restart yadavar-api
for i in $(seq 1 30); do
  if curl -fsS -m 2 http://127.0.0.1:3000/health >/dev/null 2>&1; then
    curl -sS http://127.0.0.1:3000/health; echo; exit 0
  fi
  sleep 1
done
echo "health check failed" >&2
journalctl -u yadavar-api -n 30 --no-pager >&2
exit 1
'
