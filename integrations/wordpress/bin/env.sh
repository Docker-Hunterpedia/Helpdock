# Shared by test.sh and e2e.sh: versions, WooCommerce and a throwaway database.
# Every container and network has a name of its own and is removed on exit.

WP_VERSION=${WP_VERSION:-7.2}
PHP_VERSION=${PHP_VERSION:-8.5}
WOOCOMMERCE_VERSION=${WOOCOMMERCE_VERSION:-11.4.1}
# CI without a Docker Hub account sets `mirror.gcr.io/library/`.
HUB=${HUB_PREFIX:-}
IMAGE="${HUB}wordpress:${WP_VERSION}-php${PHP_VERSION}-apache"
RUN_ID="helpdock-wp-$$-${RANDOM}"
CACHE="$PWD/.cache"
WOOCOMMERCE="$CACHE/woocommerce-$WOOCOMMERCE_VERSION/woocommerce"

cleanup() {
  docker rm -f -v "$RUN_ID-web" "$RUN_ID-db" >/dev/null 2>&1 || true
  docker network rm "$RUN_ID" >/dev/null 2>&1 || true
}

fetch_woocommerce() {
  [ -f "$WOOCOMMERCE/woocommerce.php" ] && return
  mkdir -p "$CACHE/woocommerce-$WOOCOMMERCE_VERSION"
  curl -sSfL "https://downloads.wordpress.org/plugin/woocommerce.$WOOCOMMERCE_VERSION.zip" \
    -o "$CACHE/woocommerce-$WOOCOMMERCE_VERSION.zip"
  unzip -q -o "$CACHE/woocommerce-$WOOCOMMERCE_VERSION.zip" -d "$CACHE/woocommerce-$WOOCOMMERCE_VERSION"
}

start_database() {
  trap cleanup EXIT
  docker network create "$RUN_ID" >/dev/null
  docker run -d --name "$RUN_ID-db" --network "$RUN_ID" --network-alias db \
    -e MARIADB_ROOT_PASSWORD=test -e MARIADB_DATABASE=wordpress "${HUB}mariadb:11.8" >/dev/null
  for _ in $(seq 60); do
    docker exec "$RUN_ID-db" healthcheck.sh --connect --innodb_initialized >/dev/null 2>&1 && return
    sleep 1
  done
  echo 'The database did not start.' >&2
  return 1
}
