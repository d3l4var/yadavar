#!/usr/bin/env bash
# Database credentials for the backup/restore scripts — sourced *inside* the
# container so no password is hardcoded in a script (#59).
#
#   . scripts/db-creds.sh app    # application role: dump, restore, reads
#                                #   reads DATABASE_URL from backend/.env
#   . scripts/db-creds.sh ops    # ops role: CREATE/DROP DATABASE only
#                                #   reads /etc/yadavar/ops.env (root-only)
#
# The app role no longer carries CREATEDB: creating a scratch database for a
# restore drill is an operator action, not something the API's role may do.
role="${1:-app}"
if [ "$role" = "ops" ]; then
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
