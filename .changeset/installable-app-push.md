---
"@helpdock/api": minor
---

Push notifications now stop on a browser or device when its session is ended:
signing out, signing out everywhere, signing a browser out from Security,
changing or resetting the password, a second-factor reset, or deactivating the
account. A session that simply ran out, or ended because a role changed, keeps
them. Each notification also tells the installed app how many are unread.
Browsers that already have push on keep working.

This release adds one database migration (0091).
