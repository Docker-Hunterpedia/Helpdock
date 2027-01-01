# @helpdock/api

## 1.13.0

### Minor Changes

- Phone layouts for staff below 600 px (M17-07, [#529](https://github.com/Docker-Hunterpedia/Helpdock/issues/529)): a bottom bar with Tickets, Search, Notifications and You, screens for the ticket list, a ticket, writing and details, and a notice on the areas made for a larger screen. Sheets and the writing screen close with the browser's Back. Nothing changes from 600 px up.
- The installed app's own name (M17-11, [#530](https://github.com/Docker-Hunterpedia/Helpdock/issues/530)): the setting `app.name` (`HD_APP_NAME`), on Settings › System and at `GET` and `PUT /api/install/settings/app` for install admins. It is written into both web manifests, the page's title and `apple-mobile-web-app-title`, and never into the customer's rating page.

### Patch Changes

- A click on a notification waits up to 5 seconds, instead of 1, for an open window to answer before it is reloaded.

## 1.12.0

### Minor Changes

- Staff can install Helpdock as an app (M17-06, [#526](https://github.com/Docker-Hunterpedia/Helpdock/issues/526)): a manifest per admin language, icons, three shortcuts, and a service worker that stores one offline page and nothing else. The page also shows when a proxy answers 502 to 504 or 520 to 526 because the server is down. An open app says when the server was updated and never reloads by itself.
- Push notifications end with the session of their device (M17-08, [#526](https://github.com/Docker-Hunterpedia/Helpdock/issues/526)): signing out, signing out everywhere, signing a browser out from Security, a password change or reset, a second-factor reset, a reused refresh token, and a deactivated or deleted account. A session that ran out, or that a role change ended, keeps them. Your account › Notifications lists every device with its last use. `POST /api/me/push-subscriptions/:id/seen` is new, and a push subscription has `installed` and `lastUsedAt`. Migration `0091_installed_app_devices`.
- Each push carries the unread count of its brand, which the app's icon shows.

### Patch Changes

- Clicking a notification opens the ticket in the window you already have, without reloading it.
- An unsent reply stays with its ticket while you open another one. It is kept in the page's memory only.

## 1.11.0

### Minor Changes

- Customer languages (M17-01, [#522](https://github.com/Docker-Hunterpedia/Helpdock/issues/522)). A brand has one list of languages it offers its customers, `enabledLocales`, changed on the new Settings › Brand › Languages page and read at `GET /api/brands/{brandId}/languages`; every existing brand keeps English and Arabic. The chat widget, help center, portal, web form, rating page, emails and Telegram bot use the customer's language and fall back to the brand's default. French is the first language offered beside English and Arabic, in beta. A contact's `locale`, in the public API and webhooks too, can be any of `en`, `ar`, `fr`, `es`, `de`, `pt-BR`, `tr`, `id` and `fa`. Migration `0089_customer_languages`.
- Help center articles, search, AI retrieval and drafts, and the importers work in every language a brand has enabled (M17-04, [#522](https://github.com/Docker-Hunterpedia/Helpdock/issues/522)). Articles in a stopped language are no longer shown to customers.
- A brand writes its own texts in every language it offers (M17-10, [#522](https://github.com/Docker-Hunterpedia/Helpdock/issues/522)): greetings, auto-replies, names and labels, help center names and links, canned replies, the handoff message, the Telegram welcome, signatures and job titles. From three languages on, forms have a tab per language, and the Languages page lists what is missing. A client that sends only `en` and `ar` leaves the other languages as they are. Help center categories and sections can be renamed. Migration `0090_brand_text_translations`.

### Patch Changes

- Help center and portal words that are not translated yet are marked as English for screen readers (M17-03).
- Starting the Telegram bot saves the customer's Telegram language on the contact, when it has none and the brand offers that language.
- Updated `glob` to 15.0.17 (GHSA-ph72-6qx5-m2gq, GHSA-w4g8-mp59-hhc3).

## 1.10.1

### Patch Changes

- A chat a customer wrote in while signed in on your site is no longer shown in that browser after they sign out, or to another customer who signs in on it (M24-14, [#518](https://github.com/Docker-Hunterpedia/Helpdock/issues/518)). It comes back when they sign in again, unless staff removed their signed-in identity from the contact. An expired identity that names the customer already signed in keeps their chat. A contact merge keeps a signed-in customer signed in, and removing their identity signs that browser out. With more than one api replica, stop the old ones before starting the new.
- Connecting a WooCommerce shop asks, on the confirmation step, whether to recognise customers who are signed in to the shop (M24-15, [#518](https://github.com/Docker-Hunterpedia/Helpdock/issues/518)).
- The "AI reply" label, the AI badge and the Assist button are easier to read in the dark theme.
- The api no longer stops with an error when it cannot send a live update because its Redis connection has closed.
- The chat widget reconnects by itself after the server closes its live connection.
- Updated `ws` to 8.23.4 (two high-severity denial-of-service advisories, GHSA-rx28-c24h-x234 and GHSA-w7p6-25gg-jppr), `minimatch` to 11.0.25 and `@grpc/grpc-js` to 1.14.6, which fix published security advisories.

## 1.10.0

### Minor Changes

- Connected systems (M24, [#503](https://github.com/Docker-Hunterpedia/Helpdock/issues/503) to [#515](https://github.com/Docker-Hunterpedia/Helpdock/issues/515)). Helpdock can look up a customer's orders in WooCommerce, Shopify, Zid, Salla or a brand's own system through one signed `https` address. It only reads. Nothing happens until an Admin adds a connection under Settings › Connected systems, up to five a brand. Agents see the records on the ticket and the contact. The assistant can answer from them, per connection, for a customer the conversation proves: a signed widget identity, an email that passes the sender check, or a 6-digit code emailed from the chat. A WordPress plugin adds the widget and signs the logged-in customer's identity; signed identity gains an optional `site` that keeps a brand to one website. **Shopify, Zid and Salla are built from their documentation and have not been tried on a real store.** Migrations `0084_external_connections`, `0085_widget_signing_site`, `0086_widget_email_codes` and `0087_connection_refresh_refused`.

### Patch Changes

- Erasing a contact now also clears the prompt and answer of the AI calls on their tickets, not only the redaction map.

## 1.9.0

### Minor Changes

- Contact fields (M23, [#499](https://github.com/Docker-Hunterpedia/Helpdock/issues/499)). Custom fields on contacts are shown, edited and searched in the admin app, `custom` is accepted when a contact is created, and a list row names the field a search matched. A brand can rename Customer id in English and Arabic. New `country` field type (ISO 3166-1 alpha-2). Choice options carry optional unique codes, a field holds up to 500 of them, and a renamed option is rewritten on every row, rule, template and view that names it. The contact form has two columns. An import no longer refuses a contact for a missing required field. Migration `0083_contact_fields`.

### Patch Changes

- Custom values are merged under a row lock, so two saves of one ticket, contact or account at the same moment no longer undo each other's fields.

- Security updates: `domutils` 4.1.2 (two high and four moderate advisories about slow or crashing reads of deeply nested HTML, reached through incoming email and crawled pages) and `sanitize-html` 2.18.2 (a script injection through SVG animation tags, which Helpdock's sanitiser does not allow). `pnpm` moves to 12.30.1 for a critical advisory in the build tool, which is not used while Helpdock runs.

## 1.8.0

### Minor Changes

- "View this ticket" in customer emails (M21-07): agent replies, both automatic replies and the satisfaction survey link to the ticket's portal page when the portal is on, the ticket is shown there and the address belongs to the ticket's own contact.

- Portal access ends with its cause (M21-08): a merge, an erasure, a removed, changed or unverified address, the portal turned off and a brand disabled or deleted delete the sessions, in the same transaction, and nothing brings them back. `maintenance.retention` deletes expired sessions and sign-in links every night. Migration `0082_portal_lifecycle`.

### Patch Changes

- Security: a contact's **Company manager** mark is removed when their account changes. A manager moved to another company stayed a manager there, and with that company on **Managers** could read all of its tickets in the portal. Existing marks are not changed; review them after upgrading.

- `ticket.status_changed` is sent when a customer marks a ticket solved in the portal (M21-09).

- Accessibility of the portal pages (M21-10): a focus ring on the ticket search, the current filter and page marked in forced colours, focus on a refused multi-select, and values in the other script isolated and aligned with their row.

## 1.7.0

### Minor Changes

- Customers can act on their tickets in the portal (M21-04): reply with attachments, open a new ticket (with "Only I should see this ticket" where the company can see tickets), mark their ticket solved, reopen it by replying inside the brand's reopen window, rate it, and past the window open a new ticket linked to the old one. A reply or a ticket from the portal carries the channel `portal` and behaves as an emailed reply or a web form ticket does. Adds migration `0080_portal_actions`.

- Staff control of the customer portal (M21-06). **Settings › Channels › Customer portal** turns it on per brand, chooses whether new customers may sign in and which departments it shows. An account sets who sees the company's tickets and who its managers are; a contact shows its portal sessions with **Sign out everywhere**; a ticket can be marked **Private to the requester**, and its participants say how they were added and whether they see it in the portal. Every change is audited.

- [#489](https://github.com/Docker-Hunterpedia/Helpdock/pull/489) [`b2246aa`](https://github.com/Docker-Hunterpedia/Helpdock/commit/b2246aae35cf8c883d2caacae5674b2acf07a12f) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Customers can read their tickets in the portal (M21-03). A signed-in customer's **My tickets** lists the tickets they requested or were copied on by staff, on every channel, newest change first, with Open and Solved, a search over subject and reference, 20 rows a page with a "Show more" link, and one of four statuses (Open, Waiting for you, Waiting for us, Solved). Where the customer's company shows every ticket to its members, a Mine and Company switch and a notice appear. A ticket's page shows who opened it, when and by which channel, every public and assistant message oldest first (including messages of tickets merged into it) with who wrote them, and its attachments through short-lived authorised links. A ticket that is not the customer's answers the help center's 404. The portal's signed-in pages now share one place that renews the session cookie, mask the CSRF token per response, and a contact created by a sign-in keeps the language of the page.

### Patch Changes

- Security updates for dependencies. `engine.io` 6.6.13 and `ws` 8.23.1 close denial-of-service holes in the live connections of the widget and the admin app, and `react-router` 8.5.4, `glob`, `minimatch`, `parse5`, `css-what`, `semver` and `cross-spawn` move to patched versions. No configuration changes.

- Files that customers send by email, web form or Telegram are now processed and can be opened. They were stored but stayed `pending`, because the media job only settles files marked `processing`. Migration `0081_recover_stuck_attachments` sends the files already stored on an existing install through the same check once.

- The ticket's thread names the statuses again when somebody changes one ("changed status Open → Solved"); the names were missing. A reply from a coworker of the requester carries their name instead of "Contact".

## 1.6.0

### Minor Changes

- [#481](https://github.com/Docker-Hunterpedia/Helpdock/pull/481) [`5603c7c`](https://github.com/Docker-Hunterpedia/Helpdock/commit/5603c7c355fdb5dd9bd0151c465edf12d4128afb) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Groundwork for the customer portal: no visible change (M21-01). A new `customer` principal, the portal's session and sign-in-link tables, and row-level-security policies that give it only the tickets, public messages and files it may read.
  
  Upgrade note: this release's `0079_customer_portal` migration rewrites every ticket, public message and attachment once under exclusive locks. Expect downtime proportional to their size, take a dump first, and see the operations guide.

- [#486](https://github.com/Docker-Hunterpedia/Helpdock/pull/486) [`00ba5fe`](https://github.com/Docker-Hunterpedia/Helpdock/commit/00ba5fe5c27f91a72e7f7a08f825d88f43862d4c) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Customers can sign in to a brand's help center with an emailed link (M21-02). With `brands.settings.portal.enabled` on, the help center header gains "My tickets" and "Sign in", and `/sign-in` asks for an address and emails a single-use link that is valid for 15 minutes and spent by pressing Continue, which starts a 30-day session (`__Host-` cookie). Sign out and Sign out everywhere end it. The page answers the same for known and unknown addresses; 5 requests per address and 20 per IP per hour; the built-in CAPTCHA is asked for when the brand's web form has it on. There is no admin screen for the setting yet (M21-06) and "My tickets" is a signed-in landing only (M21-03 builds the list).

- [#469](https://github.com/Docker-Hunterpedia/Helpdock/pull/469) [`c53a094`](https://github.com/Docker-Hunterpedia/Helpdock/commit/c53a0945d16f1e5fbf8a8189a4a72d4334864745) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Reply to one email of a ticket (M14-31). A Reply button on each email a customer sent opens the composer on a "Replying to" strip; the server quotes that email under the reply and sets `In-Reply-To` and `References` to it. The public reply request takes an optional `replyToMessageId`, and messages carry it back.

- [#468](https://github.com/Docker-Hunterpedia/Helpdock/pull/468) [`32c73a5`](https://github.com/Docker-Hunterpedia/Helpdock/commit/32c73a5f3c439ffeac7adb834e7e7818170c3295) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - The ticket header has a button that hides and shows the ticket list on a wide screen, in place of the full-width "Show the ticket list" row (M14-30).

### Patch Changes

- [#483](https://github.com/Docker-Hunterpedia/Helpdock/pull/483) [`4278aae`](https://github.com/Docker-Hunterpedia/Helpdock/commit/4278aaea8d20a27e148e9eb03cb86a93cf370a45) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Email that the receiving server reports as failing authentication, or as not matching its From address, no longer adds its Cc addresses to a ticket or marks its sender's address as verified.

- [#484](https://github.com/Docker-Hunterpedia/Helpdock/pull/484) [`1999804`](https://github.com/Docker-Hunterpedia/Helpdock/commit/1999804f1bdbf899d509a1af516d511dbac3f7aa) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Accepting an invitation with a Google, GitHub or Microsoft account that is not the invited address now always returns to the invitation with the typed name. On a slow first load it could show "this tab no longer knows which invitation it came from" instead.

## 1.5.0

### Minor Changes

- [#459](https://github.com/Docker-Hunterpedia/Helpdock/pull/459) [`f616fe3`](https://github.com/Docker-Hunterpedia/Helpdock/commit/f616fe30de4f90c9a8e51b387d1eaa12b20e0ba4) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - A brand can rename its four priorities, in English and Arabic, under Settings > Inbox > Priorities. Staff see the new names on the ticket list, header, menus, rules, SLA policies, filters and reports; customers and the API keep the fixed values.

### Patch Changes

- [#456](https://github.com/Docker-Hunterpedia/Helpdock/pull/456) [`059c9c5`](https://github.com/Docker-Hunterpedia/Helpdock/commit/059c9c545aaa250fe869c616c57bbbd5faf5f421) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - The composer's status box says "Leave the status" when no status is chosen, instead of showing a blank box.

- [#461](https://github.com/Docker-Hunterpedia/Helpdock/pull/461) [`7b8ab94`](https://github.com/Docker-Hunterpedia/Helpdock/commit/7b8ab94460c34e97de4fdada94fe7b208003cd58) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - The fuzzy half of ticket search uses the word index again on PostgreSQL 17.12, which had started reading every word of the brand for each search term.

- [#458](https://github.com/Docker-Hunterpedia/Helpdock/pull/458) [`b2002ae`](https://github.com/Docker-Hunterpedia/Helpdock/commit/b2002ae2e364386d66a1bf4e7b8334f87359ba8b) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Updates dependencies with security advisories (fast-uri, qs, ip-address, glob, nestjs-zod, @fastify/static) and makes the help center's slug builder trim hyphens without a slow regular expression.

## 1.4.1

### Patch Changes

- [#452](https://github.com/Docker-Hunterpedia/Helpdock/pull/452) [`1d41c6f`](https://github.com/Docker-Hunterpedia/Helpdock/commit/1d41c6fe223d0bc2dcb1c806919c9707c4a3cad3) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Fix the admin UX findings of the 2026-11 review ([#451](https://github.com/Docker-Hunterpedia/Helpdock/issues/451)). The sidebar is one tree for Tickets, Contacts, Help center, Reports and Settings, with an icon on every entry and a flyout on the collapsed rail. New pages open at the top, `#fragment` links reach their section, and unknown addresses get a "Page not found" inside the shell. The Statuses table shows the reader's language first, and the widget preview draws the selected mode and colour scheme. Brand gains a Data retention page, Profile takes your email and language from Security, and System's card is called System email. Save and Discard stay disabled until a form changes, labels sit above their fields, and the empty lists show one button. The audit log hides the page-view rows unless asked (`includePageViews`), and System's audit preview leaves them out too.

## 1.4.0

### Minor Changes

- [#446](https://github.com/Docker-Hunterpedia/Helpdock/pull/446) [`f4138d4`](https://github.com/Docker-Hunterpedia/Helpdock/commit/f4138d4fa80136264d8ef581cba78b4d052a1142) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Brands that pick Noto Sans or Vazirmatn for their help center theme now get those typefaces, self-hosted, instead of the system font.

## 1.3.0

### Minor Changes

- [#425](https://github.com/Docker-Hunterpedia/Helpdock/pull/425) [`aa37bb5`](https://github.com/Docker-Hunterpedia/Helpdock/commit/aa37bb554b6fab3d0d92f6e6e40f4adfe56c68d8) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Arabic copy: the break-glass picker no longer calls a biometric "بصمة" (fingerprint) in general.

- [#435](https://github.com/Docker-Hunterpedia/Helpdock/pull/435) [`ae5e6c2`](https://github.com/Docker-Hunterpedia/Helpdock/commit/ae5e6c2dea625eb61debb1b4f911a24e4e941ec4) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Google and GitHub sign-in buttons are now drawn only when both a client id and a client secret are set, as Microsoft's already was, so a missing secret no longer fails after the consent screen. The passkey routes (`/api/auth/passkey/*`, `/api/auth/enrolment/passkey/*`, `/api/me/passkeys*`) now refuse bodies over 64 KiB with 413.

- [#439](https://github.com/Docker-Hunterpedia/Helpdock/pull/439) [`924371e`](https://github.com/Docker-Hunterpedia/Helpdock/commit/924371e57208fbf63db3aeaee8ae61961a7fc861) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - The ticket reply box is one line until opened and the details panel becomes a drawer below 1440 px, so the thread stays readable at 1280 x 720; `[` hides the ticket list and the header's Macro button gives way to the composer's and the command palette's.

- [#429](https://github.com/Docker-Hunterpedia/Helpdock/pull/429) [`064ea3f`](https://github.com/Docker-Hunterpedia/Helpdock/commit/064ea3f53751a3ee6b6898f21d27e162135a2575) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Custom fields gain four types: long text, link, email and person. A link must be https and is never fetched, a person must be staff of the brand, and the ticket list filters answer all four.

- [#436](https://github.com/Docker-Hunterpedia/Helpdock/pull/436) [`8672386`](https://github.com/Docker-Hunterpedia/Helpdock/commit/867238609ca8c18fe3a2cff91f30a63ee00bd0a8) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Admin first-run screens (Contacts, Help center, Views, Macros, Rules) now show an empty state with the action that fills them, and lists show a skeleton while they load.

- [#422](https://github.com/Docker-Hunterpedia/Helpdock/pull/422) [`ee6a7db`](https://github.com/Docker-Hunterpedia/Helpdock/commit/ee6a7db6bb93d3d40937de51b5eab42d98da6317) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Entra ID first links (staff SSO OIDC and the Microsoft sign-in button) now also require the ID token's `idp` claim to be absent or to name the pinned tenant, so a B2B user made a member whose home tenant vouches for the domain can no longer link by email.

- [#432](https://github.com/Docker-Hunterpedia/Helpdock/pull/432) [`9ea5515`](https://github.com/Docker-Hunterpedia/Helpdock/commit/9ea5515b7e20254a6ac40e4759f6b8a39b90a899) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Mailbox-aware views and rules (M14-26): filter tickets by the mailbox they arrived at and the address the customer wrote to; rule conditions on both; rule actions "set reply address" and "mark as spam".

- [#434](https://github.com/Docker-Hunterpedia/Helpdock/pull/434) [`7708fbc`](https://github.com/Docker-Hunterpedia/Helpdock/commit/7708fbc2a1d3a421434b1e0eccaddb70c6bbf259) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Typing `@` in an internal note lists the people who can see the ticket's department, with presence, and writes the handle the notification resolver already reads. New `GET /api/brands/:brandId/tickets/:ticketId/mention-candidates`.

- [#441](https://github.com/Docker-Hunterpedia/Helpdock/pull/441) [`69ceae5`](https://github.com/Docker-Hunterpedia/Helpdock/commit/69ceae51bf5d52729e03f691ef2134b92cd3f970) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Below 1024 px the ticket workspace opens on the list, a ticket is pushed over it with a back button, and the details open as a drawer.

- [#431](https://github.com/Docker-Hunterpedia/Helpdock/pull/431) [`347861f`](https://github.com/Docker-Hunterpedia/Helpdock/commit/347861f8141a3601e8f9e77940187f687c0ff841) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Staff can turn on notification sounds per event in Your account, with a once-a-minute reminder while a live chat waits; the choice follows them to other browsers.

- [#433](https://github.com/Docker-Hunterpedia/Helpdock/pull/433) [`78c6888`](https://github.com/Docker-Hunterpedia/Helpdock/commit/78c6888c730e41d7b2bb74b0c734aab0f85af28d) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Saved replies and macros gain a shortcut: type `/refund` in a reply, at the start of a line or after a space, and press Tab or Enter to insert it. A shortcut is unique where the item is offered and a taken one is refused. `{{contact.first_name|there}}` renders a fallback for an empty value, a reply with an unknown placeholder or an unclosed `{{` is refused on save with each one named, `{{` in the composer lists the placeholders this ticket can fill, and the picker puts your own and the most used items first (`use_count`, migration 0077).

- [#427](https://github.com/Docker-Hunterpedia/Helpdock/pull/427) [`0725b7e`](https://github.com/Docker-Hunterpedia/Helpdock/commit/0725b7ea4d40f27d41e14fa3b92c146b8dbc649c) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - The ticket list now embeds each ticket's assignee name (`assignee: { id, name }`), so Agents, who cannot read the staff list, see who has each ticket.

### Patch Changes

- [#413](https://github.com/Docker-Hunterpedia/Helpdock/pull/413) [`b07f759`](https://github.com/Docker-Hunterpedia/Helpdock/commit/b07f759f6ece9b1d72c7d394aa2010f7bc421a7c) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Update nodemailer to 10.1.7 (with mailparser 3.9.47, which uses the same release) to fix three address-parsing flaws, where a nested comment, a `;` inside quotes or a `>` inside a quoted local part could turn header text into an extra recipient or a different domain. Update Fastify to 5.12.7 to fix a header validation bypass.

- [#417](https://github.com/Docker-Hunterpedia/Helpdock/pull/417) [`c3d7d6c`](https://github.com/Docker-Hunterpedia/Helpdock/commit/c3d7d6c65f057b5a658ffa9f3746bbfde277eed9) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Arabic back arrows and other directional icons in the admin now point the right way.

## 1.2.0

### Minor Changes

- [#380](https://github.com/Docker-Hunterpedia/Helpdock/pull/380) [`66883b9`](https://github.com/Docker-Hunterpedia/Helpdock/commit/66883b9f9b13f7a1450970dfd9fe48edcf1091e2) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Bulk edit in the ticket list (M14-04): row checkboxes, `x` / `Shift`+`x` / Shift-click selection, a bulk bar, a preview that lists what cannot change, an Undo toast and "Undo last bulk change" in the command palette. A bulk edit's assignment notifications fold into one line in the bell and the email batch; `GET /notifications` rows gain `bulkOperationId`.

- [#362](https://github.com/Docker-Hunterpedia/Helpdock/pull/362) [`bdadb16`](https://github.com/Docker-Hunterpedia/Helpdock/commit/bdadb1616c33b66ed50a2ef28bd40dc486ae59aa) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Inbox empty states name why a view is empty and hint at the keyboard shortcuts (M14-06).

- [#367](https://github.com/Docker-Hunterpedia/Helpdock/pull/367) [`b1cefab`](https://github.com/Docker-Hunterpedia/Helpdock/commit/b1cefab7d8a246515beae5e0fef6971481264808) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Snooze a ticket until a time you choose (M14-02). A seeded Snoozed status, a wake timer through the outbox, wake paths for time, a customer reply, an SLA step and Wake now, and a Snoozed view; the resolution clock pauses while a response clock keeps running. `PATCH /tickets/:id` takes `snoozedUntil`, `GET /tickets/:id/snooze-presets` answers the menu, and `GET /tickets` takes `snoozed=exclude|only|include`.

- [#372](https://github.com/Docker-Hunterpedia/Helpdock/pull/372) [`1eab844`](https://github.com/Docker-Hunterpedia/Helpdock/commit/1eab844c9c69611108810bd0a76012eb7d78d041) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Change many tickets at once (M14-03). `POST /tickets/bulk` previews or applies one set of changes to up to 50 tickets, each through the same code as a single edit, so its rules, activity, events, wakes and SLA effects are the same. An apply is one transaction against the ids the preview named, `POST /tickets/bulk/:operationId/undo` puts it back within 60 seconds, and a bulk close asks for its survey after that window. Staff only; not part of the public API v1.

- [#370](https://github.com/Docker-Hunterpedia/Helpdock/pull/370) [`4e77591`](https://github.com/Docker-Hunterpedia/Helpdock/commit/4e77591f386d8efb8ee520795c17f204f80c8811) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Command palette (M14-05). `Ctrl`/`⌘` + `K`, or the sidebar Search, opens a dialog that finds tickets (an exact reference or number first), contacts, articles, every page and settings tab, in English or Arabic, and the actions of the screen. `GET /api/brands/:brandId/quick-search?q=&limit=&locale=` answers `{ tickets, contacts, articles }` under the caller's own scope: a ticket in a department they cannot reach is never offered, and a section they may not read is `skipped`, one that errors or runs past 300 ms is `failed`, and the others still answer. Ten requests a second for one person.

- [#365](https://github.com/Docker-Hunterpedia/Helpdock/pull/365) [`c884c11`](https://github.com/Docker-Hunterpedia/Helpdock/commit/c884c1107223db01e08dd9de6db0df0cec200bc4) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Routing tab and Test routing (M14-09): Admin > Automation > Routing explains the four steps a new ticket goes through (arrival, rules on Ticket created, AI triage, assignment) with links to where each is edited, and Test routing walks a sample message through them without creating, sending or logging anything. It shows the department, a blocked or automated sender, the matching contact, each rule's conditions and actions, whether AI triage would be queued, the SLA first-response due time and who the rotation would pick right now. New routes: `GET /api/brands/:brandId/routing` and `POST /api/brands/:brandId/routing/test`, both `ticketing:manage` and limited to the reader's departments.

- [#406](https://github.com/Docker-Hunterpedia/Helpdock/pull/406) [`15c7759`](https://github.com/Docker-Hunterpedia/Helpdock/commit/15c7759b92af4a8aecbda223b680f372c2dbc211) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - A "Get set up" checklist for Admins (M14-13): nine steps that tick themselves from the brand's own data, a progress entry at the foot of the sidebar, and `GET /api/brands/:brandId/setup-checklist` with `POST …/dismiss` to hide it per person and brand.

- [#384](https://github.com/Docker-Hunterpedia/Helpdock/pull/384) [`05dc7bc`](https://github.com/Docker-Hunterpedia/Helpdock/commit/05dc7bc2412aaf2ae948898de021944893edf10f) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Filter the ticket list and saved views by custom fields, and pin one select field as a chip (M14-16). `GET /tickets` and the public `GET /api/v1/tickets` take repeatable `fieldFilter` parameters, one JSON object each (`any_of`, `not_set`, `is`, `before`, `after`, `between`, `contains`); the api checks them against the brand's field definitions and answers 400 for a key that is not a ticket field or an operator its type cannot answer. A field hidden from Agents can be filtered only by Admins and Team Leaders. Views keep the filters. `PATCH` and `POST /custom-fields` take `pinned` (one ticket select field per brand), and every definition now carries it. Migration `0070` adds `custom_field_defs.pinned` and its partial unique index.

- [#382](https://github.com/Docker-Hunterpedia/Helpdock/pull/382) [`e82d2c1`](https://github.com/Docker-Hunterpedia/Helpdock/commit/e82d2c1fa49e8e8e9f194effccf5debbadca9043) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Idle agents marked away (M14-18): a department setting "Mark idle agents away after" (off, or 10 to 240 minutes) on Ticketing › Assignment. The admin reports "active in the last minute" over `/staff` (`presence:active`), the presence sweep marks a person away after their shortest limit without a report from any tab, the rotation stops picking them, and any activity brings them back with a one-time notice. `departments.idle_away_minutes` (migration `0068`). The admin's per-tab five-minute away timer is replaced by this; choosing Away in the account menu is unchanged.
  
  Existing departments get a 10-minute idle limit, the closest to 1.0's 5-minute away timer the 10-minute minimum allows. Admins can change it, or turn it off, per department in Ticketing › Assignment.

- [#409](https://github.com/Docker-Hunterpedia/Helpdock/pull/409) [`af7da4e`](https://github.com/Docker-Hunterpedia/Helpdock/commit/af7da4ebd482214a374cf8aea4a7ae7aecc3ada5) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Settings area with grouped navigation (M14-21): the sidebar's Admin group is one Settings entry opening Your account, Brand, Inbox, Channels, AI, Developers and Install, each showing only what the person's role may open. Every old `/admin/…` and `/me/…` address redirects to its new place, keeping its query string; the Views group in the sidebar folds, remembered per person. Links the api writes into emails and OAuth returns point at the new addresses.

- [#379](https://github.com/Docker-Hunterpedia/Helpdock/pull/379) [`13e9165`](https://github.com/Docker-Hunterpedia/Helpdock/commit/13e9165dd886e99e807155a71c2ecce2a710db62) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Break-glass install admins can sign in under SSO enforcement with a password and a fresh authenticator code or a user-verified passkey (ADR 0053). A passkey is also a valid second factor after an SSO assertion. Break-glass never takes a recovery code, and trusted browsers and passwordless passkey sign-in stay refused under enforcement.
  
  Upgrade note: passkeys added before this release count as unverified for break-glass. An admin who relied on one should re-register it with a PIN or biometric, or keep an authenticator app.

- [#381](https://github.com/Docker-Hunterpedia/Helpdock/pull/381) [`3bae4fd`](https://github.com/Docker-Hunterpedia/Helpdock/commit/3bae4fd3b0014ea8dbdb4ba834a40bb1895ab115) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Install admins see passkeys on Settings › Authentication: whether they work, the RP ID they were made for, and how many exist. When the install's address changes, a warning (also on the System page) offers "Move passkeys", which removes every passkey, pins the new host, records `auth.passkey.rp_moved` and emails each holder, all in one transaction, and refuses while it would lock out a break-glass admin or an account that must have a second factor. `GET /api/install/passkeys` and `POST /api/install/passkeys/move` are new. The Security page can redraw recovery codes with a passkey.

- [#363](https://github.com/Docker-Hunterpedia/Helpdock/pull/363) [`b56a64c`](https://github.com/Docker-Hunterpedia/Helpdock/commit/b56a64c7942e46da664b043c180c68e63cfea7b2) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Microsoft sign-in for one organisation's work accounts (M18-08): a third built-in provider next to Google and GitHub, set up under Settings > Authentication or with `HD_OAUTH_MICROSOFT_TENANT_ID`, `HD_OAUTH_MICROSOFT_CLIENT_ID` and `HD_OAUTH_MICROSOFT_CLIENT_SECRET`. Tokens are held to the one tenant (exact issuer and `tid`), accounts are bound by tenant and object id, and an address makes a first link only for a member whose email domain Microsoft has verified (`xms_edov`); anyone else connects Microsoft from the security page. Personal Microsoft accounts can be allowed with `oauth.microsoft.allowConsumers` (off by default, connect-only). Changing the tenant leaves the old Microsoft connections unable to sign in; each person's is replaced when they connect Microsoft again.

- [#383](https://github.com/Docker-Hunterpedia/Helpdock/pull/383) [`a258bc9`](https://github.com/Docker-Hunterpedia/Helpdock/commit/a258bc915b720b76ea84259b0c053a844443320a) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Notification settings and one-click unsubscribe (M14-11): the Email schedule card on Your account › Notifications (Right away, hourly or daily digest at an hour, Off; Pause; Send me a test email), a status line there and in the bell's panel, and an Urgent caption in the matrix. Every notification email carries `List-Unsubscribe` and `List-Unsubscribe-Post` (RFC 8058) and a footer link to a confirmation page at `/unsubscribe/<token>`. The token is signed, purpose-bound and valid for a year; a `GET` changes nothing, the `POST` unsubscribes idempotently and is audited. New: `GET`/`POST /api/public/unsubscribe/:token`, `POST /api/brands/:brandId/notifications/test-email`, `emailUnsubscribed: false` on `PUT /api/me/notification-preferences`, and `emailConfigured` and `digestTimeZone` in its view.

- [#371](https://github.com/Docker-Hunterpedia/Helpdock/pull/371) [`f00afba`](https://github.com/Docker-Hunterpedia/Helpdock/commit/f00afba2f8efa72434f20c1e6efdb570cad7e368) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - A passkey is now a second factor (M18-03). After a password, a sign-in link, OAuth or an SSO assertion that does not vouch for IdP MFA, `POST /api/auth/passkey/second-factor/{options,verify}` answer the challenge beside an authenticator code and a recovery code, on the same three attempts and the same 15-minute lock. The sign-in answer gains `factors`, the enrolment challenge is renamed `second-factor-enrolment-required` (the old name is still read) and takes a passkey at `POST /api/auth/enrolment/passkey/{options,confirm}`, and "has a second factor" means an app or a passkey everywhere. Recovery codes are drawn with the first second factor of either kind and can be redrawn with a passkey at `POST /api/me/passkeys/recovery-codes`. Turning the app off now takes the lock passkey add and remove take, so an Admin can never be left with no second factor. Deleting a person deletes their passkeys.
  
  For one release the enrolment challenge still goes out as `totp-enrolment-required`, so an admin bundle cached from before this change keeps working; every reader accepts both names.

- [#364](https://github.com/Docker-Hunterpedia/Helpdock/pull/364) [`50a02f7`](https://github.com/Docker-Hunterpedia/Helpdock/commit/50a02f7213b49747163827eedf8fd1da0ef0912d) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Staff can add, rename and remove passkeys from Security, `/api/me/passkeys` (M18-02). Each change asks for the password, a live code or an existing passkey first, an account holds at most ten, and the last second factor of an Admin cannot be removed. Additions and removals are audited and emailed, and a password reset now says how many passkeys it kept.

- [#376](https://github.com/Docker-Hunterpedia/Helpdock/pull/376) [`2361174`](https://github.com/Docker-Hunterpedia/Helpdock/commit/236117459de3bc1982508094cca733d3751bd968) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - A passkey can be the whole sign-in (M18-04). `POST /api/auth/passkey/options` mints options that are the same for every caller (a discoverable credential, user verification required, no `allowCredentials`), and `POST /api/auth/passkey/verify` opens the session a password and a second factor would, with no second step and `method: passkey, secondFactor: passkey-uv` in the audit trail. Every refusal that could reveal an account (unknown credential, bad signature, missing user verification, replay, regressed counter, deactivated person, no active brand) answers `invalid-credentials`, failures spend the same per-IP budget as the password form, and both routes answer `sso-required` under SSO enforcement. The sign-in page gains the "Sign in with a passkey" button and the browser's autofill on the email field. The security emails and the Passkeys card say again that a passkey can sign you in.

- [#385](https://github.com/Docker-Hunterpedia/Helpdock/pull/385) [`aaf5df1`](https://github.com/Docker-Hunterpedia/Helpdock/commit/aaf5df1423edac518d7776cd17d688da13dfb899) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Profile for customers (M14-12): a Profile tab on Your account with a public name, job title in English and Arabic, phone, photo and time zone. Customers see the public name (the first name until one is set) in the widget, on email replies, in the survey and on the Meta channels, never the full name or an email address. Photos are sniffed, cropped and re-encoded to 256 and 64 px WebP, rate limited to ten uploads per account per quarter-hour, and served by five-minute presigned links issued only for a message's author — the widget's online line names the agents and draws initials, never a photo. A replaced photo's old folder is deleted only after the request commits, and an hourly sweep removes folders nothing references. Replies and signatures gain `{{agent.name}}`, `{{agent.full_name}}`, `{{agent.title}}`, `{{agent.phone}}` and `{{department.name}}`. `GET`/`PATCH /api/me/profile` gain the new fields, `POST`/`DELETE /api/me/profile/photo` are new, and the widget's agent gains `title`. The daily digest and the snooze presets read the person's own time zone.

- [#389](https://github.com/Docker-Hunterpedia/Helpdock/pull/389) [`30d5163`](https://github.com/Docker-Hunterpedia/Helpdock/commit/30d5163ab1d25ff3bc23b683e46d9c984e9d852c) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - A single-use recovery code can now finish a sign-in that began with an SSO assertion while SSO enforcement is on ([#387](https://github.com/Docker-Hunterpedia/Helpdock/issues/387)). It was refused before, which locked out an SSO user whose IdP does not vouch for MFA and who lost the phone their authenticator was on. Break-glass (a password first factor) still never takes a recovery code, and trusted browsers stay refused after SSO.

- [#392](https://github.com/Docker-Hunterpedia/Helpdock/pull/392) [`2ace03b`](https://github.com/Docker-Hunterpedia/Helpdock/commit/2ace03bbfe91849e1bdde0d05a8ad6890b686c34) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - The security page can now replace an authenticator app in one step ([#373](https://github.com/Docker-Hunterpedia/Helpdock/issues/373)). An account that must have a second factor and holds only the app could neither turn it off nor enrol over it, so a lost phone left only recovery codes. *Replace app* proves a step-up — a code from the current app, a recovery code, a passkey, or the password with a recovery code — stages a fresh secret, and swaps it only after a code from the new app verifies, in one transaction under the account-row lock. The holder is emailed and the api writes `auth.second_factor.rotated`.

- [#395](https://github.com/Docker-Hunterpedia/Helpdock/pull/395) [`ea9de0f`](https://github.com/Docker-Hunterpedia/Helpdock/commit/ea9de0ff3a7a015ff926a61721f8237b80490f61) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Fields required to close (M14-17): a ticket custom field can be marked required to close in Ticketing › Custom fields. A close by a person or an API key is then refused with 409 `fields-required-to-close` and a list of the keys that are still empty, in the ticket workspace, the public API and bulk edits; rules, time-based rules, merges and spam still close, and their activity row records the fields they went without. The error body's `lifecycle` object gains optional `fields`.

- [#407](https://github.com/Docker-Hunterpedia/Helpdock/pull/407) [`fb63a26`](https://github.com/Docker-Hunterpedia/Helpdock/commit/fb63a260c09d09ba8cb9750f862ed28e63083682) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - An install admin can now reset another person's second factor ([#398](https://github.com/Docker-Hunterpedia/Helpdock/issues/398)). From the Staff row menu, after confirming it is them, the admin removes the person's authenticator app, passkeys and recovery codes in one transaction: every session is revoked, `auth.second_factor.reset` is audited, and the person is emailed through the outbox. At their next sign-in they enrol again, as a newly promoted Admin does. Refused for your own account, when the factors changed while the confirm was open, and for the last break-glass admin while SSO is enforced; ten resets an hour per admin.

- [#393](https://github.com/Docker-Hunterpedia/Helpdock/pull/393) [`4034ac0`](https://github.com/Docker-Hunterpedia/Helpdock/commit/4034ac0a61d0a5283ccc9fcf35ae76e829ae7c8e) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Outgoing email can now be set up, changed and tested after first-run setup ([#369](https://github.com/Docker-Hunterpedia/Helpdock/issues/369)): **Admin › System › Outgoing email**, for install admins, holds the same fields the wizard's step 3 does — server, port, TLS mode, credentials, From address and name — with a **Send a test email** that shows the server's answer. The password is write-only and stays encrypted at rest; fields pinned by `HD_SMTP_*` variables are drawn locked. The System page warns on a banner and on its health card while no sender exists, and while it is missing, forgot-password and magic-link say so — `email-unavailable`, the same for every address — and point to an admin instead of claiming an email was sent. A stored password is reused only while server, port and username are unchanged (otherwise `smtp-password-required`), and a rate-limited test answers 429 with `Retry-After`.

- [#391](https://github.com/Docker-Hunterpedia/Helpdock/pull/391) [`d0cb213`](https://github.com/Docker-Hunterpedia/Helpdock/commit/d0cb213f97f49fa6c46b66f2a2c94dba8b2f7243) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - A **Snooze** action for workflow rules and macros ([#368](https://github.com/Docker-Hunterpedia/Helpdock/issues/368)): it names one of the Snooze menu's four times — in 1 hour, in 4 hours, next business day, next week — and the server resolves it to an instant against the ticket's department calendar when the rule runs or the macro is applied. The wake timer, activity and outbox event are a manual snooze's. The builders offer it in place of the Snoozed status, which no editor offers as a set-status target.

### Patch Changes

- [#400](https://github.com/Docker-Hunterpedia/Helpdock/pull/400) [`3ed03a7`](https://github.com/Docker-Hunterpedia/Helpdock/commit/3ed03a788914b21f71a32e694255987c46318c64) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Update dependencies with security fixes: build tooling, zod 4.6.7, undici 7.30.1 and 8.12.2, and happy-dom 21.0.4 (test only).

- [#357](https://github.com/Docker-Hunterpedia/Helpdock/pull/357) [`6eec1bf`](https://github.com/Docker-Hunterpedia/Helpdock/commit/6eec1bf2b57a0d2139bea0d3b31148feb6cea667) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Fix paced notification emails: an urgent cut that lands while the batch job is running now pulls the delayed job earlier instead of waiting for the hourly rebuild.

- [#358](https://github.com/Docker-Hunterpedia/Helpdock/pull/358) [`fea4eec`](https://github.com/Docker-Hunterpedia/Helpdock/commit/fea4eec531fe64457eddb04bcfc458d16d0b8a06) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Changing a status's "pauses SLA" setting now pauses or resumes the SLA clocks of the tickets already in that status.

- [#390](https://github.com/Docker-Hunterpedia/Helpdock/pull/390) [`ba1130c`](https://github.com/Docker-Hunterpedia/Helpdock/commit/ba1130c94cc6745ab375d2b29a66671b7731ce36) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Changing a status's system state across the closed boundary is no longer a silent relabel. Moving it into a closed state needs the live-ticket count confirmed (`confirmCount`, else `409 status-change-needs-confirmation`) and then closes those tickets in batches through the lifecycle: `closed_at`, the resolution clock met, and a `ticket.closed` event and webhook per ticket, with no satisfaction survey. Moving it out of a closed state is refused with `409 status-has-closed-tickets` while the status holds tickets. A ticket in a closed status that the batch has not reached yet behaves as open, and on worker boot tickets an earlier edit left in a closed status without a `closed_at` are closed through the lifecycle, without surveys.
  
  Upgrade note: on the first worker boot after upgrading, tickets an earlier status edit left in a closed status without a `closed_at` are closed. Their `closed_at` is the boot time, their resolution clock is met, no satisfaction survey is sent, and each fires one `ticket.closed` webhook or rule run.

- [#404](https://github.com/Docker-Hunterpedia/Helpdock/pull/404) [`4828482`](https://github.com/Docker-Hunterpedia/Helpdock/commit/4828482ddb17eb51b2015ead17c89eb90f3a3943) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Fix requests hanging when as many arrive together as the database pool has connections: the profile, authenticator-app replacement, OAuth connect and passkey routes took a second pooled connection for install-wide settings while holding one.

- [#410](https://github.com/Docker-Hunterpedia/Helpdock/pull/410) [`2ec0def`](https://github.com/Docker-Hunterpedia/Helpdock/commit/2ec0defeb81dc0179130bb12dc19c4376dd6b84d) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - The passkey status and move routes read the RP ID pin on the install-admin request's own connection instead of a second pooled one. Two reads there still use their own connection (a paused install's second-factor check per holder, and the move itself); both are install-admin only.

- [#405](https://github.com/Docker-Hunterpedia/Helpdock/pull/405) [`e3e3737`](https://github.com/Docker-Hunterpedia/Helpdock/commit/e3e37374124d306fa22bd73765573c58924b5121) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - A stored secret is no longer sent to a destination it was not saved for ([#399](https://github.com/Docker-Hunterpedia/Helpdock/issues/399)). An IMAP mailbox's password (save and Test IMAP), an AI provider's API key, the embeddings and transcription API keys and an OIDC client secret are reused by a save that sends none only while the IMAP host, port, username and TLS mode, the provider kind and base URL, the embeddings base URL, the transcription endpoint, or the OIDC issuer are unchanged. Otherwise the call is refused with 400 (`password-required`, `credential-required`, `embedding-key-required`, `transcription-key-required`, `sso-client-secret-required`) and a field error on the secret, nothing is stored, and no connection is opened; the admin forms open the secret field and say so on it.

- [#403](https://github.com/Docker-Hunterpedia/Helpdock/pull/403) [`52b18e8`](https://github.com/Docker-Hunterpedia/Helpdock/commit/52b18e874b29942d4a3b54513ec3d3d83ae20bd9) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Unsubscribe links issued before "Turn email back on" are refused with the usual 404, so a forwarded old email can no longer switch notification email off again ([#397](https://github.com/Docker-Hunterpedia/Helpdock/issues/397)).

- [#360](https://github.com/Docker-Hunterpedia/Helpdock/pull/360) [`0fa28c1`](https://github.com/Docker-Hunterpedia/Helpdock/commit/0fa28c1aeaea1a2c8b41421c39d5316fc4a6028c) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Stop sending a redundant `contact.updated` for a contact created in the same transaction, and take contact locks in id order when a verified identity changes hands during `attachVerifiedIdentity`.

## 1.1.0

### Minor Changes

- [#324](https://github.com/Docker-Hunterpedia/Helpdock/pull/324) [`4f8692c`](https://github.com/Docker-Hunterpedia/Helpdock/commit/4f8692c855d69983a2e4799bee3b9e0e4da5d39e) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Keyboard shortcuts across the admin (M14-01): press `?` for the shortcut sheet, `g` then a letter to open a view or page, `e` to close the open ticket, `a`, `s`, `p` and `t` for its assignee, status, priority and tags, and `⌘`/`Ctrl`+`Enter` to send from the composer (add `Shift` to send and close). Shortcuts work on an Arabic keyboard layout, and a "Single-key shortcuts" switch in the sheet, saved to your account, turns off every shortcut without a modifier (WCAG 2.1.4).

- [#321](https://github.com/Docker-Hunterpedia/Helpdock/pull/321) [`e2f0bff`](https://github.com/Docker-Hunterpedia/Helpdock/commit/e2f0bffda6404423c368de4b826781902df24d1a) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Google sign-in can be limited to your Google Workspace domains: list them under Settings › Authentication › Allowed Workspace domains (or pin `HD_OAUTH_GOOGLE_ALLOWED_DOMAINS='["example.com"]'`). With a list, only Workspace accounts on those domains sign in, connect or accept an invitation, accounts linked before included (open sessions are not ended), and everything else, Gmail included, sees "This Google account can't sign in here" (`oauth-domain-not-allowed`). An empty list keeps today's behaviour. An invitation can now be accepted with Google or GitHub instead of a password, when the provider account's verified address is the invited one. The security page's card is called Sign-in methods and shows when each provider last signed you in, a provider account that is not connected yet lands on a screen listing the steps to connect it, and every security email says when the change happened and, for a provider, which provider account it was (M18-07). Migration `0059_oauth_identity_use`.

- [#328](https://github.com/Docker-Hunterpedia/Helpdock/pull/328) [`30d862b`](https://github.com/Docker-Hunterpedia/Helpdock/commit/30d862b986190a8e7e5640e4dc8addc3f8da053d) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - SSO presets (M18-09): a new OpenID Connect connection can start from Google Workspace (OIDC) or Microsoft Entra ID (OIDC). The preset fills the issuer (or the Entra `{tenant-id}` template, which the form and the API refuse to save unreplaced), the email, name and groups claims, and hints for the email domains, and links to its section of the SSO guide. Later edits stay; nothing about the preset is saved. Because Entra ID sends no `email_verified`, an OIDC first link now also accepts Entra's `xms_edov: true` on the `email` claim, but only from a tenant member (`acct` 0, never a guest) and only when the connection's issuer names one tenant by GUID in the global cloud (`https://login.microsoftonline.com/<tenant>/v2.0`, never `common`, `organizations`, `consumers` or the personal-account tenant) and the token's `iss` and `tid` match it. **Note for operators:** an Entra app registration used for OIDC must add the `email`, `xms_edov` and `acct` optional claims. An existing Entra OIDC connection whose tokens already carry `xms_edov` and `acct` starts linking by email, and creating accounts when "Create accounts on first sign-in" is on, at the next sign-in after this upgrade: review its Email domains, that setting and Entra's "Assignment required" before upgrading. A Google Workspace connection must use the Internal user type (see the SSO guide).

- [#325](https://github.com/Docker-Hunterpedia/Helpdock/pull/325) [`a29d1a6`](https://github.com/Docker-Hunterpedia/Helpdock/commit/a29d1a6e552fa7b994f8d7ecc5c6676aa9e5fd39) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - **A built-in bot check that sends nothing to anyone (M18-10, ADR 0052).** Channels › Widget › bot check gains a third provider, **Built-in (no third party)**: a proof-of-work challenge the visitor's browser solves in the background, with no puzzle, no script from another host and no CSP host added. It works for the widget's first message and the hosted web form, with a difficulty of Low (the default, about half a second on a mid-range phone) or Medium. A challenge is signed per brand under a key derived from `APP_MASTER_KEY`, is good for one surface for 15 minutes, and is spent once. The widget fetches challenges from `GET /api/widget/:brandId/captcha/challenge`; the web form carries one in the page and fetches another from `…/challenge` on Try again. A brand that never chose a provider now starts on the built-in check when it turns the check on (D-51); a brand that saved Turnstile or hCaptcha keeps it. A 1.0 brand that turned the check on but never saved a provider, whose check was unavailable for lack of keys, now gets the built-in check and works. The check also runs on a site served over plain `http://`, more slowly, with a JavaScript SHA-256 in place of WebCrypto.

- [#319](https://github.com/Docker-Hunterpedia/Helpdock/pull/319) [`19dad3a`](https://github.com/Docker-Hunterpedia/Helpdock/commit/19dad3a62342c21129b236f5ce425dcf13aec5ab) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - **CAPTCHA and abuse hardening (M18-11).**
  
  **Upgrade note for custom widget clients.** If your own app or widget renders Cloudflare Turnstile for `POST /api/widget/:brandId/conversations` (rather than using the bundled widget), it must now render the challenge with `action: 'widget-first-message'` and `cData: '<brandId>'`. The api refuses a Turnstile pass whose action or cData differs or is missing, as it refuses a wrong token, so a conversation can no longer be started with a token solved for the web form or for another brand that shares the site key. The bundled widget and the hosted web form (`action: 'web-form'`) already do this. hCaptcha has neither field and is still bound by hostname only. Refusals are logged at `warn` as `CAPTCHA refused` with the provider's error codes (`action-mismatch`, `cdata-mismatch`, `hostname-mismatch`), never the token.
  
  Also in this release:
  - Sign-in link and password reset requests have their own per-IP budget, 30 per 15 minutes (`email-dispatch-ip`), and no longer spend the sign-in budget of the same address.
  - The help center's "Was this helpful?" post is limited to 30 per 15 minutes per IP and brand (`hc-feedback-ip`), answered 429.
  - The operations guide lists every `rate_limit_refusals_total` bucket, and a test keeps that list complete.

- [#335](https://github.com/Docker-Hunterpedia/Helpdock/pull/335) [`04ed000`](https://github.com/Docker-Hunterpedia/Helpdock/commit/04ed0001a329770cd39b678441a33bba78dd13b7) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Add assignment, status, merge, message, contact and account webhook events, with a per-endpoint opt-in for internal note bodies and grouped event selection in English and Arabic.

- [#333](https://github.com/Docker-Hunterpedia/Helpdock/pull/333) [`c0b599b`](https://github.com/Docker-Hunterpedia/Helpdock/commit/c0b599b9f2b2f19e84701e46280ee31a09df79be) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Notification email is paced (M14-10): Right away email waits two minutes and gathers what arrives, backs off while more keeps coming, and is capped at six an hour and forty a day per person and brand; mentions, SLA breaches and escalations may cut the wait. People can choose an hourly or a daily digest per brand, or Off, and pause email and push. Every row is checked again before its email goes (unread, still in the person's departments, not paused or off), nothing is emailed while the person is online for up to fifteen minutes, and opening a ticket reads its notifications. Existing accounts move from one email per notification to Right away (batched) on upgrade. Pacing is tunable with `HD_NOTIFY_EMAIL_*`.

- [#338](https://github.com/Docker-Hunterpedia/Helpdock/pull/338) [`4cc446c`](https://github.com/Docker-Hunterpedia/Helpdock/commit/4cc446cba26f713ed1d27a8bae4512da15481487) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Add external-proxy, Dokploy, Coolify, Render and DigitalOcean deployment templates and an operations guide. Managed platforms require the documented provisioning and edge configuration steps.

- [#329](https://github.com/Docker-Hunterpedia/Helpdock/pull/329) [`26fd080`](https://github.com/Docker-Hunterpedia/Helpdock/commit/26fd0801528a2f9ecf9044b8bdbede1c7af85a41) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Reports: two new cards. **Volume by tag** counts the tickets created in the range per tag they carry now, the 20 most used, with a `volume_by_tag` CSV of every tag. **Backlog by status** counts the tickets open now per status, each with how many nobody is assigned, and the unassigned share of them all. Both follow the reader's department scope and the department, channel and agent filters, and show tag and status names in Arabic where the brand wrote one.

- [#323](https://github.com/Docker-Hunterpedia/Helpdock/pull/323) [`8779927`](https://github.com/Docker-Hunterpedia/Helpdock/commit/877992708613c26bd2bba00109d263bda9fdfd24) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Tickets: every ticket now records how it arrived — the mailbox and the address written to, the widget, the web form, the Telegram bot, the WhatsApp, Messenger or Instagram account, an API key, a person, a continuation or an import — and the details panel gains "How it got here": one line by default, and on opening, the arrival and every automatic department, team, priority and assignee change up to the first change by a person, each naming its rule ("a rule since deleted" when gone), AI triage or the assignment mode. Read through `GET /api/brands/:brandId/tickets/:ticketId/routing`, under the ticket's department policy.

- [#334](https://github.com/Docker-Hunterpedia/Helpdock/pull/334) [`537ed28`](https://github.com/Docker-Hunterpedia/Helpdock/commit/537ed28cfa37383409ef784903093d82d16aa8bb) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Add SLA due sorting to ticket lists and saved views, with oldest breaches first, then soonest running due times, then tickets without a running clock. Add the indexed generated next-due column and the admin Sort menu and view editor option in English and Arabic.
  
  Upgrade note: adding the generated STORED column rewrites `tickets` under an exclusive lock, and the index is built without CONCURRENTLY. Large installations should expect a pause during the upgrade and schedule a maintenance window.

- [#320](https://github.com/Docker-Hunterpedia/Helpdock/pull/320) [`dda2211`](https://github.com/Docker-Hunterpedia/Helpdock/commit/dda221198ba9ff5754cddd0abdf5c26f77e78e59) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Passkey foundation (M18-01, ADR 0050): the `webauthn_credentials` table and `users.webauthn_user_handle` (migration 0058), the passkey relying party taken from `APP_URL` and pinned in `auth.webauthn.rpId` by the first successful registration, single-use purpose-bound ceremonies in Redis (every purpose but passwordless names its person), attestation limited to `none` or a packed self-attestation, framed answers refused, and `@simplewebauthn/server` 14.0.3. `GET /api/auth/methods` now also reports `passkey` and `passkeysPaused`. No route registers or accepts a passkey yet; that comes with the rest of M18. **Note for operators:** once passkeys are in use, moving `APP_URL` to another host pauses every passkey, because each is bound to the host it was made on; staff then add theirs again.

### Patch Changes

- [#342](https://github.com/Docker-Hunterpedia/Helpdock/pull/342) [`8ba9ef7`](https://github.com/Docker-Hunterpedia/Helpdock/commit/8ba9ef773f835d11f12e300f4e7333fd5fb2206a) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Use shared font families across the admin, emails and API docs; select the Arabic UI face on language switch and keep admin sizes on the design scale.

- [#354](https://github.com/Docker-Hunterpedia/Helpdock/pull/354) [`b117a3f`](https://github.com/Docker-Hunterpedia/Helpdock/commit/b117a3f7c5dfc461f6c2cceb42602b80c107ce21) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Fix ticket-list header overflow at 360 px in English and Arabic, prevent Sort and Filter tooltips from blocking view actions after menu dismissal, and derive the webhook test event count from the schema.

- [#352](https://github.com/Docker-Hunterpedia/Helpdock/pull/352) [`d2edb46`](https://github.com/Docker-Hunterpedia/Helpdock/commit/d2edb460688041cb703aa722c2e9bed7b5a009c7) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Make Assignment agent rotation and skill edits respond immediately, rolling back with an error toast when saving fails.

- [#346](https://github.com/Docker-Hunterpedia/Helpdock/pull/346) [`d80b9fe`](https://github.com/Docker-Hunterpedia/Helpdock/commit/d80b9fe3ac4afa16c38a1366ef6d0945a38b8f9a) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Allow inbound email parse webhooks through both bundled Caddy configurations on the API and admin hosts, while keeping other internal routes private. Existing installs must update their selected Caddyfile and restart Caddy to receive parse webhooks.

- [#356](https://github.com/Docker-Hunterpedia/Helpdock/pull/356) [`f3c430c`](https://github.com/Docker-Hunterpedia/Helpdock/commit/f3c430c5ea8c8b0749d7e1f31837602b8fa2baa5) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Repair notification and lifecycle test fixtures, register production webhook subscribers in the shared ticket outbox test setup, and make Compose validation independent of interpolation order.

- [#344](https://github.com/Docker-Hunterpedia/Helpdock/pull/344) [`c898b9b`](https://github.com/Docker-Hunterpedia/Helpdock/commit/c898b9b65dd99a867c50b85a4d1f2544b263612a) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Count only failed staff sign-ins, isolate SSO budgets, and return actionable rate-limit refusals.

- [#341](https://github.com/Docker-Hunterpedia/Helpdock/pull/341) [`317e6e8`](https://github.com/Docker-Hunterpedia/Helpdock/commit/317e6e8abceada9dfd6d7c6301a553d65923361d) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Fix horizontal overflow and heavy scrollbars in the admin sidebar, with clipped-edge cues and keyboard access on short windows in English and Arabic.

## 1.0.3

### Patch Changes

- [#274](https://github.com/Docker-Hunterpedia/Helpdock/pull/274) [`46c42c3`](https://github.com/Docker-Hunterpedia/Helpdock/commit/46c42c395613cede8c551c77598adb134a7fa911) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Security page: a wrong current password or authenticator code is sent once. The admin used to take every 401 for an expired session, refresh it and send the same wrong credential again, which spent two of the five step-up attempts allowed in fifteen minutes for one click. It now refreshes only for the 401 that refuses the access token, and passes a refused password or code (a 401 carrying `error.auth`) straight to the screen.

## 1.0.2

### Patch Changes

- [#268](https://github.com/Docker-Hunterpedia/Helpdock/pull/268) [`cf5c601`](https://github.com/Docker-Hunterpedia/Helpdock/commit/cf5c6017e114c74b4eaf966f801b244027edf2bb) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Contacts: a ticket marked as spam no longer appears on a contact's timeline or the ticket screen's Previous tickets, and no longer counts in the timeline's visible and hidden counts, the contact list's ticket counts and CSAT, or the contact merge dialog's ticket counts. Merged tickets are still listed.

- [#269](https://github.com/Docker-Hunterpedia/Helpdock/pull/269) [`ff56f0a`](https://github.com/Docker-Hunterpedia/Helpdock/commit/ff56f0aa3454af7f14d50c91a60085aa54acf087) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Security page: a Sign-in providers card lists Google and GitHub with their link state and connects or disconnects them behind the password or a live code, so nobody has to call the API to reconnect a provider after 1.0.1. `GET /api/auth/oauth/identities` now also answers `passwordSet`, and disconnecting an account's last way in (no password and no other provider) is refused with `oauth-last-sign-in` (409).

- [#270](https://github.com/Docker-Hunterpedia/Helpdock/pull/270) [`ec76a53`](https://github.com/Docker-Hunterpedia/Helpdock/commit/ec76a53a00e74f3dd1ee828b1cc4fecdfa2fc049) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Admin: the sidebar collapses to a 56 px icon rail and expands again, from the "Collapse sidebar" button or with ⌘\ / Ctrl+\. Each icon names itself in a tooltip, counts become badges, and Views opens in a popover. The browser remembers the choice; without one, the sidebar starts collapsed on windows between 1024 and 1279 px wide.

## 1.0.1

### Patch Changes

- [#248](https://github.com/Docker-Hunterpedia/Helpdock/pull/248) [`5a3d1ee`](https://github.com/Docker-Hunterpedia/Helpdock/commit/5a3d1eeb3936a8f8c56c4c573a26248178fd88be) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - **Clearer admin copy, an honest contacts caption and copyable redirect URLs.** The contact list's caption counts the brand's people and accounts on either tab; it used to say "0 accounts" on People and "0 people" on Accounts. The Settings page's Google and GitHub redirect URLs wrap only after a `/` and each has a Copy button. Staff-facing sentences no longer name internal tables or libraries (`ai_calls`, the outbox, pi-ai's registry, api and worker replicas), and the setup wizard says where outgoing email, the brand and the AI provider are changed later instead of pointing everything at Settings.

- [#244](https://github.com/Docker-Hunterpedia/Helpdock/pull/244) [`49d7426`](https://github.com/Docker-Hunterpedia/Helpdock/commit/49d7426d7e08606e96392ebe95c2cb978f123462) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - **Mixed-direction text, dates and shortcuts in the Arabic admin.** Ticket subjects, message and note bodies, contact and account names and help center article titles take their own direction, so an English subject in the Arabic admin keeps its punctuation and truncates from its own end. Email addresses, phone numbers and visitor ids read left to right, so `+49…` keeps its plus in front. Dates on the contact, staff, security, SSO, widget, AI, macro and retention screens follow the app's language with Latin digits instead of the browser's locale. The contact timeline names each ticket's channel, status and assignee ("Unassigned") in words, and the Details card names the contact's language instead of printing `en`. The ticket shortcuts `j`, `k`, `r` and `n` work on an Arabic keyboard layout.

- [#245](https://github.com/Docker-Hunterpedia/Helpdock/pull/245) [`646cb8d`](https://github.com/Docker-Hunterpedia/Helpdock/commit/646cb8df698f78b2067f91dcbad4b4f37e1b7706) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - CAPTCHA: the widget and the hosted web form now check the hostname Turnstile or hCaptcha reports for a solved challenge. A token solved on a site that is not one of the brand's allowed widget origins (widget), or not `APP_URL` or a verified help center domain (web form), is refused even when the provider accepted it. Cloudflare's dummy test keys report `example.com` and so no longer pass.

- [#242](https://github.com/Docker-Hunterpedia/Helpdock/pull/242) [`fa1aadd`](https://github.com/Docker-Hunterpedia/Helpdock/commit/fa1aadd66bb55a43cc8a68155b47b1e6a702d2fe) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Contacts: a deleted ticket no longer appears on a contact's timeline or the ticket screen's Previous tickets, and no longer counts in the timeline's visible and hidden counts, the contact list's ticket counts and CSAT, or the "Has open tickets" filter.

- [#249](https://github.com/Docker-Hunterpedia/Helpdock/pull/249) [`4f3b777`](https://github.com/Docker-Hunterpedia/Helpdock/commit/4f3b77795b2e3af244261a2c290911bc668caa2b) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Security: Google and GitHub sign-in now bind to the provider account rather than matching its email address on every sign-in. The address makes the first link only where the provider controls it: a Google Workspace account on its own domain, or a Gmail address. Anything else answers `oauth-link-required` until the person connects the account from a signed-in session (`POST /api/auth/oauth/:provider/connect`, behind the current password or an authentication code). Connecting and disconnecting are audited (`auth.oauth.linked` / `.unlinked`) and email the account holder. **Action needed after upgrading:** everyone who signs in with GitHub, and anyone who signs in with a consumer Google account on a company address, must sign in once with their password or a sign-in link and then connect the provider again. The security page control for this is still to come, so until then connecting goes through the API.

- [#243](https://github.com/Docker-Hunterpedia/Helpdock/pull/243) [`7c088f9`](https://github.com/Docker-Hunterpedia/Helpdock/commit/7c088f9653f1514274ae5b5eb2b9d3aeef9de38c) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - SLA: saving, reordering or deleting a policy, or saving business hours or a holiday, no longer fails with a 500 when an SLA timer fires on one of the open tickets at the same moment. The recompute now locks the tickets it visits, in a fixed order, before it touches their clocks, and waits for the timer instead of deadlocking with it.

- [#246](https://github.com/Docker-Hunterpedia/Helpdock/pull/246) [`e013a51`](https://github.com/Docker-Hunterpedia/Helpdock/commit/e013a5121a36335fd1238ce930167fd387d28f66) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - **Ticket rows a screen reader can triage, and skeletons while the desk loads.** A row in the ticket list used to be announced as its reference and subject alone; it is now named by everything it shows: the priority (said in words, since the dot is only colour), subject, reference, contact, assistant state, status and the SLA as a sentence ("4h left"). The ticket list draws skeleton rows until its first page arrives, and an opening ticket draws the shape of its header and messages instead of a blank panel.

## 1.0.0

### Major Changes

- [#235](https://github.com/Docker-Hunterpedia/Helpdock/pull/235) [`ba0a38d`](https://github.com/Docker-Hunterpedia/Helpdock/commit/ba0a38dad3235af9387c2479df1b79182934215c) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Helpdock 1.0.0. Every milestone of the 1.0 plan is in: ticketing with SLAs, rules and macros; email, Telegram, WhatsApp, Messenger and Instagram, the chat widget and the web form; a bilingual help center; grounded AI with agent assist and auto-reply; the REST API, webhooks and reports; staff sign-in over SAML and OpenID Connect; and importers from Zendesk, Freshdesk and Zoho Desk with a manual CSV mapper. Since 0.7, the ticket's contact card lists the contact's previous tickets, and auto-reply hands off (`NO_ANSWER`) when its sources do not answer the exact question. The bilingual AI evaluation passed every DOMAIN-RULES §9 threshold with `glm-4.6` answering and `glm-5.1` judging (run 39322685646: answerable 97.5 % en, 94.6 % ar; unanswerable handed off 100 %; one provider pair). The major version marks the release, not an incompatible change: an install on 0.7 upgrades as for any release, with a new image tag and a restart, and its migrations run when the api starts. SSO and the importers were verified against stand-in identity providers and vendor servers built from the vendors' published API documentation, not against live Okta or Entra ID tenants or live Zendesk, Freshdesk or Zoho Desk accounts.

### Patch Changes

- [#233](https://github.com/Docker-Hunterpedia/Helpdock/pull/233) [`9f9c5d9`](https://github.com/Docker-Hunterpedia/Helpdock/commit/9f9c5d9d70add241ff0c5f8f3706853cad2a1878) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - **"AI answered" on the ticket list.** A conversation handed off before the assistant ever answered, then given back with **Return to assistant**, read "AI answered" in the ticket list. The ticket's `ai` state (ticket list, ticket read, `POST …/ai/resume` and `/api/v1` tickets) now carries `answeredAt`, when the assistant first sent an answer, and the list says "AI answered" only once it is set. No migration: the time was already recorded in `tickets.ai_answered_at`.

- [#238](https://github.com/Docker-Hunterpedia/Helpdock/pull/238) [`4dd44ba`](https://github.com/Docker-Hunterpedia/Helpdock/commit/4dd44baa1a0f3e84c3e28b47e09b45b11c25b81a) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Auto-reply hands off what the knowledge base does not answer, and stops handing off answers it does (M7-06, DOMAIN-RULES §9). The model now replies `NO_ANSWER` when its sources do not answer the customer's exact question, instead of saying it is not sure and offering related facts, and the conversation goes to the team. Its `CONFIDENCE:` figure is read whether it is on a line of its own or run on from the last sentence, and whatever its Markdown emphasis or case (`**Confidence:** 0.9`); a missing figure still counts as 0 and hands off. The rules end with the reply format and an example, so the figure is written more reliably.

- [#239](https://github.com/Docker-Hunterpedia/Helpdock/pull/239) [`6374dd7`](https://github.com/Docker-Hunterpedia/Helpdock/commit/6374dd767f70605216d9117e368265308006c48e) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - **Previous tickets on the ticket's contact card.** The details panel lists the contact's three most recent other tickets, each a link with its subject, reference, date and status, counts all of them, says how many sit in departments the viewer is not in, and links to the contact page; a first ticket says so ([#237](https://github.com/Docker-Hunterpedia/Helpdock/issues/237)). The contact timeline (`GET /api/brands/:brandId/contacts/:contactId/timeline`) now answers `visibleCount`, every ticket the caller may see however many of the newest 50 `items` it lists, and each item's `statusId`. The contact page's "N tickets you can see" reads `visibleCount` too, so it no longer stops at 50.

## 0.7.0

### Minor Changes

- [#229](https://github.com/Docker-Hunterpedia/Helpdock/pull/229) [`ca3f426`](https://github.com/Docker-Hunterpedia/Helpdock/commit/ca3f426f56d6dc76c1929d90b9dedb64a95e5dad) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Find a ticket by its exact number from any view. A search for a reference (`ACME-573`), a ticket number (`573`, `[#573](https://github.com/Docker-Hunterpedia/Helpdock/issues/573)`), or an imported ticket's original number or native ID (`580`, `[#580](https://github.com/Docker-Hunterpedia/Helpdock/issues/580)`) now lists that ticket first, even when the view's filters would hide it, such as a closed imported ticket in "My open". Words and contact names are still matched inside the view. Row-level security, department scope and soft deletion still apply, and the same rule holds for `q` on `GET /api/v1/tickets`.

### Patch Changes

- [#223](https://github.com/Docker-Hunterpedia/Helpdock/pull/223) [`cda8e52`](https://github.com/Docker-Hunterpedia/Helpdock/commit/cda8e5202afa5cf2a008b1929572e1b9cb721a40) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Show each destination's name on the import Map step. Rows with a saved or suggested mapping no longer read "Selected destination" until the picker is opened: `mapping-values` now returns `confirmedChoice` and `proposedChoice` with the destination's label and Arabic name, resolved in one query per page.

- [#230](https://github.com/Docker-Hunterpedia/Helpdock/pull/230) [`3b7b6af`](https://github.com/Docker-Hunterpedia/Helpdock/commit/3b7b6af73a65d10050865270bace5a550b5e67bb) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Stop mail scanners from spending staff sign-in links (M9-01 F6). The email now links to the admin page `/sign-in/magic#token=…`, which shows whose account the link opens through `POST /api/auth/magic-link/preview` and spends the link only when the person clicks Continue, through `POST /api/auth/magic-link/consume`. The old `GET /api/auth/magic-link/:token` link only redirects to the page and no longer spends anything.

- [#228](https://github.com/Docker-Hunterpedia/Helpdock/pull/228) [`93c0b47`](https://github.com/Docker-Hunterpedia/Helpdock/commit/93c0b47b6a4a73efd64b734b0a4f6e723710d57a) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - **Widget visitors behind a proxy.** The `/widget` socket handshake keyed its per-address budget (300 per 5 minutes per brand) on the proxy's address, so behind Caddy every visitor of a brand shared one budget and one busy visitor could lock the others out of live chat. The handshake now resolves the visitor's address from `X-Forwarded-For` under the same `TRUST_PROXY` rule as `request.ip`: only from a proxy the setting names, and never with `TRUST_PROXY=false`. Nothing to change in your configuration.

## 0.6.0

### Minor Changes

- [#215](https://github.com/Docker-Hunterpedia/Helpdock/pull/215) [`3d231df`](https://github.com/Docker-Hunterpedia/Helpdock/commit/3d231dfd5994eed15c1e2005de0a5dcdd6386db0) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Prepare tenant-isolated import staging, historical ticket and attachment provenance, and validated normalized records for support-platform migrations. Restrict importer HTTP requests to explicitly allowed vendor hosts on every redirect hop.
  
  Add private, size-bound manual source uploads, sealed source preparation, CSV mappings and transforms, bounded previews, full-file validation, and brand-scoped reusable mapping presets. Feed prepared CSV files and bundles into resumable import phases without synthetic credentials. Honor object-download backpressure for large source files.
  
  Expire source-file and import staging rows thirty days after finish or discard, and publish private-object cleanup through the outbox while retaining run summaries and native-ID receipts for future deltas.
  
  Add the bilingual Brand import area with runtime source availability, creator/account labels, connection and scope controls, phase progress, pause/resume/cancel, delta creation and dry-run ticket samples. Keep Start disabled until the current report and previews are available, blocking issues are resolved and warnings are acknowledged for that report.
  
  Page observed source mapping values with explicit defaults and read-only match suggestions. Save a mapping page atomically without replacing other pages, and invalidate prior approval whenever mappings change.
  
  Add local CSV column/constant mapping, ordered transforms, exact-header presets, validation previews and explicit skipped-row warnings. Review paged source threads and contact matches before loading. Expose severity-filtered import logs and CSV downloads.
  
  Show wizard progress and per-file dry-run availability in English and Arabic. Bind temporary inspection results to the reviewed source and file policy, including files beyond the report's issue samples.
  
  Keep imported tickets outside automatic SLA synchronization until explicitly activated; starting clocks preserves their original history dates.
  
  Refuse stale SLA timer actions after a quiet source update closes an imported ticket, and read timer eligibility while holding the parent lock.
  
  Show imported ticket provenance and former-agent names, search original numbers/native IDs under ticket RLS, and save imported/native Source filters in views. Report import health through expiring worker snapshots on the install System page.
  
  Page older ticket activity under the parent ticket's scope, preserving events with equal or sub-millisecond timestamps and rendering imported audit events in the thread.
  
  Preserve bilingual imported knowledge versions and source descriptions, and raise help-center article titles to 500 characters. Reject malformed UTF-8 rather than silently altering imported text.
  
  Process shared historical attachments without live events or AI transcription, and preserve imported author names and file origin when splitting tickets.
  
  Keep imported knowledge searchable without scheduling AI embeddings. Previously queued embedding and re-embedding work skips imported language versions until staff explicitly publishes them.
  
  Commit historical ticket/thread progress atomically, retain changed source subjects on delta, and refuse deleted migration targets rather than reporting them as imported.
  
  Invalidate previous dry-run approval when import mappings change, and refuse mapping edits during active or terminal import phases.
  
  Preserve source ticket audit events with their original dates, actors and changes as inert imported activity, including idempotent repeat and delta checkpoints.
  
  Retain final vendor watermarks for delta extraction and preserve CC relationships supplied as source user IDs. Reconcile import-owned CCs without removing manual participants, and validate required fields for imported email-only contacts.
  
  Add initial Zendesk core exports and resumable contact hydration. Preserve native profile notes, descriptions, dates and identity provenance without granting verification or staff access from vendor data.
  
  Extract paged Zendesk public replies, private notes and attachment references with original authors/dates and resumable thread checkpoints.
  
  Stage Zendesk organization exports above 1,000 records without losing timestamp ties. Preserve exact vendor watermarks and refuse changed pages during chunked resume.
  
  Extract Zendesk ticket, contact and company field definitions with separate source scopes, and discover historical tags from ticket exports rather than the limited popular-tag listing.
  
  Extract historical Zendesk audit changes and notification records as inert activity with original dates and actors, resumable pagination and changed-history delta watermarks.
  
  Extract Zendesk legacy and current survey satisfaction answers. Preserve native scores, answer metadata and timestamp provenance after staging purge, with explicit warnings for normalization and inferred legacy timestamps.
  
  Extract bilingual Zendesk Guide taxonomy and article translations with original dates and separate draft/readership states. Restricted or unknown readership stays internal with a warning.
  
  Retain nested source section ancestry and bilingual breadcrumb names within the flat help center. Refuse cycles and cross-category parents, and refresh breadcrumbs when source parent names change.
  
  Checkpoint profile, field and prepared knowledge loads atomically with progress and resolved-request fingerprints. Reject changed mappings on resume, validate target availability, and follow manual contact merges without duplicating progress.
  
  Validate source-to-destination custom-field mappings before profile loads. Preserve confirmed values and explicit clears, and reject unknown, ambiguous or substituted field data.
  
  Resolve ticket routing from confirmed status, department, priority, channel, staff and tag mappings. Require explicit defaults for missing source values and preserve requester/CC links through source identities.
  
  Assemble ticket history and confirmed authors from staged records. Preserve name-only historical authors, reject incomplete or corrupted child history, and keep resume receipts deterministic.
  
  Checkpoint existing, invited and name-only staff mappings with import progress. Name-only history creates no account, and invited staff receive no invitation delivery or activation during import.
  
  Build field, profile, staff and knowledge load operations directly from staged source records and confirmed mappings. Resolve company links and require prepared article content before committing it.
  
  Select staged metadata in dependency order and refuse unresolved parents or cycles instead of reporting the loading phase as finished.
  
  Refuse repeated or delta imports whose historical message targets have been purged, rather than reporting incomplete local history as unchanged.
  
  Apply source message edits, redactions and confirmed author corrections to existing historical rows without appending or delivering replies.
  
  Reconcile source attachment additions/removals on message deltas, preserve shared files and manual uploads, and queue last-link object cleanup transactionally. Changed native file metadata receives a fresh pending object.
  
  Prepare bounded, MIME-validated imported file downloads with temporary-file cleanup. Fence attachment storage attempts and queue silent processing only under a live claim; derive media variants beside the stored object key.
  
  Refuse an attachment rejection receipt when its local target disappeared during the vendor download.
  
  Include pending import credential envelopes in master-key rotation while preserving worker fencing nonces.
  
  Rebuild imported report history in resumable local-day chunks and atomically complete runs with credential purge and an audit record. Reindex changed imported help-center versions through a bounded run event; preserve draft visibility and avoid reindex events for unchanged repeat imports.
  
  Namespace imported native IDs by verified vendor account, keeping tickets, contacts, attachments and dependency references from different accounts separate and rejecting mismatched delta parents.
  
  Preserve historical RFC Message-IDs without colliding with live-email deduplication. Refuse ambiguous imported thread references, prefer verified Helpdock/live references, reject header injection characters, and retain historical mail provenance in split copies.
  
  Define strict import phase jobs and schedule work through validated transactional outbox requests, with stable delayed delivery IDs and safeguards for paused, unbound or mismatched-account runs.
  
  Consume validated import phase jobs with fenced claim release/continuations, credential-retaining rate-limit deferral, and safe terminal failure logs, audit and credential purge.
  
  Schedule recovery for abandoned import work without replacing fresh claims or resuming paused runs, respecting retry deadlines and throttling duplicate requests.
  
  Download up to four historical attachments concurrently, drain partial-failure batches before retry, and preserve successful files. Retry transient vendor outages with a bounded budget without spending it on 429 waits, resetting it after successful continuation.
  
  Refresh expired Zendesk attachment links once through authenticated metadata, and retain named placeholders for unavailable imported files.
  
  Register the production import worker and validate encrypted Zendesk account credentials and exact per-run attachment destinations.
  
  Add guarded staff import draft, connection and extraction endpoints with shared input/output schemas, write-only credentials and verified delta account binding.
  
  Add guarded import entity/report scope and pause/resume/cancel controls; prove staff role and brand isolation with real authenticated HTTP sessions.
  
  Expose guarded mapping confirmation and paged input fingerprints; invalidate earlier dry-run reports when mappings change.
  
  Share staged integrity checks between ticket loading and read-only preflight, and validate account-scoped historical dependencies without creating domain rows or jobs.
  
  Detect cyclic staged knowledge ancestry and translation dependencies during read-only preflight.
  
  Add read-only checks of live mapping destinations, eligible staff and safe field bindings before import provisioning.
  
  Validate complete field creation plans for shared destination keys, combined capacity and immutable account-scoped reuse without provisioning.
  
  Share ticket-assignee department eligibility between loading and preflight, and check invitation collisions and reused staff scope without provisioning.
  
  Validate duplicate new invitation emails across the complete import plan with account-scoped reuse and no provisioning side effects.
  
  Project custom values against existing and proposed field definitions using the loader’s validation rules without creating fields.
  
  Plan contact identity reuse and ambiguity through the loader’s matching rules without locks, profile changes or verification upgrades.
  
  Detect conflicting contact identifier claims across the proposed import while allowing aliases of one existing local person.
  
  Share organization domain matching between read-only preflight and loading, preserving local names and refusing ambiguous company links.
  
  Expose a brand-admin ticket-history preview endpoint with validated pagination, sanitized bodies, source-author checks and filtered attachment metadata. Refuse foreign-brand access and invalid source author kinds without returning source/download URL fields.
  
  Expose contact source details and read-only identity/company plans, and select up to three stable ticket/contact sample IDs within a run. Preserve local profile verification and links, and reject malformed lookup IDs or invalid mapped values before returning a preview.
  
  Add outbox-backed, resumable dry-run execution and a bounded validation report API. Dry runs support pause/resume/recovery and stop at review without approving or starting destination writes.
  
  Preserve refused-phone warnings and exact omission totals through whole-run dry-run checkpoints and public reports, including pause/resume, without exposing phone values.
  
  Bind import approval to the reviewed report, require explicit warning acknowledgement, and refuse stale source or destination snapshots at approval and before the first queued domain write. Preserve the reviewed calling code during loading so national phone numbers are not silently omitted.
  
  Validate effective staged/live knowledge ancestry and locale conflicts before importing. Refuse aliased category/section self-cycles in both preflight and loading, while allowing valid staged reparenting and shared article translations. Include article version changes in approval freshness.
  
  Preserve report rows on unchanged repeats and reconcile satisfaction-only deltas against existing imported tickets. Retain original answer dates, refuse unavailable parents and invalidate aggregate receipts so reverted source answers are reapplied. Namespace satisfaction rows by vendor account and backfill ownership without guessing ambiguous receipts.
  
  Preserve original source references and former-agent names in imported ticket views, add imported/native filters and source-number search, and page long historical activity without dropping timestamp ties.
  
  Add worker-cached install import summaries with immutable brand pagination and unknown/expired states. Include connector extraction warnings in the reviewed dry-run receipt and preserve attachment page hints independently of historical message identity.
  
  Preserve unscored historical satisfaction answers and original question values without distorting score averages. Show imported answers in dated inert history and a separate staff display fallback, while leaving native survey delivery selection unchanged. Retain native status IDs and source labels for custom status mapping.
  
  Add sealed native-ticket inventory staging, FORCE RLS, strict streaming CSV ID parsing and bounded cleanup. Freshdesk extraction can hydrate archived histories or use a complete ID inventory to bypass list ceilings. Connect Freshdesk through the admin source picker, map and validate private ticket-ID CSV files, and require explicit inventory confirmation before extracting ticket history. Mapping or mode changes require a fresh confirmation; server fingerprints reject stale approvals.
  
  Poll lightweight source-file summaries and load preview/mapping details for only the selected file, reducing API and browser memory during large migration setup.
  
  Retain original message state, transport and author facts as inert provenance, visible in English/Arabic message disclosures and preserved on ticket splits. Keep source-only author names without assigning a local identity or counting unresolved customer messages as staff responses. Retain unsent source replies as private history rather than sending them.
  
  Preserve Zoho profile history and source-only native fields without applying source roles, lifecycle flags or SLA references as local behavior. Use stable JSON serialization for compound Zoho/Freshdesk fields so response-key reordering does not create false updates.
  
  Read Zoho's module field catalogs for mapper definitions and hydrated custom values, with bounded resume checkpoints. Keep exact booleans, dates and declared selections; preserve unsupported semantics and precision-sensitive values as reviewable source text.
  
  Preserve full historical Zoho satisfaction feedback and original time/sentiment provenance, with bounded resume checkpoints and reviewed normalization. Unknown sentiments remain unscored.
  
  Include files uploaded directly to Zoho tickets alongside thread/comment files, retaining source visibility, creation dates and source-only creator names. Refresh refused downloads through the checked source page without inventing metadata endpoints.
  
  Bound extraction cursor bookkeeping independently of history size and detect continuation loops across worker deferrals using atomically persisted cycle state.
  
  Preserve Zoho's bilingual knowledge taxonomy and nested section relationships, including inactive source states. Prepare inherited readership through resumable ancestry checks so source restrictions cannot become public access.
  
  Retain explicit article attachment references in normalized bundles, reject missing archive members and prevent article loading from silently discarding declared source files while asset preparation is completed.
  
  Add durable private article-asset identities, resumable preparation and sealed-manifest loading. Check source hashes before image conversion or file scanning, authorize downloads against the current article and live readership, and clean abandoned importing objects through retention and the outbox. Keep unavailable files visible in the import log and localized article content.
  
  Preserve separate working and published article content and files, so importing a published article with a newer draft cannot expose unpublished edits. Keep full source descriptions and unknown publication dates without inventing a migration timestamp.
  
  Retain source file view/download links as rewrite aliases while keeping authenticated Zoho downloads bound to the exact native resource. Reject ambiguous aliases and distinguish empty Zoho collections from missing detail responses.
  
  Reconcile paged Zoho article files against their pinned working snapshot, checkpoint each file and stop on incomplete or changed metadata. Expose inferred list envelopes in the import log and dry-run review in English and Arabic.
  
  Read recoverable Zoho recycle-bin taxonomy and article translations without restoring source data. Keep deleted copies private, preserve language relationships across active/deleted siblings, and refuse shifted or repeated pagination.
  
  Keep translations on their existing imported article when a later language changes the source anchor. Resolve the destination through validated same-account sibling ownership, with matching dry-run checks and protection for unowned manual content.
  
  Connect Zoho's normalized readers to the API and worker runtime, validate its export profile and read grants, and reuse access tokens through the run's encrypted credential blob. Keep internal token snapshots outside public credential input and preserve terminal credential purge after worker restarts or late refreshes.
  
  Add English and Arabic Zoho connection fields with a regional data-center selector, exact organization IDs and masked OAuth credentials. Explain the export permissions and connection-check credit cost, and clear secrets after connecting.
  
  Discover Zoho archives automatically across enabled and disabled departments for full and delta imports. Retain reviewed ticket-ID inventories as an explicit fallback, and refuse archive depth limits or shifted pages before loading incomplete history.
  
  Preserve original Zoho email Message-IDs and separate sent dates, show source subject/date/return-path metadata in the existing EN/AR disclosure, and expose unavailable or unparseable source mail as reviewed warnings without sending anything.
  
  Resolve relative article images using a validated per-copy asset origin, retain native file authority for matching aliases, and keep vendor credentials off remote image requests. Report inaccessible gallery images explicitly while preserving API permission failures and retryable source errors.
  
  Rewrite prepared article image/file references through the existing sanitizer using only explicit paths of the same brand.

- [#210](https://github.com/Docker-Hunterpedia/Helpdock/pull/210) [`317f967`](https://github.com/Docker-Hunterpedia/Helpdock/commit/317f96719d70ad928965e909c2c4ea0d61a7cfee) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Add staff OIDC authorization-code sign-in with PKCE, browser-bound single-use state, verified ID-token signatures, safe provider requests and local MFA for existing subject bindings. Provisioning and group-role sync follow in M11-04.

- [#211](https://github.com/Docker-Hunterpedia/Helpdock/pull/211) [`a6a64ff`](https://github.com/Docker-Hunterpedia/Helpdock/commit/a6a64ff1f7a428c7843906880b54c99e001a264a) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Add staff SAML sign-in with signed AuthnRequests, strict signed assertion checks, browser-bound completion, atomic replay protection, SP metadata, certificate rotation and outbound-safe daily IdP metadata refresh. Existing subject bindings retain local MFA; provisioning and group-role sync follow in M11-04.

- [#207](https://github.com/Docker-Hunterpedia/Helpdock/pull/207) [`087b572`](https://github.com/Docker-Hunterpedia/Helpdock/commit/087b57224ed5cae8205656c28d32b3555625c4d0) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Add install-admin SSO configuration, encrypted connection secrets, validated role mappings, atomic signing-key initialization, and single-use request state. Protocol sign-in and authentication enforcement are separate M11 deliverables.

- [#212](https://github.com/Docker-Hunterpedia/Helpdock/pull/212) [`6287265`](https://github.com/Docker-Hunterpedia/Helpdock/commit/62872659d6b967827f158e1c479e1d29821c4c4b) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Add staff SSO account linking, just-in-time provisioning, group role sync and enforcement with password/TOTP emergency access. Add bilingual SSO administration and protected connection previews; bound SSO sessions to twelve hours and preserve manual role ownership.

### Patch Changes

- [#181](https://github.com/Docker-Hunterpedia/Helpdock/pull/181) [`6fe948c`](https://github.com/Docker-Hunterpedia/Helpdock/commit/6fe948cc452b4cc3d8d79844e32c9280e9beb6d3) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Admin: the ticket's SLA card keeps its policy and clocks when a reply or note arrives live, instead of saying "No SLA policy applies" until a reload.

- [#215](https://github.com/Docker-Hunterpedia/Helpdock/pull/215) [`3d231df`](https://github.com/Docker-Hunterpedia/Helpdock/commit/3d231dfd5994eed15c1e2005de0a5dcdd6386db0) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Fix upgrades from existing installs, scheduled-rule timing and retention review for historical imports. Preserve extraction pages across worker resumes, use creation-ordered vendor scans, reconcile activated SLAs quietly after deltas, reuse sealed bundle readers and retain import controls during transient polling errors.

- [#220](https://github.com/Docker-Hunterpedia/Helpdock/pull/220) [`2ba69ad`](https://github.com/Docker-Hunterpedia/Helpdock/commit/2ba69adcc3bb3da8bfe1635ff3b53a3f19e80eea) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - SSO: email linking no longer hands an account that already has an SSO identity to a different subject or connection (`sso-identity-conflict`), and each account has at most one identity per connection. Enabled connections can no longer share an email domain, OIDC `email_verified` only vouches for the standard `email` claim, and a SAML metadata refresh never trusts an added signing certificate until an administrator saves it.

## 0.5.1

### Patch Changes

- [#175](https://github.com/Docker-Hunterpedia/Helpdock/pull/175) [`4c2a539`](https://github.com/Docker-Hunterpedia/Helpdock/commit/4c2a539c83a94e64fdc3a3a4fa9e93ee7d582910) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Admin: agent assist (the composer's Assist menu, redaction notices, transcripts and Help center › Proposals) works again in production builds, and the "is viewing" indicator names colleagues for Agents instead of showing part of their id.

## 0.5.0

### Minor Changes

- [#168](https://github.com/Docker-Hunterpedia/Helpdock/pull/168) [`b949e01`](https://github.com/Docker-Hunterpedia/Helpdock/commit/b949e01be0c5f54a5e0c5903ca529c2f9c84ddbe) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - WhatsApp numbers, Facebook Pages and Instagram professional accounts are ticket channels (M10, the Meta channels guide). Admins connect an account per platform on Channels › Meta by pasting its token, test it before saving, see its health and reconnect it when Meta drops the token or the subscription. A customer's message opens or continues a ticket. An agent's reply goes back on the same platform inside Meta's reply window, and a reply outside the window is refused when it is written. A person's reply to a Messenger or Instagram customer between 24 hours and 7 days goes out with Meta's Human Agent tag when the account's switch is on. Migrations `0050_meta_channels`, `0051_meta_profile_checked` and `0052_meta_deliveries_platform_ids` add the Meta tables, the three channel kinds and an index for delivery reports. WhatsApp templates come in a later release.

- [#167](https://github.com/Docker-Hunterpedia/Helpdock/pull/167) [`471f0a2`](https://github.com/Docker-Hunterpedia/Helpdock/commit/471f0a29c6e0e3a3c83e66860ea5b6c1653461af) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Telegram bots have their own language prompt. `/start` now asks for English or Arabic first, with the bot's question or the default "Choose your language · اختر لغتك" and two buttons, then rewrites the question to the choice and sends the welcome in the language chosen. The question is edited on the bot's page under Channels › Telegram. Migration `0048` adds `telegram_bots.language_prompt`.

- [#167](https://github.com/Docker-Hunterpedia/Helpdock/pull/167) [`471f0a2`](https://github.com/Docker-Hunterpedia/Helpdock/commit/471f0a29c6e0e3a3c83e66860ea5b6c1653461af) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - The widget's handoff line says when the team is back. After "Talk to a human" or the assistant's own handoff, a visitor writing out of hours reads "The team is away until Monday at 09:00 (Arabian Standard Time)" and that the message is saved, by the calendar of the conversation's department, else the brand's. A conversation and its `conversation` frame carry the new optional `hours` (`open`, `nextOpenAt`, `timezone`); clients built before it still work.

### Patch Changes

- [#167](https://github.com/Docker-Hunterpedia/Helpdock/pull/167) [`471f0a2`](https://github.com/Docker-Hunterpedia/Helpdock/commit/471f0a29c6e0e3a3c83e66860ea5b6c1653461af) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Agent assist now sends a brand's Arabic system prompt for an Arabic ticket, as auto-reply already did. Until now every assist task (suggest reply, summary, suggested fields, translate, rewrite, draft article) sent the main prompt, so a brand that wrote its tone and language policy in Arabic saw it ignored in assist. The ticket's language is that of the customer's last message; a brand with no Arabic prompt is unaffected.

- [#167](https://github.com/Docker-Hunterpedia/Helpdock/pull/167) [`471f0a2`](https://github.com/Docker-Hunterpedia/Helpdock/commit/471f0a29c6e0e3a3c83e66860ea5b6c1653461af) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Close the gaps the ASVS L2 re-walk of the Telegram, AI and API chapters found (M9-02). What an operator will notice:
  
  - **API keys can expire.** `POST /api/brands/:brandId/api-keys` takes an optional `expiresAt` (ISO 8601, in the future); a key past it is refused with 401 like a revoked one. Keys already issued never expire, and the Create dialog has no field for it yet, so set it through the API. A migration adds `api_keys.expires_at` and runs when the api starts.
  - **A refused API key leaves a trace.** The api logs a warning with the key's prefix and the caller's address, and a revoked or expired key writes an `api_key.refused` row to its brand's audit log, at most once a minute per key.
  - **`webhooks:manage` no longer reads data on its own.** A key can create, change, rotate or replay a webhook endpoint only when it also holds the read scope of the endpoint's events: `tickets:read` for ticket and survey events, `contacts:read` for `contact.created`, `articles:read` for `article.published`. Otherwise it gets 403 `webhook-event-scope`. Endpoints that already exist keep delivering; a key that manages them needs the extra scope from now on.
  - **An API key gets 403 on routes that act for a person**, such as `/api/me`, instead of a 500.
  - **Model addresses are checked when saved.** An AI provider's base URL, the embeddings URL and the transcription endpoint must be https and must not resolve to a private, loopback or metadata address, unless the range is in `OUTBOUND_ALLOW_CIDRS`; a local Ollama or whisper.cpp in an allowed range still works over http. Values already saved are checked only when they change, and settings pinned with `HD_*` variables are not checked.
  - **Delivery logs are purged.** The nightly retention run now deletes webhook deliveries that finished, and Telegram replies that were sent or failed, after 30 days, and stored `Idempotency-Key` answers after 24 hours. The windows are fixed.
  - **"Anonymise contact" erases more.** It also deletes the contact's Telegram chats, clears the redaction maps of AI calls on their tickets and deletes the webhook deliveries that carry their data.
  - **Uploaded and Google Drive DOCX files are refused** past 1,000 entries or 100 MiB unpacked. An upload's sync logs `file.rejected`; a Drive file is skipped and logged as `document.skipped`, with the reason.
  - **JSON answers carry `Cache-Control: no-store`** unless the route sets its own. The public OpenAPI document and `/api/docs` show the API version, `1`, instead of the release.
  - **A Notion or Google Drive connection callback works once**: a replayed callback URL answers 400.

- [#167](https://github.com/Docker-Hunterpedia/Helpdock/pull/167) [`471f0a2`](https://github.com/Docker-Hunterpedia/Helpdock/commit/471f0a29c6e0e3a3c83e66860ea5b6c1653461af) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Finish the M9-04 accessibility audit: the help center search field shrinks at 320 px, the pressed "No" in "Was this helpful?" and search results in the other language keep their meaning in forced colours and in mixed-direction text, and the widget thread is the only live region of a conversation, with emails and references isolated in Arabic sentences.

- [#167](https://github.com/Docker-Hunterpedia/Helpdock/pull/167) [`471f0a2`](https://github.com/Docker-Hunterpedia/Helpdock/commit/471f0a29c6e0e3a3c83e66860ea5b6c1653461af) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Fixes from the internal pre-pentest review (M9-01).
  
  **Visitor addresses behind a proxy.** Behind Cloudflare, every per-address limit (sign-in, widget, web form, rating page) was keyed on Cloudflare's edge addresses, so one visitor could lock the others out, and the audit log recorded the edge. `TRUST_PROXY` now also takes a comma-separated list of proxy addresses, CIDRs or the names `loopback`, `linklocal` and `uniquelocal`, and the Compose file sets `uniquelocal` instead of `true`, so the api believes the hop from Caddy and not an address a client wrote into `X-Forwarded-For`. `docker/caddy/Caddyfile.cloudflare` now trusts Cloudflare's published ranges and forwards `CF-Connecting-IP` as the visitor's address. **If you use the Cloudflare Caddyfile, copy the new file and run `docker compose up -d`.** A hop count (`TRUST_PROXY=2`) is still refused, because it would trust no proxy at all. `TRUST_PROXY=true` still works and still believes every hop; see `docs/guides/install.md` for a proxy of your own.
  
  **Widget sockets.** Every event on the `/widget` socket now spends a budget of 120 a minute per visitor, shared by all of that visitor's sockets and replicas; one over it is answered `rate_limited` and the socket stays open. Refusals show as `rate_limit_refusals_total{bucket="widget-socket-event"}`. When a visitor's signed-identity link to a contact is withdrawn or changed (the person signed out of the host site), their open sockets are closed and their open SSE streams end, so a second tab stops receiving the earlier person's replies; the widget reconnects on its own.
  
  **OAuth sign-in.** Starting a Google or GitHub sign-in sets a ten-minute `hd_oauth` cookie, and the callback is refused unless the same browser presents it. The cookie is scoped to its provider's routes, so a Google sign-in and a GitHub one begun in the same browser do not replace each other's. A sign-in begun on one device cannot be finished on another, and one begun just before this upgrade has to be started again.
  
  **Brands scheduled for deletion.** During the 30-day grace, the brand's API keys answer `410` (error code `gone`) on `/api/v1`, after the key's per-minute budget, and its webhook deliveries are skipped instead of sent. Restoring the brand brings the keys back; skipped deliveries are not replayed.

- [#167](https://github.com/Docker-Hunterpedia/Helpdock/pull/167) [`471f0a2`](https://github.com/Docker-Hunterpedia/Helpdock/commit/471f0a29c6e0e3a3c83e66860ea5b6c1653461af) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - The ticket list now says what the assistant did on a conversation. A row ends its caption line with "AI paused" while the conversation is handed off to a person, or "AI answered" once the assistant has taken part and is not paused, in English and Arabic. Rows of conversations the assistant never took part in, and every brand without auto-reply, look as before.

## 0.4.0

### Minor Changes

- [#147](https://github.com/Docker-Hunterpedia/Helpdock/pull/147) [`a35e65f`](https://github.com/Docker-Hunterpedia/Helpdock/commit/a35e65f8c814288d1e7143bd864833c1e58adf38) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - AI foundation (M7-01, M7-02, M7-08), API only. Install admins configure AI providers through `/api/install/ai`: an API key, subscription (OAuth) credentials or none for a local OpenAI-compatible server, stored encrypted and never returned; model discovery; the default model; and the one embedding model of the install, whose change re-embeds every knowledge chunk in the worker without ever serving two models at once. Brands set a model override, PII redaction, the injection filter, a daily and monthly budget and a system prompt through `/api/brands/:brandId/ai`. Every model call is logged to `ai_calls` with its tokens and cost, and a ticket's calls are readable at `/api/brands/:brandId/tickets/:ticketId/ai-calls`. Data retention now nulls AI call bodies after the brand's AI-log window and keeps their counts and cost. See `docs/guides/ai.md`.

- [#149](https://github.com/Docker-Hunterpedia/Helpdock/pull/149) [`fd9c371`](https://github.com/Docker-Hunterpedia/Helpdock/commit/fd9c37168dd6398b117a0a9b90539953b0bbca18) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - M6 Telegram, M7 AI and M8 API, webhooks, reports are complete. This release connects Telegram bots to the desk, adds grounded AI that assists agents and answers customers from the brand's own knowledge under a budget and a persistent handoff, and opens the platform up: scoped API keys and a documented REST v1, signed outbound webhooks, reports with CSV export, the System page with Bull Board, satisfaction surveys on every channel, and brand deletion with a grace period. What each milestone built, the test behind every exit criterion, and the gaps each left open are in `docs/completed/`.

- [#147](https://github.com/Docker-Hunterpedia/Helpdock/pull/147) [`a35e65f`](https://github.com/Docker-Hunterpedia/Helpdock/commit/a35e65f8c814288d1e7143bd864833c1e58adf38) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Close carried gaps: the offline auto-unassign waits for the department to open, the first-run wizard generates the web push key pair, the widget names the agents online, staff socket events have per-person budgets, and signing out of one browser closes only that browser's sockets. CI adds Helpdock's Semgrep rules and a dependency audit; release branches and tags get a ZAP baseline scan.

### Patch Changes

- [#151](https://github.com/Docker-Hunterpedia/Helpdock/pull/151) [`358d464`](https://github.com/Docker-Hunterpedia/Helpdock/commit/358d464cd6a05ffeeaaa8bfa3a56b21a641acd64) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Complete install authentication settings with write-only OAuth credentials, correct shared admin field and session layouts in English and Arabic, add nonce-based admin styles and a restrictive browser permissions policy, and patch the Fastify HTTP/2 trailer-response denial of service.

## 0.3.1

### Patch Changes

- [#140](https://github.com/Docker-Hunterpedia/Helpdock/pull/140) [`a2c7c46`](https://github.com/Docker-Hunterpedia/Helpdock/commit/a2c7c465085f0b8989bf93b6f9abafb72488f1b0) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - New widget signing secrets start with `hdws_` instead of `whsec_`, the prefix Stripe uses for its webhook secrets, so secret scanners no longer report a Helpdock secret as a Stripe key. Secrets generated earlier keep working; replace one only if you want the new prefix.

## 0.3.0

### Minor Changes

- [#137](https://github.com/Docker-Hunterpedia/Helpdock/pull/137) [`f244a7b`](https://github.com/Docker-Hunterpedia/Helpdock/commit/f244a7b40665a8566454b8bef8f449f1cbfd85c6) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - M4 Widget and realtime and M5 Help center are complete. This release lets a brand talk to its customers where they are: an embeddable chat widget in four modes, a hosted contact form, and a bilingual help center on the brand's own domain, whose articles the widget searches too. What each milestone built, the test behind every exit criterion, and the gaps each left open are in `docs/completed/`.

- [#133](https://github.com/Docker-Hunterpedia/Helpdock/pull/133) [`000f775`](https://github.com/Docker-Hunterpedia/Helpdock/commit/000f775589cae9146c9985bb5466d2dacad0a3ac) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Hosted web form per brand (M4-09). Each brand gets a contact page at `/contact` on its help center domain (and at `/contact/<brandId>` on the install's own address until it has one), rendered by the api as plain HTML in English and Arabic, with the built-in fields, the ticket custom fields marked "Show on web form", attachments within the brand's content policy, and an optional Turnstile or hCaptcha check verified server-side. A submission opens a `form`-channel ticket through the same pipeline as inbound email, so contacts, rules, SLAs, notifications and the acknowledgment auto-reply all apply; per-IP and per-address rate limits and a honeypot keep floods out. New: **Channels › Web form** to turn the form on, arrange its fields, route it to a department, toggle CAPTCHA and write the English and Arabic thank-you messages.

- [#132](https://github.com/Docker-Hunterpedia/Helpdock/pull/132) [`72baeea`](https://github.com/Docker-Hunterpedia/Helpdock/commit/72baeeae0b426015dcedc639828cb995cdd74960) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - The chat widget now works end to end (M4-01, M4-04, M4-06). The api serves `widget.js`, its lazy chunks and its fonts from `WIDGET_DIST_DIR` (the image sets it), so a site embeds it with the one tag Channels › Widget shows: `<script type="module" src="…/widget.js" data-brand="…">`. The widget's real transport talks to the widget API over REST, the `/widget` socket and the SSE fallback, in a lazy chunk that keeps `widget.js` near 25 KB gzipped; it notices a dropped network at once and, when it is back, sends what was waiting and catches up on what it missed. The widget config now carries the brand's resolved theme for light and dark, the greeting and field labels in the visitor's language, the contact form's fields, the help center link and the popular-articles list, and a conversation can be opened before its first message, idempotently, which the pre-chat and contact forms use.

- [#132](https://github.com/Docker-Hunterpedia/Helpdock/pull/132) [`72baeea`](https://github.com/Docker-Hunterpedia/Helpdock/commit/72baeeae0b426015dcedc639828cb995cdd74960) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - The chat widget's server (M4-02, M4-03, M4-04, M4-10, and the server side of M4-06 to M4-08). Visitors get a server-issued id and secret, stored hashed, and see only the conversations they opened; an email typed into the pre-chat form is shown to agents as unverified and never opens history. A brand can let its site sign the signed-in user (HMAC-SHA256, five-minute window) to continue that user's widget conversations on any device, and optionally show their other channels read-only. Every widget route and the new `/widget` Socket.IO namespace check the brand's allowed origins and per-address and per-visitor throttles, with an optional Turnstile or hCaptcha challenge before the first message. Messages carry a client id and a per-conversation `seq`, so retries never duplicate and a client catches up with `?after=`; an SSE stream stands in when WebSockets are blocked, and agent replies, typing, presence and queue position reach the widget live. Admins and Team Leaders configure it all under Channels › Widget, including a transcript-by-email option sent from the brand's own address. The protocol is documented for native apps in `docs/guides/widget-protocol.md`.

- [#129](https://github.com/Docker-Hunterpedia/Helpdock/pull/129) [`3e3d8e7`](https://github.com/Docker-Hunterpedia/Helpdock/commit/3e3d8e73ae5ba2670b6ae9e5fc429b6983f7a538) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - The chat widget's interface (M4-01, M4-05 to M4-08, M4-11). `widget.js` is a Preact app in a Shadow DOM, embedded with one `<script type="module" data-brand>` tag and a `Helpdock('identify', …)` call for signed identity; a size check keeps the entry under 40 KB gzipped and each lazy chunk under 20 KB. It draws the four modes (chat, chat with suggested articles, help center, contact form), the brand theme in light, dark or auto, and Arabic right to left; the pre-chat form, queue position, out-of-hours notice with the next opening, agent name and avatar, typing, and the transcript request; attachments within the brand's content policy and voice messages recorded in the browser; and the delivery states (sending, sent, seen, not sent with Retry) with catch-up after a reconnect. It is keyboard-operable, announces the thread as a live log and uses 44 px targets throughout.

- [#131](https://github.com/Docker-Hunterpedia/Helpdock/pull/131) [`f98b595`](https://github.com/Docker-Hunterpedia/Helpdock/commit/f98b595c946770930dbbde193b3dde29883cf927) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Custom help center domains (M5-07). Brand › Domains adds a brand's own host name, shows the CNAME and TXT records to publish with copy buttons, and says what the last check saw: waiting for DNS, verified with the certificate issued, or failed with the reason. The worker checks DNS on request and every fifteen minutes, verifies a domain once it sees both records, makes one TLS handshake so Caddy issues the certificate before a customer asks, and un-verifies a domain whose TXT record is gone. A domain can be flagged "Proxied by Cloudflare", in which case Caddy issues nothing for it. `/internal/domain-check` answers 200 only for a verified, unproxied help center domain, and verified hosts now route to their brand. Brand › General edits the brand's name, default language and time zone. New optional setting: `HELPCENTER_CNAME_TARGET`.

- [#134](https://github.com/Docker-Hunterpedia/Helpdock/pull/134) [`d92165f`](https://github.com/Docker-Hunterpedia/Helpdock/commit/d92165ffcbd7663ce73f4ba17d787e63cee0e41a) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Help center content (M5-01, M5-02, M5-09): categories, sections and articles with an English and an Arabic version each, draft / scheduled / published / archived states, scheduled publishing, and a public or internal visibility per version. The Articles tab lists and orders them with a drag-and-keyboard tree and filters; the TipTap editor writes rich text with images converted to WebP, tables, code, callouts, video embeds and anchors, edits Arabic right to left, imports and exports Markdown, and shows who published or edited an article from the audit log. Help center › Settings can make the whole help center internal-only. `HelpCenterContentService` reads the published help center for an audience, filtering visibility in SQL first, and every change a visitor could notice is announced as `help_center.article_changed`.

- [#136](https://github.com/Docker-Hunterpedia/Helpdock/pull/136) [`4be1afe`](https://github.com/Docker-Hunterpedia/Helpdock/commit/4be1afe360750b63561b95e966fac05d887a6148) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - The published help center (M5-03, M5-04, M5-06): home, category, section, article and search pages rendered by the api on each brand's verified domain, and under `/hc/<brandId>` before it has one, in English and Arabic (right to left), with the "not in your language" fallback, 404, 410 and the internal-only sign-in wall. Staff read internal articles and previews there through a one-use staff pass from the admin ("View help center", "Preview"). Public pages are cached in Redis and dropped on every help center change, with ETags and `Cache-Control: public` only for what a visitor may read. Canonical and hreflang links, Open Graph, JSON-LD, a sitemap per brand and `robots.txt`. Help center › Settings gains Theme (accent, surface tone, radius, light or dark, typeface, logo, favicon), Home page, Header and footer links, and sanitised Custom CSS.

- [#135](https://github.com/Docker-Hunterpedia/Helpdock/pull/135) [`aa2877b`](https://github.com/Docker-Hunterpedia/Helpdock/commit/aa2877b08e7303dc7002e277c546d31d7a1bb5bd) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Help center search, feedback and the widget's help center (M5-05, M5-08, M5-10). Search matches English and Arabic in each language's own stemming, weights titles over bodies, forgives typos in titles, and never lets a visitor match an internal, draft or archived article: the filter runs in SQL before ranking, and the index follows every publish, unpublish and visibility change within seconds, with an hourly reconcile behind it. Every search is logged with its hit count for the new Help center › Insights tab, which shows top searches, searches with no results (with "Write article") and each article's views and "Was this helpful?" answers over 7, 30 or 90 days; the log follows the brand's search log retention. Views count once per visitor per article per day, and a vote once per visitor per article version. The chat widget's help center mode and its "Articles that might help" strip now search and open real public articles, the config lists the most viewed ones, and "Still need help?" from an article — `Helpdock('open', { article })` in the widget, `?article=` on the web form — shows agents which article the customer came from.

### Patch Changes

- [#137](https://github.com/Docker-Hunterpedia/Helpdock/pull/137) [`f244a7b`](https://github.com/Docker-Hunterpedia/Helpdock/commit/f244a7b40665a8566454b8bef8f449f1cbfd85c6) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - A brand added to a running install (System › Brands, `POST /api/install/brands`) now starts with the six built-in ticket statuses, as the first brand does. Before, no ticket could be filed in it: the widget answered "not available", and email and the web form had nowhere to put a ticket.

## 0.2.0

### Minor Changes

- [#99](https://github.com/Docker-Hunterpedia/Helpdock/pull/99) [`e4e7b7a`](https://github.com/Docker-Hunterpedia/Helpdock/commit/e4e7b7a1de8912c59c42a48a6eac4038c478ed45) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Inbound email (M2-01 to M2-04, M2-07, and the inbound half of M2-08). Mailboxes receive mail by IMAP polling or by inbound-parse webhooks from Postmark, SendGrid, Mailgun, Resend or any JSON sender, protected by a per-brand shared secret. Each message becomes a ticket or threads onto one only when the sender is a participant; a stranger quoting a ticket number gets a ticket of their own with a note. Bodies are sanitised, quoted history is folded away, remote images are blocked or loaded through a re-encoding proxy, automated senders are dropped unless allow-listed, and SPF or DKIM failures can file mail as spam. Admins manage it all on the new Channels › Mailboxes page, with Test IMAP and per-mailbox health.

- [#105](https://github.com/Docker-Hunterpedia/Helpdock/pull/105) [`ecdd682`](https://github.com/Docker-Hunterpedia/Helpdock/commit/ecdd68225e78d79d8abbc449bcb4e154f0106df8) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - M2 Email channel and M3 Automation and SLAs are complete.
  What each built, and the gaps each left open, are in `docs/completed/`.

- [#97](https://github.com/Docker-Hunterpedia/Helpdock/pull/97) [`774034b`](https://github.com/Docker-Hunterpedia/Helpdock/commit/774034bc32982517c7ee33d0965c25ede5bcfce1) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Outbound email (M2-05, M2-06). Public replies on email, web-form and agent-created tickets are emailed to the contact with the ticket's CCs copied, through the brand's own SMTP server or the install's, as the department's sender, with the agent's signature in the customer's language. Sends go through the outbox as `email.send` jobs with a deterministic `Message-ID`, so a redelivered job sends one email; five failed attempts land in **Channels › Outgoing email › Failed sends**, where an Admin can retry or discard them, and the ticket shows the reply as "Not delivered". New: acknowledgment and out-of-hours auto-replies with English and Arabic templates, loop protection (`Auto-Submitted`, `Precedence: bulk`, a per-sender hourly cap), and the Email signature tab of Your account.

- [#100](https://github.com/Docker-Hunterpedia/Helpdock/pull/100) [`12e68c6`](https://github.com/Docker-Hunterpedia/Helpdock/commit/12e68c63dc73cab1976e255d39f6186e286a9829) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Business hours and SLAs (M3-01, M3-02). Ticketing › Business hours sets the brand's time zone and week, holidays, and per-department hours; Ticketing › SLAs sets policies — conditions on department and priority, business or calendar hours, first-response and resolution targets per priority, and escalation steps by percent (notify, reassign, raise priority, add tag, set Escalated). Every ticket runs two clocks counted in business hours that pause on statuses flagged to pause SLA, follow priority, department and policy changes keeping the time already counted, restart as next-response and resolution clocks on a reopen, and record a breach once per clock. Timers are BullMQ jobs rebuilt from the database when the worker starts, so losing Redis loses no timer. The ticket's details panel shows an SLA card and the list a timer in every state.

- [#102](https://github.com/Docker-Hunterpedia/Helpdock/pull/102) [`3167b40`](https://github.com/Docker-Hunterpedia/Helpdock/commit/3167b40cd44a34c19c1c6dbc12b3aea3747f5b1f) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Macros and canned responses (M3-06): shared and personal items with `{{placeholders}}` and English and Arabic variants, the Macros tab of Automation, and a composer picker that fills the reply and runs a macro's status, priority, tag and assignee actions with it as one activity entry. The admin audit log viewer (M3-08): an install-wide, filterable, paged log under System with before/after diffs and secrets redacted; audit rows now record the request's IP, id and user agent.

- [#103](https://github.com/Docker-Hunterpedia/Helpdock/pull/103) [`216cd76`](https://github.com/Docker-Hunterpedia/Helpdock/commit/216cd76b6a5d3872a454ae301e24f54a94c71038) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Staff notifications (M3-07). Agents are told about assignment, replies on their tickets, `@`-mentions in internal notes, SLA warnings and breaches, and escalations: in the app through a bell with an unread count in the sidebar, by email from the install's own sender in their language, and by browser push once an install sets a VAPID key pair (`HD_PUSH_VAPID_PUBLIC_KEY`, `HD_PUSH_VAPID_PRIVATE_KEY`). Each person chooses the channels per event on the new Notifications tab of Your account, one page with Security, Notifications and Email signature. A workflow rule's Notify action and an SLA step that names people, teams or department leads now reach them as escalation notifications. Every send goes through the outbox, so one event is one email and one push per browser.

- [#101](https://github.com/Docker-Hunterpedia/Helpdock/pull/101) [`d545065`](https://github.com/Docker-Hunterpedia/Helpdock/commit/d54506555a993980b942ee0a6cfff54d561de408) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Workflow rules (M3-03, M3-04, M3-05). Admin → Automation lists a brand's rules in the order they run: `WHEN <event> IF <conditions> THEN <actions>` for ticket, SLA and CSAT events, and time-based rules checked every five minutes over tickets that have waited too long, such as awaiting customer for more than 3 days. Rules assign, set status and priority, tag, reply with a canned response (which does not count as the first response unless the rule says so), add notes and notify. A depth guard stops rule loops at a cycle or past three rules, every run is in an execution log, and a test run tries a draft on a real ticket without changing anything.

### Patch Changes

- [#128](https://github.com/Docker-Hunterpedia/Helpdock/pull/128) [`0eb9adb`](https://github.com/Docker-Hunterpedia/Helpdock/commit/0eb9adb88df5d931235dac8a98a10aaf8c62e5d4) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Sign-in links, password resets and staff invitations are now delivered ([#104](https://github.com/Docker-Hunterpedia/Helpdock/issues/104)). Until now they were only written to the log. Each one is queued through the outbox and sent by the worker from the install's system sender (the SMTP settings the first-run wizard saves), in the recipient's language, once per request even when a job is delivered twice. The link is encrypted under `APP_MASTER_KEY` in the outbox and in the queue, and never logged. An install without SMTP logs that the email would have been sent, and sends nothing.

## 0.1.0

### Minor Changes

- [#71](https://github.com/Docker-Hunterpedia/Helpdock/pull/71) [`35e70e0`](https://github.com/Docker-Hunterpedia/Helpdock/commit/35e70e079802816709d5bfaca79551b667df4332) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Attachments and the media pipeline (M1-10). A ticket can now carry files:
  `POST …/attachments/presign` issues a five-minute upload URL bound to one
  object, one content type and one exact length; `confirm` checks the object
  against the brand's content policy and enqueues `media.process` through the
  outbox; the worker sniffs the magic bytes, re-encodes images to WebP with two
  thumbnails and no EXIF, normalises voice notes to Opus, takes a video poster,
  optionally scans files with ClamAV, and marks the row `ready`. Downloads are
  presigned for five minutes and issued only from a row the caller's transaction
  can see, so authorisation is the parent ticket's. `POST …/messages` accepts
  `attachmentIds` and links them in the same transaction as the message. The admin
  app gains the client helper the M1-15 composer will use; there is no screen yet.

- [#78](https://github.com/Docker-Hunterpedia/Helpdock/pull/78) [`00beb26`](https://github.com/Docker-Hunterpedia/Helpdock/commit/00beb261bf02fab4a244ab5236726ef4980c1370) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Contacts and accounts (M1-04, [#64](https://github.com/Docker-Hunterpedia/Helpdock/issues/64)). `contacts`, `contact_identities` and `accounts` arrive under brand row-level security, with normalised email and phone identities, a contact timeline that counts tickets in departments the viewer cannot open without naming them, and the Contacts and Contact screens.

- [#78](https://github.com/Docker-Hunterpedia/Helpdock/pull/78) [`00beb26`](https://github.com/Docker-Hunterpedia/Helpdock/commit/00beb261bf02fab4a244ab5236726ef4980c1370) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Assignment, merge and split, spam, time tracking and CSAT, contact identity and retention (M1-07, M1-09, M1-11, M1-12, M1-13, M1-14, [#73](https://github.com/Docker-Hunterpedia/Helpdock/issues/73)). Round-robin and skill-based assignment with load caps and auto-unassign; merge with a 24-hour unmerge, and split; spam with a sender block list; time entries and single-use CSAT rating links; verified-only contact auto-merge with duplicate suggestions and a 24-hour undo; per-brand retention with a nightly purge and contact anonymisation. MinIO for development now comes from Chainguard's public image.

- [#78](https://github.com/Docker-Hunterpedia/Helpdock/pull/78) [`00beb26`](https://github.com/Docker-Hunterpedia/Helpdock/commit/00beb261bf02fab4a244ab5236726ef4980c1370) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - The ticket state machine (M1-08, [#69](https://github.com/Docker-Hunterpedia/Helpdock/issues/69)). Every transition in DOMAIN-RULES §2.2 goes through one table, with `auto_await_on_agent_reply`, the per-brand reopen policy (`within_days`, `always`, `never`), parent–child linking for continued tickets, escalation, and the Statuses tab.

- [#78](https://github.com/Docker-Hunterpedia/Helpdock/pull/78) [`00beb26`](https://github.com/Docker-Hunterpedia/Helpdock/commit/00beb261bf02fab4a244ab5236726ef4980c1370) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Tags, custom fields and ticket templates (M1-06, [#72](https://github.com/Docker-Hunterpedia/Helpdock/issues/72)). Brand tags in eight tints with all-of filtering; custom fields (text, number, date, select, multi-select, checkbox) on tickets, contacts and accounts, validated against each brand's own definitions; and ticket templates applied server-side with a fixed set of placeholders.

- [#78](https://github.com/Docker-Hunterpedia/Helpdock/pull/78) [`00beb26`](https://github.com/Docker-Hunterpedia/Helpdock/commit/00beb261bf02fab4a244ab5236726ef4980c1370) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Saved views and search (M1-05, M1-15, [#74](https://github.com/Docker-Hunterpedia/Helpdock/issues/74)). Personal and shared views with the five default views and sidebar counts; ticket search through a token table (ADR 0011), so a search that matches nothing no longer reads every ticket.

- [#78](https://github.com/Docker-Hunterpedia/Helpdock/pull/78) [`00beb26`](https://github.com/Docker-Hunterpedia/Helpdock/commit/00beb261bf02fab4a244ab5236726ef4980c1370) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - The ticket workspace (M1-15, [#70](https://github.com/Docker-Hunterpedia/Helpdock/issues/70), [#74](https://github.com/Docker-Hunterpedia/Helpdock/issues/74), [#75](https://github.com/Docker-Hunterpedia/Helpdock/issues/75)). List, thread, composer, details panel, new-ticket dialog and realtime updates, with the collision indicator. Agents can tag tickets and edit custom fields from the details panel; linked tickets show by reference without revealing ones the viewer cannot open; the ticket list's index set holds 50k tickets under a 150 ms p95.

- [#78](https://github.com/Docker-Hunterpedia/Helpdock/pull/78) [`00beb26`](https://github.com/Docker-Hunterpedia/Helpdock/commit/00beb261bf02fab4a244ab5236726ef4980c1370) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Optional `HD_SETUP_TOKEN` (at least 32 characters). When set, the first-run wizard's first step asks for it as a "Setup key" and refuses a missing or wrong key with a 403, so nobody who cannot read the server's `.env` can claim a fresh install ([#43](https://github.com/Docker-Hunterpedia/Helpdock/issues/43)).

- [#63](https://github.com/Docker-Hunterpedia/Helpdock/pull/63) [`e841ed6`](https://github.com/Docker-Hunterpedia/Helpdock/commit/e841ed6a644afebc76e0b0415b45c938672707e9) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Tickets and messages (M1-02, M1-03). `tickets`, `ticket_messages`,
  `ticket_activity` and `ticket_statuses` arrive under department-scoped
  row-level security, with `/api/brands/:brandId/tickets` for the list, the
  thread and the activity log. Message bodies are sanitised on the way in, `seq`
  is monotonic per ticket under contention, `client_id` dedupes a retried send,
  and every mutation enqueues an outbox event that ends as a `ticket:<id>` and
  `department:<id>` socket frame.

- [#66](https://github.com/Docker-Hunterpedia/Helpdock/pull/66) [`650e6ee`](https://github.com/Docker-Hunterpedia/Helpdock/commit/650e6ee9cde600ecf451be02e58c91a78b41e177) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Brands, departments, teams and team members (M1-01). A brand now carries
  ticketing settings (`autoAwaitOnAgentReply`, `reopenPolicy`) and can be renamed,
  relocated and retimed through `PATCH /api/brands/:brandId`; an install admin can
  add a brand with `POST /api/install/brands`, which gives it an administrator, a
  department and a working ticket sequence. Departments gain an Arabic name, an
  order and a default team, and hold teams whose members must already reach the
  department: which departments a brand *has* is `brand:manage`, what is inside
  one is `staff:manage` narrowed to the departments a Team Leader leads. The admin
  app gains **Admin → Ticketing** with the whole M1 tab row and a built
  Departments tab.

- [#60](https://github.com/Docker-Hunterpedia/Helpdock/pull/60) [`23bab64`](https://github.com/Docker-Hunterpedia/Helpdock/commit/23bab64001d0fd84860f5ed22f2108c60d45120e) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Every `@Param`, `@Query` and `@Body` on a controller handler now names its Zod
  schema, and `pnpm check:validation` fails the build for one that does not. A
  malformed `:brandId` is refused by `brandIdParamSchema` and the response names
  the field.

### Patch Changes

- [#78](https://github.com/Docker-Hunterpedia/Helpdock/pull/78) [`00beb26`](https://github.com/Docker-Hunterpedia/Helpdock/commit/00beb261bf02fab4a244ab5236726ef4980c1370) Thanks [@Docker-Hunterpedia](https://github.com/Docker-Hunterpedia)! - Security hardening from CodeQL: remote response headers can no longer write to an object prototype, the SMTP deadline is capped at 10 seconds whatever a caller passes, and an admin asset path is proven to be inside the build before the file system is touched.
