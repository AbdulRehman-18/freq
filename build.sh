#!/bin/sh
set -eu
cd "$(dirname "$0")"
rev=e847056f08953b9848944a4e9662119c3f382dab
if [ -z "${EXACT_HOME:-}" ] && [ -f .exact-home ]; then EXACT_HOME=$(cat .exact-home); fi
EXACT_HOME=${EXACT_HOME:-"$HOME/.cache/freq/exact-$rev"}
EXACT=${EXACT:-$EXACT_HOME/target/debug/exact}
export PATH="$EXACT_HOME/target/debug:$PATH"
bun build frontend/web.ts --outfile radio/assets/radio.js --minify --target browser
"$EXACT" check web radio
"$EXACT" --static-web build radio --out "${DIST_DIR:-dist}"
