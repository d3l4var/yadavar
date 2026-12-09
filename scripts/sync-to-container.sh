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
  --exclude='./backend/coverage' \
  --exclude='./backend/.env' \
  --exclude='./var' \
  .
incus file push "$TAR" "$C/tmp/yadavar-sync.tar.gz" >/dev/null
incus exec "$C" -- bash -lc "mkdir -p /srv/yadavar && tar -xzf /tmp/yadavar-sync.tar.gz -C /srv/yadavar && rm -f /tmp/yadavar-sync.tar.gz && chown -R ubuntu:ubuntu /srv/yadavar"
echo "synced $(find "$SRC" -type f -not -path '*/.git/*' -not -path '*/node_modules/*' | wc -l) files -> $C:/srv/yadavar"
