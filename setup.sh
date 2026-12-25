#!/bin/sh
set -eu
cd "$(dirname "$0")"
# Build the pinned CLI from the upstream source, outside the app.
rev=e847056f08953b9848944a4e9662119c3f382dab
if [ -z "${EXACT_HOME:-}" ] && [ -f .exact-home ]; then EXACT_HOME=$(cat .exact-home); fi
EXACT_HOME=${EXACT_HOME:-"$HOME/.cache/freq/exact-$rev"}
if [ ! -d "$EXACT_HOME/.git" ]; then
    git clone --no-checkout --filter=blob:none https://github.com/expo/exact.git "$EXACT_HOME"
    git -C "$EXACT_HOME" checkout --detach "$rev"
fi
(
    cd "$EXACT_HOME"
    bun install --frozen-lockfile
    cargo build --locked --manifest-path cli/Cargo.toml
)
bun install --frozen-lockfile
uv venv --python 3.13
uv pip install -r requirements.txt
