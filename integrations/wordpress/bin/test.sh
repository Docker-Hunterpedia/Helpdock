#!/usr/bin/env bash
# PHPUnit against real WordPress and WooCommerce, in containers. Needs Docker.
#   WP_VERSION=7.1 PHP_VERSION=8.2 bin/test.sh [phpunit arguments]
set -euo pipefail
cd "$(dirname "$0")/.."
. bin/env.sh

docker run --rm -u "$(id -u):$(id -g)" -v "$PWD:/app" -e COMPOSER_HOME=/tmp "${HUB}composer:2" \
  install --no-interaction --no-progress --quiet
fetch_woocommerce
start_database

docker run --rm --network "$RUN_ID" \
  -v "$PWD:/plugin:ro" \
  -v "$WOOCOMMERCE:/usr/src/wordpress/wp-content/plugins/woocommerce:ro" \
  -e WOOCOMMERCE_DIR=/usr/src/wordpress/wp-content/plugins/woocommerce \
  -w /plugin "$IMAGE" php vendor/bin/phpunit "$@"
