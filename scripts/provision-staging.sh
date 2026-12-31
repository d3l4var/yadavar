#!/usr/bin/env bash
# Provision an isolated staging copy for the independent G1 review.
#
# The reviewer's brief says offensive tests run on an isolated staging instance,
# never on the shared live environment. This script makes that true: it resets
# the database to a fresh schema, rotates every secret (JWT, note encryption,
# scheduler token, all database roles), removes the deployment's LLM key, seeds
# demo data and redeploys.
#
# Run it as root INSIDE the staging container (a copy of the live one). This
# is destructive — it drops databases and rotates secrets — so two independent
# guards apply and neither has a force flag to bypass:
#
#   1. CONFIRM_TARGET must name the machine this process is running on
#      (an explicit, typed confirmation, not a generic override);
#   2. a machine whose hostname equals the live container's name is refused
#      outright — a staging copy must carry its own identity.
#
#   sudo CONFIRM_TARGET="$(hostname)" bash scripts/provision-staging.sh
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

LIVE_NAME="${LIVE_CONTAINER:-yadavar}"
HOST="$(hostname)"
if [ "${CONFIRM_TARGET:-}" != "$HOST" ]; then
  HINT='sudo CONFIRM_TARGET="$(hostname)" bash scripts/provision-staging.sh'
  echo "refusing: this reset drops databases and rotates secrets — run: $HINT" >&2
  exit 1
fi
if [ "$HOST" = "$LIVE_NAME" ]; then
  echo "refusing: hostname '$HOST' is the live container ('$LIVE_NAME') — provisioning runs on a staging copy with its own identity" >&2
  exit 1
fi

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }
ENV_FILE="backend/.env"
OPS_ENV="/etc/yadavar/ops.env"

say "staging container: $HOST — stopping services"
systemctl stop yadavar-api yadavar-agent.timer >/dev/null 2>&1 || true

say "rotating secrets"
JWT_SECRET="$(openssl rand -hex 32)"
NOTES_KEY="$(openssl rand -hex 32)"
SCHEDULER_TOKEN="$(openssl rand -hex 24)"
APP_PW="$(openssl rand -hex 24)"
MIG_PW="$(openssl rand -hex 24)"
BACKUP_PW="$(openssl rand -hex 24)"
OPS_PW="$(openssl rand -hex 24)"

set_env() {
  # Rewrites KEY=value in place (or appends); values are hex so no escaping is needed.
  local file="$1" key="$2" value="$3"
  if grep -q "^${key}=" "$file" 2>/dev/null; then
    sed -i "s|^${key}=.*|${key}=${value}|" "$file"
  else
    printf '%s=%s\n' "$key" "$value" >> "$file"
  fi
}

say "fresh databases"
sudo -u postgres psql -v ON_ERROR_STOP=1 -q -d postgres <<'SQL'
DROP DATABASE IF EXISTS yadavar WITH (FORCE);
DROP DATABASE IF EXISTS yadavar_test WITH (FORCE);
SQL
sudo -u postgres psql -v ON_ERROR_STOP=1 -q -d postgres <<SQL
ALTER ROLE yadavar         LOGIN PASSWORD '${APP_PW}';
ALTER ROLE yadavar_migrate LOGIN PASSWORD '${MIG_PW}';
ALTER ROLE yadavar_backup  LOGIN PASSWORD '${BACKUP_PW}';
DO \$\$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yadavar_ops') THEN
    EXECUTE 'ALTER ROLE yadavar_ops LOGIN PASSWORD ' || quote_literal('${OPS_PW}');
  END IF;
END \$\$;
SQL
sudo -u postgres createdb -O yadavar_migrate yadavar
sudo -u postgres createdb -O yadavar_migrate yadavar_test

say "rewriting $ENV_FILE (new secrets, no LLM key)"
set_env "$ENV_FILE" DATABASE_URL "postgresql://yadavar:${APP_PW}@127.0.0.1:5432/yadavar?schema=public"
set_env "$ENV_FILE" MIGRATION_DATABASE_URL "postgresql://yadavar_migrate:${MIG_PW}@127.0.0.1:5432/yadavar?schema=public"
set_env "$ENV_FILE" JWT_SECRET "$JWT_SECRET"
set_env "$ENV_FILE" NOTES_ENCRYPTION_KEY "$NOTES_KEY"
set_env "$ENV_FILE" SCHEDULER_TOKEN "$SCHEDULER_TOKEN"
# Staging must not hold the deployment's provider key or operator allowlist.
set_env "$ENV_FILE" LLM_API_KEY ""
set_env "$ENV_FILE" LLM_BASE_URL ""
set_env "$ENV_FILE" KNOWLEDGE_ADMIN_EMAILS ""

if [ -f "$OPS_ENV" ]; then
  say "rewriting $OPS_ENV"
  set_env "$OPS_ENV" OPS_PGPASSWORD "$OPS_PW"
  set_env "$OPS_ENV" BACKUP_PGPASSWORD "$BACKUP_PW"
fi

say "roles and ownership"
bash scripts/db-roles-split.sh

say "migrations"
set -a
# shellcheck disable=SC1090
. "$ENV_FILE"
set +a
bash scripts/migrate.sh

say "deploy"
runuser -u ubuntu -- bash scripts/deploy-local.sh

say "demo seed"
node scripts/seed-demo.mjs --base http://127.0.0.1:3000 || echo "seed skipped"

say "verification"
curl -fsS -m 5 http://127.0.0.1:3000/health; echo
BASE=http://127.0.0.1:3000 node scripts/smoke-test.mjs | tail -1
redis-cli --scan --pattern "throttle:*" | xargs -r redis-cli del >/dev/null || true

say "staging ready: $HOST — fresh database, rotated secrets, no external LLM key"
