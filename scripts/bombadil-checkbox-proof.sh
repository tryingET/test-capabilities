#!/usr/bin/env bash
# Linux checkout only. Never resolve a PATH fallback or reuse a browser/profile.
set -euo pipefail
cd "$(dirname "$0")/.."
bin=${TEST_CAPABILITIES_BOMBADIL_BIN:?provide the external x86_64 Linux 0.8.1 release}
pin=5a776ff47bf7408dda3878abd13b8e7757bdf05ec3a7249fcb95b9764181023f
[[ $bin == /* && -f $bin && -x $bin && $(sha256sum < "$bin") == "$pin  -" ]] || {
  echo 'Expected the pinned Bombadil executable at an absolute path.' >&2
  exit 1
}
exec timeout -k 3s 70s bwrap --die-with-parent --unshare-all --new-session --clearenv \
  --setenv PATH /usr/bin:/bin --setenv SHELL /bin/bash --symlink usr/bin /bin \
  --setenv HOME /proof --setenv TMPDIR /proof --setenv CHROME /usr/lib/chromium/chromium \
  --ro-bind /usr /usr --ro-bind /lib /lib --ro-bind /lib64 /lib64 \
  --ro-bind /etc/ssl/certs/ca-certificates.crt /etc/ssl/certs/ca-certificates.crt \
  --ro-bind /etc/fonts /etc/fonts --ro-bind /etc/hosts /etc/hosts \
  --ro-bind /etc/passwd /etc/passwd --ro-bind /etc/group /etc/group \
  --ro-bind /etc/ld.so.cache /etc/ld.so.cache --dev /dev --proc /proc \
  --tmpfs /tmp --tmpfs /run --tmpfs /proof --chdir /proof \
  --ro-bind "$bin" /proof/bombadil --setenv TEST_CAPABILITIES_BOMBADIL_BIN /proof/bombadil \
  --ro-bind dist /proof/dist --ro-bind package.json /proof/package.json \
  --ro-bind node_modules/zod /proof/node_modules/zod \
  --ro-bind examples/bombadil-rich /proof/examples/bombadil-rich \
  --ro-bind scripts/bombadil-checkbox-proof.mjs /proof/scripts/bombadil-checkbox-proof.mjs \
  -- /usr/bin/node scripts/bombadil-checkbox-proof.mjs
