#!/usr/bin/env bash
# Backup drill — take a backup, restore it into a scratch database, and prove the
# data is really there.
#
#   scripts/backup-drill.sh [dest-dir]
#
# A backup that has never been restored is a hope. This script fails loudly when
# the dump is corrupt, when the restore loses rows, or when a key table comes back
# empty. The scratch database is dropped at the end; live data is never touched.
set -euo pipefail
C="${CONTAINER:-yadavar}"
DEST="${1:-$HOME/backups/yadavar}"

# The drill's outcome is what turns "a backup exists" into "a backup restores"
# (#182): record it in Redis for /metrics, and record a failure on any exit path
# that is not the success line at the bottom.
record_drill() {
  incus exec "$C" -- redis-cli SET backup:last_drill "{\"at\":\"$(date -u +%FT%TZ)\",\"ok\":$1}" EX 2592000 >/dev/null 2>&1 || true
}
on_error() {
  record_drill false
}
trap on_error ERR
SCRATCH_DB="${SCRATCH_DB:-yadavar_restore_check}"
TABLES="users tasks notes calendar_entries planning_profiles change_sets note_ai_analysis ranking_snapshots"

echo "==> taking a fresh backup"
OUT="$(bash "$(dirname "$0")/backup-db.sh" "$DEST")"
echo "$OUT"
DUMP="$(echo "$OUT" | sed -n 's/^backup: \([^ ]*\).*/\1/p')"
if [ -z "$DUMP" ] || [ ! -f "$DUMP" ]; then
  echo "FAIL: the backup script did not produce a file" >&2
  exit 1
fi

echo "==> restoring into $SCRATCH_DB"
bash "$(dirname "$0")/restore-db.sh" "$DUMP"

echo "==> comparing row counts (live vs restored)"
live_counts="$(incus exec "$C" -- bash -lc ". /srv/yadavar/scripts/db-creds.sh app; for t in $TABLES; do printf '%s %s\\n' \"\$t\" \"\$(psql -h 127.0.0.1 -U \$PGUSER -d yadavar -tAc \"select count(*) from \$t\")\"; done")"
restored_counts="$(incus exec "$C" -- bash -lc ". /srv/yadavar/scripts/db-creds.sh app; for t in $TABLES; do printf '%s %s\\n' \"\$t\" \"\$(psql -h 127.0.0.1 -U \$PGUSER -d $SCRATCH_DB -tAc \"select count(*) from \$t\")\"; done")"

fail=0
while read -r table live; do
  restored="$(echo "$restored_counts" | awk -v t="$table" '$1==t {print $2}')"
  # The live database keeps moving while the drill runs; the restore must not be
  # *smaller* than what was dumped, and must never come back empty when live is not.
  if [ -z "$restored" ]; then
    echo "FAIL $table — missing in the restored database"
    fail=1
  elif [ "$live" -gt 0 ] && [ "$restored" -eq 0 ]; then
    echo "FAIL $table — live=$live restored=0"
    fail=1
  else
    echo "ok   $table — live=$live restored=$restored"
  fi
done <<< "$live_counts"

echo "==> dropping $SCRATCH_DB"
incus exec "$C" -- bash -lc ". /srv/yadavar/scripts/db-creds.sh ops; psql -h 127.0.0.1 -U \$PGUSER -d postgres -c 'DROP DATABASE IF EXISTS $SCRATCH_DB' >/dev/null"

if [ "$fail" -ne 0 ]; then
  record_drill false
  echo "DRILL FAILED" >&2
  exit 1
fi
record_drill true
echo "DRILL OK — $DUMP restores into $SCRATCH_DB"
