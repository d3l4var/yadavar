#!/usr/bin/env bash
# Least-privilege check for the database roles (#179 item 4).
# Run as root inside the container (needs /etc/yadavar/ops.env and sudo -u postgres):
#
#   sudo bash scripts/check-db-roles.sh
#
# Asserts, against the live database, that:
#   * no application role can create a database or a role, none is superuser;
#   * the runtime role can read and write rows but cannot create a table;
#   * the backup role can read but cannot write;
#   * the migration role can create a table (rolled back, nothing is kept).
set -euo pipefail

cd "$(dirname "$0")/.."
DB="${PGDATABASE:-yadavar}"
passed=0
failed=0
check() { # name expected(ok|deny) command...
  local name="$1" expect="$2"; shift 2
  if "$@" >/dev/null 2>&1; then got=ok; else got=deny; fi
  if [ "$got" = "$expect" ]; then
    passed=$((passed + 1)); echo "PASS  $name ($got)"
  else
    failed=$((failed + 1)); echo "FAIL  $name (expected $expect, got $got)"
  fi
}

as_role() { # role sql
  ( set -a; . scripts/db-creds.sh "$1"; set +a
    psql -h 127.0.0.1 -U "$PGUSER" -d "$DB" -v ON_ERROR_STOP=1 -q -c "$2" )
}

echo "== role attributes"
# ::int so the three flags come back as 0/1 digits, not true/false words.
attrs="$(sudo -u postgres psql -Atc "select rolname || '|' || rolsuper::int::text || rolcreatedb::int::text || rolcreaterole::int::text from pg_roles where rolname in ('yadavar','yadavar_migrate','yadavar_backup','yadavar_ops')")"
for line in $attrs; do
  role="${line%%|*}"; flags="${line#*|}"
  case "$role" in
    yadavar_ops) [ "$flags" = "010" ] \
      && { passed=$((passed + 1)); echo "PASS  $role has CREATEDB only"; } \
      || { failed=$((failed + 1)); echo "FAIL  $role flags: $flags"; } ;;
    *) [ "$flags" = "000" ] \
      && { passed=$((passed + 1)); echo "PASS  $role is not superuser/createdb/createrole"; } \
      || { failed=$((failed + 1)); echo "FAIL  $role flags: $flags"; } ;;
  esac
done

echo "== runtime role (yadavar)"
check "runtime can read" ok as_role app "SELECT count(*) FROM users"
check "runtime can update rows" ok as_role app "UPDATE users SET display_name = display_name WHERE id = '00000000-0000-0000-0000-000000000000'"
check "runtime cannot create a table" deny as_role app "CREATE TABLE public._priv_probe (i int)"
check "runtime cannot create a database" deny as_role app "CREATE DATABASE _priv_probe_db"

echo "== backup role (yadavar_backup)"
check "backup can read" ok as_role backup "SELECT count(*) FROM users"
check "backup cannot insert" deny as_role backup "INSERT INTO users (id, email, password_hash, display_name) VALUES ('00000000-0000-0000-0000-000000000000','x@x','x','x')"
check "backup cannot create a table" deny as_role backup "CREATE TABLE public._priv_probe (i int)"

echo "== migration role (yadavar_migrate)"
check "migrate can create a table" ok as_role migrate "BEGIN; CREATE TABLE public._priv_probe (i int); ROLLBACK;"
check "migrate cannot create a database" deny as_role migrate "CREATE DATABASE _priv_probe_db"

echo
echo "$((passed + failed)) checks, $passed passed, $failed failed"
if [ "$failed" -ne 0 ]; then exit 1; fi
echo "DB ROLES OK"
