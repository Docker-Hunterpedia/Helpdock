---
"@helpdock/api": patch
---

The api no longer stops with an error when it cannot send a live update because its Redis connection has closed, as happened when shutting down with staff pages open.
