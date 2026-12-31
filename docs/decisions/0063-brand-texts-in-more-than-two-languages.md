# 0063 Brand texts in more than two languages

Status: accepted (owner decision D-80, 2026-12-31)
Date: 2026-12-31

## Context

Texts a brand writes for its customers are stored as an English and Arabic pair,
in two shapes: a base column with an `_ar` column beside it (department names,
field labels, signatures, the Telegram welcome), and a JSON object keyed `en`
and `ar` (category names, canned replies, web form thank-you). The public API,
imports, exports and audit entries carry both shapes. Release 1.11 lets a brand
offer up to nine languages (M17-10).

## Decision

1. **Add beside, do not rebuild.** A column pair gains one `translations` JSON
   column holding only the other languages, keyed by locale. A JSON object
   gains optional keys. Existing columns, API fields and their meaning stay.
2. **One resolver.** Every customer surface reads a text through one function:
   the asked language, the brand's default, English, then any language that has
   it. An empty string counts as missing.
3. **Validated keys.** Only registry locales are accepted, with the same length
   limits as the English text. A language the brand has not enabled is refused
   on write and ignored on read, never deleted.
4. **Only customer-facing texts.** Views, tags, statuses and priorities are read
   by staff, whose app is in English and Arabic.

## Consequences

- An upgrade rewrites no data, and an API client that knows only `en` and `ar`
  keeps working.
- English and Arabic stay in their own columns while other languages are in
  JSON: uneven, but hidden by the resolver.

## Alternatives considered

- **A translations table** (owner, field, locale, text): one shape for all, but
  every read gains a join, and each owner's row-level security has to be
  repeated on it.
- **Moving every pair to JSON:** cleaner, but it changes the public API and
  rewrites every tenant's settings for no visible gain.
