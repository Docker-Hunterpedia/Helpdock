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

# Both plugins from wordpress.org, checked against these digests of their zips
# before anything runs them. Another version needs its own digest.
fetch() {
  local name="$1" digest="$2"
  curl -sSfL "https://downloads.wordpress.org/plugin/$name.zip" -o "$work/$name.zip"
  if ! echo "$digest  $work/$name.zip" | shasum -a 256 -c - >/dev/null; then
    echo "The $name download does not match its checksum." >&2
    exit 1
  fi
  "${compose[@]}" cp "$work/$name.zip" "cli:/tmp/$name.zip"
  "${compose[@]}" exec -T -u root cli chmod 644 "/tmp/$name.zip"
}
woocommerce=woocommerce.11.4.1
numbering=woocommerce-sequential-order-numbers.1.11.1
fetch "$woocommerce" 6070f03b539574e8f74e1fecbe46f310f8319bdc5b75e67f2c080c1f0834b478
fetch "$numbering" e010ac440f0b72e97a62414cf2e3f78111212c0e245cf4ae46685797e49f8886

wp core install --url=https://localhost:8443 --title="Sara's Shop & Co" \
  --admin_user=admin --admin_password=helpdock-test-only --admin_email=admin@example.com --skip-email
wp plugin install "/tmp/$woocommerce.zip" --activate
# The first command after WooCommerce is activated can exit 0 having done
# nothing, so this one is asked for twice and then checked.
wp plugin install "/tmp/$numbering.zip" --activate
wp plugin is-active "${numbering%%.*}" || wp plugin install "/tmp/$numbering.zip" --force --activate
wp plugin is-active "${numbering%%.*}"
wp option update permalink_structure '/%postname%/'
"${compose[@]}" exec -T wp mkdir -p /var/www/html/wp-content/mu-plugins
"${compose[@]}" cp "$here/mu-plugin.php" wp:/var/www/html/wp-content/mu-plugins/helpdock-test.php
"${compose[@]}" cp "$WOO_CERTS/ca.pem" wp:/tmp/ca.pem
"${compose[@]}" exec -T -u root wp sh -c 'cat /tmp/ca.pem >>/var/www/html/wp-includes/certificates/ca-bundle.crt'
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
