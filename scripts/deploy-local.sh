#!/usr/bin/env bash
# Build and (re)deploy Yadavar inside the container.
#
# The repository lives at /srv/yadavar inside the `yadavar` container and is the
# single working copy (git remote: origin). Run this from the repository root:
#
#   scripts/deploy-local.sh
#
# It installs deps when the lockfile changed, typechecks, builds both apps and
# restarts the API. Migrations are NOT applied here — run scripts/migrate.sh
# inside the container after deploying a migration (see 12_IMPLEMENTATION/README).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"

echo "==> backend: deps + prisma generate + typecheck + build"
cd "$ROOT/backend"
if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm ci --no-audit --no-fund
fi
npx prisma generate >/dev/null
npm run typecheck
rm -rf dist
npm run build >/dev/null
test -f dist/main.js

echo "==> frontend: deps + build"
cd "$ROOT/frontend"
if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm ci --no-audit --no-fund >/dev/null
fi
npm run build >/dev/null
test -f dist/index.html

echo "==> restarting service"
sudo systemctl restart yadavar-api
sudo systemctl reload nginx
for i in $(seq 1 30); do
  if curl -fsS -m 2 http://127.0.0.1:3000/health >/dev/null 2>&1; then
    curl -sS http://127.0.0.1:3000/health; echo
    curl -s -o /dev/null -w "web:%{http_code}\n" http://127.0.0.1/
    exit 0
  fi
  sleep 1
done
echo "health check failed" >&2
journalctl -u yadavar-api -n 30 --no-pager >&2
exit 1
