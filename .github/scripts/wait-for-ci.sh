#!/usr/bin/env bash
# Waits until CI has passed on main for the given commit.
set -euo pipefail

sha="$1"
interval="${POLL_SECONDS:-20}"
missing_limit="${MISSING_POLLS:-15}"
missing=0

while true; do
  run="$(gh api "repos/$GH_REPO/actions/workflows/ci.yml/runs?head_sha=$sha&per_page=50" \
    --jq '[.workflow_runs[] | select(.head_branch == "main" and .event != "pull_request")]
          | sort_by(.run_number) | last // empty | [.id, .status, .conclusion // "none"] | join(" ")')" || run="error"
  if [[ "$run" == "error" ]]; then
    echo "GitHub API request failed; retrying."
  elif [[ -z "$run" ]]; then
    missing=$((missing + 1))
    if (( missing >= missing_limit )); then
      echo "::error::No CI run on main for $sha. Push the commit to main, then rerun this job." >&2
      exit 1
    fi
  else
    read -r id status conclusion <<<"$run"
    if [[ "$status" == "completed" ]]; then
      if [[ "$conclusion" == "success" ]]; then
        echo "CI run $id passed for $sha."
        exit 0
      fi
      if [[ "$conclusion" != "failure" || "$(bash "$(dirname "$0")/run-loss.sh" "$id")" != "lost" ]]; then
        echo "::error::CI run $id ended with $conclusion. Fix or rerun it, then rerun the failed jobs here." >&2
        exit 1
      fi
      echo "CI run $id is waiting for a machine from GitHub."
    fi
  fi
  sleep "$interval"
done
