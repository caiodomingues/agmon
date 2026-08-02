#!/usr/bin/env bash
# agmon — runs a coding harness, capturing stdout/stderr into
# logs/<logId>.log while keeping the output visible on the console.
#
# usage: agmon.sh <harness> [args...]
#   agmon.sh claude -p "explain this repo"
#   agmon.sh opencode run "fix the tests"
#
# The meta file records the PID of THIS shell (wrapperPid); the backend binds
# the log to any harness process that is this PID or one of its descendants,
# so it also works when the real harness is a child node process.
#
# Requires bash (PIPESTATUS preserves the harness exit code through the tee
# pipe); under zsh, run it as `bash agmon.sh`.
#
# With stdout on a pipe, harnesses detect "not a TTY" and fall back to plain
# output; full interactive TUIs may render degraded.
set -u

if [ "$#" -lt 1 ]; then
  echo 'usage: agmon <harness> [args...]' >&2
  exit 64
fi

harness="$1"
shift

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
agmon_root="$(dirname "$script_dir")"
logs_dir="$agmon_root/logs"
mkdir -p "$logs_dir"

if ! command -v "$harness" >/dev/null 2>&1; then
  echo "agmon: command '$harness' not found in PATH." >&2
  exit 127
fi

log_id="$harness-$(date +%Y%m%d-%H%M%S)-$$"
log_file="$logs_dir/$log_id.log"
meta_file="$logs_dir/$log_id.meta.json"

json_escape() {
  printf '%s' "$1" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g'
}

started_at="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
printf '{"harness":"%s","wrapperPid":%s,"log":"%s","startedAt":"%s","cwd":"%s"}' \
  "$(json_escape "$harness")" \
  "$$" \
  "$(json_escape "$log_id.log")" \
  "$started_at" \
  "$(json_escape "$PWD")" \
  > "$meta_file"

echo "[agmon] $harness started, logging to $log_file"

"$harness" "$@" 2>&1 | tee -a "$log_file"
status="${PIPESTATUS[0]}"

printf '[agmon] process ended at %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> "$log_file"
exit "$status"
