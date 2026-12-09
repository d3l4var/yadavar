#!/usr/bin/env bash
# PostgreSQL backup per Runbook & Deployment §7 — runs on the host, pulls a dump out of the container.
# Usage: scripts/backup-db.sh [dest-dir]   (default: ~/backups/yadavar)
set -euo pipefail
C="${CONTAINER:-yadavar}"
DEST="${1:-$HOME/backups/yadavar}"
STAMP="$(date +%Y%m%d_%H%M%S)"
mkdir -p "$DEST"
incus exec "$C" -- bash -lc "PGPASSWORD=yadavar_dev_pw pg_dump -h 127.0.0.1 -U yadavar -d yadavar --no-owner --clean --if-exists | gzip -9 > /tmp/yadavar_${STAMP}.sql.gz"
incus file pull "$C/tmp/yadavar_${STAMP}.sql.gz" "$DEST/yadavar_${STAMP}.sql.gz" >/dev/null
incus exec "$C" -- rm -f "/tmp/yadavar_${STAMP}.sql.gz"
# keep 30 days (Runbook §7.1)
find "$DEST" -name 'yadavar_*.sql.gz' -mtime +30 -delete
echo "backup: $DEST/yadavar_${STAMP}.sql.gz ($(du -h "$DEST/yadavar_${STAMP}.sql.gz" | cut -f1))"
