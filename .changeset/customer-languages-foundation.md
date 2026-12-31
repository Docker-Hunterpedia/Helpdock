---
'@helpdock/api': minor
---

The groundwork for more customer languages (M17-01). A brand has one list of
languages it offers its customers, read at `GET /api/brands/{brandId}/languages`
and changed with `enabledLocales` on the brand update; every existing brand
keeps English and Arabic. A contact's language, in the public API and webhooks
too, can now be any of `en`, `ar`, `fr`, `es`, `de`, `pt-BR`, `tr`, `id` and
`fa`. The screens that use it follow in later changes.
