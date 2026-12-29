# WordPress plugin

The plugin in [`integrations/wordpress/`](../../integrations/wordpress/) adds the
chat widget to a WordPress or WooCommerce site and signs the logged-in
customer's identity on the server (M24-10,
[ADR 0062](../decisions/0062-wordpress-plugin-in-the-repository.md)). It reads no
orders; a shop's orders are connected inside Helpdock.

It needs WordPress 7.1 or later, PHP 8.2 or later and an **https** Helpdock
address. It is licensed GPL-2.0-or-later and has its own version and changelog
(in [`readme.txt`](../../integrations/wordpress/readme.txt), which also states
what is sent, where and when).

## Install

1. Get `helpdock-<version>.zip`: from the `helpdock-wordpress-plugin` artifact of
   a CI run, or build it with `integrations/wordpress/bin/build-zip.sh`.
2. In WordPress, **Plugins › Add New › Upload Plugin**, then activate it.
3. In Helpdock, open the widget's settings (**Channels › Widget**):
   - add the site's address, for example `https://shop.example.com`, to
     **Where the widget may run**;
   - turn on **Signed identity** and copy the signing secret, which is shown once.
4. In WordPress, open **Helpdock** in the menu and enter:

| Field | Value |
|---|---|
| Helpdock address | `https://support.example.com`. A path is dropped. |
| Widget key | The `data-brand` value of the embed code. |
| Signing secret | From step 3. It is never shown again; leave the field blank to keep it. |
| On every page | Off switches the chat off without losing the settings. |
| Hide it at checkout | With WooCommerce. |

Clearing both the address and the widget key, then saving, switches the plugin
off. Deactivating keeps the settings; deleting the plugin removes them, the
secret included.

> [!WARNING]
> Use one brand for one WordPress installation. Helpdock recognises a signed-in
> customer by the WordPress user id, so two separate sites signing for one brand
> would mix up user 5 of one with user 5 of the other, and the same applies to a
> brand whose own system already signs identities with different ids.

## What the settings page says after saving

The server asks the brand's `config` route, and, with a secret saved, sends one
signed identity to the `session` route ([widget protocol](widget-protocol.md)).
That identity is the fixed placeholder `wordpress-connection-check`, so a brand
with a right secret gets one contact named **WordPress connection check**.

| Notice | What to do |
|---|---|
| Connected | Nothing. |
| The signing secret is not right | Copy it again. Generating a new one in Helpdock stops the old one. |
| Signed identity is off | Turn it on for the brand. |
| Helpdock refused this site | Add the address the notice names to the allowed origins. |
| Helpdock does not know this widget key | Copy `data-brand` again. |
| The clock of this server is more than five minutes away | Fix the server's time (NTP). |
| Helpdock could not be reached | Check the address. |

The check uses WordPress's safe HTTP functions, which refuse private network
addresses and ports other than 80, 443 and 8080. A Helpdock reachable only that
way shows "could not be reached" although the chat works in the browser; allow
the host with the `http_request_host_is_external` and
`http_allowed_safe_ports` filters.

## Signed identity and page caches

A page carries the Helpdock address and widget key and nothing about the
visitor, so it may be cached. For a signed-in user
[`assets/loader.js`](../../integrations/wordpress/assets/loader.js):

1. asks `admin-ajax.php?action=rest-nonce` for a current REST nonce;
2. sends it to `POST /wp-json/helpdock/v1/identity`, which answers the current
   session with `{ user_id, email, name, ts }` and its signature, `no-store`;
3. queues `Helpdock('identify', …)` and then loads the widget.

`user_id` is the WordPress user id, which is also WooCommerce's customer id. The
signed bytes are those of `canonicalIdentityJson`
([widget protocol](widget-protocol.md#signed-identity));
[`tests/vectors/identity.json`](../../integrations/wordpress/tests/vectors/identity.json)
is tested by the plugin and by the api.

### Signing out and changing user

The widget keeps the visitor's secret in the browser, and that secret opens the
conversations started with it (DOMAIN-RULES §4.1). The plugin sets a
script-readable cookie, `helpdock_session`, naming the signed-in user opaquely.
When the next page finds that person gone or replaced, the loader removes the
widget's `helpdock:<brandId>:visitor` key before the widget loads. A chat started
while signed out is kept when the same browser then signs in.

This happens on the next page that runs the loader. A browser that leaves the
site signed in, with a session that later expires, keeps the key until then.

## Develop

Everything runs in containers; no PHP is needed on the host.

```bash
node --test integrations/wordpress/tests/js/loader.test.mjs
integrations/wordpress/bin/test.sh     # PHPUnit on WordPress and WooCommerce
integrations/wordpress/bin/e2e.sh      # the identity route over real HTTP
integrations/wordpress/bin/build-zip.sh
```

`WP_VERSION`, `PHP_VERSION` and `WOOCOMMERCE_VERSION` select versions. A new
string needs its Arabic translation in `languages/helpdock-ar.po`, compiled with
`wp i18n make-mo`; a test fails without it.
