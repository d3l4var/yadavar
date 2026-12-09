#!/usr/bin/env bash
# Install nginx + the Yadavar site config inside the Incus container and reload.
set -euo pipefail
C="${1:-yadavar}"
incus exec "$C" -- bash -lc 'command -v nginx >/dev/null || (export DEBIAN_FRONTEND=noninteractive; apt-get install -y -qq nginx >/tmp/nginx-apt.log 2>&1)'
incus exec "$C" -- bash -lc 'install -m 644 /srv/yadavar/deploy/nginx-yadavar.conf /etc/nginx/sites-available/yadavar && ln -sf /etc/nginx/sites-available/yadavar /etc/nginx/sites-enabled/yadavar && rm -f /etc/nginx/sites-enabled/default && nginx -t && systemctl enable nginx >/dev/null && systemctl restart nginx'
sleep 2
incus exec "$C" -- bash -lc 'systemctl is-active nginx; curl -s -o /dev/null -w "web:%{http_code} " http://127.0.0.1/; curl -s -o /dev/null -w "api:%{http_code}\n" http://127.0.0.1/health'
