#!/usr/bin/env bash
# Provision an isolated staging copy for the independent G1 review.
# Run as root INSIDE the staging container (a copy of live).
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

LIVE_NAME="${LIVE_CONTAINER:-yadavar}"
HOST="$(hostname)"
if [ "$HOST" = "$LIVE_NAME" ] && [ "${STAGING_FORCE:-}" != "1" ]; then
  echo "refusing to reset the live container '$HOST' — run inside staging" >&2
  exit 1
fi

say() { printf '\\n\\033[1;36m==> %s\\033[0m\\n' "$*"; }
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
  local file="$1" key="$2" value="$3"
  if grep -q "^\${key}=" "$file" 2>/dev/null; then
    sed -i "s|^\${key}=.*|\${key}=\${value}|" "$file"
  else
    printf '%s=%s\\n' "$key" "$value" >> "$file"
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
DO \\$\\$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'yadavar_ops') THEN
    EXECUTE 'ALTER ROLE yadavar_ops LOGIN PASSWORD ' || quote_literal('${OPS_PW}');
  END IF;
END \\$\\$;
SQL
sudo -u postgres createdb -O yadavar_migrate yadavar
sudo -u postgres createdb -O yadavar_migrate yadavar_test

say "rewriting $ENV_FILE (new secrets, no LLM key)"
set_env "$ENV_FILE" DATABASE_URL "postgresql://yadavar:${APP_PW}@127.0.0.1:5432/yadavar?schema=public"
set_env "$ENV_FILE" MIGRATION_DATABASE_URL "postgresql://yadavar_migrate:${MIG_PW}@127.0.0.1:5432/yadavar?schema=public"
set_env "$ENV_FILE" JWT_SECRET "$JWT_SECRET"
set_env "$ENV_FILE" NOTES_ENCRYPTION_KEY "$NOTES_KEY"
set_env "$ENV_FILE" SCHEDULER_TOKEN "$SCHEDULER_TOKEN"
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
. "$ENV_FILE"
set +a
bash scripts/migrate.sh

say "deploy"
runuser -u ubuntu -- bash scripts/deploy-local.sh

say "demo seed (required)"
node scripts/seed-demo.mjs --base http://127.0.0.1:3000

say "verification"
curl -fsS -m 5 http://127.0.0.1:3000/health
echo
BASE=http://127.0.0.1:3000 node scripts/smoke-test.mjs

# Do not flush throttle:* here. Staging must have its own Redis namespace or
# instance; clearing broad keys is not an acceptable recovery operation.
say "staging ready: $HOST — fresh database, rotated secrets, no external LLM key"
