# Connected systems

Helpdock can look up a customer's orders, bookings or subscriptions in a
brand's own system and show them to agents beside the ticket. It only reads; it
changes nothing in the connected system, and it stores no record.

This release has **your own system** and **[WooCommerce](#woocommerce)**, the
settings screen, the customer records card and
[assistant answers](#what-the-assistant-answers). The code emailed to a chat
visitor and the Shopify, Zid and Salla connectors come later in
[M24](../in-development/M24-connected-systems.md).
The rules are in [DOMAIN-RULES §22](../planning/DOMAIN-RULES.md#22-connected-systems).

## Setting up your own system

A brand's Admin (`brand:manage`) opens **Settings › Brand › Connected systems**.
A brand can connect up to 5 systems. For a shop, see
[WooCommerce](#woocommerce).

1. **Connect a system**, then **Your own system**. Give it a name and the
   `https` address Helpdock calls.
2. **Continue** adds it and shows the **signing secret once**. Copy it and give
   it to your developer.
3. Under **Try it**, look a customer up by email, phone or customer id. The
   answer says how many records came back, or what went wrong.
4. **Connect**, which is offered once a test here has succeeded (finding no
   records counts). Nothing is looked up before this. **Finish later** keeps the
   system as **Not connected yet**; its row menu has **Set up**.

A new system is open to every department; narrow it under **Edit**.

The list shows who sees each system, whether the assistant may use it, its
status and its last look-up. **Needs attention** says why the last look-up
failed. The row menu also has **Test**, **Edit** and **Disconnect**, which
deletes the stored secret. A shop's address and key cannot be edited.

| Setting (**Edit**) | Default | Meaning |
|---|---|---|
| Show records to agents (`showToAgents`) | On | Agents see the records |
| Let the assistant use records (`useInAutoReply`) | Off | [Auto-reply](#what-the-assistant-answers) may answer a proven customer from their records |
| The signed customer id is this system's customer id (`externalIdIsCustomerId`) | Off | The `user_id` your site signs is your system's customer id, so send it |
| Departments whose tickets use it (`departmentIds`) | Every department | The contact page uses only systems open to every department |

The address may not have a query string or a fragment; authenticate requests by
their signature. **A new address takes a new signing secret**, which Edit makes
and shows once; the system then waits to be connected again. If you lose the
secret, use **Make a new signing secret**: it takes effect when you save, and
look-ups fail until your developer installs it.
Deleting a department a system lists narrows it; it never opens it to the rest.
If every listed department is gone, Edit asks you to choose again.

### With the API

For your own system:

| Step | Request |
|---|---|
| 1. Add it. The answer holds the signing secret, once | `POST /api/brands/{brandId}/connections` with `{"kind":"custom","name":"Booking system","baseUrl":"https://api.example.com/helpdock"}` |
| 2. Try a customer | `POST …/connections/{id}/test` with `{"kind":"email","value":"sara@example.com"}` (`kind`: `email`, `phone` or `externalId`) |
| 3. Switch it on | `PATCH …/connections/{id}` with `{"confirm":true}` |

A new `baseUrl` needs `secret` (at least 32 characters) in the same `PATCH`.

## WooCommerce

No plugin is needed. Helpdock reads orders and customers through WooCommerce's
REST API with a key that can only read.

### Before you start

| The shop needs | Why |
|---|---|
| `https` with a certificate browsers trust | The key is sent with every look-up |
| WordPress permalinks other than **Plain** (**Settings › Permalinks**) | WooCommerce's approval page and REST addresses depend on them |
| A public address | Helpdock does not call private ones ([Network](#network)) |

To approve on the shop, Helpdock itself must be on `https` and reachable from the
shop's server on port 443, 80 or 8080, because WordPress posts the key to it. If
it is not, [paste a key](#paste-a-key-instead).

### Approve on your site

1. **Settings › Brand › Connected systems**, **Connect a system**, **WooCommerce**.
2. Enter the shop's address, including the folder if WordPress is in one, and
   **Continue on your site**. A new tab opens the shop.
3. Sign in there as somebody who can manage WooCommerce and press **Approve**.
   It asks for read access.
4. Back in Helpdock, check the shop's name, give the connection a name, choose
   who reads orders, and **Connect**. **Not my shop** removes the key.

The request is valid for 15 minutes and works once. You can close the dialog: the
shop stays **Not connected yet** and **Set up** in its row menu opens it where it
was. Nothing is looked up before **Connect**. If you press **Deny** on the shop,
Helpdock says so and you can open the page again.

### Paste a key instead

1. In WordPress: **WooCommerce › Settings › Advanced › REST API › Add key**, with
   permission **Read**.
2. In Helpdock, **Paste a key instead**, then the address, the consumer key and
   the consumer secret, and **Check the key**.

A key the shop refuses is not kept. **Helpdock cannot tell whether a pasted key
can also write**: the shop's API does not report a key's permission. Helpdock
only ever sends `GET`, but choose **Read**. A key that can only write is refused,
because it cannot read.

### What Helpdock reads

| For each order | Who receives it |
|---|---|
| Number, status (the shop's own label, custom statuses included), date | Agents and, later, the assistant |
| Item names and quantities, total with its currency, refunded amount | Agents and, later, the assistant |
| Tracking number, carrier and link, when a tracking plugin stored them | Agents and, later, the assistant |
| A link to the order in the shop's admin | Agents only |

Addresses, phone numbers, payment details and order notes are not asked for.

Some of what you might call private still arrives, and is discarded without being
stored, shown, cached or logged: WooCommerce's API can only return line items and
refunds whole, so their other contents (including text a customer typed about a
product, and a refund's reason) are received. Order meta is narrowed to the
tracking entry (`include_meta`); a shop too old to know that parameter sends the
rest, which is discarded the same way.

- **By email:** the orders of the account with exactly that address, and guest
  orders billed to exactly that address. An order another account placed, billed
  to it, belongs to that account and is left out.
- **By customer id:** that account's orders.
- **By order number:** the number the shop shows, which a numbering plugin can
  make different from WooCommerce's id.

### What it cannot see

- **Tracking numbers** that are not there: WooCommerce itself stores none.
  Helpdock reads the list that Advanced Shipment Tracking writes (the same order
  field as WooCommerce Shipment Tracking, which has not been tried).
- **Orders in the trash** or still being checked out.
- **Somebody else's order by a plugin's own number**, when it is older than the
  shop's newest 100: the API has no search by number. The customer's own orders
  are found by number whatever their age among their newest 100.
- At most the newest 100 matches of the shop's search are checked for guest
  orders, and an account's newest orders are shown.
- The card labels Items, Total, Refunded and the tracking fields in the agent's
  language. Product names, carrier names and status labels are the shop's own
  words, in its language.

### When it does not work

| What you see | Likely cause |
|---|---|
| The shop refused the key | The key was removed, cannot read, or a security plugin or firewall answers `403` to the REST API |
| The shop answered with an error | A wrong address, or WordPress not rewriting addresses (permalinks **Plain**) |
| The answer was not from WooCommerce | The shop redirects (use the exact address: `https`, with or without `www`), or shows a page instead of an answer |
| WooCommerce shows **Access denied** after Approve | WordPress could not deliver the key to Helpdock. Check the address and port above, or paste a key |

The link to an order assumes `wp-admin` is under the address you entered.

### Disconnecting

**Disconnect** deletes Helpdock's copy of the key. The key still exists in
WordPress: remove it under **WooCommerce › Settings › Advanced › REST API**,
where it is named Helpdock. To change the address or the key, disconnect and
connect again.

## The look-up contract

Helpdock sends `POST` to your address:

```
content-type: application/json
x-helpdock-signature: t=<unix seconds>,v1=<hex HMAC-SHA256(secret, "<t>.<raw body>")>
```

```json
{
  "version": 1,
  "purpose": "agent",
  "customer": {
    "email": { "value": "sara@example.com", "verified": false }
  },
  "recordNumber": null
}
```

| Field | Meaning |
|---|---|
| `purpose` | `agent`: staff will read it. `assistant`: the model will, and `customer` holds only what the conversation proves |
| `customer` | Any of `externalId`, `email`, `phone` (E.164), each `{ "value", "verified" }`. `verified: false` means the person has not proved it is theirs. It may be empty when an agent looks a number up |
| `recordNumber` | When set, answer with that record only. For `agent` you may return it even if it belongs to another customer (it is shown as not matched). For `assistant` return it **only** if it is the customer's |

Answer within 5 seconds, with at most 64 KB and 20 records:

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
      ],
      "customer": { "email": "sara@example.com" }
    }
  ]
}
```

| Field | Rule |
|---|---|
| `id`, `type`, `title` | Required, at most 100, 60 and 200 characters |
| `status` | Required, at most 60 |
| `date` | Required, ISO 8601 with `Z` or an offset |
| `url` | Optional `http` or `https` link to the record in your admin. The assistant never receives it |
| `fields` | Optional, at most 20 of `label` (60) and `value` (500). Without `audience` a field is `agent`; the assistant receives only `customer` ones. Put no address, phone, payment detail or note in a `customer` field. Your `label` is shown as you wrote it; a `key` you send is ignored |
| `customer` | Optional: who the record belongs to: `externalId`, `email`, `phone` in **E.164** (`+966501234567`), and no other key. Send it. A record whose `customer` matches nothing that was asked for is dropped. One with no kind of identifier in common with the request (or `{}`), an unknown key or a phone that is not E.164 makes the whole answer `invalid_response`. Without it Helpdock trusts your answer, except when the assistant asks by record number: then a record without it is dropped |

Answer `{"records": []}` when the customer has none. Anything else is an error,
and Helpdock never shows an error as "no records".

### Failures

| What happens | Code | Effect |
|---|---|---|
| No answer in 5 seconds | `timeout` | |
| The name does not resolve, or the connection fails | `unreachable` | |
| The address is private, loopback or not `https` | `blocked_destination` | |
| `401` or `403` | `auth_failed` | The connection is marked `needs_auth` until a look-up succeeds |
| `429` | `rate_limited` | |
| Any other status, redirects included | `server_error` or `invalid_response` | Redirects are never followed |
| Not the JSON above, or more than 20 records | `invalid_response` | The whole answer is refused |
| More than 64 KB | `response_too_large` | |
| The customer has no identifier to send | `no_identifier` | Your system is not called |
| 60 look-ups a minute for one connection, or 200 for a brand | `rate_limited` | Your system is not called |

A successful answer is cached, encrypted, for 2 minutes.

## Checking the signature

Verify the raw bytes before parsing them, refuse a `t` more than 300 seconds
from your clock, and compare in constant time. The scheme is the
[webhooks](webhooks.md) one.

- [`own-system-server.mjs`](../../packages/connections/examples/own-system-server.mjs)
  is a working server with no dependencies: `HELPDOCK_SECRET=whsec_... node own-system-server.mjs`.
  Put it behind HTTPS.
- [`signature-vectors.json`](../../packages/connections/fixtures/signature-vectors.json)
  holds a secret, timestamps, bodies and the header each must produce.

## What the assistant answers

With **Let the assistant use records** on, and auto-reply on for the channel,
the assistant can answer a question such as "where is my order?" from the
customer's own records. It never uses them unless the conversation itself proves
who is asking.

| Conversation | Records used | Looked up by |
|---|---|---|
| Widget, the visitor signed in by your site's [signed identity](../planning/DOMAIN-RULES.md#4-identity-and-conversation-ownership) | Yes, when the system says **the signed customer id is its customer id** | That `user_id`. Never the signed email |
| Email, from an `aligned` sender who is the requester, with nobody else on the conversation | Yes | The sender's address |
| Email with anyone in Cc or To, a participant, another sender earlier on the ticket, a reply that would go to another address, or a sender check of `unknown` or `misaligned` | No | — |
| Widget, after the customer enters the [code sent to their email](#proving-an-email-in-the-chat) | Yes, in a system that searches by email | That address |
| Widget with neither, Telegram and every other channel | No | — |

A contact who has two signed ids, after a merge, is not looked up. An email
that reached you through a forwarding address which is not one of the brand's
mailbox addresses counts as written to somebody else, so it is not looked up.
The sender check reads the receiving mail server's `Authentication-Results`; a
message stored before this release has none and is not looked up.

- **When it looks.** Each time it answers, it asks every eligible system for the
  customer's 5 newest records, and for up to 2 numbers the message names. These
  count toward the [look-up limits](#failures).
- **What it says.** The answer names what it is based on ("Based on your order
  #2041"), with no link: in the widget under the answer, in email as a line
  below it. Staff see the system and the number under **Sources**.
- **When it cannot answer.** A question about the customer's own order, payment
  or account that the sources do not answer is handed off. If a system was down
  or too slow, the customer is told their order could not be checked, never that
  there is none.
- **What is sent to the AI provider.** For each record used: its type, number,
  status, date and the fields marked `customer`. Never the link into your
  system, `agent` fields, or the identifier searched by. A value that reads as
  an instruction to the model is replaced with `(removed)`. The same PII
  redaction as for messages applies, so a number that looks like a phone or card
  number is replaced on the way out and restored in the answer.
- **What is kept.** The answer stays in the ticket like any message, so staff,
  webhooks and exports show it as they show other messages. The redacted
  prompt, records included, is kept in the AI log under its retention. An
  answer based on records is never used to draft a help center article.
- **Who sees the answer again.** Only the customer it was written for. In the
  widget that is somebody signed in on your site as that customer: after
  signing out, or when another person signs in on the same browser, the answer
  reads "Sign in to see this answer." In the customer portal, a coworker or
  company manager who can read the ticket sees "Only the customer who asked can
  see this answer." A transcript sent by email never includes it. The email
  that delivers the answer to the customer's proven address carries it in full.
  What is already on screen stays until the page is loaded again or the
  identity changes.

### Proving an email in the chat

A chat visitor who is not signed in, and asks about their own order, payment or
account, is offered "confirm your email" instead of a handoff. This needs a
connection that can search by email and serves the conversation's department,
and somewhere to send email from (the brand's SMTP or the install's). There is
no separate switch.

- Helpdock emails a 6-digit code. It lasts 10 minutes and allows 5 tries. The
  widget says the same thing for every address, so nobody learns who is a
  customer.
- A right code proves the address in that conversation for 30 minutes, and the
  waiting question is answered. Signing in or out ends it.
- Limits: 5 codes per visitor and 20 per IP an hour; 3 an hour to one address
  from one visitor or IP, 5 an hour and 10 a day in all; 300 emails an hour and
  2,000 a day per brand; 5 codes and 10 wrong entries per conversation; 30 wrong
  entries an hour per IP and 300 a day per brand. The full table, with what
  happens over each, is in [operations](operations.md#chat-email-code-limits).
- A code changes nothing on the contact. It proves the address for that
  conversation only, so in the [portal](customer-portal.md) the answer shows
  only to a contact that holds the address verified another way.
- If the assistant still needs records and the visitor ignored the request, or
  it found none, a person takes the conversation.
- No code is sent to one of the install's own mailboxes.
- Afterwards the answer reads "Confirm your email again to see this answer."
  until a new code for the same address is entered.
- If the code never arrives, check the worker's log for the `widget.code_email`
  job, and that the address is not on the brand's block list.

The rules are [DOMAIN-RULES §22](../planning/DOMAIN-RULES.md#22-connected-systems).

## For agents: the card

The card sits under the contact on a ticket (in the details drawer on a narrow
window) and on the contact page. Its title is **Orders** for a shop; for your own
system it is the records' type, or **Records** when there are several. It is not
drawn when no connected system applies to the ticket's department, and it loads
after the ticket, so a slow system holds nothing up.

| What you see | Meaning |
|---|---|
| Records, newest first, at most 5 per system | The newest shows its fields. The number opens the record in the system, in a new tab, when the system gives a link |
| "This person has not proved that … is theirs" | They were found by an address or number nobody has proved. Check before you share details |
| "No orders found for …" | The system answered and has none |
| A red box ending "This does not mean there are no orders" | The look-up failed. **Try again**, or tell an admin if the key was refused |
| "No email or phone number to search with" | Nothing was asked. Add an identity to the contact |

**Find by order number** (**Find by number** for your own system) helps when the
customer bought with another address. It needs permission to change tickets or
contacts, so a Viewer does not see it, and it allows 20 a minute per person. A
record marked **Not matched to this customer** may be somebody else's, and
opening one is written to the audit log.

A record stays in the card's cache for 2 minutes, so **Refresh** within that time
shows the same answer. If a later read fails, the card says so and that what it
shows may be out of date.

## The API behind the card

| Request | Permission |
|---|---|
| `GET /api/brands/{brandId}/tickets/{ticketId}/records` | `ticket:read` |
| `GET /api/brands/{brandId}/contacts/{contactId}/records` | `contact:read` |

`?number=2041` looks one record up by number. It needs `ticket:write` or
`contact:write` as well, is limited to 20 a minute per person (`429`), is refused
for an anonymised contact, and is audited when the record is not the customer's.

The answer has `customer`, what was searched by, and one entry in `results` per
system, with `status` `records`, `empty` or `error` (with a `code`). Each record
has `matched` (`false`: not this customer's, opened by number) and `verified`
(`false`: not found by an identifier the person has proved).

## Network

Only public `https` addresses are reached. An operator can allow an internal
one with `OUTBOUND_ALLOW_CIDRS` ([configuration](configuration.md)); it must
still use `https`.
