# Contacts and accounts

How Helpdock decides that two messages came from the same person, what it does
when it is not sure, and what happens when somebody asks to be forgotten.

Shipped by **M1-04**. The rules come from
[DOMAIN-RULES §4](../planning/DOMAIN-RULES.md#4-identity-and-conversation-ownership)
and [§11](../planning/DOMAIN-RULES.md#11-data-lifecycle); the scope rules come
from [§1.2](../planning/DOMAIN-RULES.md#12-scope-rules). Where this guide and
those disagree, those win.

## The model

```
accounts      one customer company per brand; a name, an optional email domain
  └── contacts        one person per brand
        ├── contact_identities   how that person is recognised
        ├── contact_notes        what agents wrote about them
        ├── contact_duplicate_suggestions   "these two might be the same"
        └── contact_merges       a merge and exactly what it moved (M1-13)
```

All six tables are **brand-scoped and never department-scoped**. An Agent may
open any contact in the brand; what they may not see is the *tickets*, and the
timeline says how many are hidden rather than pretending they do not exist
(DOMAIN-RULES §1.2).

A contact carries a name, an optional account, an optional language and
timezone, an optional customer id (`external_id`, the brand's own reference),
a `custom` JSON object for the brand's contact fields, and a note count.
`locale` and `timezone` are nullable because "we have not been told" is a
different fact from "English, UTC": a null falls back to the brand's defaults.

### The contact form and card

Creating and editing a contact use one form: two columns from 600 px of width,
one below. The brand's own contact fields
([Custom fields](ticketing-settings.md#custom-fields)) are under **More details**,
in the order Settings lists them; the section is absent when there are none, and
an Agent is not shown a hidden field. A field with more than ten options is
searched by name or code, and a country by its name in either language or by
its code.

A required field is marked "(required)" and checked when a contact is created:
the form says what is missing under the field and moves focus to the first one.
Editing sends only the values that changed, so an older contact that lacks a
required value can still be saved; a required value cannot be cleared. If the
list of fields cannot be loaded, the form says so and still saves the built-in
details.

The contact's **Details** card shows the same values, an option with its code and
a country by name, with a dash where there is nothing. A brand may give
"Customer id" its own name, which the contact screens then use, for that kind
of identifier too. Import mapping and the API keep the default name.

When a search on the contact list finds somebody by one of these fields, the
second line of the row says which, for example "Pilgrim number: 1447-00312".
The new-ticket contact picker and **Merge with** do the same.

## Identities

An identity is one way of recognising a person: an `email`, a `phone`, a
Telegram `chat_id`, a widget `visitor` id, the brand's own `external` user id, or
the id a Meta platform gives them: a `whatsapp` business-scoped user id, a
`messenger` page-scoped id or an `instagram` account-scoped id.

**The value is always normalised before it is stored.** That is the whole
mechanism: `contact_identities` is unique on `(brand_id, kind, value)`, so two
spellings of one address have to collide or one person becomes two contacts.
`packages/schemas/src/contact.ts` is the single place that decides what
normalised means, because the admin, the api and the widget all have to agree.

| Kind | Normalised to |
|---|---|
| `email` | trimmed, lower-cased, validated |
| `phone` | E.164, international format only ([ADR 0008](../decisions/0008-phone-normalisation.md)) |
| `telegram` | the chat id as digits (negative for a group) |
| `visitor` | the issued UUID, lower-cased |
| `external` | trimmed, never case-folded — the brand chose the spelling |
| `whatsapp`, `messenger`, `instagram` | trimmed, letters, digits and `. _ : -` only. WhatsApp: the user id as Meta sends it (`US.13491208655302741918`); Messenger and Instagram: `<account id>:<customer id>`, because both ids are scoped to the Page or account |

Arabic-Indic (`٠١٢…`) and Eastern Arabic-Indic (`۰۱۲…`) digits become Latin
first, so a number typed on an Arabic keyboard is the same number.

The same identifier may belong to **different people in different brands**: the
unique index is per brand, because two brands of one deploy must not learn about
each other's customers.

### Verified or not

> An identifier someone types is a hint, not proof. — DOMAIN-RULES §4

| Identifier | Verified when | Auto-merge |
|---|---|---|
| Email | An inbound email arrived from it, or a magic link sent to it was clicked | Yes |
| Telegram chat id | Always (it comes from the Bot API) | Yes |
| WhatsApp business-scoped user id, Messenger page-scoped id, Instagram-scoped id | Always (they come in a webhook Meta signed) | Yes |
| Signed `external_id` | Always (HMAC) | Yes |
| Visitor id | Always (the server issued it) | Yes |
| Phone | **Only as the `wa_id` of a WhatsApp message** (source `whatsapp.cloud`, M10-03); never when an agent or a form typed it. Helpdock sends no SMS | No: a number two contacts both proved is suggested as a duplicate, not merged — see below |
| Email typed into a form | Never | No; suggests a duplicate |

A caller never says whether an identifier is verified; it says **where it came
from**, and `isVerifiedIdentity(kind, source)` answers from the table above
(`IDENTITY_SOURCE_RULES` in `packages/schemas/src/identity-rules.ts`, M1-13):

| Source | Kinds | Verified |
|---|---|---|
| `email.inbound`, `email.magic_link`, `portal.sign_in` | email | yes |
| `telegram.bot` | telegram | yes |
| `whatsapp.cloud` | whatsapp, **phone** | yes |
| `messenger.page` | messenger | yes |
| `instagram.account` | instagram | yes |
| `widget.signed` | external | yes |
| `widget.visitor` | visitor | yes |
| `widget.form` | email, phone | no |
| `email.cc`, `email.unauthenticated` (an inbound `From` the receiving server reported as not matching it) | email | no |
| `agent`, `import` | any | no |

Nothing an agent types is verified, and one source alone verifies a phone number:
`whatsapp.cloud`, because WhatsApp checked the SIM and Meta signed the webhook
that carries the `wa_id`. A kind the source cannot produce — a phone number
"from the Bot API" — throws a `TypeError`, as a programming error rather than a
request the api declines.

### The seam every channel uses

`findOrCreateContactByIdentity(tx, brandId, { kind, value, source }, options)`
in `apps/api/src/contacts/identity.ts` is the one function that turns "a message
arrived from X" into a contact row. M2 (email), M4 (widget), M6 (Telegram) and M10 (Meta)
all call it, inside their own transaction, so the contact and the domain change
commit together.

**Auto-merge happens only when both sides of the match are verified**
(DOMAIN-RULES §4.4):

| The claim is | Another contact holds it | What happens |
|---|---|---|
| verified | verified | that contact is returned |
| verified | unverified | **a new contact takes the identifier**, verified, plus a duplicate suggestion |
| unverified | either | **a new contact**, plus a duplicate suggestion |
| either | nobody | a new contact holding the identifier |

The middle rows are the point. Matching on a typed address would let anybody
who knows it walk into that person's history through a pre-chat form, and would
equally let a typed address pull a real inbound email into the typist's
contact. So a hint on either side becomes a suggestion, and an agent decides.
When the claim is proof and the holder's is a hint, the identifier moves to the
contact that can prove it, because the unique index allows one holder.

**A second proven identifier on a contact already found** goes through
`attachVerifiedIdentity(tx, brandId, contactId, claim)`, next to the seam. A
WhatsApp message arrives with the business-scoped user id (the contact is found
or made on that) and usually the customer's number, `wa_id`, which is recorded
on the same contact as a verified `phone`. The contact is already settled, so
where the seam would return the other holder, this cannot, and merging two
contacts is an agent's decision, never something a webhook does:

| Who holds the number | What happens |
|---|---|
| nobody | it is recorded on this contact, verified |
| this contact, typed | it is marked verified |
| this contact, proven | nothing |
| another contact, typed (an agent typed it before the customer wrote) | it **moves** here, verified, and the pair is suggested as duplicates (`phone`) |
| another contact, proven | nothing moves; the pair is suggested as duplicates and the event is logged |

A customer who has adopted a WhatsApp username may withhold their number: the
message has a user id and no `wa_id`, and the contact has no phone. When
WhatsApp reports that a customer's number changed (`user_changed_number`), the
new number becomes the contact's verified phone, the old one is taken off, and
a line in the open ticket says so.

## Duplicates

A suggestion names two contacts and **why** they were suggested:

| Reason | Raised when | The pill says |
|---|---|---|
| `email` | an unverified email matched another contact's | email typed in a form |
| `phone` | a phone number matched: typed on one side (an agent or a form), or proven by WhatsApp on both | same phone |
| `telegram`, `visitor`, `external`, `whatsapp`, `messenger`, `instagram` | that identifier matched with one side unverified | same … |
| `similar_name` | a contact landed under an account where another contact's name reads alike (pg_trgm `similarity` ≥ 0.4) | similar name |

It is raised **once per pair, in either direction**: a third form submission
from the same address is not a third opinion, and a dismissed pair is never
raised again, whichever of the two is discovered first next time.

The contact screen shows the suggestion under the identifiers — in a card of its
own when there is more than one — with two actions:

- **Not the same** dismisses it (`POST …/duplicates/:suggestionId/dismiss`).
- **Merge…** opens the merge dialog below.

The contact list counts the open suggestions and links to the filtered list
(`/contacts?duplicates=true`). A suggestion whose other contact has been merged
away is hidden until that merge is undone.

## Identity rules and merging (M1-13)

The agent chooses **which contact survives** — its name and details are kept —
and the other is folded into it:

- The survivor's **profile values** are kept, Customer id and
  [custom fields](#custom-fields) included. The merged contact's are **not**
  copied, even into a field the survivor has left empty.
- **Identifiers** move to the survivor **as they are**. Verification never
  upgrades by merging: a typed address stays "unverified" beside a proven one,
  because a merge is an agent's judgement, not proof.
- **Notes** move too.
- **Every ticket** moves, including tickets in departments the agent cannot see
  — a contact is brand-scoped, and leaving the hidden half of somebody's history
  on a contact nobody can find would split the person in two. The dialog's
  ticket counts include those hidden tickets (DOMAIN-RULES §1.2 lets a count be
  shown). **Tickets are not merged with each other**; that is M1-09's.
- The merged contact **stays as a row** with `merged_into_id` set. Lists and
  lookups skip it, every write to it answers `merged` (409), and opening it in
  the admin goes on to the survivor.
- One `contact_merges` row records exactly which identifiers, notes and tickets
  moved, and an audit entry `contact.merged` records the counts — never an
  identifier's value.

**Undo** is offered in the toast after the merge and in a banner on the survivor
for 24 hours. It moves back exactly what the merge moved — a ticket the survivor
gained since stays — reopens the suggestion the pair came from, and writes
`contact.merge.undone`. It is refused with `merge-expired` after 24 hours or a
second time, and with `merge-blocked` once the survivor has itself been merged
into somebody else or either contact has been erased.

An **erased** contact cannot be merged (`anonymised`), and a merged contact
cannot be erased (`merged`); undo the merge first.

**Merge with any contact** (M1-15 part 2). A merge starts from a duplicate
suggestion or from the contact's ⋯ menu › **Merge with…**, which opens a
picker (panel 5 of `Admin · view dialogs`). The picker searches with
`GET /contacts?mergeable=true`, which leaves out erased contacts, and it never
offers the contact itself. Merged contacts are never listed anyway. **Continue**
hands the pair to the same Merge contacts dialog a suggestion opens, and the
survivor is chosen there. The ⋯ menu also holds **Anonymise**, for Admins only.
A Viewer sees the button disabled, and an erased contact offers neither entry.

## Erasure

"Anonymise contact" implements DOMAIN-RULES §11's privacy request.

- **Admin only**, in the brand the contact belongs to. `contact:write` buys an
  edit; this is not an edit, and the service refuses any other role with
  `anonymise-forbidden`.
- The **row survives**. Tickets, messages and audit rows point at it, and a
  deleted row would turn a history into ids nobody can explain.
- The name becomes `Erased contact`; the account, customer id, language,
  timezone and custom fields are cleared; the notes are deleted.
- Every identifier's value is replaced by `erased:<kind>:<digest>`, where the
  digest is derived from the **contact id**, not from the value. Nobody holding
  the digest can confirm a guessed address by hashing one of their own.
- Their portal sessions are deleted, with every sign-in link for them, for contacts merged into them, or for an address they hold.
- Any open duplicate suggestion naming them is dismissed. An erased contact is
  not a merge candidate, and a suggestion left open would keep offering somebody
  else's screen a link to a person who has been erased.
- The audit row records counts and kinds — how many identifiers, which kinds,
  how many notes — and **no value of any kind**.
- The **files they sent** are deleted: every attachment they uploaded and every
  attachment on a message they wrote. The rows go in the erasure's transaction;
  the objects are queued through the outbox and deleted by the worker (M1-14).
- The **channel ids** of the messages they wrote (`external_message_id`) are
  cleared, and on their emails the stored header strip loses the sender's name
  and address and the stored `References` (a reply aimed at such an email is
  refused as gone). The messages themselves stay, still attributed to the erased contact,
  and the bodies are kept under the brand's
  [retention](data-retention.md).
- **Copies in other tables** go with them (ASVS 8.3.2):
  - their **Telegram chats** are deleted (the chat id and the `@username`), so a
    later message from that chat files a new contact, and the chat id on a
    Telegram reply already queued for them is replaced by the same digest as
    their identifier, so that reply fails instead of reaching the person;
  - their **WhatsApp, Messenger and Instagram conversations** are deleted (the
    platform's id for them, their number, profile name and `@username`), and the
    replies delivered through them with them, so a reply still queued finds no
    delivery and sends nothing; a later message from the same id files a new
    contact;
  - the **prompt, answer and redaction map** of every AI call on their tickets
    are cleared (the map pairs each placeholder with the email, phone, card or
    IBAN it replaced, and a prompt can hold records read from a
    [connected system](connections.md)); the counts and cost stay;
  - the **webhook deliveries** that carry their data (their `contact.created`,
    their tickets' events and the survey on their tickets) are deleted from the
    delivery log, pending ones included. A receiver that already got them still
    has them.
- The audit row also carries `attachmentCount`, `messageCount`,
  `telegramChatCount`, `metaConversationCount`, `aiCallCount` and
  `webhookDeliveryCount`.
- An erased contact is immutable afterwards: every write answers
  `anonymised` (409). `contacts.anonymised_at` is the marker: anything that
  matches contacts — duplicate suggestions, the merge of M1-13 — skips a row
  where it is set.

The screen asks for the person's name to be typed before the Anonymise button
wakes up, and only an Admin is offered the button at all.

There is no undo.

## Imported profiles (M11, in development)

Migration loading reuses contacts by normalized email/phone within the brand and
logs the match. New imported identifiers are unverified; an existing identifier
keeps its verification. Conflicting owners are blocked instead of merged. Existing
local names and custom fields stay intact. Company matching considers the primary
and retained source domains; extra company domains/notes and unsupported profile
values are retained as private imported details, outside normal response fields.

Source pointers follow manual contact merges when resolving their current target,
without changing the original pointer needed by undo. Erasure clears retained
import details and linked staged customer records, including merged ancestors.
Repeated imports cannot recreate an erased source profile. Each erased profile
identifier receives a distinct placeholder even when several addresses share one
kind; channel-trace placeholders keep their previous per-contact contract.

This describes the loader foundation. The complete import wizard and connector
work is still in development.

## Export

The other half of a privacy request (ASVS 8.3.2):
`GET /api/brands/:brandId/contacts/:contactId/export` answers one JSON document,
downloaded as `contact-export.json`, with everything the brand holds about the
person that is theirs to have:

- the contact — name, timezone, customer id, custom fields, every identifier,
  and when it was erased if it was;
- every ticket filed for them, oldest first, with its reference, subject,
  channel, status and dates;
- in each, the conversation as they saw it — public replies, AI answers and
  system lines, in order — and the files on each message, by name, type and
  size, with the api path that issues a short-lived download link for an
  authorised caller (the presigned link itself would be dead before the export
  was read).

Internal notes, on tickets or on the contact, are the team's working papers and
are left out. Only an Admin of the brand may export (`export-forbidden`
otherwise), as only an Admin may erase, and every export writes a
`contact.exported` audit row with the number of tickets and messages and none of
their contents. There is no button for it yet: the contact screen's artboards
have none, so it is an API call until they do.

## Customer portal (M21-06)

The [customer portal guide](customer-portal.md#who-sees-what-and-how-to-change-it) says what these control.

- An **account** page has a **Customer portal** section: whether members see only their own tickets, managers see the company's, or everyone does, plus the **Company manager** mark per member.
- The **Company manager** mark is reset to member whenever a contact's account changes or is removed, by any route (M21-08). A merge and its undo change no contact's account, so no mark.
- A merge signs the merged contact out of the portal; erasing or removing a verified email address signs out the sessions that stood on it ([what ends a session](customer-portal.md#sessions)).
- A **contact** page has a **Customer portal** card: sign-in state, what the person sees and why, their sessions and **Sign out everywhere**. It is hidden for an erased contact.

## Custom fields

A brand's contact fields ([ticketing settings](ticketing-settings.md#custom-fields))
are values in the contact's `custom` object, checked against the definitions on
every write (M23-01).

- `POST /contacts` accepts `custom`. A request that sends it, even empty, has to
  fill the required fields. A request without it is accepted as before, and a
  contact made from a channel or an import is never refused for a missing field.
  A value an import does carry still has to fit its field.
- A required field hidden from Agents is not asked of an Agent.
- `search` also matches text, long text, number, email and link values, options
  by their text or code, and countries by their name in English or Arabic or by
  their code. Dates, checkboxes and people are not searched.
- For an Agent or a Viewer, and for `GET /api/v1/contacts`, the search leaves out
  the fields hidden from Agents, so a match cannot reveal one. The contact itself
  still carries every value: **Visible to agents** hides a field, it does not
  protect it.
- A list row has `matchedField: { key, value }` when the search matched a custom
  field and neither the name nor the primary identifier already contains the
  term; otherwise `null`.

Custom values are not indexed: like the name, they are matched by reading the
brand's contacts.

## The brand's name for Customer id

A brand may call `external_id` by its own name (M23-02), in English and Arabic,
up to 120 characters each. `GET /api/brands/:brandId/custom-fields` returns it as
`customerIdLabel: { en, ar }`, and
`PATCH …/custom-fields/customer-id-label` writes it (`ticketing:manage`,
audited). A reader sees the label of their language, then the other language's,
then "Customer id". The name `externalId` does not change in the API, exports or
imports.

## Permissions

| Action | Needs |
|---|---|
| Read contacts, accounts, timeline, portal access | `contact:read` — every role, Viewer included |
| Create, edit, add or remove an identifier, note, dismiss a duplicate, merge, undo a merge, set an account's portal visibility and managers, sign a contact out of the portal | `contact:write` — Admin, Team Leader, Agent |
| Erase a contact | `contact:write` **and** the Admin role in that brand |
| Export a contact | `contact:read` **and** the Admin role in that brand |

## API

All routes are under `/api/brands/:brandId`, and all of them run in that brand's
tenant transaction.

| Route | Declaration | Answers |
|---|---|---|
| `GET /contacts` | `contact:read` | The list. `search` (name, identifier, customer id or [custom value](#custom-fields)), `accountId`, `hasOpenTickets`, `tag`, `duplicates`, `mergeable` (`true` leaves out erased contacts), `cursor`, `limit`. |
| `POST /contacts` | `contact:write` | Creates one, with any identifiers and `custom` values given. 409 if an identifier is taken. |
| `GET /contacts/:contactId` | `contact:read` | The contact, its identifiers, account, notes, duplicate suggestions and stats. |
| `PATCH /contacts/:contactId` | `contact:write` | Name, account, language, timezone, customer id, `custom`. |
| `GET /contacts/:contactId/timeline` | `contact:read` | `{ items, notes, visibleCount, hiddenCount }`: the newest 50 tickets the caller may see, deleted and spam ones left out, each with its status name and `statusId`; how many they may see in all; and how many are hidden from them. |
| `POST /contacts/:contactId/identities` | `contact:write` | Adds one, normalised. |
| `DELETE /contacts/:contactId/identities/:identityId` | `contact:write` | Removes one, never the last. |
| `POST /contacts/:contactId/notes` | `contact:write` | Adds a staff-only note. |
| `POST /contacts/:contactId/duplicates/:suggestionId/dismiss` | `contact:write` | "Not the same". |
| `GET /contacts/:contactId/export` | `contact:read` + Admin | The export above, as a download. |
| `POST /contacts/:contactId/anonymise` | `contact:write` + Admin | The erasure above. |
| `GET /contacts/:contactId/merge-preview?otherContactId=` | `contact:read` | Both sides with their ticket counts (hidden ones included, deleted and spam ones left out) and the identifiers after a merge. |
| `POST /contacts/:contactId/merge` | `contact:write` | `{ mergedContactId, suggestionId? }`: folds that contact into this one. Answers this contact. |
| `POST /contacts/:contactId/merges/:mergeId/undo` | `contact:write` | Takes the merge back within 24 hours. |
| `GET /accounts` | `contact:read` | The companies, with contact counts. |
| `POST /accounts` | `contact:write` | Creates one. 409 if the domain is taken. |
| `GET /accounts/:accountId` | `contact:read` | The account and the people filed under it. |
| `PATCH /accounts/:accountId` | `contact:write` | Name and domain. |
| `GET /accounts/:accountId/portal` | `contact:read` | `{ visibility, members }`, each member with `contactId`, `name`, `email`, `role` and `lastSignInAt`. |
| `PUT /accounts/:accountId/portal` | `contact:write` | `{ visibility, managerContactIds }`; every id must be a contact of the account. |
| `GET /contacts/:contactId/portal` | `contact:read` | `{ signedIn, signsInWith, sees, seesBecause, sessions }`; a session is `id`, `userAgentFamily`, `lastSeenAt`, `host`. |
| `POST /contacts/:contactId/portal/sign-out` | `contact:write` | Ends every session. Answers `{ ended }`. |

**Pagination is a keyset, not an offset.** `nextCursor` is the last id of the
page; ids are UUIDv7 and therefore time-ordered, so a contact created while
somebody is paging does not shift the rows under them.

A refused action answers with the usual error body plus a `contact` block:

```json
{
  "error": {
    "code": "conflict",
    "message": "That identifier already belongs to a contact in this brand",
    "requestId": "…",
    "contact": { "reason": "identity-taken" }
  }
}
```

`reason` is one of `identity-taken`, `identity-invalid` (with a `problem` that
says how), `last-identity`, `anonymise-forbidden`, `export-forbidden`, `anonymised`,
`domain-taken`, `merged`, `merge-self`, `merge-expired` or `merge-blocked`. The admin turns the code into a sentence; no English crosses the
boundary. None of the messages repeats the identifier that was refused, because
"that address is taken" told to a stranger who is guessing addresses is an
enumeration oracle.

## Where the ticket numbers come from

Nothing in `apps/api/src/contacts/` knows the ticket schema. Both ticket-shaped
answers arrive through interfaces declared in
`apps/api/src/contacts/providers.ts`:

- `TicketStatsProvider` — open and total counts, CSAT, average first reply, last
  ticket date, per contact. It takes a whole page of contacts at once, because
  fifty rows must not be fifty queries.
- `ContactTimelineProvider` — the newest 50 tickets this viewer may see,
  `visibleCount`, how many they may see in all, and `hiddenCount`, the
  DOMAIN-RULES §1.2 count of the ones they may not. The contact page's "N
  tickets you can see" and the ticket screen's Previous tickets
  ([tickets guide](tickets.md#previous-tickets-on-the-contact-card)) both read
  `visibleCount`, so neither stops counting at the page.

M1-04 shipped first and its implementations answered "none yet". M1-02
implements both in `apps/api/src/tickets/contact-providers.ts` and passes them
to `ContactsModule.forRoot`; nothing in `contacts/` changed.

Four things are worth knowing about the real ones:

- **Both read through the request's own transaction**, so the timeline and the
  counts are department-scoped like everything else: "an agent viewing a contact
  timeline sees only the tickets they are allowed to see" (§1.2).
- **A deleted ticket is in none of it.** DOMAIN-RULES §2.2 hides a soft-deleted
  ticket from all views, so the timeline's items, `visibleCount` and
  `hiddenCount`, the contact list's open and total counts, its CSAT and the
  "Has open tickets" filter all skip it (fixed in 1.0.1; 1.0.0 counted it).
- **Nor is spam.** A ticket marked as spam is not something the contact asked,
  so the same reads skip a ticket whose status is the brand's Spam (since
  1.0.2; 1.0.1 listed it). Marking it "Not spam" brings it back. The ticket
  list still shows spam under its Spam status. A merged ticket stays: it is
  part of the contact's history, listed with its Merged status.
- **`hiddenCount` cannot come from a scoped read** — a row the policy hides is a
  row no scoped query can count. It comes from `helpdock_contact_ticket_count`,
  which turns `app.all_departments` on for the duration of one call and leaves
  `app.brand_ids` alone. So it looks past the *department* predicate and not
  past the brand one: another brand's rows stay invisible to it exactly as they
  are to every other read, and it counts them as zero rather than raising. It
  runs with the caller's own rights — row-level security here is `FORCE`d, which
  binds the table owner too, so `SECURITY DEFINER` would buy nothing and cost an
  audit — and it returns a *number*, so there is no row for it to leak. The
  agent learns that history exists and nothing about what is in it.

`csat` and `averageFirstReplySeconds` are still null: CSAT is M1-12 and the
first-response clock is M3-02, and a zero would read as "rated badly" and
"answered instantly" rather than "not measured yet".

`withOpenTickets` answered `null` while it could not answer, and the "Has open
tickets" filter then narrowed nothing — a chip that hid every row would look
like a broken list rather than an honest zero. It answers a real list now.

## Configuration

| Setting | Default | What it does |
|---|---|---|
| `contacts.defaultCallingCode` | empty | Country calling code prefixed to phone numbers typed without one, for example `49`. Empty refuses them instead (ADR 0008). |

It is declared `scope: 'brand'`, so it becomes a per-brand value once per-brand
setting resolution lands (the open gap in
[`packages/db/README.md`](../../packages/db/README.md#known-gaps)); until then
`Settings.get` answers install-wide. It can be pinned from the environment as
`HD_CONTACTS_DEFAULT_CALLING_CODE`.

## Known gaps

- **Export has no button.** The contact artboards have none, so an Admin calls
  the API. The admin gains one when an artboard draws it.

- **A merge does not carry the merged contact's other suggestions over.** They
  are hidden while the merge stands and come back if it is undone.
- **Search is `ILIKE`, not trigram.** `contacts.name` and
  `contact_identities.value` are scanned with `ILIKE`; the trigram GIN index of
  [ARCHITECTURE §5](../planning/ARCHITECTURE.md#5-data-model-core-tables) would
  not be used under `FORCE ROW LEVEL SECURITY`, for the reason the ticket guide
  gives. When contact search needs an index it follows
  [ADR 0011](../decisions/0011-ticket-search-token-table.md).
- **Tags are a placeholder.** The `tag` query parameter is accepted and ignored.
  Tagging a *contact* is nobody's deliverable yet: M1-06's tags hang off
  tickets, and REQUIREMENTS §4.1 gives a contact custom fields instead.
- **Account custom fields have no screen.** `PATCH` on an account takes a
  `custom` object and checks it against the brand's account definitions, but the
  account page does not show it.
- **Erasure reaches what exists today.** DOMAIN-RULES §11 also says it deletes
  the attachments the person sent and rewrites message author fields. Neither
  table exists yet — messages are M1-03 and attachments are M1-10 — so the
  erasure covers the contact, its identifiers and its notes, and each of those
  milestones has to extend it.
- **`contacts.notes_count` is denormalised.** It is written in the same
  transaction as the note, so nothing else may insert into `contact_notes`
  without going through the repository.
