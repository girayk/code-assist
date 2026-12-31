#!/usr/bin/env bash
# Loopback registry, disposable administrative fixture. Never bind host settings.
set -euo pipefail
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
mkdir "$tmp/admin" "$tmp/owner"
chmod 700 "$tmp/owner"
unshare -Ur bwrap --unshare-pid --unshare-ipc --ro-bind /usr /usr \
  --symlink usr/lib /lib --symlink usr/lib64 /lib64 --dev /dev --proc /proc \
  --tmpfs /tmp --clearenv --setenv PATH /runtime:/usr/bin --setenv HOME /tmp \
  --setenv TEST_MANAGED_FIXTURE /test-admin --ro-bind "$(command -v node)" /runtime/node \
  --ro-bind "$PWD" /engine --bind "$tmp/admin" /test-admin \
  --ro-bind "$tmp/admin" /etc/claude-code --bind "$tmp/owner" /var/lib/code-assist-owner \
  --chdir /engine /runtime/node --test tests/catalog-lifecycle.test.cjs
