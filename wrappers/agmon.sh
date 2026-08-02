#!/usr/bin/env bash
# agmon — inicia um harness de código capturando stdout/stderr em logs/<logId>.log
# do agmon, mantendo o output visível no console via tee.
#
# uso: agmon.sh <harness> [args...]
#   agmon.sh claude -p "explique este repo"
#   agmon.sh opencode run "fix the tests"
#
# O meta file grava o PID DESTE shell (wrapperPid); o backend associa o log a
# qualquer processo harness que seja este PID ou descendente dele — por isso
# funciona mesmo quando o harness real é um node filho.
#
# Requer bash (usa PIPESTATUS para preservar o exit code do harness através do
# pipe do tee); em zsh, rode via `bash agmon.sh`.
#
# Limitação: com stdout em pipe, harnesses detectam "não-TTY" e caem para modo
# plain/print. Ideal para execuções tipo `claude -p`; TUIs interativas completas
# podem renderizar de forma degradada.
set -u

if [ "$#" -lt 1 ]; then
  echo 'uso: agmon <harness> [args...]' >&2
  exit 64
fi

harness="$1"
shift

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
agmon_root="$(dirname "$script_dir")"
logs_dir="$agmon_root/logs"
mkdir -p "$logs_dir"

if ! command -v "$harness" >/dev/null 2>&1; then
  echo "agmon: comando '$harness' não encontrado no PATH." >&2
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

echo "[agmon] $harness iniciado com log em $log_file"

"$harness" "$@" 2>&1 | tee -a "$log_file"
status="${PIPESTATUS[0]}"

printf '[agmon] processo encerrado em %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" >> "$log_file"
exit "$status"
