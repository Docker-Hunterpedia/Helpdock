#!/usr/bin/env bash
# The WordPress plugin and WooCommerce orders together, in a browser (M24-10,
# M24-09, M24-03, M24-13): a shop with the built plugin, a real Helpdock api and
# worker, a scripted model and a mail catcher. Needs Docker, openssl, zip, a built workspace
# (`pnpm build`) and Playwright's Chromium; ports 8443, 8444, 18025, 18026 and 18999
# must be free. Removes everything it started.
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../.." && pwd)"
WOO_PROJECT="${WOO_PROJECT:-helpdock-woo-e2e}"
SHOP_COMPOSE_EXTRA=(-f "$here/compose.e2e.yml")
# shellcheck source=shop.sh
. "$here/shop.sh"

plugin="$("$root/integrations/wordpress/bin/build-zip.sh" | tail -n 1)"

start_shop https://127.0.0.1:8443
"${compose[@]}" cp "$root/integrations/wordpress/$plugin" cli:/tmp/helpdock.zip
"${compose[@]}" exec -T -u root cli chmod 644 /tmp/helpdock.zip
wp plugin install /tmp/helpdock.zip --activate
wp plugin is-active helpdock
# WooCommerce starts a new shop behind a "coming soon" page.
wp option update woocommerce_coming_soon no
# Nothing leaves this machine once the shop is installed.
wp config set WP_HTTP_BLOCK_EXTERNAL true --raw
wp config set WP_ACCESSIBLE_HOSTS helpdock.test,127.0.0.1,localhost
"${compose[@]}" cp "$here/e2e-mu-plugin.php" wp:/var/www/html/wp-content/mu-plugins/helpdock-e2e.php
"${compose[@]}" cp "$here/e2e-seed.php" cli:/tmp/seed.php
wp eval-file /tmp/seed.php --user=admin | sed -n 's/^SEEDED //p' >"$work/seed.json"

cd "$root"
NODE_EXTRA_CA_CERTS="$WOO_CERTS/ca.pem" HELPDOCK_SHOP_SEED="$work/seed.json" \
  pnpm --filter @helpdock/admin exec playwright test --config playwright.shop.config.ts --workers=1
