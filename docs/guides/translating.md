# Translating Helpdock

How to add or correct a translation, with or without writing code.

Helpdock is written in English. Every other language is a set of files with the same keys and translated texts. Arabic is complete and reviewed by the maintainer. A missing text in any other language is shown in English.

## Two ways to translate

### In Weblate, in your browser

A Hosted Weblate project for Helpdock is being set up ([ADR 0048](../decisions/0048-translations-through-hosted-weblate.md)). It is not open yet, so there is no address to give; this page will link it when it is. Until then, use a pull request, or report a wrong or missing text with the [Translation issue form](https://github.com/Docker-Hunterpedia/Helpdock/issues/new/choose).

Once it is open:

1. Sign in and choose the Helpdock project, your language, and a component. A component is one file, such as `widget` (the chat on a customer's website).
2. Translate one text at a time. The English text is shown beside yours.
3. Fix what Weblate flags, such as a placeholder that differs from English.
4. A reviewer approves your text. Only approved texts are sent to the repository.

A machine suggestion is a draft: read it and correct it before you save it.

### By pull request

1. Open a [Translation issue](https://github.com/Docker-Hunterpedia/Helpdock/issues/new/choose) first if the language has no folder yet. A new language also has to be registered in the code, which a maintainer or contributor does.
2. In your fork, edit `packages/i18n/locales/<code>/<file>.json`, where `<code>` is the language code (`de`, `pt-BR`). To start a file, copy it from `packages/i18n/locales/en/` and translate the texts. Keep the keys, the text before each `:`, exactly as they are.
3. Delete any line you have not translated. English left in a file counts as translated and hides what is still to do.
4. If you have Node.js 24, run `node scripts/check-catalogs.ts` in the repository. It needs no installation, and it names the file, the key and what to change. The same check runs on your pull request.
5. Open the pull request as described in [CONTRIBUTING.md](../../CONTRIBUTING.md).

## Which files customers see

Start with these: `widget`, `hcSite` (the published help center and the customer portal), `webform`, `csat` (the rating page), `email`, `ticket`, `telegram`, `meta` (WhatsApp, Messenger and Instagram) and `unsubscribe`. The other files are the agent app, which is offered in English and Arabic only for now.

## Placeholders

`{{name}}` and similar are replaced with a value when the text is shown.

- Copy each one exactly, with both pairs of braces. Never translate the word inside.
- Move it wherever your sentence needs it.
- Some carry a format, such as `{{count, number(numberingSystem: latn)}}`. Copy all of it.
- Tags such as `<bdi>…</bdi>` in the English text stay as they are, around the same words.

## Plurals

A text that counts something has one key per plural form, ending in `_zero`, `_one`, `_two`, `_few`, `_many` or `_other`. English uses `_one` and `_other`. Your language uses the forms that the Unicode rules (CLDR) give it: French has `one`, `many` and `other`; Arabic has all six; Indonesian has only `other`.

- If you translate one form of a text, translate every form your language has.
- `_other` must contain `{{count}}`. Another form may leave it out when your language spells the number, as Arabic does for two.
- A `_zero` form may also leave out the other placeholders, if the sentence says "none".

## What not to translate

- Helpdock, and the names of other products and services: Telegram, WhatsApp, Messenger, Instagram, Zendesk, Google Drive and so on.
- Placeholders, keys, tags, web and email addresses, file names such as `.env`, and keyboard keys.
- A brand's own texts. Each brand writes those in Helpdock; they are not in these files.

## Text only

A translation is shown as plain text. The check refuses HTML and web addresses that English does not have, `javascript:`, `$t(`, and invisible control characters that can reorder text. The right-to-left and left-to-right marks and the zero-width non-joiner are allowed.

Texts in the chat widget have little room. A `widget` text may be at most one and a half times the length of the English one, plus 20 characters. Placeholders are not counted.

## Beta and review

A language is offered to brands when the customer files are at least 90 % translated, and is marked beta below 100 %. A second person who speaks the language reviews it before it ships. The reviewer checks meaning, tone and the [glossary](translation-glossary.md), and looks at the screens in [docs/design/screens/](../design/README.md) when a text is unclear.
