#!/bin/sh
set -eu
. .venv/bin/activate
sh build.sh
python -c 'import api'
python worker.py &
worker=$!
trap 'kill "$worker" 2>/dev/null || true' EXIT
uvicorn api:app --port 8000 --no-access-log
