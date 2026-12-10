#!/usr/bin/env bash
# Sync the host working copy into the Incus container build/deploy tree.
# Usage: scripts/sync-to-container.sh [container-name]   (default: yadavar)
set -euo pipefail
C="${1:-yadavar}"
SRC="$(cd "$(dirname "$0")/.." && pwd)"
TAR="$(mktemp /tmp/yadavar-sync-XXXXXX.tar.gz)"
trap 'rm -f "$TAR"' EXIT
tar -czf "$TAR" -C "$SRC" \
  --exclude=./.git \
  --exclude=./node_modules \
  --exclude='./backend/node_modules' \
  --exclude='./frontend/node_modules' \
  --exclude='./backend/dist' \
  --exclude='./frontend/dist' \
  --exclude='./frontend/test-results' \
  --exclude='./frontend/playwright-report' \
  --exclude='./frontend/.playwright' \
  --exclude='./backend/coverage' \
  --exclude='./backend/.env' \
  --exclude='./var' \
  .
incus file push "$TAR" "$C/tmp/yadavar-sync.tar.gz" >/dev/null
# Mirror the source trees instead of extracting over them: `tar -x` never deletes,
# so a module removed on the host kept compiling inside the container and the
# review reported errors from files that no longer exist. Only source directories
# are replaced — node_modules, dist and .env are left alone.
incus exec "$C" -- bash -lc "set -e
  rm -rf /srv/yadavar/backend/src /srv/yadavar/backend/prisma /srv/yadavar/backend/test \
         /srv/yadavar/frontend/src /srv/yadavar/frontend/e2e \
         /srv/yadavar/scripts /srv/yadavar/deploy
  mkdir -p /srv/yadavar
  tar -xzf /tmp/yadavar-sync.tar.gz -C /srv/yadavar
  rm -f /tmp/yadavar-sync.tar.gz
  chown -R ubuntu:ubuntu /srv/yadavar"
echo "synced $(find "$SRC" -type f -not -path '*/.git/*' -not -path '*/node_modules/*' | wc -l) files -> $C:/srv/yadavar"
