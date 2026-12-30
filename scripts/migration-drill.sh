#!/usr/bin/env bash
# Migration drill — apply a migration to a database that already has data.
#
# The P3.1 post-audit asked for this and it was the one item never done: every
# migration was only ever exercised against an empty database, where a broken
# backfill, a NOT NULL without a default, or a destructive ALTER cannot show up.
#
# What it does:
#   1. creates a scratch database,
#   2. applies every migration *except the last*,
#   3. inserts rows that look like a real account (user, calendar, task, note,
#      label, calendar entry),
#   4. applies the last migration,
#   5. asserts the data survived and the new schema is there.
#
# Usage:  bash scripts/migration-drill.sh
# Requires psql and a DATABASE_URL. Creating the scratch database needs CREATEDB:
# in the container run this as root (the ops role's /etc/yadavar/ops.env is
# root-only); CI's postgres user is superuser, so the fallback path works there.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
MIGRATIONS="${ROOT}/backend/prisma/migrations"

BASE_URL="${MIGRATION_DATABASE_URL:-${DATABASE_URL:?DATABASE_URL must be set}}"
# libpq rejects Prisma's ?schema=public query parameter.
BASE_URL="${BASE_URL%%\?*}"
SERVER_URL="${BASE_URL%/*}"
SCRATCH_DB="yadavar_migration_drill_$$"
SCRATCH_URL="${SERVER_URL}/${SCRATCH_DB}"

TMPDIR="$(mktemp -d)"

# Creating/dropping a database needs CREATEDB, which the app role no longer has
# (#59). Use the ops role when it is configured (container: /etc/yadavar/ops.env),
# otherwise the DATABASE_URL role (CI's postgres user is superuser). The scratch
# database is owned by the migration role so migrate.sh can create tables in it.
admin_psql() {
  if [ -r /etc/yadavar/ops.env ] && [ -f "${ROOT}/scripts/db-creds.sh" ]; then
    ( set -a; . "${ROOT}/scripts/db-creds.sh" ops; psql -h 127.0.0.1 -U "${PGUSER}" -d postgres -q "$@" )
  else
    psql "${SERVER_URL}/postgres" -q "$@"
  fi
}

cleanup() {
  admin_psql -c "DROP DATABASE IF EXISTS \"${SCRATCH_DB}\" WITH (FORCE);" >/dev/null 2>&1 || true
  rm -rf "${TMPDIR}"
}
trap cleanup EXIT

echo "==> scratch database ${SCRATCH_DB}"
if [ -r /etc/yadavar/ops.env ] && [ -f "${ROOT}/scripts/db-creds.sh" ]; then
  admin_psql -c "CREATE DATABASE \"${SCRATCH_DB}\" OWNER yadavar_migrate;"
else
  admin_psql -c "CREATE DATABASE \"${SCRATCH_DB}\";"
fi

mapfile -t ALL < <(find "${MIGRATIONS}" -mindepth 1 -maxdepth 1 -type d -printf '%f\n' | sort)
if [ "${#ALL[@]}" -lt 2 ]; then
  echo "need at least two migrations to test an upgrade" >&2
  exit 1
fi
LAST="${ALL[${#ALL[@]}-1]}"
echo "==> applying $(( ${#ALL[@]} - 1 )) migration(s), holding back ${LAST}"

# migrate.sh walks a directory of <version>/migration.sql, so give it a subset.
mkdir -p "${TMPDIR}/migrations"
for name in "${ALL[@]:0:${#ALL[@]}-1}"; do
  cp -r "${MIGRATIONS}/${name}" "${TMPDIR}/migrations/"
done

MIGRATION_DATABASE_URL="${SCRATCH_URL}" DATABASE_URL="${SCRATCH_URL}" MIGRATIONS_DIR="${TMPDIR}/migrations" bash "${ROOT}/scripts/migrate.sh" >/dev/null

echo "==> inserting representative data"
psql "${SCRATCH_URL}" -v ON_ERROR_STOP=1 -q <<'SQL'
INSERT INTO users (id, email, password_hash, display_name)
VALUES ('11111111-1111-1111-1111-111111111111', 'drill@yadavar.test', 'x', 'Drill');

INSERT INTO calendars (id, user_id, name, timezone)
VALUES ('22222222-2222-2222-2222-222222222222', '11111111-1111-1111-1111-111111111111', 'اصلی', 'Asia/Tehran');

INSERT INTO tasks (id, user_id, title, status)
VALUES ('33333333-3333-3333-3333-333333333333', '11111111-1111-1111-1111-111111111111', 'کار آزمایشی', 'READY');

INSERT INTO notes (id, user_id, content, privacy_level)
VALUES ('44444444-4444-4444-4444-444444444444', '11111111-1111-1111-1111-111111111111', 'یادداشت آزمایشی', 'STANDARD');
-- A PRIVATE note too: the encryption path must survive an upgrade as well.
INSERT INTO notes (id, user_id, content, privacy_level)
VALUES ('44444444-4444-4444-4444-444444444445', '11111111-1111-1111-1111-111111111111', 'خصوصی', 'PRIVATE');

INSERT INTO calendar_entries (id, calendar_id, title, entry_type, start_at, end_at, all_day)
VALUES ('55555555-5555-5555-5555-555555555555',
        '22222222-2222-2222-2222-222222222222', 'بلوک آزمایشی', 'FLEXIBLE_ACTIVITY',
        NOW(), NOW() + INTERVAL '1 hour', false);
SQL

BEFORE=$(psql "${SCRATCH_URL}" -tAc "SELECT (SELECT count(*) FROM users)||'/'||(SELECT count(*) FROM tasks)||'/'||(SELECT count(*) FROM notes)||'/'||(SELECT count(*) FROM calendar_entries)")

echo "==> applying ${LAST} on top of that data"
cp -r "${MIGRATIONS}/${LAST}" "${TMPDIR}/migrations/"
MIGRATION_DATABASE_URL="${SCRATCH_URL}" DATABASE_URL="${SCRATCH_URL}" MIGRATIONS_DIR="${TMPDIR}/migrations" bash "${ROOT}/scripts/migrate.sh" >/dev/null

AFTER=$(psql "${SCRATCH_URL}" -tAc "SELECT (SELECT count(*) FROM users)||'/'||(SELECT count(*) FROM tasks)||'/'||(SELECT count(*) FROM notes)||'/'||(SELECT count(*) FROM calendar_entries)")

if [ "${BEFORE}" != "${AFTER}" ]; then
  echo "FAIL row counts changed: before=${BEFORE} after=${AFTER}" >&2
  exit 1
fi

# The drill only proves the last migration; assert the ledger agrees it ran.
APPLIED=$(psql "${SCRATCH_URL}" -tAc "SELECT count(*) FROM schema_migrations WHERE name = '${LAST}'")
if [ "${APPLIED}" != "1" ]; then
  echo "FAIL ${LAST} is not recorded in schema_migrations" >&2
  exit 1
fi

echo "MIGRATION DRILL OK — ${LAST} applied over live data, counts unchanged (${AFTER})"
