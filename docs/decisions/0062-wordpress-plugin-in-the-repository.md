# 0062 The WordPress plugin lives in this repository, in PHP, under the GPL

Status: accepted (owner decisions D-70, D-75, 2026-12-29)
Date: 2026-12-29

## Context

[M24](../in-development/M24-connected-systems.md) includes a WordPress plugin
that adds the widget and signs the logged-in customer's identity on the server.
It has to be PHP, which is not in the ARCHITECTURE §1 stack. The
[WordPress plugin directory](https://developer.wordpress.org/plugins/wordpress-org/detailed-plugin-guidelines/)
accepts GPL-compatible licences and recommends "GPLv2 or later"; it does not
name AGPL-3.0, Helpdock's licence.

## Decision

- The plugin lives in `integrations/wordpress/`. PHP is allowed there and nowhere
  else.
- It is licensed GPL-2.0-or-later, in its own `LICENSE`, and contains no code
  copied from the AGPL parts.
- It has its own version, changelog and CI job, and is released as a zip on
  GitHub first. Listing it in the WordPress directory is a separate step (D-75).
- The identity bytes are tested on both sides against one shared vector file.

## Consequences

- A change to the signed-identity format fails the plugin's tests in the same
  pull request.
- The project maintains a second language and follows WordPress and WooCommerce
  releases.
- Contributors to that folder contribute under the GPL, and CONTRIBUTING.md says
  so.

## Alternatives considered

- **A separate repository.** Cleaner history, but the format could change on one
  side without the other noticing.
- **AGPL for the plugin.** Consistent, but its place in the WordPress directory
  would be uncertain.
- **No plugin, a code snippet.** Owners would have to write PHP that handles a
  signing secret and page caches correctly.
