#!/usr/bin/env bash
# Applies prisma/migrations/*/migration.sql in order, exactly once each.
#
# The project applies DDL with psql (no Docker, no prisma migrate engine), so
# this runner keeps the ledger that 0001_init already defines:
#   schema_migrations (id, version, name, checksum, applied_at)
# It is safe on an existing database: if the ledger is empty but tables already
# exist, the initial migration is recorded as applied instead of replayed.
set -euo pipefail

cd "$(dirname "$0")/.."
MIGRATIONS_DIR="${MIGRATIONS_DIR:-backend/prisma/migrations}"

PSQL=(psql -v ON_ERROR_STOP=1 -q)
if [ -n "${DATABASE_URL:-}" ]; then
  # Prisma appends ?schema=public, which libpq rejects.
  PSQL+=(--dbname "${DATABASE_URL%%\?*}")
else
  PSQL+=(-h "${PGHOST:-127.0.0.1}" -U "${PGUSER:-yadavar}" -d "${PGDATABASE:-yadavar}")
fi

"${PSQL[@]}" -c 'CREATE TABLE IF NOT EXISTS schema_migrations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version varchar(255) NOT NULL,
  name varchar(255) NOT NULL,
  checksum varchar(64),
  applied_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uk_migration_version UNIQUE (version)
);' 2>/dev/null || true

applied=$("${PSQL[@]}" -tAc 'SELECT count(*) FROM schema_migrations')
tables=$("${PSQL[@]}" -tAc "SELECT count(*) FROM information_schema.tables
  WHERE table_schema='public' AND table_type='BASE TABLE' AND table_name <> 'schema_migrations'")

if [ "$applied" = "0" ] && [ "$tables" -gt 0 ]; then
  echo "==> existing schema detected — recording 0001_init as applied"
  "${PSQL[@]}" -c "INSERT INTO schema_migrations (version, name) VALUES ('0001_init','0001_init')
    ON CONFLICT (version) DO NOTHING"
fi

count=0
for dir in $(ls -1d "$MIGRATIONS_DIR"/*/ | sort); do
  name=$(basename "$dir")
  file="$dir/migration.sql"
  [ -f "$file" ] || continue
  if [ "$("${PSQL[@]}" -tAc "SELECT 1 FROM schema_migrations WHERE version='$name'")" = "1" ]; then
    continue
  fi
  echo "==> applying $name"
  checksum=$(sha256sum "$file" | cut -c1-64)
  # One transaction per migration: a failure leaves the database untouched.
  "${PSQL[@]}" -1 -f "$file"
  "${PSQL[@]}" -c "INSERT INTO schema_migrations (version, name, checksum)
    VALUES ('$name','$name','$checksum')"
  count=$((count + 1))
done

if [ "$count" -eq 0 ]; then
  echo "==> schema up to date"
else
  echo "==> applied $count migration(s)"
fi
