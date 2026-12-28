#!/usr/bin/env bash
# Repair the migration ledger when the database is ahead of it.
#
# Every migration is applied with scripts/migrate.sh, which writes the DDL and
# its schema_migrations row in one transaction. DDL applied by hand (or by a
# `prisma db push`) leaves the database ahead of the ledger: the objects exist
# but there is no row, and the next migrate.sh run dies on "already exists".
#
# For each migration directory that has no ledger row this script tries to
# apply it exactly the way migrate.sh does (DDL + ledger row, one transaction).
# If that fails *only* because the objects already exist (SQLSTATE 42P07 /
# 42701 / 42710 / 42723), it rolls back and records the ledger row with the
# file checksum instead. Any other error aborts without changing anything.
#
# Usage:  set -a && . backend/.env && set +a && bash scripts/repair-migration-ledger.sh
#         bash scripts/repair-migration-ledger.sh --check   # exit 1 if out of sync

set -euo pipefail

cd "$(dirname "$0")/.."
MIGRATIONS_DIR="${MIGRATIONS_DIR:-backend/prisma/migrations}"
CHECK_ONLY=0
[ "${1:-}" = "--check" ] && CHECK_ONLY=1

PSQL=(psql -v ON_ERROR_STOP=1 -q)
if [ -n "${DATABASE_URL:-}" ]; then
  PSQL+=(--dbname "${DATABASE_URL%%\?*}")
else
  PSQL+=(-h "${PGHOST:-127.0.0.1}" -U "${PGUSER:-yadavar}" -d "${PGDATABASE:-yadavar}")
fi

if [ "$("${PSQL[@]}" -tAc "SELECT to_regclass('public.schema_migrations') IS NOT NULL")" != "t" ]; then
  echo "schema_migrations does not exist — run scripts/migrate.sh first" >&2
  exit 1
fi

missing=0
backfilled=0
applied=0
for dir in $(ls -1d "${MIGRATIONS_DIR}"/*/ | sort); do
  name=$(basename "$dir")
  file="${dir}/migration.sql"
  [ -f "$file" ] || continue

  if [ "$("${PSQL[@]}" -tAc "SELECT 1 FROM schema_migrations WHERE version='${name}'")" = "1" ]; then
    continue
  fi
  missing=$((missing + 1))
  echo "==> missing ledger row: ${name}"

  if [ "${CHECK_ONLY}" -eq 1 ]; then
    continue
  fi

  checksum=$(sha256sum "$file" | cut -c1-64)
  errfile=$(mktemp)
  if { cat "$file"; printf "\nINSERT INTO schema_migrations (version, name, checksum) VALUES ('%s','%s','%s');\n" "$name" "$name" "$checksum"; } \
      | "${PSQL[@]}" -1 -f - >/dev/null 2>"$errfile"; then
    echo "    applied now (DDL + ledger)"
    applied=$((applied + 1))
  elif grep -qE "already exists|duplicate key value|already an enum value" "$errfile"; then
    echo "    objects already present — recording the ledger row only"
    "${PSQL[@]}" -1 -c "INSERT INTO schema_migrations (version, name, checksum) VALUES ('${name}','${name}','${checksum}');" >/dev/null
    backfilled=$((backfilled + 1))
  else
    echo "    failed for a reason other than an existing object:" >&2
    sed -n '1,10p' "$errfile" >&2
    rm -f "$errfile"
    exit 1
  fi
  rm -f "$errfile"
done

if [ "${CHECK_ONLY}" -eq 1 ]; then
  if [ "${missing}" -gt 0 ]; then
    echo "MIGRATION LEDGER OUT OF SYNC — ${missing} migration(s) missing from schema_migrations" >&2
    exit 1
  fi
  echo "MIGRATION LEDGER OK — schema_migrations matches ${MIGRATIONS_DIR}"
  exit 0
fi

if [ "${missing}" -eq 0 ]; then
  echo "==> ledger already in sync"
else
  echo "==> ${missing} missing: ${applied} applied, ${backfilled} backfilled"
fi
