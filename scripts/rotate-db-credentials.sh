#!/usr/bin/env bash
# Rotate the database role passwords — R-014 §4.3 (SEV1: leaked DB credential).
#
# db-roles-split.sh only CREATES the four roles and reuses existing passwords,
# so it must never be used as a rotation tool: a leaked password would survive
# it unchanged, and yadavar_ops has no credential line in backend/.env at all.
# This script is the rotation path the incident runbook points to.
#
#   yadavar_ops      CREATE/DROP DATABASE only   → /etc/yadavar/ops.env
#   yadavar_backup   read-only (pg_dump)         → /etc/yadavar/ops.env
#   yadavar_migrate  owns the schema (DDL)       → backend/.env MIGRATION_DATABASE_URL
#   yadavar          runtime (DML only)          → backend/.env DATABASE_URL
#
# Rotated least-coupled first, the runtime role last: each role is rotated,
# written to its consumers, and *verified with a real connection* before the
# next one starts. The runtime role restarts yadavar-api and must pass
# /health before the run is called successful. A failed role connection check
# rolls that role back. A later failure is not an all-roles transaction: the
# 0600 stash is retained for operator-led recovery.
#
# Run as root INSIDE the container (it uses `sudo -u postgres`):
#
#   sudo CONFIRM_ROTATE="$(hostname)" bash scripts/rotate-db-credentials.sh
#   sudo bash scripts/rotate-db-credentials.sh --dry-run          # plan only
#   sudo bash scripts/rotate-db-credentials.sh --self-test        # offline
#   sudo bash scripts/rotate-db-credentials.sh --only ops --dry-run
#
# Options:
#   --dry-run     print the plan, touch nothing (no confirmation needed)
#   --only ROLE   rotate a single role (app|migrate|backup|ops)
#   --keep-stash  keep the previous-password stash after success (remove it
#                 yourself; it is chmod 600 and one line per role)
#
# Secret hygiene: passwords are generated with `openssl rand -hex 24` and are
# hex-only by construction, so no escaping is needed anywhere. No command in
# this script echoes a credential; psql output is suppressed; the stash file
# holds previous passwords under 0600 and is deleted only after final verification.
set -Eeuo pipefail

cd "$(dirname "$0")/.."
DB="${PGDATABASE:-yadavar}"
ENV_FILE="${YADAVAR_BACKEND_ENV:-backend/.env}"
OPS_ENV="${YADAVAR_OPS_ENV:-/etc/yadavar/ops.env}"
HEALTH_URL="${YADAVAR_HEALTH_URL:-http://127.0.0.1:3000/health}"
API_SERVICE="${YADAVAR_API_SERVICE:-yadavar-api}"

DRY_RUN=0; SELF_TEST=0; ONLY=""; KEEP_STASH=0
while [ "$#" -gt 0 ]; do
  case "$1" in
    --dry-run) DRY_RUN=1; shift;;
    --self-test) SELF_TEST=1; shift;;
    --keep-stash) KEEP_STASH=1; shift;;
    --only)
      shift
      [ "$#" -gt 0 ] || { echo "refusing: --only requires app|migrate|backup|ops" >&2; exit 2; }
      ONLY="$1"; shift
      ;;
    --only=*) ONLY="${1#--only=}"; shift;;
    app|migrate|backup|ops) ONLY="$1"; shift;;
    *) echo "unknown argument: $1 (use --dry-run | --only app|migrate|backup|ops | --keep-stash | --self-test)" >&2; exit 2;;
  esac
done

# ---------------------------------------------------------------- helpers ---

gen_pw() { openssl rand -hex 24; }

# Rewrite the password inside `<KEY>=postgresql://<user>:<pw>@…` in place.
# A missing key is appended with the local defaults the deploy writes.
set_url_pw() { # file key user new_pw
  local file="$1" key="$2" user="$3" pw="$4"
  if grep -q "^${key}=postgresql://" "$file" 2>/dev/null; then
    sed -i "s|^${key}=postgresql://\([^:/@]*:\)[^@]*@|${key}=postgresql://\1${pw}@|" "$file"
  else
    printf '%s=postgresql://%s:%s@127.0.0.1:5432/%s?schema=public\n' "$key" "$user" "$pw" "$DB" >> "$file"
  fi
}

# Extract the password from a postgresql://user:pw@host URL (the stash stores
# the previous password, not the whole URL, so rollback can write it back).
pw_from_url() { # url -> password
  printf "%s" "$1" | sed -E "s|^postgresql://[^:@]*:([^@]*)@.*$|\\1|"
}

set_env() {
  local file="$1" key="$2" value="$3"
  if grep -q "^${key}=" "$file" 2>/dev/null; then
    sed -i "s|^${key}=.*|${key}=${value}|" "$file"
  else
    printf '%s=%s\n' "$key" "$value" >> "$file"
  fi
}

# Short label (as used on the command line, --only app) → database role name.
# ALTER ROLE needs the real role name; passing the label was the bug the
# staging drill caught (ALTER ROLE ops → role "ops" does not exist).
db_role() {
  case "$1" in
    app) echo yadavar;;
    migrate) echo yadavar_migrate;;
    backup) echo yadavar_backup;;
    ops) echo yadavar_ops;;
    *) return 1;;
  esac
}

# One real connection as the role, with the password we just wrote.
verify_role() { # user password
  local user="$1" pw="$2"
  PGPASSWORD="$pw" psql -h 127.0.0.1 -U "$user" -d "$DB" -Atqc 'SELECT 1' >/dev/null 2>&1
}

# ALTER ROLE runs as the postgres superuser over the local socket; output is
# suppressed so no credential ever reaches a terminal or a log.
alter_pw() { # role new_pw
  sudo -u postgres psql -v ON_ERROR_STOP=1 -q -d postgres \
    -c "ALTER ROLE $1 LOGIN PASSWORD '$2'" >/dev/null 2>&1
}

restart_api() {
  systemctl restart "$API_SERVICE"
  for _ in 1 2 3 4 5 6 7 8 9 10; do
    sleep 1
    curl -fsS -m 5 "$HEALTH_URL" >/dev/null 2>&1 && return 0
  done
  return 1
}

# ------------------------------------------------------------ self test ---

if [ "$SELF_TEST" -eq 1 ]; then
  T="$(mktemp -d)"; trap 'rm -rf "$T"' EXIT
  printf 'DATABASE_URL=postgresql://yadavar:oldpw@127.0.0.1:5432/yadavar?schema=public\n' > "$T/env"
  set_url_pw "$T/env" DATABASE_URL yadavar "newpw48"
  grep -q "yadavar:newpw48@127.0.0.1:5432" "$T/env" || { echo "FAIL url rewrite"; exit 1; }
  grep -q "oldpw" "$T/env" && { echo "FAIL old password survived"; exit 1; }
  printf 'X=1\n' > "$T/ops"
  set_env "$T/ops" OPS_PGPASSWORD "abc"; set_env "$T/ops" OPS_PGPASSWORD "def"
  grep -q "^OPS_PGPASSWORD=def$" "$T/ops" || { echo "FAIL set_env update"; exit 1; }
  set_env "$T/ops" OPS_PGUSER "yadavar_ops"
  grep -q "^OPS_PGUSER=yadavar_ops$" "$T/ops" || { echo "FAIL set_env append"; exit 1; }
  [ "$(pw_from_url "postgresql://yadavar:abc123@127.0.0.1:5432/yadavar?schema=public")" = "abc123" ] || { echo "FAIL pw_from_url"; exit 1; }
  P="$(gen_pw)"
  [ "${#P}" -eq 48 ] || { echo "FAIL generated length"; exit 1; }
  printf '%s' "$P" | grep -Eq '^[0-9a-f]+$' || { echo "FAIL generated charset"; exit 1; }
  [ "$(db_role app)" = "yadavar" ] || { echo "FAIL db_role app"; exit 1; }
  [ "$(db_role migrate)" = "yadavar_migrate" ] || { echo "FAIL db_role migrate"; exit 1; }
  [ "$(db_role backup)" = "yadavar_backup" ] || { echo "FAIL db_role backup"; exit 1; }
  [ "$(db_role ops)" = "yadavar_ops" ] || { echo "FAIL db_role ops"; exit 1; }
  db_role nope >/dev/null 2>&1 && { echo "FAIL db_role unknown"; exit 1; }

  # Exercise CLI parsing in child processes. Invalid selections must fail
  # before root/confirmation checks; valid dry-runs must never touch secrets.
  if "$0" --only >/dev/null 2>&1; then echo "FAIL --only without value"; exit 1; else
    rc=$?; [ "$rc" -eq 2 ] || { echo "FAIL --only missing value exit=$rc"; exit 1; }
  fi
  if "$0" --only=invalid >/dev/null 2>&1; then echo "FAIL invalid --only"; exit 1; else
    rc=$?; [ "$rc" -eq 2 ] || { echo "FAIL invalid --only exit=$rc"; exit 1; }
  fi
  PLAN="$("$0" --only ops --dry-run 2>&1)" || { echo "FAIL valid --only ops dry-run"; exit 1; }
  printf '%s' "$PLAN" | grep -q 'yadavar_ops' || { echo "FAIL --only ops plan"; exit 1; }
  printf '%s' "$PLAN" | grep -q 'DRY RUN — nothing was changed' || { echo "FAIL dry-run confirmation"; exit 1; }

  echo "SELF TEST OK (offline helpers + CLI guards — no database touched)"
  exit 0
fi

# ------------------------------------------------------------- guards ---

ROLES=(ops backup migrate app)
if [ -n "$ONLY" ]; then
  case "$ONLY" in
    app|migrate|backup|ops) ROLES=("$ONLY");;
    *) echo "refusing: invalid --only role '$ONLY' (use app|migrate|backup|ops)" >&2; exit 2;;
  esac
fi

PLAN_NOTE=""
for r in "${ROLES[@]}"; do
  case "$r" in
    app)     PLAN_NOTE="$PLAN_NOTE
  yadavar         → $ENV_FILE:DATABASE_URL + systemctl restart $API_SERVICE + $HEALTH_URL";;
    migrate) PLAN_NOTE="$PLAN_NOTE
  yadavar_migrate → $ENV_FILE:MIGRATION_DATABASE_URL";;
    backup)  PLAN_NOTE="$PLAN_NOTE
  yadavar_backup  → $OPS_ENV:BACKUP_PGUSER/BACKUP_PGPASSWORD";;
    ops)     PLAN_NOTE="$PLAN_NOTE
  yadavar_ops     → $OPS_ENV:OPS_PGUSER/OPS_PGPASSWORD";;
  esac
done

echo "rotation plan:${PLAN_NOTE}"
if [ "$DRY_RUN" -eq 1 ]; then
  # Single-quoted hint: the literal $(hostname) is printed for the operator to
  # copy, not executed by this echo.
  HINT='sudo CONFIRM_ROTATE="$(hostname)" bash scripts/rotate-db-credentials.sh'
  echo "DRY RUN — nothing was changed. A real run needs:
  $HINT"
  exit 0
fi

[ "$(id -u)" -eq 0 ] || { echo "refusing: run as root (sudo) inside the container" >&2; exit 1; }
[ "${CONFIRM_ROTATE:-}" = "$(hostname)" ] || {
  echo "refusing: set CONFIRM_ROTATE='\$(hostname)' to rotate live credentials" >&2; exit 1; }
[ -f "$ENV_FILE" ] || { echo "refusing: $ENV_FILE is missing" >&2; exit 1; }
[ -f "$OPS_ENV" ] || { echo "refusing: $OPS_ENV is missing (run db-roles-split.sh first)" >&2; exit 1; }
command -v openssl >/dev/null && command -v psql >/dev/null || {
  echo "refusing: openssl and psql are required" >&2; exit 1; }

# The stash holds the PREVIOUS passwords for recovery if the operator has to
# recover mid-run. 0600, one line per role, deleted only after final verification.
STASH="$(mktemp /tmp/yadavar-pw-stash.XXXXXX)"
chmod 600 "$STASH"
cleanup_ok() { if [ "$KEEP_STASH" -eq 1 ]; then echo "stash kept at $STASH — delete it after verification"; else rm -f "$STASH"; fi; }
current_step="init"
trap 'echo "ROTATION ABORTED at step: $current_step (stash: $STASH — previous passwords are in there)" >&2' ERR

rotate() { # role file key  (file/key depend on the role)
  local role="$1" file="$2" key="$3"
  local user; user="$(db_role "$role")"
  current_step="rotate $role: read current config"
  local old
  old="$( (grep -m1 "^${key}=" "$file" || true) | cut -d= -f2- )"
  if [ "$file" != "$OPS_ENV" ] && [ -n "$old" ]; then old="$(pw_from_url "$old")"; fi
  # Rotation must be reversible. Never invent a "previous" password when the
  # consumer config is missing: it would make rollback restore an unknown secret.
  [ -n "$old" ] || {
    echo "refusing: previous credential for $role is missing from $file ($key); restore the known credential before rotation" >&2
    return 1
  }

  printf '%s\t%s\n' "$role" "$old" >> "$STASH"
  local new; new="$(gen_pw)"

  current_step="rotate $role: ALTER ROLE"
  alter_pw "$user" "$new"
  current_step="rotate $role: write consumers"
  if [ "$file" = "$OPS_ENV" ]; then
    if [ "$role" = "backup" ]; then
      set_env "$file" BACKUP_PGUSER "$user"; set_env "$file" BACKUP_PGPASSWORD "$new"
    else
      set_env "$file" OPS_PGUSER "$user"; set_env "$file" OPS_PGPASSWORD "$new"
    fi
    chmod 600 "$file"
  else
    set_url_pw "$file" "$key" "$user" "$new"
  fi
  current_step="rotate $role: verify connection"
  if ! verify_role "$user" "$new"; then
    echo "verify failed for $role — rolling that role back" >&2
    rollback "$role" "$file" "$key" "$old"
    return 1
  fi
}

rollback() { # role file key old_pw
  local role="$1" file="$2" key="$3" old="$4"
  local user; user="$(db_role "$role")"
  alter_pw "$user" "$old"
  if [ "$file" = "$OPS_ENV" ]; then
    if [ "$role" = "backup" ]; then
      set_env "$file" BACKUP_PGUSER "$user"; set_env "$file" BACKUP_PGPASSWORD "$old"
    else
      set_env "$file" OPS_PGUSER "$user"; set_env "$file" OPS_PGPASSWORD "$old"
    fi
  else
    set_url_pw "$file" "$key" "$user" "$old"
  fi
  verify_role "$user" "$old"
}

APP_ROTATED=0
for r in "${ROLES[@]}"; do
  case "$r" in
    app)     rotate app "$ENV_FILE" DATABASE_URL; APP_ROTATED=1;;
    migrate) rotate migrate "$ENV_FILE" MIGRATION_DATABASE_URL;;
    backup)  rotate backup "$OPS_ENV" BACKUP_PGPASSWORD;;
    ops)     rotate ops "$OPS_ENV" OPS_PGPASSWORD;;
  esac
  echo "  rotated + verified: $r"
done

if [ "$APP_ROTATED" -eq 1 ]; then
  current_step="restart $API_SERVICE"
  if ! restart_api; then
    echo "health check failed after restart — rolling back the runtime role"
    old="$( (grep -P '^app\t' "$STASH" || true) | cut -f2- )"
    rollback app "$ENV_FILE" DATABASE_URL "$old"
    systemctl restart "$API_SERVICE"
    echo "stash kept at $STASH — previous passwords are in there; delete it after verification" >&2
    exit 1
  fi
fi

current_step="final verification"
bash scripts/check-db-roles.sh || {
  echo "role attributes changed unexpectedly — check-db-roles.sh failed; stash retained at $STASH" >&2; exit 1; }
trap - ERR
cleanup_ok
rotated_count="${#ROLES[@]}"
echo "ROTATION OK — $rotated_count role(s) rotated, consumers updated, service healthy.
Next: bash scripts/backup-drill.sh on the host (backup/ops roles exercise the
new passwords end-to-end) and delete the stash if --keep-stash was used."
