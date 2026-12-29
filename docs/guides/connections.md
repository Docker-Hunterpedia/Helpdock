# Connected systems

Helpdock can look up a customer's orders, bookings or subscriptions in a
brand's own system and show them to agents beside the ticket. It only reads; it
changes nothing in the connected system, and it stores no record.

This release has **your own system** and the customer records card. The settings
screen, assistant answers and the WooCommerce, Shopify, Zid and Salla connectors
come later in [M24](../in-development/M24-connected-systems.md).
The rules are in [DOMAIN-RULES §22](../planning/DOMAIN-RULES.md#22-connected-systems).

## Setting one up

A brand's Admin (`brand:manage`) adds up to 5 systems. Until the screen ships,
use the API.

| Step | Request |
|---|---|
| 1. Add it. The answer shows the signing secret **once** | `POST /api/brands/{brandId}/connections` with `{"kind":"custom","name":"Booking system","baseUrl":"https://api.example.com/helpdock"}` |
| 2. Give your developer the secret, then try a customer | `POST …/connections/{id}/test` with `{"kind":"email","value":"sara@example.com"}` (`kind`: `email`, `phone` or `externalId`) |
| 3. Switch it on. Nothing is looked up before this | `PATCH …/connections/{id}` with `{"confirm":true}` |

| Setting | Default | Meaning |
|---|---|---|
| `externalIdIsCustomerId` | `false` | The `user_id` your site signs is your system's customer id, so send it |
| `showToAgents` | `true` | Agents see the records |
| `useInAutoReply` | `false` | The assistant may use them (M24-09) |
| `departmentIds` | `[]` (every department) | Which departments' tickets use it. The contact page uses only systems open to every department |

The address may not have a query string or a fragment; authenticate requests by
their signature. A new address needs `secret` (at least 32 characters) in the same request, and
the connection goes back to `pending`. If you lose the secret, send a new one
of your own the same way, or delete the connection and add it again. Deleting a
department a connection lists narrows the connection; it never opens it to the
rest.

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
shows the same answer.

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
