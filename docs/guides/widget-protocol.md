# Widget protocol

The wire protocol the chat widget speaks. It is written for anyone building a
client other than the bundled `widget.js`, such as an iOS or Android app, a
kiosk, or a test harness. The protocol is specified by [DOMAIN-RULES
§4.1–4.2](../planning/DOMAIN-RULES.md#4-identity-and-conversation-ownership) and
[§7](../planning/DOMAIN-RULES.md#7-realtime-delivery-contract) and implemented
by M4-02, M4-03 and M4-04.

The Zod schemas in
[`packages/schemas/src/widget-protocol.ts`](../../packages/schemas/src/widget-protocol.ts)
are the contract. This page describes them and does not replace them: the api
parses every request body and every response through those schemas, so when
this page and the schemas disagree, the schemas are right and this page is a
bug.

## The one rule

> Socket.IO does not guarantee delivery. The REST API is the source of truth;
> sockets are notifications. — DOMAIN-RULES §7

These rules follow from it:

- A message counts as sent only when a REST response (or a socket
  acknowledgement, which is the same call) has given it a `seq`.
- A client keeps one cursor per conversation: the highest `seq` it holds.
- After any gap, reconnect or doubt, the client asks
  `GET …/messages?after=<cursor>`.
- Typing, presence and queue position are ephemeral. The server never
  acknowledges or replays them.

## Base URL and headers

Every route lives under `/api/widget/:brandId`, where `brandId` is the brand's
UUID. The admin shows it in the embed tag under **Channels › Chat widget**:

```html
<script type="module" src="https://support.example.com/widget.js" data-brand="0192c3f0-…"></script>
```

The api serves the bundled widget itself, from `WIDGET_DIST_DIR`:
`GET /widget.js`, its lazy `GET /chunks/:file` and its fonts under
`GET /widget-fonts/:file`. Those three answer any origin
(`Access-Control-Allow-Origin: *`, `Cross-Origin-Resource-Policy:
cross-origin`); the brand's allowed origins are checked by the `/api/widget`
calls the script then makes. The hashed chunks are cached for a year,
`widget.js` for five minutes, because its name survives a deploy.

| Header | When | Value |
|---|---|---|
| `Origin` | every request, including the socket handshake | one of the brand's allowed origins |
| `Authorization` | every route except `config`, `availability` and a first `session` | `Visitor <visitorSecret>` |
| `Content-Type` | on a body | `application/json` |
| `If-None-Match` | optional, on `config` | the `ETag` from the last `config` |

**Origin.** The api compares `Origin` as a string with the brand's allowed
origins, which it stores normalised as `scheme://host[:port]`. A request with no
`Origin`, or with `Origin: null`, is refused. A browser sends the header on
its own. A native app has to send one itself: pick one of the brand's allowed
origins, for example `https://app.example.com`, and send it on every request
and on the socket handshake. The check keeps the widget off other people's
websites. Against anything that is not a browser, the protection comes from
the visitor credential and the throttles, not from the origin check.

**CORS.** Widget routes answer a preflight with the request's origin, allow the
headers `authorization`, `content-type` and `if-none-match`, and never allow
credentials. The widget uses no cookies.

## The built-in check

`GET /captcha/challenge` needs no visitor, only an allowed origin. For a brand
that turned the check on with the built-in provider (`config.captcha.provider`
`pow`, ADR 0052), it answers a new challenge every time, never cached:

```json
{
  "algorithm": "SHA-256",
  "challenge": "<64 hex>",
  "maxnumber": 50000,
  "salt": "<24 hex>?expires=<unix seconds>&surface=widget-first-message&",
  "signature": "<64 hex>",
  "expiresIn": 900
}
```

Any other brand answers `not_found`. The client finds the `number` from 0 to
`maxnumber` for which the SHA-256 of `salt` followed by the number, in hex, is
`challenge`, and sends the base64 of
`{"algorithm","challenge","number","salt","signature"}` as `captchaToken`. That
is the ALTCHA protocol, so the ALTCHA widget can answer it too.

- A solution is spent once, for this brand and this surface, until the
  `expires` in its salt (15 minutes). A second use is `captcha_required`.
- Time a refresh from `expiresIn`, the seconds left when the answer arrived,
  not from `expires`: a visitor's clock may be off by minutes. The salt always
  ends in `&`, and a solution whose salt does not is refused.
- `maxnumber` is 50,000 at the brand's `low` difficulty and 200,000 at
  `medium`; the client tries half of it on average.
- Nothing is sent to a third party, and no provider script is loaded. The
  widget solves it with WebCrypto in its lazy CAPTCHA chunk and fetches new
  work a minute before the old expires (never sooner than a minute after it
  arrived).
- It also works on a page served over plain `http://`, where browsers offer no
  `crypto.subtle`: the widget, and the web form, fall back to a SHA-256 written
  in JavaScript. That is several times slower, so `low` takes a few seconds
  there rather than about one, and the solver hands the page a task between
  batches of 512 so the page stays responsive. Serve the site over HTTPS.

## Errors

A refusal uses the api's usual error body. `error.widget.reason` names the rule
that refused, and a client picks its words from that field:

```json
{
  "error": {
    "code": "forbidden",
    "message": "This page's origin is not in the brand's allowed origins",
    "requestId": "01J…",
    "widget": { "reason": "origin_not_allowed" }
  }
}
```

| `reason` | Status | Meaning |
|---|---|---|
| `origin_not_allowed` | 403 | The `Origin` is missing or is not in the brand's allowed origins. |
| `unauthenticated` | 401 | No `Authorization: Visitor` header, or a secret this brand never issued. |
| `rate_limited` | 429 | A throttle refused the request (see [Throttles](#throttles)). |
| `captcha_required` | 403 | The brand requires a CAPTCHA and `captchaToken` is missing or failed. |
| `not_found` | 404 | The conversation, attachment or help center article does not exist *for this visitor*. |
| `read_only` | 409 | The visitor may read this conversation but not write to it (another channel's ticket). |
| `content_policy` | 400 | The brand's content policy refuses this upload or attachment. |
| `unavailable` | 404 | The brand is not active, or the brand has switched the feature off (transcripts). |
| `invalid_payload` | 400 | The input did not make sense, for example a transcript address that is not an email. |
| `internal` | 500 | Anything unexpected. It carries no detail. |

A body, query or path that fails its schema is the api's ordinary
`validation_failed` (400), with `error.fields` and no `widget` field.

The api never answers "this exists but it is not yours". A guessed conversation
id and one that does not exist both get `not_found`.

## Session and identity

### A visitor

`POST /session`, body `widgetSessionRequestSchema`:

```json
{ "locale": "en" }
```

The response is `widgetSessionSchema`:

```json
{ "visitorId": "0192…", "visitorSecret": "Qm9…43 chars", "verified": false }
```

- `visitorSecret` is 256 random bits in base64url (43 characters). It is
  present **only in the response that issued it**. The api stores only a hash
  of it, so a lost secret cannot be recovered.
- Store the secret per brand. The bundled widget uses `localStorage` key
  `helpdock:<brandId>:visitor` (the [WordPress plugin](wordpress.md) removes that
  key when the site's user signs out or changes, so renaming it is a change to the
  plugin too); a native app uses its keychain. Send it on
  every later request as `Authorization: Visitor <secret>`.
- Call `session` on every launch, with the header when you hold a secret. A
  secret the brand recognises returns `visitorSecret: null`. A secret it does
  not recognise mints a new visitor and returns the new secret. Replace what
  you stored.
- Losing the secret, for example by clearing storage, makes a new anonymous
  visitor. The old conversations cannot be reached from the new one. This is
  deliberate (DOMAIN-RULES §4.1).

### The pre-chat email is a hint

A name and an email typed into the pre-chat form are saved on the visitor's
contact as **unverified**. Agents see them with an "unverified" badge. An
unverified address never opens a conversation, whichever contact it matches.
The only things that open a conversation are the visitor's own secret and a
signed identity.

### Signed identity

When a brand turns on **Signed identity**, the host site can tell Helpdock who
the signed-in user is. The host's **server** signs the user's details with the
brand's signing secret. The admin shows the secret once, when it is generated.
It starts with `hdws_`; use the whole string, prefix included, as the HMAC key.
Secrets generated before 0.3.1 start with `whsec_` and keep working.

1. Build the payload (`signedIdentityPayloadSchema`):

   | Key | Type | Notes |
   |---|---|---|
   | `user_id` | string, 1–255 | your stable user id; becomes the contact's verified `external_id` |
   | `email` | string, ≤ 320, optional | |
   | `name` | string, ≤ 200, optional | |
   | `ts` | integer | seconds since the epoch; accepted within **5 minutes** either way |
   | `site` | string, ≤ 255, optional | the website that signs: `shop.example.com`, `example.com:8443/blog`. Lower-case host, no scheme, no trailing slash, no spaces, query or fragment. See [the signing site](#the-signing-site) |

2. Serialise it canonically (`canonicalIdentityJson`). Put the keys in the
   order `user_id`, `email`, `name`, `ts`, `site`. Leave absent keys out. Use no
   whitespace, and use `JSON.stringify` escaping:

   ```json
   {"user_id":"u_42","email":"mona@example.com","ts":1790503200}
   ```

3. Compute `signature = hex(HMAC-SHA256(signingSecret, canonicalJson))`, in
   lower case, 64 characters.

4. Pass both to the client, which sends them untouched:

   ```json
   {
     "identity": {
       "payload": { "user_id": "u_42", "email": "mona@example.com", "ts": 1790503200 },
       "signature": "9f86d0…"
     },
     "locale": "en"
   }
   ```

If the signature and the time window both check out, the response has
`verified: true`. The visitor is then linked to the contact holding that
`external_id`, and the api creates the contact if none exists. The link
continues **widget conversations only**. The visitor can read and write every
`chat` conversation of that contact, from any device that presents a valid
signature.

When the brand also turns on **Show every channel**
(`signed_identity_sees_all_channels`), the verified visitor can see that
contact's email, Telegram and other tickets too. Those are **read-only** in the
widget: a send gets `read_only` (409).

An invalid or expired signature does not fail the call. The visitor stays
anonymous (`verified: false`), and the api logs and audits a security event. A
`session` call **without** an identity clears any earlier link, so a user who
signs out of the host site loses the verified history on the next load, and
any [socket](#realtime-the-widget-socket) that visitor still has open is
closed.

One expired identity is not refused: rightly signed, and naming the customer
the visitor is linked to already. It keeps the link and changes nothing else,
so a page that sends its identity again after five minutes keeps its chats.

#### Chats written signed in

Once a visitor writes in a chat while signed in, or starts it signed in, the
whole chat belongs to that customer. Without their signature it is absent from
the conversation list and every route that names it answers `not_found` (404):
reading, sending, the socket join, the stream, attachments, feedback, the
transcript and the survey. That covers the same browser after sign-out and
another customer signing in on it. It comes back when the customer signs in
again, unless staff removed their signed identity from the contact. A chat written entirely signed out is unchanged. A retried start whose
chat is now hidden also answers `not_found`; start with a new `clientId`.

The widget learns of a sign-out from the next `session` call, so sign the
identity on every page that shows the widget to a signed-in user, and load a
new page when they sign out. A single-page site that signs a user out without
one keeps the chat on screen until then.

#### The signing site

Helpdock finds the contact by `user_id`, so two websites that each number their
users 1, 2, 3 must not sign for one brand. A signer that names its `site` is held
to that:

| The brand has seen | An identity arrives with | Result |
|---|---|---|
| no `site` yet | a valid signature and `site` A | verified; A becomes the brand's signing site |
| signing site A | A | verified |
| signing site A | B | `verified: false`, audited as `other_site`; no contact is found or created |
| signing site A | no `site` | verified |

Two different sites arriving at the same moment leave exactly one pinned.

**Replacing the signing secret forgets the signing site** and stops the old
secret everywhere it was used. Replace only for the **same installation, with the
same users, at a new address**. A different website needs its own brand: if you
replace for another installation, its users get the earlier site's
conversations, because its user 5 becomes the contact the earlier user 5 made.

The **Signed identity** card in Settings shows the signing site once there is one
("Signs for shop.example.com"), and **Replace** over an existing secret asks
first, naming the site it will forget.

`site` is optional so that existing signers keep working. The limit that leaves:
code of your own that signs without `site` must not sign for a brand whose user
ids another website also uses.

#### Checking a signature without signing anyone in

`POST /api/widget/:brandId/identity/verify` takes `{ "identity": … }`, the same
object as `session`, with an allowed `Origin`, and answers
`{ "result": … }`:

| `result` | Meaning |
|---|---|
| `valid` | a session would verify it |
| `bad_signature` | not signed with the brand's current secret |
| `expired` | rightly signed, `ts` more than 5 minutes from Helpdock's clock |
| `other_site` | rightly signed, but another website signs for this brand |
| `disabled` | Signed identity is off, or the brand has no signing secret |

It writes nothing: no contact, visitor, audit entry or signing site.

Never sign on the client. A signing secret that has been shipped in an app or
a page can no longer be trusted.

## Configuration

`GET /config?locale=en|ar` needs no visitor. It returns `widgetConfigSchema`,
everything the first paint needs.

### Choosing the language

> Built by both halves in 1.11: the widget's half is in this release's
> `widget.js`, and the server's half ships in the same release. A server older
> than 1.11 ignores `locales` and answers as described under `locale`.

| Query parameter | What the client sends |
|---|---|
| `locales` | The visitor's languages, best first, without duplicates: at most five registry codes (`en`, `ar`, `fr`, `es`, `de`, `pt-BR`, `tr`, `id`, `fa`) joined by commas. Left out when there are none |
| `locale` | The first of them that is `en` or `ar`, else `en`. This is what a server older than 1.11 reads |

The widget builds the list from `data-locale` (or the element's `locale`
attribute), the page's `<html lang>`, then `navigator.languages`, each matched to
the registry: `fa-IR` is `fa`, `pt` and `pt-PT` are `pt-BR`, and a language the
registry lacks is dropped.

The server answers with `locale`, the language it chose: the first of `locales`
that the brand has enabled, else the brand's default. The client uses it for its
words, direction and dates, and sends it on every later request that takes a
language. If the answer has no `locale`, or one the client does not know, the
client keeps the `locale` it sent.

### Fields

| Field | What it holds |
|---|---|
| `brandName`, `defaultLocale`, `locale` | the brand, and the language the strings below are in: `?locale=`, or the brand's default |
| `mode`, `appearance` | the widget mode and the Widget tab's stored choices |
| `theme` | the brand theme, resolved on the server: `tokens.light` and `tokens.dark` (DESIGN §2.2 semantic token names to colours), `radius.md` and `radius.lg`, `fontFamily`, the self-hosted `fonts` with their URLs and unicode ranges, and the `launcher` (style, label, `end` or `start`) |
| `greeting` | the welcome line in `locale`, the Arabic falling back to the English; `null` when empty |
| `prechat` | whether the form is on and its fields; a custom field's `label` is in `locale` |
| `contactForm` | the contact form's fields beyond name, email and message: the pre-chat's custom fields |
| `showAgentIdentity`, `whenUnavailable`, `transcriptEnabled` | the conversation card's switches |
| `contentPolicy` | what the composer may send; the api enforces the same policy on upload |
| `captcha` | the provider and site key, or `null`. `pow`, the built-in check, has an empty site key (see [The built-in check](#the-built-in-check)) |
| `signedIdentity` | whether the brand accepts a signed identity |
| `availability` | as below |
| `popularArticles` | up to five of the brand's public articles in `locale`, most viewed over 30 days first, then the newest (see [Help center](#help-center)) |
| `helpCenterUrl` | the help center on the brand's primary verified domain, or `null` |
| `showPoweredBy` | whether to draw "Powered by Helpdock" |

The response carries an `ETag`, which differs per locale, and
`Cache-Control: no-cache`. Send `If-None-Match` to get a `304`. A locale other
than `en` or `ar` is refused with `400`.

`GET /availability` returns `widgetAvailabilitySchema` on its own:

```json
{
  "open": true,
  "nextOpenAt": null,
  "timezone": "Asia/Riyadh",
  "agentsOnline": true,
  "agents": [{ "name": "Karim" }, { "name": "Lina" }]
}
```

`nextOpenAt` is `null` while the brand is open, and also when the brand has no
business hours. `agents` lists up to five of the brand's agents who are online
right now (not away), by public name and sorted, for the "Lina, Karim and Sara
are online now" line. It is empty when nobody is online, and also when the
brand turned off **Show the agent's name and photo**: `agentsOnline` still says
whether anybody is there. It never carries a staff id, an email address or a
full name. `name` is the **public name** the person set on Your account →
Profile (their first name until then). There is no photo here: a presigned
photo URL is issued only for the author of a message in the visitor's own
conversation (DOMAIN-RULES §2.10.4), and the online stack draws the initials.

`availability` is the brand's own calendar, read once when the widget loads.
The hours of the team that answers a conversation, which can be its
department's, come with the conversation as
[`hours`](#the-teams-hours).

## Conversations

| Method and path | Body / query | Response |
|---|---|---|
| `GET /conversations` | | `widgetConversationListSchema` |
| `POST /conversations` | `widgetStartRequestSchema` | `widgetStartResponseSchema` |
| `GET /conversations/:id` | | `widgetConversationSchema` |
| `GET /conversations/:id/messages` | `?after=<seq>&limit=<1–200>` | `widgetMessagePageSchema` |
| `POST /conversations/:id/messages` | `widgetSendRequestSchema` | `widgetSendResponseSchema` |
| `GET /conversations/:id/queue` | | `widgetQueueSchema` |
| `POST /conversations/:id/typing` | `{ "typing": true }` | `204` |
| `POST /conversations/:id/read` | `{ "seq": 12 }` | `204` |
| `POST /conversations/:id/transcript` | `{ "email": "…" }` | `202` |
| `POST /conversations/:id/handoff` | | `widgetConversationSchema` |
| `POST /conversations/:id/messages/:messageId/feedback` | `widgetFeedbackRequestSchema` | `widgetMessageSchema` |

The conversation list holds what this visitor may see: the conversations they
started, plus any their verified contact may see.

### The team's hours

A conversation (`widgetConversationSchema`), and the `conversation` frame,
carry `hours` (M7-06): whether the team that answers it is open, and when it
next opens.

```json
{ "open": false, "nextOpenAt": "2026-09-27T06:00:00.000Z", "timezone": "Asia/Riyadh" }
```

- It is the calendar of the conversation's department, else the brand's,
  with the holidays that apply (DOMAIN-RULES §3.1): the one business-hours SLA
  clocks and the out-of-hours unassign count in. `GET /availability` describes the
  brand's alone, and a routing rule can file a conversation in a department
  with other days or another zone.
- The api judges it when it builds the response, so the answer to
  `POST …/handoff` is true at the moment the button was pressed, and the
  frame is true when the worker sent it. The bundled widget compares
  `nextOpenAt` with its own clock and counts an opening already past as open.
- `nextOpenAt` is `null` while open, and for a calendar that never opens:
  every day closed, or no opening within ten years. 24/7 hours (every day
  `00:00–24:00`) are `open: true`.
- It says nothing about who is online; that is `agentsOnline`.
- It is optional for clients built before this field, and a server before it
  sends none. The bundled widget then falls back to the brand's
  `availability`, and with neither it words nothing about hours.

### Starting

A start opens the conversation, with or without its first message:

```json
{
  "clientId": "0192c3f0-…",
  "text": "My order has not arrived",
  "prechat": { "name": "Mona", "email": "mona@example.com", "custom": { "order_number": "A-1001" } },
  "captchaToken": "…"
}
```

- `text` is optional. With it, the response's `message` is that first message;
  without it, the conversation opens empty, `message` is `null`, and the
  visitor's first `POST …/messages` names the conversation for the agents. The
  bundled widget opens the conversation this way, just before the first
  message, and from the pre-chat and contact forms.
- `clientId` makes the start idempotent: a start repeated with the same
  `clientId` (a retry, or two sent together) answers the conversation the
  first one opened. Choose a new one for a new conversation.

- Send `captchaToken` when `config.captcha` is not null. Without a valid token
  the api answers `captcha_required`. From 1.0.1 the token must also have been
  solved on the host of one of the brand's allowed origins: the provider
  reports where the challenge ran, and a pass from any other site is refused
  in the same way. A native app that renders the challenge in a web view
  must load it from one of those hosts.
- **Upgrade note for 1.1, for a client that renders Turnstile itself** (a
  native app or a custom widget): render the challenge with
  `action: 'widget-first-message'` and `cData: '<brandId>'`, the brand id in
  the widget's path. The api refuses a Turnstile pass whose action or cData
  is anything else, missing included, as it refuses a wrong token, so a
  client that does not pass them stops being able to start a conversation.
  This is what keeps a token solved for the web form, or for another brand
  that shares the site key, from opening a chat. hCaptcha has neither field,
  so an hCaptcha token is bound by its host only. A refusal is logged at
  `warn` as `CAPTCHA refused` with the provider's error codes
  (`action-mismatch`, `cdata-mismatch`, `hostname-mismatch`, …), never the
  token.
- `prechat` carries the pre-chat form's answers, or the contact form's, which
  asks the same fields. `prechat.custom` is keyed by ticket custom field keys.
  The api checks the values against the field definitions and keeps only the
  fields the brand asks for (`config.prechat.fields`). An email given here is
  unverified (DOMAIN-RULES §4.1).
- With `config.captcha.provider` `pow`, `captchaToken` is the built-in
  check's solution: see [The built-in check](#the-built-in-check).
- The api validates a retry's `clientId` before it verifies the CAPTCHA, so a
  retried start does not need a fresh token.
- `articleId` (optional) names the help center article the visitor pressed
  "Still need help?" on. When it is a published, public article of the brand,
  the ticket's thread tells the agents which one ("Came from the help center
  article …"); anything else is ignored without an error, so a start never
  fails over it and never reveals whether an article exists.

### Sending, and the delivery contract

```json
{ "clientId": "0192c3f0-…", "text": "Thanks", "attachmentIds": [] }
```

- `clientId` is a UUID (v7 recommended) that the client chooses **before the
  first attempt**. Every retry sends the same one. A second request with a
  `clientId` the api has already stored returns the **same** message and `seq`
  and does not create a second message. The api holds a lock on a start's
  `clientId` too, so two starts sent together create one conversation.
- The response's `message.seq` is the proof of delivery. If no response
  arrives within `WIDGET_SEND_TIMEOUT_MS` (10 s), show "not sent, retry" and
  retry with the same `clientId`.
- The response's `conversation` may differ from the conversation you
  addressed. A reply to a closed conversation either reopens it or continues
  on a new one (DOMAIN-RULES §2.3), and then `conversation.id` is the new
  conversation. The old conversation's `continuedById` points to it.
- `text` may be empty only when `attachmentIds` is not. The limit is 10,000
  characters. A message can carry up to 20 attachment ids, and each must be
  one of this visitor's own confirmed uploads.

### Catch-up

`GET …/messages?after=<cursor>` returns up to `limit` messages (default 100,
maximum 200) with `seq > after`, oldest first:

```json
{ "messages": [ … ], "lastSeq": 17, "hasMore": false }
```

Move the cursor to **`lastSeq`**, not to the `seq` of the last message returned.
Internal notes take a `seq` too, and a visitor never sees them, so the numbers
a visitor sees can skip. `lastSeq` covers the skipped numbers, so the same gap
does not trigger a catch-up again. When `hasMore` is true, ask again with
`after` set to the last returned `seq`.

A message (`widgetMessageSchema`) carries `author` (`visitor`, `agent`,
`system` or `ai`), plain `text` for every author, sanitised `html` for agent
replies and `null` for the visitor's own messages, `clientId` on the visitor's
own messages only, and `agent` only when the brand shows agents: `{ name,
title, avatarUrl }`, the public name, the job title in the contact's language
(English when there is no Arabic one, `null` when there is none) and a presigned
64 px photo link or `null` — the photo of the person who wrote this message,
which is the only way one reaches a visitor. The widget draws the photo in the
header and beside the message, and falls back to initials when the link has
expired. It has no field that could carry an internal note.

### Typing, read, queue, transcript

- **Typing** tells the agents the visitor is typing. Repeat `typing: true`
  while the visitor types. An indicator that is not repeated within
  `WIDGET_TYPING_TTL_MS` (6 s) counts as stopped.
- **Read** tells the agents the visitor has read up to `seq`.
- **Queue** returns `position`: 1 means next in line. It counts the
  unassigned, open `chat` conversations of the same department that joined
  the queue earlier. It is `null` once an agent holds the conversation, when
  the conversation is closed, and for an imported conversation nobody has
  continued. An imported conversation joins the queue at the customer's first
  live message in it, not at its historical creation date.
- **Transcript** emails this one conversation to the address given. The
  message comes from the brand's outbound email, holds no link that grants
  access, and goes through the outbox. It works only when the brand turned
  transcripts on (`unavailable` otherwise) and only for `chat` conversations
  (`read_only` otherwise). Each conversation allows three transcripts an hour.

### The assistant

When the brand turns auto-reply on for the widget (AI › Assistant, M7-06),
the assistant may answer a visitor's message before a person does. Its
messages arrive like any other, as `message` frames and in the catch-up, with
`author: "ai"` and an `ai` part:

```json
{
  "author": "ai",
  "text": "Card refunds show up 3 to 5 business days after we issue them [1].",
  "html": null,
  "ai": {
    "kind": "answer",
    "citations": [
      { "marker": 1, "title": "Refund timelines", "url": "https://help.example.com/en/articles/refund-timelines", "articleId": "0192c3f0-…" }
    ],
    "feedback": null
  }
}
```

- `text` is the answer alone; each `[n]` in it is a citation, and
  `citations` lists the sources by that number. They are public, published
  sources only (DOMAIN-RULES §5). Open an article with `articleId` in the
  client, or `url` in a browser when there is one.
- A citation may instead be one of the visitor's own records (M24-09): it has
  `record: { "type": "Order", "order": true }`, `title` is the record's number,
  `url` and `articleId` are `null`, and it is never a link. `order` says whether
  to word it "Based on your order" rather than "Based on your {type}".
- `kind: "handoff"` is the brand's handoff text: the assistant was not sure
  enough, and a person will answer. Draw it like an answer, without sources or
  feedback, then the handoff line.
- `recordsUnavailable: true` on a handoff says the visitor's records could not
  be checked. Draw its text as the handoff line itself, with no second line
  after it.
- `POST …/messages/:messageId/feedback` with `{ "feedback": "helpful" }` or
  `"not_helpful"` records "Was this helpful?" on an `answer`; the response is
  the message with `ai.feedback` set. Anything else is `not_found`.
- `POST …/handoff` is "Talk to a human": the assistant stops answering this
  conversation for good, and nothing it was still preparing is sent. The
  response is the conversation with `aiHandedOff: true`. Pressing it again
  changes nothing. Typing "talk to a human" (or the Arabic) does the same on
  the server.
- After a handoff, word the handoff line from [`hours`](#the-teams-hours),
  which the `POST …/handoff` response and the `conversation` frames carry.
  While `hours.open` is false and no person has replied since, the bundled
  widget draws "The team is away until Monday at 09:00 (Arabian Standard
  Time)" and "Your message is saved. A person will reply here when the team is
  back." in place of the ordinary "Connecting you with the team…" line. The
  day is "today", "tomorrow", the weekday within six days or else the date,
  counted in the team's zone, and a `nextOpenAt` of `null` reads "The team is
  away right now". At the opening, or once a person has replied, the ordinary
  line returns.
- `aiHandedOff` on the conversation, and on `conversation` frames, says the
  assistant has stepped back: by its own handoff, the visitor's request, or a
  person replying or taking the conversation. Offer "Talk to a human" only
  while the assistant's last message is an `answer` and `aiHandedOff` is not
  true.

A visitor is never told why the assistant is quiet: with auto-reply off, a
spent AI budget or no model configured, the chat is the ordinary chat, with
no `ai` messages and nothing marked as AI.

#### Answers from the visitor's records

An answer written from somebody's records is readable only while the visitor is
proven to be that person (DOMAIN-RULES §22).

- For anyone else the message arrives with `ai.hidden: true`, an empty `text`,
  `html: null`, no citations and `feedback: null`. Say it cannot be shown.
- **A realtime push never carries a record answer**: the `message` frame holds
  the hidden form for everybody. On receiving it, read the message with your
  own credential, `GET …/messages?after=<seq-1>&limit=1`, and draw what that
  returns. If the read fails, keep the place in the thread and offer to try
  again; a later catch-up does not return it unless you ask from before its
  `seq`.
- Feedback on an answer the visitor may not read is refused with `404`
  (`not_found`).

### Satisfaction card

M8-06. When an agent ends a `chat` conversation and the brand asks for ratings,
the conversation gets one card per close (`Widget/CSAT-EN`). Show it in place of
the composer until it is answered or skipped.

| Method and path | Body | Answer |
|---|---|---|
| `GET /conversations/:id/csat` | | `{ csat: widgetCsatSchema \| null }` |
| `POST /conversations/:id/csat` | `{ rating: 1–5, comment?: string ≤ 1000 }` | `{ csat }` |
| `POST /conversations/:id/csat/skip` | | `{ csat }` |

`csat` is `{ conversationId, state, rating, comment, skippedAt }`, `state` one of
`open`, `rated`, `skipped` (nothing recorded; do not offer the card again) and
`expired` (30 days passed). It is `null` while the conversation is open, has no
survey yet, or is not a `chat` conversation. A rating is recorded once: a second
`POST` answers the card as it stands. Each change is also pushed to the
conversation's room as a `csat` event, so a card answered on one device is not
offered on another. Read the card over REST when you load an ended
conversation: the survey is created by the worker just after the close, so the
`csat` event may arrive after the `conversation` event that ended it.

#### Proving an email with a code

For a visitor who is not signed in, the assistant may post a message with
`ai.kind` `email_offer` (the widget draws the email field under its words) or,
after a confirmed address with nothing to find, `email_no_records` (another
email, or a person). Both are ordinary AI messages in the thread.

| Route | Body | Answers |
|---|---|---|
| `POST …/conversations/:id/email-code` | `{ "email": "…", "locale": "en" \| "ar" }` | `sent` for every well-formed address, or `handed_off` when the conversation has no codes left |
| `POST …/conversations/:id/email-code/confirm` | `{ "code": "123456" }` (spaces and Arabic-Indic digits accepted) | `confirmed`, `wrong`, `exhausted`, `expired` or `handed_off` |

Both take the visitor's credential and answer `{ outcome, conversation }`. They
answer `409` when no step is open, `429` over the visitor or IP limit and `404`
for a conversation the visitor may not write to.

- While a code waits, the conversation carries
  `emailCode: { email, expiresIn, triesLeft }`, so a reload or a second tab
  shows the code field. `expiresIn` is the seconds left when the answer was
  written; count them on your own clock. A realtime `conversation` frame never carries it: keep
  what you hold.
- A confirmation is a system message with `event: "email_confirmed"`. It never
  names the address. Read the thread again from before the first hidden answer.
- An answer proven by a code, read without a live proof for that address, has
  `ai.hidden: true` and `ai.confirmEmail: true`. Show "Confirm your email again
  to see this answer." with the same two routes.

## Help center

The widget's help center modes read the brand's help center (M5-10). Every
route here needs the visitor's credential and answers **public** articles only:
published, public, of a help center that is not internal-only. An internal or
draft article is `not_found`, the same as one that does not exist.

| Method and path | Query | Response |
|---|---|---|
| `GET /articles` | `widgetArticleSearchQuerySchema`: `q` (1–200), `locale`, `limit` (1–20, default 10), `purpose` (`search` or `suggest`) | `widgetArticleSearchSchema` |
| `GET /articles/:articleId` | `widgetArticleQuerySchema`: `locale`, `searchId` (optional) | `widgetArticleSchema` |

```json
{
  "articles": [
    {
      "id": "0192c3f0-…",
      "title": "Refund timelines",
      "excerpt": "We issue your refund as soon as the return reaches our warehouse …",
      "section": "Refunds",
      "url": "https://help.example.com/en/articles/refund-timelines"
    }
  ],
  "searchId": "0192c3f1-…"
}
```

- **Search** matches whole words in the language's own stemming (`english` or
  `arabic`), the last word as a prefix, and article titles through typos. A
  title match ranks above a body match. An article with no version in
  `locale` is searched, and answered, in the brand's default language.
- `excerpt` is plain text: the words around the match, or the article's
  description in the config's list. Escape it before you put it in a page.
- `url` is the article on the brand's help center domain, or `null` while the
  brand has none. Offer "Open in help center" only when it is set.
- `purpose: 'search'` is a visitor's search. The api writes it to the brand's
  search log (the query, the language, how many articles it found; never who
  asked) and answers its `searchId`. `purpose: 'suggest'` is for suggestions
  while a chat message is typed: searched the same way, not logged, and
  `searchId` is `null`.
- **Opening an article** counts one view for this visitor per article per day.
  Send the `searchId` of the search it was found by, and the Insights tab
  counts that search as "opened a result".
- The article's `bodyHtml` was sanitised when it was saved. It runs on the
  customer's origin, so sanitise it again before you render it, as the bundled
  widget does. `readingMinutes` counts 200 words a minute; `updatedAt` is when
  the version was last published.

## Attachments

The widget uses the ticket attachment pipeline ([attachments.md](attachments.md)).
The brand's content policy is checked at presign, at confirm and again in the
worker.

1. `POST /conversations/:id/attachments` with `attachmentPresignRequestSchema`
   (`kind`, `mime`, `size`, `fileName`). The response has `attachmentId`, `url`,
   `headers` and `expiresAt`.
2. `PUT` the bytes to `url` with `headers` exactly as given. The headers are
   part of the signature.
3. `POST /conversations/:id/attachments/:attachmentId/confirm`. The response is
   `widgetAttachmentSchema`.
4. Send a message with the id in `attachmentIds`.

`GET /conversations/:id/attachments/:attachmentId?variant=original` returns
`{ attachment, url, expiresAt }`, a short-lived download URL. The api issues it
only for the visitor's own uploads and for files on public replies of a
conversation the visitor may read.

## Realtime: the `/widget` socket

Socket.IO v4, namespace `/widget`, path `/socket.io`, on the api's host:

```js
io('https://support.example.com/widget', {
  path: '/socket.io',
  transports: ['websocket'],
  auth: { brandId, visitorSecret },
  extraHeaders: { Origin: 'https://app.example.com' }, // native clients only
});
```

- **Handshake.** The `auth` object must match `widgetHandshakeSchema`, and the
  handshake passes the same origin, credential and address checks as REST. A
  refusal reaches `connect_error` with `err.data.code` set to one of the
  [error reasons](#errors).
- **On connect** the socket joins the brand's visitors room and receives one
  `presence` event.
- **When a visitor stops being who they were**, the server disconnects every
  socket that visitor has open, and ends every [SSE stream](#realtime-fallback-sse)
  they have, on every replica (`disconnect` reason `io server disconnect`; a
  stream just ends). This happens when `POST /session` arrives with no
  valid [signed identity](#signed-identity) for a visitor that had one, or
  with another person's. Conversation rooms are judged once, at
  `conversation:join`, so without this a second tab of someone who signed out
  would keep receiving the replies. Reconnect and `conversation:join` again, or
  open the stream again; the access is judged afresh. A `not_found` there means
  the conversation is no longer this visitor's: the widget drops it from the
  page and shows its start. It also disconnects the browser that opened a chat
  when that chat's customer first writes in it signed in from another one.
  Socket.IO does not reconnect after a server disconnect by itself; the widget
  does so two seconds later.
- Every client event takes an **acknowledgement**, `{ ok: true, data }` or
  `{ ok: false, error: { code, message } }`. A handler never throws. Every
  event goes through the checks again, so a brand that removes an origin
  refuses the next event without waiting for a reconnect.

| Client → server | Payload | Ack `data` |
|---|---|---|
| `conversation:join` | `{ conversationId }` | `{ conversationId, lastSeq }` |
| `conversation:leave` | `{ conversationId }` | `{ conversationId }` |
| `message:send` | `{ conversationId, message: widgetSendRequestSchema }` | `widgetSendResponseSchema` |
| `typing:set` | `{ conversationId, typing }` | `{ conversationId }` |
| `message:read` | `{ conversationId, seq }` | `{ conversationId }` |

`conversation:join` runs the same ownership check as
`GET /conversations/:id`. After joining, the socket immediately receives a
`queue` event. Compare the ack's `lastSeq` with your cursor, and catch up over
REST if it is higher. `message:send` is the REST send: it uses the same
`clientId` dedupe and the same `seq`.

Every server event is wrapped in an envelope `{ seq, at, data }`. `seq` is set
on `message` events and `null` on all others.

| Server → client | `data` |
|---|---|
| `message` | `widgetMessageSchema` |
| `receipt` | `{ conversationId, kind: "delivered" \| "read", seq }` |
| `typing` | `{ conversationId, typing, agentName }` |
| `presence` | `{ agentsOnline, agents }`, as in [`GET /availability`](#configuration) |
| `queue` | `{ conversationId, position }` |
| `conversation` | `{ conversationId, state: "open" \| "closed", continuedById, aiHandedOff, hours }`; the schema makes `aiHandedOff` and `hours` optional so a client built before them still parses, and the api always sends both |
| `csat` | `widgetCsatSchema`: the [satisfaction card](#satisfaction-card) appeared or changed |

On a `message` event:

- If `seq` is at or below your cursor, you already hold it; ignore it.
- If `seq` is exactly `cursor + 1`, apply it and advance the cursor.
- If `seq` is higher than that, apply it, then catch up over REST from your
  old cursor.

After every reconnect, catch up over REST before you trust the socket.

The bundled widget
([`apps/widget/src/transport/remote.ts`](../../apps/widget/src/transport/remote.ts))
is a reference client for all of this. It also treats the browser's `offline`
event as a disconnect and its `online` event as a reconnect, so a dropped
network is noticed at once rather than after the socket's ping timeout, and
messages written meanwhile go out, with their `clientId`, as soon as it is
back.

## Realtime fallback: SSE

When a network will not carry a WebSocket, use
`GET /stream?conversationId=<id>&after=<cursor>`. The bundled widget switches
to it after three failed connects.

- `EventSource` cannot send an `Authorization` header, so read the stream with
  `fetch` (or your platform's streaming HTTP client) and send the usual
  headers.
- Frames are standard SSE, `event: <name>` and `data: <envelope JSON>`, with
  the same names and envelopes as the socket. The stream starts with
  `retry: 2000`, then every visible message after `after` (up to 200), then
  one `presence` event, then live events. Lines that start with `:` are
  heartbeats.
- The stream carries notifications only. Send messages, typing and read
  receipts over REST.
- The server closes the stream after `WIDGET_SSE_MAX_AGE_MS` (5 minutes), or at
  once when the visitor [stops being who they were](#realtime-fallback-sse)
  (a `POST /session` that drops or changes the signed identity). Reconnect with
  your current cursor. If the initial burst reached 200
  messages, catch up over REST, because the stream does not page.

## Throttles

| Rule | Limit | Keyed by |
|---|---|---|
| any widget request (REST, handshake) | 300 per 5 minutes | brand and client address |
| new visitors (`session` without a known secret) | 30 per 10 minutes | brand and client address |
| `identity/verify` | 10 per 10 minutes | brand and client address |
| writes: start, send, upload, transcript | 30 per minute | visitor |
| every event on the `/widget` socket | 120 per minute | visitor |
| transcripts | 3 per hour | conversation |

The client address is the one the api resolves under
[`TRUST_PROXY`](configuration.md#trust_proxy), for the handshake as for REST:
behind a proxy the setting names it is the visitor's from `X-Forwarded-For`,
and otherwise the connection's own. So a visitor's REST calls and handshakes
spend one budget, and visitors behind the same proxy each have their own.

Events on a socket that has already passed the handshake do not count against
the per-address rule again. Each one spends the per-visitor socket budget
instead, whichever event it is (`conversation:join`, `conversation:leave`,
`message:send`, `typing:set`, `message:read`), across every socket the visitor
has open and every api replica. The budget is spent before the payload is
parsed, so malformed events count too. An event over it is answered
`{ ok: false, error: { code: 'rate_limited' } }`, the socket stays open, and
REST requests are unaffected. A `message:send` also still counts against the
write rule. A throttled request gets `rate_limited` (429). Back off and retry.

Every refusal is counted in `rate_limit_refusals_total{bucket="widget-socket-event"}`
([operations](operations.md#what-is-measured)).

## Constants

| Name | Value |
|---|---|
| `WIDGET_API_PREFIX` | `/api/widget` |
| `VISITOR_AUTH_SCHEME` | `Visitor` |
| `WIDGET_NAMESPACE` | `/widget` |
| `SIGNED_IDENTITY_WINDOW_SECONDS` | 300 |
| `WIDGET_MESSAGE_TEXT_MAX` | 10,000 |
| `WIDGET_MESSAGE_PAGE_MAX` | 200 |
| `WIDGET_PRECHAT_VALUE_MAX` | 2,000 |
| `WIDGET_SEND_TIMEOUT_MS` | 10,000 |
| `WIDGET_SSE_MAX_AGE_MS` | 300,000 |
| `WIDGET_TYPING_TTL_MS` | 6,000 |
| `WIDGET_ARTICLE_SEARCH_MAX` | 20 |
