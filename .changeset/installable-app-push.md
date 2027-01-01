---
"@helpdock/api": minor
---

Push notifications now stop on a browser or device when its session is ended:
signing out, signing out everywhere, signing a browser out from Security,
changing or resetting the password, a second-factor reset, or deactivating the
account. A session that simply ran out, or ended because a role changed, keeps
them. Each notification also tells the installed app how many are unread.
Browsers that already have push on keep working.

Helpdock also has what a browser needs to install it as an app: its name and
icon, three shortcuts (My open, Unassigned, New ticket), and a small page that
says so when you are offline or the server does not answer. Clicking a
notification now opens the ticket in the window you already have, without
reloading it.

This release adds one database migration (0091).
