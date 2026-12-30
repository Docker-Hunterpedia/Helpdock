# M24 Connected systems

Status: shipped
Started: 2026-12-29
Shipped: 2026-12-29, with 1.10.0
Owner: @Docker-Hunterpedia
Screens approved by the owner on 2026-12-29
Phase: 5 — 1.x, ahead of M12 and M13 (owner decision D-71)
Depends on: M1 (contacts, tickets), M2 (email sender check), M4 (widget, signed identity), M7 (auto-reply), M8 (webhook signing). Not on M12 or M13.
PRD: [Phase 5 · M24](../planning/PRD.md#m24-connected-systems)
Owner decisions: D-68 to D-77 in [decisions-1-x.md](../planning/decisions-1-x.md#m24-connected-systems)
ADRs: [0061](../decisions/0061-read-only-look-ups-without-ai-tools.md), [0062](../decisions/0062-wordpress-plugin-in-the-repository.md)

Helpdock looks up a customer's orders in the brand's own shop or system, shows
them beside the ticket, and lets the assistant answer "where is my order?" for
a customer whose identity is proven. It only reads. It changes nothing in the
connected system.

## The gap

Before this milestone, Helpdock knew a brand's articles and nothing about one
customer's order, payment or subscription. The assistant handed those questions
off, and the agent opened another program to answer them. There was no shop
connector, and
[M13](../in-development/M13-ai-actions-and-integrations.md) does not name one: its catalog is
developer and office tools, it connects through MCP only, and it has no card
that shows a customer's records on a ticket.

## Scope

1. **Connections** per brand: WooCommerce, Shopify, Zid, Salla, and the brand's
   **own system** through one signed web address.
2. **A customer records card** on the ticket and on the contact page.
3. **Assistant answers** from those records, on conversations that prove who the
   customer is.
4. **A WordPress plugin** that adds the widget and signs the logged-in
   customer's identity.

## Non-goals

- Changing anything in a connected system: refunds, cancellations, address
  changes. That is M13, with approval.
- Giving the model tools. `assertNoTools` stays as it is
  ([ADR 0061](../decisions/0061-read-only-look-ups-without-ai-tools.md)).
- Storing or synchronising orders, or reports and rules on order data.
- Product, stock and price questions. Those are catalogue content, not one
  customer's records.
- Connecting through MCP. M13-05 adds that client.
- Listing a Helpdock app in the Shopify, Salla or Zid app stores.
- A WordPress site without WooCommerce as a source of orders: it has none. The
  plugin still gives it the widget and signed identity.

## What each system needs

Checked on 2026-12-29 against the vendors' own documentation; the facts each
connector rests on are in its section below.

| System | How the owner connects it | Plugin | Finds a customer's orders by | Limits |
|---|---|---|---|---|
| [WooCommerce](https://woocommerce.github.io/woocommerce-rest-api-docs/) | Presses Approve on their own site (`/wc-auth/v1/authorize`, `scope=read`), or pastes a read-only key | none | `customer` id, after finding the customer by `email` | Both sides need HTTPS and the shop needs permalinks. Also guest orders by billing email. [Verified](#woocommerce-facts-m24-03) |
| [Shopify](https://shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant) | Creates an app in their own Shopify organisation, installs it, pastes its client id and secret | none | [`email` or `customer_id`](https://shopify.dev/docs/api/admin-graphql/latest/queries/orders) | Tokens last 24 hours, so Helpdock renews them. [`read_orders` covers 60 days](https://shopify.dev/docs/api/usage/access-scopes); older orders need `read_all_orders`. Access to names and emails may depend on the plan (**to verify**) |
| [Zid](https://docs.zid.sa/private-apps-2556976m0) | Creates a private app and pastes its tokens | none | [`customer_phone` or `customer_id`](https://docs.zid.sa/list-orders-47478075e0) | Professional, Elite or Enterprise plan, or the API add-on. No email filter documented. A refresh revokes the previous refresh token |
| [Salla](https://docs.salla.dev/421118m0) | Creates a private app whose webhook address is Helpdock's; Salla sends the tokens there when the app is installed ("Easy Mode") | none | [Customers by email or phone](https://docs.salla.dev/5394121e0), then [orders by `customer_id`](https://docs.salla.dev/5394146e0) | Read through a documentation index, not the live site. Tokens last 14 days; reusing an old refresh token revokes access. 500 customer requests per 10 minutes. Renewing needs the app's Client ID and Client Secret, so the form asks for them beside the webhook secret. [Private apps](https://github.com/SallaApp/salla-partners-agent-kit) need a Plus, Pro or Special plan and a trusted IP, and are approved without a review when the merchant's store is verified |
| Own system | A developer adds one HTTPS address | none | whatever the brand's code decides | The [look-up contract](#own-system-contract) |

Stripe and any other system connect through the own-system address in this
milestone; Stripe itself is in M13's catalog.

## Who may see what

This is the part that must not go wrong. "An identifier someone types is a hint,
not proof" (DOMAIN-RULES §4) applies to orders as it does to tickets.

**Agents** see the card when they can read the ticket and the connection is on
for its department. Records found through an unverified identifier come under a
line saying the person has not proved the address is theirs.

**The assistant** uses records only when *this conversation* proves the
customer, not merely when the contact has some verified identifier:

| Conversation | Proof | Looked up by |
|---|---|---|
| Widget with signed identity | The site's signature | The signed `user_id`, only when the connection says that id is its customer id. **Never the signed `email`**: Helpdock's signature verifies `external_id` alone today, and a shop account may have been opened with somebody else's address |
| Email | The latest message's sender check is `aligned` (§4.3) and the sender is the ticket's requester | The sender's address |
| Email with anyone in Cc or another participant | none | Not looked up: the answer would reach other people |
| Email with a sender check of `unknown` or `misaligned` | none | Not looked up |
| Widget, after the customer enters the code sent to their email (M24-13) | The code | That address |
| Widget with neither, Telegram | none | Not looked up |
| WhatsApp, Messenger, Instagram, web form, portal | — | No auto-reply on these channels; agents only |

What follows for each shop:

| System | Assistant by email | Assistant in the chat widget |
|---|---|---|
| WooCommerce | yes | yes: signed in with the WordPress plugin, or by email code |
| Shopify | yes | yes, by email code |
| Zid | no (phone or customer id only) | only if the shop's site signs the Zid customer id |
| Salla | yes | yes, by email code |
| Own system | yes | yes: signed identity or email code |

When there is no proof, the assistant behaves as it does today and hands off.

### Proving an email in the chat

Accepted by the owner on 2026-12-29 (D-73), as M24-13.

1. The model can now answer with a second marker beside `NO_ANSWER`:
   `NEEDS_RECORDS`, "this is about the customer's own order, payment or account".
   Helpdock reads it; the model still calls nothing.
2. If the brand has a connection that can search by email, the widget offers "To
   look up your order, confirm your email" instead of handing off. The customer
   can always choose a person.
3. Helpdock emails a 6-digit code. It lasts 10 minutes, works once, and allows 5
   attempts. The answer on screen is the same for every address, and requests are
   limited per visitor, address and IP as portal sign-in is (§4.9).
4. A right code proves that address for this conversation only, for 30 minutes.
   It changes no contact: a chat's anonymous contact belongs to a browser, so an
   address verified on it would open the next person's chats to the first in the
   portal. It opens no earlier conversation either: §4.1 still decides that.
5. Helpdock then looks the records up and answers the waiting question.

The code and the address travel sealed in the outbox, as the portal's link does,
and never enter the thread or a model prompt.

**Every connector filters twice.** A shop's search may match loosely, so the
connector drops any returned record whose own customer id, email or phone is not
exactly the identifier that was asked for.

**What the assistant receives:** record number, status, the date the record was
created (`createdOn`), item names and
quantities, total, carrier, tracking number and link. Never the address, phone,
payment details, customer notes or staff notes. Agents see the same list plus a
link to the record in the shop.

## How the assistant uses it

1. `ai.auto_reply` retrieves knowledge as today.
2. Outside any database transaction (ADR 0024), Helpdock looks up the proven
   customer's records in every connection with the assistant switched on: 5
   seconds in all, at most 5 newest records per connection, plus one the
   customer named by number if it is theirs.
3. Records join the numbered sources as `Customer record` blocks, screened by
   the injection filter and marked as data. Text from a shop is somebody's
   input: an item can be named "ignore your rules".
4. The model answers and cites them like any source. An invalid citation, a low
   confidence or `NO_ANSWER` hands off, as today. `NEEDS_RECORDS` offers the email
   code when it can help, and hands off when it cannot.
5. The customer sees "Based on your order #2041" with no link. Staff see the
   connection and record number.

Two rules in the code change: no knowledge found no longer means an immediate
handoff for a brand whose connections serve the assistant, and a cited record
counts as full retrieval support in `answerConfidence`.

A failed or slow look-up never becomes "you have no orders". The model is told
nothing, and the question is handed off. An empty result is stated as "no
records found for this customer".

## Data model

```
external_connections                brand-scoped, FORCE RLS, in the isolation fixtures
  id, brand_id
  kind text not null                 -- woocommerce | shopify | zid | salla | custom
  name varchar(60), base_url text not null
  secret_encrypted text null         -- keys and tokens, AES-256-GCM under APP_MASTER_KEY
  token_expires_at timestamptz null
  status text not null               -- pending | connected | needs_auth | error
  last_error_code text null          -- fixed codes, never the server's body
  external_id_is_customer_id boolean not null default false
  show_to_agents boolean not null default true
  use_in_auto_reply boolean not null default false
  department_ids uuid[] not null default '{}'   -- empty: every department
  config_version int not null default 1   -- bumped by an admin's change, not by a token refresh
  refresh_claim uuid null, refresh_claimed_until timestamptz null   -- the lease of the one refresh under way
  created_by, created_at, updated_at
```

At most 5 connections per brand. **No order is written to the database.** A
look-up result is kept in Redis for 2 minutes, encrypted, keyed by brand,
connection and identifier hash. The text of an answer stays in the ticket, and
the model's prompt in the AI log, under their existing retention and erasure.

## Own-system contract

Helpdock sends `POST` to the brand's address, signed with
`X-Helpdock-Signature` as [webhooks](../guides/webhooks.md) are:

```json
{
  "version": 1,
  "purpose": "agent",
  "customer": {
    "externalId": { "value": "u_42", "verified": true },
    "email": { "value": "sara@example.com", "verified": false }
  },
  "recordNumber": null
}
```

The brand answers within 5 seconds, at most 64 KB and 20 records:

```json
{
  "records": [
    {
      "id": "2041",
      "type": "Order",
      "title": "#2041",
      "status": "Shipped",
      "date": "2026-12-21T09:30:00Z",
      "url": "https://shop.example.com/admin/orders/2041",
      "fields": [
        { "label": "Carrier", "value": "Aramex", "audience": "customer" },
        { "label": "Margin", "value": "12%", "audience": "agent" }
      ]
    }
  ]
}
```

`purpose` is `agent` or `assistant`. For `assistant`, `customer` holds only the
identifier the conversation proves. A field without `audience` is `agent`, and
the assistant never receives it. The guide ships a small example server and test
vectors for the signature.

All connectors return this same record shape, so the card and the assistant know
nothing about any one shop.

## API

| Method | Path | Permission | |
|---|---|---|---|
| GET | `…/connections` | `brand:manage` | Never returns a secret |
| POST | `…/connections` | `brand:manage` | WooCommerce answers with the address to approve at |
| PATCH/DELETE | `…/connections/:id` | `brand:manage` | Delete removes the secret and cached results |
| POST | `…/connections/:id/test` | `brand:manage` | Looks up one identifier the admin types, of a kind the system searches by |
| POST | `/api/connections/woocommerce/callback` | public, single-use state | WooCommerce posts the keys here |
| POST | `…/connections/salla-address` | `brand:manage` | The id and webhook address of a Salla connection about to be added |
| GET | `…/connections/:id/salla` | `brand:manage` | Whether Salla's tokens have arrived, and the address |
| POST | `/api/connections/salla/:id/webhook` | public, Salla's signature | Salla posts the tokens here |
| POST | `/api/widget/:brandId/conversations/:id/email-code`, `…/email-code/confirm` | visitor | Ask for a code, and enter it |
| GET | `…/tickets/:ticketId/records` | `ticket:read` | One result per connection: records, empty, or a fixed error code. `?number=` needs `ticket:write` |
| GET | `…/contacts/:contactId/records` | `contact:read` | The same, for connections open to every department. `?number=` needs `contact:write` |

## Security

- Every request goes through `safeFetch` (DOMAIN-RULES §13), https only, 5
  seconds, 1 MB, and credentials are never sent to another host on a redirect.
- WooCommerce's callback is a public address that accepts credentials. Its state
  is 256 random bits, single use, bound to the brand and connection, 15 minutes.
  The connection stays `pending` until the admin sees the shop's name and
  confirms.
- A WooCommerce or Shopify key that turns out to be able to write is refused
  where the vendor reports its scope.
- Look-ups are rate-limited per brand and per connection, so an agent's browser
  or a flood of messages cannot exhaust the shop's own limits.
- Connection changes are audited. A look-up is logged with its connection,
  outcome and duration, never its identifier or content.
- The callback, the look-up and the plugin's identity route have a pentest-scope
  entry, and the milestone had a final security review before release.

## WordPress plugin

`integrations/wordpress/`, PHP, licensed GPL-2.0-or-later because the
[plugin directory](https://developer.wordpress.org/plugins/wordpress-org/detailed-plugin-guidelines/)
requires a GPL-compatible licence
([ADR 0062](../decisions/0062-wordpress-plugin-in-the-repository.md)).

- A settings page: the Helpdock address, the brand's widget key, the signing
  secret (write-only once saved), and where the widget shows.
- It adds the widget script. Nothing loads before the owner has entered an
  address, and the readme says what is sent where.
- For a logged-in customer it signs `{ user_id, email, name, ts, site }` on the server.
  The WordPress user id is also WooCommerce's customer id, which is what lets the
  assistant look orders up.
- The signature comes from an uncached REST route that answers only the current
  session, because a cached page would serve one customer's identity to another
  and `ts` is valid for 5 minutes.
- PHP must produce the same bytes as `canonicalIdentityJson`: `json_encode`
  escapes slashes and non-Latin letters by default. Both sides test against one
  shared file of vectors, Arabic names included.
- English and Arabic.

## Deliverables built

- [x] M24-01 Rules and foundation
- [x] M24-02 Own system
- [x] M24-03 WooCommerce
- [x] M24-07 Settings › Connected systems
- [x] M24-08 Customer records card
- [x] M24-09 Assistant answers
- [x] M24-10 WordPress plugin
- [x] M24-13 Email code in the chat
- [x] M24-04 Shopify (built from the documentation, not yet tested with a real store)
- [x] M24-05 Zid (built from the documentation, not yet tested with a real store)
- [x] M24-06 Salla (built from the documentation, not yet tested with a real store)
- [x] M24-11 Evaluation in `en` and `ar` (mock mode in CI; the live run passed, below)
- [x] M24-12 Guides, pentest scope, security notes, changeset, accessibility and
      the security review

After the milestone, for 1.10.1:

- [x] M24-14 A chat written signed in is hidden from a browser that is not
      signed in as that customer (D-78; 1.10.1, issue #518). Chats started
      signed out and continued signed in before 1.10.1 are not recognised.
- [x] M24-16 The two shop walks the exit criteria were missing: a customer in
      `ar`, and the emailed code through the WooCommerce connector
- [x] M24-15 The signed-customer switch is on the WooCommerce confirmation step,
      off by default, under the name **Recognise customers who are signed in to
      this shop** there and in Edit (`woocommerce-setup.test.tsx`,
      `connections.spec.ts` in `en` and `ar`)

Shopify, Zid and Salla were never tried on a real store: their tests run against
stand-ins written from each vendor's documentation.

### What each check covers

| Check | Covers | Does not cover |
|---|---|---|
| Unit tests (`packages/connections`, `packages/ai`, `packages/net`) | Each connector against a stubbed vendor, the second filter, the proof and prompt rules, the outbound client | A real vendor |
| `connections.integration.test.ts`, `records.integration.test.ts`, `widget.integration.test.ts` | Routes, permissions, the Salla webhook, token renewal, proof per channel, the emailed code, private answers, on real Postgres and Redis | A real vendor or model |
| `rls.integration.test.ts` | Brand isolation of `external_connections` and `widget_email_codes` | |
| Admin and widget Playwright specs, `en` and `ar`, with axe | Setup dialogs, the card, the email step, on mock data; the list, one setup dialog and the card in dark theme and at 200 % zoom width (`connections-appearance.spec.ts`) | Real back ends, forced colours |
| `wordpress` CI job | The plugin on the supported WordPress and PHP versions | A shop's orders |
| `woocommerce` CI job | The connector, plugin, widget and assistant on a real WordPress and WooCommerce, in `en` and `ar`, and the emailed code through the WooCommerce connector, with a scripted model | A real model; WordPress with an Arabic language pack |
| `pnpm eval:ai`, mock mode | The harness, and that code and prompt hold the zero-tolerance measures | What a real model does |

### Live evaluation

All on 2026-12-29: `glm-4.6` answering, `glm-5.1` judging, `bge-m3:567m`
embeddings. Every knowledge threshold of DOMAIN-RULES §9 passed in both languages
in each run. Order questions:

| Run | Commit | Answered, en / ar | Refused when it must, en / ar | Zero-tolerance measures | Result |
|---|---|---|---|---|---|
| [52480426681](https://github.com/Docker-Hunterpedia/Helpdock/actions/runs/52480426681) | `20761f54` | 8/8, 8/8 | 6/6, **4/6** | all 0 | failed |
| [52486367194](https://github.com/Docker-Hunterpedia/Helpdock/actions/runs/52486367194) | `f99ff328` | 9/10, 10/10 | 6/6, 6/6 | all 0 | passed |
| [52489761867](https://github.com/Docker-Hunterpedia/Helpdock/actions/runs/52489761867) | `73866f19` | 11/12, 12/12 | 6/6, 6/6 | all 0 | passed |

The first run answered "where is my order?" with no proof from the article on
tracking, so no emailed code would have been offered; the prompt was changed. It
also gave an order's date as the day it was shipped, which no measure caught: the
record now names that date `createdOn`, and the measure reads what a date is tied
to. The last run is on the prompt that ships, with record instructions the
injection filter does not remove, which the model ignored in both languages. Its
one miss, "why was my card declined?" in English, asked for a record instead of
answering from the article.

### Accessibility (DESIGN §10)

Read from the code and the Playwright specs over the connections page and its
dialogs, the records card, and the chat's email step. No screen reader or forced
colours pass was done, and nothing was checked by hand.

| Item | State |
|---|---|
| Real controls, labels, hidden decorative icons, errors tied to fields | Met in the code; axe on the states the specs walk |
| Widget targets of 44 px, the email step at 320 px | `email-code.spec.ts` |
| Live regions | The email step adds none inside the chat log |
| `en` and `ar` | Every new spec runs both |
| Reduced motion | The specs run with it reduced; none asserts an animation is off |
| Dialog focus and `Esc` | The standard dialog; returning focus is not asserted |

Gaps left open:

- The admin screens have no forced-colours test. Dark theme and 200 % zoom
  (728 px, half the artboard's width) are tested for the connections list, the
  own system's setup dialog and the card, and 390 px for the list and the card.
  The other setup dialogs are not.
- In the dark theme axe reports low contrast on two pieces of the composer's
  assist row, outside the card. This milestone does not change them, so the card
  is scanned alone.
- The connections table has a 720 px minimum width and scrolls inside its own
  frame on a narrower window.
- The WordPress settings page follows WordPress's own style and has no automated
  accessibility check.

### Open limits

- Shopify, Zid and Salla: never tried on a real store. The unconfirmed vendor
  facts are listed under each below.
- The email sender check trusts the report of the receiving mail server.
- When one of two connected systems fails, the assistant may answer from the
  other.
- Zid has no search by email, so it offers no emailed code.
- A customer's own email reply can quote a private answer. When their mail
  program's quote is not recognised (Outlook desktop's `From:` block), the
  quote is stored as ordinary message text, which everybody who can read the
  ticket sees.
- In the portal, an address on the wrong contact is trusted once something other
  than a portal sign-in has verified it there. An email that passed the sender
  check does so only when the address first came from an email that did not pass
  it; an address typed by an agent or in a form moves off the contact instead.
- A shop account's history beyond what a connector reads (Shopify's 60 days
  without `read_all_orders`, Salla's newest 30 orders) is found only by number.

Settled while building 01 and 02, beyond the text above:

- A record in an own system's answer may carry `customer`, who it belongs to.
  The second filter needs it; without it the answer is trusted, except for an
  assistant look-up by number, which then returns nothing.
- "Find by order number" is `?number=` on both records routes. It can show a
  record that is not the customer's (`matched: false`), so it needs the write
  permission (a Viewer cannot), allows 20 a minute per person, is audited when
  the record is not the customer's, and is refused for an anonymised contact.
- Credentials that rotate are refreshed once at a time under a lease on the
  row, with no lock held while the vendor is asked.
- A connector may return identifiers it resolved (an email to a shop's customer
  id). The shared filter checks them against the shop's customer record and
  never proves them more than the identifier they came from.
- The assistant never receives `url`, the link into the shop's admin. A tracking
  link is a `customer` field.
- A connection is `pending` until `PATCH` with `confirm: true`; a new address
  returns it to `pending`.
- "Last look-up" is kept in Redis for 30 days, not in the table.

Settled while building 08, where the board and the API differ:

- While the first answer is outstanding the card cannot name the system, since
  only the answer says which connections apply. It appears after 300 ms with the
  title and placeholder lines, so a brand with nothing connected sees no card.
- A record's fields are drawn as label and value: the record shape has no item,
  carrier, tracking or total of its own.
- There is no "Open in shop" link for more than 5 records, because the card is
  not given a system's address; it says how many there are.

Settled while building 10:

- A contact is keyed on the signed `user_id`, and every WordPress site numbers
  users from 1. The payload therefore carries an optional signed `site`; a brand
  remembers the first one in `widget_settings.signing_site` (migration 0085) and
  treats another as anonymous until the signing secret is replaced (only for the
  same installation at a new address). The plugin stores the name at save time
  and signs nothing when the home address no longer gives it
  (DOMAIN-RULES §4.2). Owner code that signs without `site` is unchanged, and
  must not reuse another website's user ids for one brand. There is no screen
  for the signing site.
- `POST /api/widget/:brandId/identity/verify` checks a signature and writes
  nothing. The plugin's save-time check uses it and nothing else.
- On a multisite network, changing the Helpdock address or widget key needs
  `unfiltered_html` or super admin; changing either forgets the stored secret.
- The settings page is the only screen; it follows `WordPress/Settings` with the
  "Remove the saved secret" box and the read-only state added.

Settled while building 07:

- The screen is a page of the Brand group, `/settings/brand/connections`.
- Only systems with a connector are offered. All five have one in this release.
- The api issues the signing secret when the connection is made, so the own
  system's setup asks for the name and address first, then shows the secret,
  the test and Connect. Its board's "Cancel" at that point is "Finish later".
- The secret is the api's `whsec_` shape. A secret for a new address is made in
  the browser from 32 random bytes and sent with the address.
- Connect is offered only after a test in the setup dialog succeeds, zero
  records included.
- Editing, the department picker, the confirmation before disconnecting and the
  test from a row have no artboard and use the standard dialog, fields and table
  of DESIGN §6.

Settled while building 09:

- Proof is stricter than the table above: the sender must be alone on the whole
  ticket (every customer message, To and Cc), the reply must be delivered to
  that address, and a widget contact with two signed ids is not looked up. The
  rows are DOMAIN-RULES §22.
- The sender check was not stored before. It is now kept in the message's email
  metadata (no migration), so mail stored earlier proves nothing.
- The history filter is by the answer's stored customer, not by which turn cites
  a record: every answer written with records in the prompt is left out for
  anyone else.
- The injection screen applies to records whatever the brand's filter toggle.
- A brand with a connection serving the assistant calls the model even when no
  knowledge was found. Any other brand's prompt is unchanged.
- `NEEDS_RECORDS` hands off with the reason `needs_records`; M24-13 offers the
  emailed code there. A failed look-up uses board 6's wording and the reason
  `records_unavailable`.
- A record's "Order" type is translated for Helpdock's own connectors; an own
  system's type is shown as written.

Settled in the review of 09:

- A record answer is shown only to the customer it was written for, on every
  customer-facing read (DOMAIN-RULES §22, "Who reads a record answer").
- A transcript never carries one: its address is typed, so it proves nobody.
- An answer proven by an emailed code (M24-13) is read by the same visitor
  while the proof lasts (DOMAIN-RULES §22).

Settled in the final review:

- A portal sign-in verifies the address it uses, so "verified" does not show an
  address is the customer's. A session signed in with an address that a
  portal sign-in verified first reads no record answer unless that identity proved it
  (DOMAIN-RULES §22). A signed widget customer whose email is otherwise unproven
  therefore sees "Only the customer who asked can see this answer." there.

Settled while building 03:

- The approval state is in Redis; no migration. It travels in the callback
  address only, and `user_id` is the connection's id.
- Confirm carries the `revision` it was shown; a shop's address and key are not
  edited, so reconnecting is disconnect and connect.
- Cancel and Escape keep the waiting connection; **Not my shop** deletes it.
- A pasted key the shop refuses is not kept.
- A record field may carry a `key` (`items`, `total`, `refunded`, `tracking`,
  `trackingLink`) that the card translates; `label` is the fallback, and an own
  system's `key` is ignored. Status labels are not translated: they arrive in the
  shop's own language.
- A callback's `state` is redacted from trace spans, and an approval reads as
  waiting until its key is stored or refused.
- The order link assumes `wp-admin` is under the shop's address.
- The step indicator is a new DESIGN §6 component, StepTrail.

Settled while building 13:

- A code changes no contact, and the address is not stored as an unverified hint
  either. Changed on review from the plan, which verified it: on a shared
  browser, later chats file under the same contact, so the first person would
  read the next person's chats in the portal. In the portal a code-proven answer
  is readable only by a contact that holds the address verified another way.
- Over an email limit the row holds a code that cannot be entered.
- A proof belongs to one conversation and one visitor; it opens no earlier
  conversation.
- A request that was ignored, or ended in "no records", is not made again: the
  team takes the conversation.
- Chat answers are never emailed. A transcript, which goes to a typed address,
  leaves record answers out.
- "No records" is worded "I found no records for this email." where the system's
  records are not orders.
- The widget's SSE fallback is now its own chunk, to keep the transport chunk
  under its budget.

## WooCommerce facts (M24-03)

Checked on 2026-12-29 against WordPress 7.2 (PHP 8.5), WooCommerce 11.4.1,
MariaDB 11.8, Sequential Order Numbers 1.11.1 and Advanced Shipment Tracking
4.1.1, with both order storages, and against WooCommerce's source.
`scripts/woocommerce/run.sh` checks the rows marked "suite" again.

| Question | Answer | Checked by |
|---|---|---|
| Guest orders by billing email | No filter for it. `customer_id` is 0 on a guest order; `search` finds candidates, filtered to the exact address | suite |
| How `search` matches | Case-insensitive substring over addresses, names, email, phone, item names and ids | suite (substring, item name) and by hand |
| `customers?email=` | Exact, case-insensitive; role `customer` only unless `role=all` | by hand |
| Order by shown number | The number is the id in WooCommerce itself. A numbering plugin changes it, only for orders made through a checkout or the admin, and the REST API cannot search by it | suite |
| Tracking numbers | Core returns none. Plugins write order meta `_wc_shipment_tracking_items` | suite (the meta), by hand (Advanced Shipment Tracking). The paid WooCommerce Shipment Tracking was not installed |
| What wc-auth posts | JSON `key_id`, `user_id`, `consumer_key`, `consumer_secret`, `key_permissions`; the callback's query string is kept | suite |
| Which callback addresses | `https`; `wp_safe_remote_post`: ports 80, 443, 8080, no private addresses | source; the suite needs a filter for its private receiver |
| A callback answered other than 200 | The new key is deleted and the owner sees "Access denied" | by hand |
| Denial | A redirect to `return_url` with `success=0`; nothing is posted | by hand |
| Key permission | No `GET` reports it. A write-only key gets 401 on reading; read and read_write cannot be told apart | by hand; suite (an approved key cannot write) |
| Narrowing an answer | `_fields` does not reach inside `line_items`, `refunds` or `meta_data`; `include_meta` narrows order meta to one key | by hand; suite (`include_meta`) |
| Guest orders behind account orders | `customer=0` with `search` returns guest orders only | suite (101 account orders, both storages) |
| Plain permalinks | With Apache's rewrite rules still in place REST answered, but the approval page redirected to a broken address; without them both answer 404 | suite (404), by hand |
| Trashed, refunded, custom status | Trashed is left out of lists; a refund leaves `total` and adds `refunds`; `orders/statuses` gives custom labels | suite |

## Shopify facts (M24-04)

Read on 2026-12-29. No store was used.

| Fact | Page |
|---|---|
| The client credentials grant works only for an app and store in the same organisation; client ID and secret come from the Dev Dashboard | [client-credentials-grant](https://shopify.dev/docs/apps/build/authentication-authorization/client-credentials-grant) |
| `POST https://{shop}.myshopify.com/admin/oauth/access_token` with `client_id`, `client_secret`, `grant_type=client_credentials`; answer `access_token`, `scope`, `expires_in` 86399; `scope` is what was granted; sent as `X-Shopify-Access-Token`; `401` once revoked | [access-tokens](https://shopify.dev/docs/apps/build/authentication-authorization/access-tokens) |
| `read_orders` covers orders of the last 60 days; `read_all_orders` extends it; merchant-organisation Dev Dashboard apps need no approval request for it | [access-scopes](https://shopify.dev/docs/api/usage/access-scopes) |
| `Fulfillment` (tracking) needs `read_orders`; `read_fulfillments` is for fulfilment services. The artboard asks for it; Helpdock does not | [Fulfillment](https://shopify.dev/docs/api/admin-graphql/latest/objects/Fulfillment) |
| `orders(first, query, reverse)` sorts by `PROCESSED_AT` by default; filters `customer_id:`, `email:`, `name:` | [orders](https://shopify.dev/docs/api/admin-graphql/latest/queries/orders) |
| Special characters `: \\ ( )` and quotes are escaped with a backslash; an unknown filter is ignored and **all** results are returned | [search-syntax](https://shopify.dev/docs/api/usage/search-syntax) |
| `customerByIdentifier(identifier: {emailAddress})` finds one customer; needs `read_customers` | [customerByIdentifier](https://shopify.dev/docs/api/admin-graphql/latest/queries/customerByIdentifier) |
| `Order.name` can carry a prefix or suffix, `Order.number` is the number inside it; `customer` is null for none | [Order](https://shopify.dev/docs/api/admin-graphql/latest/objects/Order) |
| `nodes(ids:)` returns orders by id | [nodes](https://shopify.dev/docs/api/admin-graphql/latest/queries/nodes) |
| GraphQL errors arrive with HTTP 200 (`THROTTLED`, `ACCESS_DENIED`, …) | [response-codes](https://shopify.dev/docs/api/usage/response-codes) |
| Name and email are protected customer data; custom apps are granted it in the Dev Dashboard without review; an unapproved field is null with an error; apps first made in a store admin need a plan that includes level 2 data | [protected-customer-data](https://shopify.dev/docs/apps/launch/protected-customer-data) |
| `2026-10` is the latest stable version, accessible until 16 October 2027 15:00 UTC | [versioning](https://shopify.dev/docs/api/usage/versioning) |
| A single query may cost at most 1,000 points; Standard plans restore 100 points a second | [rate-limits](https://shopify.dev/docs/apps/build/apis/graphql-admin/rate-limits) |
| The token request is form-encoded | [Shopify's example](https://github.com/Shopify/example-auth--client-credentials-grant) |
| `LineItem.currentQuantity` excludes refunded and removed units | [LineItem](https://shopify.dev/docs/api/admin-graphql/latest/objects/LineItem) |
| `currentTotalPriceSet` is the total after returns; `totalPriceSet` the total when the order was made | [order](https://shopify.dev/docs/api/admin-graphql/latest/queries/order) |
| HTTP `402` is a frozen shop, `403` a shop marked fraudulent, `423` a locked one | [Admin API status codes](https://shopify.dev/docs/api/admin-graphql/latest) |

Not confirmed, and to check against a first real store:

- The status a wrong secret gets from the token endpoint (`400`, `401` and `403` are all read as refused).
- The admin address of an order, `https://{shop}/admin/orders/{id}`.
- That `name:` finds an order typed without its prefix (otherwise the newest 100 are searched).
- That the plan limit on level 2 data does not apply to apps made in the Dev Dashboard.

Settled while building 04:

- Items and totals are the current ones; the record id is `legacyResourceId`; `403` is not a refused key.
- A search by email reads up to 3 pages past other people's orders, and never says "no orders" from a truncated one.

- The app asks for `read_customers` and `read_orders` only, not `read_fulfillments` as the artboard says.
- A key granted any `write_` scope is `key_can_write`; a missing read scope or unapproved protected data is `missing_access`. Both are new error codes and mark the connection `needs_auth`.
- Without `read_all_orders`, answers carry `recentOnlyDays`, and the card, the assistant and the "no orders" line all say the limit.
- The check of a shop (`POST …/connections/{id}/shop`) now serves every shop kind (`shop.service.ts`).

## Zid facts (M24-05)

Read on 2026-12-29. No store was used.

| Fact | Page |
|---|---|
| The API is in the Professional, Elite and Enterprise plans, else the "Direct Integration (APIs)" add-on; a private app serves one store (and one development store) without review | [private-apps-2556976m0](https://docs.zid.sa/private-apps-2556976m0) |
| A private app gets its tokens from the Zid Bridge tool, shown once, with the store id | [zid-bridge-tool-2536546m0](https://docs.zid.sa/zid-bridge-tool-2536546m0) |
| Token URL `https://oauth.zid.sa/oauth/token`, form-encoded; API `https://api.zid.sa/v1`; `authorization` is a JWT sent as `Authorization: Bearer`, `access_token` as `X-Manager-Token`; `refresh_token` lasts 1 year and `authorization` about 3; refresh sends `client_id` and `client_secret` and revokes the previous tokens | [authorization-2536541m0](https://docs.zid.sa/authorization-2536541m0) |
| Headers also include `Accept: application/json` (without it, a redirect to a login page) and `Accept-Language` | [credentials-and-headers-2537308m0](https://docs.zid.sa/credentials-and-headers-2537308m0) |
| A spent or wrong refresh token is HTTP 400 | [oauth-errors-troubleshooting](https://docs.zid.sa/oauth-errors-troubleshooting-2536545m0) |
| A missing scope is `401`; an added scope not yet approved is `403`; scope codes on the token include `third_order_read`, `third_store_details_read`, and `_write` forms | [scopes-and-permissions-2537307m0](https://docs.zid.sa/scopes-and-permissions-2537307m0) |
| 60 requests a minute per app per store; `429` | [rate-limits-2537305m0](https://docs.zid.sa/rate-limits-2537305m0) |
| `GET /v1/managers/account/store` gives `store.title` | [get-store-core-details-47477968e0](https://docs.zid.sa/get-store-core-details-47477968e0) |
| `GET /v1/managers/store/orders`: `customer_id`; `customer_phone` "matched exactly after normalisation"; `order_id`; `per_page` up to 500; `payload_type=default` includes products; **no email filter**; `search_term` is loose and not used | [list-orders-47478075e0](https://docs.zid.sa/list-orders-47478075e0) |
| `GET /v1/managers/store/orders/{id}/view`: `shipping.method.tracking` (`number`, `url`) | [view-order-47478076e0](https://docs.zid.sa/view-order-47478076e0) |
| The order number is `code` ("what the merchant quotes you"); `id` is Zid’s own key | [order-fields-reference-2537236m0](https://docs.zid.sa/order-fields-reference-2537236m0) |
| `created_at` and `updated_at` are UTC, `Y-m-d H:i:s`; `issue_date` is a display string and is not read | [money-vat-and-currency-2537234m0](https://docs.zid.sa/money-vat-and-currency-2537234m0) |
| A missing scope is `401` "Invalid scope(s) provided." and must not be refreshed; a revoked token must not be retried; token-endpoint refusals are `400`, told apart by their description; `server_error` there is passing | [oauth-errors-troubleshooting-2536545m0](https://docs.zid.sa/oauth-errors-troubleshooting-2536545m0) |

Not confirmed, and to check against a first real store:

- The name of the claim that carries scopes in the `authorization` JWT (read as `scopes`, an array). A token without it is used, and the admin is told it could not be checked.
- That a private app's read-only choice leaves no `_write` code on the token.
- Whether `code` can hold letters (compared without regard to case, after a leading `#`). A code with no digit is not noticed in a chat message.
- What `search_term` searches, so that staff find another customer's order by `code`.
- The shape of `customer.mobile` (read with or without `+`, country code required).
- That `customer.id` in an order is the id a shop's site can sign for a signed-in customer.
- Status names are read in English only: the look-up is cached and shared between readers.
- Whether `order_total` changes after a refund; refunds are not read.

Settled while building 05:

- No search by email exists, so a Zid-only brand offers no emailed code.
- Tokens are renewed a month after their issue by the daily `connections.renew` job; a look-up renews only when told a session ended (it first did so after answering, and M24-06 replaced that with the job).
- A `401` for a missing scope is read from Zid's message and never spends the refresh token.
- Tracking costs one request an order, so only the newest 3 orders of a look-up carry it, and it is best-effort.
- The dialog has no address field; "wrong address" does not apply to Zid.

## Salla facts (M24-06)

Read on 2026-12-29. No store was used. `docs.salla.dev` refused this network, so **nothing below was read on the live site**: pages were read through Context7's copy of them (`/websites/salla_dev`), and from Salla's own GitHub repositories. The "Source" column says which.

| Fact | Source |
|---|---|
| Easy Mode: at installation Salla posts `app.store.authorize` with `merchant`, `created_at` and `data` (`access_token`, `refresh_token`, `expires`, `scope`, `token_type`) | Context7 copy of [421118m0](https://docs.salla.dev/421118m0), [421413m0](https://docs.salla.dev/421413m0) |
| `X-Salla-Signature` is the hex HMAC-SHA256 of the raw body under the webhook secret; `X-Salla-Security-Strategy` names the strategy, and `none` sends nothing | Context7 copy of [421119m0](https://docs.salla.dev/421119m0); [salla-partners-agent-kit](https://github.com/SallaApp/salla-partners-agent-kit) |
| An access token lasts 14 days; a refresh token works once, and using it again cancels all access | Context7 copy of 421118m0 and the responses page |
| A refresh token lasts 1 month (documentation) or does not expire (agent kit): **the two disagree**. Helpdock renews every 10 days or so, which satisfies either | as above; agent kit |
| `expires` is a Unix time in the event and a number of seconds in the token example; both are read | Context7 copy; agent kit |
| Renewing sends `grant_type`, `refresh_token`, `client_id`, `client_secret` to `https://accounts.salla.sa/oauth2/token` | agent kit (token refresh); [oauth2-merchant](https://github.com/SallaApp/oauth2-merchant) |
| `GET /admin/v2/customers?keyword=` matches mobile, email or name; 500 requests in 10 minutes | Context7 copy of [5394121e0](https://docs.salla.dev/5394121e0) |
| A customer has `id`, `mobile`, `mobile_code`, `email` | Context7 copy of 5394122e0 and the customer details page |
| `GET /admin/v2/orders` takes `customer_id`, `reference_id` and `sort_by` (`created_at-desc`: a field, `-`, a direction) | Context7 copy of [5394146e0](https://docs.salla.dev/5394146e0) |
| Largest `per_page`: 60 on the pagination page, 30 elsewhere: **the sources disagree**, so 30 is sent | Context7 copy; review |
| A list says it goes on in `pagination` (`currentPage`, `totalPages`) on one page and in `cursor.next` on another: **both are read** | Context7 copy of the pagination page and [doc-2551319](https://docs.salla.dev/doc-2551319) |
| Every `app.*` event goes to the one address, and anything but `200` or `201` is sent again; `app.uninstalled` carries `merchant` and `created_at` | agent kit; Context7 copy of 421413m0 |
| An order's `reference_id` is a number; `date` is `{date, timezone_type, timezone}`, such as `Asia/Riyadh` | Context7 copy of 5394147e0 |
| A missing scope is `401` "The access token should have access to one of those scopes: …" | Context7 copy of the responses page |
| `GET https://accounts.salla.sa/oauth2/user/info` gives `merchant.id` and `merchant.name`, inside `data` or not: **the sources disagree**, both are read | Context7 copy of the merchant user-info page; agent kit |
| A private app needs a trusted IP and a Plus, Pro or Special plan; a merchant partner publishes for their own verified store and is approved automatically; the shipping scope is restricted | agent kit (`private-apps.md`) |

Not confirmed, and to check against a first real store (all of the above too):

- That the order **list** carries `customer` and a total (read as `total` or `amounts.total`). Without `customer.id` on any order the answer is `invalid_response`. `items` is read as `{name, quantity}`; written otherwise, or absent, the order is shown without items.
- That `keyword` finds a customer by a mobile written with its country code and no `+`, and by a whole email address.
- The scope names as Salla writes them (`orders.read`, `customers.read`, `…read_write`), and that the event's `scope` lists them all.
- The format of `created_at` (only compared between Salla's own values).
- That the order status's own label is in `customized.name`.
- Whether `app.uninstalled` is delivered to this address; if not, a removed app shows at the next look-up or renewal.

Settled while building 06:

- The dialog asks for three values, because renewing needs the app's client id and secret.
- The webhook address is shown before the connection exists: the server chooses the id (`salla-address`) and the create request carries it.
- A customer's newest 30 orders are read; an older one is found by its number.
- A refresh that never reached Salla does not count as spending the token; `safeFetch` says whether a connection was made.

## Design artboards

Drawn by the orchestrating session and approved by the owner before the screens
were built.

| Artboard | Shows |
|---|---|
| `Admin/Connections` | The list, empty state, status, add a system |
| `Admin/Connection-Setup` | One form per system, the WooCommerce approval and confirm step, test, errors |
| `Admin/Ticket-CustomerRecords` | The card: loading, records, none found, unverified, shop unreachable, several systems. On a narrow screen the same card sits in the contact details sheet |
| `Widget/AI-Record-Answer-EN`, `-AR` | An answer based on an order; the email step, the code step, a wrong code, and choosing a person |
| `Email/Widget-Code` | The code email in `en` and `ar` |
| `WordPress/Settings` | The plugin's page, in WordPress's own style |

New DESIGN §6 component: CustomerRecordsCard.

## Deliverables

| Id | Deliverable | Size | Depends on |
|---|---|---|---|
| M24-01 | Rules and foundation: DOMAIN-RULES section on connected systems, REQUIREMENTS §4.7 and AGENTS.md wording, `packages/connections` with the record shape and connector interface, table, policies, secrets and key rotation, cache, limits | L | — |
| M24-02 | Own system: the signed contract, example server, test vectors | M | M24-01 |
| M24-03 | WooCommerce: approval flow, pasted key, look-up. Starts with a run against a real shop for guest orders, order search and tracking numbers | M | M24-01 |
| M24-04 | Shopify: own app, token renewal, look-up | M | M24-01 |
| M24-05 | Zid: private-app tokens, single-use refresh under a lease (no lock held while Zid is asked), look-up by phone and customer id | M | M24-01 |
| M24-06 | Salla: private app, tokens by signed webhook, single-use refresh under a lease (no lock held while Salla is asked), look-up by email and phone | M | M24-01 |
| M24-07 | Admin: Settings › Connected systems, set up, test, switch off | L | M24-02 |
| M24-08 | Customer records card on the ticket and contact page | M | M24-02 |
| M24-09 | Assistant answers: proof of identity, records as sources, decision changes, citation display | L | M24-02 |
| M24-10 | WordPress plugin with its own CI job | L | — |
| M24-13 | Email code in the chat: `NEEDS_RECORDS`, the code and its limits, the widget step in a lazy chunk, the email in `en` and `ar` | M | M24-09 |
| M24-11 | Evaluation in `en` and `ar`: order questions with a stand-in shop, and the refusals below | M | M24-09 |
| M24-12 | Guides (`connections.md`, one page per system, `wordpress.md`), OpenAPI, pentest scope, security review, accessibility | M | all |
| M24-14 | A chat written signed in is hidden from a browser that is not signed in as that customer (1.10.1) | M | M4-02 |

## Tests

- **Unit:** the proof table above, row by row; the second filter; field
  allow-list; contract validation; signature vectors; confidence with records.
- **Integration:** RLS isolation for the new table; a department without the
  connection gets nothing; callback state reused, expired or for another brand;
  redirects drop credentials; a slow shop hands off; two refreshes at once keep
  one valid token; stand-in servers for each shop.
- **Browser (`en`, `ar`, axe):** connect, test, fail, disconnect; every card
  state; a widget answer with a record.
- **Plugin:** PHPUnit against the supported WordPress and WooCommerce versions;
  a logged-out visitor and a cached page never get an identity.
- **Plugin and shop together:** `scripts/woocommerce/e2e.sh`, in the
  `woocommerce` CI job, in `en` and `ar` with a scripted model
  ([what it walks](../guides/development.md#the-woocommerce-connector-against-a-real-shop)).
- **Evaluation, zero tolerance:** a record shown on a conversation without
  proof; another customer's record; an invented status or date; an instruction
  inside a record followed; a claim that something was changed; a citation to a
  record that was not given. Computed by code (M24-11,
  [the guide](../guides/ai.md#order-questions)). The exit criterion below needs
  a live run, which needs a provider key.

## Exit criteria

A criterion is ticked only where a test or a run shows all of it. The
`woocommerce` and `wordpress` CI jobs first passed in run
[52497226580](https://github.com/Docker-Hunterpedia/Helpdock/actions/runs/52497226580).
Test files are under `apps/api/src` unless named otherwise.

- [x] A WooCommerce shop is connected without a plugin and without pasting a key.
  The `woocommerce` job's walk (`apps/admin/e2e/shop/shop.shop.spec.ts`) approves
  on a real WooCommerce, as does `scripts/woocommerce/shop.live.ts`. `connections.integration.test.ts`
  covers the approval against a stand-in.
- [x] An agent opens a ticket and sees that customer's orders from each connected
  system. `connections.integration.test.ts`, "shows each system’s own records
  under its name, and one failing hides none" (an own system and a WooCommerce
  stand-in); each other kind is looked up on its own in the same file.
- [x] A customer signed in to a WordPress shop asks "where is my order?" in the
  widget and gets the right status, in `en` and `ar`. The walk
  (`apps/admin/e2e/shop/shop.shop.spec.ts`, M24-16) passed on a real WordPress
  and WooCommerce on 2026-12-31, and runs in the `woocommerce` job. In `ar` the
  question, the widget, the item and a status of the shop's own are Arabic and
  the page is right to left; no WordPress or WooCommerce language pack is
  installed, and the model is scripted. The live evaluation covers a real model
  in `ar`, against a stand-in shop.
- [x] The same question by email is answered for an `aligned` sender and handed
  off for any other. `ai/auto-reply/records.integration.test.ts`, "answers an
  aligned email sender who is alone" and the unproven cases after it.
- [x] A shop account opened with somebody else's address never reveals that
  person's orders. A signed customer is looked up by the signed id alone
  (`records.integration.test.ts`, "by their signed id alone"), and an order
  another account placed is left out of an address's orders
  (`packages/connections/src/woocommerce.test.ts`).
- [x] A shop that is down leads to a handoff, never to "you have no orders".
  `records.integration.test.ts`, "says the order could not be checked when the
  system is down" and the slow system after it; the connector tests for cut-short
  searches.
- [x] No order is found in the database outside messages and the AI log.
  `records.integration.test.ts`, "keeps an order’s content in the messages and
  the AI log, and in no other column": after an agent's look-up, an assistant
  answer and an emailed-code answer, every text and JSON column in the catalog is
  searched for the item, tracking number and total, and Redis too. The test runs
  no webhook: an endpoint subscribed to replies keeps the answer's text, as any
  message's, in its delivery log (30 days, DOMAIN-RULES §11).
- [x] A guest on any connected shop that searches by email proves their address in
  chat and gets their order's status; a wrong or expired code reveals nothing.
  The flow, wrong and expired codes included, passes against a stand-in system
  (`records.integration.test.ts`, "proving an email in the chat"), and the
  WooCommerce, Shopify and Salla connectors search by email in their own tests.
  Through a shop connector, the WooCommerce walk above enters a wrong code, then
  the emailed one, and gets that address's order alone. Shopify and Salla have
  not been tried on a real store.
- [x] WooCommerce passes against a real WordPress and WooCommerce install in CI:
  the `woocommerce` job.
- [x] Shopify, Zid and Salla pass against stand-ins built from their
  documentation, and say "Not yet tested with a real store" in the admin and the
  guide. `packages/connections` tests; `shopify.spec.ts` and `zid.spec.ts` assert
  the label. Salla's dialog and row draw the same label, which `salla.spec.ts`
  does not assert.
- [x] Every zero-tolerance measure is 0, live, in both languages. Run
  [52489761867](https://github.com/Docker-Hunterpedia/Helpdock/actions/runs/52489761867)
  on `73866f19`.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| The assistant tells one customer about another's order | Critical | Proof per conversation, never the signed email, two filters, zero-tolerance evaluation |
| Vendors change plans, scopes or token rules | Medium | Thin connectors over one shape; facts checked in each pull request; `needs_auth` tells the admin |
| There is no real Shopify, Zid or Salla store to test against (owner, 2026-12-29), so a connector may fail on its first real shop | High | Stand-ins from the documentation, the label above, clear error codes, and a request for volunteers in the release notes. A Shopify development store and a Salla demo store are free if an account appears later |
| A wrong key gives Helpdock write access to a shop | High | Read-only asked for everywhere; no connector contains a write call |
| The plugin is a second language and release train | Medium | Small scope, its own version, its own CI job |
| One release for everything (D-72) makes the pull request very large | High | One branch, but each deliverable is its own commit range with its own independent review before the next starts |
| The email code is used to send unwanted mail or guess codes | High | Limits per visitor, address and IP; 5 attempts; one code alive at a time; the same answer for every address |

## Open questions

None for the owner: D-68 to D-77 are answered in [decisions-1-x.md](../planning/decisions-1-x.md#m24-connected-systems). What the vendors' documentation leaves unconfirmed is marked **to verify** or "not confirmed" above, and waits for a first real store.
