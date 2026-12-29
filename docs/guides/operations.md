# Operating Helpdock

How a running install is observed (what it logs, measures and traces) and how
it is kept: backups, restores, upgrades, master key rotation, and what to do
when Redis is lost.

Specs: [ARCHITECTURE §14](../planning/ARCHITECTURE.md#14-observability) for the
observability contract, [§13](../planning/ARCHITECTURE.md#13-background-jobs-bullmq-queues)
for the queues, and [DOMAIN-RULES §10](../planning/DOMAIN-RULES.md#10-operations-and-recovery)
for recovery. Every key named here is in the
[configuration reference](configuration.md).

---

## Logs

Both roles write [pino](https://getpino.io) JSON to stdout, one object per line.
A container runtime collects it; Helpdock does not write log files.

### What a line carries

```json
{"level":"info","time":1789765607157,"role":"api","requestId":"0199f4b2-6a91-7c27-9a1f-9c9a3f1f0a11","traceId":"0af7651916cd43dd8448eb211c80319c","spanId":"b7ad6b7169203331","brandId":"0192c3f0-1a2b-7c3d-8e4f-000000000001","method":"GET","path":"/api/brands/0192c3f0-1a2b-7c3d-8e4f-000000000001","status":200,"durationMs":12,"principalType":"staff","principalId":"0192c3f0-1a2b-7c3d-8e4f-00000000000a","msg":"request"}
```

| Field | What it is |
|---|---|
| `role` | `api` or `worker` — which half of the image wrote the line |
| `requestId` | The `x-request-id` on the response. A user quoting it points at one line. |
| `traceId`, `spanId` | Present only while tracing is on (below). Joins the line to a trace. |
| `brandId` | The brand the request acted in, when one was resolved |
| `principalType`, `principalId` | Who asked. Never a name, never an email. |
| `durationMs` | Time to the response finishing |

### What a line never carries

Bodies, query strings, headers and email addresses are not logged, on purpose
(ARCHITECTURE §14). `Authorization`, `Cookie`, and any field called `password`,
`token` or `secret` are removed by pino's redaction even if something logs an
object that happens to contain one, and so are a driver error's `query` and
`parameters` — which would otherwise be a way to log a row.

A principal is named by its id. That id is the one `audit_log` records, so an
investigation joins the two without a log stream carrying personal details.

### Level

`LOG_LEVEL` sets it: `trace`, `debug`, `info`, `warn`, `error`, `fatal` or
`silent`. The default is `info`, which is one line per request plus anything
that went wrong. Raise it to `debug` while chasing something and put it back.

With `NODE_ENV=development` the lines are prettified by `pino-pretty` instead of
being JSON. `pino-pretty` is a development dependency and is resolved lazily, so
a production image that never installed it still starts.

---

## Metrics

`GET /metrics` serves the Prometheus text format from the api role.

### Scraping it

```yaml
# prometheus.yml
scrape_configs:
  - job_name: helpdock
    static_configs:
      - targets: ['api:3000']
```

### `/metrics` is never routed publicly

The series name every route this install serves, how many 5xx it returns, how
deep its queues are and how many jobs have failed, plus the process's heap and
handle counts. That is reconnaissance, so the endpoint is closed by default and
open in exactly two ways:

1. **The request reached the api directly from a private or loopback address.**
   RFC 1918 (`10/8`, `172.16/12`, `192.168/16`), carrier-grade NAT (`100.64/10`),
   link-local (`169.254/16`, `fe80::/10`), IPv6 unique-local (`fc00::/7`),
   loopback (`127/8`, `::1`) and the unspecified addresses (`0.0.0.0/8`, `::`).
   A Prometheus in the same Compose network or Kubernetes namespace, scraping
   `api:3000`, needs nothing else.
2. **The request presents `METRICS_TOKEN` as a bearer.** For everything else:
   ```
   Authorization: Bearer <METRICS_TOKEN>
   ```
   Set it to at least 16 characters — `openssl rand -hex 24`.

A refused request answers **404**, not 401, so a scanner learns nothing it would
not have learned from an install with no metrics at all. The reason is written
to the log — peer address, whether a bearer was offered, never the bearer — so
an operator whose scraper is being refused can see why, and a token guess leaves
a trail.

Two details about the address, and the second is the one that matters.

The address checked is the **socket's peer**, never `x-forwarded-for`: a header
a client controls must not be able to claim a private address.

But a socket peer only says who dialled the port. **Behind a reverse proxy it is
always the proxy**, which sits on the private network — so a request the proxy
forwarded in from the internet would otherwise pass on the proxy's credentials
rather than its own. So when `TRUST_PROXY` is set and a request carries a
forwarding header, the private-address door is closed for it and the token is
required. A scraper that dials the api itself carries no such header and is
unaffected.

**The reverse proxy must still not route `/metrics` publicly.** That is the
first line and the one to get right: configure the proxy to serve the admin app,
the help center and the api's public routes by host, and exclude `/metrics` from
any route you add. The token rule above is what holds when that is
misconfigured — it is a backstop, not a reason to skip the exclusion.

### What is measured

| Metric | Type | Labels | Notes |
|---|---|---|---|
| `http_request_duration_seconds` | histogram | `route`, `method`, `status` | `route` is the Fastify route *template* (`/api/brands/:brandId`), never a URL, so one route is one series whatever ids are in it. A request that matched no route is labelled `__unmatched__`. |
| `http_requests_total` | counter | `route`, `method`, `status` | Recorded from a Fastify `onResponse` hook, so 401s, 403s and 404s are counted too. |
| `queue_jobs` | gauge | `queue`, `state` | All thirteen queues, sampled every 15 s with BullMQ's `getJobCounts`. States: `waiting`, `active`, `failed`, `delayed`, `completed`. |
| `outbox_unpublished_rows` | gauge | — | The backlog, as the relay last reported it. `0` when no relay is reporting, which is why the next row exists. |
| `outbox_relay_up` | gauge | — | `1` when a relay reported a cycle in the last minute, `0` otherwise — a heartbeat older than that is aged out here exactly as it is on the System page, so an alert and the screen agree. A backlog of `0` means "nothing to publish" only when this is `1`. |
| `outbox_relay_cycle_seconds` | histogram | — | One observation per *reported* cycle. The relay cycles far more often than the api samples, so this is a sample of cycles, not all of them. |
| `db_pool_connections` | gauge | `state` | Sessions the runtime role holds on the server, by the state Postgres reports — `active`, `idle`, `idle_in_transaction`, `idle_in_transaction_(aborted)`, and `unknown` for a session Postgres reports no state for. Install-wide, not per replica. |
| `db_up`, `redis_up` | gauge | — | `1` when the readiness probe reached it, `0` when it did not. |
| `socket_connections` | gauge | `namespace` | Open Socket.IO connections on this replica, per namespace (`/staff` and `/widget`). |
| `rate_limit_refusals_total` | counter | `bucket` | Requests and socket events a rate limit refused, by the limit's name. Staff sign-in: `sso-discovery`, `signin-email`, `signin-ip`, `email-dispatch`, `email-dispatch-ip` (sign-in link and reset requests per IP), `magic-link-lookup`, `step-up`, `passkey-options` (options for a passkey step-up or for registering a passkey from Account settings, thirty per fifteen minutes per account, separate from the step-up budget), `passkey-ceremony-options` (options for a passkey second factor or enrolment while signing in, thirty per fifteen minutes per account), `passkey-signin-options` (options for signing in with a passkey alone, 120 per fifteen minutes per IP; failed assertions count under `signin-ip`), `invite-lookup`, `setup-ip`, `setup-smtp-test`, `sso-start`, `sso-callback`, `sso-saml-acs`, `sso-saml-complete`, `sso-saml-metadata`. API keys: `api-key`, `api-key-refused`. Staff sockets: `socket-room-join`, `socket-presence-set`, `socket-presence-active` (activity reports for idle away, 60 per person per minute), `socket-presence-heartbeat`. Command palette: `quick-search` (ten searches a second per person). Bulk edit: `ticket-bulk-apply` (applying or undoing a bulk edit, 20 per person per minute), `ticket-bulk-preview` (previewing one, 60 per person per minute). Widget: `widget-ip`, `widget-session`, `widget-visitor-write`, `widget-socket-event`, `widget-transcript`, `widget-identity-verify` (signed identities checked, ten per ten minutes), `widget-code-visitor` (email codes asked for in a chat, five per visitor per hour), `widget-code-ip` (twenty per IP per hour), `widget-code-address-visitor`, `widget-code-address-ip`, `widget-code-address`, `widget-code-address-day`, `widget-code-brand`, `widget-code-brand-day`, `widget-code-wrong-ip` and `widget-code-wrong-brand` (see [Chat email code limits](#chat-email-code-limits)). Connected systems: `connection-lookup` (60 uncached look-ups per connection per minute), `connection-lookup-brand` (200 per brand per minute), `connection-number-lookup` (20 look-ups by number per person per brand per minute), `woocommerce-callback` (WooCommerce key callbacks, 20 per IP per fifteen minutes), `salla-webhook` (Salla app events, 60 per IP per fifteen minutes). Web form: `webform-ip`, `webform-address`, `webform-challenge-ip` (the built-in check's Try again). Help center: `hc-feedback-ip` ("Was this helpful?" per IP). Customer portal: `portal-link-email` (sign-in link requests, five per address per hour), `portal-link-ip` (twenty per IP per hour), `portal-confirm-ip` (the Continue page and its button, 30 per IP per fifteen minutes), `portal-challenge-ip` (the sign-in form's built-in check, 30 per IP per fifteen minutes), `portal-pages` (the ticket list and ticket pages of a signed-in session, 120 per session per five minutes), `portal-files` (a signed-in session's attachment fetches, 60 per session per five minutes; both answer 429 with `Retry-After: 300`), `portal-replies` (20 replies per session per hour), `portal-new-tickets` (5 new tickets per session per hour), `portal-actions` (Mark as solved and ratings, 30 per session per hour). CSAT: `csat-public`. Your account: `profile-photo` (photo uploads, ten per account per quarter-hour). Staff: `second-factor-reset` (an install admin resetting another person's second factor, ten per admin per hour; refused attempts count, wrong step-up proofs also draw on `step-up`). Notification email: `unsubscribe-public` (the unsubscribe link's two public calls, 120 per IP per fifteen minutes), `notify-test-email` (Send me a test email, five an hour per person). Channels: `inbound-parse`, `telegram-webhook`, `meta-webhook`. Caddy: `domain-check`. Never the address or account it refused. Counted per api replica. |

`prom-client`'s default Node metrics are on the same registry: event-loop lag,
heap, handles, GC and process start time.

No metric is labelled by brand, user, ticket or request id. A metric describes
the install; the log line describes the request.

### A first alert set

- `rate(http_requests_total{status=~"5.."}[5m])` above zero for five minutes.
- `histogram_quantile(0.95, rate(http_request_duration_seconds_bucket[5m]))`
  above your target.
- `queue_jobs{state="failed"}` rising — jobs are landing in a dead-letter set.
- `outbox_relay_up == 0` — no worker is relaying the outbox, so side effects are
  piling up unpublished. This is the one to page on.
- `outbox_unpublished_rows` above zero and not falling while `outbox_relay_up`
  is `1` — the relay is running but behind.
- `db_up == 0` or `redis_up == 0`.
- `sum by (bucket) (rate(rate_limit_refusals_total[5m])) * 300 > 50` — more than
  fifty refusals in five minutes on one limit. On `signin-email` or `signin-ip`
  it is somebody guessing passwords or spraying addresses; on a widget bucket it
  is a script, not a visitor (ASVS 8.1.4, 11.1.8). Look up the matching
  `auth.sign_in.failed` rows in the [audit log](audit-log.md) for the addresses
  they came from.

---

### Chat email code limits

The one-time codes a chat emails
([DOMAIN-RULES §22](../planning/DOMAIN-RULES.md#22-connected-systems)) have
these limits. None is configurable. `name+tag@` counts as `name@` for the
address limits.

| Limit | Number | Over it | Bucket |
|---|---|---|---|
| Codes asked for by one visitor | 5 an hour | 429 | `widget-code-visitor` |
| Codes asked for from one IP | 20 an hour | 429 | `widget-code-ip` |
| One address from one visitor | 3 an hour | Same answer, no email | `widget-code-address-visitor` |
| One address from one IP | 3 an hour | Same answer, no email | `widget-code-address-ip` |
| One address | 5 an hour | Same answer, no email | `widget-code-address` |
| One address | 10 a day | Same answer, no email | `widget-code-address-day` |
| Code emails per brand | 300 an hour | Same answer, no email, a warning | `widget-code-brand` |
| Code emails per brand | 2,000 a day | Same answer, no email, a warning | `widget-code-brand-day` |
| Wrong entries from one IP | 30 an hour | The team takes the conversation | `widget-code-wrong-ip` |
| Wrong entries per brand | 300 a day | The team takes the conversation, the assistant stops offering codes, a warning | `widget-code-wrong-brand` |

A conversation also has 5 codes and 10 wrong entries in all, kept in the
database. The warnings are `chat code emails are at the brand ceiling` and
`wrong chat code entries are at the brand ceiling`, at most one per window, with
the brand id and nothing else. A brand that keeps reaching one is being used to
send mail or to guess: look at the widget's allowed origins and CAPTCHA.

## Tracing

OpenTelemetry, exported over OTLP/HTTP, and **off unless an endpoint is set**.

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=http://otel-collector:4318
```

These are the standard OpenTelemetry variables, not Helpdock ones, so an
existing collector needs no new names. They are deliberately not in the
`packages/config` schema: the SDK has to start before `loadEnv()` can run.

| Variable | Effect |
|---|---|
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Collector base URL. Setting it turns tracing on. |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` | The traces URL in full, if it differs. |
| `OTEL_SERVICE_NAME` | Overrides the default `helpdock-api` / `helpdock-worker`. |

Without an endpoint the SDK is not started at all: no exporter, no batching, and
nothing patched.

### How it is started

An instrumentation works by replacing the exports of the module it patches, so
it must run before anything has imported `http`, `fastify` or `ioredis`. It is
therefore preloaded rather than imported:

```bash
node --import ./dist/observability/instrumentation.js dist/main.js
```

The `dev` and `start` scripts and the Docker entrypoint all carry that flag.

### What is instrumented

`http` (server and client spans), `fastify` (spans named by route) and `ioredis`
(Redis, and through it BullMQ's Redis traffic).

Two gaps, both deliberate, so a trace that looks thin is not mistaken for a
broken one:

- **Postgres.** `@opentelemetry/instrumentation-pg` patches `pg`
  (node-postgres). Helpdock uses `postgres` (porsager) per ARCHITECTURE §1, and
  `opentelemetry-js-contrib` has no instrumentation for it. Database calls show
  as time inside their parent span rather than as spans of their own.
- **BullMQ.** Contrib has no BullMQ instrumentation. BullMQ ships its own
  telemetry interface, wired per queue and worker rather than by patching, so
  adopting it is a change to `@helpdock/jobs` and a dependency decision of its
  own.

Every log line written while a span is active carries its `traceId` and
`spanId`, and the per-request line carries both those and the `x-request-id`.
That is what joins the two views: find the trace from a request id a user
quoted, or find the log lines of a trace that looks slow.

---

## Health endpoints

| Route | Answers |
|---|---|
| `GET /health` | The process is alive. Says nothing about dependencies. |
| `GET /ready` | Postgres, Redis and the settings resolver all answered. `503` when any is down, which takes the replica out of rotation without killing it. |

Both are public: an orchestrator has no session, and neither answer says
anything a stranger could not learn by trying the port.

---

## The System page

**Settings → Install → System**, for install admins only. One read of
`GET /api/install/system`, refreshed every ten seconds.

| Card | What it tells you |
|---|---|
| Header | The release, the commit the image was built from and the Node version — `helpdock 0.1.0 · a2cf2b3 · node v24.18.0` — and **Open queue dashboard** ([below](#the-queue-dashboard)). The commit comes from the `HELPDOCK_GIT_SHA` build argument; a tree built without one says `unknown`. |
| API | The three readiness probes and the slowest of them |
| Worker | The outbox relay's last cycle and the backlog it reported. "no relay has reported" means no worker is running, or none has finished a cycle. |
| Postgres | Server version, migrations applied at boot, and the runtime role — which must be `helpdock_app` with RLS forced (DOMAIN-RULES §1.5) |
| Redis | Version, latency, and whether an AOF rewrite is running (not a failure, but it costs latency) |
| System email | Whether the install has a system sender, and the address it sends from. A warning here means sign-in links, password resets and staff notifications are going nowhere; the warning banner at the top of the page anchors to the **System email** card, which edits and tests the sender ([authentication › Sending](authentication.md#sending)). |
| Product metrics | Activation, AI deflection and help center self-service ([below](#product-metrics)) |
| Queues | The first few, with waiting, active, failed, delayed and the age of the oldest waiting job; "All queues" fetches the rest. A failed count is a dead-letter count. |
| Channels | Every brand's mailboxes, Telegram bots and Meta accounts (WhatsApp numbers, Facebook Pages and Instagram accounts), grouped by kind, each with the health word its own Channels list shows: `healthy` and `waiting` are green, `behind` amber, `failing` red. A Meta account whose token expired or whose subscription Meta dropped says `token expired` or `unsubscribed` instead ([email](email.md), [Telegram](telegram.md), [Meta channels](meta-channels.md#health-subscribe-now-and-reconnect)). The header counts the connections that need attention. |
| Version and migrations | The version and commit, the runtime (Node, Postgres, Redis), how many migrations the database has recorded and the newest three by name. Drizzle records no time of application, so they are names alone. |
| Storage | The bucket's size against its soft limit, and per brand, largest first: everything under each brand's `brands/<id>/` prefix — attachments and the help center's images alike. A brand in its deletion grace is marked "pending deletion". "Not measured yet" until the worker has measured once. Beside it, the Postgres database's size on disk (`pg_database_size`), install-wide only ([below](#where-the-numbers-come-from)). |
| Audit log | The most recent install-scope entries, without the `install.scope.access` page-view rows (the audit log page lists those on request) |
| LLM spend by brand | This UTC month's tokens and cost per brand from `ai_calls`, largest first, each against its own monthly budget ("48 % of $100.00"; amber with an icon from the 80 % alert, "No monthly budget" for a brand without one), then the install's total, whose budget is the sum of the brands' and none as soon as one brand has none. "Not available" until an AI provider is set up. A subsystem that is not measured says so rather than showing a zero. |
| Brands pending deletion | Every brand in its 30-day grace, with who asked and when ("Deleted by Lina Haddad on 1 Oct 2026", from the install-scope `brand.deletion_requested` audit row; "a removed account" when that account is gone), the days left (amber in the last three) and **Restore** ([deleting a brand](data-retention.md#deleting-a-brand)) |

The endpoint is `@Requires('install:admin')`: everything on it is install-wide,
so it runs in install scope and writes an `install.scope.access` audit row on
every read. Those rows are written for every read but are left out of the page's audit card, so it shows real changes; **Show page views** on the audit log page lists them.

A brand admin who reaches `/settings/install/system` is refused by the api and the page
draws "Not allowed"; Settings does not list System for them in the first place.

### Where the numbers come from

Three are worth knowing:

- **The outbox backlog is reported by the relay, not queried by the api.** An
  install-scope request holds only the install sentinel in `app.brand_ids`, so
  it cannot see another brand's `outbox` rows, and widening its transaction to
  count them would be the kind of quiet cross-tenant read DOMAIN-RULES §1.3
  exists to prevent. The relay already runs with the system context it needs, so
  after every cycle it writes `hd:relay:last` to Redis and the api repeats it.
  Nothing durable lives only in Redis: losing the key costs one line on a page.
- **The migrations are read at boot by the owner connection.** The migration
  log lives in the `drizzle` schema, which the runtime role is deliberately not
  granted. An api replica counts and names the migrations while it is applying
  them and carries the list; a worker never migrates, so it reports nothing.
- **Postgres is sized as a whole, not per brand.** `pg_database_size` is one
  catalog read the runtime role may make. A brand's rows share every table and
  index with the other brands', so its share could only be had by reading and
  measuring every row, which a status page should not do; the artboard's
  per-brand Postgres column is not drawn.
- **Storage is measured by the worker, not by the page.** Measuring a brand is
  listing every object under its prefix, which on a large bucket is thousands
  of requests. The hourly `stats.rollup` job measures a brand when its reading
  is more than six hours old and keeps it in the Redis hash
  `hd:storage:usage`; the page shows the last readings. Losing Redis loses the
  readings until the next run.

### The queue dashboard

[Bull Board](https://github.com/felixmosh/bull-board) is served at
`/api/install/queues/board/`: every queue's jobs, their
payloads and errors, with retry, promote and clean ([ADR
0004](../decisions/0004-bull-board-for-queues.md), [ADR
0017](../decisions/0017-bull-board-behind-a-one-use-pass.md)). It shows **every
brand's jobs**, because queues are install-wide; that is why only an install
admin may open it.

**Open queue dashboard** in the page header opens it in a new tab. A new tab
cannot carry the admin's sign-in, so the page asks
`POST /api/install/system/queue-board` for a one-minute, one-use address, and
opening it sets the `hd_queue_board` cookie (an hour, `HttpOnly`,
`SameSite=Strict`, scoped to the board's path). Every board request checks
that the admin's browser session is still signed in and that the account is
still an active install admin; otherwise it answers 401. Signing out of the
admin closes the board on its next request.

Bull Board is English and left-to-right and does not follow the admin's theme;
the everyday view is the Queues card above.

### Product metrics

`GET /api/install/system/metrics`, install admin only, answers the product
metrics of [DOMAIN-RULES §15](../planning/DOMAIN-RULES.md#15-product-metrics)
that the install can measure about itself:

| Metric | How it is measured |
|---|---|
| Activation | The first ticket from any channel that is not manual (email, widget, Telegram, form, API), in any brand, and whether it came within 7 days of the wizard. The wizard's end is when the first brand was created. |
| Help center self-service | Per brand, over the last 30 days: widget article views not followed by a ticket from the same visitor within an hour, over widget views. Only a view in the widget names a visitor a ticket can also name, so the rate is over those; every view is counted beside it. Read from `report_help_center_daily`, which `stats.rollup` writes. |
| AI deflection | Per brand, from the auto-reply timestamps on `tickets` (M7-06); null for a brand the assistant has never taken part in. |

The System page's **Product metrics** row draws them for the whole install:
the day of activation, help center self-service summed over every brand (so a
busy brand weighs what it should), and AI deflection averaged over the brands
that record it, "not available" until one does.

Agent efficiency and handoff quality are measured by people in the M9
usability pass, not by the install.

---

## Configuration

| Key | Default | What it does |
|---|---|---|
| `LOG_LEVEL` | `info` | pino's level for both roles |
| `METRICS_TOKEN` | unset | Bearer token for `/metrics`. Required for any request that arrives through the reverse proxy. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | unset | Turns tracing on and says where spans go |
| `OUTBOX_CONCURRENCY` | `8` | Outbox events one worker runs at once ([Scaling the worker](#scaling-the-worker)) |

`.env.example` documents all four.

## Scaling the worker

Every side effect — a socket frame to a visitor, an SLA clock, a rule, a
notification, an email — is an `outbox.event` job. A worker runs
`OUTBOX_CONCURRENCY` of them at once (8 by default), with one rule: **events
of one ticket run one at a time, in the order they were written**, and events
of different tickets run side by side. An event that names no ticket is
ordered with the other ticket-less events of its brand
([ADR 0023](../decisions/0023-outbox-events-ordered-per-ticket.md)).

Each running event holds one of the worker's ten database connections, so
raise `OUTBOX_CONCURRENCY` with care; a second `worker` replica is the other
way to add throughput. Between replicas, an advisory lock per ticket keeps two
processes from running events of one ticket at the same moment.

If `queue_jobs{queue="outbox",state="waiting"}` keeps growing while
`outbox_relay_up` is `1`, the worker is behind: raise the concurrency, add a
replica, or look for one ticket with a burst of events, which runs no faster
than one at a time.

---

## Meta account health

Meta changes things behind an install's back: it drops a Page's webhook
subscription after an hour of failed deliveries, a token can stop working when
the person who made it changes a password or loses a role, and an Instagram
token lives 60 days. So once an hour the worker checks every WhatsApp number,
Facebook Page and Instagram account that is connected, in every brand
([ADR 0025](../decisions/0025-meta-channels-through-one-graph-adapter.md), 10).
It costs two Graph calls per account per hour, three in the hour an Instagram
token is renewed.

| Step | What it asks Meta | If the answer is no |
|---|---|---|
| 1. The token | WhatsApp and Messenger: `GET /debug_token` about the account's own token. Instagram: `GET /settings/account` | The token is dead: `status` becomes `token_expired` and `last_error` holds Meta's words. The run stops there. |
| 2. The subscription | `GET /{id}/subscribed_apps`: is Helpdock's app (the `meta.appId` setting; while it is unset, any app) listed? If not, subscribe it again and read it back. For WhatsApp this is the number's business account, where Meta keeps the subscription for every number under it; a number whose business account Helpdock does not know is not checked, and its last error says to reconnect it | Meta refuses, or the app is still not listed: `status` becomes `unsubscribed`. |
| 3. The renewal | Instagram only, once the token was last renewed (or pasted) more than a week ago: `GET /refresh_access_token`. The new token replaces the old, encrypted, with its new expiry | The refusal goes to `last_error`. If the token's own expiry has passed, or Meta calls it dead, `status` becomes `token_expired`. |
| 4. All well | | `status` is `connected` and `subscription_checked_at` is now. The error a `token_expired` or `unsubscribed` account was showing is cleared. |

The states, as Channels › Meta shows them:

- **`connected`** is the usual one. Messages are arriving, or can. An Instagram
  token that Meta would not renew keeps this state while it still works; the
  reason is on the account as its last error, and the health word turns red
  until a message is filed after it. An Instagram token with under a week left
  is marked Expiring on the list, which means the weekly renewal has not
  succeeded.
- **`token_expired`**: Meta no longer accepts the account's token. Nothing can
  be sent or fetched for it. Paste a new token with **Reconnect** on the
  account's page; the next hourly check confirms it.
- **`unsubscribed`**: Meta no longer sends this account's messages to
  Helpdock, and the check could not make it. Meta's refusal is on the account
  as its last error. Fix what it names in the Meta dashboard, then press
  **Subscribe now** on the account's page, or wait for the next check.

Two things the check cannot undo. **Messenger and Instagram do not replay
messages.** Meta drops the subscription after an hour of failures and sends
nothing it missed once it is back, so what customers wrote in the gap is not
filed ([ADR 0025](../decisions/0025-meta-channels-through-one-graph-adapter.md),
consequences); WhatsApp redelivers for seven days. And **the check is hourly**:
a subscription Meta drops at 10:05 is restored at 11:00.

A problem Graph cannot be blamed for is not a finding. If Graph is down or
rate-limits the check, the job is retried (three attempts, a minute and two
minutes apart) and the account is left as it was; a `meta.health` job in the
`maintenance` queue's failed set on [Bull Board](#the-queue-dashboard) means the
check failed three times, Graph not answering being the usual reason. A refusal that gives no verdict, such as a permission the
token lacks for the question itself, is recorded as `last_error` and leaves
`status` alone.

### How it runs

- **One scheduler per account**, `meta.health.<account id>` on the
  `maintenance` queue, fires at minute 0 of every hour, UTC. A new account is
  first checked at the next hour. Saving or disconnecting an account moves its
  scheduler (`meta_account.changed`).
- **The worker registers every scheduler again on boot**, and a daily job,
  `meta.health.schedule` at 05:30 UTC, does it once more, so a scheduler lost
  while the worker kept running is back within a day. Losing Redis loses the
  schedulers like any repeating job ([Losing Redis](#losing-redis)).
- **Once an hour per account.** A check claims the receipt
  `meta.health:<account id>:<UTC hour>` in `job_receipts` before it asks Meta
  anything and holds it until it has written its findings, so two worker
  replicas, or a retry that arrives after the first attempt finished, check
  once and renew an Instagram token once.
- **A brand in its deletion grace is not checked**, and its schedulers stay, so
  a restore picks up where checking stopped. A scheduler whose account no longer
  exists removes itself on its next run.
- **A new token wins.** If an admin pastes a new token while a check is asking
  Meta about the old one, what the check found is discarded; the next hour
  checks the new one.
- **The token is never logged**, and never appears in `last_error`: Meta's
  words are stored with any quotation of it taken out and cut to 300
  characters.

### The Graph version expires

Every call names a Graph version in its path, `v25.0` unless
`META_GRAPH_VERSION` says otherwise ([configuration](configuration.md)), and
Meta retires each version on a published date. As of October 2026, Meta's
version table gave 2028-07-29 for `v25.0`. Treat the version like a dependency: well before the date, set
`META_GRAPH_VERSION` to a newer one, restart the `api` and `worker`, press
**Test connection** on one account of each platform, and read the next hourly
check. An account that the new version refuses shows the reason as its last
error.

---

## The master key

`APP_MASTER_KEY` in `.env` is 32 bytes of base64 that every secret Helpdock
stores is encrypted with: SMTP and OAuth credentials, CAPTCHA secrets, the token
signing key, and the LLM provider keys. It is also the input the
password pepper and the trusted-device cookie signature are derived from.

**Back it up with the database, somewhere other than the server.** Nothing can
recover a stored secret without it — not a database dump, not a support request
([DOMAIN-RULES
§10](../planning/DOMAIN-RULES.md#10-operations-and-recovery)). This is what the
first-run wizard's note is about, and it is the one thing an operator can get
irreversibly wrong on day one.

```bash
# Generate it, once, before the first start:
openssl rand -base64 32

# Compare the running stack's key with your backup without printing either:
cd Helpdock/docker
grep '^APP_MASTER_KEY=' .env | cut -d= -f2- | openssl dgst -sha256 | cut -c1-24
```

Run the same line against your backup copy. Equal fingerprints mean the backup
opens what the database holds.

To replace the key, see [Rotating the master key](#rotating-the-master-key).

---

## Backups

Three things, and only three, make an install
([DOMAIN-RULES §10](../planning/DOMAIN-RULES.md#10-operations-and-recovery)):

| What | How | Why |
|---|---|---|
| Postgres | `pg_dump -Fc`, below | Every ticket, contact, setting and encrypted secret |
| The object storage bucket | Your provider's replication or versioning, or `mc mirror` | The only copy of attachments and help center images |
| `docker/.env` | A copy kept somewhere other than the server | `APP_MASTER_KEY`: without it every stored secret, and every password, is unrecoverable |

Redis is not backed up; see [Losing Redis](#losing-redis).

```bash
cd Helpdock/docker
docker compose exec -T postgres \
  sh -c 'pg_dump -U "$POSTGRES_USER" -Fc "$POSTGRES_DB"' > ../helpdock-$(date +%F).dump
```

For the bucket any S3 tool works. With MinIO's client (`mc`), which the image
of the Compose file's `minio` service carries:

```bash
mc alias set hd "$S3_ENDPOINT" "$S3_ACCESS_KEY_ID" "$S3_SECRET_ACCESS_KEY"
mc mirror --overwrite "hd/$S3_BUCKET" ./helpdock-bucket
```

`scripts/restore-drill.sh backup <dir>` does all three from a running stack,
and records row counts and object hashes to check a restore against
([restore drill](restore-drill.md)).

**Targets.** A daily dump gives a recovery point of 24 hours; the restore below
fits a recovery time of one hour. For less data loss, run Postgres's
[continuous archiving](https://www.postgresql.org/docs/17/continuous-archiving.html);
Helpdock does not ship it.

## Restoring

Onto a fresh server with Docker, from a dump, the bucket (or its copy) and
`.env`. A dump from an older release is fine: the api brings it forward with
the migrations it runs at boot.

1. **Get the same release** as the saved `.env`'s `HELPDOCK_VERSION`, as the
   [install guide](install.md#install) does, so the Compose file matches the
   image.
2. **Put `.env` back** at `Helpdock/docker/.env`, unchanged. Its master key
   opens the secrets in the dump, and its passwords are what the new Postgres
   is created with.
3. **Start Postgres and Redis only.** Not the api: it would migrate the empty
   database, and the dump would then collide with it.

   ```bash
   cd Helpdock/docker
   docker compose up -d postgres redis
   ```

4. **Restore the dump as the owner role.**

   ```bash
   docker compose exec -T postgres \
     sh -c 'pg_restore -U "$POSTGRES_USER" -d "$POSTGRES_DB" --exit-on-error' < ../helpdock-2026-10-05.dump
   ```

   A dump carries no roles. `docker/postgres/init.sql` created the runtime role
   `helpdock_app` on the new volume from `HELPDOCK_APP_PASSWORD`, and the dump's
   grants and row-level security policies apply to it.
5. **Point at the bucket.** If the old bucket survived, `.env` already names
   it. Otherwise create the bucket the `S3_*` keys name and copy the backup
   into it: `mc mb "hd/$S3_BUCKET" && mc mirror ./helpdock-bucket "hd/$S3_BUCKET"`.
6. **Start everything**, `docker compose up -d`, and wait for `api` to be
   healthy (`docker compose ps`).
7. **Check it.** `/ready` answers 200, an agent signs in, and an attachment on
   an old ticket opens. Everyone signs in again, because sessions lived in the
   old Redis.

`scripts/restore-drill.sh restore <dir>` and `verify <dir>` script steps 3 to 7
([restore drill](restore-drill.md)).

## Upgrading

Migrations are forward-only and run when the api boots, so an upgrade is a new
image tag and a restart.

1. Read the release notes. They flag any migration a restore cannot undo; none
   is planned for 1.x.
2. Take a dump ([Backups](#backups)).
3. Check out the release's Compose file and pin its image in `.env`, rather
   than tracking `latest`:

   ```bash
   cd Helpdock
   git fetch --tags && git checkout v1.2.3
   cd docker
   sed -i 's/^HELPDOCK_VERSION=.*/HELPDOCK_VERSION=1.2.3/' .env
   docker compose pull
   docker compose up -d
   docker compose logs -f api
   ```

   **Note — inbound parse webhooks (#345).** The original 1.0.0 Caddyfiles block
   these webhooks with a 404. Existing installs need the corrected
   `docker/caddy/Caddyfile` (or `Caddyfile.cloudflare` when selected by `CADDYFILE`)
   from the release containing this fix; changing the application image alone does
   not update the bind-mounted configuration. If you maintain a custom Caddyfile,
   add a `handle /internal/inbound-parse/*` that reverse-proxies to `api:3000`
   before the `/internal/*` 404 on the API and admin hosts, preserving the existing
   proxy headers. Keep every other internal path blocked, and keep all internal
   paths blocked on brand help-center hosts. Update the selected file,
   then `docker compose restart caddy` from `docker/`. Providers should use the
   [API-host URL and shared secret](email.md#inbound-parse-webhooks).

   **Note: the customer portal migration (M21-01) is a large one.** It adds
   columns to `tickets`, `ticket_messages` and `attachments` and then rewrites
   every ticket, every public message and every attachment of a message once,
   under the migration's exclusive locks, before it builds the two new ticket
   indexes. Expect the api to stay down for a time proportional to those tables:
   plan a window, take the dump first, and watch the `api` log until it says
   `Applied N migration(s)`. A restore of that dump is the only way back.

4. One api replica takes the migration lock and migrates while the others
   wait. The log says `Applied N migration(s)`, then the api reports healthy.

**If a migration fails**, the api logs the error and exits before it listens,
and Compose restarts it into the same failure; it never serves a half-migrated
database. Recover by [restoring](#restoring) the dump from step 2 with
`HELPDOCK_VERSION` set back to the previous release, and report the error.

## Rotating the master key

`APP_MASTER_KEY` can be replaced without losing anything stored under it. Do it
when the key may have been exposed, or on a schedule.

Each encrypted value records the id of the key that wrote it, so the api and
the worker read values under either key while `APP_MASTER_KEY_PREVIOUS` is set.
`node dist/cli.js keys rotate` then re-encrypts every stored secret under the
new key in one transaction: SMTP, IMAP and inbound-parse credentials, widget
signing and CAPTCHA secrets, Telegram tokens, webhook secrets, knowledge
connector credentials, AI provider keys, staff authenticator secrets, the token
signing key, and sign-in links still waiting in the outbox. The list is
`ENVELOPE_COLUMNS` in `packages/db/src/master-key-rotation.ts`. A value neither
key opens rolls the whole run back, and the message names where it is.

1. **Back up** ([Backups](#backups)), `.env` included.
2. **Set both keys** in `.env`: the old key moves to `APP_MASTER_KEY_PREVIOUS`,
   and a new one (`openssl rand -base64 32`) goes in `APP_MASTER_KEY`.
3. **Restart** the api and the worker so both read the two keys:
   `docker compose up -d api worker`.
4. **Rotate.**

   ```bash
   docker compose exec api node dist/cli.js keys rotate
   ```

   It prints, per place, how many values it re-encrypted and how many were
   already under the new key, and writes an `install.master_key_rotated` row to
   the install's audit log. It never prints a value or a key. Running it again
   re-encrypts nothing and says so.
5. **Keep the previous key for a while.** Staff passwords are hashed with a
   pepper derived from the master key, and a hash cannot be re-encrypted
   without the password. While the previous key is set, a password made under
   it still works and is re-hashed under the new key at that person's next
   sign-in. Unused recovery codes are in the same position.
6. **Remove `APP_MASTER_KEY_PREVIOUS`**, run `docker compose up -d api worker`,
   and run `keys rotate` once more. With no previous key it changes nothing,
   and fails if any stored value still needs the old one.

Three things are keyed by the current key alone, so they reset at step 3:
trusted browsers ask for a code once more
([authentication](authentication.md#trusting-a-browser)), help center view
counting sees every visitor as new, and a Notion or Google Drive connection
started in admin but not yet returned from the provider has to be started
again. Once the previous key is gone, at step 6:

- Anyone who did not sign in while both keys were set uses **Forgot password**,
  and redraws their recovery codes.
- CSAT links signed under the previous key stop working.
- Unsubscribe links in notification emails already in inboxes stop working
  (the page says "This link has expired"); the next email carries a fresh one.

Losing both keys is not recoverable. The [restore drill](restore-drill.md)
rehearses this procedure on a restored stack.

## The profile photo sweep

Every person's photo lives in the bucket under
`install/users/<user id>/<photo id>/` as two small WebP files. The row that
points at a folder is `users.photo_key`, and the api deletes a replaced or
removed photo's folder only after its request's transaction has committed — a
rollback can never leave the row pointing at deleted objects. What a rollback,
a crash between the upload and the commit, or a delete that failed *does*
leave is a folder no row references.

The worker sweeps these hourly (`maintenance.photo_sweep` on the
`maintenance` queue, at minute 23, UTC): it lists the install's photo folders,
reads every `users.photo_key`, and removes each folder no row names, skipping
folders written within the last hour so it never takes the folder a request is
mid-way through pointing at. An orphan therefore lives at most a couple of
hours, and nothing else about the sweep needs attention: a `photo_sweep` job
in the failed set on [Bull Board](#the-queue-dashboard) means the bucket was
unreachable three times and the next hour tries again.

## Losing Redis

Redis keeps its data in the `redis_data` volume with an append-only file, so a
restart loses nothing. Losing the volume loses everything in it, and nothing
durable lives only there:

| Lost | Effect | Comes back |
|---|---|---|
| Sessions and refresh tokens | Every agent and admin is signed out | At their next sign-in |
| Trusted browsers, used TOTP steps | Each browser asks for a code again | — |
| Rate-limit counters | Limits start from zero | As traffic arrives |
| Queued jobs | Jobs waiting in BullMQ are gone | The relay publishes outbox rows not yet published; `sla.rebuild` recreates SLA timers and `snooze.rebuild` wakes due snoozes and recreates the `ticket.unsnooze` timers, both at worker boot and hourly; repeating jobs (mail polling, sweeps, the [Meta account checks](#meta-account-health)) are registered again at worker boot |
| The help center page cache | Pages render cold once | On the next view |

Restart the api and the worker once Redis is back, empty
(`docker compose up -d --force-recreate api worker`), so the worker
re-registers its repeating jobs and rebuilds the SLA timers.

Jobs that had been published to the queue and not yet run are not re-sent on
their own: an email or a webhook delivery waiting at that moment is lost.
Every consumer is idempotent ([DOMAIN-RULES
§6](../planning/DOMAIN-RULES.md#6-transactional-outbox)), so they can be
published again safely by clearing `published_at` on the recent outbox rows;
the relay then republishes them:

```bash
docker compose exec -T postgres sh -c 'psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
  -c "UPDATE outbox SET published_at = NULL WHERE published_at > now() - interval '\''15 minutes'\''"'
```

---

## Still to come

- The artboard's Postgres size per brand is not drawn ([above](#where-the-numbers-come-from)),
  nor its image name, which the status read does not carry.
