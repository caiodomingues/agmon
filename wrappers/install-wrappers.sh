#!/usr/bin/env bash
# Adds `agmon`, `claude-mon`, `codex-mon`, `opencode-mon` and `kimi-mon`
# functions to your shell rc files (opt-in, idempotent).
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

# Recent macOS uses zsh with no ~/.zshrc: the login shell's rc has to be
# created, otherwise the install lands in an rc nobody reads.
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
    echo "agmon: wrappers updated in $rc"
  else
    printf '\n%s\n' "$block" >> "$rc"
    echo "agmon: wrappers installed in $rc"
  fi
done

echo 'Open a new terminal (or reload your rc) and use: agmon, claude-mon, codex-mon, opencode-mon, kimi-mon'
