#!/bin/sh
set -eu
cd "$(dirname "$0")"
. .venv/bin/activate
sh build.sh
python -c 'import backend.api'
python -m backend.worker &
worker=$!
trap 'kill "$worker" 2>/dev/null || true' EXIT
uvicorn backend.api:app --host 127.0.0.1 --port "${FREQ_PORT:-8000}" --no-access-log --no-proxy-headers --limit-concurrency 25 --ws-max-size 131072 --ws-max-queue 4
