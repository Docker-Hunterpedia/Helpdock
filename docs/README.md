# Helpdock documentation

Project documents are organised by lifecycle stage. A document moves between folders as the work it describes progresses.

| Folder | What lives here | Moves on when |
|---|---|---|
| [`planning/`](planning/) | [PRD](planning/PRD.md) with phases, milestones and status board; [requirements](planning/REQUIREMENTS.md); [architecture](planning/ARCHITECTURE.md); [domain rules](planning/DOMAIN-RULES.md) with the behavioural contracts. Agreed scope that is not yet being built. | A milestone starts: its spec is copied or split into `in-development/`. |
| [`in-development/`](in-development/) | One document per milestone or feature currently being built: scope, task checklist, open questions, links to PRs. | The feature ships and is verified. |
| [`completed/`](completed/) | Specs for shipped features, updated to describe what was actually built. Reference for maintainers. | Never. Superseded docs get a note pointing to the replacement. |
| [`decisions/`](decisions/) | Architecture Decision Records (ADRs). One file per decision, numbered, never edited after acceptance. | Never. A reversed decision gets a new ADR that supersedes it. |

[`design/`](design/README.md) holds a rendered snapshot of the design canvas: every artboard as a PNG grouped by milestone, with its source, refreshed with `pnpm design:render`. The design system itself is [DESIGN.md](../DESIGN.md).

Guides live under [`guides/`](guides/), starting with [development.md](guides/development.md) on installing, building and testing the monorepo. [authentication.md](guides/authentication.md) covers signing in; [sign-in-providers.md](guides/sign-in-providers.md) sets up the Google, Microsoft and GitHub apps behind the sign-in buttons; [sso.md](guides/sso.md) covers M11 install-wide identity-provider configuration; [staff-and-roles.md](guides/staff-and-roles.md) covers who may do what once signed in; [ticketing-settings.md](guides/ticketing-settings.md) covers departments, teams and a brand's ticketing settings; [realtime.md](guides/realtime.md) covers the WebSocket gateway, rooms and presence; [tickets.md](guides/tickets.md) covers the ticket model, its thread and its API; [contacts.md](guides/contacts.md) covers who a person is, how Helpdock recognises them again and what erasing one does; [automation.md](guides/automation.md) covers workflow rules, time-based rules, the depth guard and the test run; [macros.md](guides/macros.md) covers macros, canned responses and their placeholders; [keyboard-shortcuts.md](guides/keyboard-shortcuts.md) covers the admin's keyboard shortcuts, the `?` sheet and the single-key switch; [audit-log.md](guides/audit-log.md) covers the install-wide audit log viewer; [web-form.md](guides/web-form.md) covers the hosted web form per brand; [customer-portal.md](guides/customer-portal.md) covers customers signing in to the help center (M21, in development); [ai.md](guides/ai.md) covers AI providers and credentials, the embedding model and re-embedding, guardrails and budgets; [telegram.md](guides/telegram.md) covers connecting Telegram bots; [meta-channels.md](guides/meta-channels.md) covers the WhatsApp, Messenger and Instagram webhook (in development, M10); [release.md](guides/release.md) covers changesets, tags, GHCR and the SBOM; [security-scanning.md](guides/security-scanning.md) covers Semgrep, CodeQL, the dependency audit and the ZAP baseline scan; [performance.md](guides/performance.md) covers the load tests and the targets they gate. [website.md](guides/website.md) covers the product website in `site/` and its GitHub Pages deployment. [wordpress.md](guides/wordpress.md) covers the WordPress plugin that adds the widget and signs the customer's identity. Configuration, channel and API guides are added as the features they describe ship.

## Conventions

- Markdown only. Headings in sentence case. Wrap lines naturally, no hard limit.
- Link between documents with relative paths so links survive folder moves.
- Every document starts with a title and a one-line summary. Milestone docs also carry a status line: `Status: planned | in progress | shipped`.
- Dates are absolute (`2026-09-16`), never relative.
