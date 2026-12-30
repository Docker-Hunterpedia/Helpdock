---
'@helpdock/api': patch
---

A chat a customer wrote in while signed in on your site is no longer shown in that browser after they sign out, or to another customer who signs in on it. It comes back when they sign in again. This applies to existing chats of signed-in customers; a chat started signed out and continued signed in before this release cannot be told apart and stays as it was. A page left open for more than five minutes no longer signs its customer out by sending its identity again.
