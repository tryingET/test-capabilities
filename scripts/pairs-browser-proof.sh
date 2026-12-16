#!/usr/bin/env bash
# Explicit development controls, never part of CI. Keep stderr pins and durable records.
set -euo pipefail
umask 077
[[ $# == 1 && $1 == --authorize-six-controls && $EUID != 0 ]]
cd "$(dirname "$0")/.."
base=$(realpath "${TMPDIR:?set a private durable scratch TMPDIR outside checkout}")
[[ $base != "$PWD" && $base != "$PWD/"* && $base != /tmp && $base != /tmp/* ]]
[[ -x /usr/lib/chromium/chromium && -x /usr/bin/bwrap && -x /usr/bin/node ]]
work=$(mktemp -d "$base/pairs-pack-XXXXXXXX")
echo "Preserve: $work"
export npm_config_offline=true
npm pack --silent --pack-destination "$work"
sha256sum "$work"/*.tgz
(
  cd "$work"
  mkdir correction
  npm install --prefix "$work/correction" --offline --no-save --ignore-scripts --no-audit --no-fund --package-lock=false "$work"/*.tgz
)
# No fixture, URL, caller-selected binary, prior result or replay input.
env -i PATH=/usr/bin:/bin NODE_DISABLE_COMPILE_CACHE=1 /usr/bin/node \
  scripts/pairs-browser-proof.mjs --authorize-six-controls "$work"
