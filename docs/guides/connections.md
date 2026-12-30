# Connected systems

Helpdock can look up a customer's orders, bookings or subscriptions in a
brand's own system and show them to agents beside the ticket. It only reads; it
changes nothing in the connected system, and it stores no record outside the
AI call log.

This release has **your own system**, **[WooCommerce](#woocommerce)**,
**[Shopify](#shopify)**, **[Zid](#zid)** and **[Salla](#salla)** (the last three
not yet tested with a real store), the settings screen, the customer records card
and [assistant answers](#what-the-assistant-answers).
The rules are in [DOMAIN-RULES §22](../planning/DOMAIN-RULES.md#22-connected-systems).

## Setting up your own system

A brand's Admin (`brand:manage`) opens **Settings › Brand › Connected systems**.
A brand can connect up to 5 systems. For a shop, see
[WooCommerce](#woocommerce), [Shopify](#shopify) or [Zid](#zid).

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

For a WooCommerce shop, `externalIdIsCustomerId` is called **Recognise customers
who are signed in to this shop**.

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

The same step has **Recognise customers who are signed in to this shop**, off
unless you turn it on. Turn it on if the shop's own site signs the widget's
`user_id` with the WooCommerce customer id, as the
[WordPress plugin](wordpress.md) does. Until then the assistant cannot look up a
signed-in customer's orders. **Edit** changes it later.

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

## Shopify

> **Not yet tested with a real store.** The connector was built from Shopify's
> documentation ([facts and pages](../completed/M24-connected-systems.md#shopify-facts-m24-04))
> and tested against a stand-in.

Helpdock reads orders and customers through the Admin GraphQL API (version
`2026-10`, which Shopify serves until 16 October 2027) with an app you make for
your own store. It sends only queries and refuses an app that was granted any
`write_` scope.

### Before you start

| You need | Why |
|---|---|
| The store in your own Shopify organisation, in the Dev Dashboard | The client credentials grant works for no other store |
| The store's `….myshopify.com` address | Helpdock calls no other host, so your own domain is not accepted |
| Permission to create and install apps | |

### Create the app and connect

1. In the [Dev Dashboard](https://dev.shopify.com/dashboard/), create an app.
2. Create a version with the access scopes `read_customers` and `read_orders`
   and no others that write, and release it. Fulfilments, where tracking comes
   from, need only `read_orders`.
3. In the app, open **Settings › Access requests** and request access to
   **protected customer data**, including the name and email fields. Shopify
   grants it to custom apps without a review. Without it Shopify hides the
   customer's email and Helpdock says the app may not read what it needs.
4. Install the app on your store.
5. Under **Settings** in the app, copy the **Client ID** and **Client secret**.
6. In Helpdock: **Settings › Brand › Connected systems**, **Connect a system**,
   **Shopify**. Enter the store address and the two values, and **Check and
   connect**.
7. Check the shop's name, choose who reads orders, and **Connect**. **Not my
   shop** removes the secret.

A key the shop refuses is not kept. Helpdock renews the access token by itself
(a token lasts about a day). If the secret is rotated, or the app is uninstalled
or given a write scope, the connection shows **Needs attention**: disconnect and
connect again.

### Orders older than 60 days

`read_orders` reaches only orders created in the last 60 days. Until the app has
`read_all_orders`, Helpdock says so on the card ("No orders in the last 60 days.
Older orders may exist") and the assistant is told never to say a customer has
no orders.

To see every order: add the `read_all_orders` scope to the app's configuration,
release a new version and approve it on the store. Shopify says apps made in the
Dev Dashboard under a merchant organisation, for stores in that organisation,
need no approval request for it. Keep `read_orders` as well. Helpdock notices at
the next token renewal; to apply it at once, disconnect and connect again.

### What Helpdock reads

| For each order | Who receives it |
|---|---|
| Name as the shop shows it (`#1001`, or with your prefix and suffix), fulfilment status or Cancelled, date | Agents and the assistant |
| Item names and quantities as they stand now (first 10; removed and refunded units are left out), current total and refunded amount in the currency the customer paid | Agents and the assistant |
| Tracking company, number and link from fulfilments that are not cancelled or failed | Agents and the assistant |
| A link to the order in the Shopify admin | Agents only |

The order's email and the customer's default email are read to decide whose order
it is, and are not stored or shown. Addresses, phone numbers, payment details and
notes are not asked for.

- **By email:** the orders of the customer with exactly that address, and orders
  without a customer sent to exactly that address. An order another customer
  placed belongs to them and is left out.
- **By customer id:** that customer's orders, when your site signs the Shopify
  customer id (the number) and the connection says so.
- **By order number:** the order's name, or the number inside it. The
  customer's own orders first; a member of staff also by Shopify's search by
  name and among the newest 100.

### What it cannot see

- Orders older than 60 days without `read_all_orders`.
- Older orders of an address whose email search runs past 300 orders that are
  not that customer's. Then Helpdock says there are too many orders to
  search, never that there are no orders.
- Somebody else's order by number when Shopify's search does not return it and
  it is older than the newest 100.
- Phone numbers: Shopify connections are not looked up by phone.

### When it does not work

| What you see | Likely cause |
|---|---|
| Shopify refused this secret | Wrong client ID or secret, the app is not installed on this store, or the store is not in the app's organisation |
| This app can change your store | A `write_` scope on the released version |
| This app may not read customers and orders | A missing scope, or protected customer data not requested. Level 2 fields on an app first made in the store admin need a plan that includes them |
| Shopify answered with an error | A wrong store address, or a frozen or locked store |
| Too many look-ups | Shopify throttled the app |

### Disconnecting

**Disconnect** deletes Helpdock's copy of the client ID, secret and token. The
app stays installed on your store: uninstall it in the Shopify admin if you no
longer want it.

## Zid

> **Not yet tested with a real store.** The connector was built from Zid's
> documentation ([facts and pages](../completed/M24-connected-systems.md#zid-facts-m24-05))
> and tested against a stand-in.

Helpdock reads orders through the Zid Merchant API with a **private app** that
you make for your own store, whose tokens you paste. It sends only `GET`
requests.

### Before you start

| You need | Why |
|---|---|
| A Zid plan that includes the API (Professional, Elite or Enterprise), or the "Direct Integration (APIs)" add-on | Zid's API is not in the other plans |
| A Zid partner dashboard account | Where private apps are made |
| Your shop's site to sign the Zid customer id, if the assistant should answer about orders | Zid has no search by email, so Helpdock cannot prove a chat visitor by an emailed code |

### Create the app and connect

1. In the Zid partner dashboard, create a **private app** for your store.
2. Give it **read** access to **Orders** and **Store information**, and no
   read-and-write access to anything.
3. Get the app's tokens for your store with the
   [Zid Bridge tool](https://docs.zid.sa/zid-bridge-tool-2536546m0). Zid shows
   the token answer once.
4. In Helpdock: **Settings › Brand › Connected systems**, **Connect a system**,
   **Zid**. Paste:

   | Field | From |
   |---|---|
   | Client ID, Client secret | The app |
   | Authorization token | `authorization` in the token answer |
   | Manager token | `access_token` |
   | Refresh token | `refresh_token` |

5. **Check and connect**, check the store's name, choose who reads orders, and
   **Connect**. **Not my shop** removes what you pasted.

Tokens the store refuses are not kept.

> A refresh token works **once**. After you connect, use these tokens nowhere
> else: whoever refreshes them next ends the other side's access.

Helpdock renews the tokens by itself, once a day, when they were issued a month
or more ago. It also renews once when a look-up is told a session ended, but
never during setup, within a day of storing tokens, for a missing scope, or once
Zid has refused the refresh token. A refused renewal shows **Needs attention**
and stays that way, even while the old tokens still answer look-ups: get new
tokens, disconnect and connect again. The daily renewal runs in the worker, so
an install without a running worker renews only when a session has ended.

If the confirm step says **Helpdock could not check what these tokens can do**,
the tokens do not name their scopes: check in Zid that the app can only read.

### What Helpdock reads

| For each order | Who receives it |
|---|---|
| Order number (Zid's order `code`, the one the customer is told), status label in English, date | Agents and the assistant |
| Item names and quantities (first 10), total | Agents and the assistant |
| Shipping method, tracking number and link, for the newest 3 orders of a look-up; left out if Zid does not give them in time | Agents and the assistant |

Zid's order answers also carry the customer's name, email and mobile, addresses
and payment details. Helpdock compares the customer id and mobile and discards
the rest; nothing else of them is stored or shown.

- **By phone:** the orders whose customer's mobile is exactly that number,
  compared with the country code. A mobile without a country code matches
  nobody.
- **By customer id:** that customer's orders, when your site signs the Zid
  customer id and the connection says so.
- **By order number:** the order's `code`, whatever its case. The customer's own orders
  first; a member of staff also by Zid's search. Zid's internal order id is never
  searched by. The assistant notices a number in a message when it has at least
  one digit and is written after `#`, or is digits only.
- **Never by email.** A contact with only an email address shows "nothing to
  search by" for this store.

Order times are UTC. The total is the order's total as Zid gives it; refunds are
not listed.

### When it does not work

| What you see | Likely cause |
|---|---|
| Zid refused these tokens | Values from different token answers, tokens already refreshed elsewhere or expired, or the app uninstalled |
| This app can change your store | A read-and-write permission on the app |
| This app may not read this store | A scope not granted or not yet approved, a lapsed app subscription, or a plan without the API |
| Too many look-ups | Zid allows 60 requests a minute to an app for one store |

### Disconnecting

**Disconnect** deletes Helpdock's copy of the client values and tokens. The app
stays on your store: remove it in Zid if you no longer want it.

## Salla

> [!NOTE]
> Built from Salla's documentation. It has **not yet been tested with a real
> store**. Much of that documentation was read through copies, not the live site:
> the [facts table](../completed/M24-connected-systems.md#salla-facts-m24-06)
> marks which. If something does not match what your store shows, please report
> it.

Salla does not give a store a key to paste. You create a private app, and Salla
**sends** the app's tokens to Helpdock when you install it on your store.

### Before you start

- Helpdock reached over `https` at `APP_URL`, from the internet, so Salla can
  send the tokens.
- A store on the **Plus, Pro or Special** plan, whose verification (KYC) Salla
  has accepted. Salla approves a verified merchant's private app without a
  review.
- A [Salla Partners](https://salla.partners) account. A merchant partner may
  publish a private app for their own store.
- The **outgoing IP address** of your Helpdock server: Salla asks a private app
  for a trusted IP and Helpdock's requests must come from it. On the server, run
  `curl -s https://api.ipify.org` (or any service that echoes your address). Behind
  a proxy or NAT, use the address the outside world sees. If the server changes
  address, update it in the app.

### Create the app and connect

1. In Helpdock: **Settings › Brand › Connected systems**, **Connect a system**,
   **Salla**. Copy the **Webhook address** and keep the dialog open.
2. In Salla Partners, create a **private app** in **Easy Mode**.
3. Give it **read** access to orders and customers, and no permission that
   writes.
4. Under webhooks, paste the address and choose the **Signature** security
   strategy. Helpdock cannot work with **None**, because it could not tell Salla
   from anyone else, and it does not read the token strategy.
5. Enter the server's outgoing address as the trusted IP.
6. Copy the app's **Client ID**, **Client secret** and **Webhook secret** into
   Helpdock and press **Continue**.
7. **Publish** the private app, then send the installation request to your store
   and accept it there. Publishing comes first: Salla sends the tokens at
   installation.
8. Helpdock shows **Waiting for Salla to send its keys** until they arrive. You
   can close the dialog and return with **Set up**.
9. Check the store's name, choose who reads orders, and **Connect**. **Not my
   shop** removes what you pasted.

Only tokens signed with your webhook secret are taken. Once a connection holds a
store, another store's tokens are refused.

A mistyped **Client ID** or **Client secret** does not show at setup: Salla sends
the first tokens without them, and they are used only at the first renewal, about
ten days later. Then the connection shows **Needs attention**.

An access token lasts 14 days. Helpdock renews it once a day when four days or
fewer remain, so this needs a running worker. A refresh token works **once**, and
Salla cancels all access if a spent one is used, so a renewal whose answer may be
lost is never tried again: the connection shows **Needs attention**. A renewal
that never reached Salla (no network, a failed TLS handshake) is tried again the
next day. Removing the app from the store also shows **Needs attention**, when
Salla reports it or at the next look-up; on Salla's report Helpdock deletes both
tokens. Removed before you confirmed the connection, it goes back to waiting for
keys.

**To recover, reinstall the app in Salla**: it sends new tokens to the same
address, and the connection works again. **Disconnect** only when the app's keys
are wrong; a new connection has a new address, which you then paste into the app.

If the confirm step says **Helpdock could not check what these tokens can do**,
Salla did not name the app's permissions: check in Salla Partners that the app
can only read.

### What Helpdock reads

| For each order | Who receives it |
|---|---|
| Order number (Salla's `reference_id`, the one the customer sees), status name as the store labels it, date | Agents and the assistant |
| Item names and quantities (first 10) and total, where Salla's order list carries them | Agents and the assistant |

No tracking number: a private app may not read shipments. Salla's answers also
carry the customer's details and more; Helpdock compares the customer's id, email
and mobile and discards the rest.

- **By email or phone:** Helpdock searches Salla's customers and keeps only the
  account whose email, or mobile with its country code, is exactly that value,
  then reads that account's newest 30 orders. The emailed code works with Salla.
  If more than 90 customers match the search before the exact one, Helpdock says
  there are too many to search.
- **By customer id:** that account's orders, when your site signs the Salla
  customer id and the connection says so.
- **By order number:** the number the customer sees. The customer's own orders
  first. An older one is asked for by its number; the assistant gets it only if
  it is that customer's. If it cannot be found that way and there are more orders
  or answers than were read, Helpdock says there are too many to search, never that there is no such
  order.

### When it does not work

| What you see | Likely cause |
|---|---|
| Still waiting for keys | The app is not published or installed, the webhook address or secret differs, the strategy is not Signature, or Salla cannot reach your server |
| Salla refused the keys | The app was removed or a renewal was lost (reinstall the app), or the client ID or secret is wrong (disconnect and connect again) |
| This app can change your store | A read-and-write permission on the app |
| This app may not read this store | Read access to orders or customers missing |
| Too many look-ups | Salla limits requests; customer search allows 500 in 10 minutes |

### Disconnecting

**Disconnect** deletes Helpdock's copy of the app's secrets and the tokens. The
app stays installed: remove it in Salla. Its webhook address stops being accepted.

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
| `date` | Required, ISO 8601 with `Z` or an offset. When the record was created, for an order when it was placed, not when it was shipped or changed. The assistant is told it is that |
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
  prompt, records included, and the model's answer are kept in the AI log for
  its retention period, or until the contact is erased. An
  answer based on records is never used to draft a help center article.
- **Who sees the answer again.** Only the customer it was written for. In the
  widget that is somebody signed in on your site as that customer. A chat they
  wrote in while signed in is not shown at all after signing out, or to another
  person who signs in on the same browser. Where the chat is still readable
  without that customer's sign-in, the answer reads "Sign in to see this
  answer." In the customer portal, a coworker or
  company manager who can read the ticket sees "Only the customer who asked can
  see this answer." So does a customer who signed in to the portal with an
  address that was first verified by a portal sign-in, unless the answer was proven
  by that same address: such an address may have been typed onto the wrong
  contact. A transcript sent by email never includes it. The email
  that delivers the answer to the customer's proven address carries it in full.
  What is already on screen stays until the page is loaded again or the
  identity changes. One thing is not hidden: when a customer replies by email
  and their mail program's quote is not recognised (Outlook on the desktop
  quotes under a `From:` block), the quoted answer is part of their own message,
  and everybody who can read the ticket sees it.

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
- While a code is waiting to be entered, a question that needs records gets no
  reply of its own and no handoff: the field stays.
- If the assistant cannot answer after a right code (no model or budget left, for
  instance), a person takes the conversation.
- No code is sent to one of the install's own mailboxes, `name+tag@` included.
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
