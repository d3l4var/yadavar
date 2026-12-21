#!/usr/bin/env bash
# Build and (re)deploy Yadavar from the container's own working copy.
# Usage: scripts/deploy.sh
#
# Development happens inside the `yadavar` container (/srv/yadavar is the only
# checkout of the repository). This wrapper delegates to scripts/deploy-local.sh.
# `scripts/sync-to-container.sh` and `scripts/deploy-container.sh` remain for
# initial provisioning from a fresh clone, not for daily development.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
exec "$ROOT/scripts/deploy-local.sh" "$@"
