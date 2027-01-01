#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
root="$(cd "$(mktemp -d)" && pwd -P)"
sh scripts/mobile-live/setup.sh "$root"
export VIBEGRID_LIVE_ROOT="$root"
export VIBEGRID_LIVE_PORT="${VIBEGRID_LIVE_PORT:-47811}"
export VIBEGRID_LIVE_DESK_PORT="${VIBEGRID_LIVE_DESK_PORT:-47812}"
export VIBEGRID_LIVE_ORIGIN="${VIBEGRID_LIVE_ORIGIN:-https://studio.tail1234.ts.net:8443}"
cargo test -p vibegrid --lib --no-run
cargo test -p vibegrid --lib -- --ignored --exact mobile::live::serve --nocapture &
gateway=$!
trap 'kill "$gateway"' EXIT INT TERM
until curl -s -o /dev/null "http://127.0.0.1:$VIBEGRID_LIVE_DESK_PORT/command"; do sleep 1; done
echo "sample projects are in $root"
npx vite-node --config vitest.config.ts scripts/mobile-live/desk.ts
