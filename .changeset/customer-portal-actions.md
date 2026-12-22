---
'@helpdock/api': minor
---

Customers can act on their tickets in the portal (M21-04): reply with attachments, open a new ticket (with "Only I should see this ticket" where the company can see tickets), mark their ticket solved, reopen it by replying inside the brand's reopen window, rate it, and past the window open a new ticket linked to the old one. A reply or a ticket from the portal carries the channel `portal` and behaves as an emailed reply or a web form ticket does. Adds migration `0080_portal_actions`.
