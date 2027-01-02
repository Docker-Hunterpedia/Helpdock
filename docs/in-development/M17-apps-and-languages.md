# M17 Apps and languages

Status: in progress. Release 1.11.0 (M17-01 to M17-04, M17-10) shipped on 2026-12-31, with French in beta. Release 1.12.0 (M17-06, M17-08) shipped on 2027-01-01; its push matrix on real devices has not been run. Release 1.13.0 (M17-07, M17-11) shipped on 2027-01-02; its phone layouts have not been tried on a real device. The French catalogs of M17-03 were contributed in [#492](https://github.com/Docker-Hunterpedia/Helpdock/pull/492).
Owner: @Docker-Hunterpedia
Phase: 5 — 1.x. Releases: 1.11 to 1.13 (owner decision D-79)
Depends on: M4 (widget protocol), M3-07 (web push), M5 (help center)
Effort: about 59 working days for one person, about 12 weeks; 6 weeks of calendar time with parallel tracks (see Deliverables)
PRD: [Phase 5 · M17](../planning/PRD.md#m17-apps-and-languages)
Owner decisions: D-46 to D-49 in [decisions-1-x.md](../planning/decisions-1-x.md#m17-apps-and-languages) (the split from M20 is D-02)
ADRs (proposed): [0047](../decisions/0047-locale-registry-and-lazy-widget-locales.md), [0048](../decisions/0048-translations-through-hosted-weblate.md), [0049](../decisions/0049-installable-admin-before-native-agent-apps.md)

More locales on the customer surfaces and then the admin, a contributor translation workflow, and Helpdock as an installable app on desktop and phone with mobile agent layouts.

## Why M20 is a separate milestone

The draft for this area covered about 105 person-days in four tracks and
recommended running it as two milestones. This plan does so: M17 holds the
languages track and the installable desk (about 59 days), and
[M20 Native clients and SDKs](M20-native-clients-and-sdks.md) holds the widget
client, the React Native and Flutter SDKs and the desktop shell (about 45–57
days). The second half is a milestone of its own, not "M17b", because
deliverable ids, issues and GitHub milestones follow `M<n>-<nn>` and a letter
suffix would break that, and because the two halves have different
dependencies, exit criteria and release timing: M17 is proposed for 1.3, and
M20 waits until the PWA from M17-06 has shown demand. The owner confirms the
split in D-02.

Effort is in working days for one experienced contributor working with AI
agents, with the Definition of done included: tests, docs and review fixes.
Calendar time with agents will be shorter, but review and translator time are
human time that agents do not shorten. Translator time is not counted.

## Goal

The people Helpdock serves read it in their own language: first the
customer-facing surfaces, then the agent app. Contributors can translate
without touching code. Agents get Helpdock as an installable app on desktop and
phone, with notifications and a badge, without the project running any push
service.

## Recommended order (value per effort)

1. **Customer-facing locales** (widget, help center chrome, CSAT page, web form,
   customer emails): about 450 strings per locale and the widest reach. The
   work is mostly translation once the infrastructure exists.
2. **Installable admin (PWA) and mobile agent layouts**:
   - Web push and a service worker already exist
     ([ADR 0002](../decisions/0002-web-push-via-vapid.md),
     `apps/admin/public/sw.js`).
   - The manifest and the Badging API make Helpdock installable on Chrome and
     Edge (desktop and Android) and Safari (macOS "Add to Dock", iOS home
     screen with push on 16.4+).
   - Mobile layouts are the real work.
   - This one track covers most of what a desktop shell or a phone app would
     give an agent, at a fraction of the cost.
3. **Admin app locales**: about 5,800 strings across 29 namespaces; the large
   translation effort, so it comes after the workflow has proved itself on the
   customer surfaces.
4. Later, in M20: the headless widget client and the React Native SDK, then the
   desktop shell, with Flutter community-led.
5. **Native iOS and Android agent apps: not in 1.x.** A native app needs APNs
   and FCM keys owned by the publisher, and therefore a push relay the project
   would have to run. That is a hosted service, against the self-hosted
   principle ([ADR 0049](../decisions/0049-installable-admin-before-native-agent-apps.md)).

## Scope

In scope: track D (languages, M17-01 to M17-05), track A (the installable desk,
M17-06 to M17-08) and docs (M17-09).

## Non-goals

- Native agent apps.
- A project-run push relay.
- The widget client, the React Native and Flutter SDKs, and the desktop shell:
  [M20](M20-native-clients-and-sdks.md).
- Offline ticket data in the PWA (the service worker caches the app shell
  only).
- Per-department language routing (backlog).
- Machine-translated catalogs shipped without human review.
- AI quality claims for languages without an eval set: auto-reply works in any
  language the model speaks, but the admin labels other languages "not
  evaluated" (DOMAIN-RULES §9 covers `en` and `ar` only).
- Arabic-Indic and Persian digits (DESIGN §7 keeps them a later setting).

## What exists today

- `packages/i18n` holds 29 namespaces per locale (`packages/i18n/locales/en/*.json`),
  `en` and `ar`, with a strict parity test.
- The `locale` Postgres enum is `('en', 'ar')` (`packages/db/src/schema/enums.ts`)
  and 12 columns in `packages/db/src/schema` use it; brands carry
  `default_locale`.
- The widget ships a catalog-compatible translator and lazy chunks
  ([ADR 0012](../decisions/0012-widget-bundle-shape.md)).
- The admin registers a service worker for web push (`apps/admin/public/sw.js`,
  ADR 0002); `push_subscriptions` is an install-scope table.

## Deliverables

**Track D — languages**

| Id | Deliverable | Spec | Effort (d) | Depends on |
|---|---|---|---|---|
| M17-01 | **Locale registry and plumbing.**<br>• `packages/i18n/src/locales.ts` is the single registry: code, native name, `dir`, CLDR plural categories, font script, Postgres text-search config (`english`, `arabic`, `french`, `spanish`, `german`, `portuguese`, `turkish`, `indonesian` …, and `simple` plus trigram for languages Postgres has no config for), status `shipped \| beta`, and per-surface completeness.<br>• Zod `localeSchema` and `widgetLocaleSchema` are derived from it; `locale` Postgres enum values are added by migration (`ALTER TYPE … ADD VALUE`).<br>• Two concepts kept apart: **UI locales** (catalogs shipped) and **content locales** (`brands.enabled_locales`, for articles, canned responses and auto-responders).<br>• Browser-language negotiation (`navigator.languages` → registry) in the widget and help center.<br>• Widget catalogs other than `en` and the brand default become **lazy chunks** (about 3 KB gzipped each), with the DOMAIN-RULES §14 amendment and the size check counting one alternative-locale chunk.<br>• Help center hreflang, sitemap and language switcher for N locales.<br>• Email templates (auto-acknowledgement, transcript, CSAT) per locale with `en` fallback.<br>• The parity test stays strict for `en`↔`ar`; other locales may fall back key by key to `en`, and a locale reaches `shipped` on a surface only at 100 % of that surface's keys. | R §4.13, D §5, §14; ADR 0047 | 10 | — |
| M17-02 | **Translation workflow**, [ADR 0048](../decisions/0048-translations-through-hosted-weblate.md) (recommended: Hosted Weblate on its free plan for libre projects).<br>• One component per namespace, in i18next JSON v4 format.<br>• Weblate opens PRs to a `translations` branch, and CI runs catalog checks: JSON validity, `{{placeholder}}` parity with `en`, CLDR plural keys, **no markup** (catalog strings are text), length budget for widget keys, no new keys that are not in `en`.<br>• A glossary of Helpdock terms; artboard snapshots from `docs/design/screens/` as screenshot context.<br>• `CONTRIBUTING.md` section, and a CODEOWNERS reviewer per language. `ar` stays maintainer-reviewed.<br>• Machine suggestions allowed in the editor, but a string ships only once approved by a reviewer. | AGENTS i18n rule | 4 | M17-01 |
| M17-03 | **Wave 1 customer-facing locales.** Proposed: `fr`, `es`, `de`, `pt-BR`, `tr`, `id` and **`fa`** (a second RTL language, to prove the RTL work is not Arabic-specific; IBM Plex Sans Arabic's Persian coverage to be checked, D-49).<br>• Surfaces: `widget`, `hcSite`, `helpCenter` (public parts), `csat`, `webform` and customer email templates. About 450 strings per locale.<br>• Engineering per locale: registry entry, fonts (IBM Plex Sans covers the Latin-script ones), Playwright smoke and an RTL snapshot for `fa`.<br>• Translator time is not counted: it is community or paid (D-48). | R §4.13 | 8 | M17-01, M17-02 |
| M17-04 | **Content locales for the help center and knowledge.**<br>• Articles, sections and categories in any enabled content locale, with the fallback locale.<br>• Search with the registry's text-search config, and `simple` plus `pg_trgm` for CJK, with a documented limitation.<br>• Retrieval's locale boost generalised from `en`/`ar`.<br>• The M11 importers stop skipping articles in enabled locales (their "other languages skipped" gap closes for those).<br>• AI admin shows "not evaluated" for a brand language without an eval set. | D §5, §8, §9 | 6 | M17-01 |
| M17-05 | **Admin app locales.** Infrastructure is ready from M17-01; this is the integration of the first one or two admin locales once Weblate reaches 100 % on all 29 namespaces (about 5,800 strings), the language picker in Me, and screenshot tests per new locale on the reference screens. Likely candidates are the first wave's most complete languages. | R §4.13 | 5 | M17-02, M17-03 |

| M17-10 | **Brand texts in every customer language** (D-80).<br>• What a brand writes for customers is stored as an English and Arabic pair today. It gains the brand's other languages: chat greeting, auto-replies, web form labels, options and thank-you, category and section names and descriptions, header and footer links, department names, canned replies and macros, the assistant's handoff message, the Telegram welcome, email signatures and job titles.<br>• Texts only staff read (views, tags, statuses, priorities) stay in English and Arabic.<br>• One admin component, `TranslatedField`: two languages look as today, three or more use one box with a tab per language.<br>• The count of missing texts per language on Brand › Languages. | ADR 0063; `Admin/Translated-Texts` | — | M17-01 |

**Track A — the installable desk**

| Id | Deliverable | Spec | Effort (d) | Depends on |
|---|---|---|---|---|
| M17-06 | **Admin PWA.**<br>• `manifest.webmanifest` served by the api per install (name, colours from DESIGN tokens, maskable icons, `display: standalone`, `shortcuts`: My open, Unassigned, New ticket).<br>• Service worker extended to cache the **app shell only** (hashed assets); API responses never cached; caches cleared on sign-out.<br>• **Badging API** (`navigator.setAppBadge(unread)`) driven by the notification bell's count.<br>• Notification click focuses or opens the ticket.<br>• "Install Helpdock" entry in Me › Notifications with the iOS home-screen instructions.<br>• Per-device push list with Remove in Me › Notifications (push subscriptions get a device label and last-used date). | R §4.9, ADR 0002, ADR 0049 | 5 | — |
| M17-07 | **Mobile agent layouts** (below 600 px, and DESIGN §6.5's breakpoints extended), built on M14-22's list-first narrow layout:<br>• ticket list with views switcher;<br>• ticket thread;<br>• composer (reply, note, macro, attachment);<br>• details as a bottom sheet (status, priority, assignee, department, tags);<br>• notifications;<br>• a bottom navigation (Tickets, Notifications, Search, Me).<br>Settings and admin pages show an "Open on a larger screen" state rather than a squeezed layout. New components (BottomNav, BottomSheet) are added to DESIGN.md §6 in the same PR. | DESIGN §6.5, §10 | 13 | M17-06, M14-22 |
| M17-08 | **Push on installed apps**: a test matrix (Chrome and Edge desktop, Android Chrome, macOS Safari Add-to-Dock, iOS 16.4+ home screen), payload deep links, and documenting the iOS and EU limitations already noted in ADR 0002. A Playwright check on the subscription and click routing (push delivery itself stays a manual matrix). | ADR 0002 | 3 | M17-06 |
| M17-11 | **The installed app's own name** (D-83): one name per server, set on System, used by the manifests and the install steps. | `Admin/System-AppName` | 1 | M17-06 |

**Cross-track**

| Id | Deliverable | Spec | Effort (d) | Depends on |
|---|---|---|---|---|
| M17-09 | **Docs:**<br>• `translating.md` (contributors);<br>• `languages.md` (operators: enabling content locales, search limits, AI evaluation coverage);<br>• `install-the-app.md` (the PWA per platform; M20 adds desktop downloads);<br>• `CONTRIBUTING.md` translation section;<br>• DESIGN.md §6 additions and the §7 note for `fa`; DOMAIN-RULES §14; ARCHITECTURE §1 (translation platform) and §2. | AGENTS DoD 1 | 5 | all |

**Totals:** track D 33 days, track A 21 days, docs 5 days: about **59 days**
(about 12 weeks for one person; about 6 weeks of calendar time with the two
tracks in parallel).

## Release 1.13: how it is built

Decided on 2027-01-01, when the screens were approved (D-82). Where this
section and the older text below disagree, this section wins. Boards:
`Admin/Mobile-TicketList`, `-Ticket`, `-Composer`, `-Details`, `-Tabs`,
`-LargeScreenOnly`.

**When it applies**

- Below 600 px (`usePhone`). From 600 px nothing changes. A computer zoomed to
  250 % or more reports a phone's width, so every action of the wider layout
  must still be reachable, by keyboard too.
- Targets are at least 44 px. No action needs a swipe or a long press.

**The frame**

- A bottom bar with Tickets, Search, Notifications and You replaces the top bar
  and the sidebar drawer. It is hidden while a ticket is open.
- `/search`, `/notifications` and `/you` are ordinary routes that also draw at
  wider widths, so turning the phone loses nothing. They are staff areas for
  the service worker.
- You holds what the sidebar and the account menu hold.

**Tickets**

- The view's name opens the views; filter and sort share one sheet; the search
  box moves to the Search tab. "Select tickets" in the list's menu shows the
  checkboxes, with the bulk actions at the bottom.
- A ticket shows a two-line header, one line of state that opens the details,
  the conversation, and a bar with Reply and Note.
- Writing is a screen of its own. Closing it keeps the draft with its ticket in
  memory (D-81); the bar then starts with "Draft:".
- Details is a bottom sheet. A choice opens in the same sheet and saves at once.

**Sheets and the phone's Back**

- A sheet, a choice inside it and the writing screen each add one history entry,
  so Back closes the topmost one first. An action that goes to another page
  from a sheet replaces the sheet's entry.

**Larger screen only**

- Settings except your own account, Help center and Reports show "Open this on
  a larger screen", with the page's link to copy and "Open it here anyway",
  remembered until the app closes (session storage). Contacts stays open.

**Notifications**

- A phone wakes a sleeping window slowly, and a window that answers a click
  late is reloaded today, which loses an unsent reply. The worker waits 5
  seconds instead of 1.

**Tests:** Playwright projects for a phone (Pixel 8 and iPhone 15 sizes, in
Chromium) in `en` and `ar`. Real devices stay a manual check.

**The app's own name (M17-11, D-83)** · board `Admin/System-AppName`

- Setting `app.name` (`HD_APP_NAME`), install scope, at most 30 characters on
  one line, trimmed. Empty means "Helpdock".
- The api writes it into `name` and `short_name` of both manifests and into the
  page's `apple-mobile-web-app-title`. Everything else in the manifests stays
  static, above all `id`, or an installed app would become a second one.
- Both files are public, because a browser reads them before sign-in.
- The install card and its steps use the name where a browser's menu shows it.
  Emails, customer pages and the product's own name do not change.
- It replaces the 1.12 rule that the manifests hold nothing about the install.

### Progress (1.13)

- [x] Frame: bottom bar, Search, Notifications, You, larger-screen page
- [x] Tickets: list, ticket, writing, details
- [x] Guide: `using-helpdock-on-a-phone.md`
- [x] App name (M17-11), and what to do after a domain change in `install-the-app.md`

## Release 1.12: how it is built

Decided on 2027-01-01, when the screens were approved (D-81). Where this
section and the older text below disagree, this section wins. Boards:
`Admin/Me-InstallApp`, `Admin/Me-Devices`, `Admin/InstalledApp`.

**The app**

- Two static manifests, `manifest.webmanifest` (en) and `manifest.ar.webmanifest`,
  with the same `id`, `display: standalone`, PNG icons (maskable too) and three
  shortcuts: My open, Unassigned, New ticket. The document links the one of its
  language. They hold nothing about the install, so the api does not build them.
- The service worker is registered when the staff app starts in a production
  build, not only when push is turned on.
- **It caches one thing: a small offline page** with its own style, script and
  font. Hashed assets are already kept by the browser's HTTP cache for a year,
  and a worker that served bundles could serve stale ones. It answers only page
  loads that fail on the network or that a proxy answers with 502 to 504 or 520
  to 526; `/api` is never touched.
- The offline page has two messages: no internet, and the server not answering.

**Notifications**

- A click hands the ticket's address to an open staff window, which goes there
  without a reload, because a reload loses a half-written reply. A window that
  does not answer within a second is navigated, as before; with no window one
  is opened.
- An unsent reply stays with its ticket while the agent is on another one: kept
  in memory only, per person, brand and ticket, at most 50, and gone on reload
  or sign-out.
- The icon number is the bell's unread count of the brand on screen. A push that
  arrives while Helpdock is closed carries the unread count of its own brand.
  Signing out clears the number.

**Devices**

- `push_subscriptions` gains `installed`, `last_used_at` and `session_family_id`.
  When the staff app starts with push on, it reports the device once, which
  refreshes the last two.
- A subscription ends with its session when somebody ended that session: sign
  out, sign out everywhere, a browser signed out from Security, a password
  change or reset, a second-factor reset, a deactivated or deleted account, a reused refresh
  token. A session that ran out, or that a role change or SSO sync ended, keeps
  it: the person did not ask for silence, and delivery already checks who may be
  told.
- A browser whose subscription belongs to somebody else drops it on the next
  sign-in, so the previous person's notifications stop on a shared computer.

**Updates**

- The app compares its version with the server's when its window becomes
  visible, when realtime reconnects, and every 30 minutes. A newer server shows
  one strip with Reload. Nothing reloads by itself.

**Not in 1.12:** phone layouts (M17-07), tickets offline, a desktop shell (M20).

### Progress (1.12)

- [x] Api, database and delivery
- [x] Manifest, icons, service worker, offline page
- [x] Install card, devices card, icon number, update strip
- [x] Guides: `install-the-app.md` (iPhone steps and Arabic menu names not yet checked on a device), `notifications.md` screen parts
- [ ] Push matrix on real devices (M17-08)

## Release 1.11: how it is built

Decided on 2026-12-31, when the screens were approved (D-80). Where this
section and the older text below disagree, this section wins.

**Two sets of languages**

- `Locale` stays `en | ar`: the staff app, `users.locale` and staff email.
- `CustomerLocale` is every code in the registry: `en`, `ar`, `fr`, `es`, `de`,
  `pt-BR`, `tr`, `id`, `fa`. Brands, contacts, customer email, the widget, the
  help center, the web form, the portal, CSAT and knowledge use it.
- Where a customer language reaches a staff surface, `staffLocaleOf` maps `ar`
  to `ar` and everything else to `en`.

**One list per brand**

- `brands.enabled_locales` decides every customer surface. There is no separate
  list for content. Existing and new brands start with `en` and `ar`, so an
  upgrade changes nothing a customer sees.
- `default_locale` must be in the list, and cannot be removed from it.
- A locale is **offered** to brands when its customer catalogs are at 90 % or
  more, counted from the catalog files. Below 100 % it is marked beta. A locale
  already on a brand stays on if its catalog later falls below 90 %.
- Stopping a language hides its articles and texts and deletes nothing.

**Choosing the language for a visitor**

- Widget: `data-locale`, the page's `lang`, the browser's languages, then the
  brand's default; the first one the brand has enabled wins.
- Help center: the address (`/fr/…`) always wins. The plain address uses the
  remembered choice, then the browser, then the default. A disabled language's
  address redirects (302) to the same page in the default language.
- A missing key falls back to English. A missing brand text falls back to the
  brand's default language, then English, then any language that has it.

**Persian** uses the Persian calendar with Latin digits (`fa-u-nu-latn`).
IBM Plex Sans Arabic covers every Persian letter (D-49), so no font is added.

**Migrations**

- Drizzle runs every pending migration in one transaction, and Postgres refuses
  to use an enum value in the transaction that adds it. No 1.11 migration may
  use a new locale as an enum literal; `hd_regconfig` compares text.

**Build order:** registry and database (M17-01) · brand languages screen ·
widget, and help center with the other public pages · brand texts (M17-10) ·
articles, search, retrieval and importers (M17-04) · catalog checks and
translator docs (M17-02) · French end to end (M17-03). A language other than
French ships in the release after its catalogs pass 90 % and a native speaker
has reviewed them.

### Progress

M17-01, registry, database and brand api (the screens follow):

- [x] Registry, language negotiation and completeness in `@helpdock/i18n`; server catalogs include French.
- [x] Migration 0089: locale enum, `brands.enabled_locales`, `hd_regconfig`, search columns written by triggers.
- [x] Customer-side schemas accept every registry code; `GET /api/brands/:brandId/languages` and `enabledLocales` on the brand update.
- [x] Brand languages screen: Settings › Brand › Languages
      ([guide](../guides/languages.md)). The Default language field moved there
      from General.
- [x] Widget, help center and other public pages.

On the languages screen, "… articles" opens the article list without a filter for the
language. The api refuses a change with no reason code, so the screen works out
which rule was broken from the list it reloads.

Left for later tasks by this one: help center addresses exist for `en` and `ar`
only, so a brand that defaults to another language, or publishes an article in
one, has no page for it until the help center task; knowledge chunk and Telegram
language detection know `en` and `ar`; customer dates and brand texts in other
languages still follow English outside the catalogs.

**Brand texts (M17-10).**

- [x] Admin's shared part: `TranslatedField`, `TranslatedGroup` and the
      conversions in `translated-value.ts` (component tests only).
- [x] Database and API: migration 0090 adds the `translations` columns, the
      write and read rules of DOMAIN-RULES §5.1 apply, and the languages
      endpoint counts what is missing.
- [x] Admin forms: chat greeting, auto-replies, web form thank-you, ticket
      field and department names, help center category, section and link
      names, canned replies and macros, the handoff message, the Telegram
      welcome, signature and job title. A brand with only English and Arabic
      sees the forms it saw before.
- [x] The "Texts you wrote" column, the "Missing in …" dialog and the "Texts
      missing in …" menu entry. "Write it" opens the form, on the record where
      the screen has an address for it, with that language's tab open.
- [ ] Custom field **options**. An option is one string that tickets store as
      the value, with no English and Arabic pair, so ADR 0063 does not cover it
      and no board shows it. It needs a design decision.

| Text | Stored in |
|---|---|
| Chat greeting | `widget_settings.appearance` |
| Auto-reply wording | `email_outbound_settings.auto_reply_templates` |
| Web form thank-you | `web_form_settings.thank_you` |
| Ticket field labels | `custom_field_defs.translations` |
| Department names | `departments.translations` |
| Help center category and section names, category descriptions | `hc_categories`, `hc_sections` |
| Header and footer links | `hc_settings.links` |
| Canned replies and macros | `canned_responses.bodies` |
| Assistant handoff message | `ai_settings.modes` |
| Telegram welcome | `telegram_bots.welcome_translations` |
| Signature, job title | `users.signature_translations`, `users.job_title_translations` |

**The chat widget (M17-01).** The browser half is built: the language
candidates, the lazy word chunks and their size cap, and the formats
([protocol](../guides/widget-protocol.md#choosing-the-language)), and the
server half answers `?locales=`.

**Catalog checks (M17-02).** `pnpm check:catalogs` runs in CI on every change
([what it refuses](../guides/maintaining-translations.md#what-ci-checks)), with
[translator](../guides/translating.md) and
[maintainer](../guides/maintaining-translations.md) guides. Translators work in
the [Hosted Weblate project](https://hosted.weblate.org/projects/helpdock/); no
language besides English and Arabic has a second reviewer yet.

M17-01, server half of the customer surfaces:

- [x] Help center in every enabled language: addresses, redirects, remembered choice, language menu, sitemap and `hreflang`.
- [x] One date helper, one brand-text fallback, and one rule for a contact's language across email, Telegram, chat lines and rules.
- [x] Web form, rating page and customer portal in every enabled language.
- [x] `?locales=` on the chat configuration.
- [x] Brand texts in the other languages (M17-10).
- [ ] The unsubscribe page stays English and Arabic: only staff receive the email that links to it.

M17-03, French end to end:

- [x] Every customer surface follows the contact's or visitor's French; one
      integration test runs the web form, acknowledgment, agent reply and survey
      (`csat/delivery.integration.test.ts`).
- [x] A help center or portal word French does not have yet shows in English,
      marked `lang="en"`.
- [ ] A French reviewer.
- [ ] 50 `hcSite` keys (the portal's reply, rating and new-ticket texts) are not
      translated; Weblate supplies them.
- [ ] The assistant's built-in handoff message (`ticket:system.aiHandoff`) is
      not translated; Weblate supplies it.

M17-04, articles, search, retrieval and importers:

- [x] Admin article list, filter and Language panel for every enabled language; "Start from the English text"; a stopped language's version stays reachable.
- [x] Drafts, proposals and assistant answers in the customer's language; customers never read a stopped language's article.
- [x] Chunk language from the article version; retrieval boost in every language.
- [x] Importers take the brand's languages.
- [x] Category and section names in further languages (M17-10); an import still brings English and Arabic names only.
- [ ] The "not evaluated" note in the AI admin: no board or section says where it goes. Brand › Languages already shows "Not tested".
- [x] A customer who asks for a person is handed over in every language: by pattern in English and Arabic, by the assistant's instructions in the others.

## Data model

One migration, numbered with the next free number at implementation time
(`0054_imports` is the last shipped).

- **`locale` enum**: new values per shipped locale (additive
  `ALTER TYPE … ADD VALUE`, outside a transaction as Postgres requires; the
  migration runner already handles separate statements). Every column that
  uses it (12 in `packages/db/src/schema`) accepts the new values with no
  further change.
- **Per-brand locales**: `brands.enabled_locales locale[] not null default '{en}'`,
  backfilled from today's `en`/`ar` use, with a check that `default_locale` is
  in it.
- **Search configuration**: `help_center_search` and `ticket_search_tokens`
  resolve their regconfig through a SQL function `hd_regconfig(locale)`
  generated from the registry, rather than the current two-language branches.
- **Push devices**: `push_subscriptions` (the existing M3-07 table) gains
  `device_label varchar(80)` and `last_used_at`.
- **No new tenant tables.** The public `client-config` route and the native
  sign-in exchange used by the desktop shell belong to
  [M20](M20-native-clients-and-sdks.md).

## Domain rules to add or change (proposed)

These land in DOMAIN-RULES with the deliverables, not now.

- **§14 Performance test conditions** (M17-01): alternative-locale widget
  chunks count one at a time towards the 100 KB lazy total, because only one
  ever loads; each locale chunk is capped at 4 KB gzipped.
- **§5 and §8** (M17-04): search and retrieval use the registry's text-search
  configuration per content locale.

## Security and privacy

- **Translations are untrusted input.**
  - Catalogs are text only; CI rejects HTML, `<`, `javascript:` and
    placeholders not present in `en`.
  - `<Trans>` components keep markup in code.
  - Email templates escape catalog strings (existing renderer rule).
  - Weblate PRs need a maintainer approval; its access is limited to opening
    PRs on one branch, never pushing to `main`.
- **PWA:**
  - No caching of API responses or attachments, so nothing is left on shared
    devices.
  - Cache and push subscription are dropped on sign-out and on "log out
    everywhere".
  - Manifest and service worker are served same-origin with the existing CSP.
  - Push payloads stay VAPID-encrypted (ADR 0002).
- **Locales and RLS**: no new tenant data. `enabled_locales` changes are
  `brand:manage` and audited.

## Design artboards

Drawn by the orchestrating session on the design canvas before the screens are
built.

| Artboard | For | Must show |
|---|---|---|
| `Widget/Locale-FA` and `HC/Article-FA` | M17-03 | The Persian RTL rendering of chat and an article, digits and mixed text per DESIGN §7 |
| `HC/LanguageSwitcher` | M17-01 | Switcher for 2 to 13 locales, current marked, native names, mobile variant |
| `Admin/Brand-Languages` | M17-01, M17-04 | Enabled content locales, default, per-locale article counts, "AI not evaluated" note |
| `Admin/Translated-Texts` | M17-10 | A text in two languages (as today), in three or more, an empty language, a form with two texts |
| `Admin/HelpCenter-ArticleLanguages` | M17-04 | Language panel for four and nine languages, article list chips, an unwritten version |
| `Admin/Me-Language` | M17-05 | Admin language picker with beta labels |
| `Admin/Me-InstallApp` and `Admin/Me-Devices` | M17-06, M17-08 | Install instructions per platform; push device list with Remove |
| `Admin/Mobile-TicketList`, `-Ticket`, `-Composer`, `-Details`, `-Tabs` (Notifications, Search, You), `-LargeScreenOnly`, each in **EN and AR** | M17-07 | The mobile agent flows; BottomNav and BottomSheet as new DESIGN §6 components |

## Tests

- **Unit:**
  - registry negotiation (`fa-IR` → `fa`, `pt` → `pt-BR`, `zh-TW` → none);
  - plural selection per locale;
  - the catalog lint rules;
  - `hd_regconfig` mapping;
  - badge count logic.
- **Integration:**
  - an article search in each content locale against real Postgres;
  - email templates rendering per locale with fallback.
- **Size:** widget initial bundle still ≤ 40 KB, each locale chunk ≤ 4 KB
  gzipped (new cap in DOMAIN-RULES §14).
- **Playwright:**
  - each wave-1 locale's widget and help-center smoke, with axe;
  - `fa` RTL snapshot against the mirrored `en` baseline (DESIGN §7's method);
  - mobile viewport projects (iPhone 15 and Pixel 8 emulation) for every
    M17-07 flow in `en` and `ar`;
  - PWA manifest and service-worker checks (no API response in Cache Storage
    after a session).
- **Manual matrix recorded in the milestone doc:** push on the platforms in
  M17-08.

## Docs

Listed in M17-09.

## ADRs

- **[0047](../decisions/0047-locale-registry-and-lazy-widget-locales.md)**, locale
  registry, UI vs content locales, regconfig per locale, and lazy widget locale
  chunks (with the DOMAIN-RULES §14 amendment).
- **[0048](../decisions/0048-translations-through-hosted-weblate.md)**,
  translation platform: Hosted Weblate. It is a contributor service, not a
  runtime dependency, but it gains PR access, so it is recorded. Crowdin was
  considered and rejected: proprietary, though free for open source. Weblate is
  itself open source and self-hostable, which fits AGPL Helpdock.
- **[0049](../decisions/0049-installable-admin-before-native-agent-apps.md)**,
  installable admin (PWA) before native agent apps, and no push relay in 1.x.

## Risks

| Risk | Impact | Mitigation |
|---|---|---|
| Translations stall below 100 %, so locales never ship | Medium | Customer surfaces first (small); `beta` status lets a brand opt in to a locale at 90 % or more with `en` fallback (owner choice, D-48); paid translation for wave 1 if needed |
| A wrong translation on a customer surface (legal, CSAT wording) | Medium | Reviewer per language, glossary, screenshot context, and per-brand overrides of individual widget strings (already possible in widget settings for greeting texts; extend only if asked) |
| Widget bundle grows with locales | High | Locale chunks are lazy, with a size cap per chunk in CI |
| Search in CJK is poor with `simple` | Low | Documented; trigram fuzzy helps; Japanese and Chinese placed in wave 2 |
| Mobile layouts fork the admin UI | Medium | Same components, responsive breakpoints, two new components only, screenshot tests at mobile size |
| iOS PWA push is unreliable (EU DMA changes) | Medium | Stated in the UI (ADR 0002), with email and in-app as fallbacks |

## Open questions

1. (D-02) **Split** this area into M17 "Apps and languages" and M20 "Native
   clients and SDKs" (done in this plan), or keep one milestone?
2. (D-46) **Wave 1 locales:** is `fr, es, de, pt-BR, tr, id, fa` right for
   Helpdock's audience? Is Urdu or Hebrew wanted early (RTL), or Hindi and
   Bengali for South Asia?
3. (D-47) Is **Weblate** (hosted, free for libre projects) acceptable, or should
   the project self-host Weblate, or keep PR-only translation?
4. (D-48) Should locales below 100 % be offered as **"beta"** to brands, or
   hidden until complete? Is paid translation acceptable for wave 1?
5. (D-49) **Fonts:** does IBM Plex Sans Arabic cover Persian and Urdu well
   enough to stay the default face for them? (Coverage to be verified.) DESIGN
   §8's curated brand fonts already include **Vazirmatn**, which is
   Persian-first and could become the admin default for `fa` instead.

## Build order

1. M17-01, then M17-02, then M17-03 and M17-04, in parallel with M17-06, then
   M17-07 and M17-08.
2. M17-05 when admin catalogs reach the threshold, which can trail the
   milestone.
3. M17-09 grows with each.

## Exit criteria

- [ ] The widget, help center, CSAT page, web form and customer emails are
      shipped in the wave-1 locales. A visitor whose browser asks for one gets
      it, with no layout regression, and `fa` passes the mirrored RTL snapshot
      test.
- [ ] The widget's initial bundle is still ≤ 40 KB, and each locale chunk is
      within its cap.
- [ ] Contributors can translate through Weblate, and CI rejects a catalog
      string with markup or a broken placeholder.
- [ ] Articles in an enabled content locale are searchable in that locale, and
      the AI admin marks unevaluated languages.
- [ ] Helpdock installs as an app on Chrome or Edge desktop, Android and iOS
      16.4+. It shows an unread badge, a push opens the ticket, and no API
      response is in Cache Storage after sign-out.
- [ ] An agent can triage, reply, note, assign and close a ticket on a 390 px
      screen, in `en` and `ar` (Playwright mobile projects with axe).

## External dependencies

| Needed for | Dependency | Owner | Status |
|---|---|---|---|
| M17-02 | A Weblate project (Hosted Weblate, libre plan) | @Docker-Hunterpedia | done |
| M17-03, M17-05 | Translators, community or paid, for wave 1 (D-48) | @Docker-Hunterpedia | needed |
| M17-08 | An iOS device and an Android device for the push matrix | @Docker-Hunterpedia | needed |
