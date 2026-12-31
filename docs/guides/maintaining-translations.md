# Maintaining translations

How the maintainer connects Hosted Weblate and merges what it sends. Contributors read [translating.md](translating.md).

The project exists at [hosted.weblate.org/projects/helpdock](https://hosted.weblate.org/projects/helpdock/), with nine components that read the `translations` branch. It is not connected to GitHub yet, so nothing translated there reaches the repository. The settings below are taken from the linked Weblate documentation or source, read on 2026-12-31; what could not be confirmed is listed at the end.

## Branches

[ADR 0048](../decisions/0048-translations-through-hosted-weblate.md): Weblate opens pull requests against a `translations` branch and never pushes to `main`.

1. Create `translations` from `main`.
2. Weblate reads that branch and pushes its commits to a second branch, `weblate-translations`, from which it opens the pull request.
3. Review and merge that pull request into `translations`.
4. To release the texts, open a pull request from `translations` into `main`, with a changeset.
5. After a release adds or changes English texts, merge `main` into `translations`, so that Weblate sees them.

## Connecting the repository

- Connect GitHub through the Weblate GitHub App, not by inviting the `weblate` user ([Accessing repositories](https://docs.weblate.org/en/latest/vcs.html)).
- The App is connected to a Weblate workspace and asks for read and write access to contents and pull requests ([GitHub App](https://docs.weblate.org/en/latest/admin/code-hosting.html)). Install it on this repository only. The branch rules of `main` are what stop a push there.

## Components

One component per file. For `widget`:

| Setting | Value | Source |
|---|---|---|
| File format | i18next JSON file v4 (`i18nextv4`), plurals as CLDR suffixes | [i18next JSON files](https://docs.weblate.org/en/latest/formats/i18next.html) |
| File mask | `packages/i18n/locales/*/widget.json` | [Component configuration](https://docs.weblate.org/en/latest/admin/projects.html) |
| Monolingual base language file | `packages/i18n/locales/en/widget.json` | same |
| Edit base file | off: English changes by pull request | same |
| Template for new translations | empty | [i18next JSON files](https://docs.weblate.org/en/latest/formats/i18next.html) |
| Source language | English | [Component configuration](https://docs.weblate.org/en/latest/admin/projects.html) |
| Repository branch | `translations` | same |
| Push branch | `weblate-translations` | [GitHub pull requests](https://docs.weblate.org/en/latest/admin/code-hosting.html) |
| Language filter | `^(en\|ar\|fr\|es\|de\|pt-BR\|tr\|id\|fa)$` | [Component configuration](https://docs.weblate.org/en/latest/admin/projects.html) |
| Adding new translation | contact maintainers: a language needs registering in code | same |
| JSON indentation (`json_indent`) | `2`. Weblate's [default is 4](https://github.com/WeblateOrg/weblate/blob/HEAD/weblate/trans/file_format_params.py), which fails `pnpm lint` here | [File format parameters](https://docs.weblate.org/en/latest/formats.html) |

The language codes Weblate writes for this format are the BCP ones (`pt-BR`), and it turns on the `i18next-interpolation` check ([source](https://github.com/WeblateOrg/weblate/blob/HEAD/weblate/formats/ttkit.py)).

Which files get a component: the customer files listed in [translating.md](translating.md#which-files-customers-see). Add the agent app's files when its languages are planned (M17-05). The [component discovery add-on](https://docs.weblate.org/en/latest/admin/addons.html) can create them from this expression:

```text
packages/i18n/locales/(?P<language>[^/]*)/(?P<component>widget|hcSite|webform|csat|email|ticket|telegram|meta|unsubscribe)\.json
```

The same add-on page describes **Cleanup translation files**, which removes keys English no longer has. Turn it on: the check rejects those keys.

## Review

- Turn on reviews in the project's workflow settings, and set the translation quality filter to "Only include approved translations". Reviews alone do not keep unapproved texts out of commits ([Translation workflows](https://docs.weblate.org/en/latest/workflows.html)).
- Each language needs a reviewer who speaks it. Arabic stays with the maintainer.
- Add the terms of the [glossary](translation-glossary.md) to the project's glossary, and give translators the screens in [docs/design/screens/](../design/README.md).

## What CI checks

Every change runs `pnpm check:catalogs` in the `checks` job. A change to catalogs alone also runs the unit, integration, API, admin, widget, browser, image and Semgrep jobs, because every app depends on `@helpdock/i18n`.

For each language except English the check refuses: invalid JSON; anything but text and nested groups; a key or file English does not have; an empty text; a plural form the language does not use, or a missing one; changed placeholders; markup, `javascript:`, `$t(`, or control and bidi-override characters that the English text of the same key does not have; a web or email address English does not have, except a translated sample such as `you@example.com`; and a `widget` text over 1.5 times the English length plus 20 characters. Arabic must also be complete. It prints how complete each language is.

The length limit comes from the strings in the repository, which Arabic and French pass. Short texts grow the most: the widest French ones are 26 characters against 7 in English, and 59 against 33.

Before merging, read the diff. The check cannot tell whether a text is correct.

## Not confirmed

- Whether the free plan for libre projects offers dedicated reviewers, and its conditions. The hosting page refused to be fetched.
- Whether Weblate writes `""` for a text not yet translated, or for a plural form left unfilled. The check rejects empty texts; if Weblate writes them, this has to be revisited.
- Whether Weblate produces exactly the plural forms the check expects. The [library it uses](https://github.com/translate/translate/blob/HEAD/translate/lang/data.py) lists the same forms as `Intl.PluralRules` for `ar`, `fr`, `es`, `de`, `pt`, `tr`, `id` and `fa`.
- Commit and pull request titles. Set them to Conventional Commits, or edit the title when merging.
