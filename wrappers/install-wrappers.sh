#!/usr/bin/env bash
# Adiciona as funções `agmon`, `claude-mon`, `codex-mon`, `opencode-mon` e
# `kimi-mon` aos seus rc files de shell (opt-in, idempotente).
set -u

begin_marker='# >>> agmon wrappers >>>'
end_marker='# <<< agmon wrappers <<<'

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
wrapper_path="$script_dir/agmon.sh"

chmod +x "$wrapper_path" 2>/dev/null || true

block="$begin_marker
agmon() { bash '$wrapper_path' \"\$@\"; }
claude-mon() { agmon claude \"\$@\"; }
codex-mon() { agmon codex \"\$@\"; }
opencode-mon() { agmon opencode \"\$@\"; }
kimi-mon() { agmon kimi \"\$@\"; }
$end_marker"

# macOS novo usa zsh sem ~/.zshrc: o rc do shell de login precisa ser criado,
# senao a instalacao vai para um rc que ninguem le.
case "${SHELL:-}" in
  */zsh) login_rc="$HOME/.zshrc" ;;
  *) login_rc="$HOME/.bashrc" ;;
esac

[ -f "$login_rc" ] || touch "$login_rc"

rc_files="$login_rc"
for rc in "$HOME/.bashrc" "$HOME/.zshrc"; do
  if [ -f "$rc" ] && [ "$rc" != "$login_rc" ]; then
    rc_files="$rc_files
$rc"
  fi
done

printf '%s\n' "$rc_files" | while IFS= read -r rc; do
  if grep -qF "$begin_marker" "$rc"; then
    tmp="$rc.agmon.tmp"
    awk -v b="$begin_marker" -v e="$end_marker" '
      $0 == b { skip = 1; next }
      $0 == e { skip = 0; next }
      !skip { print }
    ' "$rc" > "$tmp"
    mv "$tmp" "$rc"
    printf '%s\n' "$block" >> "$rc"
    echo "agmon: wrappers atualizados em $rc"
  else
    printf '\n%s\n' "$block" >> "$rc"
    echo "agmon: wrappers instalados em $rc"
  fi
done

echo 'Abra um novo terminal (ou recarregue seu rc) e use: agmon, claude-mon, codex-mon, opencode-mon, kimi-mon'
