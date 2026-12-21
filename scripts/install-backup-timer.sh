#!/usr/bin/env bash
# Install the daily backup as a systemd *user* timer on the host.
#
#   scripts/install-backup-timer.sh
#
# The backup runs on the host because it pulls the dump out of the Incus
# container. `enable-linger` keeps the timer alive when no one is logged in.
set -euo pipefail
REPO="$(cd "$(dirname "$0")/.." && pwd)"
UNIT_DIR="$HOME/.config/systemd/user"
OPS_DIR="$HOME/.local/share/yadavar-ops"
mkdir -p "$UNIT_DIR" "$OPS_DIR"
# The backup runs on the host (it shells out to incus) while the repository lives
# inside the container, so the scripts are copied next to the unit instead of
# being run out of the project directory.
for s in backup-db.sh backup-drill.sh restore-db.sh; do
  install -m 755 "$REPO/scripts/$s" "$OPS_DIR/$s"
done

sed "s|%h|$HOME|g" "$REPO/deploy/yadavar-backup.service" > "$UNIT_DIR/yadavar-backup.service"
cp "$REPO/deploy/yadavar-backup.timer" "$UNIT_DIR/yadavar-backup.timer"

systemctl --user daemon-reload
systemctl --user enable --now yadavar-backup.timer
# Without linger the timer stops when the last session ends.
loginctl enable-linger "$(id -un)" 2>/dev/null || sudo loginctl enable-linger "$(id -un)"

echo "installed: $(systemctl --user list-timers yadavar-backup.timer --no-pager | sed -n '2p')"
