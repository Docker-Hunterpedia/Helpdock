# WordPress plugin

The plugin in [`integrations/wordpress/`](../../integrations/wordpress/) adds the
chat widget to a WordPress or WooCommerce site and signs the logged-in
customer's identity on the server (M24-10,
[ADR 0062](../decisions/0062-wordpress-plugin-in-the-repository.md)). It reads no
orders; a shop's orders are connected inside Helpdock.

It needs WordPress 7.1 or later, PHP 8.2 or later and an **https** Helpdock
address, and a Helpdock that has the `identity/verify` widget route (the release
with connected systems, 1.10.0 or later). It is licensed GPL-2.0-or-later and has its own version and changelog
(in [`readme.txt`](../../integrations/wordpress/readme.txt), which also states
what is sent, where and when).

## Install

1. Download `helpdock-<plugin version>.zip` from the assets of a
   [Helpdock release](https://github.com/Docker-Hunterpedia/Helpdock/releases),
   1.10.0 or later. The plugin has its own version, and is not in the WordPress
   plugin directory. To build it instead, run
   `integrations/wordpress/bin/build-zip.sh` in a checkout: it writes the zip to
   `integrations/wordpress/dist/`.
2. In WordPress, **Plugins › Add New › Upload Plugin**, then activate it.
3. In Helpdock, open **Settings › Channels › Chat widget** of a brand that no
   other website signs for:
   - add the site's address, for example `https://shop.example.com`, to
     **Where the widget may run**;
   - turn on **Signed identity** and save. Turning it on creates no secret:
     press **Replace**, then copy the new secret, which is shown once. Replacing
     stops the old secret everywhere it is used, so if your own code signs for
     this brand, give it the new one too. Do not replace to share a brand with a
     second website: see [One website per brand](#one-website-per-brand).
4. In WordPress, open **Helpdock** in the menu and enter:

| Field | Value |
|---|---|
| Helpdock address | `https://support.example.com`. A path is dropped, and an internationalised host is saved in its `xn--` form. |
| Widget key | The `data-brand` value of the embed code. |
| Signing secret | From step 3. It is never shown again; leave the field blank to keep it, or tick **Remove the saved secret**. |
| On every page | Off switches the chat off without losing the settings. |
| Hide it at checkout | With WooCommerce. |

Changing the address or the widget key forgets the saved secret unless a new one
is entered with it: the secret belonged to the old brand. Clearing both fields
and saving switches the plugin off. Deactivating keeps the settings; deleting the
plugin removes them, the secret included.

On a multisite network only a super administrator, or somebody with
`unfiltered_html`, can change the address or the widget key, because they decide
which script every visitor runs. For a site administrator those two fields are
read-only and a changed value is refused.

## One website per brand

Helpdock recognises a signed-in user by the WordPress user id, and every
installation numbers its users from 1. So the plugin signs the website it runs on
(`site`: the home address without its scheme, such as `example.com/shop`), and
Helpdock holds the brand to the first site that signs
([widget protocol](widget-protocol.md#the-signing-site)). Another installation
using the same brand gets anonymous chats and is told so on its settings page.
The sites of one multisite network share their users and sign as one, the
network's address.

> [!CAUTION]
> A different website needs its own brand. Pressing **Replace** for a different
> installation gives its users the earlier site's conversations: its user 5
> becomes the contact the earlier site's user 5 made.

### Moving the site, and copies of it

The plugin stores the site's name when the settings are saved, and signs only
while the home address still gives that name. Otherwise it sends **no identity**,
and signed-in users chat anonymously. So a `WP_HOME` built from the request
cannot be steered by a `Host` header, and a copy of the database at another
address (staging, say) signs nothing. The same applies once after an upgrade from
a version that stored no name.

When the **same installation** moves to a new address, or changes it (adding
`www`, say):

1. Open the plugin's settings and save, which accepts the new name.
2. The page then says another website signs for this brand. Press **Replace** in
   Helpdock and paste the new secret. The next signature pins the new address.

Do not save on a copy to make it sign: it has the same secret, and if it signs
first after a **Replace** it takes the brand from the real site.

> [!WARNING]
> The limit that remains: code of your own that signs for the same brand without
> `site` is still accepted, so it must not use user ids that WordPress also
> uses.

## What the settings page says after saving

The server makes one request, to the widget's
[`identity/verify`](widget-protocol.md#checking-a-signature-without-signing-anyone-in)
route, with a signature for the placeholder user `wordpress-connection-check`. It
creates no contact and no visitor, and pins no site.

| Notice | What to do |
|---|---|
| Connected | Nothing. |
| Add the signing secret | Paste it. Until then signed-in users chat anonymously. |
| The signing secret is not right | If no other website uses the brand, press **Replace** in Helpdock and paste the new one. |
| Helpdock accepts no signed identity | Turn **Signed identity** on, press **Replace** and paste the secret. |
| Another website already signs for this brand | Use a brand of its own. Only for the same installation at a new address, press **Replace** and paste the new secret. |
| The address of this site changed | See [Moving the site](#moving-the-site-and-copies-of-it). |
| Helpdock refused this site | Add the address the notice names to the allowed origins. |
| Helpdock does not know this widget key | Copy `data-brand` again. |
| Helpdock is limiting requests | Save again later; the check is limited to 10 per 10 minutes for one server address. |
| The clock of this server is more than five minutes away | Fix the server's time (NTP). |
| Helpdock could not be reached | Check the address, and that Helpdock is new enough. |

The check uses WordPress's safe HTTP functions, which refuse private network
addresses and ports other than 80, 443 and 8080. A Helpdock reachable only that
way shows "could not be reached" although the chat works in the browser; allow
the host with the `http_request_host_is_external` and
`http_allowed_safe_ports` filters.

With WooCommerce the page also links to **Settings › Connected systems**
(`/settings/brand/connections` on the Helpdock address), where a shop's orders are
connected.

For the assistant to answer a signed-in customer about their orders, connect
[WooCommerce](connections.md#woocommerce) and turn on both **Let the assistant
use orders** and **Recognise customers who are signed in to this shop** before
**Connect** (**Edit** changes them later): the plugin signs the WordPress user
id, which is WooCommerce's customer id. Without the second switch those
questions are handed to the team.

## Signed identity and page caches

A page carries the Helpdock address and widget key and nothing about the
visitor, so it may be cached. For a signed-in user
[`assets/loader.js`](../../integrations/wordpress/assets/loader.js):

1. asks `admin-ajax.php?action=rest-nonce` for a current REST nonce;
2. sends it to `POST /wp-json/helpdock/v1/identity`, which answers the current
   session with `{ user_id, email, name, ts, site }` and its signature,
   `no-store`;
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

Helpdock also keeps this itself, whatever the plugin does: once a customer has
written in a chat while signed in, the chat is shown only to them
([widget protocol](widget-protocol.md#chats-written-signed-in)).

This happens on the next page that runs the loader. A browser that leaves the
site signed in, with a session that later expires, keeps the key until then.

## Develop

Everything runs in containers; no PHP is needed on the host.

```bash
node --test integrations/wordpress/tests/js/loader.test.mjs
integrations/wordpress/bin/test.sh     # PHPUnit on WordPress and WooCommerce
integrations/wordpress/bin/e2e.sh      # the identity route over real HTTP
integrations/wordpress/bin/build-zip.sh
scripts/woocommerce/e2e.sh             # plugin, widget and orders in a browser
```

`WP_VERSION`, `PHP_VERSION` and `WOOCOMMERCE_VERSION` select versions; another
WooCommerce version also needs its zip's checksum in `WOOCOMMERCE_SHA256`. A new
string needs its Arabic translation in `languages/helpdock-ar.po`, compiled with
`wp i18n make-mo`; a test fails without it.
