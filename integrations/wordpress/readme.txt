=== Helpdock ===
Contributors: helpdock
Tags: helpdesk, live chat, support, woocommerce
Requires at least: 7.1
Tested up to: 7.2
Requires PHP: 8.2
Stable tag: 0.1.0
License: GPL-2.0-or-later
License URI: https://www.gnu.org/licenses/old-licenses/gpl-2.0.html

Adds your Helpdock chat to your site and tells it, securely, which customer is signed in.

== Description ==

[Helpdock](https://github.com/Docker-Hunterpedia/Helpdock) is open-source customer support software that you host yourself. This plugin connects a WordPress or WooCommerce site to your own Helpdock:

* It adds the Helpdock chat widget to your pages, or to all of them except checkout.
* It signs the identity of a signed-in customer on your server, so your agents see who is writing and the customer finds their chat again on another device.

It reads no orders and changes nothing in your shop. Orders are connected inside Helpdock.

== What is sent, where and when ==

Everything goes to the Helpdock address you enter, and to no other service. **Nothing is loaded or sent before an address and a widget key are saved.**

When you save the settings, your server asks Helpdock for the widget's public configuration, sending your site's address. If a signing secret is saved and the brand accepts signed identities, it then sends one signed test identity, with the ID `wordpress-connection-check` and the name "WordPress connection check", to find out whether the secret is right. Helpdock keeps that as a contact with that name. Nothing about you or your customers is in it.

When a visitor opens a page that shows the chat, their browser loads the widget from your Helpdock and starts a session with it. This happens when the page loads, not only when the chat is opened. Helpdock receives what any web server receives (IP address, browser, your site's address) and whatever the visitor types in the chat. The widget keeps a random key in the browser's local storage so that the visitor finds their chat again. The widget's own behaviour is set in your Helpdock, which may also load a CAPTCHA provider you chose there.

For a signed-in customer, when a page with the chat loads, Helpdock also receives their **WordPress user ID, display name and email address**, signed with your secret. The secret itself never leaves your server.

The plugin sets one cookie, `helpdock_session`, for signed-in users only. It holds an opaque value that tells the page when somebody has signed out or somebody else has signed in, so that the next person on the same browser does not see the previous person's chat. It is removed at sign-out, and a copy is kept in the browser's local storage.

Your Helpdock's operator is responsible for what it stores. Mention the chat in your privacy policy.

== Installation ==

1. Upload the zip under Plugins → Add New → Upload Plugin, and activate it.
2. In Helpdock, under Settings › Channels › Widget, add your site's address to the allowed origins, turn on Signed identity and copy the signing secret.
3. In WordPress, open Helpdock in the menu. Enter the Helpdock address, the widget key (the `data-brand` value of the embed code) and the signing secret.

== Frequently Asked Questions ==

= Does it work with page caching? =

Yes. A page carries no identity and no security token. The browser asks for both, uncached, when the page has loaded. Do not cache `admin-ajax.php` or the REST API for signed-in users, which caching plugins already avoid.

= Can two sites use one Helpdock brand? =

Not with signed identity. Helpdock knows a customer by their WordPress user ID, so user 5 of one site would be taken for user 5 of the other. Use a brand per WordPress installation. The sites of one multisite network share their users and may share a brand.

= Where is the signing secret kept? =

In your WordPress database. It is never shown again after saving, and deleting the plugin removes it.

= I see a contact called "WordPress connection check". =

It is the test identity sent when you save the settings.

== Changelog ==

= 0.1.0 =
* First version: the chat widget, signed identity for signed-in customers, English and Arabic.
