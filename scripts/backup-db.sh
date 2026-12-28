#!/usr/bin/env bash
# PostgreSQL backup per Runbook & Deployment §7 — runs on the host, pulls a dump out of the container.
# Usage: scripts/backup-db.sh [dest-dir]   (default: ~/backups/yadavar)
#
# Every dump gets a `.sha256` sidecar: a backup nobody verified is a hope, and a
# silent corruption is only discovered on the day it is needed.
set -euo pipefail
C="${CONTAINER:-yadavar}"
DEST="${1:-$HOME/backups/yadavar}"
STAMP="$(date +%Y%m%d_%H%M%S)"
FILE="yadavar_${STAMP}.sql.gz"
mkdir -p "$DEST"
incus exec "$C" -- bash -lc ". /srv/yadavar/scripts/db-creds.sh app; pg_dump -h 127.0.0.1 -U \$PGUSER -d yadavar --no-owner --clean --if-exists | gzip -9 > /tmp/${FILE}"
incus file pull "$C/tmp/${FILE}" "$DEST/${FILE}" >/dev/null
incus exec "$C" -- rm -f "/tmp/${FILE}"
# Checksum on the host, where the file lives.
( cd "$DEST" && sha256sum "${FILE}" > "${FILE}.sha256" )
# keep 30 days (Runbook §7.1) — the sidecar goes with its dump
find "$DEST" -name 'yadavar_*.sql.gz' -mtime +30 -delete
find "$DEST" -name 'yadavar_*.sql.gz.sha256' -mtime +30 -delete
echo "backup: $DEST/${FILE} ($(du -h "$DEST/${FILE}" | cut -f1)) sha256=$(cut -d' ' -f1 "$DEST/${FILE}.sha256")"
