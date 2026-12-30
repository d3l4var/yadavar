#!/usr/bin/env bash
# Applies prisma/migrations/*/migration.sql in order, exactly once each.
#
# The project applies DDL with psql (no Docker, no prisma migrate engine), so
# this runner keeps the ledger that 0001_init itself defines:
#   schema_migrations (id, version, name, checksum, applied_at)
#
# Three starting points are supported:
#   * empty database            → 0001 is applied (it creates the ledger)
#   * existing schema, no ledger→ 0001 is recorded as applied, the rest applied
#   * ledger present            → only the missing migrations are applied
set -euo pipefail

cd "$(dirname "$0")/.."
MIGRATIONS_DIR="${MIGRATIONS_DIR:-backend/prisma/migrations}"

PSQL=(psql -v ON_ERROR_STOP=1 -q)
if [ -n "${MIGRATION_DATABASE_URL:-}" ]; then
  # DDL runs as the migration role (it owns the schema); the runtime role is
  # DML-only since #179 item 4.
  PSQL+=(--dbname "${MIGRATION_DATABASE_URL%%\?*}")
elif [ -n "${DATABASE_URL:-}" ]; then
  # Prisma appends ?schema=public, which libpq rejects.
  PSQL+=(--dbname "${DATABASE_URL%%\?*}")
else
  PSQL+=(-h "${PGHOST:-127.0.0.1}" -U "${PGUSER:-yadavar}" -d "${PGDATABASE:-yadavar}")
fi

has_ledger=$("${PSQL[@]}" -tAc "SELECT to_regclass('public.schema_migrations') IS NOT NULL")
tables=$("${PSQL[@]}" -tAc "SELECT count(*) FROM information_schema.tables
  WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name <> 'schema_migrations'")

if [ "$has_ledger" != "t" ] && [ "$tables" -gt 0 ]; then
  echo "==> existing schema without a ledger — creating schema_migrations"
  "${PSQL[@]}" -c 'CREATE TABLE IF NOT EXISTS schema_migrations (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    version varchar(255) NOT NULL,
    name varchar(255) NOT NULL,
    checksum varchar(64),
    applied_at timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT uk_migration_version UNIQUE (version)
  );'
fi

if [ "$has_ledger" = "t" ]; then
  applied=$("${PSQL[@]}" -tAc 'SELECT count(*) FROM schema_migrations')
  if [ "$applied" = "0" ] && [ "$tables" -gt 0 ]; then
    echo "==> existing schema detected — recording 0001_init as applied"
    # Record the checksum too: a ledger row without one cannot be compared with
    # the file later (the live DB had 0001_init with checksum NULL).
    checksum=$(sha256sum "${MIGRATIONS_DIR}/0001_init/migration.sql" | cut -c1-64)
    "${PSQL[@]}" -c "INSERT INTO schema_migrations (version, name, checksum) VALUES ('0001_init','0001_init','${checksum}')
      ON CONFLICT (version) DO NOTHING"
  fi
fi

count=0
for dir in $(ls -1d "$MIGRATIONS_DIR"/*/ | sort); do
  name=$(basename "$dir")
  file="$dir/migration.sql"
  [ -f "$file" ] || continue

  # Re-check each time: 0001 creates the ledger, so the first iteration on an
  # empty database starts before it exists.
  if [ "$("${PSQL[@]}" -tAc "SELECT to_regclass('public.schema_migrations') IS NOT NULL")" = "t" ]; then
    state=$("${PSQL[@]}" -tAc "SELECT count(*) || '|' || coalesce(max(checksum),'') FROM schema_migrations WHERE version='$name'")
    if [ "${state%%|*}" = "1" ]; then
      recorded="${state#*|}"
      actual=$(sha256sum "$file" | cut -c1-64)
      if [ -z "$recorded" ]; then
        # Ledger rows recorded before checksums existed (0001_init on an
        # existing schema): backfill so the row can be compared from now on.
        "${PSQL[@]}" -c "UPDATE schema_migrations SET checksum='${actual}' WHERE version='$name'" >/dev/null
        echo "==> backfilled checksum for $name"
      elif [ "$recorded" != "$actual" ]; then
        echo "ERROR: migration $name changed after it was applied (ledger $recorded, file $actual)" >&2
        echo "       migration files are immutable; add a new migration instead" >&2
        exit 1
      fi
      continue
    fi
  fi

  echo "==> applying $name"
  checksum=$(sha256sum "$file" | cut -c1-64)
  # One transaction per migration — and the ledger row goes *inside* it. It used
  # to be a second psql call, so a migration whose DDL committed but whose ledger
  # insert failed left the database ahead of the ledger: the next run re-applied
  # it and died on "already exists". DDL and ledger now commit or roll back together.
  {
    cat "$file"
    printf "\nINSERT INTO schema_migrations (version, name, checksum) VALUES ('%s','%s','%s');\n" "$name" "$name" "$checksum"
  } | "${PSQL[@]}" -1 -f -
  count=$((count + 1))
done

if [ "$count" -eq 0 ]; then
  echo "==> schema up to date"
else
  echo "==> applied $count migration(s)"
fi
