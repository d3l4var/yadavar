#!/usr/bin/env bash
# Build and (re)deploy Yadavar inside the Incus container.
# Usage: scripts/deploy.sh [container]   (host-side; syncs, builds both apps, restarts services)
set -euo pipefail
C="${1:-yadavar}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

echo "== sync host working copy -> $C:/srv/yadavar"
"$ROOT/scripts/sync-to-container.sh" "$C" >/dev/null

echo "== backend: prisma generate + build"
incus exec "$C" -- runuser -u ubuntu -- bash -lc 'cd /srv/yadavar/backend && npx prisma generate >/dev/null && npm run build'

echo "== frontend: build"
incus exec "$C" -- runuser -u ubuntu -- bash -lc 'cd /srv/yadavar/frontend && npm run build'

echo "== restart services"
incus exec "$C" -- systemctl restart yadavar-api
incus exec "$C" -- systemctl reload nginx
sleep 5

echo "== verify"
incus exec "$C" -- bash -lc 'systemctl is-active yadavar-api nginx; curl -s -m 5 localhost/health; echo; curl -s -o /dev/null -w "web:%{http_code}\n" localhost/'
