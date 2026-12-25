#!/usr/bin/env sh
set -eu

repo_root="$(CDPATH= cd -- "$(dirname -- "$0")/.." && pwd)"
cd "$repo_root"

need_cmd() {
  command -v "$1" >/dev/null 2>&1 || { echo "error: missing dependency: $1" >&2; exit 2; }
}

need_cmd git

chmod +x \
  "$repo_root/.githooks/pre-commit" \
  "$repo_root/.githooks/pre-push" \
  "$repo_root/scripts/install-hooks.sh" \
  "$repo_root/scripts/code-list.sh" \
  "$repo_root/scripts/tech-stack.sh" \
  "$repo_root/scripts/ci/smoke.sh" \
  "$repo_root/scripts/ci/full.sh"

if git rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  common_dir="$(git rev-parse --path-format=absolute --git-common-dir)"
  current="$(git config --local --get core.hooksPath || true)"
  offline_hooks="$common_dir/softwareco-offline-hooks-v1"
  ubs_chain="$common_dir/ubs-chain-hooks"
  case "$current" in
    .git/*)
      rel_sub="${current#.git/}"
      rel_sub="${rel_sub%/}"
      if [ -d "$common_dir/$rel_sub" ]; then
        target="$common_dir/$rel_sub"
        git config --local core.hooksPath "$target"
        echo "Configured git hooks path (absolute): $target"
      else
        echo "Keeping existing git hooks path: $current"
      fi
      ;;
    "" | ".githooks")
      if [ -x "$offline_hooks/pre-commit" ]; then
        git config --local core.hooksPath "$offline_hooks"
        echo "Configured git hooks path (offline chain): $offline_hooks"
      elif [ -x "$ubs_chain/pre-commit" ]; then
        git config --local core.hooksPath "$ubs_chain"
        echo "Configured git hooks path (ubs chain): $ubs_chain"
      else
        git config --local core.hooksPath .githooks
        echo "Configured git hooks path: .githooks"
      fi
      ;;
    *)
      echo "Keeping existing git hooks path: $current"
      ;;
  esac
else
  echo "warning: not inside a git repository; hook path not configured" >&2
  echo "hint: run 'git init -b main' and then './scripts/install-hooks.sh'" >&2
fi
