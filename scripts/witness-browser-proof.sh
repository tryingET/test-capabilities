#!/usr/bin/env bash
# Explicit Linux fixture proof only. No fallback to a profile, port, live target or registry.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
: "${TMPDIR:?set TMPDIR outside checkout}"
base=$(realpath "$TMPDIR")
[[ $base != "$PWD" && $base != "$PWD/"* && -x /usr/lib/chromium/chromium ]]
work=$(mktemp -d "$base/witness-pack-XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
export npm_config_offline=true
npm pack --silent --pack-destination "$work"
sha256sum < "$work"/*.tgz
(
  cd "$work"
  printf '{"private":true}\n' > package.json
  npm install --offline --no-save --ignore-scripts --no-audit --no-fund ./*.tgz
)
# Only host system libraries, the installed package and the proof code enter this namespace.
timeout -k 3s 90s bwrap --die-with-parent --unshare-all --new-session --clearenv \
  --setenv PATH /usr/bin:/bin --symlink usr/bin /bin --setenv HOME /proof --setenv TMPDIR /proof \
  --setenv NODE_DISABLE_COMPILE_CACHE 1 --setenv WITNESS_SANDBOX disposable \
  --ro-bind /usr /usr --ro-bind /lib /lib --ro-bind /lib64 /lib64 \
  --ro-bind /etc/fonts /etc/fonts --ro-bind /etc/hosts /etc/hosts \
  --ro-bind /etc/passwd /etc/passwd --ro-bind /etc/group /etc/group \
  --ro-bind /etc/ld.so.cache /etc/ld.so.cache --dev /dev --proc /proc \
  --tmpfs /tmp --tmpfs /run --tmpfs /proof --chdir /proof \
  --ro-bind "$work/node_modules" /proof/node_modules \
  --ro-bind scripts/guide-contract.mjs /proof/guide-contract.mjs \
  --ro-bind scripts/witness-browser-proof.mjs /proof/proof.mjs \
  -- /usr/bin/node proof.mjs "$(git rev-parse HEAD)"
