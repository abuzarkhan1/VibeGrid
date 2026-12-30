#!/usr/bin/env bash
# Prints "lost" when a run failed only because GitHub never gave a job a machine,
# and "failed" when a job really failed.
set -euo pipefail

gh api --paginate "repos/$GH_REPO/actions/runs/$1/jobs?filter=latest&per_page=100" --jq '.jobs[]' |
  jq -rs '
    if any(.[]; .conclusion == "failure" or .conclusion == "timed_out") then "failed"
    elif any(.[]; .conclusion == "cancelled" and (.steps | length) == 0) then "lost"
    else "failed" end'
