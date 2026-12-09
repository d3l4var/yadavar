#!/usr/bin/env bash
# Install/refresh the Yadavar API systemd unit inside the Incus container.
set -euo pipefail
C="${1:-yadavar}"
incus exec "$C" -- bash -lc 'install -m 644 /srv/yadavar/deploy/yadavar-api.service /etc/systemd/system/yadavar-api.service && systemctl daemon-reload && systemctl enable yadavar-api.service >/dev/null && systemctl restart yadavar-api.service'
sleep 3
incus exec "$C" -- bash -lc 'systemctl --no-pager --lines=0 status yadavar-api.service | head -6'
