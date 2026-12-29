#!/usr/bin/env bash
# The WooCommerce connector against a real shop (M24-03): starts WordPress with
# WooCommerce in Docker, seeds it, runs shop.live.ts under both order storages,
# and removes everything it started. Needs Docker, openssl and the workspace's
# dependencies; ports 8443 (loopback) and 18999 must be free.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
project="${WOO_PROJECT:-helpdock-woo}"
work="$(mktemp -d)"
export WOO_CERTS="$work/certs"
compose=(docker compose -p "$project" -f "$here/compose.yml")

cleanup() {
  "${compose[@]}" down -v >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT

wp() {
  "${compose[@]}" exec -T cli php -d memory_limit=512M /usr/local/bin/wp "$@"
}

# A certificate authority for this run alone, trusted by WordPress and by Node.
mkdir -p "$WOO_CERTS"
(
  cd "$WOO_CERTS"
  openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj '/CN=Helpdock test CA' \
    -addext 'basicConstraints=critical,CA:TRUE' -addext 'keyUsage=critical,keyCertSign' \
    -keyout ca.key -out ca.pem 2>/dev/null
  openssl req -newkey rsa:2048 -nodes -subj '/CN=localhost' -keyout leaf.key -out leaf.csr 2>/dev/null
  printf 'subjectAltName=DNS:localhost,DNS:helpdock.test\nextendedKeyUsage=serverAuth\n' >ext
  openssl x509 -req -in leaf.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 \
    -extfile ext -out leaf.pem 2>/dev/null
  chmod 644 ./*.pem leaf.key
)

"${compose[@]}" up -d

for _ in $(seq 1 60); do
  wp db check >/dev/null 2>&1 && break
  sleep 2
done

wp core install --url=https://localhost:8443 --title="Sara's Shop & Co" \
  --admin_user=admin --admin_password=helpdock-test-only --admin_email=admin@example.com --skip-email
wp plugin install woocommerce --version=11.4.1 --activate
# The first command after WooCommerce is activated can exit 0 having done
# nothing, so this one is asked for twice and then checked.
numbering=woocommerce-sequential-order-numbers
wp plugin install "$numbering" --version=1.11.1 --activate
wp plugin is-active "$numbering" || wp plugin install "$numbering" --version=1.11.1 --activate
wp plugin is-active "$numbering"
wp option update permalink_structure '/%postname%/'
"${compose[@]}" exec -T wp mkdir -p /var/www/html/wp-content/mu-plugins
"${compose[@]}" cp "$here/mu-plugin.php" wp:/var/www/html/wp-content/mu-plugins/helpdock-test.php
"${compose[@]}" cp "$WOO_CERTS/ca.pem" wp:/tmp/ca.pem
"${compose[@]}" exec -T -u root wp sh -c 'cat /tmp/ca.pem >>/var/www/html/wp-includes/certificates/ca-bundle.crt'
"${compose[@]}" cp "$here/seed.php" cli:/tmp/seed.php
wp eval-file /tmp/seed.php --user=admin | sed -n 's/^SEEDED //p' >"$work/seed.json"

suite() {
  (
    cd "$root"
    NODE_EXTRA_CA_CERTS="$WOO_CERTS/ca.pem" \
      HELPDOCK_WOO_SEED="$work/seed.json" \
      HELPDOCK_WOO_PROJECT="$project" \
      pnpm exec vitest run --config scripts/woocommerce/vitest.config.ts --maxWorkers=1
  )
}

echo '--- high-performance order storage'
suite

echo '--- order storage in posts'
wp wc hpos sync
wp wc hpos disable
suite
