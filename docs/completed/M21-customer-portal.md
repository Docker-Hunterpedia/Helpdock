# M21 Customer portal

Status: shipped (issues #471 to #480, tracking issue #466)
Started: 2026-11-24
Shipped: 2026-12-22. Reading tickets came with 1.6.0, answering them and the staff screens with 1.7.0, the rest with 1.8.0
Owner: @Docker-Hunterpedia
Phase: 5 — 1.x (plan approved by the owner on 2026-11-24)
Depends on: M1 (tickets, contacts, accounts), M2 (email, web form), M5 (help center pages and hosts), M18-10 (built-in CAPTCHA)
Effort: about 41 working days for one person, about 8 weeks (see Deliverables)
PRD: [Phase 5 · M21](../planning/PRD.md#m21-customer-portal)
Owner decisions: D-62 to D-67 in [decisions-1-x.md](../planning/decisions-1-x.md#m21-customer-portal)
ADRs: [0059](../decisions/0059-customer-sessions-by-emailed-link.md), [0060](../decisions/0060-account-wide-ticket-visibility.md)
Tracking issue: [#466](https://github.com/Docker-Hunterpedia/Helpdock/issues/466)

A customer signs in to a brand's help center with a link sent to their email,
sees their tickets on every channel, answers them and opens new ones. A
customer company can be set so its members see each other's tickets.

## Close-out (2026-12-22)

All ten deliverables are built. The plan below is kept as it was written; the
"As built" sections say where the code differs from it, and the
[customer portal guide](../guides/customer-portal.md) describes what runs today.

### Exit criteria

| Criterion | Covered by | Status |
|---|---|---|
| Sign in by link, read, reply with an attachment, open a ticket, mark one solved, in `en` and `ar` | `apps/api/e2e/portal-sign-in.spec.ts`, `portal-tickets.spec.ts`, `portal-actions.spec.ts`; against Postgres in `portal-sign-in`, `portal-tickets` and `portal-actions.integration.test.ts` | Met |
| Exactly the right tickets under each account setting, a private one only its requester's | `portal-company-matrix.integration.test.ts`: every setting and role against every kind of ticket, on the list, page, file, reply and Mark as solved | Met |
| Every negative test on real row-level security, no internal note in a response | `portal-isolation.integration.test.ts`, the per-table sweep in `rls.integration.test.ts`, `portal-tickets.integration.test.ts` | Met |
| Same answer for known and unknown addresses; a link works once, for 15 minutes, by `POST` | `portal-sign-in.integration.test.ts` | Met |
| Merge, erasure, retention and a removed address end the sessions they should | `portal-lifecycle.integration.test.ts` | Met |
| The guides, DOMAIN-RULES and the pentest scope describe what was built | [customer portal guide](../guides/customer-portal.md), DOMAIN-RULES §1.1, §1.3, §4.4, §4.9 and §11, [pentest scope](../planning/pentest-scope.md) | Met |

### Left open

- **A screen reader run by a person.** The markup, focus order, zoom and forced
  colours are tested; nobody has listened to the pages yet. The same gap is open
  for the rest of the help center ([accessibility audit](accessibility-audit.md)).
- **The external penetration test.** The portal is in its scope; it has not
  been run.
- **A restricted knowledge base** for signed-in customers stays on the backlog
  (D-66), as do customer passwords and passkeys.

## Why a milestone of its own

The customer login portal was a v1 non-goal and then a backlog line
(REQUIREMENTS, Backlog: "magic-link login, ticket history, restricted KB"). It is
not polish of an existing surface (M19) and not a client (M20): it adds a
fourth kind of principal, a new session, new row-level-security policies and
the first pages where a customer reads ticket history. That is a security
boundary, so it gets its own plan, ADRs and negative tests.

The request that moved it (2026-11, a team comparing Helpdock with Freshdesk):
an employee of a client company could not see a coworker's tickets. The owner
decided on 2026-11-24 to plan it, with company-wide visibility as a setting per
account (D-62).

## Goal

A customer who has an email address on a ticket can, without a password and
without staff doing anything: sign in on the brand's help center, read every
public message of their tickets, reply, attach files, open a ticket and mark
one solved, in English or Arabic. Staff decide per customer company whether
its members see only their own tickets, all of the company's, or whether named
managers do.

## Scope

The [M21 section of the PRD](../planning/PRD.md#m21-customer-portal).

## Non-goals

- **Passwords, social sign-in and passkeys for customers.** One way in: the
  emailed link (ADR 0059). Signed widget identity (DOMAIN-RULES §4.2) stays a
  widget feature and does not sign anyone in to the portal.
- **A restricted knowledge base** (articles only signed-in customers read).
  It needs a third visibility and a third retrieval audience (DOMAIN-RULES §5)
  and is left for a follow-up (D-66).
- **Live updates.** Portal pages are rendered by the api like the rest of the
  help center (ADR 0015); a new reply shows on the next load. No socket.
- **Customers editing their company**, inviting coworkers, or choosing who is
  a manager. Staff do that.
- **Phone layouts below 600 px beyond what the help center already does**
  (M19).
- **Community forums, billing, order history.** Still non-goals for 1.x.

## What exists today

- **Help center pages** are rendered by the api as HTML under the brand's
  verified host or `/hc/<brandId>` (ARCHITECTURE §11, ADR 0015), with public
  pages cached and staff pages `private, no-store`.
- **Contacts and accounts** (`contacts`, `contact_identities`, `accounts`):
  an account is one customer company per brand; contacts carry an optional
  account and identities with a `verified` flag
  ([contacts guide](../guides/contacts.md)).
- **Tickets** carry `contact_id` and participants (DOMAIN-RULES §2.5), with
  row-level security by brand and department (§1.3).
- **Principals** are staff, visitor, API key and system (§1.1). A widget
  visitor reaches only conversations made with their `visitor_id` (§4.1).
- **Tokens sent to customers** are single-use, bound to one purpose and never
  grant more than that purpose (§4.6). A sign-in link is spent by a `POST`
  from the page it opens, never by the `GET`.
- **The web form** (M2) creates tickets from a public page, with the built-in
  proof-of-work CAPTCHA available (M18-10, ADR 0052).

## Deliverables

| Id | Deliverable | Spec | Days |
|---|---|---|---|
| M21-01 | Data model and policies: `customer_sessions`, `customer_sign_in_tokens`, account visibility, account role on a contact, `account_id` and `portal_private` on tickets, the `customer` principal and its row-level-security policies, with the negative tests | ADR 0059, 0060; DOMAIN-RULES §1, §4 | 6 |
| M21-02 | Sign-in: request a link, the email (en, ar), the confirm page that spends it by `POST`, the session cookie, sign out and sign out everywhere, rate limits and CAPTCHA | ADR 0059 | 5 |
| M21-03 | "My tickets": the list (open and solved, search by subject and reference) and the ticket page with public messages, attachments and customer-facing statuses | this plan | 5 |
| M21-04 | Acting on a ticket: reply with attachments, open a new ticket, mark solved, reopen under the brand's reopen policy, the satisfaction rating | DOMAIN-RULES §2.3, §4.5 | 5 |
| M21-05 | Company view: the "Mine / Company" filter, who opened each ticket, replying on a coworker's ticket, tickets staff marked private | ADR 0060 | 4 |
| M21-06 | Admin: the Customer portal settings page per brand, the visibility setting and managers on an account, portal access and sessions on a contact, "private to the requester" on a ticket, audit entries | this plan | 6 |
| M21-07 | Email and help center links: "View this ticket" in customer emails, "My tickets" and "Sign in" in the help center header | M2, M5 | 2 |
| M21-08 | Lifecycle: contact merge, erasure, retention, a changed or removed email identity, a contact moved between accounts, disabled brand | DOMAIN-RULES §4.4, §11 | 3 |
| M21-09 | Reports, webhooks and the public API: the `portal` channel value, `message.created` from the portal, nothing new exposed to API keys | M8 | 2 |
| M21-10 | Docs, guides, DOMAIN-RULES, pentest scope, the security review and the accessibility run | AGENTS.md DoD | 3 |

Total: 41 days.

## How it works

### Signing in (M21-02)

1. The customer opens **Sign in** on the help center and types an email
   address. The page always answers "If that address has tickets with us, we
   sent a link", whether or not it does (no way to test which addresses are
   customers).
2. If a contact of that brand has that address as an email identity, the
   outbox sends one email with a link valid for 15 minutes, single-use. An
   address with no contact gets a link only when the brand has switched on
   "new customers may sign in" (D-63); the first sign-in then creates the
   contact.
3. The link opens a page that names the brand and has one button, **Continue**.
   Pressing it spends the token by `POST` and sets the session cookie. Mail
   scanners that follow the link spend nothing (§4.6).
4. Spending the link marks that email identity **verified**: the customer has
   just proved they read mail at that address.
5. The session lasts 30 days, sliding, and is bound to the brand and to the
   help center host it was created on. **Sign out** ends it; **Sign out
   everywhere** ends all of that contact's sessions.

Limits: 5 link requests per address per hour and 20 per IP per hour, the same
answer when over the limit, and the proof-of-work CAPTCHA on the form when the
brand has it on for the web form.

### What a customer sees (M21-03)

- Tickets where they are the **requester** or a **participant** (a Cc that
  matches one of their verified email identities), on every channel: email,
  web form, widget, Telegram, WhatsApp, Messenger, Instagram.
- Of each ticket: subject, reference, a customer-facing status, the public
  messages in order with who wrote them (staff as DOMAIN-RULES §2.10 shows an
  agent to a customer), and attachments through the existing short-lived
  authorised URLs (§4.5).
- **Never:** internal notes, activity, tags, priority, SLA, assignee beyond
  the name §2.10 allows, AI drafts, routing, custom fields, merged-away or deleted
  tickets, spam.
- Statuses map to four words: **Open**, **Waiting for you** (awaiting
  customer), **Solved** (closed), and **Waiting for us** for anything else
  that is not closed. Snoozed reads as Waiting for us.

### What a customer does (M21-04)

- **Reply.** Stored as a public inbound message on the channel value
  `portal`, written by the contact, so reopen policy, SLA clocks, rules,
  notifications and webhooks treat it exactly like an emailed reply.
- **New ticket.** The brand's web form fields and departments, minus the
  email field, already known.
- **Mark solved** on their own ticket, and reply to reopen where the brand's
  reopen policy allows (§2.3); otherwise the page offers a new ticket that
  links to the old one, as an emailed reply to a closed ticket does today.
- **Rate** a solved ticket when the brand asks for ratings.

Uploads follow the existing rules: MIME sniffed, images re-encoded, sizes
capped by the brand's content policy.

### Company view (M21-05, ADR 0060)

An account has one of three settings, chosen by staff, **own tickets** by
default:

| Setting | Who sees the account's tickets |
|---|---|
| Own tickets | Each member sees only tickets they requested or are a participant of |
| Managers | Members marked **manager** see all of the account's tickets; the rest see their own |
| All members | Every member sees all of the account's tickets |

- "The account's tickets" are tickets whose requester belongs to that account
  **now** (a ticket follows its requester when staff move the contact to
  another account).
- A member who sees a coworker's ticket may read it and reply (D-64);
  replying adds them as a participant, and staff see who wrote.
- Staff can mark one ticket **private to the requester**. It then shows only
  to its requester and participants whatever the account's setting (an HR or
  payroll question).
- Membership counts only for a contact who signed in with a **verified**
  email identity, and an account's email domain never adds anyone by itself:
  staff put contacts in accounts, as today.

### Staff side (M21-06)

- **Settings › Channels › Customer portal** per brand: on or off (off by
  default), who may sign in (D-63), which departments' tickets are shown
  (D-65), and the sign-in email's wording through the existing templates.
- **Account page:** the visibility setting and the manager mark per member.
- **Contact page:** whether the contact has signed in, when, a list of
  sessions and **Sign out everywhere**.
- **Ticket details:** "Private to the requester".
- Every change of these is audited. A customer's sign-in, sign-out and failed
  link are security events, not audit rows, to keep the audit log readable.

## Data model

All new tables are tenant tables: `brand_id`, `FORCE`d row-level security, and
a place in the isolation test.

- **`customer_sessions`**: id, brand, contact, the email identity used, a
  SHA-256 of the session token, created, last seen, expires, user agent
  family, and the help center host. Token shown once in the cookie.
- **`customer_sign_in_tokens`**: id, brand, the email as typed (lower-cased),
  contact or null, a SHA-256 of the token, expires, spent at. Rows for
  unknown addresses are not created.
- **`accounts.portal_visibility`**: `own | managers | all`, default `own`.
- **`contacts.account_role`**: `member | manager`, default `member`.
- **`tickets.account_id`**: the requester's account, kept by trigger when the
  ticket's contact or the contact's account changes, so the policy needs no
  join (the pattern `department_id` on child tables already uses, §1.3).
- **`tickets.portal_private`**: boolean, default false.
- **Brand settings** gain `portal: { enabled, newCustomers, departments }`.

## Security and privacy

- **A fourth principal** (DOMAIN-RULES §1.1):
  `{ type: 'customer'; id: contactId; brandId; accountId?: uuid; sees: 'own' | 'account' }`.
  It is set only by the portal's own guard from a valid session, and its
  routes are the portal's only: a customer session is refused on every admin,
  widget and API-key route, and the reverse.
- **Row-level security does the work** (ADR 0060). For the `customer`
  principal a restrictive policy on `tickets` and its child tables allows a
  row only when the customer is the requester, or a participant, or
  (`sees = 'account'` and the ticket's `account_id` is theirs and it is not
  `portal_private`), and the ticket's department is one the brand shows. On
  `ticket_messages` it also requires `public`. Output schemas for the portal
  have no field for notes, as visitor schemas do not (§1.3 layer 4).
- **The session** is an opaque 256-bit token in a `__Host-` cookie:
  `HttpOnly; Secure; SameSite=Lax; Path=/`, stored hashed. State-changing
  requests also carry a CSRF token tied to the session. Portal pages are
  `Cache-Control: private, no-store` and never enter the Redis render cache
  (§5).
- **No enumeration:** one answer and one timing for known and unknown
  addresses; the email is sent through the outbox after the response.
- **Revocation:** sessions end when the email identity used is removed or
  unverified, when contacts merge (the loser's sessions end; the survivor's
  stay), on erasure (§11), when the brand turns the portal off, and on "Sign
  out everywhere" by the customer or by staff.
- **What the link proves:** control of one mailbox at one moment. It is never
  accepted from a `GET`, never logged, expires in 15 minutes, and a second
  request does not cancel the first (so nobody can lock a customer out by
  requesting links).
- **Abuse:** the portal reuses the web form's limits for new tickets and
  replies, and the upload pipeline's scanning.
- **Privacy:** company-wide visibility shows a person's support history to
  coworkers. It is off by default, set by staff per account, named plainly in
  the admin copy, and the portal tells a member when their tickets are visible
  to their company.
- **Negative tests** (DOMAIN-RULES §1.6 gains a customer section): brand A's
  customer and brand B's tickets; a member and a coworker's ticket under each
  of the three settings; a private ticket; a note; a hidden department; a
  spent, expired and foreign-brand link; a session on another brand's host; a
  customer token on staff and widget routes.

## Design artboards

Drawn on the design canvas before any screen is built, each in `en` and `ar`:

| Artboard | Shows |
|---|---|
| `HelpCenter/Portal-SignIn` | The email form, the "check your email" answer, the Continue page, expired and spent links, the rate-limit answer |
| `Email/Portal-SignIn` | The sign-in email |
| `HelpCenter/Portal-Tickets` | The list: Mine and Company, open and solved, search, empty states, the notice that the company can see your tickets |
| `HelpCenter/Portal-Ticket` | A ticket: messages, attachments, reply, mark solved, closed past the reopen window, a coworker's ticket |
| `HelpCenter/Portal-NewTicket` | The new-ticket form and its errors |
| `HelpCenter/Portal-Header` | "My tickets", "Sign in" and the signed-in menu in the help center header |
| `Admin/Channels-CustomerPortal` | The settings page |
| `Admin/Account-PortalVisibility` | The visibility setting and managers on an account |
| `Admin/Contact-PortalAccess` | Portal access and sessions on a contact; "Private to the requester" on a ticket |

## Tests

- **Unit:** token and session lifetimes, the status mapping, the visibility
  rule as a pure function over (setting, role, requester, participant,
  private), email template rendering in both locales.
- **Integration (Testcontainers):** the sign-in flow end to end, every
  negative test above against real row-level security, the trigger that keeps
  `tickets.account_id`, merge, erasure and retention, a portal reply driving
  reopen, SLA and rules like an emailed one.
- **Playwright** (`apps/helpcenter/e2e` or where the help center specs live),
  `en` and `ar`: sign in, read, reply with an attachment, new ticket, mark
  solved, company view under each setting, the failure paths (expired link,
  rate limit, a ticket that is not yours answers 404).
- **Security:** the `security-audit` skill on M21-01, M21-02 and M21-05, and
  the portal's sign-in pages added to the ZAP baseline.

## Docs

A customer portal guide for operators and one page for customers' own help;
the contacts, accounts, help-center, email and security-scanning guides;
DOMAIN-RULES §1.1, §1.3, §1.6, §4 (a new §4.9 "Customer sessions"), §5 and
§11; ARCHITECTURE §5 and §7; `pentest-scope.md`; REQUIREMENTS §4 and the
backlog line; `.env.example` if a key is added (none planned).

## ADRs

- [0059](../decisions/0059-customer-sessions-by-emailed-link.md): customers
  sign in by an emailed link to a host-bound session; no passwords.
- [0060](../decisions/0060-account-wide-ticket-visibility.md): company-wide
  visibility is a setting per account enforced by row-level security on a
  denormalised `account_id`.

## Risks

- **A leak across customers** is the worst outcome a helpdesk can have. The
  mitigation is that the policy, not the page, decides, and that every case
  has a negative test before a screen exists (M21-01 ships first and alone).
- **Forwarded mail.** Whoever holds a sign-in email within 15 minutes can sign
  in. That is the same trust email-based support already has; the guide says
  so, and the link names the brand and the address.
- **Shared mailboxes** (`support@client.com`) make everyone behind them one
  customer. Expected; documented.
- **Wrong account membership** set by staff or an import shows tickets to the
  wrong company. The default `own`, the plain copy on the setting and the
  private mark limit it.
- **The trigger on `tickets.account_id`** adds a write per contact move. Moves
  are rare; the integration test measures it at 50k tickets.

## Open questions

None. D-62 to D-67 were answered on 2026-11-24, when the owner approved this
plan ([decisions-1-x.md](../planning/decisions-1-x.md#m21-customer-portal)).

## Build order

1. M21-01 alone, reviewed with the security skill, before anything renders.
2. M21-02, then M21-03 and M21-04.
3. M21-06 (admin) alongside M21-05 (company view), which needs its settings.
4. M21-07, M21-08, M21-09.
5. M21-10, the security review and the accessibility run, then release.

## Exit criteria

- [x] A customer signs in with an emailed link, reads, replies with an
      attachment, opens a ticket and marks one solved, in `en` and `ar`.
- [x] Under each of the three account settings a member sees exactly the
      tickets the table above says, and a private ticket only its requester's.
- [x] Every negative test passes against real row-level security, and no
      portal response contains an internal note.
- [x] Known and unknown addresses get the same answer; a link works once, for
      15 minutes, and only by `POST`.
- [x] Merge, erasure, retention and a removed email identity end the sessions
      they should.
- [x] The guides, DOMAIN-RULES and the pentest scope describe what was built.

## Task status

| Id | Status | Notes |
|---|---|---|
| M21-01 | merged ([#481](https://github.com/Docker-Hunterpedia/Helpdock/pull/481), issue #471) | Done: the migration `0078_customer_portal` (the two tenant tables, `portal_visibility`, `account_role`, `tickets.account_id`, `portal_private`, `portal_eligible`, `portal_contact_ids`, and the denormalised `portal_contact_ids` and `portal_account_id` on messages and attachments, with the triggers that keep them and a backfill); the `customer` principal in `@helpdock/schemas` and `TenantContext`; the restrictive customer policies on every tenant table; `customerSees`; `brands.settings.portal`; `withCustomerContext`; negative tests in `portal-isolation.integration.test.ts` and the per-table sweep of `rls.integration.test.ts`. Not done on purpose: any route, page, email, cookie or admin screen. What M21-02 needs: system-context helpers for sessions and sign-in links (the policies already allow only the system path to write them). What M21-04 must add: customer INSERT policies for a reply, its attachments and a new ticket, and an activity actor for a customer. What M21-03 must add: customer read policies for whatever else a page joins (`ticket_statuses` for the four customer-facing words, `departments`, and coworkers' names from `contacts` for M21-05), and a reader for a merged ticket's inline messages (a merged-away ticket is invisible to a customer). |
| M21-02 | merged ([#486](https://github.com/Docker-Hunterpedia/Helpdock/pull/486), issue [#472](https://github.com/Docker-Hunterpedia/Helpdock/issues/472)) | Done: `/sign-in`, the Continue page, `/sign-out`, `/sign-out-everywhere` and a signed-in `/tickets` landing on the help center site (`apps/api/src/portal/`), the sign-in email (`Email/Portal-SignIn`, en and ar) through the outbox and a `portal.sign_in_email` job, the session cookie and its guard, CSRF, limits and the built-in CAPTCHA, the header links and signed-in menu, the guide and DOMAIN-RULES §4.9. Not done on purpose: the expired-row sweep (M21-08), any admin screen (M21-06), the ticket list (M21-03). |
| M21-03 | merged ([#489](https://github.com/Docker-Hunterpedia/Helpdock/pull/489), issue [#473](https://github.com/Docker-Hunterpedia/Helpdock/issues/473)) | Done: `GET /tickets` (Mine and Company, Open and Solved, search, 20 a page by cursor), `GET /tickets/<reference>` and `GET /tickets/<reference>/attachments/<id>`, built from `HelpCenter/Portal-Tickets` and the read side of `HelpCenter/Portal-Ticket`; the allow-listed DTOs; the four statuses; the merged thread; the not-found answers; the shared session-cookie renewal, per-response CSRF masking, locale for a contact a sign-in creates, "New here?" below the card; guide, DOMAIN-RULES §1.3 and §4.9, pentest scope; unit, integration (real row-level security) and Playwright (en, ar, axe) tests. Not done on purpose: any write by a customer (M21-04), admin screens (M21-06), emailed "View this ticket" links (M21-07), lifecycle sweeps (M21-08). |
| M21-04 | merged ([#495](https://github.com/Docker-Hunterpedia/Helpdock/pull/495), issue [#474](https://github.com/Docker-Hunterpedia/Helpdock/issues/474)) | Done: reply with attachments, the new-ticket form, Mark as solved, reopen by reply, the rating, the solved and closed cards, `portal` as a channel, participant source and activity via (migration `0080_portal_actions`), DOMAIN-RULES §1.3, §2.5, §4.9, guide, pentest scope; unit, integration (real row-level security) and Playwright (en, ar, axe) tests. Not done on purpose: admin screens (M21-06), emailed "View this ticket" links (M21-07), sweeps (M21-08), report and webhook documentation polish (M21-09). |
| M21-05 | shipped in 1.8.0 (issue [#475](https://github.com/Docker-Hunterpedia/Helpdock/issues/475)) | The switch, "Opened by", the coworker's reply and the private mark shipped with M21-03, M21-04 and M21-06. This closes it: every setting and role against every kind of ticket on list, page, file, reply and Mark as solved (`portal-company-matrix.integration.test.ts`), and a Playwright test (en, ar, axe) of a manager replying on a coworker's ticket. No cell behaved wrongly. |
| M21-06 | merged ([#495](https://github.com/Docker-Hunterpedia/Helpdock/pull/495), issue [#476](https://github.com/Docker-Hunterpedia/Helpdock/issues/476)) | Done: **Settings › Channels › Customer portal**, the account page's visibility and company managers, the contact page's portal card and sign-out, the ticket's private mark, participant sources, their routes, audit rows, guide, DOMAIN-RULES, unit, integration and Playwright (en, ar, axe) tests. Not done on purpose: the sign-in email's wording (no customer email design page exists; the settings page links the outgoing email page), anything a customer sees or does. |
| M21-07 | shipped in 1.8.0 (issue [#477](https://github.com/Docker-Hunterpedia/Helpdock/issues/477)) | Done: "View this ticket" in agent replies, both auto-replies and the satisfaction survey (`Email/Customer-ViewTicket`, en and ar). The help center header half shipped with M21-02. |
| M21-08 | shipped in 1.8.0 (issue [#478](https://github.com/Docker-Hunterpedia/Helpdock/issues/478)) | Done: migration `0082_portal_lifecycle`, the sweep in `maintenance.retention`, the manager-mark fix, DOMAIN-RULES §4.4, §4.9(6), §11, guides; unit and integration tests. See "As built (M21-08)". |
| M21-09 | shipped in 1.8.0 (issue [#479](https://github.com/Docker-Hunterpedia/Helpdock/issues/479)) | Done: `portal` proven in reports, webhooks, the public API and rule conditions; a customer's Mark as solved now sends `ticket.status_changed`. |
| M21-10 | shipped in 1.8.0 (issue [#480](https://github.com/Docker-Hunterpedia/Helpdock/issues/480)) | Done: this close-out, `portal-a11y.spec.ts`, the portal in the ZAP baseline, an independent security review of M21-05 and M21-07 to M21-09, and the documents above. |

## As built (M21-01)

- The department limit is the existing department layer (DOMAIN-RULES §1.3, layer 3), fed by `app.department_ids` (or `app.all_departments`) set from `brands.settings.portal.departmentIds`; it is not a test inside the customer policy. ADR 0059 and 0060 are left as accepted.
- This narrows the plan's "participant" (a Cc that matches a verified email identity). A CC counts toward a ticket's portal audience only when its `ticket_participants.source` shows a staff action, `agent` or `merge`, and its address is a verified email identity of that CC's contact. A CC from inbound mail of any kind (`email`), or from an import, never counts: authentication cannot be proved positively from the headers, so the portal does not depend on it. M21-06: a staff member adding a CC in the admin is how a second person gets portal access to one ticket, and the admin copy should say so.
- The customer policies are an allow-list: the type must be `customer` for the customer branch, and one of the four known types for every other principal. An unset or unknown type reads nothing.
- `loadCustomerScope` refuses a contact that is merged away, erased or from another brand, a brand that is not active or is soft-deleted, and a brand with the portal off.
- The migration rewrites every ticket, every public message and every attachment of a message once, under exclusive locks, and builds its two ticket indexes after that. It needs a maintenance window ([operations guide](../guides/operations.md#upgrading)).

## As built (M21-02)

- **Where it lives.** `apps/api/src/portal/`: `portal-site.ts` (the routes, over a `PortalStore` port), `db-portal-store.ts` (the store over Postgres, every call on the system path), `portal-pages.ts` (the bodies), `session-rules.ts` (tokens, lifetimes, cookie names, CSRF, `next`), `sign-in-email.ts` (outbox row, job, rendering). `HelpCenterSite` hands a portal path to `PortalSite` after its brand and config reads; with `portalEnabled` false it never does, so the help center's own 404 answers.
- **After the response.** The lookup, token and outbox row of a link request run in `SiteResponse.after`, which the controller awaits once the reply is sent. The synchronous part (validate, CAPTCHA, the two budgets) is the same for every address.
- **Public pages stay cacheable.** The header carries the same two links for every visitor when the portal is on; the signed-in menu is drawn only on portal pages (`PageContext.portalSession`, set by the portal alone). A page cached before the setting changes keeps its old header until the cache turns over (10 minutes); M21-06 should bump the brand's page-cache generation when it saves the setting.
- **Third-party CAPTCHA** (Turnstile and the others) is not drawn on the sign-in form: only the built-in check, required exactly when the brand's web form requires it. The limits apply either way.
- **Session writes** go through `asSystem` (`withTenant` with the system context `portal:sign-in`). `loadCustomerScope` runs on every portal request (via `DbPortalStore.session`) and its `scope` is on the returned session for M21-03.
- **Sweep.** Expired sessions and links are inert and removed only when a session is presented past its expiry; the scheduled purge is M21-08's (the retention job's result shape is a contract of its own).

## As built (M21-06)

- **Where it lives.** `apps/api/src/portal-admin/` (routes, service, repository, the ticket's portal view); in the admin app, `screens/admin/channels/portal-tab.tsx`, `screens/contacts/account-portal-section.tsx` and `contact-portal-card.tsx`, `screens/tickets/portal-card.tsx` and the participants card. No migration and no new component.
- **Routes.** `PUT /portal-settings` (`brand:manage`), `GET` and `PUT /accounts/:accountId/portal` (`contact:read`, `contact:write`), `GET /contacts/:contactId/portal` and `POST .../portal/sign-out` (`contact:read`, `contact:write`), `PUT /tickets/:ticketId/portal-private` (`ticket:write` and the department). All under `/api/brands/:brandId`; none is in the public API.
- **Page cache.** Saving a changed setting queues `help_center.site_changed` with card `portal` through the outbox, so the header links follow at once.
- **Sign-out.** The delete runs in its own system-path transaction, because only the system principal may write sessions; it commits before the request's audit row.
- **Ticket detail.** The private mark is `detail.portal.private`, not a field of the ticket itself, so webhook payloads and the public API are unchanged.
- **Where the board and the build differ.** The settings page sits in the Channels shell (title and tabs); the second Related link goes to **Outgoing email**, as there is no customer email design page; the sign-out confirmation is gender-neutral. Arabic the board did not have (error, saved, empty, confirmation and card states) was written.

## As built (M21-08)

- **By trigger, not by call.** `0082_portal_lifecycle`: `contacts_account_role_reset`, `contacts_portal_access` (merge, erasure), `contact_identities_portal_access` (removed, unverified, rewritten, moved) and `brands_portal_access` (portal off, brand no longer active). The three that delete run with `app.principal_type = 'system'` and the changed row's brand for the length of the call, so no writer, present or later, has to remember; no policy changed. What ends what is DOMAIN-RULES §4.9(6).
- **One lock.** `readPortalSettings` takes `FOR SHARE` on the brand row, so a link press in flight commits before the portal is turned off and is ended with the rest.
- **Upgrade.** The migration deletes the sessions and links 1.7.0 only refused (portal off, merged, erased, lost identity). It leaves every manager mark as it was.
- **Sweep.** Not a category of the retention form: expired sessions, and links 24 hours past expiry.
- **`tickets_portal_contacts_idx`.** Nothing the application runs can use it: `@>` on arrays is not leakproof, so under row-level security neither the policy (an `OR` over principal types) nor a query's own predicate reaches the index, for staff, system or customer principals; merge, erasure and the portal triggers find tickets by contact, participant or id. Only a role that bypasses row-level security does. It was not dropped.

## Notes for later deliverables

- **Mask the CSRF token per response (M21-03).** The portal's CSRF token is a fixed HMAC of the session token, the same on every page of a session. Once pages carry that session-bound token next to reflected input (a search box, a reply draft), a compression side channel such as BREACH could recover it from response sizes. Mask it per response (XOR with a random pad sent alongside) before M21-03 renders any such page. The sign-in pages are not affected: their token is bound to a nonce and sits beside no secret.
- **Column deny-list for portal DTOs.** A row policy cannot hide a column, so portal queries project and output schemas omit:
  - `tickets`: `custom`, `search`, `priority`, `team_id`, `assignee_id` beyond what §2.10 shows, every `sla_*`, `first_response_due_at`, `resolution_due_at`, `merged_*`, `pre_merge_*`, `merge_message_id`, `split_from_id`, `parent_id`, `visitor_id`, `visitor_client_id`, every `ai_*`, every `import_*`, every `snooze*`, `reply_mailbox_id`, `arrival_*`, `deleted_at`, `account_id`, every `portal_*`, `department_id`.
  - `ticket_messages`: `ai_meta`, `email`, `external_message_id`, `client_id`, `import_details`, `import_source_account_key`, `copied_from_message_id`, `reply_to_message_id`, every `portal_*`, and the raw `author_id`.
  - `attachments`: `s3_key`, the keys of `variants`, `uploader_id`, `reject_reason`, `scan_status`, every `transcript_*`, `origin`, every `portal_*`.
  - `customer_sessions`: `token_hash`, for staff as well.
- **Customer writes run on the system path.** M21-04's reply, attachment and new-ticket inserts are made as the system principal after the portal guard has checked the session and the CSRF token; the customer policies stay write-free.
- **Portal queries repeat the policy predicate** in their own `WHERE`; the policy is what is trusted. Repeating `portal_contact_ids @>` does not make the planner use the GIN index, because `@>` on arrays is not leakproof (see "As built (M21-03)"): lists narrow by leakproof equalities instead, and a single ticket is found by `(brand_id, number)`.
- **No `sql.raw` or string-built SQL under `apps/api/src/portal`.** The Semgrep rule `helpdock-portal-raw-sql` enforces it.
- **Staff reading sessions** (M21-06) needs its own route permission and a DTO; the policy lets any staff principal read the table.
- **Global tables have no row-level security** (`users`, `brands`, `sso_*`, `webauthn_credentials`, `user_oauth_identities`, `job_receipts`, `notification_prefs`, `push_subscriptions`, `embedding_space`). No portal query touches one except `brands` by id and a helper that projects staff display names only.

## As built (M21-03)

- **Where it lives.** `apps/api/src/portal/`: `db-ticket-reader.ts` (the reads), `ticket-views.ts` (the Zod output shapes), `ticket-pages.ts` (the two pages and their CSS), `ticket-list-rules.ts`, `ticket-status.ts`, `ticket-reference.ts`, `portal-format.ts` (times in the brand's zone). `PortalStore` gained `tickets`, `ticket` and `attachment`; `DbPortalStore` implements them over the reader and the media service; `MemoryPortalStore` implements them over fixtures for the unit suite and the Playwright server.
- **Reads under the customer principal.** The reader opens `customerTenantContext(session.scope)`, the scope the guard loaded on this request, rather than `withCustomerContext`, which would read it a second time. The reads that cannot run under it are the system-path projections named in DOMAIN-RULES §1.3 (statuses, contact names, staff public names, CC ticket ids, the merged thread). Row-level security was not changed.
- **The index finding.** M21-01's note said portal queries repeat the policy predicate so the GIN index is used. They cannot: `@>` on arrays is not leakproof, so Postgres runs a user's copy only after the table's row-level-security filter, and the policy's own OR with the staff principals is not indexable either. The list therefore narrows by leakproof equalities (`contact_id`, `account_id`, ids of CC'd tickets) and lets the policy keep exactly the allowed rows; the plan test shows `tickets_brand_contact_idx` and `tickets_brand_account_idx` in use among 6,000 tickets. `tickets_portal_contacts_idx` (the GIN) is therefore not used by the portal's list; whether it earns its write cost is a question for M21-10 (M21-08 checked: nothing under row-level security can use it).
- **State.** Open and Solved are split on `tickets.closed_at`, which every status change sets and clears with the status (imports set it too), because a customer has no access to `ticket_statuses` to filter on. The status word shown also treats a closed status as Solved, so a disagreement could only show a Solved pill in the Open list.
- **Search.** A case-insensitive "contains" on the subject (parameterised, `%`, `_` and `\` escaped) plus an exact match on the reference or number; it reads only the tickets the narrowing above returns, so its cost is the size of the customer's or company's ticket list, not of the table. No trigram or full-text index was added.
- **Messages and files.** Text is the message's `body_text`, escaped and split into paragraphs with the widget's own `plainTextToHtml`; HTML an agent wrote is not drawn. A thread shows its first 500 messages. Merged tickets' messages are merged into the thread by time.
- **Not found.** One `PortalHost.notFound` renders the help center's 404 with the signed-in header, `private, no-store`, for every refusal.
- **Plumbing from the M21-02 review.** The session-cookie renewal is in `PortalSite.#signedIn`, which every signed-in page uses; CSRF tokens on signed-in pages are masked per response (`maskCsrf`); `resolveSigner` gives a contact it creates the locale of the page that pressed Continue; "New here? Send us a message instead." sits below the card; a brand's own domain served on plain http at a non-standard port gets port-less absolute links, documented rather than changed.
- **Merged tickets keep the portal's rules (review fix).** The first version read every public message of every non-deleted ticket merged into the primary, which overrode the private mark and the hidden-department rule. Now `allowedSecondaries` tests each link of a chain on its own row: not deleted, not spam (status or pre-merge status), not `portal_private` unless the primary is private too or the viewer is its requester, and in a shown department by `pre_merge_department_id`; a failing link takes its subtree, and nothing is drawn in its place. The same function authorises a merged ticket's files. Rules are in DOMAIN-RULES §1.3 and §2.4.
- **Bounds and limits (review fix).** A row is clipped before the strict schemas parse it (`portal-clip.ts`): message text at 200,000 characters ("shown in part"), 50 files a message ("and N more files"), subject 1,000, file name 255. Intake caps API subjects and file names but not an inbound email's body or subject, an import, or a message's file count, so the page does not rely on it. Signed-in reads are limited per session (`portal-pages` 120 and `portal-files` 60 per five minutes). Names that are identifiers (numbers, ids, handles, the widget's placeholder, the contact's own identity values) are never shown. The list cursor carries the ticket number and the instant, not an internal id.
- **Query string.** `hcSiteQuerySchema` gained `scope`, `state` and `cursor`; without them the help center's query pipe dropped the list's filters.
- **Where the board and the build differ.** The board draws the empty-state sentence "Tickets you send by email, chat or this page show here" and a New ticket button; the build says "by email or chat" and draws no button (M21-04). The board's reply box, Attach files, Mark as solved, rating and "Closed past the reopen window" card are not drawn. Arabic copy the board did not have was written (see the PR).

## As built (M21-04)

- **Where it lives.** `apps/api/src/portal/`: `portal-actions.ts` (who may do what, the reopen decision), `portal-writes.ts` (the port), `db-ticket-actions.ts` (what a page offers), `db-ticket-writer.ts` and `create-ticket-writer.ts` (the writes), `new-ticket-pages.ts`. Routes are in `PortalSite`; the two forms with files are matched by `PORTAL_FORM_ROUTE`.
- **Writes are on the system path** after a read of the ticket under the customer's policy in the same request. The customer policies stay write-free; DOMAIN-RULES §1.3 names each write.
- **Same seam as email.** A reply calls `TicketLifecycleService.onCustomerReply` and then stores the message, activity and events as the inbound router does. Mark as solved is `closeByCustomer`; "New ticket about this" links with `linkContinuation`, which the emailed path now shares.
- **New values.** `portal` in `ticket_channel`, `ticket_participant_source`, `activity_via` and `csat_answer_channel`; `customer` in `actor_type`. `portal` joined `EMAIL_REPLY_CHANNELS`, so staff replies on a portal ticket are emailed. A participant added by a portal reply is not in the portal audience (`helpdock_portal_contact_ids` counts `agent` and `merge` only).
- **Choices to know.** A forged `private` is ignored, and an `about` that is not the customer's own closed ticket is dropped. A reply that arrives after the window closed is refused and the page redrawn; the typed text is lost in that race. The rating has no comment (the board shows stars only) and appears once the survey job has run. A portal-opened ticket gets no AI auto-reply, like a web form ticket. New ticket is always offered; with no department shown the page says new tickets are not available.
- **Where the board and the build differ.** The attachment hint uses the web form's wording. Reply on the solved card is a native disclosure. The department choice is hidden when there is one department. The file input is native behind a styled label.

## Notes for later deliverables of M21-04

- M21-05 gets the coworker's reply already; M21-06 sets the visibility and `portal_private` in the admin; M21-07's "View this ticket" link lands on a page that now has the reply box; M21-09 should document the `portal` value in webhooks and reports.

## As built (M21-07, M21-09)

- **The link.** `apps/api/src/email/render-delivery.ts` decides (`viewLinkFor`) over the facts `EmailRepository.sendFacts` reads with the portal's own `readPortalSettings` and `findEmailOwner`; `customer-layout.ts` draws it. The address is `helpCenterSiteUrl` plus `SiteLinks.portalTicket`, so it carries `?lang=` and, without a verified domain, sits under `/hc/<brandId>`. `email.send` now takes `APP_URL`.
- **A CC sees the link** on a reply, because it is one message to the contact with the CC copied. It grants nothing: the page asks for sign-in and applies its own rules.
- **Reply parsing is unchanged.** A quoted email with the link is cut at the mail client's own quote markers, as before; the parser does not read our reply marker.
- **Webhook gap closed.** `closeByCustomer` writes a `ticket.closed` activity row, not a status change, so `ticket.status_changed` was never sent for Mark as solved. It enqueues it now.
- **Reports** needed no code: rollups group by the ticket's channel, and nothing reads `csat_answer_channel` but the rating itself. Chart colours follow rank, not channel, and a sixth series folds into "Other" (DESIGN §9).
- **SLA policies have no channel condition** (department and priority only), so there was nothing to accept there.

## As built (M21-10)

- **Accessibility.** `apps/api/e2e/portal-a11y.spec.ts` puts 25 states of the portal through the help center's checks, in `en` and `ar`; the record is in the [accessibility audit](accessibility-audit.md#customer-portal-m21-10). It found and fixed a missing focus ring on the ticket search, two current-page marks lost in forced colours, and names, companies and references that could reorder inside a sentence in the other script.
- **ZAP.** `zap.yml` scans the portal's sign-in page as a second target. It has no customer session, so the signed-in pages are not scanned.
- **Security review.** An independent review of M21-05 and M21-07 to M21-09 found no leak between customers or brands. It found three races between a sign-in link and a merge, an erasure or a removed address: a deadlock, an erased address left in a link row, and a merged-away contact signed in. Both sign-in writes now lock the contact before they write (`lockEmailOwner`), and each race has a test in `portal-lifecycle.integration.test.ts`.

## Notes for M21-04

- **Where things go.** The reply box, **Mark as solved** and the solved/closed cards go in `ticketMain` (`ticket-pages.ts`), after the thread and in the header row of `HelpCenter/Portal-Ticket`. `PortalTicket` has `mine` (whether the viewer opened it) for "no Mark as solved on a coworker's ticket" and `status` for the solved card; the closed-past-the-window rule needs the brand's reopen policy, which the DTO does not carry yet.
- **Writes run on the system path** after the guard has checked the session and the CSRF token (`PortalSite.#signedIn` gives the live session and its token; verify with `csrfValid`, which accepts the masked tokens the pages carry). The customer policies are still write-free.
- **Attachments.** The portal's download route and `MediaService.download` are reusable; uploads still need a presign route and the content policy.
- **After a reply** the page should return with focus on the new message (`article`s are already labelled by sender and time).
