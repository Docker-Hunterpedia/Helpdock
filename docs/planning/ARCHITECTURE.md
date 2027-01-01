# Helpdock — Architecture & Stack (v1)

Companion to `REQUIREMENTS.md` and `DOMAIN-RULES.md` (same folder). Behavioural contracts (authorization, ticket lifecycle, SLA maths, identity, knowledge visibility, delivery guarantees, operations) live in DOMAIN-RULES.md; this file describes components. Every choice below was checked against current package versions (September 2026). Pin ranges at scaffold time; Renovate keeps them current.

---

## 1. Stack at a glance

| Layer | Choice | Version (latest, Sept 2026) | Why |
|---|---|---|---|
| Runtime | Node.js | **24 LTS** | Current LTS; native `fetch`, WebSocket client, `--env-file` |
| Language | TypeScript (strict) | 7.x (native compiler) | 10× faster type-check; same semantics |
| Package manager | pnpm + Turborepo | turbo 2.10 | Fast monorepo, remote cache |
| Backend | NestJS | 12.0 | Modules, DI, guards, gateways, first-class BullMQ |
| Validation | Zod + nestjs-zod | zod 4.6 / nestjs-zod 5.5 | One schema → DTO + OpenAPI + client types |
| DB | PostgreSQL 17 + pgvector + pg_trgm | — | One store for data, search, vectors |
| ORM | Drizzle ORM + drizzle-kit | 0.45 / 0.31 | SQL-close, RLS-friendly, fast |
| Driver | `postgres` (porsager) | 3.4 | Fastest Node PG driver, prepared statements |
| Cache/queues | Redis 7 + BullMQ + ioredis | bullmq 6.3 / ioredis 6.0 | Jobs, delayed SLA timers, rate limits, sessions |
| Realtime | Socket.IO + Redis adapter | 4.8 / 8.3 | Multi-replica rooms; SSE fallback for widget |
| Email out | Nodemailer | 10.0 | SMTP per brand |
| Email in | imapflow + mailparser | 2.0 / 3.9 | IMAP IDLE/polling, robust MIME parsing |
| Telegram | grammY | 1.46 | Webhook + polling, typed Bot API |
| Meta channels | Graph API over `packages/net`, no SDK | `META_GRAPH_VERSION`, pinned (v25.0) | WhatsApp Cloud API, Messenger, Instagram with Instagram Login: six endpoints, and the SSRF policy covers the media URLs ([ADR 0025](../decisions/0025-meta-channels-through-one-graph-adapter.md)) |
| AI | @mariozechner/pi-ai + pi-agent-core | 0.73 | Multi-provider, API key **or** OAuth/subscription, cost tracking |
| Images | sharp | 0.35 | WebP conversion, thumbnails, EXIF strip |
| Audio/video | ffmpeg (static binary in image) | — | Voice-note normalization, video posters |
| Auth | argon2 + jose + otplib + @simplewebauthn/server | 0.45 / 6.2 / 13.5 / 14.0 | Hand-wired, auditable (passport was listed here but never installed). WebAuthn for staff passkeys, attestation `none`, EdDSA/ES256/RS256 only ([ADR 0050](../decisions/0050-passkeys-for-staff-over-webauthn.md)) |
| Staff SSO (M11) | openid-client + @node-saml/node-saml + @peculiar/x509 | 6.8 / 5.1 / 2.1 | OIDC and SAML 2.0 for staff, all IdP HTTP through `safeFetch` ([ADR 0026](../decisions/0026-staff-sso-over-saml-and-oidc.md), accepted) |
| Imports (M11, in development) | csv-parse + yauzl, vendor APIs over `packages/net` | 7.0.3 / 3.4.0 | Streaming CSV and zip for the manual mapper; connectors behind one interface in `@helpdock/importers` ([ADR 0027](../decisions/0027-imports-through-one-normalised-record-engine.md), accepted) |
| Storage | @aws-sdk/client-s3 | 3.x | S3 / MinIO / R2 — S3-only in v1 |
| Docs parsing | unpdf, mammoth, cheerio, playwright (optional) | 1.8 / 1.12 / 1.2 / 1.63 | PDF, DOCX, HTML crawl |
| Connectors | @notionhq/client, googleapis | 5.26 / 181 | Notion + Google Drive knowledge |
| Admin UI | Vite + React + MUI + TanStack Query + React Router | vite 8.3 / react 19.3 / mui 9.4 / rq 5.103 / rr 8.4 | Fast build, mature components, RTL support in MUI |
| Help center | Vite SSR React (served by Nest) | — | SEO + custom domains |
| Widget | Preact + Shadow DOM, Vite lib mode | preact 10.29 | < 40 KB, framework-free embed |
| i18n | i18next + react-i18next | 26.4 / 17.0 | JSON catalogs, RTL |
| Logging/metrics | pino + OpenTelemetry + prom-client | pino 10.3 | JSON logs, traces, `/metrics` |
| Tests | Vitest + Testcontainers + Playwright | 5.0 / 12.1 / 1.63 | Real PG/Redis in tests, e2e |
| Lint/format | Biome | 2.5 | One tool, fast |
| Release | Conventional Commits + Changesets | 3.0 | Auto changelog + semver |
| Antivirus | ClamAV container + clamscan | 2.4 | Optional attachment scanning |
| Reverse proxy | Caddy | 2.x | Automatic TLS, on-demand certs for custom domains |

Dropped from the original list: `EventEmitter` as a cross-service bus (Nest `@nestjs/event-emitter` is used in-process only for non-critical effects such as cache invalidation; anything with side effects goes through the transactional outbox, DOMAIN-RULES §6); Cloudflare/Vercel targets (v1.1+).

---

## 2. Repository layout

```
helpdock/
├── apps/
│   ├── api/            # NestJS — REST, WebSocket gateway, SSR host, worker (APP_ROLE)
│   ├── admin/          # Vite + React + MUI SPA (agents & admins)
│   ├── helpcenter/     # Vite SSR React app, rendered by api on brand domains
│   └── widget/         # Preact web component, built to a single JS file
├── packages/
│   ├── db/             # Drizzle schema, migrations, RLS policies, seed
│   ├── schemas/        # Zod schemas shared by api/admin/widget (single source of truth)
│   ├── ai/             # pi-ai wrapper: providers, embeddings, chunking, guardrails
│   ├── channels/       # ChannelAdapter interface + email, telegram, widget, form, api adapters; meta/ (whatsapp, messenger, instagram, M10)
│   ├── ui/             # Shared React bits (theme tokens → MUI theme, RTL provider)
│   ├── i18n/           # en/, ar/ catalogs for all apps + email templates
│   ├── config/         # Config loader: .env + DB settings, Zod-validated, typed
│   ├── net/            # SSRF-safe outbound HTTP client and URL policy
│   ├── connections/    # Read-only look-ups in connected systems: record shape, connectors, filters (M24)
│   └── jobs/           # Queue names, job schemas, outbox relay, idempotent consumers
├── docker/
│   ├── Dockerfile      # single image (api + worker + built admin/helpcenter/widget)
│   ├── docker-compose.yml
│   ├── docker-compose.dev.yml
│   └── caddy/Caddyfile
├── docs/               # Docusaurus or plain MD: install, config, channels, AI, API, security
├── .github/workflows/  # ci (lint, typecheck, test), release, docker publish, codeql
├── SECURITY.md · LICENSE (AGPL-3.0) · CONTRIBUTING.md · README.md
```

Rule: `apps/*` never import each other; they share only `packages/*`.

---

## 3. Runtime topology (Docker Compose)

```
                 ┌────────────┐   :443 / :80
   Internet ───▶ │   caddy    │  TLS (on-demand for brand domains)
                 └─────┬──────┘
        host-based routing: admin.example.com → api (serves admin SPA)
                         support.brandA.com  → api (SSR help center)
                         api.example.com     → api (REST/WS/widget)
                 ┌─────▼──────┐        ┌──────────┐
                 │    api     │◀──────▶│  redis   │◀───┐
                 │ (N replicas)│        └──────────┘    │
                 └─────┬──────┘                        │
                       │           ┌──────────┐   ┌────▼─────┐
                       └──────────▶│ postgres │   │  worker  │ (N replicas)
                                   │ 17+pgvec │   │ BullMQ   │
                                   └──────────┘   └────┬─────┘
                                                       │ IMAP poll, Telegram send,
        ┌──────────┐   ┌─────────┐                     │ SLA timers, AI, indexing,
        │  minio/  │   │ clamav  │ (optional)          │ webhooks, media transcode
        │  S3      │   └─────────┘                     ▼
        └──────────┘
```

- **One image, two roles:** `APP_ROLE=api` boots HTTP + WebSocket + SSR; `APP_ROLE=worker` boots only BullMQ processors and IMAP/Telegram pollers. Same code, same config.
- **Caddy on-demand TLS:** Caddy asks `GET /internal/domain-check?domain=…` before issuing a cert; api answers 200 only for verified brand domains (CNAME + TXT verified in admin). Behind Cloudflare proxy, on-demand TLS is skipped and host routing alone applies.
- Redis is used for: BullMQ, Socket.IO adapter, refresh-token state, throttler counters, short-lived caches (brand config, theme, help-center pages).

---

## 4. Configuration model

Two layers, one typed object (`packages/config`), validated with Zod at boot.

1. **`.env` — bootstrap + overrides** (required to start):
   `DATABASE_URL`, `REDIS_URL`, `S3_*`, `APP_MASTER_KEY` (32 bytes, base64), `APP_URL`, `APP_ROLE`, `NODE_ENV`, `PORT`.
   Any other setting *may* be set here; if it is, it **overrides** the DB value and the admin UI shows it as locked ("set by environment").
2. **Database `settings` table — everything else** (editable in admin): SMTP defaults, OAuth client ids/secrets, LLM providers, feature toggles, limits, branding, CAPTCHA keys, etc.
   Secret-typed keys are encrypted with AES-256-GCM under `APP_MASTER_KEY` (key id stored with each row for rotation) and never returned to the client after save. The Meta app's id, secrets and webhook verify token (M10) are install-scope keys here, `meta.*`.

Config is cached in-process with a Redis pub/sub invalidation so a change in admin applies to all replicas within a second, without restart.

---

## 5. Data model (core tables)

All tenant tables have `brand_id uuid not null` + RLS policy `brand_id = ANY(current_setting('app.brand_ids')::uuid[])`. Ticket-scoped tables additionally enforce department scope (DOMAIN-RULES §1.3). All policies are `FORCE`d; the runtime DB role is `NOBYPASSRLS` and separate from the migration owner role (DOMAIN-RULES §1.5). IDs are **UUIDv7** (time-ordered → good index locality). Ticket display numbers come from `brand_ticket_seq` (a sequence per brand, created with the brand).

```
users, user_brand_roles(user_id, brand_id, role, department_ids[])
brands(default_locale, enabled_locales), brand_domains(domain, kind: helpcenter|widget_origin, verified_at, txt_token)
departments, teams, team_members
contacts(brand_id, primary_email, phone, telegram_chat_id, external_id, visitor_ids[], account_id, account_role: member|manager)   -- account_role: M21-01, ADR 0060; reset to member by trigger when account_id changes (M21-08)
accounts(brand_id, name, domain, portal_visibility: own|managers|all)   -- portal_visibility: M21-01, default own, ADR 0060
customer_sessions(brand_id, contact_id, contact_identity_id, token_hash /*SHA-256, unique*/, created_at, last_seen_at, expires_at, user_agent_family, host)   -- M21-01, ADR 0059; system-written; ended by trigger and swept nightly (M21-08, DOMAIN-RULES §4.9)
customer_sign_in_tokens(brand_id, email, contact_id null, token_hash /*unique*/, expires_at, spent_at, created_at)   -- M21-01, ADR 0059; system-only
tickets(brand_id, number, prefix, subject, status_id, priority, channel, department_id, team_id, assignee_id, merged_into_id, split_from_id,
        contact_id, sla_policy_id, first_response_due_at, resolution_due_at, sla_breached, closed_at, custom jsonb,
        search tsvector, parent_id, imported_at, import_source, import_sla_started_at,
        account_id /*requester's account now, trigger-kept*/, portal_private, portal_eligible /*not deleted, merged away or Spam, trigger-kept*/,
        portal_contact_ids uuid[] /*requester + CCs with a verified email identity, trigger-kept; M21-01*/)
ticket_messages(ticket_id, department_id /*denormalised for RLS*/, portal_contact_ids, portal_account_id /*denormalised for the customer policy, M21-01*/, seq, client_id, kind: public|note|system|ai, author_type, author_id, body_html, body_text, channel,
                external_message_id, ai_meta jsonb)
attachments(message_id, s3_key, mime, size, kind: image|video|audio|file, variants jsonb, scan_status, portal_contact_ids, portal_account_id /*as on the message, empty for a note's file*/)
tags, ticket_tags, ticket_statuses, custom_field_defs
views, macros, canned_responses(locale), ticket_templates
sla_policies(conditions jsonb, time_mode, targets jsonb, escalation jsonb, position), business_hours(department_id null = brand, weekly jsonb), holidays,
ticket_sla_clocks(ticket_id, kind, cycle, is_current, target_minutes, elapsed_ms, checkpoint_at, paused_at, due_at, satisfied_at, breached_at, fired_steps)   -- DOMAIN-RULES §3
workflow_rules(trigger, conditions jsonb, actions jsonb, order, enabled), workflow_runs
channels(kind, config_encrypted, status, last_error) ; mailbox/telegram/widget/form/api rows
meta_accounts(brand_id, platform: whatsapp|messenger|instagram, department_id, external_id /*phone_number_id | page_id | ig_account_id; unique with platform across the install*/,
              waba_id, display_phone, username, access_token /*encrypted*/, token_kind, token_expires_at, token_refreshed_at, human_agent_enabled,
              subscribed_fields[], subscribed_at, subscription_checked_at, status: connected|token_expired|unsubscribed, last_event_at, last_error)   -- M10, ADR 0025
meta_conversations(brand_id, account_id, customer_id /*BSUID | PSID | IGSID*/, contact_id, ticket_id, wa_id, profile_name, username, last_inbound_at /*the reply-window anchor, DOMAIN-RULES §2.6*/)
meta_deliveries(brand_id, department_id /*denormalised for RLS*/, ticket_id, ticket_message_id, account_id, conversation_id, customer_id,
                status: queued|sent|delivered|read|failed|refused, parts_sent, platform_message_ids[], attempts, last_error, error_code, tag, template_name, pricing_category,
                sent_at, delivered_at, read_at, failed_at)
api_keys(brand_id, hash, scopes[], rate_limit, last_used_at, expires_at)
webhooks, webhook_deliveries
external_connections(brand_id, kind: woocommerce|shopify|zid|salla|custom, name, base_url, secret_encrypted, token_expires_at, status: pending|connected|needs_auth|error,
                     last_error_code, external_id_is_customer_id, show_to_agents, use_in_auto_reply, department_ids[])   -- M24-01, DOMAIN-RULES §22; no record is stored
widget_email_codes(brand_id, ticket_id, visitor_id, visitor_contact_id, ticket_contact_id, code_digest, address_encrypted, address_digest, wrong_attempts, expires_at, confirmed_at, proof_expires_at, ended_at, created_at)   -- M24-13: a chat's one-time code and the proof it becomes (DOMAIN-RULES §22)
hc_categories, hc_sections, hc_articles, hc_article_versions(locale, title, body, status, visibility, import_embedding_deferred), hc_settings, hc_media
hc_search_documents(version_id, locale, title, body_text, search tsvector, title_normalized), hc_search_log, hc_article_views, hc_article_feedback
knowledge_sources(kind: article|file|crawl|notion|gdrive, config_encrypted, sync_status)
knowledge_chunks(source_id, locale, content, embedding vector(<dims>), embedding_model, visibility, meta jsonb)   -- HNSW index; dims set by knowledge.configure (DOMAIN-RULES §8)
import_runs, import_records, import_mappings, import_external_ids, import_log, import_file_presets, import_files, import_ticket_inventory   -- M11, ADR 0027
hc_import_assets(brand_id, article_id, media_id, source, source_account_key, parent_external_id, locale, asset_external_id)
import_pages(brand_id, run_id, request_hash, response jsonb, run_scoped, slot)   -- immutable successful extraction GETs, claim-fenced; dropped at the next checkpoint unless a slot or run scope keeps them, all discarded when extraction ends
outbox(id, brand_id, event, payload jsonb, created_at, published_at), job_receipts(key, completed_at)   -- DOMAIN-RULES §6
ai_settings(brand_id, provider_id, model, embeddings_model, modes jsonb, guardrails jsonb, budget jsonb, system_prompt)
ai_calls(brand_id, ticket_id, purpose, model, tokens_in, tokens_out, cost, sources jsonb)
csat_responses, notifications, notification_prefs, audit_log, settings(key, value_encrypted, is_secret, updated_by)
```

Search: `tickets.search` and the help center index `hc_search_documents.search` (M5-05, one row per published article version, kept current from the `help_center.*` events) are tsvectors stemmed by the row's language through the SQL function `hd_regconfig` (M17-01; `simple` for Persian): `tickets.search` is generated with `english` for every language, `hc_search_documents.search` and `knowledge_chunks.search` are written by triggers; trigram GIN on subjects/titles for fuzzy matching; semantic search via `knowledge_chunks`. Under `FORCE`d row-level security Postgres cannot use those GIN indexes ahead of a policy (their operators are not `LEAKPROOF`), so the ticket list searches through `ticket_search_tokens`, one row per lexeme of a ticket's subject and first message, compared with a leakproof `=` ([ADR 0011](../decisions/0011-ticket-search-token-table.md)). The help center has no such token table: a brand has at most 5 000 articles in two languages, so its search narrows by brand and language on a btree and matches what is left, and its trigram match is on titles only.

---

## 6. Request lifecycle & tenancy

1. Caddy → api. `RequestContextMiddleware` sets request id, resolves brand from host (help center / widget) or from session/API key (admin/API).
2. Auth guard populates the `Principal` (DOMAIN-RULES §1.1): staff carry a role and department list **per brand**; visitors carry their conversation ids; API keys carry scopes; workers run as `system` for one brand.
3. `TenantInterceptor` opens a transaction and runs `SET LOCAL` for `app.brand_ids`, `app.department_ids`, `app.all_departments`, `app.principal_type`, `app.principal_id`. Every Drizzle query in the request runs inside it → RLS applies. Install-admin "all brands" paths set the full list explicitly and are audited. Route handlers declare `@Requires('<permission>')`; a CI check fails on any route without one.
4. Controllers validate with Zod pipes; services write domain rows **and an `outbox` row in the same transaction** for every side effect (rules, notifications, sends, indexing, webhooks). The worker's `outbox.relay` publishes rows to BullMQ with `jobId = outbox.id`; consumers are idempotent (DOMAIN-RULES §6). `@nestjs/event-emitter` is used only for in-process, non-critical effects.
5. Response DTOs are Zod-parsed on the way out (no accidental field leaks).
6. **Portal customers (M21).** The portal's own guard turns a valid session into the `customer` principal and the portal builds its context with `withCustomerContext` (`apps/api/src/portal/customer-context.ts`), never `TenantInterceptor`: it reads, on every request and as the system principal, the contact's account, the account's `portal_visibility`, the contact's `account_role` and the brand's `portal` settings, then opens a transaction with `app.principal_type = 'customer'`, `app.customer_contact_id`, `app.customer_account_id`, `app.customer_sees`, the one brand in `app.brand_ids`, and the departments the brand shows as `app.department_ids` (or `app.all_departments`). Restrictive policies (DOMAIN-RULES §1.3) do the rest; a customer session on any other route throws `TenantScopeError`.

---

## 7. Auth design

- **Staff:** email+password (argon2id, pepper from master key) · magic link (single-use, 10 min) · Google/GitHub OAuth (hand-written flows with `jose`, PKCE, no passport) and Microsoft Entra OAuth for one tenant (`openid-client`, M18-08; accounts bound by provider subject, [ADR 0051](../decisions/0051-oauth-identities-bound-by-subject.md)) · TOTP (otplib) with recovery codes; admin can enforce 2FA install-wide.
  Passkeys (WebAuthn, `@simplewebauthn/server`, 1.1/M18): one relying party per install, its RP ID the host of `APP_URL` and pinned in `auth.webauthn.rpId` by the first successful registration; credentials in the install-scope `webauthn_credentials`; ceremonies single-use and purpose-bound in Redis ([ADR 0050](../decisions/0050-passkeys-for-staff-over-webauthn.md)).
  Session = access JWT (jose, ES256, 10 min) in memory + refresh token (opaque, rotating, 30 days) in `httpOnly; Secure; SameSite=Lax` cookie; refresh family stored in Redis → revocation on logout/"log out everywhere"/password change. Reuse of a rotated refresh token kills the family.
- **Visitors (widget):** `visitor_id` (UUIDv7) plus a server-issued `visitor_secret` (hashed at rest) on first load, stored in localStorage for the brand and sent as the credential on REST and the socket handshake; a visitor reaches only conversations created with their `visitor_id`, and a chat written signed in (`tickets.signed_identity_id`, no foreign key) only while signed in as that customer. Optional signed identity `{user_id, email, name, ts, site?}` + HMAC-SHA256 with brand secret, ts ≤ 5 min, links a verified `external_id` (DOMAIN-RULES §4.1–4.2). Origin allow-list enforced on the token issue endpoint and on Socket.IO handshake.
- **Customers (portal, M21-02):** a link emailed to an address (single-use, 15 minutes, spent by a `POST`) starts an opaque 256-bit session in a `__Host-` cookie, hashed in `customer_sessions`, 30 days sliding, bound to the brand and the help center host; the portal's own guard sets the `customer` principal ([ADR 0059](../decisions/0059-customer-sessions-by-emailed-link.md), DOMAIN-RULES §4.9). No JWT and no refresh family: nothing for page scripts to hold.
- **API keys:** `hd_live_<random>` shown once; stored as SHA-256 hash; scopes; per-key throttle; brand-bound.
- **Internal endpoints** (`/internal/*`, e.g. domain-check, inbound-parse) require a shared secret header and are not exposed by Caddy publicly except where needed.

---

Staff SSO uses install-wide OIDC/SAML connections and verified protocol assertions
for email linking or JIT. Group sync touches only connection-owned memberships;
manual grants survive. Role reductions serialize with session minting and revoke
old families. SSO families expire within twelve hours. Enforcement uses current
install settings; emergency access requires password plus fresh TOTP. Protected
connection tests preview access without issuing sessions or writing identities.
See [ADR 0026](../decisions/0026-staff-sso-over-saml-and-oidc.md) and
[operator setup](../guides/sso.md).

## 8. Channel adapters

```ts
interface ChannelAdapter {
  kind: 'email' | 'telegram' | 'widget' | 'form' | 'api' | 'whatsapp' | 'messenger' | 'instagram' | /* v1.1: */ 'slack' | …;
  init(channel: ChannelConfig): Promise<void>;        // start poller / register webhook
  handleInbound(raw: unknown): Promise<InboundMessage>; // normalize (text, attachments, identity, thread hints)
  send(msg: OutboundMessage): Promise<SendResult>;      // render + deliver
  health(): Promise<ChannelHealth>;
}
```

- Inbound path: adapter → `InboundMessage` → `ConversationRouter` (find contact by identity, find open ticket by thread key, else create ticket in the channel's default department) → `ticket.replied|created` events.
- Email thread key: `In-Reply-To`/`References` → known message ids, or `[PREFIX-N]` in subject, **and** the sender must be a ticket participant; otherwise new ticket with a mismatch note (DOMAIN-RULES §4.3).
- Telegram: `chat_id` = identity; open ticket per chat; media downloaded via Bot API `getFile` into S3 then processed.
- Meta (M10, [ADR 0025](../decisions/0025-meta-channels-through-one-graph-adapter.md)): one shared `packages/channels/src/meta/` (Graph client through `packages/net` with a host allow-list, `X-Hub-Signature-256`, envelope schemas, error classifier) and three thin adapters. One webhook per install, `GET|POST /api/meta/webhook`, routed by `object` and `entry[].id` to the `meta_accounts` row; the message filed in the request as Telegram's is, media fetched by `meta.media_fetch`. Identity per platform: WhatsApp business-scoped user id (with `wa_id` as a verified phone), Messenger page-scoped id, Instagram-scoped id; open ticket per conversation. Replies through `meta.send` with per-recipient pacing; the reply window refused at compose time and checked again when sending (DOMAIN-RULES §2.6).
- Widget: Socket.IO namespace `/widget`, rooms per conversation; SSE fallback via `GET /widget/stream`.
- Outbound always through the outbox → BullMQ (`email.send`, `telegram.send`, `meta.send`, …) with retries, idempotency by `ticket_message_id`, and per-channel rate limits.

---

## 9. Media pipeline

1. Client requests a presigned PUT (after policy check: kind allowed, size, MIME) → uploads directly to S3 → confirms.
2. Worker job `media.process`: sniff MIME (magic bytes), reject mismatch;
   - **image** → sharp: re-encode to WebP (quality 82), max 2048 px, thumbnails 320/960, strip EXIF/ICC; original discarded unless "keep originals" is on.
   - **audio (voice)** → ffmpeg: normalize to Opus/OGG 48 kHz mono 32 kbps; duration stored; optional transcription job (AI provider, Whisper-compatible endpoint) → stored on the message.
   - **video** → size cap; poster frame via ffmpeg; no transcode in v1.
   - **file** → ClamAV scan if enabled; `Content-Disposition: attachment`.
3. Serving: short-lived presigned GET (5 min) via api redirect; never public bucket.

Per-brand **content policy** (Team Leader): `{voice, image, video, file}` each `{enabled, maxBytes, allowedMime[]}`, `maxAttachmentsPerMessage`. Enforced at presign time and again in the worker.

---

## 10. AI subsystem

```
packages/ai
├── providers/     pi-ai model registry; credentials from settings (api key | oauth tokens, encrypted)
├── embeddings/    OpenAI-compatible embeddings client (configurable base URL + model + dims)
├── ingest/        loaders: article | pdf(unpdf) | docx(mammoth) | md/txt | crawl(cheerio, optional playwright, sitemap)
│                  | notion(@notionhq/client) | gdrive(googleapis)  → chunker (by headings, ~500 tokens, overlap 60)
├── retrieval/     hybrid: audience filter (visibility, published) in SQL → pgvector cosine top-k + tsvector → reciprocal rank fusion → per-locale boost → citation validation (DOMAIN-RULES §5)
├── guardrails/    pii-redact (regex + Luhn), injection-filter for ingested text, budget meter, output checks
├── tasks/         suggestReply, summarize, classify, translate, draftArticle, autoReply(confidence)
└── agent/         pi-agent-core loop, tools = [] in v1 (read-only); streaming to admin/widget over WS
```

- **Vector search is exact within a brand.** The vector ranker orders by `embedding <=> query, id`. An index cannot supply that composite key, so Postgres does not scan the install-wide HNSW index (`knowledge_chunks_embedding_hnsw_idx`): it reads the brand's own chunks through the brand btrees and sorts them by distance. Recall is exact and independent of how small the brand's share of the table is. The trade-off is cost: a query reads and sorts every chunk of the brand in the active model, so latency grows with that brand's chunk count. An HNSW scan would be faster at scale but is post-filtered after `hnsw.ef_search` candidates, and would return few or no rows for a brand holding a small share of the chunks. The HNSW index is built and maintained but retrieval does not use it today; per-brand indexes or pgvector's iterative scan are the options if a very large brand needs it. Pinned by an integration test (#326).
- **Auto-reply confidence:** model returns answer + cited chunk ids + self-rated confidence; combined with retrieval score; below brand threshold → handoff. Every reply carries "AI" badge and citations to the visitor. Handoff sets `ai_paused_until` and is checked immediately before every send (DOMAIN-RULES §9). Quality is gated by the EN/AR evaluation set, not only by mocked E2E tests.
- **Budget:** `ai_calls` aggregated per brand per day/month; soft alert at 80 %, hard stop at 100 % (auto-reply off, assist still allowed if configured).
- **OAuth/subscription providers:** supported through pi-ai's OAuth entry point; docs mark API-key as the officially supported path and subscription login as "at your own risk / check provider terms".

---

## 11. Help center SSR & custom domains

- The installed app (M17-06, M17-08, [ADR 0049](../decisions/0049-installable-admin-before-native-agent-apps.md)) is static files of the admin build, served by the api on the admin host: a manifest per admin language (the inline bootstrap in `index.html` picks it), PNG icons, and one service worker at `/sw.js` with scope `/`. The worker shows web push, hands a notification click to an open staff window over a `MessageChannel`, and caches only a self-contained offline page (its CSS, JS and two of the api's `/_hd/fonts`), which answers page loads that fail on the network or that a proxy answers because the server is down; `/api` and non-`GET` requests are never touched, and hashed bundles are left to the HTTP cache. The admin's policy allows `worker-src` and `manifest-src 'self'`; `sw.js` and `offline.html` carry policies of their own, because a worker is held to its script's policy and the api's default is `default-src 'none'`; these files are served `no-cache`. Push subscriptions end with the session that made them (DOMAIN-RULES §20).
- `apps/helpcenter` is a Vite SSR React app; the api hosts it (`ssr-manifest`, streaming render) under a `HelpCenterController` that resolves the brand from `Host`. As built in M5-03 ([ADR 0015](../decisions/0015-help-center-pages-rendered-by-the-api.md)): the api renders the pages as plain HTML from `apps/api/src/help-center/site/`, as ADR 0013 does for the web form; a verified help center host is handed to them by the admin SPA's catch-all, and a brand without a domain is served under `/hc/<brandId>` on the install's host. Staff reach the internal audience on the brand's host through a one-use staff pass that sets a host-only cookie tied to their admin session's refresh family. `apps/helpcenter` stays empty.
- Cache: rendered HTML per `(brand, locale, path, audience)` in Redis, invalidated on article publish/theme change; ETag. As built: the key also has the host, and a per-brand generation bumped by every `help_center.*` event (subscriber `help_center.page_cache`) drops a whole help center at once; search results, previews and staff pages are never stored. Public pages: `Cache-Control: public, s-maxage=300, stale-while-revalidate=60`. Internal pages and staff sessions: `private, no-store`, never stored in Redis (DOMAIN-RULES §5).
- Customer portal (M21-02): the same renderer serves `/sign-in`, `/sign-in/confirm`, `/tickets` and the sign-out forms (`apps/api/src/portal/`), as `private, no-store` pages that skip the Redis cache; the header's "My tickets" and "Sign in" links are identical for every visitor so public pages stay cacheable. The sign-in email is one `portal.sign_in_requested` outbox row and a `portal.sign_in_email` job on the `notify` queue.
- SEO: canonical, hreflang for locales, sitemap.xml per brand, OG tags, JSON-LD `FAQPage`/`Article`.
- Theme tokens → CSS custom properties injected inline; custom CSS sanitized (no `@import`, no `url()` to external hosts except allow-list).
- Domain onboarding: admin adds `support.brand.com` → shows CNAME target + TXT token → "Verify" → verified → Caddy on-demand TLS starts answering; behind Cloudflare, mark "proxied" to skip ACME. As built in M5-07: the TXT record is `_helpdock.<domain>` = `helpdock-verify=<token>`; the CNAME target is `HELPCENTER_CNAME_TARGET` or the host of `APP_URL`, and an apex pointed by address, or a name Cloudflare proxies, counts as pointing here. The `domains` queue checks on request and on a schedule, then makes one TLS handshake so the first certificate is issued before a customer asks. `BrandHostResolver` maps a verified host to its brand.

---

## 12. Widget

- Built with Vite lib mode to `widget.js` (ES2022, Preact, no polyfills); mounts `<helpdock-widget brand="…" locale="…" mode="…">` with Shadow DOM; theme fetched from `GET /widget/:brand/config` (cached, ETag).
- Connection: Socket.IO client (only the websocket transport, no long-polling) with SSE fallback; heartbeat; reconnect with backoff. Delivery contract: client `client_id`, server `seq`, REST cursor catch-up on reconnect or gap; sockets are notifications, REST is truth (DOMAIN-RULES §7).
- Modes: chat · chat+articles · helpcenter · form. Article suggestions call `POST /widget/:brand/suggest` (debounced, semantic).
- Voice recording via `MediaRecorder`; file picker constrained by the brand policy received in config.
- Security: no `eval`, no inline styles outside Shadow DOM, origin check, per-visitor throttle, optional Turnstile before first message.
- Protocol documented in `docs/widget-protocol.md` for native apps.

---

## 13. Background jobs (BullMQ queues)

| Queue | Jobs | Notes |
|---|---|---|
| `import` | `import.extract`, `import.load`, `import.attachments`, `import.finish` (M11, in development) | resumable staging; per-brand load lock; vendor retry delays |
| `inbound` | `email.poll` (per mailbox, repeatable), `telegram.poll` (per bot, development only; production updates arrive by webhook and are filed in the request), `form.submit`, `meta.media_fetch` (M10: the bytes of an attachment a Meta webhook named, into the pipeline) | dedupe by external id |
| `outbound` | `email.send`, `telegram.send`, `meta.send` (M10, paced per recipient), `widget.deliver` | retries 5, backoff exp, DLQ |
| `sla` | `sla.timer` (delayed, one per clock and step, jobId `sla.<ticket>.<clock>.<step>`), `sla.rebuild` (on boot and hourly), `ticket.unsnooze` (delayed, jobId `snooze.<ticket>.<version>`) and `snooze.rebuild` (on boot and hourly, M14-02) | timers re-planned by the `sla.schedule` outbox handler after any clock change (M3-02); `sla.status_resync` syncs the open tickets of a status whose `pauses_sla` changed (#336) |
| `rules` | `rules.evaluate`, `rules.time_based` (cron) | depth guard |
| `ai` | `ai.assist`, `ai.autoreply`, `ai.classify`, `ai.transcribe` | per-brand concurrency + budget check |
| `knowledge` | `ingest.source`, `ingest.chunk_embed`, `crawl.page`; `help_center.publish_due` (delayed, one per brand and scheduled minute) and `help_center.publish_due.sweep` (hourly) | rate-limited crawl; the scheduled publish of M5-01 |
| `media` | `media.process`, `media.scan`, `help_center.media_process` | article images of M5-02 share the queue and its budget |
| `notify` | `notify.inapp`, `notify.email_schedule`, `notify.email_batch`, `notify.digest.tick`, `notify.email_rebuild`, `notify.push`, `auth.email` | `auth.email` sends sign-in links, password resets and invitations from the system sender (#104); the four `notify.email_*` and digest jobs pace staff notification email (M14-10, DOMAIN-RULES §20) |
| `webhooks` | `webhook.deliver` | HMAC, retry, log |
| `outbox` | `outbox.relay` | LISTEN/NOTIFY + 500 ms poll; publishes with `jobId = outbox.id` |
| `assignment` | `assignment.offline_unassign` (delayed) | M1-07's auto-unassign timer; a no-op if the agent came back or left again later |
| `domains` | `domain.verify`, `domain.verify.schedule` (every 15 min) | M5-07's custom-domain DNS and TLS check; a request arrives through the `domain.check_requested` outbox event |
| `maintenance` | `cleanup.tokens`, `maintenance.retention`, `stats.rollup`; `meta.health` (hourly per connected account: token, subscription, Instagram refresh) and `meta.health.schedule`, `meta.templates.sync` (daily per WhatsApp account, M10-09); `connections.renew` (daily per brand, one attempt, M24) and `connections.renew.schedule` | cron |

Bull Board (auth-protected) mounted in admin System page for queue inspection.

---

## 14. Observability

- pino JSON logs with request id, brand id, principal (no PII bodies); log level per env.
- OpenTelemetry instrumentation (http, fastify, ioredis; no contrib instrumentation exists for the `postgres` driver or BullMQ as of M0-10, so DB and queue spans are manual where needed) → OTLP/HTTP exporter, enabled only when `OTEL_EXPORTER_OTLP_ENDPOINT` is set. Preloaded with `node --import`.
- `/metrics` (Prometheus): http latency histograms, queue depth/failed, socket connections, AI tokens/cost, SLA breaches.
- `/health` (liveness) and `/ready` (database, Redis and settings reachability with latency; S3 joins when attachments land in M1). `/metrics` is never routed publicly: private-network peers or `METRICS_TOKEN`; a request through the trusted proxy always needs the token.
- Admin System page: version + git sha, pending migrations, queue health, channel status, storage usage, LLM spend.

---

## 15. Testing strategy

- **Unit** (Vitest): services, rule engine, thread-key resolver, guardrails, chunker.
- **Integration** (Vitest + Testcontainers): real Postgres (RLS policies verified: a brand can never read another brand's rows), Redis, MinIO; adapters with mocked external APIs (Telegram, SMTP via Mailpit, a local stand-in for Graph with a signed-webhook driver from M10).
- **E2E** (Playwright): admin flows (create brand → mailbox → rule → ticket lifecycle), widget in all four modes, help center SSR + RTL snapshot.
- **Security**: CI runs `pnpm audit`, CodeQL, Semgrep rules for Nest; a ZAP baseline scan against the docker-compose stack on release branches.
- Coverage gate 80 % on `packages/*`.

---

## 16. CI/CD

- PR: Biome → typecheck → unit/integration → e2e (sharded) → build image (not pushed).
- Main: Changesets version PR → on merge: tag, GitHub release with changelog + SBOM (CycloneDX), push `ghcr.io/docker-hunterpedia/helpdock:<ver>` and `:latest`, multi-arch (amd64/arm64).
- Renovate weekly for dependencies; security updates immediate.

---

## 17. Docker Compose (production shape)

```yaml
services:
  caddy:    { image: caddy:2, ports: ["80:80","443:443"], volumes: [./caddy/Caddyfile:/etc/caddy/Caddyfile, caddy_data:/data] }
  api:      { image: ghcr.io/docker-hunterpedia/helpdock:latest, env_file: .env, environment: { APP_ROLE: api }, depends_on: [postgres, redis] , deploy: { replicas: 2 } }
  worker:   { image: ghcr.io/docker-hunterpedia/helpdock:latest, env_file: .env, environment: { APP_ROLE: worker }, depends_on: [postgres, redis] }
  postgres: { image: pgvector/pgvector:pg17, volumes: [pg_data:/var/lib/postgresql/data] }
  redis:    { image: redis:7-alpine, command: ["redis-server","--appendonly","yes"], volumes: [redis_data:/data] }
  minio:    { image: cgr.dev/chainguard/minio, profiles: [dev] }   # prod: external S3
  clamav:   { image: clamav/clamav, profiles: [clamav] }      # optional
```

MinIO is pulled from Quay, MinIO's own registry, rather than from Docker Hub, and pinned to a release tag: Docker Hub meters anonymous pulls per address, so a shared or CI address fails `docker compose up` for a reason that has nothing to do with this stack (M1-10).

`.env.example` documents every bootstrap key (`DATABASE_URL` is the runtime role, `DATABASE_MIGRATION_URL` the owner role); the wizard at first `/` creates the admin, the first brand, and tests SMTP (LLM step arrives with M7). Backup, restore, upgrade and key-rotation procedures: DOMAIN-RULES §10.

---

## 18. Milestones (suggested)

| # | Milestone | Scope |
|---|---|---|
| M0 | Skeleton | Monorepo, config loader, DB + RLS, auth (password/magic/TOTP/OAuth), admin shell, Compose, CI |
| M1 | Ticketing core | Brands, departments, tickets, messages, contacts/accounts, views, tags, custom fields, notes, attachments + media pipeline |
| M2 | Email channel | IMAP + inbound-parse, threading, SMTP out, auto-responders |
| M3 | Automation & SLA | Rules engine, time-based rules, macros, canned responses, SLAs, business hours, notifications |
| M4 | Widget + realtime | Widget (4 modes, theme, content policy, voice), Socket.IO, forms, CAPTCHA |
| M5 | Help center | Content model, editor, SSR, search, custom domains + Caddy, i18n content |
| M6 | Telegram | Bot adapter, media, health |
| M7 | AI | Providers (key/OAuth), knowledge sources (articles/files/crawl/Notion/Drive), assist/auto-reply/triage, guardrails, budget |
| M8 | API, webhooks, reports | Tenant API + keys, outbound webhooks, dashboards, CSV |
| M9 | Hardening & release | Pentest, a11y pass, docs, `1.0.0` |
| M10 | Meta channels | WhatsApp Cloud API, Messenger, Instagram DMs through one Graph adapter; reply windows; templates and the Human Agent tag; health jobs (scope change of 2026-10-11) |

---

## 19. Open decisions (small, can settle during M0)

- Editor library for articles/replies: TipTap (ProseMirror) vs Lexical — lean TipTap for RTL maturity.
- Web push: VAPID via `web-push` package (yes, small).
- CAPTCHA default: Cloudflare Turnstile (free, privacy-friendly), hCaptcha as alternative.
- Bull Board vs custom queue page: Bull Board embedded, custom summary on System page.
- Embedding model scope: one per install, no per-brand override in v1 (DOMAIN-RULES §8).
- Meta channels (M10, 2026-10-11): one shared Graph adapter with three thin platform adapters, Instagram through Instagram Login, one webhook per install, inbound filed in the request with media by job, the reply window enforced at compose time and at send time — settled by [ADR 0025](../decisions/0025-meta-channels-through-one-graph-adapter.md).
- SSO and migration (M11, 2026-10-13): staff SSO over SAML and OIDC with install-wide connections, JIT provisioning and sync of SSO-sourced memberships only; imports as normalised records staged then loaded by one writer that bypasses every live side effect — accepted for SSO in [ADR 0026](../decisions/0026-staff-sso-over-saml-and-oidc.md) and proposed for imports in [ADR 0027](../decisions/0027-imports-through-one-normalised-record-engine.md), to be accepted in M11-07.
