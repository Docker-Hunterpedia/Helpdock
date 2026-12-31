---
'@helpdock/api': minor
---

The API accepts a brand's own texts in every language the brand offers, beside
English and Arabic, and shows them to customers in their language: greetings,
auto-replies, names and labels, help center names and links, canned replies, the
handoff message, the Telegram welcome, signatures and job titles. The brand
languages endpoint counts what each language is missing. Upgrading rewrites no
data, and a client that sends only `en` and `ar` leaves the other languages as
they are. The admin's forms for them follow (M17-10).
