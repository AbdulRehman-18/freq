#!/bin/sh
set -eu
. .venv/bin/activate
sh build.sh
python -c 'import api'
python worker.py &
worker=$!
trap 'kill "$worker" 2>/dev/null || true' EXIT
uvicorn api:app --host 127.0.0.1 --port "${FREQ_PORT:-8000}" --no-access-log --no-proxy-headers --limit-concurrency 25
