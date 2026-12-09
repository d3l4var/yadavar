#!/usr/bin/env bash
# Rebuild the demo account from scratch (removes smoke-test noise from the demo dataset).
# Runs inside the Incus container.
set -euo pipefail
cd /srv/yadavar/backend
: "${PGHOST:=127.0.0.1}"; : "${PGUSER:=yadavar}"; : "${PGDATABASE:=yadavar}"; : "${PGPASSWORD:=yadavar_dev_pw}"
export PGHOST PGUSER PGDATABASE PGPASSWORD
psql -q -v ON_ERROR_STOP=1 -c "DELETE FROM users WHERE email = '${SEED_EMAIL:-demo@yadavar.app}';"
npm run db:seed
