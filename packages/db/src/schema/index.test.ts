import { getTableColumns, getTableName, is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { describe, expect, it } from 'vitest';
import { GLOBAL_TABLES, TENANT_TABLES } from '../rls.js';
import * as schema from './index.js';

const tables = Object.values(schema).filter((value) => is(value, PgTable));

const byName = new Map<string, PgTable>(tables.map((table) => [getTableName(table), table]));

const tableNamed = (name: string): PgTable => {
  const table = byName.get(name);
  if (table === undefined) {
    throw new Error(`The schema has no table named ${name}`);
  }
  return table;
};

const configOf = (name: string) => getTableConfig(tableNamed(name));

const columnsOf = (name: string): readonly string[] =>
  Object.values(getTableColumns(tableNamed(name))).map((column) => column.name);

describe('the schema', () => {
  it('declares the tables shipped so far (ARCHITECTURE §5)', () => {
    expect([...byName.keys()].sort()).toEqual([
      'accounts',
      'ai_budget_alerts',
      'ai_calls',
      'ai_settings',
      'api_idempotency_keys',
      'api_keys',
      'article_proposals',
      'assignment_agents',
      'assignment_skills',
      'attachments',
      'audit_log',
      'blocked_senders',
      'brand_domains',
      'brands',
      'business_hours',
      'canned_responses',
      'contact_duplicate_suggestions',
      'contact_identities',
      'contact_merges',
      'contact_notes',
      'contacts',
      'csat_responses',
      'custom_field_defs',
      'customer_sessions',
      'customer_sign_in_tokens',
      'departments',
      'email_deliveries',
      'email_outbound_settings',
      'embedding_space',
      'external_connections',
      'hc_article_feedback',
      'hc_article_versions',
      'hc_article_views',
      'hc_articles',
      'hc_categories',
      'hc_import_assets',
      'hc_media',
      'hc_search_documents',
      'hc_search_log',
      'hc_sections',
      'hc_settings',
      'holidays',
      'import_external_ids',
      'import_file_presets',
      'import_files',
      'import_log',
      'import_mappings',
      'import_pages',
      'import_records',
      'import_runs',
      'import_ticket_inventory',
      'inbound_parse_settings',
      'job_receipts',
      'knowledge_chunks',
      'knowledge_documents',
      'knowledge_sources',
      'knowledge_sync_log',
      'mailboxes',
      'meta_accounts',
      'meta_conversations',
      'meta_deliveries',
      'notification_email_batches',
      'notification_email_pacing',
      'notification_prefs',
      'notifications',
      'outbox',
      'push_subscriptions',
      'report_agent_daily',
      'report_daily',
      'report_help_center_daily',
      'report_search_daily',
      'retention_settings',
      'settings',
      'setup_checklist_dismissals',
      'sla_policies',
      'sso_connections',
      'sso_role_mappings',
      'tags',
      'team_members',
      'teams',
      'telegram_bots',
      'telegram_chats',
      'telegram_deliveries',
      'ticket_activity',
      'ticket_bulk_operation_items',
      'ticket_bulk_operations',
      'ticket_field_suggestions',
      'ticket_messages',
      'ticket_participants',
      'ticket_search_tokens',
      'ticket_sla_clocks',
      'ticket_statuses',
      'ticket_tags',
      'ticket_templates',
      'ticket_time_entries',
      'tickets',
      'user_brand_roles',
      'user_oauth_identities',
      'user_sso_identities',
      'users',
      'views',
      'web_form_settings',
      'webauthn_credentials',
      'webhook_deliveries',
      'webhooks',
      'widget_email_codes',
      'widget_settings',
      'widget_visitors',
      'workflow_rules',
      'workflow_runs',
    ]);
  });

  it('classifies every table as tenant-scoped or global, and never as both', () => {
    const classified = [
      ...TENANT_TABLES.map((table) => table.name),
      ...GLOBAL_TABLES.map((table) => table.name),
    ].sort();

    // A new table that is neither fails here, before it can quietly ship
    // without a policy and without a negative test (DOMAIN-RULES §1.6).
    expect(classified).toEqual([...byName.keys()].sort());
  });

  it('keeps the passkey and OAuth identity tables install-scoped, not tenant-scoped', () => {
    const global = GLOBAL_TABLES.map((table) => table.name);
    const tenant = TENANT_TABLES.map((table) => table.name);

    expect(global).toEqual(
      expect.arrayContaining(['webauthn_credentials', 'user_oauth_identities']),
    );
    expect(tenant).not.toContain('webauthn_credentials');
    expect(tenant).not.toContain('user_oauth_identities');
  });

  it('gives every tenant table the brand_id the policies filter on', () => {
    for (const table of TENANT_TABLES) {
      expect(columnsOf(table.name)).toContain('brand_id');
    }
  });

  it('gives every department-scoped table the denormalised department_id', () => {
    for (const table of TENANT_TABLES.filter((candidate) => candidate.departmentScoped)) {
      expect(columnsOf(table.name)).toContain('department_id');
    }
  });

  it('stamps a UUIDv7 on every row that does not bring an id', () => {
    const generated = [...byName.values()]
      .map((table) => getTableColumns(table).id)
      .filter(
        (column): column is NonNullable<typeof column> =>
          column !== undefined && column.columnType === 'PgUUID',
      )
      .map((column) => String(column.defaultFn?.()));

    // Every table but twenty-six has a uuid primary key; `settings` is keyed by
    // `(key, brand_id)`, `job_receipts` by the consumer's idempotency key,
    // `ticket_tags`, `assignment_agents` and `assignment_skills` by the rows
    // they join, `retention_settings`, `email_outbound_settings`,
    // `inbound_parse_settings`, `widget_settings`, `web_form_settings` and
    // `hc_settings` by their brand, `ticket_search_tokens` by the ticket and
    // the word, `notification_prefs` by its person, `hc_search_documents` by
    // the article version it indexes and `hc_article_views` by the article,
    // the visitor and the day, `ai_settings` by its brand, `ai_budget_alerts`
    // by the brand, window and level, `notification_email_pacing` by the brand
    // and the person, `setup_checklist_dismissals` the same way, and `embedding_space` is a single row.
    // The four report rollups of M8-04 have no key: a run deletes and rewrites
    // a brand's days whole.
    // Import source identities use a composite key; import logs use a monotonic bigint id.
    expect(generated).toHaveLength(byName.size - 26);
    for (const id of generated) {
      expect(id[14]).toBe('7');
    }
  });
});

describe('the indexes and constraints', () => {
  it('makes an email unique whatever its case', () => {
    const index = configOf('users').indexes.find((entry) => entry.config.name?.includes('email'));

    expect(index?.config.unique).toBe(true);
  });

  it('keeps the relay index down to the unpublished backlog', () => {
    const index = configOf('outbox').indexes.find(
      (entry) => entry.config.name === 'outbox_unpublished_idx',
    );

    expect(index?.config.where).toBeDefined();
  });

  it('gives a user one role per brand', () => {
    const unique = configOf('user_brand_roles').uniqueConstraints[0];

    expect(unique?.columns.map((column) => column.name)).toEqual(['user_id', 'brand_id']);
  });

  it('keeps a department name unique inside its brand', () => {
    const unique = configOf('departments').uniqueConstraints[0];

    expect(unique?.columns.map((column) => column.name)).toEqual(['brand_id', 'name']);
  });

  it('bounds the audit log window below by the 90 days DOMAIN-RULES §11 promises', () => {
    const names = configOf('retention_settings').checks.map((entry) => entry.name);

    expect(names).toContain('retention_settings_audit_log_days_check');
  });

  it('indexes closed tickets by brand for the retention pass', () => {
    const index = configOf('tickets').indexes.find(
      (entry) => entry.config.name === 'tickets_brand_closed_at_idx',
    );

    expect(index?.config.where).toBeDefined();
  });

  it('keeps a status name unique inside its brand, so the picker has no twins', () => {
    const unique = configOf('ticket_statuses').uniqueConstraints[0];

    expect(unique?.columns.map((column) => column.name)).toEqual(['brand_id', 'name']);
  });

  it('numbers tickets per brand and refuses a duplicate', () => {
    const unique = configOf('tickets').uniqueConstraints[0];

    expect(unique?.columns.map((column) => column.name)).toEqual(['brand_id', 'number']);
  });

  it('carries the ticket list index set of PRD M1-15', () => {
    const names = configOf('tickets').indexes.map((entry) => entry.config.name);

    expect(names).toEqual(
      expect.arrayContaining([
        'tickets_brand_updated_idx',
        'tickets_brand_department_status_updated_idx',
        'tickets_brand_assignee_updated_idx',
        'tickets_search_idx',
      ]),
    );
  });

  it('ends every ordered list index in the keyset, so a page is read in index order', () => {
    // The list pages by `(updated_at, id)` (apps/api/src/tickets/cursor.ts). An
    // index that stopped at `updated_at` would still need a sort for the
    // tiebreaker, and one that put anything after them could not be read in
    // keyset order at all.
    const btrees = configOf('tickets').indexes.filter((entry) =>
      [
        'tickets_brand_updated_idx',
        'tickets_brand_assignee_updated_idx',
        'tickets_brand_department_status_updated_idx',
      ].includes(entry.config.name ?? ''),
    );

    for (const entry of btrees) {
      const columns = entry.config.columns.map((column) => ('name' in column ? column.name : ''));
      expect(columns[0]).toBe('brand_id');
      expect(columns.slice(-2)).toEqual(['updated_at', 'id']);
    }
    expect(btrees).toHaveLength(3);
  });

  it('derives the search vector rather than letting a writer forget it', () => {
    const search = configOf('tickets').columns.find((column) => column.name === 'search');

    expect(search?.generated?.type).toBe('always');
  });

  it('keeps the two cursor columns at the precision a cursor can carry', () => {
    // A cursor carries an ISO-8601 string, which `Date` cannot hold beyond
    // milliseconds. A microsecond column would be compared against a truncated
    // copy of itself and the list would loop or skip rows.
    for (const name of ['created_at', 'updated_at']) {
      const column = configOf('tickets').columns.find((entry) => entry.name === name);

      expect(column?.getSQLType()).toBe('timestamp (3) with time zone');
    }
  });

  it('makes seq unique per ticket, which is the backstop under the lock', () => {
    const index = configOf('ticket_messages').indexes.find(
      (entry) => entry.config.name === 'ticket_messages_ticket_seq_key',
    );

    expect(index?.config.unique).toBe(true);
  });

  it('dedupes a retried send on (ticket, client_id), over the rows that have one', () => {
    const index = configOf('ticket_messages').indexes.find(
      (entry) => entry.config.name === 'ticket_messages_ticket_client_key',
    );

    expect(index?.config.unique).toBe(true);
    expect(index?.config.columns.map((column) => 'name' in column && column.name)).toEqual([
      'ticket_id',
      'client_id',
    ]);
    // Partial: most rows have no `client_id`, and a full index would carry them.
    expect(index?.config.where).toBeDefined();
  });

  it('dedupes an inbound message per brand and channel (DOMAIN-RULES §6)', () => {
    const index = configOf('ticket_messages').indexes.find(
      (entry) => entry.config.name === 'ticket_messages_external_key',
    );

    expect(index?.config.unique).toBe(true);
    expect(index?.config.columns.map((column) => 'name' in column && column.name)).toEqual([
      'brand_id',
      'channel',
      'external_message_id',
    ]);
  });

  it('keeps a team name unique inside its department', () => {
    const unique = configOf('teams').uniqueConstraints[0];

    expect(unique?.columns.map((column) => column.name)).toEqual(['department_id', 'name']);
  });

  it('puts somebody on a team once', () => {
    const unique = configOf('team_members').uniqueConstraints[0];

    expect(unique?.columns.map((column) => column.name)).toEqual(['team_id', 'user_id']);
  });

  it('lets a department lose its default team without losing the department', () => {
    const foreignKey = configOf('departments').foreignKeys.find((entry) =>
      entry.reference().columns.some((column) => column.name === 'default_team_id'),
    );

    expect(foreignKey?.onDelete).toBe('set null');
  });

  it('keys a setting by key and scope together', () => {
    const primaryKey = configOf('settings').primaryKeys[0];

    expect(primaryKey?.columns.map((column) => column.name)).toEqual(['key', 'brand_id']);
  });

  it('lets a hostname belong to one brand only', () => {
    const domain = configOf('brand_domains').columns.find((column) => column.name === 'domain');

    expect(domain?.isUnique).toBe(true);
  });

  it('lets one brand claim a domain once, and another brand claim it too', () => {
    const unique = configOf('accounts').uniqueConstraints[0];

    expect(unique?.columns.map((column) => column.name)).toEqual(['brand_id', 'domain']);
  });

  it('binds an identifier to one contact inside a brand', () => {
    const unique = configOf('contact_identities').uniqueConstraints[0];

    expect(unique?.columns.map((column) => column.name)).toEqual(['brand_id', 'kind', 'value']);
  });

  it('suggests a pair of contacts once', () => {
    const unique = configOf('contact_duplicate_suggestions').uniqueConstraints[0];

    expect(unique?.columns.map((column) => column.name)).toEqual([
      'brand_id',
      'contact_id',
      'other_contact_id',
    ]);
  });

  it('reserves a brand prefix for good', () => {
    const prefix = configOf('brands').columns.find((column) => column.name === 'prefix');

    expect(prefix?.isUnique).toBe(true);
  });

  it('keeps one survey per close of a ticket, so a redelivered job cannot add a second', () => {
    const index = configOf('csat_responses').indexes.find(
      (entry) => entry.config.name === 'csat_responses_ticket_close_key',
    );

    expect(index?.config.unique).toBe(true);
    expect(index?.config.columns.map((column) => ('name' in column ? column.name : ''))).toEqual([
      'ticket_id',
      'closed_at',
    ]);
  });

  it('stores a hash of the survey link, never the link', () => {
    expect(columnsOf('csat_responses')).toContain('token_hash');
    expect(columnsOf('csat_responses')).not.toContain('token');
  });

  it('stores a hash of a portal session and of a sign-in link, never the token, each unique', () => {
    for (const table of ['customer_sessions', 'customer_sign_in_tokens']) {
      expect(columnsOf(table)).toContain('token_hash');
      expect(columnsOf(table)).not.toContain('token');
      const index = configOf(table).indexes.find((entry) =>
        entry.config.columns.some((column) => 'name' in column && column.name === 'token_hash'),
      );
      expect(index?.config.unique, table).toBe(true);
    }
  });

  it('ends a portal session with its contact and with the identity it was issued for', () => {
    const cascading = configOf('customer_sessions')
      .foreignKeys.filter((entry) => entry.onDelete === 'cascade')
      .map((entry) => entry.reference().columns[0]?.name)
      .sort();

    expect(cascading).toEqual(['brand_id', 'contact_id', 'contact_identity_id']);
  });

  it('hides a ticket from the portal until the triggers have shown it, because the columns default closed', () => {
    const column = (name: string) =>
      configOf('tickets').columns.find((entry) => entry.name === name);

    expect(column('portal_eligible')).toMatchObject({ notNull: true, default: false });
    expect(column('portal_private')).toMatchObject({ notNull: true, default: false });
    expect(column('account_id')?.notNull).toBe(false);
  });

  it('keeps time that was logged when the reply it came with is gone', () => {
    const foreignKey = configOf('ticket_time_entries').foreignKeys.find((entry) =>
      entry.reference().columns.some((column) => column.name === 'message_id'),
    );

    expect(foreignKey?.onDelete).toBe('set null');
  });
});
