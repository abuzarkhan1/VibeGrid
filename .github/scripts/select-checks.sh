#!/usr/bin/env bash
# Prints the check groups a change needs. Anything unrecognised runs every check.
set -euo pipefail

if [[ "${1:-}" != "pull_request" ]]; then
  printf 'web=true\nrust=true\n'
  exit 0
fi

docs='^(docs/|social/|mobile/|[^/]+\.md$)'
no_rust='^(docs/|social/|mobile/|.*\.md$|desktop/package(-lock)?\.json$|desktop/tests/|desktop/src/.*\.(tsx|css)$)'

files="$(git diff --name-only HEAD^1 HEAD)"
web=false
rust=false
if [[ -z "$files" ]] || grep -qvE "$docs" <<<"$files"; then web=true; fi
if [[ -z "$files" ]] || grep -qvE "$no_rust" <<<"$files"; then rust=true; fi
printf 'web=%s\nrust=%s\n' "$web" "$rust"
