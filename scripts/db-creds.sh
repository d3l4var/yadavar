#!/usr/bin/env bash
# Database credentials for the backup/restore scripts — sourced *inside* the
# container so no password is hardcoded in a script (#59).
#
#   . scripts/db-creds.sh app      # runtime role: DML only (no DDL)
#                                  #   reads DATABASE_URL from backend/.env
#   . scripts/db-creds.sh migrate  # migration role: owns the schema (DDL)
#                                  #   reads MIGRATION_DATABASE_URL from backend/.env
#   . scripts/db-creds.sh backup   # backup role: read-only (pg_dump)
#                                  #   reads /etc/yadavar/ops.env (root-only)
#   . scripts/db-creds.sh ops      # ops role: CREATE/DROP DATABASE only
#                                  #   reads /etc/yadavar/ops.env (root-only)
#
# The app role carries no CREATEDB and owns nothing (#179 item 4): DDL belongs to
# yadavar_migrate, dumps to yadavar_backup, scratch databases to yadavar_ops.
role="${1:-app}"
if [ "$role" = "migrate" ]; then
  set -a
  # shellcheck disable=SC1091
  . /srv/yadavar/backend/.env
  set +a
  _creds="${MIGRATION_DATABASE_URL:?MIGRATION_DATABASE_URL missing in backend/.env}"
  _creds="${_creds#*://}"
  _creds="${_creds%%@*}"
  export PGUSER="${_creds%%:*}"
  export PGPASSWORD="${_creds#*:}"
elif [ "$role" = "backup" ]; then
  if [ ! -f /etc/yadavar/ops.env ]; then
    echo "db-creds: /etc/yadavar/ops.env is missing (the backup role is not configured)" >&2
    return 1 2>/dev/null || exit 1
  fi
  set -a
  # shellcheck disable=SC1091
  . /etc/yadavar/ops.env
  set +a
  export PGUSER="${BACKUP_PGUSER:?BACKUP_PGUSER missing in /etc/yadavar/ops.env}"
  export PGPASSWORD="${BACKUP_PGPASSWORD:?BACKUP_PGPASSWORD missing in /etc/yadavar/ops.env}"
elif [ "$role" = "ops" ]; then
  if [ ! -f /etc/yadavar/ops.env ]; then
    echo "db-creds: /etc/yadavar/ops.env is missing (the ops role is not configured)" >&2
    return 1 2>/dev/null || exit 1
  fi
  set -a
  # shellcheck disable=SC1091
  . /etc/yadavar/ops.env
  set +a
  export PGUSER="${OPS_PGUSER:?OPS_PGUSER missing in /etc/yadavar/ops.env}"
  export PGPASSWORD="${OPS_PGPASSWORD:?OPS_PGPASSWORD missing in /etc/yadavar/ops.env}"
else
  set -a
  # shellcheck disable=SC1091
  . /srv/yadavar/backend/.env
  set +a
  _creds="${DATABASE_URL#*://}"
  _creds="${_creds%%@*}"
  export PGUSER="${_creds%%:*}"
  export PGPASSWORD="${_creds#*:}"
fi
