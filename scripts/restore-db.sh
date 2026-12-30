#!/usr/bin/env bash
# Restore a Yadavar dump into a database.
#
#   scripts/restore-db.sh <dump.sql.gz> [--to-live]
#
# Default target is a scratch database (`yadavar_restore_check`) that is dropped
# and recreated — a restore must never touch live data by accident. Restoring
# over the live database needs both `--to-live` and CONFIRM_RESTORE=yes.
set -euo pipefail
C="${CONTAINER:-yadavar}"
DUMP="${1:-}"
MODE="${2:-}"
LIVE_DB="yadavar"
SCRATCH_DB="${SCRATCH_DB:-yadavar_restore_check}"

if [ -z "$DUMP" ] || [ ! -f "$DUMP" ]; then
  echo "usage: $0 <dump.sql.gz> [--to-live]" >&2
  exit 2
fi

if [ "$MODE" = "--to-live" ]; then
  if [ "${CONFIRM_RESTORE:-}" != "yes" ]; then
    echo "refusing: restoring over the live database needs CONFIRM_RESTORE=yes" >&2
    exit 3
  fi
  TARGET="$LIVE_DB"
else
  TARGET="$SCRATCH_DB"
fi

# Verify the archive before it is used: a truncated dump restores partially and
# looks like success until a query fails. Compare hashes directly instead of
# `sha256sum -c`, which looks for the *recorded* filename — a renamed or copied
# backup would then fail (or pass) for the wrong reason.
if [ -f "${DUMP}.sha256" ]; then
  expected="$(cut -d' ' -f1 "${DUMP}.sha256")"
  actual="$(sha256sum "$DUMP" | cut -d' ' -f1)"
  if [ "$expected" != "$actual" ]; then
    echo "checksum mismatch — refusing to restore $DUMP" >&2
    exit 4
  fi
  echo "checksum: ok"
else
  echo "checksum: no sidecar for $DUMP (continuing)" >&2
fi

incus file push "$DUMP" "$C/tmp/restore.sql.gz" >/dev/null
incus exec "$C" -- bash -lc "
  set -euo pipefail
  # Creating/dropping a database is an ops action: the app role has no CREATEDB
  # (#59). The scratch database is owned by the migration role so the restore
  # (DDL) can run as that role; the live database is never recreated here.
  if [ '$TARGET' != '$LIVE_DB' ]; then
    . /srv/yadavar/scripts/db-creds.sh ops
    psql -h 127.0.0.1 -U \$PGUSER -d postgres -c 'DROP DATABASE IF EXISTS $TARGET' >/dev/null
    psql -h 127.0.0.1 -U \$PGUSER -d postgres -c 'CREATE DATABASE $TARGET OWNER yadavar_migrate' >/dev/null
  fi
  . /srv/yadavar/scripts/db-creds.sh migrate
  gunzip -c /tmp/restore.sql.gz | psql -h 127.0.0.1 -U \$PGUSER -d $TARGET -q -v ON_ERROR_STOP=0 > /tmp/restore.log 2>&1
  grep -c '^ERROR' /tmp/restore.log || true
"
incus exec "$C" -- rm -f /tmp/restore.sql.gz
echo "restored into: $TARGET"
