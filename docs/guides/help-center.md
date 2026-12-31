# Help center

The published help center: the pages customers read on a brand's own domain, what search engines are told about them, and how they look (M5-03, M5-04, M5-06; [ADR 0015](../decisions/0015-help-center-pages-rendered-by-the-api.md)). Writing articles is **Help center › Articles**; who may read them is **Help center › Settings › Who can read it** ([M5 doc](../completed/M5-help-center.md)).

Article titles allow up to 500 characters. Search descriptions allow 160
characters, and article HTML allows 500,000 characters. Category and section
names allow 120 characters in each language; category descriptions allow 300.
These limits apply to the editor/API and the M11 import writer. Imported source
descriptions exceeding the display limits remain in private import metadata;
oversized article bodies and category/section names must be resolved before loading.

## Where it is served

| Address | When |
|---|---|
| `https://<help center host>/` | The brand has a verified help center domain (Brand › Domains). Every path on that host is the help center's. |
| `<APP_URL>/hc/<brandId>/` | Always, including before the brand has a domain. Once it has one, these pages point search engines at the domain. |

Every language the brand offers has its own addresses (`/en/…`, `/fr/…`, `/pt-BR/…`; other casing redirects). `/` sends the reader to the language they picked before, then their browser's, then the brand's default. An address of a language the brand does not offer, or has stopped, redirects (302) to the same page in the default language.

With two languages the header links to the other one. From three it has a language menu that lists each by its own name and leads to the same page. Picking from the menu stores `hd_hc_lang`, a strictly functional cookie (HttpOnly, SameSite=Lax, one year, `Secure` over https) that only decides where `/` goes. Dates use the language's own formats; Persian uses the Persian calendar with Latin digits. A word the catalog lacks shows in English; category, section and link names you have not written in a language read as [your other texts do](languages.md#texts-you-write).

The pages are:

| Path | Page |
|---|---|
| `/<locale>` | Home: search, category cards, featured and popular articles, "Still need help?" |
| `/<locale>/categories/<slug>` | A category and its sections, five articles each with "See all" |
| `/<locale>/sections/<slug>` | One section with all its articles |
| `/<locale>/articles/<slug>` | An article, "Was this helpful?", related articles, "Still need help?" |
| `/<locale>/search?q=` | Search results |
| `/sitemap.xml`, `/robots.txt` | For search engines (below) |

An article not written in the language asked for is shown in the brand's default language with a notice. A visitor asking for a draft or an internal article gets the same "We can’t find that page" (404) as for an address that never existed; an archived article answers "This article was archived" (410).

"Still need help?" links to the [web form](web-form.md). Where the brand's widget may run on the help center's address (Channels › Chat widget, allowed origins, for example `https://support.acme.com`), the page loads the widget and "Chat with us" opens it.

Every page starts with a **Skip to content** link, hidden until a keyboard user reaches it, that moves focus past the header to the page's content (M9-04).

### Was this helpful?

The card at the end of an article takes one answer per visitor and article version, and a second answer replaces the first. The pages have no script, so each step is its own page load:

1. **Yes** is recorded and the card turns into the thanks (`?feedback=1`).
2. **No** is recorded and the card asks **What was missing from this article? (optional)** (`?feedback=no`), with focus in the note field. The note holds up to 1,000 characters, and the hint under it asks for no card details and says nobody replies to it.
   - **Send** records the "No" again with the note and shows the thanks.
   - **Skip** shows the thanks and sends nothing more.
   - **Yes** on this step changes the answer, and any note typed is dropped.

Notes are counted on Help center › Insights. Staff answering on their own help center are thanked but not counted.

One address may send 30 answers in 15 minutes to one brand's help center; past that the post is answered 429 and nothing is recorded, and the refusal is counted as `rate_limit_refusals_total{bucket="hc-feedback-ip"}`. There is no CAPTCHA on the card: one on a "Was this helpful?" button would cost more answers than it saves.

## Writing in more than one language

An article has one version per language, each with its own title, text,
visibility and status. **Help center › Articles** lists a chip per language.

With three languages or more:

- several missing versions share one chip, such as "2 missing";
- in the editor there is one row per language with its state, the default first.

With any language besides English and Arabic:

- the **Language** filter offers "Missing in …" for each language, and
  "… articles" on [Brand › Languages](languages.md) opens the list filtered that
  way;
- **Start from the … text** on a version that is not written yet copies the
  default language's title, description and body into a draft. Nothing is
  published.

A version in a language the brand has stopped is hidden from customers and kept.
The editor says so under the language rows and opens it from there.

## Staff on the help center

Staff read internal articles, with an **Internal** badge, and an internal-only help center, once they open it from the admin:

- **View help center** at the top of Help center, or **Preview** in the article editor (the article as last saved, whatever its status), open it in a new tab already signed in.
- On an internal-only help center, **Sign in with your staff account** does the same after the admin's sign-in.

This works on the brand's own domain because the admin hands the help center a one-minute, one-use pass, which the help center exchanges for its own cookie (`hd_hc_staff`, eight hours). Signing out of the admin — or being signed out by a password reset or a role change — ends it on the next page. **Sign out** in the help center's header ends it at once.

## Caching

Pages a visitor may read are kept in Redis and sent with `Cache-Control: public, s-maxage=300, stale-while-revalidate=60` and an `ETag`. Publishing, unpublishing, archiving, changing visibility, renaming or reordering, switching to internal-only and saving any Settings card drop the brand's cached pages; the change shows within the 60 seconds DOMAIN-RULES §5 allows, usually within a second or two. Pages for staff, previews, the internal-only wall and search results are `private, no-store` and never cached.

A CDN in front of the help center may keep a public page for up to five minutes; views it serves are not counted.

When a brand has the [customer portal](customer-portal.md) on, public pages show the same "My tickets" and "Sign in" links in the header to every visitor, so they stay cacheable; the portal's own pages (`/sign-in`, `/tickets` and the rest) are `private, no-store` and never cached.

## Search engines

- Every page a visitor may read has its canonical address, `hreflang` alternates (each published version of an article, each of the brand's languages for other pages) and `x-default`, Open Graph tags and structured data (`WebSite` with search on home, `BreadcrumbList`, `Article`).
- `sitemap.xml` lists the home pages and every public article in each language it is published in. It is empty of internal articles by construction, and answers 404 while the help center is internal-only.
- `robots.txt` keeps crawlers out of search results and names the sitemap; for an internal-only help center it disallows everything.
- Search results, the states and anything seen as staff are `noindex`.

## Help center › Settings

Admins and Team Leaders (`help_center:manage`); a Viewer sees the cards read-only. Each card has its own Save and writes an audit row, `hc_settings.updated`, naming the card.

| Card | What it sets |
|---|---|
| Theme | Accent (refused if it is below 3:1 against the page; the card shows how white text reads on it), surface tone, corner radius 0–12, light, dark or auto, the typeface pair, logo and favicon (PNG, JPEG, WebP or GIF, re-encoded and scaled to 512 px at most). The pairs are IBM Plex, Noto Sans (with Noto Sans Arabic) and Vazirmatn, all self-hosted; Arabic pages use the pair's Arabic companion. |
| Home page | Category cards, up to six featured articles in order (move one with the arrow keys on its handle), popular articles. Search is always shown. |
| Header and footer links | Up to eight each: a label per language (from three languages, one Label column under language tabs) and an `https://`, `http://` or `mailto:` address. |
| Custom CSS | Up to 20 000 characters, applied after the theme. Saving keeps only plain style rules and `@media` blocks; it removes `@import` and other at-rules, `url()` other than an inline image or an image uploaded here, `expression()` and script addresses, `position: fixed`, and anything with a backslash or a `<`. The card lists what it removed and why. |

The help center's address and certificate are on **Brand › Domains**; the widget's own theme is on **Channels › Chat widget**.

## Article proposals

**Help center › Proposals** (M7-05, `Admin/HelpCenter-ArticleApproval`): articles the assistant drafted from closed tickets, which an agent sent for approval with **Assist › Draft article from ticket** ([the AI guide](ai.md#agent-assist)). Admins and Team Leaders (`help_center:manage`) review them; a Team Leader sees the proposals of the departments they lead, because a proposal follows its ticket's department. The tab says how many are waiting.

- The draft is written from the ticket's **public** messages after PII redaction, grounded in public knowledge only, and the agent can edit it before sending. A ticket has at most one proposal waiting.
- The review shows the draft read-only, its source ticket and the agent's note, where it would go — section, language, visibility (public or internal) — and the AI draft's model, cost, redactions and citations.
- **Approve and open in editor** creates a **draft** article in the chosen section and visibility and opens it in the editor. Nothing is published, and the assistant cannot use it, until someone publishes it.
- **Reject…** asks for a reason, which the proposal keeps.
- Proposing, approving and rejecting are audited (`help_center.proposal.created`, `.approved`, `.rejected`); the ticket's thread shows "… proposed an article · waiting for approval".
