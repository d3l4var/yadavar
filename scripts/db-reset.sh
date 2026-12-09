#!/usr/bin/env bash
# Reset the local (container) database schema and apply the canonical DDL.
# Runs inside the Incus container. Requires DATABASE_URL or defaults to local dev DB.
set -euo pipefail
cd /srv/yadavar
: "${PGHOST:=127.0.0.1}"
: "${PGUSER:=yadavar}"
: "${PGDATABASE:=yadavar}"
: "${PGPASSWORD:=yadavar_dev_pw}"
export PGHOST PGUSER PGDATABASE PGPASSWORD
psql -v ON_ERROR_STOP=1 -q -c 'DROP SCHEMA public CASCADE; CREATE SCHEMA public;'
psql -v ON_ERROR_STOP=1 -q -f backend/prisma/migrations/0001_init/migration.sql
bash scripts/migrate.sh
echo "tables: $(psql -tAc "select count(*) from information_schema.tables where table_schema='public' and table_type='BASE TABLE'")"
echo "enums:  $(psql -tAc "select count(*) from pg_type t join pg_namespace n on n.oid=t.typnamespace where t.typtype='e' and n.nspname='public'")"
echo "indexes:$(psql -tAc "select count(*) from pg_indexes where schemaname='public'")"
echo "triggers:$(psql -tAc "select count(*) from information_schema.triggers where trigger_schema='public'")"
echo "views:  $(psql -tAc "select count(*) from information_schema.views where table_schema='public'")"
