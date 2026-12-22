# Customer portal

The customer portal lets a customer sign in to a brand's help center, read their tickets there, answer them and open new ones. This guide covers signing in and out, the ticket list, the ticket page and what a customer can do on it, and the staff screens that control all of it (**M21-01** to **M21-04** and **M21-06**). The plan is [M21 Customer portal](../in-development/M21-customer-portal.md); the decision is [ADR 0059](../decisions/0059-customer-sessions-by-emailed-link.md).

## What it is

A customer opens **Sign in** on the brand's help center, types the email address they write to the brand from, and receives a link. Pressing **Continue** on the page that link opens signs them in for 30 days. There is no password: the mailbox is the credential, as it already is for email support.

Whoever can read the customer's mail within 15 minutes can sign in as them. A forwarded sign-in email works for whoever holds it, and a shared mailbox such as `support@client.com` makes everyone behind it one customer. This is the trust email support already rests on, and the email names the address and says what to do if nobody asked for it.

## Turning it on

The portal is off for every brand. An Admin of the brand turns it on under **Settings › Channels › Customer portal** (also in the command palette, `⌘`/`Ctrl` + `k`). It needs `brand:manage`, like the other channel pages; other roles do not see the entry.

| Setting | Meaning |
|---|---|
| **Customer portal** | The portal exists for this brand. With it off, every portal address answers the help center's own 404 and the header shows nothing new. The page shows where customers will find their tickets: the help center address followed by `/tickets` (the verified domain, or `/hc/<brandId>` while there is none). |
| **New customers may sign in** | An address with no contact may sign in too, and the first Continue creates the contact with that address as a verified email identity. Off by default: the [web form](web-form.md) stays the way in for strangers. |
| **Departments shown** | **All departments**, or **Only these** (at least one). A ticket in any other department is not listed and its address answers 404, even for its requester. |

**Save** applies all three at once and drops the brand's cached help center pages, so the header links appear or disappear straight away. Each change is in the audit log with its old and new value.

## Who sees what, and how to change it

A customer sees their own tickets: the ones they opened and the ones a staff member added them to. Whether they see their company's as well is set per account, under **Contacts › Accounts › (the account) › Customer portal**:

| Setting | Who sees the company's tickets |
|---|---|
| **Own tickets** (default) | Nobody. Each person sees only their own. |
| **Managers** | The members marked **Company manager** in the table below the choice. |
| **All members** | Every member of the account. |

The members table lists each contact filed under the account, their address and their last portal sign-in. That time comes from the sessions still open, so somebody who signed out, or whom you signed out everywhere, shows **Never** until they sign in again. The **Company manager** box can be ticked only while **Managers** is chosen. **Managers** and **All members** show a warning before you save: they show people's support history to their coworkers. A change applies on a signed-in member's next page; nobody has to sign in again. It is audited, with the visibility change and the managers added and removed. Saving needs `contact:write`; a Viewer can read the section.

A **Company manager** mark belongs to one company. Moving a contact to another account, taking them out of one, or deleting the account makes them a plain member; mark them again in the new company if you mean to.

> **After upgrading from 1.7.0:** 1.7.0 kept the mark when a contact changed account, so a manager moved between companies is still a manager in the new one and, under **Managers**, sees all its tickets. The upgrade does not guess which marks are wrong. If you moved contacts between companies on 1.7.0, open each account set to **Managers** and check who is ticked.

### Private to the requester

On a ticket, the **Customer portal** card in the details panel (shown while the brand's portal is on) has a **Private to the requester** switch. A private ticket shows only to its requester and to people your team added to it, whatever the account's setting; use it for payroll, HR or anything personal. **Now visible to** under the switch says who can see the ticket. The change is written to the ticket's activity and the audit log. It needs `ticket:write` and the ticket's department.

### Giving one more person access to one ticket

Open the ticket, open **Participants** and add the person's address. They see it after signing in to the portal with that address. Someone your team added shows **Added by *name***, and **Sees it in the portal** once the address is verified (signing in verifies it). A person who was only copied on an email shows **From email Cc**: they get replies by email but do not see the ticket in the portal. Adding the same address again from the panel raises them to added-by-staff.

### Signing a customer out

On the contact's page, the **Customer portal** card shows whether they have signed in, the address they sign in with, what they see and why, and their sessions (browser, last used, help center host). **Sign out everywhere** ends all of them after a confirmation; the next portal request goes to sign-in, and they can ask for a new link. It needs `contact:write` and is audited with the number of sessions ended. No IP address or session token is shown.

## How signing in works

1. The customer opens `/sign-in` on the brand's help center host (or `/hc/<brandId>/sign-in` while the brand has no domain) and types an address.
2. The page always answers **Check your email**, whether or not the address belongs to a customer. Only a malformed address gets an error. The lookup and the email are queued after the answer is sent, so the response time shows nothing either.
3. If a contact of the brand has that address as an email identity, verified or not, one email is sent. A contact that was merged into another or erased never gets one. With `newCustomers` on, any other address gets one too.
4. The link opens **Continue to your tickets**, which names the brand and the address and has one button. Opening it changes nothing, so a mail scanner or a link preview that follows the link does not use it up.
5. **Continue** spends the link (a `POST`), marks that email identity verified (source `portal.sign_in`; a new customer's contact is created through the same code the web form uses), starts the session and lands on **My tickets**, or on the page the customer was heading for.

A link works once, for 15 minutes, for one brand and one address. Asking again does not cancel an earlier link, so nobody can lock a customer out by requesting links for them. An expired link and a used link each have their own page with a way to ask for a new one; a link for another brand's help center is shown as expired.

### Limits

| Limit | Value |
|---|---|
| Link requests per address | 5 per hour |
| Link requests per IP address | 20 per hour |
| The Continue page and its button, per IP address | 30 per 15 minutes |

Over a limit the form shows the warning, disables its button and sends nothing. When the brand has the built-in check (the proof-of-work CAPTCHA) on for its [web form](web-form.md), the sign-in form asks for the same check above the button. A third-party CAPTCHA provider is not drawn on the sign-in form; the limits above still apply.

### The email

`Email/Portal-SignIn`: the brand's name, one sentence naming the address and the 15 minutes, one button, and one line saying the link works once and what to do if nobody asked for it. It is sent in the language of the page the link was requested from, from the brand's outgoing sender (or the install's), through the outbox, and carries nothing about any ticket.

## View this ticket in emails

Agent replies, both auto-replies and the satisfaction survey carry a **View this
ticket** link under the reply hint, in the customer's language, followed by "You
sign in with a link sent to your email. There is no password." Replying by email
still works and is still what the box says first. The chat transcript and the
sign-in email never carry it.

It is decided when the email is sent, and shown only when all of these hold:

- the brand is active and its portal is on;
- the ticket is not deleted, merged away or spam;
- the ticket's department is one the portal shows;
- the address the email goes to is an email address of the ticket's own contact
  (not merged away or erased). A CC is named on the same message, so it sees the
  link too, and the portal then applies its own access rules to whoever signs in.

The address is `/tickets/<reference>?lang=en` (or `ar`) on the brand's verified
help center domain, or under `/hc/<brandId>` on `APP_URL` while it has none. It
carries no token, email address or tracking, so a forwarded email opens nothing:
the page asks for sign-in and then returns to the ticket. If no valid address
can be made from these settings, the email goes out without the link. An email
already sent keeps its link after the portal is turned off; the page then
answers not found.

## What to know before turning it on

These behaviours are accepted, by design:

- **Whoever presses Continue is signed in as the address the page names.** A link is a bearer credential for 15 minutes. If someone opens a link another person requested, and presses Continue, they are signed in as that address. The page names the address and says what to do if nobody asked, and a mail scanner that only opens the link signs nobody in.
- **Any email identity of a contact lets the owner of that mailbox sign in as that contact, verified or not.** A ticket someone opened by typing another person's address on the web form or the widget is therefore readable by the owner of that mailbox, as is every other ticket of that contact. The link itself goes only to the mailbox.
- **Do not use the portal over plain http.** On an install whose `APP_URL` is `http://`, the cookies lose `Secure` and the `__Host-` prefix (a prefixed cookie would be dropped), so they can be read or planted on the network. Use https; plain http is for local development only.
- **Anyone can use up an address's 5 requests an hour.** Earlier links stay valid for their 15 minutes, so the owner is not locked out of a link they already have, but cannot ask for a new one until the hour passes.

### Reverse proxy and access logs

The link carries the token in the query string of `/sign-in/confirm?token=…`. Helpdock does not log it, but a reverse proxy in front of it (Caddy, nginx, a load balancer, a CDN) usually logs the full request line. For a link not yet spent, that log holds a working credential for up to 15 minutes (it works once, and only until Continue is pressed). Exclude the query for that path, or keep those logs as protected as the mailbox. In Caddy:

```caddyfile
log {
  format filter {
    request>uri query {
      delete token
    }
  }
}
```

and in nginx, log `$uri` rather than `$request_uri` for the site that serves the help center.

## Sessions

A session lasts 30 days from its last use: the server moves the expiry forward at most every 15 minutes and sends the cookie again with a fresh 30-day lifetime when it does, so a customer who visits at least once a month stays signed in. It is bound to the brand and to the help center host it was issued on, so a customer signs in once per brand and per host. The cookie is an opaque 256-bit token; only its SHA-256 is stored.

| | Brand's own host | `/hc/<brandId>` on the install's host |
|---|---|---|
| Cookie name over https | `__Host-hd_cs` | `__Host-hd_cs_<brandId>` |
| Cookie name over plain http | `hd_cs` | `hd_cs_<brandId>` |
| Attributes | `HttpOnly; Secure; SameSite=Lax; Path=/` (no `Secure` over plain http) | the same |

A session also ends, for good, when:

- the customer chooses **Sign out** (this browser) or **Sign out everywhere** (every session of the contact), from the menu that replaces **Sign in** in the header on portal pages, or your team chooses **Sign out everywhere** on the contact;
- the email identity it was issued for is removed, stops being verified, changes or moves to another contact;
- the contact is merged into another (the survivor's own sessions stay; undoing the merge brings none back) or erased;
- the brand turns the portal off or is deleted. Turning it on again, or restoring the brand, brings none back: customers sign in again. Unused sign-in links end with them.

Changing who may sign in or which departments are shown signs nobody out. Moving a contact between accounts or changing an account's setting signs nobody out either; what they see changes on their next page. A link already sent to an address that a merge moved signs in the surviving contact.

The nightly retention run deletes expired sessions, and sign-in links a day after they expire ([data retention](data-retention.md)).

Every page of the portal is private (`Cache-Control: private, no-store`), is not indexed and never enters the help center's page cache. The "My tickets" and "Sign in" links in the header are the same for every visitor, so public pages stay cacheable; the signed-in menu appears only on portal pages. Every form carries a CSRF token.

Sign-ins, sign-outs and refused links are security events in the application log, without the address. They are not audit-log rows.

## My tickets

After signing in, **My tickets** (`/tickets`, below `/hc/<brandId>` while the brand has no domain) lists the customer's tickets. It is made for the board `HelpCenter/Portal-Tickets`.

### What a customer sees in the list

- **Mine:** tickets the customer opened, on every channel (email, web form, widget, Telegram, WhatsApp, Messenger, Instagram), and tickets a **staff member added them to as a CC** while the address is a verified identity of theirs. A person who was copied only on an inbound email does not get the ticket in their portal.
- **Open and Solved.** Open is the default. A ticket is Solved once its status is closed.
- **One of four words**, whatever the brand called its statuses: **Open**; **Waiting for you** (the status is one where the ball is with the customer); **Waiting for us** (on hold, escalated, or snoozed); **Solved**.
- Each row: the subject, the reference (`HD-1042`), when it last changed ("2 hours ago", "yesterday", a date once it is a month old), and **Only you** on the customer's own ticket that is private. Newest change first, 20 to a page; **Show more** is a plain link, so the page works without JavaScript.
- **Search** matches the subject (anywhere in it) and the reference or its number (`HD-1042`, `hd-1042`, `1042`), only among the tickets the customer may see. It is a case-insensitive "contains" on the subject, so on a very large company it reads the company's tickets rather than an index of words.
- **Empty states** say where tickets come from. The list has a **New ticket** button, and so does the empty Open state.

### The company view

Only when the customer's company is [set](#who-sees-what-and-how-to-change-it) to show **All members**, or **Managers** and the customer is a manager, the list has a **Mine / *Company name*** switch with counts. **Company** lists every ticket of the company that is not private, each row saying who opened it ("Opened by you", "Opened by Omar Saleh"). A person's name is shown, never an address. Two notices, which cannot be dismissed, say what the company can see:

- a member of an **All members** company is told, on Mine, that the people at the company can see the tickets they open;
- a manager is told, on Company, that they see every ticket because they are a company manager.

A ticket staff marked **private** shows only to its requester and to staff-added CCs, whatever the setting. A customer whose company shows only their own tickets has no switch, and `?scope=company` is ignored.

### The ticket page

`/tickets/HD-1042`: the subject, the reference, the status, who opened it ("Opened by you · 10 Nov 2026 · by email"), then **every public message** and every assistant message, oldest first, each in an article named by its sender and time. Times are in the brand's time zone, never the viewer's. A message shows who wrote it: **You**; a coworker by name with a **Coworker** tag; staff by their public name ("Lina from *Brand*", DOMAIN-RULES §2.10, with a **Support** tag), never their full name, address or job title; the assistant and automatic messages as the brand's name. Message text is shown as plain text in paragraphs; formatting an agent used is not drawn. Attachments are links to `/tickets/HD-1042/attachments/<id>`, which check the ticket, then redirect to a short-lived download address (five minutes). A copied link stops working.

If tickets were merged into this one, their public messages appear in the thread in time order, **but a merge does not undo what hid a ticket**: a merged ticket that is private is shown only to its own requester (unless this ticket is private too, when it has this ticket's audience), one that was in a department the portal does not show before the merge is never shown, and neither is a spam or deleted one. Nothing marks the place of a withheld message, and its files answer 404. The merged ticket's own reference sends the customer to this one, but only if they can see it.

What a customer can do on the page is below.

### What is never shown

Internal notes, system lines, activity, tags, priority, SLA, who the ticket is assigned to, custom fields, the assistant's sources and costs, email headers, other people's addresses, and tickets that are deleted, spam, merged away, in a department the portal does not show, or another company's. A ticket the customer may not see, one that does not exist, and a malformed reference all answer the **same** page: the help center's "We can't find that page", with status 404, never "forbidden". A file of a note, a file still uploading, and another customer's file answer 404 the same way.

## What a customer can do

Every action is a form that works without JavaScript and answers with a redirect, so a refresh never sends it twice. It is made for the board `HelpCenter/Portal-Ticket`.

| Action | Who |
|---|---|
| Reply to a ticket | The requester, a staff-added CC, and a coworker who sees it through the company view |
| Mark as solved | The requester |
| Rate a solved ticket | The requester |
| New ticket about a closed one | The requester |
| Open a new ticket | Any signed-in customer |

A ticket the customer cannot see, and an action that is not theirs, both answer the same 404 as a page that does not exist. An address on the brand's block list writes nothing.

### Replying

The message is plain text, 1 to 20,000 characters, with up to five files (fewer where the brand's content policy says so). It is stored as a public message from the customer on the channel `portal`, and does exactly what an emailed reply does: it reopens a solved ticket inside the reopen window, moves the status, runs SLA clocks and rules, and notifies agents and webhooks. The files are checked as every upload is ([attachments](attachments.md)): the bytes must match the type, images are re-encoded and every file is scanned. A refused file sends the form back with the text kept and the file named; nothing is stored. An accepted file appears on the page once it has been checked, usually within a few seconds; reload if it is not there yet.

A coworker who replies is added to the ticket as a participant (source `portal`). That does **not** let them keep the ticket: they see it through the company's setting only, so if the setting is narrowed later, they lose it. Like every participant they also get the team's later replies by email, whatever the setting or the private mark says, until someone removes them under **Participants**.

### Solved and closed

**Mark as solved** closes the ticket and writes "… marked this solved from the portal" in the ticket's timeline. The satisfaction survey follows the brand's usual close rules. While the reopen policy allows, the page offers **Reply** (which reopens the ticket) and, where the brand asks for ratings, five stars. The stars appear once the survey has been created in the background, so a customer may need to reload. A ticket is rated once per close; there is no comment field.

Past the reopen window the page says the ticket is closed and offers **New ticket about this**, which opens the new-ticket form and links the two tickets as an emailed reply to a closed ticket does.

### A new ticket

The form has the fields of the brand's [web form](web-form.md) without name and email, and the departments the portal shows (no choice when there is only one). The ticket is filed on channel `portal` and routed, answered and timed like a web form ticket. **Only I should see this ticket** appears when the company's setting lets coworkers see tickets; it marks the ticket private. No CAPTCHA is asked of a signed-in customer.

### Write limits

| Limit (per signed-in session) | Value |
|---|---|
| Replies | 20 per hour |
| New tickets | 5 per hour |
| Mark as solved and ratings together | 30 per hour |

Over a limit the answer is a plain 429 with `Retry-After`. The counts are per api replica, like every limit.

### Limits to know

- A thread shows its first 500 messages. A message longer than 200,000 characters is cut with an ellipsis and says it is shown in part; a message shows its first 50 files and "and N more files"; a subject is cut at 1,000 characters and a file name at 255.
- **Limits per signed-in session**: 120 page views (the list and the ticket pages together) and 60 file fetches in five minutes. Over a limit the page is a plain 429 with `Retry-After`. A person reading tickets stays well under; a script walking references does not.
- A person's name is shown to coworkers only when it is a name: a WhatsApp number, a Messenger, Instagram or Telegram id, an Instagram handle or the widget's `Visitor xxxxxx` is never shown, and the page says "a coworker" or "another participant".
- A help center served on a brand's own domain over plain http on a non-standard port (local development) gets absolute links, such as the one in the sign-in email, without the port, because the portal builds them from the verified domain and never from the `Host` header as sent. The pages themselves, and the install's `/hc/<brandId>` path, are fine. Use https, or the `/hc/<brandId>` path, when developing.

## For customers

Your own help center page can say:

> **Signing in to see your tickets.** Open Sign in, type the email address you write to us from, and we send you a link. Press Continue on the page it opens. The link works once and for 15 minutes. You stay signed in on that browser for 30 days after your last visit. Use **Sign out everywhere** if you used a shared computer. If you did not ask for an email, ignore it: nobody is signed in until Continue is pressed.
