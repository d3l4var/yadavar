#!/usr/bin/env bash
# Split the database roles by job (#179 item 4; SECURITY_REVIEW §4-2):
#
#   yadavar_migrate  owns the schema — the only role that may run DDL
#   yadavar          runtime: SELECT/INSERT/UPDATE/DELETE only, no CREATE
#   yadavar_backup   read-only: pg_dump without write access
#   yadavar_ops      CREATE/DROP DATABASE only (already in /etc/yadavar/ops.env)
#
# Idempotent: safe to re-run after a migration or a restore. Run as root inside
# the container (it uses `sudo -u postgres`):
#
#   sudo bash scripts/db-roles-split.sh
#
# Credentials it writes (never printed):
#   MIGRATION_DATABASE_URL  → backend/.env        (readable by the deploy user)
#   BACKUP_PGUSER/BACKUP_PGPASSWORD → /etc/yadavar/ops.env (root-only)
set -euo pipefail

cd "$(dirname "$0")/.."
DB="${PGDATABASE:-yadavar}"
ENV_FILE="backend/.env"
OPS_ENV="/etc/yadavar/ops.env"

get_env() { [ -f "$1" ] && grep -m1 "^$2=" "$1" | cut -d= -f2- || true; }
set_env() {
  if grep -q "^$2=" "$1" 2>/dev/null; then
    sed -i "s|^$2=.*|$2=$3|" "$1"
  else
    printf '%s=%s\n' "$2" "$3" >> "$1"
  fi
}

# Reuse existing passwords so a re-run does not break the running deployment.
MIGRATE_URL="$(get_env "$ENV_FILE" MIGRATION_DATABASE_URL)"
if [ -n "$MIGRATE_URL" ]; then
  _creds="${MIGRATE_URL#*://}"; _creds="${_creds%%@*}"
  MIGRATE_PW="${_creds#*:}"
else
  MIGRATE_PW="$(openssl rand -hex 24)"
fi
BACKUP_PW="$(get_env "$OPS_ENV" BACKUP_PGPASSWORD)"
[ -n "$BACKUP_PW" ] || BACKUP_PW="$(openssl rand -hex 24)"

psql_pg() { sudo -u postgres psql -v ON_ERROR_STOP=1 -q -d "$DB" "$@"; }

echo "==> roles"
sudo -u postgres psql -v ON_ERROR_STOP=1 -q -d postgres <<SQL
DO \$\$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yadavar_migrate') THEN
    CREATE ROLE yadavar_migrate LOGIN PASSWORD '${MIGRATE_PW}';
  ELSE
    ALTER ROLE yadavar_migrate LOGIN PASSWORD '${MIGRATE_PW}';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yadavar_backup') THEN
    CREATE ROLE yadavar_backup LOGIN PASSWORD '${BACKUP_PW}';
  ELSE
    ALTER ROLE yadavar_backup LOGIN PASSWORD '${BACKUP_PW}';
  END IF;
END \$\$;
ALTER ROLE yadavar_migrate NOCREATEDB NOCREATEROLE NOSUPERUSER;
ALTER ROLE yadavar_backup  NOCREATEDB NOCREATEROLE NOSUPERUSER;
ALTER ROLE yadavar         NOCREATEDB NOCREATEROLE NOSUPERUSER;
ALTER DATABASE ${DB} OWNER TO yadavar_migrate;
SQL

# The ops role creates scratch databases OWNER yadavar_migrate (restore drill,
# migration drill); PostgreSQL requires it to be able to SET ROLE to that role.
sudo -u postgres psql -v ON_ERROR_STOP=1 -q -d postgres <<'SQL'
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yadavar_ops') THEN
    GRANT yadavar_migrate TO yadavar_ops;
  END IF;
END $$;
SQL

echo "==> ownership → yadavar_migrate"
psql_pg <<'SQL'
DO $$
DECLARE r record;
BEGIN
  FOR r IN
    SELECT c.relname, c.relkind
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'S', 'v', 'm')
  LOOP
    EXECUTE format('ALTER %s public.%I OWNER TO yadavar_migrate',
      CASE r.relkind WHEN 'S' THEN 'SEQUENCE' WHEN 'v' THEN 'VIEW'
                     WHEN 'm' THEN 'MATERIALIZED VIEW' ELSE 'TABLE' END, r.relname);
  END LOOP;
END $$;
SQL

echo "==> grants"
psql_pg <<'SQL'
GRANT USAGE, CREATE ON SCHEMA public TO yadavar_migrate;
GRANT USAGE ON SCHEMA public TO yadavar, yadavar_backup;
REVOKE CREATE ON SCHEMA public FROM yadavar, yadavar_backup;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO yadavar;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO yadavar;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO yadavar_backup;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO yadavar_backup;

-- Tables created by future migrations (run as yadavar_migrate) get the same grants.
ALTER DEFAULT PRIVILEGES FOR ROLE yadavar_migrate IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO yadavar;
ALTER DEFAULT PRIVILEGES FOR ROLE yadavar_migrate IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO yadavar;
ALTER DEFAULT PRIVILEGES FOR ROLE yadavar_migrate IN SCHEMA public
  GRANT SELECT ON TABLES TO yadavar_backup;
ALTER DEFAULT PRIVILEGES FOR ROLE yadavar_migrate IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO yadavar_backup;
SQL

echo "==> credentials"
set_env "$ENV_FILE" MIGRATION_DATABASE_URL "postgresql://yadavar_migrate:${MIGRATE_PW}@127.0.0.1:5432/${DB}?schema=public"
set_env "$OPS_ENV" BACKUP_PGUSER "yadavar_backup"
set_env "$OPS_ENV" BACKUP_PGPASSWORD "${BACKUP_PW}"
chmod 600 "$OPS_ENV"

echo "DB ROLES SPLIT OK — migrate owns the schema, runtime is DML-only, backup is read-only"
