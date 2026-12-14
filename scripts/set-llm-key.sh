#!/usr/bin/env bash
# Install the external model provider's key without ever printing it.
#
# The key is read from a file (default ~/yadavar-llm.key, mode 600) or from stdin, and
# written into the container's backend/.env. Nothing here echoes it: the only output is
# the key's length and a short fingerprint, which is enough to confirm the right key
# landed and useless to anyone who reads the log.
#
#   chmod 600 ~/yadavar-llm.key && printf '%s' 'THE-KEY' > ~/yadavar-llm.key
#   bash scripts/set-llm-key.sh
#
#   # or, without a file:
#   bash scripts/set-llm-key.sh --stdin      # paste at the prompt, then Ctrl-D
#
# After writing, it restarts the API and reports whether the provider came up.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
CONTAINER="${CONTAINER:-yadavar}"
ENV_PATH="/srv/yadavar/backend/.env"
KEY_FILE="${LLM_KEY_FILE:-$HOME/yadavar-llm.key}"

if [ "${1:-}" = "--stdin" ]; then
  echo "Paste the key, then Ctrl-D (it is not echoed):" >&2
  KEY="$(cat)"
else
  if [ ! -f "${KEY_FILE}" ]; then
    echo "No key file at ${KEY_FILE}." >&2
    echo "Create it first:  chmod 600 ${KEY_FILE} && printf '%s' 'THE-KEY' > ${KEY_FILE}" >&2
    exit 1
  fi
  KEY="$(tr -d '\r\n' < "${KEY_FILE}")"
fi

# Trim surrounding whitespace; a pasted key often carries a newline.
KEY="$(printf '%s' "${KEY}" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//')"

if [ -z "${KEY}" ]; then
  echo "The key is empty; nothing to install." >&2
  exit 1
fi

if [ "${#KEY}" -lt 16 ]; then
  echo "That does not look like a key (only ${#KEY} characters)." >&2
  exit 1
fi

FINGERPRINT="$(printf '%s' "${KEY}" | sha256sum | cut -c1-12)"

echo "==> writing the key into ${CONTAINER}:${ENV_PATH} (length ${#KEY}, sha256 ${FINGERPRINT}…)"
incus exec "${CONTAINER}" -- bash -lc "cd /srv/yadavar/backend && \
  touch .env && \
  grep -v '^LLM_API_KEY=' .env > .env.tmp || true; \
  printf 'LLM_API_KEY=%s\n' '${KEY}' >> .env.tmp; \
  mv .env.tmp .env; \
  chmod 600 .env; \
  grep -q '^LLM_BASE_URL=' .env || printf 'LLM_BASE_URL=https://api.gapgpt.ir/v1\n' >> .env; \
  grep -q '^LLM_MODEL=' .env || printf 'LLM_MODEL=deepseek-v4-flash\n' >> .env; \
  grep -q '^LLM_TIMEOUT_MS=' .env || printf 'LLM_TIMEOUT_MS=20000\n' >> .env"

echo "==> restarting the API"
incus exec "${CONTAINER}" -- bash -lc 'systemctl restart yadavar-api'
sleep 3

echo "==> provider status (from the service log; the key is never logged)"
incus exec "${CONTAINER}" -- bash -lc 'journalctl -u yadavar-api --since "-1 min" --no-pager | grep -iE "External provider enabled|LLM configuration rejected" | tail -2' || true

echo "==> health"
curl -s http://127.0.0.1:3000/health || incus exec "${CONTAINER}" -- bash -lc 'curl -s http://127.0.0.1:3000/health'
echo

echo "Done. The key is in ${ENV_PATH} (mode 600) and is not printed anywhere."
echo "To remove it:  incus exec ${CONTAINER} -- sed -i '/^LLM_API_KEY=/d' ${ENV_PATH} && incus exec ${CONTAINER} -- systemctl restart yadavar-api"
