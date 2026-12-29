#!/usr/bin/env bash
# Provision (or re-provision) the Yadavar stack inside an Incus container.
#
# This replaces the Docker/Docker-Compose path described in the Runbook: the
# project runs as a plain Incus container with systemd services instead of
# containers-in-a-container.
#
#   deploy/install.sh                 # create + provision container "yadavar"
#   deploy/install.sh myproject       # custom container name
#   SKIP_SEED=1 deploy/install.sh     # do not seed the demo user
#
# Idempotent: safe to re-run. Existing data in PostgreSQL is preserved.
set -euo pipefail

C="${1:-yadavar}"
REPO="$(cd "$(dirname "$0")/.." && pwd)"
DB_NAME="${DB_NAME:-yadavar}"
DB_USER="${DB_USER:-yadavar}"
DB_PASS="${DB_PASS:-yadavar_dev_pw}"
DB_TEST="${DB_TEST:-yadavar_test}"
NODE_MAJOR="${NODE_MAJOR:-22}"

say() { printf '\n\033[1;36m==> %s\033[0m\n' "$*"; }

say "container: $C"
if ! incus info "$C" >/dev/null 2>&1; then
  incus launch images:ubuntu/24.04 "$C"
  # wait for cloud-init / network to settle
  for _ in $(seq 1 30); do
    incus exec "$C" -- bash -lc 'getent hosts archive.ubuntu.com' >/dev/null 2>&1 && break
    sleep 2
  done
else
  incus start "$C" >/dev/null 2>&1 || true
fi
incus exec "$C" -- bash -lc 'id -u ubuntu >/dev/null 2>&1 || (useradd -m -s /bin/bash ubuntu && echo "ubuntu ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/ubuntu)'

say "base packages"
incus exec "$C" -- bash -lc 'export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq curl ca-certificates gnupg build-essential python3 git postgresql-16 postgresql-contrib-16 redis-server >/dev/null
systemctl enable --now postgresql redis-server >/dev/null'

say "node ${NODE_MAJOR}"
incus exec "$C" -- bash -lc "set -e
if ! command -v node >/dev/null || [ \"\$(node -v | cut -c2- | cut -d. -f1)\" -lt ${NODE_MAJOR} ]; then
  curl -fsSL https://deb.nodesource.com/setup_${NODE_MAJOR}.x | bash - >/dev/null
  apt-get install -y -qq nodejs >/dev/null
fi
node -v"

say "database roles + databases"
incus exec "$C" -- bash -lc "set -e
sudo -u postgres psql -tAc \"SELECT 1 FROM pg_roles WHERE rolname='${DB_USER}'\" | grep -q 1 \
  || sudo -u postgres psql -q -c \"CREATE ROLE ${DB_USER} LOGIN PASSWORD '${DB_PASS}'\"
for db in ${DB_NAME} ${DB_TEST}; do
  sudo -u postgres psql -tAc \"SELECT 1 FROM pg_database WHERE datname='\$db'\" | grep -q 1 \
    || sudo -u postgres createdb -O ${DB_USER} \$db
done"

say "sync working tree"
"$REPO/scripts/sync-to-container.sh" "$C"

say "env file"
incus exec "$C" -- bash -lc "set -e
ENV=/srv/yadavar/backend/.env
if [ ! -f \$ENV ]; then
  JWT=\$(openssl rand -hex 32)
  KEY=\$(openssl rand -hex 32)
  SCHED=\$(openssl rand -hex 24)
  cat > \$ENV <<EOF
DATABASE_URL=postgresql://${DB_USER}:${DB_PASS}@127.0.0.1:5432/${DB_NAME}?schema=public
REDIS_URL=redis://127.0.0.1:6379
JWT_SECRET=\$JWT
JWT_EXPIRES_IN_SECONDS=3600
JWT_REFRESH_EXPIRES_IN_SECONDS=2592000
NODE_ENV=production
PORT=3000
STORAGE_DIR=/srv/yadavar/var/uploads
NOTES_ENCRYPTION_KEY=\$KEY
SCHEDULER_TOKEN=\$SCHED
EOF
  chmod 600 \$ENV
fi
mkdir -p /srv/yadavar/var/uploads /srv/yadavar/var/log
chown -R ubuntu:ubuntu /srv/yadavar/var"

say "schema (canonical DDL + migrations)"
incus exec "$C" -- bash -lc '
set -euo pipefail
cd /srv/yadavar
set -a; . backend/.env; set +a
bash scripts/migrate.sh
# `pg_tables` needs no quoted literal inside the SQL: the previous
# `table_type = $q$BASE TABLE$q$` was expanded by this shell ($q is empty) into
# `table_type = TABLE$`, so the count always failed — and `| sed` hid the exit
# code. pipefail is on now, so a failing psql fails the install.
psql "${DATABASE_URL%%\?*}" -tAc "select count(*) from pg_tables where schemaname = current_schema()" | sed "s/^/tables: /"
'

say "dependencies + build"
incus exec "$C" -- bash -lc 'set -e
cd /srv/yadavar/backend
if [ ! -d node_modules ] || [ package-lock.json -nt node_modules/.package-lock.json ]; then
  npm ci --no-audit --no-fund >/dev/null 2>&1 || npm install --no-audit --no-fund >/dev/null
fi
npx prisma generate >/dev/null
npx tsc --noEmit
rm -rf dist
npm run build >/dev/null
test -f dist/main.js'

say "systemd unit"
incus file push "$REPO/deploy/yadavar-api.service" "$C/etc/systemd/system/yadavar-api.service" >/dev/null
incus exec "$C" -- bash -lc 'mkdir -p /etc/systemd/system/yadavar-api.service.d'
incus file push "$REPO/deploy/yadavar-api-hardening.conf" "$C/etc/systemd/system/yadavar-api.service.d/10-hardening.conf" >/dev/null
incus exec "$C" -- bash -lc 'systemctl daemon-reload && systemctl enable yadavar-api >/dev/null && systemctl restart yadavar-api'

say "scheduler timer (A5)"
# An older env file predates SCHEDULER_TOKEN; add one rather than fail the timer.
incus exec "$C" -- bash -lc 'set -e
ENV=/srv/yadavar/backend/.env
grep -q "^SCHEDULER_TOKEN=" \$ENV || echo "SCHEDULER_TOKEN=\$(openssl rand -hex 24)" >> \$ENV'
incus file push "$REPO/deploy/yadavar-agent.service" "$C/etc/systemd/system/yadavar-agent.service" >/dev/null
incus file push "$REPO/deploy/yadavar-agent.timer" "$C/etc/systemd/system/yadavar-agent.timer" >/dev/null
incus exec "$C" -- bash -lc 'systemctl daemon-reload && systemctl enable --now yadavar-agent.timer >/dev/null'

say "health"
incus exec "$C" -- bash -lc 'for i in $(seq 1 40); do
  if curl -fsS -m 2 http://127.0.0.1:3000/health; then echo; exit 0; fi
  sleep 1
done
journalctl -u yadavar-api -n 40 --no-pager >&2; exit 1'

if [ "${SKIP_SEED:-0}" != "1" ]; then
  say "seed demo data"
  incus exec "$C" -- bash -lc 'cd /srv/yadavar/backend && set -a && . ./.env && set +a && npx ts-node --transpile-only prisma/seed.ts'
fi

say "done"
incus list "$C"
echo "API: http://$(incus list "$C" -c4 --format csv | awk '{print $1}'):3000"
