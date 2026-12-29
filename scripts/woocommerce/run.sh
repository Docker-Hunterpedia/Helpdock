#!/usr/bin/env bash
# The WooCommerce connector against a real shop (M24-03): starts WordPress with
# WooCommerce in Docker, seeds it, runs shop.live.ts under both order storages,
# and removes everything it started. Needs Docker, openssl and the workspace's
# dependencies; ports 8443 (loopback) and 18999 must be free.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
# shellcheck source=shop.sh
. "$here/shop.sh"

start_shop https://localhost:8443
"${compose[@]}" cp "$here/seed.php" cli:/tmp/seed.php
wp eval-file /tmp/seed.php --user=admin | sed -n 's/^SEEDED //p' >"$work/seed.json"

# Where the suite's receiver listens: the one address WordPress's request to
# `host.docker.internal` arrives at. Docker Desktop forwards it to the host's
# loopback; on Linux `host-gateway` is the default bridge's own address.
bind=127.0.0.1
if [ "$(uname -s)" = Linux ]; then
  bind="$(docker network inspect bridge -f '{{(index .IPAM.Config 0).Gateway}}')"
fi

suite() {
  (
    cd "$root"
    NODE_EXTRA_CA_CERTS="$WOO_CERTS/ca.pem" \
      HELPDOCK_WOO_SEED="$work/seed.json" \
      HELPDOCK_WOO_PROJECT="$project" \
      HELPDOCK_WOO_BIND="$bind" \
      pnpm exec vitest run --config scripts/woocommerce/vitest.config.ts --maxWorkers=1
  )
}

echo '--- high-performance order storage'
suite

echo '--- order storage in posts'
wp wc hpos sync
wp wc hpos disable
suite
