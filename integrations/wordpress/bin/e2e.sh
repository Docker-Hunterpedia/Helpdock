#!/usr/bin/env bash
# The identity route over real HTTP: core's cookies and nonces, on a real
# WordPress with WooCommerce. Needs Docker.
set -euo pipefail
cd "$(dirname "$0")/.."
. bin/env.sh

fetch_woocommerce
start_database

docker run -d --name "$RUN_ID-web" --network "$RUN_ID" \
  -e WORDPRESS_DB_HOST=db -e WORDPRESS_DB_USER=root -e WORDPRESS_DB_PASSWORD=test \
  -e WORDPRESS_DB_NAME=wordpress \
  -e WORDPRESS_CONFIG_EXTRA="if ( isset( \$_SERVER['HTTP_HOST'] ) ) { define( 'WP_HOME', 'http://' . \$_SERVER['HTTP_HOST'] ); }" \
  -v "$PWD:/var/www/html/wp-content/plugins/helpdock:ro" \
  -v "$WOOCOMMERCE:/var/www/html/wp-content/plugins/woocommerce:ro" \
  "$IMAGE" >/dev/null

for _ in $(seq 60); do
  docker exec "$RUN_ID-web" curl -s -o /dev/null http://localhost/wp-admin/install.php 2>/dev/null && break
  sleep 1
done

tests=/var/www/html/wp-content/plugins/helpdock/tests/e2e
docker exec "$RUN_ID-web" php "$tests/setup.php"
docker exec "$RUN_ID-web" php "$tests/identity.php"
