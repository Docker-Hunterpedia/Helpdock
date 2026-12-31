import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import * as brandPurge from './brand-purge.js';
import * as client from './client.js';
import * as embeddingSpace from './embedding-space.js';
import * as index from './index.js';
import * as masterKeyRotation from './master-key-rotation.js';
import * as migrate from './migrate.js';
import * as rls from './rls.js';
import * as roles from './roles.js';
import * as schema from './schema/index.js';
import * as settingsStore from './settings-store.js';
import * as tenant from './tenant.js';
import * as ticketNumbers from './ticket-numbers.js';
import * as ticketStatuses from './ticket-statuses.js';
import * as uuid from './uuid.js';
import * as views from './views.js';

const modules: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  'brand-purge.ts': brandPurge,
  'client.ts': client,
  'embedding-space.ts': embeddingSpace,
  'master-key-rotation.ts': masterKeyRotation,
  'migrate.ts': migrate,
  'rls.ts': rls,
  'roles.ts': roles,
  'settings-store.ts': settingsStore,
  'tenant.ts': tenant,
  'ticket-numbers.ts': ticketNumbers,
  'ticket-statuses.ts': ticketStatuses,
  'uuid.ts': uuid,
  'views.ts': views,
};

const sourceFilesIn = (directory: URL): string[] =>
  readdirSync(directory, { withFileTypes: true })
    .filter(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith('.ts') &&
        !entry.name.includes('.test.') &&
        entry.name !== 'index.ts',
    )
    .map((entry) => entry.name)
    .sort();

describe('@helpdock/db', () => {
  it('has an entry point that knows about every module in the package', () => {
    expect(sourceFilesIn(new URL('.', import.meta.url))).toEqual(Object.keys(modules).sort());
  });

  it('re-exports every public name, so consumers import from @helpdock/db alone', () => {
    for (const [file, module] of Object.entries({ ...modules, 'schema/index.ts': schema })) {
      for (const name of Object.keys(module)) {
        expect(index, `${file} exports ${name}`).toHaveProperty(name);
      }
    }
  });

  it('has a schema barrel that knows about every table file', () => {
    expect(sourceFilesIn(new URL('schema/', import.meta.url))).toEqual([
      'accounts.ts',
      'ai-assist.ts',
      'ai.ts',
      'api-keys.ts',
      'assignment.ts',
      'attachments.ts',
      'audit-log.ts',
      'blocked-senders.ts',
      'brand-domains.ts',
      'brands.ts',
      'business-hours.ts',
      'bytea.ts',
      'canned-responses.ts',
      'contact-duplicate-suggestions.ts',
      'contact-identities.ts',
      'contact-merges.ts',
      'contact-notes.ts',
      'contacts.ts',
      'csat-responses.ts',
      'custom-field-defs.ts',
      'customer-portal.ts',
      'departments.ts',
      'email-deliveries.ts',
      'email-outbound-settings.ts',
      'enums.ts',
      'external-connections.ts',
      'hc-import-assets.ts',
      'help-center-search.ts',
      'help-center.ts',
      'imports.ts',
      'job-receipts.ts',
      'knowledge.ts',
      'mailboxes.ts',
      'meta.ts',
      'notifications.ts',
      'oauth-identities.ts',
      'outbox.ts',
      'reports.ts',
      'retention-settings.ts',
      'settings.ts',
      'setup-checklist.ts',
      'sla-policies.ts',
      'sso.ts',
      'tags.ts',
      'team-members.ts',
      'teams.ts',
      'telegram.ts',
      'ticket-activity.ts',
      'ticket-bulk-operations.ts',
      'ticket-messages.ts',
      'ticket-participants.ts',
      'ticket-search-tokens.ts',
      'ticket-sla-clocks.ts',
      'ticket-statuses.ts',
      'ticket-templates.ts',
      'ticket-time-entries.ts',
      'tickets.ts',
      'translations.ts',
      'tsvector.ts',
      'user-brand-roles.ts',
      'users.ts',
      'views.ts',
      'web-form-settings.ts',
      'webauthn.ts',
      'webhooks.ts',
      'widget-email-codes.ts',
      'widget-settings.ts',
      'widget-visitors.ts',
      'workflow-rules.ts',
    ]);
  });
});
