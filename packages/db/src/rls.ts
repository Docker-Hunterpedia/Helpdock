/**
 * Row-level security is the second of the four enforcement layers in
 * DOMAIN-RULES §1.3, and the only one that still holds when a query is written
 * by hand or a guard is forgotten. Every tenant table gets the same four
 * policies from {@link tenantPolicies}, so there is one shape to review and one
 * place to change it.
 */

/** The `SET LOCAL` session settings the policies read (DOMAIN-RULES §1.3). */
export const SESSION_SETTINGS = {
  brandIds: 'app.brand_ids',
  departmentIds: 'app.department_ids',
  allDepartments: 'app.all_departments',
  principalType: 'app.principal_type',
  principalId: 'app.principal_id',
  /** M21-01. Set for the `customer` principal only; see {@link customerPolicies}. */
  customerContactId: 'app.customer_contact_id',
  customerAccountId: 'app.customer_account_id',
  customerSees: 'app.customer_sees',
} as const;

export interface TenantTable {
  readonly name: string;
  /**
   * Ticket-scoped tables carry a denormalised `department_id` and additionally
   * enforce department scope, so policies never need a join (DOMAIN-RULES §1.3).
   */
  readonly departmentScoped: boolean;
}

/**
 * Every table under row-level security. Adding a tenant table means adding it
 * here, regenerating the policy migration with `pnpm --filter @helpdock/db
 * gen:rls`, and extending the negative suite in `rls.integration.test.ts`, which
 * fails until the new table appears in it (DOMAIN-RULES §1.6).
 */
export const TENANT_TABLES: readonly TenantTable[] = [
  { name: 'import_runs', departmentScoped: false },
  { name: 'import_pages', departmentScoped: false },
  { name: 'import_records', departmentScoped: false },
  { name: 'import_mappings', departmentScoped: false },
  { name: 'import_external_ids', departmentScoped: false },
  { name: 'import_log', departmentScoped: false },
  { name: 'import_file_presets', departmentScoped: false },
  { name: 'import_files', departmentScoped: false },
  { name: 'import_ticket_inventory', departmentScoped: false },
  { name: 'user_brand_roles', departmentScoped: false },
  { name: 'departments', departmentScoped: false },
  // Not department-scoped: §1.3 lists the six ticket-scoped tables and neither
  // of these is one. A Team Leader configuring their own departments is a
  // service-layer rule (`brands/department-scope.ts`), as it already is for
  // `departments` itself.
  { name: 'teams', departmentScoped: false },
  { name: 'team_members', departmentScoped: false },
  { name: 'brand_domains', departmentScoped: false },
  // Contacts and accounts are brand-scoped and never department-scoped
  // (DOMAIN-RULES §1.2): an Agent may open any contact in the brand, and it is
  // the timeline that withholds the tickets they may not read.
  { name: 'accounts', departmentScoped: false },
  { name: 'contacts', departmentScoped: false },
  { name: 'contact_identities', departmentScoped: false },
  { name: 'contact_notes', departmentScoped: false },
  { name: 'contact_duplicate_suggestions', departmentScoped: false },
  { name: 'settings', departmentScoped: false },
  { name: 'audit_log', departmentScoped: false },
  { name: 'outbox', departmentScoped: false },
  // A brand's retention windows (M1-14): configuration, read by the Admin's
  // form and by the brand's own nightly job, never by a department.
  { name: 'retention_settings', departmentScoped: false },
  // A brand's status list is not a ticket: an Agent has to read the name of the
  // status a ticket in their own department is in, and the list is the same
  // list for every department.
  { name: 'ticket_statuses', departmentScoped: false },
  // A brand's tag list and its custom field definitions are configuration, not
  // tickets: the same list in every department, and an Agent has to read the
  // name of a tag that is on a ticket of their own. What is department-scoped
  // is which tickets carry which tag, which is `ticket_tags` below.
  { name: 'tags', departmentScoped: false },
  { name: 'custom_field_defs', departmentScoped: false },
  // A template may name a department, but that is where a ticket made from it
  // is filed — not who may read it. The picker on the create screen shows every
  // template the brand has.
  { name: 'ticket_templates', departmentScoped: false },
  // M1-11. A sender is blocked from the brand, not from a queue: the inbound
  // gate runs before a ticket, and so before a department, exists.
  { name: 'blocked_senders', departmentScoped: false },
  // M1-07. A department's rotation and its agents' skills are configuration,
  // like `teams`: which department a Team Leader may edit is a service rule
  // (`brands/department-scope.ts`), not a ticket's department scope.
  { name: 'assignment_agents', departmentScoped: false },
  { name: 'assignment_skills', departmentScoped: false },
  { name: 'tickets', departmentScoped: true },
  { name: 'ticket_messages', departmentScoped: true },
  { name: 'ticket_activity', departmentScoped: true },
  // M14-03. An applied bulk edit is its actor's alone (owner policy below); its
  // per-ticket items follow the ticket's department like the activity does.
  { name: 'ticket_bulk_operations', departmentScoped: false },
  { name: 'ticket_bulk_operation_items', departmentScoped: true },
  // An attachment is a child of a ticket, so it is department-scoped like the
  // thread it hangs off. It is also what makes DOMAIN-RULES §4.5 structural: a
  // presigned URL is issued from a row, and a row in another department is not
  // a row this transaction can read.
  { name: 'attachments', departmentScoped: true },
  // DOMAIN-RULES §1.3 names `ticket_tags` among the six department-scoped
  // tables; `department_id` is denormalised from the parent by the same trigger
  // `ticket_messages` uses.
  { name: 'ticket_tags', departmentScoped: true },
  // M1-13. A merge record is about two contacts, and contacts are brand-scoped
  // (DOMAIN-RULES §1.2); a ticket's CCs are a child of the ticket and follow
  // its department like `ticket_tags`.
  { name: 'contact_merges', departmentScoped: false },
  { name: 'ticket_participants', departmentScoped: true },
  // M1-12. Both hang off a ticket and carry its department by the same
  // triggers; DOMAIN-RULES §1.3 names `csat_responses` among the six.
  { name: 'ticket_time_entries', departmentScoped: true },
  { name: 'csat_responses', departmentScoped: true },
  // M1-05. A view grants nothing — it resolves to a list query that runs under
  // the reader's own department policy — so which departments a shared view is
  // shown in is a service rule. What the database does add is the owner rule
  // below: a personal view is its owner's alone.
  { name: 'views', departmentScoped: false },
  // M1-15 part 2 (ADR 0011). The words of a ticket are the ticket's, so they
  // follow its department by the same triggers as its other children.
  { name: 'ticket_search_tokens', departmentScoped: true },
  // M2-05. A brand's outbound mail configuration is the Admin's, like
  // `retention_settings`; each outbound email is a child of its ticket and
  // follows the ticket's department like the thread it sends.
  { name: 'email_outbound_settings', departmentScoped: false },
  { name: 'email_deliveries', departmentScoped: true },
  // M2-02, M2-03. Configuration, not a child of a ticket.
  { name: 'mailboxes', departmentScoped: false },
  { name: 'inbound_parse_settings', departmentScoped: false },
  // M3-01 and M3-02. Hours, holidays and policies are configuration, the same
  // for every reader in the brand, like `teams`: which department a Team
  // Leader may edit is a service rule. A ticket's clocks are the ticket's, so
  // they follow its department by the same triggers as its other children.
  { name: 'business_hours', departmentScoped: false },
  { name: 'holidays', departmentScoped: false },
  { name: 'sla_policies', departmentScoped: false },
  { name: 'ticket_sla_clocks', departmentScoped: true },
  // M3-03. A rule is configuration, like a tag; its execution log is a child
  // of the ticket it ran on, and says what it found there, so it follows the
  // ticket's department like the ticket's other children.
  { name: 'workflow_rules', departmentScoped: false },
  { name: 'workflow_runs', departmentScoped: true },
  // M3-06. A canned response grants nothing — a reply sent with it runs under
  // the sender's own ticket policies — so which departments a shared one is
  // offered in is a service rule, as it is for `views`. The owner rule below
  // keeps a personal one its owner's.
  { name: 'canned_responses', departmentScoped: false },
  // M21-01. The portal's sessions and sign-in links are the brand's, and are
  // reached only by the system path (and, for a session, by staff and by the
  // customer it belongs to): see {@link CUSTOMER_TABLE_ACCESS}.
  { name: 'customer_sessions', departmentScoped: false },
  { name: 'customer_sign_in_tokens', departmentScoped: false },
  // M3-07. A notification names a ticket but holds none of it: the panel reads
  // the subject through `tickets`, whose department policy decides. So it is
  // brand-scoped, and narrowed to its recipient by the owner policy below.
  { name: 'notifications', departmentScoped: false },
  // M14-10. A person's email batches and pacing hold ids and counters, no
  // ticket content, so they are brand-scoped like `notifications` and narrowed
  // to their owner below.
  { name: 'notification_email_batches', departmentScoped: false },
  { name: 'notification_email_pacing', departmentScoped: false },
  // M14-13. Who hid the setup checklist: configuration of nobody's tickets, and
  // owner-scoped below.
  { name: 'setup_checklist_dismissals', departmentScoped: false },
  // M4-02, M4-03. A brand's widget configuration, like `mailboxes`, and its
  // visitors, who are brand-scoped like the contacts they become: a visitor
  // reaches a department only through a ticket, whose own policy decides.
  { name: 'widget_settings', departmentScoped: false },
  { name: 'widget_visitors', departmentScoped: false },
  // M24-13. A chat's emailed codes; a ticket's department is applied by the
  // routes, which reach a row only through the conversation.
  { name: 'widget_email_codes', departmentScoped: false },
  // M4-09. The hosted form's configuration is the Admin's, like
  // `email_outbound_settings`: it names a department to file into, which is
  // where tickets go, not who may read the row.
  { name: 'web_form_settings', departmentScoped: false },
  // M5-01, M5-02, M5-09. Help center content belongs to the brand, not to a
  // department: a Team Leader manages the brand's knowledge (DOMAIN-RULES
  // §1.2), and who may *read* an article is its visibility, which the read
  // service filters on in SQL (§5) — not a tenant rule.
  { name: 'hc_categories', departmentScoped: false },
  { name: 'hc_sections', departmentScoped: false },
  { name: 'hc_articles', departmentScoped: false },
  { name: 'hc_article_versions', departmentScoped: false },
  { name: 'hc_settings', departmentScoped: false },
  { name: 'hc_media', departmentScoped: false },
  { name: 'hc_import_assets', departmentScoped: false },
  // M5-05, M5-08. The search index, the search log, views and feedback: the
  // brand's, like the content they describe. Who may match a search is the
  // live version's visibility, joined at query time (§5).
  { name: 'hc_search_documents', departmentScoped: false },
  { name: 'hc_search_log', departmentScoped: false },
  { name: 'hc_article_views', departmentScoped: false },
  { name: 'hc_article_feedback', departmentScoped: false },
  // M7-01, M7-08. A brand's AI configuration and its budget alerts are the
  // Admin's, like `retention_settings`. A call log row may have no ticket at
  // all, and the budget sums every department's calls, so it is brand-scoped;
  // its bodies are read only through the ticket, under the ticket's policy.
  { name: 'ai_settings', departmentScoped: false },
  { name: 'ai_calls', departmentScoped: false },
  { name: 'ai_budget_alerts', departmentScoped: false },
  // M7-02. Knowledge belongs to the brand, like its help center; who may use a
  // chunk is its visibility, filtered in SQL before ranking (DOMAIN-RULES §5).
  { name: 'knowledge_sources', departmentScoped: false },
  { name: 'knowledge_documents', departmentScoped: false },
  { name: 'knowledge_chunks', departmentScoped: false },
  // M7-03. A source's sync log is the source's, and so the brand's.
  { name: 'knowledge_sync_log', departmentScoped: false },
  // M7-05, M7-07. An article drafted from a ticket, and the fields suggested
  // for one, quote the ticket: they follow its department like its other
  // children, so a Team Leader reviews only their departments' proposals.
  { name: 'article_proposals', departmentScoped: true },
  { name: 'ticket_field_suggestions', departmentScoped: true },
  // M8-01, M8-02, M8-03. An API key acts for the whole brand, so its keys,
  // their idempotency records, the webhook endpoints and their delivery log
  // are the brand's. A delivery names a ticket in its payload, but it is a
  // copy sent to the brand's own endpoint, not a ticket row an agent reads.
  { name: 'api_keys', departmentScoped: false },
  { name: 'api_idempotency_keys', departmentScoped: false },
  { name: 'webhooks', departmentScoped: false },
  { name: 'webhook_deliveries', departmentScoped: false },
  // M24-01. A connected system is the brand's configuration; which departments
  // may look in it is its own column, applied by the look-up.
  { name: 'external_connections', departmentScoped: false },
  // M6-01, M6-02. A bot is configuration, like `mailboxes`; a chat names the
  // ticket it continues but holds none of it, like `notifications`. A reply's
  // delivery is a child of its ticket and follows the ticket's department, as
  // `email_deliveries` does.
  { name: 'telegram_bots', departmentScoped: false },
  { name: 'telegram_chats', departmentScoped: false },
  { name: 'telegram_deliveries', departmentScoped: true },
  // M10-01. The same three shapes for the Meta channels: an account is
  // configuration like a bot, a conversation names its ticket but holds none of
  // it, and a reply's delivery is a child of its ticket and follows the
  // ticket's department.
  { name: 'meta_accounts', departmentScoped: false },
  { name: 'meta_conversations', departmentScoped: false },
  { name: 'meta_deliveries', departmentScoped: true },
  // M8-04. The ticket rollups carry the department they describe, so a Team
  // Leader's report is narrowed by the same policy as their ticket list. The
  // help center rollups are the brand's, like the search log they summarise.
  { name: 'report_daily', departmentScoped: true },
  { name: 'report_agent_daily', departmentScoped: true },
  { name: 'report_search_daily', departmentScoped: false },
  { name: 'report_help_center_daily', departmentScoped: false },
];

/**
 * Tenant tables whose rows may belong to one person, with the column that says
 * who. Each gets one more policy beside the four of {@link tenantPolicies}: a
 * **restrictive** one, so it narrows what the brand policy allows rather than
 * adding to it, under which a row with an owner is visible and writable only
 * inside a transaction whose `app.principal_id` is that owner. A row whose
 * owner is null — a shared view — is untouched by it.
 *
 * Nobody else reads a personal row, an Admin included: a saved filter is a
 * person's working habit, and "Admin sees the whole brand" is about tickets.
 * Deleting the owner still removes their rows, because a foreign key's cascade
 * is not subject to row-level security.
 */
export interface OwnerScopedTable {
  readonly name: string;
  readonly column: string;
  /**
   * Also lets a `system` principal through. For rows the worker writes on
   * somebody's behalf — a notification is made for its recipient by the job
   * that noticed the event, not by the recipient.
   */
  readonly systemWrites?: boolean;
}

export const OWNER_SCOPED_TABLES: readonly OwnerScopedTable[] = [
  { name: 'views', column: 'owner_id' },
  { name: 'canned_responses', column: 'owner_id' },
  { name: 'notifications', column: 'user_id', systemWrites: true },
  { name: 'notification_email_batches', column: 'user_id', systemWrites: true },
  { name: 'notification_email_pacing', column: 'user_id', systemWrites: true },
  { name: 'ticket_bulk_operations', column: 'actor_id', systemWrites: true },
  { name: 'setup_checklist_dismissals', column: 'user_id', systemWrites: true },
];

/** The restrictive owner policy of {@link OWNER_SCOPED_TABLES}, as one statement. */
export const ownerPolicy = (
  name: string,
  column: string,
  { systemWrites = false }: { readonly systemWrites?: boolean | undefined } = {},
): string => {
  const table = assertIdentifier(name);
  const owner = assertIdentifier(column);
  const system = systemWrites
    ? ` OR current_setting('${SESSION_SETTINGS.principalType}', true) = 'system'`
    : '';
  const predicate = `${owner} IS NULL OR ${owner}::text = current_setting('${SESSION_SETTINGS.principalId}', true)${system}`;

  return `CREATE POLICY "${table}_owner_only" ON "${table}" AS RESTRICTIVE FOR ALL\n  USING (${predicate})\n  WITH CHECK (${predicate});`;
};

/** The owner-scoped tables whose policy `committedSql` does not contain. */
export const missingOwnerPolicies = (committedSql: string): readonly string[] =>
  OWNER_SCOPED_TABLES.filter(
    ({ name, column, systemWrites }) =>
      !committedSql.includes(ownerPolicy(name, column, { systemWrites })),
  ).map(({ name }) => name);

/**
 * The customer portal's `customer` principal (M21-01, ADR 0060, DOMAIN-RULES
 * §1.1 and §1.3).
 *
 * A customer's transaction carries `app.brand_ids = {their brand}`, so the
 * permissive brand policies above would let it read every table of its brand.
 * Row-level security therefore gets a second, **restrictive** policy set, which
 * is ANDed with the permissive one and so can only narrow it:
 *
 * - every tenant table not listed in {@link CUSTOMER_TABLE_ACCESS} gets
 *   `<table>_no_customer`, which refuses the `customer` principal everything;
 * - the listed tables get a read policy that lets a customer see exactly its
 *   own rows, and write policies that refuse a customer (or anyone but the
 *   system path, where the table says so).
 *
 * Every other principal type passes through each of these unchanged, which is
 * what keeps staff, visitor, API-key and system behaviour as it was. A
 * principal with no `app.principal_type` set is not a customer, and is stopped
 * by the permissive policies as before.
 *
 * None of the predicates joins: they read the denormalised `portal_*` columns
 * `0078_customer_portal.sql` keeps by trigger, the pattern `department_id`
 * already uses.
 */
export type CustomerTableAccess = 'ticket' | 'message' | 'attachment' | 'session' | 'system_only';

export const CUSTOMER_TABLE_ACCESS: Readonly<Record<string, CustomerTableAccess>> = {
  tickets: 'ticket',
  ticket_messages: 'message',
  attachments: 'attachment',
  customer_sessions: 'session',
  customer_sign_in_tokens: 'system_only',
};

const principalTypeSetting = `current_setting('${SESSION_SETTINGS.principalType}', true)`;
// An allow-list, not "anything but customer": a type that is unset, misspelt or
// differently cased ('Customer') is not a principal this schema knows, and must
// fail closed rather than read the whole brand through the permissive policies.
// A scalar subselect, so Postgres evaluates the setting once per statement as an
// InitPlan instead of once per row on every table of the schema.
const KNOWN_PRINCIPAL_TYPES = `('staff', 'visitor', 'apikey', 'system')`;
const NOT_CUSTOMER = `(SELECT ${principalTypeSetting}) IN ${KNOWN_PRINCIPAL_TYPES}`;
const CUSTOMER_ME = `nullif(current_setting('${SESSION_SETTINGS.customerContactId}', true), '')::uuid`;
const CUSTOMER_ACCOUNT = `nullif(current_setting('${SESSION_SETTINGS.customerAccountId}', true), '')::uuid`;
const CUSTOMER_SEES_ACCOUNT = `current_setting('${SESSION_SETTINGS.customerSees}', true) = 'account'`;

/** On this ticket as requester or verified CC, or in the company view of a ticket that is not private. */
const customerOnTicket = (accountColumn: string, extra = ''): string =>
  `portal_contact_ids @> ARRAY[${CUSTOMER_ME}]\n      OR (${CUSTOMER_SEES_ACCOUNT}${extra} AND ${accountColumn} = ${CUSTOMER_ACCOUNT})`;

/** What a `customer` principal may read of each listed table; the brand policy still applies. */
const customerReadPredicate = (
  access: Exclude<CustomerTableAccess, 'system_only' | 'session'>,
): string => {
  switch (access) {
    case 'ticket':
      return `portal_eligible AND deleted_at IS NULL AND merged_into_id IS NULL\n    AND (${customerOnTicket('account_id', ' AND NOT portal_private')})`;
    case 'message':
      return `kind IN ('public', 'ai')\n    AND (${customerOnTicket('portal_account_id')})`;
    case 'attachment':
      return `status = 'ready'\n    AND (${customerOnTicket('portal_account_id')})`;
  }
};

/**
 * The restrictive policies that govern the `customer` principal on one tenant
 * table, as separate statements. See {@link CUSTOMER_TABLE_ACCESS}.
 */
export const customerPolicies = (name: string): readonly string[] => {
  const table = assertIdentifier(name);
  const access = CUSTOMER_TABLE_ACCESS[table];

  if (access === undefined) {
    return [
      `CREATE POLICY "${table}_no_customer" ON "${table}" AS RESTRICTIVE FOR ALL\n  USING (${NOT_CUSTOMER})\n  WITH CHECK (${NOT_CUSTOMER});`,
    ];
  }

  if (access === 'system_only') {
    const system = `${principalTypeSetting} = 'system'`;
    return [
      `CREATE POLICY "${table}_system_only" ON "${table}" AS RESTRICTIVE FOR ALL\n  USING (${system})\n  WITH CHECK (${system});`,
    ];
  }

  // Customers read some rows and write none. A session is written by the
  // system path alone: the lookup that finds it by token happens before any
  // principal exists, so M21-02 runs it as system, audited.
  const writer = access === 'session' ? `${principalTypeSetting} = 'system'` : NOT_CUSTOMER;
  // Sessions are not a table every principal passes through: only the system
  // path, staff (the contact page lists them) and the owner may read one.
  const readable =
    access === 'session'
      ? `${principalTypeSetting} IN ('system', 'staff')\n    OR (${principalTypeSetting} = 'customer' AND contact_id = ${CUSTOMER_ME})`
      : `${NOT_CUSTOMER}\n    OR (${principalTypeSetting} = 'customer' AND ${CUSTOMER_ME} IS NOT NULL\n    AND ${customerReadPredicate(access)})`;
  return [
    `CREATE POLICY "${table}_customer_read" ON "${table}" AS RESTRICTIVE FOR SELECT\n  USING (${readable});`,
    `CREATE POLICY "${table}_customer_insert" ON "${table}" AS RESTRICTIVE FOR INSERT\n  WITH CHECK (${writer});`,
    `CREATE POLICY "${table}_customer_update" ON "${table}" AS RESTRICTIVE FOR UPDATE\n  USING (${writer})\n  WITH CHECK (${writer});`,
    `CREATE POLICY "${table}_customer_delete" ON "${table}" AS RESTRICTIVE FOR DELETE\n  USING (${writer});`,
  ];
};

/** The tenant tables whose customer policies `committedSql` does not contain. */
export const missingCustomerPolicies = (
  committedSql: string,
  tables: readonly TenantTable[] = TENANT_TABLES,
): readonly TenantTable[] =>
  tables.filter((table) =>
    customerPolicies(table.name).some((statement) => !committedSql.includes(statement)),
  );

/** The restrictive customer policies of `tables`, headed by the note that says where they came from. */
export const renderCustomerPolicyStatements = (tables: readonly TenantTable[]): string => {
  const statements = tables.flatMap((table) => customerPolicies(table.name));

  return `${STATEMENT_BREAKPOINT}\n${CUSTOMER_HEADER}\n${statements.join(`\n${STATEMENT_BREAKPOINT}\n`)}\n`;
};

/**
 * Tables that are deliberately not tenant-scoped, with the reason. A table is
 * on one of these two lists or it is a mistake.
 */
export const GLOBAL_TABLES: readonly { readonly name: string; readonly reason: string }[] = [
  {
    name: 'sso_connections',
    reason: 'install-admin configuration and pre-tenant sign-in (ADR 0026)',
  },
  {
    name: 'sso_role_mappings',
    reason: 'install-admin cross-brand authorization mappings (ADR 0026)',
  },
  {
    name: 'user_sso_identities',
    reason: 'identity links read before any brand is known (ADR 0026)',
  },
  {
    name: 'user_oauth_identities',
    reason: 'Google and GitHub sign-in links read before any brand is known (ADR 0051)',
  },
  {
    name: 'webauthn_credentials',
    reason: 'staff passkeys, looked up by credential id before any brand is known (ADR 0050)',
  },
  { name: 'users', reason: 'sign-in happens before any brand is known' },
  { name: 'brands', reason: 'the tenant itself, managed by audited install-admin paths' },
  { name: 'job_receipts', reason: 'claimed by a worker before it opens a brand transaction' },
  {
    name: 'notification_prefs',
    reason: "a person's own channel choices, the same in every brand they work in (M3-07)",
  },
  {
    name: 'push_subscriptions',
    reason: 'a browser subscribes once and hears about every brand its owner works in (ADR 0002)',
  },
  {
    name: 'embedding_space',
    reason:
      'the one embedding model of the install (ADR 0005): a model name and a status, no brand data',
  },
];

// A policy body is assembled as text, so anything interpolated into it has to be
// an identifier we recognise rather than a caller's string.
const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

const assertIdentifier = (value: string): string => {
  if (!IDENTIFIER.test(value)) {
    throw new TypeError(`${value} is not a valid unquoted SQL identifier`);
  }
  return value;
};

/** `nullif(…, '')` so that an unset or empty setting is null and the policy denies. */
const uuidArraySetting = (name: string): string =>
  `nullif(current_setting('${name}', true), '')::uuid[]`;

const booleanSetting = (name: string): string =>
  `coalesce(nullif(current_setting('${name}', true), '')::boolean, false)`;

/**
 * The predicate every policy on a tenant table uses. Without a tenant context
 * the setting is null, `= ANY(null)` is null, and the row is invisible: the
 * failure mode is "nothing", never "everything".
 */
export const tenantPredicate = ({ name, departmentScoped }: TenantTable): string => {
  assertIdentifier(name);
  const brand = `brand_id = ANY (${uuidArraySetting(SESSION_SETTINGS.brandIds)})`;
  if (!departmentScoped) {
    return brand;
  }

  const department = `${booleanSetting(SESSION_SETTINGS.allDepartments)} OR department_id = ANY (${uuidArraySetting(SESSION_SETTINGS.departmentIds)})`;
  return `${brand}\n    AND (${department})`;
};

/**
 * The statements that put one table under row-level security: enable it, force
 * it so the table owner is bound by it too (DOMAIN-RULES §1.5), and one policy
 * per command. Returned as separate statements because a migration file runs
 * them one at a time.
 */
export const tenantPolicies = (
  name: string,
  { departmentScoped = false }: { readonly departmentScoped?: boolean } = {},
): readonly string[] => {
  const table = assertIdentifier(name);
  const predicate = tenantPredicate({ name: table, departmentScoped });

  return [
    `ALTER TABLE "${table}" ENABLE ROW LEVEL SECURITY;`,
    `ALTER TABLE "${table}" FORCE ROW LEVEL SECURITY;`,
    `CREATE POLICY "${table}_tenant_select" ON "${table}" FOR SELECT\n  USING (${predicate});`,
    `CREATE POLICY "${table}_tenant_insert" ON "${table}" FOR INSERT\n  WITH CHECK (${predicate});`,
    `CREATE POLICY "${table}_tenant_update" ON "${table}" FOR UPDATE\n  USING (${predicate})\n  WITH CHECK (${predicate});`,
    `CREATE POLICY "${table}_tenant_delete" ON "${table}" FOR DELETE\n  USING (${predicate});`,
  ];
};

/** Separator drizzle-kit writes between the statements of a migration file. */
const STATEMENT_BREAKPOINT = '--> statement-breakpoint';

const CUSTOMER_HEADER = `-- Generated by \`pnpm --filter @helpdock/db gen:rls\` from CUSTOMER_TABLE_ACCESS in src/rls.ts.
-- Restrictive policies for the \`customer\` principal of the customer portal
-- (M21-01, DOMAIN-RULES §1.3): ANDed with the tenant policies, so they only
-- narrow. Every other principal type passes through them unchanged.`;

const MIGRATION_HEADER = `-- Generated by \`pnpm --filter @helpdock/db gen:rls\` from TENANT_TABLES in src/rls.ts.
-- Edit that list and regenerate; do not edit this file by hand.
--
-- Every tenant table of DOMAIN-RULES §1.3: row-level security enabled, forced so
-- the owner is bound by it too, and one policy per command reading the
-- \`app.*\` settings the request transaction sets.`;

/**
 * The policy block for `tables`, headed by the note that says where it came
 * from. It is appended to the migration that creates those tables, because
 * migrations are forward-only and a policy cannot precede its table.
 */
export const renderTenantPolicyStatements = (tables: readonly TenantTable[]): string => {
  const statements = tables.flatMap((table) =>
    tenantPolicies(table.name, { departmentScoped: table.departmentScoped }),
  );

  return `${STATEMENT_BREAKPOINT}\n${MIGRATION_HEADER}\n${statements.join(`\n${STATEMENT_BREAKPOINT}\n`)}\n`;
};

/**
 * The tenant tables whose policies `committedSql` — every migration committed
 * so far, concatenated — does not contain. An empty list is what both the
 * generator and `rls.test.ts` require: a tenant table with no policies is a
 * table row-level security does not cover (DOMAIN-RULES §1.6).
 */
export const missingPolicyTables = (
  committedSql: string,
  tables: readonly TenantTable[] = TENANT_TABLES,
): readonly TenantTable[] =>
  tables.filter((table) =>
    tenantPolicies(table.name, { departmentScoped: table.departmentScoped }).some(
      (statement) => !committedSql.includes(statement),
    ),
  );
