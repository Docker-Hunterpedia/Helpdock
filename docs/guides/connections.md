# Connected systems

Helpdock can look up a customer's orders, bookings or subscriptions in a
brand's own system and show them to agents beside the ticket. It only reads; it
changes nothing in the connected system, and it stores no record.

This release has **your own system**, its settings screen and the customer
records card. Assistant answers and the WooCommerce, Shopify, Zid and Salla
connectors come later in [M24](../in-development/M24-connected-systems.md).
The rules are in [DOMAIN-RULES §22](../planning/DOMAIN-RULES.md#22-connected-systems).

## Setting one up

A brand's Admin (`brand:manage`) opens **Settings › Brand › Connected systems**.
A brand can connect up to 5 systems.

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
deletes the stored secret.

| Setting (**Edit**) | Default | Meaning |
|---|---|---|
| Show records to agents (`showToAgents`) | On | Agents see the records |
| Let the assistant use records (`useInAutoReply`) | Off | For the assistant, which does not read records yet (M24-09) |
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

| Step | Request |
|---|---|
| 1. Add it. The answer holds the signing secret, once | `POST /api/brands/{brandId}/connections` with `{"kind":"custom","name":"Booking system","baseUrl":"https://api.example.com/helpdock"}` |
| 2. Try a customer | `POST …/connections/{id}/test` with `{"kind":"email","value":"sara@example.com"}` (`kind`: `email`, `phone` or `externalId`) |
| 3. Switch it on | `PATCH …/connections/{id}` with `{"confirm":true}` |

A new `baseUrl` needs `secret` (at least 32 characters) in the same `PATCH`.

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
| `fields` | Optional, at most 20 of `label` (60) and `value` (500). Without `audience` a field is `agent`; the assistant receives only `customer` ones. Put no address, phone, payment detail or note in a `customer` field |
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
