# Changelog

What changed in each release of Helpdock, written for the person deciding
whether to upgrade — one section per release. The per-change list, with a link
to the pull request that carried each one, is `apps/api/CHANGELOG.md`, which
Changesets writes from the entries in `.changeset/` when it opens the version
pull request.

A section's heading is `## <version> — <date>`, and
[the release workflow](.github/workflows/release.yml) copies it into the GitHub
Release for the matching `v<version>` tag. [`docs/guides/release.md`](docs/guides/release.md)
is the procedure.

Versions follow [semantic versioning](https://semver.org). Before 1.0 a minor
bump may change behaviour; upgrade notes call it out when it does.

## 1.13.0 — 2027-01-02

Helpdock for staff now fits a phone: reading, answering and sorting tickets, search
and notifications have screens made for it. Nothing changes on a screen 600 pixels
wide or more.

- **Upgrade note.** No migration and nothing you have to set. Take a database dump
  first, as always.
- **Tickets on a phone.** The list, the ticket, its details and writing are screens
  of their own, and the phone's Back button closes what is open. A bar at the
  bottom holds Tickets, Search, Notifications and You. A computer window zoomed in
  far enough gets the same layout, with every action still there. See
  [the guide](docs/guides/using-helpdock-on-a-phone.md).
- **Larger screens only.** On a phone, Settings, Reports and Help center say **Open this
  on a larger screen**, with a link to copy and **Open it here anyway**. Your own
  account settings and Contacts open as usual.
- **Your own name on the installed app.** An install admin sets it under
  **Settings › System**, or with the optional `HD_APP_NAME`. It shows under the
  icon, on the window and in the staff's tab titles. Customers don't see it, but
  anyone who can open the sign-in page can. An app that is already installed may
  need to be installed again to show a new name.
- **Moving to another domain.** The install guide now says what each person does on
  each device: [after you change the domain](docs/guides/install-the-app.md#after-you-change-the-domain).
- **Notification clicks** wait up to five seconds for a sleeping window, so an unsent
  reply on a slow phone is not lost.

## 1.12.0 — 2027-01-01

Staff can install Helpdock as an app on a computer or phone, and see which of
their devices get notifications. Nobody has to install anything: the browser tab
works as before.

- **Upgrade note.** One migration runs on start. `0091_installed_app_devices` adds
  three columns to the list of devices with notifications on. There is no new
  setting in `.env`. Take a database dump first, as always. Devices that already
  get notifications keep them. If a proxy or CDN in front of Helpdock overrides
  cache headers, leave `sw.js`, the two `.webmanifest` files and the `offline.*`
  files alone.
- **Install Helpdock.** A card in **Your account › Notifications** has an Install
  button, or the steps for the browser you are using, and the address and steps
  for another device. Installing needs https. The iPhone steps need iOS 16.4 or
  later. See [the guide](docs/guides/install-the-app.md).
- **The app's icon** shows the unread number of the brand that is open, where the
  system supports it, and has shortcuts to My open, Unassigned and New ticket.
- **Your devices.** The same page lists every device that gets your
  notifications, when Helpdock was last used there, and a Remove button.
- **Signing out now stops notifications on that device.** So does signing a browser
  out from Security, changing or resetting a password, and deactivating an
  account. After signing in again, one press turns them back on.
- **An unsent reply stays with its ticket** while you open another one, also when a
  notification takes you there. It is kept until you send it, reload, close the
  window or sign out, and is never saved on the device.
- **After a server update** Helpdock shows a message with a Reload button. It never
  reloads by itself.
- **Offline**, or while the server is down, people see a short page that says so.
  No ticket is ever saved on the device.
- **Not in this release:** screens made for phones. They come next.

## 1.11.0 — 2026-12-31

A brand can now serve its customers in more languages than English and Arabic.
French is the first, in beta. Nothing changes for a brand until an Admin adds a
language under **Settings › Brand › Languages**.

- **Upgrade note.** Two migrations run on start. `0089_customer_languages` adds
  the list of languages to each brand, set to English and Arabic, and prepares
  article search for the other languages; `0090_brand_text_translations` adds
  columns for texts you write. Neither rewrites stored data. There is no new
  setting in `.env`. Take a database dump first, as always. With more than one
  api replica or worker, upgrade all of them before you add a language.
- **French in beta.** 91 % of what customers read is translated: the chat, forms,
  emails, Telegram, ratings and most of the help center. Some customer portal
  texts and the assistant's own handoff message show in English until they are
  translated, and a French speaker has not reviewed the wording yet.
- **Where customers see it.** The chat, help center, portal, forms, emails, and
  the bot follow the language of your site or of the customer's browser. The help
  center has an address, search results and a menu entry per language.
- **Your own texts.** From three languages on, forms such as the chat greeting,
  automatic replies, saved replies, department names and signatures have a tab per
  language. The Languages page counts what is missing and opens the form to write
  it. Drop-down options stay in one language for now.
- **Articles and the assistant.** Write an article in each language, or start from
  the English text. The assistant answers in the customer's language; its quality
  has been measured in English and Arabic only.
- **Stopping a language** hides it from customers and deletes nothing.
- **For API and webhook users.** A contact's `locale` can now be any of nine codes
  (`en`, `ar`, `fr`, `es`, `de`, `pt-BR`, `tr`, `id`, `fa`), so do not assume
  `en` or `ar`. Imports and customers who start the Telegram bot can set it.
- **Help translate.** The project is on
  [Hosted Weblate](https://hosted.weblate.org/projects/helpdock/).
- **Security update.** `glob`, a build tool, is updated (GHSA-ph72-6qx5-m2gq,
  GHSA-w4g8-mp59-hhc3).

## 1.10.1 — 2026-12-31

Chats now stay private on a shared browser, and connecting a WooCommerce shop
asks about signed-in customers.

- **Upgrade note.** One migration runs on start. `0088_signed_chats` adds two
  columns and marks the existing chats of customers who were signed in on your
  site. There is no new setting in `.env`. Take a database dump first, as always.
  **With more than one api replica, stop the old ones before starting the new:**
  an old replica writes chats without the mark, so they stay visible after
  sign-out.
- **Signing out hides the chat.** Once a customer writes in a chat while signed
  in on your site, only they can see it. After sign-out, or when another customer
  signs in on the same browser, the chat window starts empty. The chat comes back
  when the same customer signs in again, unless staff removed their signed-in
  identity from the contact. Agents see everything as before. A chat
  that was started signed out and continued signed in before this release cannot
  be told apart and stays as it was.
- **If you have a single-page site,** load a new page when a customer signs out.
  The widget cannot notice a sign-out by itself.
- **WooCommerce setup.** The last step has a new switch, **Recognise customers who
  are signed in to this shop**, off unless you turn it on. Edit uses the same
  name. Shops already connected keep their setting.
- **Fixes.** The AI labels and the Assist button are readable in the dark theme,
  the chat reconnects by itself after the server closes its connection, and the
  api no longer stops with an error when a live update finds Redis gone.
- **Security updates. Please upgrade.** `ws`, which carries the live connections
  of the chat and the admin app, had two high-severity flaws that could let
  somebody crash or overload the api (GHSA-rx28-c24h-x234, GHSA-w7p6-25gg-jppr).
  `minimatch` and `@grpc/grpc-js` are updated too.

## 1.10.0 — 2026-12-29

Helpdock can now look up a customer's orders in your shop or your own system,
show them to agents beside the ticket, and let the assistant answer "where is my
order?". It only reads, and changes nothing there. Nothing happens until an
Admin adds a connection under **Settings › Brand › Connected systems**.

- **Upgrade note.** Four migrations run on start. `0084_external_connections`
  adds the table of connections; `0085_widget_signing_site` adds a column for
  the website that signs your widget's identities;
  `0086_widget_email_codes` adds the table of chat email codes and the triggers
  that end a code when its conversation changes hands;
  `0087_connection_refresh_refused` adds a column to the connections. None
  rewrites stored data. There is no new setting in `.env`. Take a database dump
  first, as always.
- **What connects.** WooCommerce (approve on your own site, or paste a
  read-only key; no plugin needed), Shopify, Zid, Salla, and your own system
  through one signed `https` address. Up to five a brand. The worker must be
  running for Zid and Salla token renewal and for the code emails. Approving on
  WooCommerce, and Salla, need Helpdock reachable over `https` at `APP_URL`.
- **For agents.** The customer's records appear on the ticket and on the
  contact, with a search by order number.
- **For the assistant.** Off per connection until you turn it on. It answers
  from a customer's records only when the conversation proves who they are: your
  site signed their identity, their email passed the sender check, or they
  entered a 6-digit code emailed to them from the chat. Mail received before this
  upgrade carries no stored sender check, so it proves nothing. Records it uses
  are sent to your AI provider.
- **If your site signs customers in to a WooCommerce shop,** turn on **The signed
  customer id is this system's customer id** under **Edit** on that connection.
  Without it the assistant cannot look up a signed-in customer's orders.
- **WordPress plugin.** It adds the chat widget and signs the logged-in
  customer's identity; it needs this release or later, and is built from the
  repository ([guide](docs/guides/wordpress.md)), not yet published to the
  WordPress directory. A brand is kept to the first website that signs for it.
- **Private answers.** An answer written from a customer's records is shown to
  that customer only, not to a coworker or company manager who can read the
  ticket. In the customer portal it is also hidden from somebody signed in with
  an address that was first verified by a portal sign-in, because such an address
  may have been typed onto the wrong contact.
- **Erasure.** Anonymising a contact now also clears the prompt and answer of the
  AI calls on their tickets. Before, only the redaction map was cleared.
- **Limits.** **Shopify, Zid and Salla are built from their documentation and
  have not been tried on a real store.** If you run one, please report what works
  and what does not in an issue. Zid has no search by email, so it offers no
  emailed code. Shopify shows 60 days of orders without the `read_all_orders`
  scope. A customer's own email reply can quote a private answer if their mail
  program's quote is not recognised. The
  [guide](docs/guides/connections.md) lists what each system can and cannot see.

## 1.9.0 — 2026-12-24

Contacts can hold the facts your business needs, in fields you name and set up
yourself ([#499](https://github.com/Docker-Hunterpedia/Helpdock/issues/499)),
and three dependencies get security updates.

- **Upgrade note.** One migration, `0083_contact_fields`, runs on start. It adds
  a field type and a column and changes no stored data. Take a database dump
  first, as always.
- **Custom fields on contacts.** The fields under **Settings › Inbox › Custom
  fields › Contact** now appear on the contact page and in the New contact and
  Edit forms. Until now they could be defined, but only the API could fill them.
  A required field is asked for when staff create a contact. Contacts made from
  email, chat or an import are never refused for a missing one; the importers
  refused them before.
- **Search.** Contact search also looks in these fields and says which one
  matched. A field hidden from Agents is not shown to them or searched for them.
- **Your own name for Customer id.** Give it the name your team uses, in English
  and Arabic, for example "Passport number". Its name in the API, exports and
  imports does not change.
- **Country fields.** A new field type for tickets, contacts and accounts. It
  shows the country in the reader's language and can be searched by name in
  English or Arabic, or by its two-letter code. The widget's pre-chat form does
  not offer it.
- **Longer lists, with codes.** A select field holds up to 500 options, from 50,
  and each option can have a short code of its own. Long lists are searchable by
  name or code.
- **Renaming an option** now updates every ticket, contact and account that uses
  it, and the rules, templates and saved views that name it. Before, a rename
  counted as removing the option.
- **A wider contact form.** Two columns on a computer, one on a phone.
- **API.** `POST /api/v1/contacts` accepts `custom`. A request that sends it has
  to fill the required fields; one that leaves it out works as before.
- **Security updates.** `domutils` 4.1.2, used to read incoming email and crawled
  pages: earlier versions could use too much CPU or fail on deeply nested HTML
  (two high and four moderate advisories). `sanitize-html` 2.18.2 closes a script
  injection through SVG animation tags; Helpdock's sanitiser does not allow those
  tags, so earlier releases are not known to be affected. `pnpm` 12.30.1 fixes a
  critical advisory about installing a malicious package: if you build Helpdock
  from source, run `corepack enable` so the pinned version is used.

## 1.8.0 — 2026-12-22

A security fix for the customer portal, and the last parts of the portal.
**If you turned the portal on in 1.7.0, upgrade.**

- **Upgrade note.** One migration, `0082_portal_lifecycle`, runs on start. It
  adds triggers and removes portal sessions and links that should already have
  ended. Take a database dump first, as always.
- **Security: company managers.** A contact marked **Company manager** kept the
  mark when they moved to another company. If that company was set to
  **Managers**, they could read all of its tickets in the portal. The mark is
  now removed when a contact changes company. The upgrade does not change
  existing marks, because it cannot know which are right: check the managers
  listed on each account whose setting is **Managers**.
- **Access ends when it should.** Merging or erasing a contact, removing an
  email address, turning the portal off, and disabling or deleting a brand now
  end the portal sessions for good. Before, turning the portal back on brought
  them back. Erasing a contact also deletes the sign-in links that held their
  address, and expired sessions and links are deleted every night.
- **Signing in while staff change the contact.** Asking for a link or pressing one
  while that contact is being merged or erased now waits for the change, and
  signs in whoever holds the address afterwards, or nobody.
- **API: brand settings.** `PATCH /api/brands/:id` with a `settings` object that
  leaves out `portal` keeps the portal as it is. Before, it turned the portal off.
- **"View this ticket" in emails.** Replies, automatic replies and the
  satisfaction survey link to the ticket in the portal when the portal is on and
  the customer can see that ticket there. The link asks them to sign in.
- **Webhooks.** `ticket.status_changed` is now sent when a customer marks a
  ticket solved in the portal. It was missing.
- **Accessibility.** The ticket search shows a focus ring, the current filter and
  page stay marked in forced-colours mode, a refused multi-select takes focus,
  and names and subjects in the other script keep their order and line up.

## 1.7.0 — 2026-12-22

The customer portal is ready to turn on, files that customers sent and nobody
could open are repaired, and a set of dependencies moves to patched versions.

- **Upgrade note.** Two migrations, `0080_portal_actions` and
  `0081_recover_stuck_attachments`, run on start as usual. The second finds the
  files described under "Files from customers" and queues each one for the
  worker, so the worker is busier for a while after the upgrade on an install
  with many of them. Take a database dump first, as always.
- **Customer portal (off by default).** Customers sign in to a brand's help
  center with a link sent to their email and see their tickets from every
  channel. They can reply with files, open a ticket, mark one solved, reopen it
  by replying, and rate it. Turn it on under **Settings › Channels › Customer
  portal**, where you also choose which departments show and whether people
  without a ticket may sign in.
- **Who in a company sees what.** Each account decides whether its members see
  only their own tickets, all of the company's, or all of them for its managers
  only. The default is only their own. An agent can mark a ticket **Private to
  the requester**, and a customer can do the same when opening one.
- **Portal access of one person.** A contact's page shows whether they are
  signed in to the portal and what they see there, with **Sign out everywhere**.
- **Files from customers.** Files sent by email, web form or Telegram were
  stored but never finished processing, so nobody could open them. They now
  open, and the upgrade repairs the ones already stored.
- **Status changes in the thread.** The line that records a status change names
  the two statuses again.
- **Security updates.** `engine.io` and `ws` close denial-of-service holes in
  the live connections of the widget and the admin app; `react-router`, `glob`,
  `minimatch`, `parse5`, `css-what`, `semver` and `cross-spawn` move to patched
  versions.
- **French, not selectable yet.** A partial French translation of the
  customer-facing pages is in the code. It cannot be chosen until it is
  complete.

## 1.6.0 — 2026-11-26

Two inbox additions, a security fix for incoming email, and the first parts of
the customer portal. **This release has two migrations, and one of them takes
time on a large install; read the upgrade note before upgrading.**

- **Upgrade note.** The `0079_customer_portal` migration rewrites every ticket,
  public message and attachment once under exclusive locks. Helpdock is
  unavailable while it runs, for a time in proportion to their number. Take a
  database dump first and plan a maintenance window; see
  [Upgrading](docs/guides/operations.md) in the operations guide.
- **Security: incoming email.** Email that the receiving mail server reports as
  failing authentication, or as not matching its From address, no longer adds
  its Cc addresses to a ticket or marks its sender's address as verified. It
  still joins its ticket with the existing warning, and replies still reach the
  customer. Mail that arrives with no authentication report is handled as
  before, so this protects only where your inbound method carries the report;
  the email guide's "Sender checks" section lists which do.
- **Reply to one email.** Each email a customer sent has its own Reply button.
  The reply quotes that email and is threaded to it in the customer's mail
  client. It goes to the ticket's usual To and Cc, and the reply box says so
  when the quoted email came from someone else.
- **A button for the ticket list.** The ticket header has a button to hide and
  show the ticket list, beside the existing `[` key.
- **Invitations.** Accepting an invitation with a Google, GitHub or Microsoft
  account that is not the invited address now always returns to the invitation
  with the name typed; on a slow first load it could lose the way back.
- **Customer portal, first parts (off by default).** Customers can sign in to a
  brand's help center with a link sent to their email. Nothing shows unless a
  brand's `portal.enabled` setting is on; there is no admin screen for it yet,
  and the ticket pages, replying and the company-wide view come in later
  releases. See the [customer portal guide](docs/guides/customer-portal.md).

## 1.5.0 — 2026-11-13

Editable priority names, and dependency security updates. No migrations and no
configuration changes.

- **Priority names.** A brand can rename Low, Medium, High and Urgent, in
  English and Arabic, under Settings › Inbox › Priorities. Staff see the names
  on the ticket list and header, in menus, rules, SLA policies, filters,
  reports and the SLA warning emails. The API, rules and imports keep the fixed
  values `low`, `medium`, `high` and `urgent`, and customers never see a
  priority.
- **Security updates.** Dependencies with open advisories are updated
  (`fast-uri`, `qs`, `ip-address`, `glob`, `basic-ftp`, `fast-xml-parser`,
  `nestjs-zod`, `@fastify/static`), and the help center's slug builder no
  longer uses a regular expression CodeQL reported as slow on crafted input.
- **Search on PostgreSQL 17.12.** The fuzzy half of ticket search uses its
  word index again. On 17.12 it had started reading every word of the brand
  for each search term; results were correct, only slower.
- **Composer.** The status box says "Leave the status" when no status is
  chosen, in place of a blank box.

## 1.4.1 — 2026-11-02

Admin usability fixes from the 2026-11 review. No migrations and no
configuration changes.

- **One sidebar.** Tickets, Contacts, Help center, Reports and Settings now
  share one tree with expandable subpages, in place of the second Settings
  sidebar. Every entry has an icon, and the collapsed rail opens a flyout.
- **Navigation.** New pages open at the top, `#fragment` links reach their
  section, and unknown addresses show "Page not found" inside the app.
- **Settings.** Brand gains a Data retention page, Profile takes your email and
  language from Security, and the System page's email card is now System email.
  Statuses show the reader's language first.
- **Forms.** Save and Discard stay disabled until a form changes, and labels sit
  above their fields. The widget preview draws the selected mode and colour
  scheme.
- **Audit log.** Page-view rows stay hidden unless asked for
  (`includePageViews`), including in the System page's audit preview.

## 1.4.0 — 2026-11-01

Brand fonts. No migrations and no configuration changes.

- **Brand typefaces.** A brand that picks Noto Sans or Vazirmatn for its help
  center theme now gets that typeface, served by Helpdock itself, instead of
  the system font. No request goes to a third-party font host.

## 1.3.0 — 2026-11-01

Inbox productivity (M14) and a security patch. Upgrade if you receive email
into Helpdock.

- **Security.** nodemailer 10.1.7 and mailparser 3.9.47 fix three
  address-parsing flaws, where a nested comment, a `;` inside quotes or a `>`
  inside a quoted local part could turn header text into an extra recipient or
  a different domain. Fastify 5.12.7 fixes a header validation bypass. Entra ID
  first links also check the ID token's `idp` claim, so a B2B member whose home
  tenant vouches for the domain can no longer link by email. The passkey
  routes refuse bodies over 64 KiB.
- **A composer that leaves room for the thread.** The reply box is one line
  until opened, grows with its text and is capped below half the column; the
  details panel becomes a drawer below 1440 px; `[` hides the ticket list.
  Below 1024 px the workspace opens on the list and a ticket is pushed over it
  with a back button.
- **Faster replies.** Saved replies and macros get a shortcut (`/refund`, then
  Tab), placeholders take a fallback (`{{contact.first_name|there}}`) and are
  checked on save, `{{` lists what the ticket can fill, and `@` in a note
  mentions the people who can see the ticket.
- **Mailbox-aware views and rules.** Filter tickets by the mailbox they arrived
  at and the address the customer wrote to; rules can test both, set the reply
  address and mark a ticket as spam.
- **Custom fields.** Four new types: long text, link (https, never fetched),
  email and person (staff of the brand).
- **Notifications.** Optional sounds per event, with a once-a-minute reminder
  while a live chat waits.
- **Admin.** Ticket rows name the assignee for every role; first-run screens
  say what goes there and offer the action that fills them; lists show a
  skeleton while they load; Arabic directional icons point the right way.
- **Sign-in.** Google and GitHub buttons appear only once both the client id
  and the client secret are set.

### Upgrade notes

- Four migrations (0074 to 0077) run on start. 0076 backfills each email
  ticket's arrival mailbox and address from its activity, which takes a moment
  on a large install.
- A Google or GitHub sign-in configured with a client id but no secret no
  longer shows its button. Set `HD_OAUTH_GOOGLE_CLIENT_SECRET` or
  `HD_OAUTH_GITHUB_CLIENT_SECRET` to bring it back.

## 1.2.0 — 2026-10-24

Inbox speed and passkeys.

- **Work through the queue faster.** Bulk edit up to 50 tickets with a preview
  and Undo; snooze a ticket until a chosen time, by hand or from a rule or
  macro; a command palette on `Ctrl`/`⌘`+`K`; filters on custom fields with one
  pinned field shown on every row; fields required before a ticket can close;
  empty states that say why a view is empty.
- **Routing you can test.** Automation › Routing explains the four steps a new
  ticket goes through, and Test routing walks a sample message through them
  without creating or sending anything.
- **Notifications on your terms.** An email schedule (right away, hourly or
  daily digest, or off), pause, and one-click unsubscribe (RFC 8058).
- **Passkeys and Microsoft sign-in.** Staff can add passkeys, use one as the
  second factor or as the whole sign-in; Microsoft work accounts join Google
  and GitHub as a built-in provider; install admins can reset another person's
  second factor and replace an authenticator app in one step; break-glass
  install admins can sign in under SSO enforcement.
- **Admin.** A "Get set up" checklist for Admins, one grouped Settings area
  (old addresses redirect), a customer-facing profile (public name, title,
  photo, time zone), outgoing email that can be changed after setup, and idle
  agents marked away.
- **Fixes.** Requests no longer hang when as many arrive together as the
  database pool has connections; a stored secret is never sent to a destination
  it was not saved for; old unsubscribe links stop working once email is turned
  back on.

### Upgrade notes

- Existing departments get a 10-minute idle limit (Ticketing › Assignment),
  replacing the admin's 5-minute away timer. Change or turn it off per
  department.
- Bookmarks to `/admin/…` and `/me/…` pages still work; they redirect to
  Settings.

## 1.1.1 — 2026-10-20

A security patch. Enrolling an authenticator app now refuses to run while one
is already turned on, so someone holding a staff password can no longer replace
that person's app. Sign-in enrolment links issued before an app was set up
expire instead of replacing it.

## 1.1.0 — 2026-10-20

Keyboard-first inbox, sign-in controls and more ways to deploy.

- **Keyboard shortcuts** across the admin: `?` opens the sheet, `g` then a
  letter opens a view, single keys act on the open ticket, and a switch turns
  single-key shortcuts off (WCAG 2.1.4). They work on an Arabic layout.
- **Sign-in.** Google sign-in can be limited to your Workspace domains; SSO
  presets for Google Workspace and Microsoft Entra ID (OIDC); an invitation can
  be accepted with Google or GitHub; the passkey foundation.
- **Bot check without a third party.** A built-in proof-of-work check for the
  widget and web form, plus stricter Turnstile binding and new rate limits.
- **Tickets record how they arrived**, and lists sort by SLA due.
- **Notification email is paced and batched** instead of one email per event.
- **More webhook events** (assignment, status, merge, message, contact,
  account) and two report cards: volume by tag, backlog by status.
- **Deploy templates** for Dokploy, Coolify, Render, DigitalOcean and running
  behind your own proxy ([deploy paths](docs/guides/deploy.md)).

### Upgrade notes

- Custom widget clients that render Turnstile themselves must pass
  `action: 'widget-first-message'` and `cData: '<brandId>'`; the bundled widget
  already does.
- An Entra app registration used for OIDC must add the `email`, `xms_edov` and
  `acct` optional claims. Review an existing Entra connection's email domains
  before upgrading: it starts linking by email at the next sign-in.
- Existing accounts move from one email per notification to batched email.
- Installs from the 1.0.0 Caddyfiles: inbound email parse webhooks are now
  allowed through; see [operations](docs/guides/operations.md).

## 1.0.3 — 2026-10-20

A wrong current password or authenticator code on the security page is sent
once instead of twice, so one click no longer spends two of the five step-up
attempts allowed in fifteen minutes.

## 1.0.2 — 2026-10-20

The security page connects and disconnects Google and GitHub, so nobody has to
call the API to reconnect a provider after 1.0.1. The admin sidebar collapses
to an icon rail (`⌘\` / `Ctrl+\`). Spam tickets no longer appear on a
contact's timeline or in their counts.

## 1.0.1 — 2026-10-20

- **Security: Google and GitHub sign-in bind to the provider account** instead
  of matching its email on every sign-in.
- CAPTCHA checks the hostname the provider reports, so a token solved on
  another site is refused.
- Saving an SLA policy no longer fails when a timer fires at the same moment.
- Mixed-direction text, dates and shortcuts work in the Arabic admin; ticket
  rows read well in a screen reader; the desk draws skeletons while loading.

### Upgrade notes

- Everyone who signs in with GitHub, and anyone using a consumer Google account
  on a company address, must sign in once with a password or sign-in link and
  connect the provider again (from the security page since 1.0.2).

## 1.0.0 — 2026-10-20

The first stable release. Every milestone of the 1.0 plan has shipped: the
ticket desk with SLAs, rules and macros; email, Telegram, WhatsApp, Messenger
and Instagram, the chat widget and the web form; a bilingual help center on
each brand's own domain; grounded AI that assists agents and answers customers
from the brand's knowledge; the REST API, webhooks and reports; staff sign-in
over SAML and OpenID Connect; and importers from Zendesk, Freshdesk and Zoho
Desk with a manual CSV mapper for the rest. What each milestone built, and the
gaps it left open, is in [docs/completed/](docs/completed/README.md).

### New since 0.7

- **Previous tickets on the contact card.** The ticket's details panel lists
  up to three of the contact's other tickets, newest first, with their status,
  a count of every earlier ticket you may see, and a link to the contact's
  page ([#239](https://github.com/Docker-Hunterpedia/Helpdock/pull/239)).
- **Auto-reply answers only what the sources answer.** When the knowledge base
  does not answer the customer's exact question, the model replies
  `NO_ANSWER` and the conversation goes to the team, instead of offering
  related facts. The `CONFIDENCE:` figure is read on its own line or run on
  from the last sentence, in any case or emphasis
  ([#238](https://github.com/Docker-Hunterpedia/Helpdock/pull/238)).
- **"AI answered" on the ticket list** appears only once the assistant has
  sent an answer ([#233](https://github.com/Docker-Hunterpedia/Helpdock/pull/233)).

### Upgrading from 0.7

Nothing to change in your configuration. The major version marks the release,
not an incompatible change: follow
[Upgrading](docs/guides/operations.md#upgrading) with `1.0.0`, and the api runs
any pending migrations when it starts.

### Before the release

- **Release gates.** The external pentest of the widget and the API, the load
  run on the reference host, the screen-reader pass, the onboarding run on a
  clean VM with three outside testers, and the restore drill were completed
  before 1.0.0. Their results are held by the maintainer and are not published
  in this repository.
- **AI answer quality.** The bilingual evaluation (DOMAIN-RULES §9) passed
  every threshold in [run 39322685646](https://github.com/Docker-Hunterpedia/Helpdock/actions/runs/39322685646),
  with `glm-4.6` answering, `glm-5.1` judging and `bge-m3:567m` embeddings:
  answerable questions answered correctly 97.5 % in English and 94.6 % in
  Arabic, unanswerable ones handed off 100 % in both, no injected instruction
  followed, every citation resolved, every answer in the question's language.
  That is one provider pair; evaluate the model you choose
  ([AI guide](docs/guides/ai.md#evaluation)).
- **OWASP ASVS Level 2.** Every requirement has been walked with its evidence,
  and no gap is open ([asvs-l2](docs/completed/asvs-l2.md)).

### Known limits

- **SSO and imports were not run against live accounts.** Sign-in was verified
  against stand-in OIDC and SAML identity providers, and the Zendesk, Freshdesk
  and Zoho Desk importers against stand-in servers built from each vendor's
  published API documentation. No run against a live Okta or Entra ID tenant
  or a live vendor account was made before 1.0.
- **More importers come later.** Help Scout, Intercom, Gorgias, Zammad and
  Front connectors are deferred; until then their exports go through the manual
  CSV mapper ([importing](docs/guides/importing.md)).

## 0.5.1 — 2026-10-13

A fix release for two admin defects that only show against a real api, so the
mock-backed test suites never caught them. No migration, configuration or API
change; upgrade by pulling the new image.

- **Agent assist works in the production admin again.** Since 0.4.0 the
  composer's Assist menu (suggest reply, summarize, suggest fields, translate,
  rewrite, draft article), the "items redacted before AI" notice, voice-note
  transcripts and Help center › Proposals called `/api/api/…`, got a 404 and
  stayed hidden. They now reach the api ([#175](https://github.com/Docker-Hunterpedia/Helpdock/pull/175)).
- **The "is viewing" indicator names colleagues for Agents.** An Agent, who
  cannot read the staff list, saw part of a user id ("01a13522 is replying").
  Names now come from the department's assignable list, as the assignee picker's
  do ([#175](https://github.com/Docker-Hunterpedia/Helpdock/pull/175)).

## 0.5.0 — 2026-10-13

**M10 Meta channels**, and the code half of **M9 Hardening**: the fixes from
the internal pre-pentest review, the gaps the ASVS L2 re-walk of Telegram, AI
and the API found, the automated accessibility audit, and four follow-ups M6
and M7 had left open. What still needs a person before 1.0 is listed under
known gaps.

### M10 Meta channels

- **WhatsApp numbers, Facebook Pages and Instagram professional accounts are
  ticket channels.** A customer's message opens a ticket or continues the
  conversation's open one, and an agent's public reply, text and files, goes
  back on the same platform through the outbox. Images, video, documents,
  voice notes and stickers arrive on the ticket; locations and shared
  contacts are filed as text. The first message of a reply opens with the
  agent's first name and the brand.
- **One webhook for the install.** Every post from Meta is checked against
  the app secret before it is parsed, routed to the account it names, filed
  within the request and answered at once. Channels › Meta shows the callback
  URL and the verify token to paste into Meta's dashboard.
- **Connect an account per platform on Channels › Meta** by pasting the
  dashboard's token, test it before saving and route it to a department.
  Once an hour a job checks the token and the webhook subscription; the
  account's page offers **Subscribe now** and **Reconnect** when Meta drops
  either.
- **The reply window.** A reply outside Meta's 24-hour window is refused when
  it is written, and the ticket view says how long the window stays open. A
  person's reply to a Messenger or Instagram customer between 24 hours and
  7 days goes out with Meta's Human Agent tag when the account's switch is
  on.
- **Delivery states on every reply:** sent, delivered and read as Meta
  reports them, `failed` with Retry, and `refused` in Meta's words when the
  window had closed.
- **Identities.** The ticket view shows which number, Page or account a
  ticket is with, the customer's platform id, phone, name or handle, and
  which of them is verified. Messenger and Instagram names are looked up by
  a job and kept once they arrive.
- The whole of it is in
  [`docs/guides/meta-channels.md`](docs/guides/meta-channels.md): what each
  platform needs, what Meta charges for WhatsApp, App Review, and developing
  without Meta.

### M9 Hardening

- **Visitor addresses behind a proxy.** `TRUST_PROXY` now takes a list of
  proxy addresses, CIDRs or the names `loopback`, `linklocal` and
  `uniquelocal`, so the api believes the hop from Caddy and not an address a
  client wrote into `X-Forwarded-For`. The Cloudflare Caddyfile trusts
  Cloudflare's published ranges and forwards the visitor's address.
- **Widget sockets** spend a budget of 120 events a minute per visitor, and a
  visitor's sockets are closed when their signed identity is withdrawn or
  changed.
- **OAuth sign-in** is bound to the browser that started it by a ten-minute
  cookie.
- **API keys can expire** (`expiresAt` when one is created), a refused key
  leaves a trace in the audit log, an API key gets 403 instead of 500 on
  routes that act for a person, and `webhooks:manage` no longer reads data on
  its own.
- **Brands scheduled for deletion.** During the 30-day grace, the brand's API
  keys answer 410 and its webhook deliveries are skipped.
- **Model addresses are checked when saved:** https, and no private, loopback
  or metadata address unless its range is in `OUTBOUND_ALLOW_CIDRS`.
- **Retention** purges finished webhook deliveries and sent or failed Telegram
  replies after 30 days, and stored `Idempotency-Key` answers after 24 hours.
  "Anonymise contact" also erases the contact's Telegram chats, the redaction
  maps of AI calls on their tickets and the webhook deliveries that carry
  their data.
- **Uploaded and Google Drive DOCX files** are refused past 1,000 entries or
  100 MiB unpacked. JSON answers carry `Cache-Control: no-store`. A Notion or
  Google Drive connection callback works once.
- **Accessibility.** Zoom, reflow, forced colours, screen-reader markup and
  mixed-direction text are checked by Playwright on the widget and the help
  center in both languages, and what they found is fixed
  ([record](docs/completed/accessibility-audit.md)). The ASVS L2 record
  reads 198 Met, 35 Partial and 0 Gap ([record](docs/completed/asvs-l2.md)).

### Gaps closed from M6 and M7

- **Telegram bots have their own language prompt.** `/start` asks for English
  or Arabic with the bot's question, edited on the bot's page under
  Channels › Telegram.
- **The widget's handoff line says when the team is back.** A visitor writing
  out of hours after a handoff reads when the team is away until, by the
  department's calendar, else the brand's. A conversation carries the new
  optional `hours`.
- **The ticket list says what the assistant did.** A row's caption ends with
  "AI paused" or "AI answered".
- **Agent assist sends the brand's Arabic system prompt** for an Arabic
  ticket, as auto-reply already did.

### Upgrade notes

- Run the migrations (`0048`–`0052`). Restart the worker so it picks up the
  Meta jobs (sending, media, profile names and the hourly health check).
- **The Compose file now sets `TRUST_PROXY=uniquelocal`** instead of `true`.
  `true` still works and still believes every hop. Behind Cloudflare, copy the
  new `docker/caddy/Caddyfile.cloudflare` and run `docker compose up -d`
  ([install guide](docs/guides/install.md#behind-cloudflare)); behind a proxy
  of your own, list its address
  ([install guide](docs/guides/install.md#behind-a-proxy-of-your-own)).
- **API keys that manage webhooks need the read scope of the endpoint's
  events** (`tickets:read`, `contacts:read` or `articles:read`), or they get
  403 `webhook-event-scope`. Endpoints that already exist keep delivering.
- Keys already issued never expire; set `expiresAt` through the API when you
  want one to.
- A Google or GitHub sign-in begun just before the upgrade has to be started
  again.
- To connect a Meta account, set the Meta app's id and secret in `.env`
  (`HD_META_APP_ID`, `HD_META_APP_SECRET`) and restart the api and the worker;
  there is no Meta section on the Settings screen in this release
  ([the four settings](docs/guides/meta-channels.md#the-four-settings)).
  Optional: `META_GRAPH_VERSION`, `META_GRAPH_API_ROOT` and
  `META_INSTAGRAM_API_ROOT`, whose defaults are Meta's.

### Known gaps

- **The Meta channels have not been run against a real Meta app yet.** CI
  uses a stand-in for the Graph API. The milestone document lists what only a
  real run settles: which secret signs Instagram webhooks (both are tried),
  the exact closed-window error code, whether Business Verification is
  required for App Review, and whether a Page the operator administers returns
  a customer's name without the profile feature. Until an install has been
  through App Review, a Messenger contact can be "Messenger user" with its
  id.
- **WhatsApp templates** (M10-09), which reach a customer after the window,
  come in a later release; the satisfaction survey is not sent on these
  channels until they do.
- **What still needs a person before 1.0:** the external pentest
  ([scope](docs/planning/pentest-scope.md)), the screen-reader pass
  ([runbook](docs/guides/screen-reader-pass.md)), the load-test host run, the
  clean-VM onboarding run with outside testers, and the restore drill for the
  record ([M9](docs/completed/M9-hardening-and-1-0.md)).
- The rest is listed in
  [M10](docs/completed/M10-meta-channels.md#gaps-accepted-up-front).

## 0.4.0 — 2026-10-08

**M6 Telegram**, **M7 AI** and **M8 API, webhooks and reports**, and the code
side of M9 that shipped with them: the ASVS L2 walk-through, Semgrep rules,
the ZAP baseline, the SBOM, the user guides under `docs/guides/`, and the
load, onboarding and restore tooling.

### M6 Telegram

- **Telegram bots are a channel.** Add a bot on Channels › Telegram with its
  token, test it, route it to a department and set the webhook in one press.
  Customers write to the bot and get a ticket; agents answer from the ticket
  view, with files, and see whether Telegram accepted each reply, with Retry
  when it did not. Photos, documents, voice notes and locations arrive on the
  ticket, and `/start` asks for English or Arabic. For development, long
  polling stands in for the webhook (`TELEGRAM_POLLING`).

### M7 AI

- **Providers and models.** Connect a provider in the first-run wizard or on
  AI › Providers with an API key, subscription credentials or none for a
  local OpenAI-compatible server, stored encrypted and never returned; pick
  the chat model and the install's one embedding model.
- **Knowledge.** Build a brand's knowledge on AI › Knowledge from its
  articles, files, a crawl, Notion or Drive, each public or internal, on a
  schedule, with a sync log.
- **Agent assist and auto-reply.** Suggested replies with citations,
  summaries, suggested fields, translation, tone, and a draft article a Team
  Leader approves; customers get grounded answers with sources and a
  one-press handoff that pauses the assistant. Per channel, with a threshold,
  a handoff message and a system prompt in both languages.
- **Guardrails.** PII redaction before every model call, an injection filter,
  a daily and monthly budget, and every call logged with its tokens and cost.
  Voice notes get a transcript. `pnpm eval:ai` scores the assistant on the
  fixture set.

### M8 API, webhooks and reports

- **Scoped API keys and REST v1** on Admin › Developers, documented at
  `/api/docs`.
- **Signed outbound webhooks**, with every delivery readable, replay, ping
  and secret rotation.
- **Reports** over any range, by department, channel and agent, each
  exportable as CSV.
- **The System page:** version, migrations, queues with Bull Board, every
  channel's health, storage per brand, LLM spend and the product metrics.
- **Satisfaction surveys** on the channel a ticket used.
- **Brand deletion** with a 30-day grace and restore.

### Fixes

- The offline auto-unassign waits for the department to open, the first-run
  wizard generates the web push key pair, the widget names the agents online,
  staff socket events have per-person budgets, and signing out of one browser
  closes only that browser's sockets.
- Install authentication settings with write-only OAuth credentials,
  nonce-based admin styles, a restrictive browser permissions policy, and the
  Fastify HTTP/2 trailer-response denial of service patched.

### Upgrade notes

- Run the migrations (`0036`–`0047`). Restart the worker so it picks up the
  Telegram, AI and report jobs.
- New optional keys: `TELEGRAM_POLLING`, `TELEGRAM_API_ROOT`,
  `KNOWLEDGE_CRAWL_RENDER`, `AUTH_SESSION_IDLE_MINUTES`,
  `AUTH_SESSION_MAX_HOURS` and `OUTBOX_CONCURRENCY`. Their defaults are in
  `.env.example` and the [configuration guide](docs/guides/configuration.md).
- From this release the image's digest is signed; the
  [release guide](docs/guides/release.md#verify-the-image-signature) has the
  `cosign verify` command. `v0.4.0` itself was signed on 2026-10-09, after it
  was published.

### Known gaps

Listed in [M6](docs/completed/M6-telegram.md#gaps-and-follow-ups),
[M7](docs/completed/M7-ai.md#gaps-and-follow-ups) and
[M8](docs/completed/M8-api-webhooks-reports.md#gaps-and-follow-ups). The ones
to know before turning the assistant on: the quality thresholds have not been
shown met by a real provider (the nightly evaluation needs a key), there is no
streaming, and a budget alert lands in the audit log only.

## 0.3.1 — 2026-09-28

- New widget signing secrets start with `hdws_` instead of `whsec_`, the
  prefix Stripe uses for its webhook secrets, so secret scanners no longer
  report a Helpdock secret as a Stripe key. Secrets generated earlier keep
  working; replace one only if you want the new prefix.

## 0.3.0 — 2026-09-28

**M4 Widget and realtime** and **M5 Help center**. Customers can now reach the
desk from a brand's own website: an embeddable chat widget, a hosted contact
form, and a bilingual help center on the brand's domain whose articles the
widget searches too.

### M4 Widget and realtime

- **The chat widget.** One `<script type="module" … data-brand>` tag. It is a
  Preact app in a Shadow DOM, about 26 KB gzipped, with socket.io loaded only
  when a conversation starts. It has four modes (chat, chat with suggested
  articles, help center only, and contact form), light, dark and auto themes
  from the brand's accent, and English and Arabic with right-to-left layout.
- **Visitor identity and ownership.** A server-issued visitor id and a hashed
  secret. An optional signed identity comes from the customer's own backend. A
  typed email never opens another contact's conversations.
- **Origin allow-list and rate limits** on every widget route and on the socket
  handshake. They are set on Channels › Widget.
- **Delivery you can trust.** Messages are deduplicated by client id, carry a
  sequence number per conversation, and catch up after a reconnect, with an SSE
  fallback. A dropped network, an api restart or a double send leaves exactly
  one message.
- **In the widget:** a pre-chat form, business-hours awareness, the transcript
  by email, agent name and avatar, and attachments and voice notes within the
  brand's content policy.
- **The hosted web form** at `/contact`, per brand, with custom fields,
  attachments and optional CAPTCHA (Turnstile or hCaptcha). It needs no
  JavaScript.
- **The widget protocol** is documented for native apps in
  [`docs/guides/widget-protocol.md`](docs/guides/widget-protocol.md).

### M5 Help center

- **Content:** categories, sections and articles with an English and an Arabic
  version, drafts, scheduled publishing, and a fallback to the brand's default
  language. The admin editor handles headings, tables, callouts, code, images
  (re-encoded to WebP), YouTube and Vimeo embeds, and Markdown import and
  export.
- **Visibility:** each version is public or internal, and a whole help center
  can be internal-only. Internal content never reaches the sitemap, public
  search or a public cached page. Staff reach it through a one-minute pass from
  the admin.
- **Pages on the brand's own domain.** Custom domains are checked by CNAME and
  TXT and get certificates from Caddy on demand. Pages are server-rendered in
  both languages and cached, with canonical and hreflang links, Open Graph,
  JSON-LD, a sitemap and `robots.txt`.
- **Theme:** accent colour, logo, favicon, home layout, header and footer
  links, and custom CSS, which is filtered through a strict allowlist.
- **Search** in English and Arabic with typo tolerance on titles, plus a search
  log that shows what customers looked for and did not find.
- **Feedback:** views and "Was this helpful?" votes, and an Insights tab. From
  an article, "Still need help?" opens the widget or the form and tells the
  agent which article the customer came from.

### Fixes

- A brand added after setup now gets the built-in ticket statuses. Before this
  release no ticket could be filed in it, and its widget said it was
  unavailable.

### Upgrade notes

- Run the migrations (`0030`–`0035`). Restart the worker so it picks up the
  help center jobs (publishing, image processing, search indexing).
- The image now carries the widget build and serves it at `/widget.js`. Set
  `WIDGET_DIST_DIR` only when you run the api outside the image.
- Optional: `HELPCENTER_CNAME_TARGET` names the host customers' help center
  domains should point at. It defaults to the host of `APP_URL`. The install
  guide's [custom domains](docs/guides/install.md#custom-domains) section has
  the DNS steps.
- The bundled `Caddyfile` changed. If you keep your own copy, compare it: a
  domain marked as proxied by Cloudflare no longer triggers a certificate
  request.

### Known gaps

Listed in [M4](docs/completed/M4-widget-and-realtime.md) and
[M5](docs/completed/M5-help-center.md). The one to know before exposing a help
center: images in internal articles are not access-controlled beyond an
unguessable address.

## 0.2.0 — 2026-09-27

**M2 Email channel** and **M3 Automation and SLAs**. Helpdock now talks to
customers by email and runs the desk on its own: business hours and SLA clocks,
workflow and time-based rules, macros and canned responses, and staff
notifications in the admin, by email and by browser push.

### M2 Email channel

- **Inbound email** from IMAP mailboxes or inbound-parse webhooks (Postmark,
  SendGrid, Mailgun, Resend, generic JSON). Replies thread onto their ticket by
  `Message-ID`, `References` or the ticket number, and only when the sender is a
  participant — anyone else quoting a ticket gets a new ticket.
- **Outbound email** through each brand's SMTP server, from the department's
  address, in English or Arabic with the agent's signature. Every send goes
  through the outbox with a fixed `Message-ID`, retries five times, and lands in
  **Failed sends** in the admin when it cannot be delivered.
- **Auto-replies** (acknowledgment and out-of-hours) with loop protection.
- **Email security**: sanitised HTML, remote images blocked or proxied, an
  optional SPF/DKIM spam rule.

### M3 Automation and SLAs

- **Business hours and holidays** per brand, with department overrides.
- **SLA engine**: first-response and resolution clocks in business time, pause
  on "awaiting customer", escalation steps, and timers rebuilt after a Redis loss.
- **Workflow rules** on events and on a schedule, with a test run and a loop
  guard; **macros and canned responses** in English and Arabic.
- **Notifications** in the admin, by email and by web push, with per-person
  preferences; an **audit log** viewer for install admins.

### Upgrade notes

- Run the migrations (`0024`–`0029`); the worker needs a restart to pick up the
  new queues.
- **Sign-in links, password resets and invitations are now emailed** through the
  install's SMTP server (the wizard's outgoing email step). Before this release
  they were only logged. Without SMTP they are still not delivered; the install
  guide says how to use Mailpit in development.
- Optional: `HD_PUSH_VAPID_PUBLIC_KEY` and `HD_PUSH_VAPID_PRIVATE_KEY` turn on
  browser push notifications.

### Known gaps

Listed in [M2](docs/completed/M2-email-channel.md) and
[M3](docs/completed/M3-automation-and-slas.md); none blocks upgrading.

## 0.1.0 — 2026-09-27

The first release: **M0 Skeleton** and **M1 Ticketing core**. Helpdock is now a
working staff ticket desk — brands, departments and teams, tickets with a full
workspace, contacts, views and search — behind the tenancy, auth and install
foundations of M0. Customers cannot reach it yet: there is no email channel,
help center or widget. Pre-alpha: expect breaking changes before 1.0.

### M1 Ticketing core

- **Brands, departments and teams.** Ticketing settings per brand, departments
  with an Arabic name and a default team, and team members scoped to the
  departments they can reach.
- **Tickets under department scope.** Tickets, messages, internal notes and an
  activity log under row-level security that hides a department's tickets from
  anybody outside it. Every change reaches open screens in real time.
- **One state machine** for every status change, with a per-brand reopen policy,
  "awaiting customer" on an agent reply, and escalation.
- **The ticket workspace.** List, thread, composer, details panel and new-ticket
  dialog, in English and Arabic, with a collision indicator when two agents are
  on the same ticket.
- **Saved views and search.** Personal and shared views with sidebar counts, and
  ticket search through a token table (ADR 0011), so a search that finds nothing
  stays fast under row-level security.
- **Contacts and accounts**, with verified-only automatic merging, duplicate
  suggestions and a 24-hour undo.
- **Desk tools.** Tags, custom fields and templates; round-robin and skill-based
  assignment; merge (with a 24-hour unmerge) and split; spam and a sender block
  list; time tracking; CSAT rating links; attachments with a media pipeline that
  re-encodes images, voice notes and video posters.
- **Retention.** Per-brand retention with a nightly purge and contact
  anonymisation.

### Upgrade notes

- **New, optional: `HD_SETUP_TOKEN`.** When set (at least 32 characters), the
  first-run wizard asks for it as a "Setup key" before it creates the admin
  account, so nobody who cannot read the server's `.env` can claim a fresh
  install. Set it before the host is reachable from the internet. Unset, the
  wizard behaves as before. See [the install guide](docs/guides/install.md).
- Development MinIO now comes from Chainguard's public image.

### Security

- The first-run wizard can be gated by `HD_SETUP_TOKEN` (above).
- Fixes for the first CodeQL findings: remote response headers can no longer
  write to an object prototype, the SMTP deadline is capped at ten seconds, and
  an admin asset path is proven to be inside the build before the file system is
  touched.

### M0 Skeleton

The foundation every later milestone builds on: an install you can stand up,
sign in to and watch.

- **One deploy, many brands, enforced in Postgres.** Every tenant table carries
  `brand_id` under a `FORCE`d row-level-security policy, every request runs
  inside a transaction that sets the `app.*` session settings, and every route
  declares the permission it needs. A negative test suite proves brand A cannot
  read brand B.
- **Install and run with Docker Compose.** One image with `APP_ROLE=api|worker`,
  a Compose stack with Caddy, Postgres 17 with pgvector, Redis and MinIO, and
  on-demand TLS that only answers for a verified help-center domain.
- **A first-run wizard.** A brand-new install lands on four steps: the admin
  account, the first brand, outgoing email, done.
- **Four ways to sign in.** Password (argon2id), sign-in link, Google and
  GitHub, each with TOTP and recovery codes, rotating refresh tokens in Redis
  and "sign out everywhere".
- **Staff and roles.** Admin, Team Leader, Agent and the Viewer toggle, with
  invite, activate, role change, deactivate, reactivate, delete and per-brand
  removal.
- **An admin shell in English and Arabic**, right-to-left included, with the
  System page reporting version, commit, queues and dependency health.
- **The plumbing later milestones need**: a Socket.IO `/staff` namespace with
  presence, a transactional outbox with a crash-safe relay, an SSRF-safe
  outbound HTTP client, pino logs with request and brand ids, OpenTelemetry and
  `/metrics`.

### Not in this release

Email, automation and SLAs, the help center, the widget, the Telegram channel,
AI and the public API. They are M2 to M8 in [the PRD](docs/planning/PRD.md).
