import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { PostgreSqlContainer, type StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { brandOwnedTables, purgeBrandRows } from './brand-purge.js';
import { createDb, type Db, type DbHandle, type DbTransaction } from './client.js';
import { runMigrations } from './migrate.js';
import { TENANT_TABLES } from './rls.js';
import { APP_ROLE_NAME } from './roles.js';
import {
  accounts,
  aiBudgetAlerts,
  aiCalls,
  aiSettings,
  apiIdempotencyKeys,
  apiKeys,
  articleProposals,
  assignmentAgents,
  assignmentSkills,
  attachments,
  auditLog,
  blockedSenders,
  brandDomains,
  brands,
  businessHours,
  cannedResponses,
  contactDuplicateSuggestions,
  contactIdentities,
  contactMerges,
  contactNotes,
  contacts,
  csatResponses,
  customerSessions,
  customerSignInTokens,
  customFieldDefs,
  departments,
  emailDeliveries,
  emailOutboundSettings,
  externalConnections,
  hcArticleFeedback,
  hcArticles,
  hcArticleVersions,
  hcArticleViews,
  hcCategories,
  hcImportAssets,
  hcMedia,
  hcSearchDocuments,
  hcSearchLog,
  hcSections,
  hcSettings,
  holidays,
  importExternalIds,
  importFilePresets,
  importFiles,
  importLog,
  importMappings,
  importPages,
  importRecords,
  importRuns,
  importTicketInventory,
  inboundParseSettings,
  knowledgeChunks,
  knowledgeDocuments,
  knowledgeSources,
  knowledgeSyncLog,
  mailboxes,
  metaAccounts,
  metaConversations,
  metaDeliveries,
  notificationEmailBatches,
  notificationEmailPacing,
  notifications,
  outbox,
  reportAgentDaily,
  reportDaily,
  reportHelpCenterDaily,
  reportSearchDaily,
  retentionSettings,
  settings,
  setupChecklistDismissals,
  slaPolicies,
  tags,
  teamMembers,
  teams,
  telegramBots,
  telegramChats,
  telegramDeliveries,
  ticketActivity,
  ticketBulkOperationItems,
  ticketBulkOperations,
  ticketFieldSuggestions,
  ticketMessages,
  ticketParticipants,
  ticketSearchTokens,
  ticketSlaClocks,
  ticketStatuses,
  tickets,
  ticketTags,
  ticketTemplates,
  ticketTimeEntries,
  userBrandRoles,
  users,
  views,
  webFormSettings,
  webhookDeliveries,
  webhooks,
  widgetEmailCodes,
  widgetSettings,
  widgetVisitors,
  workflowRules,
  workflowRuns,
} from './schema/index.js';
import { withCustomer, withSystem, withTenant } from './tenant.js';
import { uuidv7 } from './uuid.js';

/**
 * The negative suite DOMAIN-RULES §1.6 requires. Every tenant table is in it,
 * and `covers every tenant table` below fails when a new one is added to
 * `TENANT_TABLES` without being added here.
 */

const POSTGRES_IMAGE = 'pgvector/pgvector:pg17';
const APP_ROLE_PASSWORD = 'app-role-password';

const hasDocker = await promisify(execFile)('docker', ['info', '--format', '{{.ServerVersion}}'], {
  timeout: 10_000,
}).then(
  () => true,
  () => false,
);

if (!hasDocker) {
  process.stderr.write(
    'Skipping the row-level security tests: Docker is not available. Start Docker and re-run `pnpm test:integration`.\n',
  );
}

const brandA = uuidv7();
const brandB = uuidv7();
const userId = uuidv7();

/**
 * Fixture rows point at each other — a `contact_notes` row needs a contact, a
 * ticket needs a department and a status, a message needs a ticket, a team
 * member needs a team — so their ids are chosen here rather than read back, and
 * both brands insert the same set. That is also what lets the "refuses to
 * insert a row for brand B" case replay an insert from the wrong brand's
 * transaction, naming ids it cannot see. Each table still holds exactly one row
 * per brand, which is what the assertions below count on.
 */
/** A UUID derived from the brand's, so the two brands never collide. */
const idFor = (brandId: string, marker: string): string =>
  `${brandId.slice(0, 24)}${marker}${brandId.slice(25)}`;

const accountId = (brandId: string): string => idFor(brandId, 'a');
const contactId = (brandId: string): string => idFor(brandId, 'c');
const otherContactId = (brandId: string): string => idFor(brandId, 'd');
const perBrand = (): Record<string, string> => ({ [brandA]: uuidv7(), [brandB]: uuidv7() });
const importFileId = perBrand();
const identityId = perBrand();
const departmentId = perBrand();
const teamId = perBrand();
const statusId = perBrand();
const ticketId = perBrand();
const messageId = perBrand();
const telegramBotId = perBrand();
const metaAccountId = perBrand();
const metaConversationId = perBrand();
const tagId = perBrand();
const ruleId = perBrand();
const hcCategoryId = perBrand();
const hcSectionId = perBrand();
const hcArticleId = perBrand();
const hcMediaId = perBrand();
const hcVersionId = perBrand();
const knowledgeSourceId = perBrand();
const knowledgeDocumentId = perBrand();
const apiKeyId = perBrand();
const webhookId = perBrand();
const visitorId = perBrand();
const importRunId = perBrand();
const bulkOperationId = perBrand();

/** Unique per row for the columns that are unique inside a brand or a ticket. */
let sequence = 0;
const nextNumber = (): number => {
  sequence += 1;
  return sequence;
};

/**
 * One row per tenant table, written by the brand that owns it.
 *
 * The department-scoped tables — `tickets`, `ticket_messages`,
 * `ticket_activity` — are here for the *cross-brand* half of DOMAIN-RULES §1.6,
 * which is what this suite proves for every table alike. The same-brand,
 * other-department half needs two departments and two principals inside one
 * brand and is proved where those exist: `apps/api/src/tickets/tickets.integration.test.ts`,
 * at the HTTP layer and in raw SQL.
 */
const fixtures = [
  {
    name: 'import_runs',
    insert: (tx: DbTransaction, brandId: string) =>
      tx
        .insert(importRuns)
        .values({ id: importRunId[brandId], brandId, source: 'file', startedBy: userId }),
  },
  {
    name: 'import_pages',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(importPages).values({
        brandId,
        runId: importRunId[brandId] ?? '',
        requestHash: 'a'.repeat(64),
        response: {},
      }),
  },
  {
    name: 'import_records',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(importRecords).values({
        brandId,
        runId: importRunId[brandId] ?? '',
        entity: 'ticket',
        externalId: '1',
        payload: {},
        payloadHash: 'a'.repeat(64),
      }),
  },
  {
    name: 'import_mappings',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(importMappings).values({
        brandId,
        runId: importRunId[brandId] ?? '',
        kind: 'priority',
        externalValue: 'normal',
        target: { priority: 'medium' },
      }),
  },
  {
    name: 'import_external_ids',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(importExternalIds).values({
        brandId,
        source: 'file',
        entity: 'ticket',
        externalId: '1',
        helpdockId: uuidv7(),
        payloadHash: 'a'.repeat(64),
      }),
  },
  {
    name: 'import_log',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(importLog).values({
        brandId,
        runId: importRunId[brandId] ?? '',
        level: 'info',
        message: 'Fixture staged',
      }),
  },
  {
    name: 'import_files',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(importFiles).values({
        id: importFileId[brandId] ?? '',
        brandId,
        runId: importRunId[brandId] ?? '',
        fileName: 'tickets.csv',
        format: 'csv',
        entity: 'ticket',
        size: 12,
        uploadKey: `brands/${brandId}/imports/upload`,
      }),
  },
  {
    name: 'import_ticket_inventory',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(importTicketInventory).values({
        brandId,
        runId: importRunId[brandId] ?? '',
        fileId: importFileId[brandId] ?? '',
        revision: uuidv7(),
        sourceHash: 'a'.repeat(64),
        externalId: '1',
        location: 'archived',
        line: 2,
      }),
  },
  {
    name: 'import_file_presets',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(importFilePresets).values({
        brandId,
        name: 'Tickets',
        entity: 'ticket',
        headerFingerprint: 'a'.repeat(64),
        mapping: {},
        createdBy: userId,
      }),
  },
  {
    name: 'user_brand_roles',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(userBrandRoles).values({ userId, brandId, role: 'agent' }),
  },
  {
    name: 'departments',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(departments).values({ id: departmentId[brandId], brandId, name: 'Support' }),
  },
  {
    name: 'teams',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(teams).values({
        id: teamId[brandId] ?? '',
        brandId,
        departmentId: departmentId[brandId] ?? '',
        name: 'Front line',
      }),
  },
  {
    name: 'team_members',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(teamMembers).values({ brandId, teamId: teamId[brandId] ?? '', userId }),
  },
  {
    name: 'brand_domains',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(brandDomains).values({
        brandId,
        // `domain` is unique across the install, so the fixture row of each
        // brand needs a hostname of its own.
        domain: `support.${brandId}.example`,
        kind: 'helpcenter',
        txtToken: 'helpdock-verification=seeded',
      }),
  },
  {
    name: 'accounts',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(accounts).values({ id: accountId(brandId), brandId, name: 'Acme GmbH' }),
  },
  {
    name: 'contacts',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(contacts).values([
        { id: contactId(brandId), brandId, accountId: accountId(brandId), name: 'Mona Khalil' },
        { id: otherContactId(brandId), brandId, name: 'Mona K.' },
      ]),
  },
  {
    name: 'contact_identities',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(contactIdentities).values({
        id: identityId[brandId] ?? '',
        brandId,
        contactId: contactId(brandId),
        kind: 'email',
        // The same address in both brands, which is the point: an identifier is
        // unique inside a brand and says nothing about the brand next door.
        value: 'mona@example.com',
        verified: true,
        source: 'test',
      }),
  },
  // M21-01. Both are the portal's and reached by the system path alone; this
  // suite writes them as the system principal, which is the one allowed to.
  {
    name: 'customer_sessions',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(customerSessions).values({
        brandId,
        contactId: contactId(brandId),
        contactIdentityId: identityId[brandId] ?? '',
        tokenHash: `session-${brandId}`,
        expiresAt: new Date(Date.now() + 86_400_000),
        host: 'help.example.com',
      }),
  },
  {
    name: 'customer_sign_in_tokens',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(customerSignInTokens).values({
        brandId,
        email: 'mona@example.com',
        contactId: contactId(brandId),
        tokenHash: `link-${brandId}`,
        expiresAt: new Date(Date.now() + 900_000),
      }),
  },
  {
    name: 'contact_notes',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(contactNotes).values({
        brandId,
        contactId: contactId(brandId),
        authorId: userId,
        bodyText: 'Prefers Arabic.',
      }),
  },
  {
    name: 'contact_duplicate_suggestions',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(contactDuplicateSuggestions).values({
        brandId,
        contactId: otherContactId(brandId),
        otherContactId: contactId(brandId),
        reason: 'email',
      }),
  },
  {
    name: 'settings',
    insert: (tx: DbTransaction, brandId: string) =>
      tx
        .insert(settings)
        .values({ key: 'smtp.host', brandId, value: '"smtp.example.com"', updatedBy: 'test' }),
  },
  {
    name: 'audit_log',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(auditLog).values({
        brandId,
        actorType: 'system',
        actorId: 'test',
        action: 'test.seeded',
        targetType: 'test',
      }),
  },
  {
    name: 'outbox',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(outbox).values({ brandId, event: 'test.seeded', payload: { seeded: true } }),
  },
  {
    name: 'retention_settings',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(retentionSettings).values({ brandId, closedTicketDays: 365 }),
  },
  {
    name: 'ticket_statuses',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(ticketStatuses).values({
        id: statusId[brandId],
        brandId,
        name: 'Open',
        systemState: 'open',
        isDefault: true,
        color: 'info',
      }),
  },
  {
    name: 'tags',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(tags).values({ id: tagId[brandId], brandId, name: 'Refund', color: 'info' }),
  },
  {
    name: 'custom_field_defs',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(customFieldDefs).values({
        brandId,
        target: 'ticket',
        // The same key in both brands, which is the point: a definition is
        // unique inside a brand and says nothing about the brand next door.
        key: 'tier',
        label: 'Plan tier',
        type: 'text',
      }),
  },
  {
    name: 'ticket_templates',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(ticketTemplates).values({
        brandId,
        name: 'Refund request',
        subject: 'Refund for {{contact.name}}',
        bodyText: 'We have started your refund.',
      }),
  },
  {
    name: 'blocked_senders',
    insert: (tx: DbTransaction, brandId: string) =>
      // The same sender in both brands: a block is the brand's own decision
      // and says nothing about the brand next door.
      tx.insert(blockedSenders).values({ brandId, kind: 'domain', value: 'promo-deals.biz' }),
  },
  {
    name: 'assignment_agents',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(assignmentAgents).values({
        brandId,
        departmentId: departmentId[brandId] ?? '',
        userId,
        inRotation: true,
      }),
  },
  {
    name: 'assignment_skills',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(assignmentSkills).values({
        brandId,
        departmentId: departmentId[brandId] ?? '',
        userId,
        tagId: tagId[brandId] ?? '',
      }),
  },
  {
    name: 'tickets',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(tickets).values({
        id: ticketId[brandId],
        brandId,
        departmentId: departmentId[brandId] ?? '',
        number: nextNumber(),
        prefix: 'T',
        subject: 'Seeded',
        statusId: statusId[brandId] ?? '',
        channel: 'manual',
      }),
  },
  {
    name: 'ticket_messages',
    // A child row of an invisible ticket is refused by the trigger before the
    // policy is ever consulted: it finds no parent, so there is no department
    // to denormalise. Refused earlier is still refused.
    refusal: /not visible in this transaction/i,
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(ticketMessages).values({
        id: messageId[brandId] ?? '',
        brandId,
        ticketId: ticketId[brandId] ?? '',
        // Whatever is passed is overwritten by the trigger with the parent
        // ticket's department. A ticket this transaction cannot see leaves it
        // null and NOT NULL refuses the row, which is why the cross-brand
        // insert below fails even before the policy is consulted.
        departmentId: departmentId[brandId] ?? '',
        seq: nextNumber(),
        kind: 'public',
        authorType: 'staff',
        bodyHtml: '<p>seeded</p>',
        bodyText: 'seeded',
        channel: 'manual',
      }),
  },
  {
    name: 'ticket_activity',
    refusal: /not visible in this transaction/i,
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(ticketActivity).values({
        brandId,
        ticketId: ticketId[brandId] ?? '',
        departmentId: departmentId[brandId] ?? '',
        actorType: 'system',
        actorId: 'test',
        action: 'ticket.created',
        via: 'system',
      }),
  },
  {
    name: 'ticket_bulk_operations',
    // M14-03. Written by the actor; the owner rule that keeps one person's
    // operations from another has its tests below.
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(ticketBulkOperations).values({
        id: bulkOperationId[brandId] ?? '',
        brandId,
        actorId: userId,
        changes: { priority: 'high' },
        ticketCount: 1,
        undoUntil: new Date(Date.now() + 60_000),
      }),
  },
  {
    name: 'ticket_bulk_operation_items',
    // M14-03. A child of its ticket, refused the same way as the activity: the
    // shared trigger finds no parent for a ticket the transaction cannot see.
    refusal: /not visible in this transaction/i,
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(ticketBulkOperationItems).values({
        brandId,
        operationId: bulkOperationId[brandId] ?? '',
        ticketId: ticketId[brandId] ?? '',
        departmentId: departmentId[brandId] ?? '',
        before: { priority: 'normal' },
        after: { priority: 'high' },
      }),
  },
  {
    name: 'attachments',
    // The third child of a ticket, and refused the same way for the same
    // reason: the shared trigger finds no parent, so there is no department to
    // denormalise (M1-10).
    refusal: /not visible in this transaction/i,
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(attachments).values({
        brandId,
        ticketId: ticketId[brandId] ?? '',
        departmentId: departmentId[brandId] ?? '',
        uploaderType: 'staff',
        uploaderId: userId,
        // Unique across the install, so each brand's fixture needs its own.
        s3Key: `brands/${brandId}/tickets/seeded/original`,
        originalName: 'seeded.png',
        mime: 'image/png',
        size: 12,
        kind: 'image',
      }),
  },
  {
    name: 'ticket_tags',
    // The fourth child of a ticket, refused by the same trigger and for the
    // same reason: it finds no parent, so there is no department to copy.
    refusal: /not visible in this transaction/i,
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(ticketTags).values({
        brandId,
        ticketId: ticketId[brandId] ?? '',
        tagId: tagId[brandId] ?? '',
        departmentId: departmentId[brandId] ?? '',
      }),
  },
  {
    name: 'contact_merges',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(contactMerges).values({
        brandId,
        survivorId: contactId(brandId),
        mergedId: otherContactId(brandId),
        actorId: userId,
        undoUntil: new Date(Date.now() + 24 * 60 * 60 * 1000),
      }),
  },
  {
    name: 'ticket_participants',
    // The fifth child of a ticket (M1-13), refused by the same trigger.
    refusal: /not visible in this transaction/i,
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(ticketParticipants).values({
        brandId,
        ticketId: ticketId[brandId] ?? '',
        contactId: otherContactId(brandId),
        departmentId: departmentId[brandId] ?? '',
        address: 'finance@example.com',
        source: 'agent',
      }),
  },
  {
    name: 'ticket_time_entries',
    // M1-12's two children of a ticket, refused by the same trigger for the
    // same reason as the four above.
    refusal: /not visible in this transaction/i,
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(ticketTimeEntries).values({
        brandId,
        ticketId: ticketId[brandId] ?? '',
        departmentId: departmentId[brandId] ?? '',
        userId,
        seconds: 1800,
      }),
  },
  {
    name: 'csat_responses',
    refusal: /not visible in this transaction/i,
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(csatResponses).values({
        brandId,
        ticketId: ticketId[brandId] ?? '',
        departmentId: departmentId[brandId] ?? '',
        closedAt: new Date(),
        // Unique across the install, so each brand's fixture needs its own.
        tokenHash: `seeded-${brandId}-${String(nextNumber())}`,
        expiresAt: new Date(Date.now() + 86_400_000),
      }),
  },
  {
    name: 'views',
    // A shared view: the system principal the suite writes under owns nobody's
    // personal views, and the owner rule has its own tests below.
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(views).values({ brandId, name: 'VIP refunds', filters: { priority: ['urgent'] } }),
  },
  {
    name: 'mailboxes',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(mailboxes).values({
        brandId,
        // Unique across the install, so each brand's fixture needs its own.
        address: `support@${brandId}.example`,
        displayName: 'Support',
        departmentId: departmentId[brandId] ?? '',
        method: 'inbound_parse',
      }),
  },
  {
    name: 'inbound_parse_settings',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(inboundParseSettings).values({ brandId, lastRequestOutcome: 'accepted' }),
  },
  {
    name: 'ticket_search_tokens',
    // M1-15 part 2. The `tickets` fixture above already has its words, written
    // by the search triggers; this row is one more, inserted by hand, and a
    // ticket of another brand is refused by the same child trigger as above.
    refusal: /not visible in this transaction/i,
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(ticketSearchTokens).values({
        brandId,
        ticketId: ticketId[brandId] ?? '',
        departmentId: departmentId[brandId] ?? '',
        token: 'fixture',
      }),
  },
  {
    name: 'email_outbound_settings',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(emailOutboundSettings).values({ brandId, acknowledgmentEnabled: true }),
  },
  {
    name: 'email_deliveries',
    // M2-05. A child of a ticket like the four above, refused by the same
    // trigger when the ticket belongs to another brand.
    refusal: /not visible in this transaction/i,
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(emailDeliveries).values({
        brandId,
        ticketId: ticketId[brandId] ?? '',
        departmentId: departmentId[brandId] ?? '',
        kind: 'acknowledgment',
        fromName: 'Support',
        fromAddress: 'support@example.com',
        toAddress: 'customer@example.com',
        locale: 'en',
        messageId: `<fixture.${String(nextNumber())}@example.com>`,
      }),
  },
  // M3-01 and M3-02.
  {
    name: 'business_hours',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(businessHours).values({
        brandId,
        weekly: [[], [{ start: '09:00', end: '17:00' }], [], [], [], [], []],
      }),
  },
  {
    name: 'holidays',
    insert: (tx: DbTransaction, brandId: string) =>
      tx
        .insert(holidays)
        .values({ brandId, name: 'Founding Day', startsOn: '2027-02-22', endsOn: '2027-02-22' }),
  },
  {
    name: 'sla_policies',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(slaPolicies).values({
        brandId,
        name: 'Everything',
        conditions: [],
        targets: {},
        escalation: [],
      }),
  },
  {
    name: 'ticket_sla_clocks',
    refusal: /not visible in this transaction/i,
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(ticketSlaClocks).values({
        brandId,
        ticketId: ticketId[brandId] ?? '',
        departmentId: departmentId[brandId] ?? '',
        kind: 'resolution',
        targetMinutes: 480,
        timeMode: 'business',
        startedAt: new Date(),
        checkpointAt: new Date(),
      }),
  },
  {
    name: 'workflow_rules',
    // M3-03. Brand-scoped configuration, like a tag.
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(workflowRules).values({
        id: ruleId[brandId] ?? '',
        brandId,
        name: 'Refunds to Billing',
        kind: 'event',
        trigger: 'ticket_created',
        conditions: { match: 'all', groups: [] },
        actions: [{ type: 'escalate' }],
        position: 1,
      }),
  },
  {
    name: 'workflow_runs',
    // M3-03's execution log: a child of the ticket, department-scoped, written
    // with the department explicitly rather than by a trigger.
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(workflowRuns).values({
        brandId,
        departmentId: departmentId[brandId] ?? '',
        ruleId: ruleId[brandId] ?? '',
        ruleName: 'Refunds to Billing',
        ticketId: ticketId[brandId] ?? '',
        trigger: 'ticket_created',
        result: 'applied',
        depth: 1,
      }),
  },
  {
    name: 'canned_responses',
    // M3-06. A shared one, for the reason the `views` row above is shared; the
    // owner rule is the same restrictive policy and is tested below.
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(cannedResponses).values({
        brandId,
        kind: 'canned',
        name: 'Shipping fees explained',
        bodies: { en: 'Hi {{contact.first_name}}', ar: '' },
      }),
  },
  {
    name: 'notifications',
    // M3-07. Written by the system principal, as the worker writes them; the
    // owner rule that keeps one person's rows from another has its tests below.
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(notifications).values({
        brandId,
        userId,
        ticketId: ticketId[brandId] ?? '',
        kind: 'assigned',
        sourceEventId: uuidv7(),
        inApp: true,
        email: false,
        push: false,
      }),
  },
  {
    name: 'notification_email_batches',
    // M14-10. Written by the worker for its owner, as `notifications` is.
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(notificationEmailBatches).values({
        brandId,
        userId,
        kind: 'immediate',
        scheduledFor: new Date(),
      }),
  },
  {
    name: 'notification_email_pacing',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(notificationEmailPacing).values({ brandId, userId }),
  },
  {
    name: 'setup_checklist_dismissals',
    // M14-13. One row per person and brand; the owner rule has its tests below.
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(setupChecklistDismissals).values({ brandId, userId }),
  },
  {
    name: 'widget_settings',
    // M4-03. One row per brand, keyed by it.
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(widgetSettings).values({ brandId, allowedOrigins: ['https://shop.example.com'] }),
  },
  {
    name: 'widget_visitors',
    // M4-02. The hash is unique across the install, so each brand's needs its own.
    insert: (tx: DbTransaction, brandId: string) =>
      tx
        .insert(widgetVisitors)
        .values({ id: visitorId[brandId], brandId, secretHash: `fixture-${brandId}` }),
  },
  {
    name: 'widget_email_codes',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(widgetEmailCodes).values({
        brandId,
        ticketId: ticketId[brandId] ?? '',
        visitorId: visitorId[brandId] ?? '',
        codeDigest: 'fixture',
        addressDigest: 'fixture',
        expiresAt: new Date(),
      }),
  },
  // M4-09. Configuration, one row per brand.
  {
    name: 'web_form_settings',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(webFormSettings).values({ brandId, enabled: true }),
  },
  // M5-01, M5-02, M5-09. Help center content: brand-scoped, never
  // department-scoped. Visibility is a read-service filter, not a tenant rule.
  {
    name: 'hc_categories',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(hcCategories).values({
        id: hcCategoryId[brandId] ?? '',
        brandId,
        slug: 'returns',
        names: { en: 'Returns', ar: '' },
      }),
  },
  {
    name: 'hc_sections',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(hcSections).values({
        id: hcSectionId[brandId] ?? '',
        brandId,
        categoryId: hcCategoryId[brandId] ?? '',
        slug: 'refunds',
        names: { en: 'Refunds', ar: '' },
      }),
  },
  {
    name: 'hc_articles',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(hcArticles).values({
        id: hcArticleId[brandId] ?? '',
        brandId,
        sectionId: hcSectionId[brandId] ?? '',
        slug: 'refund-timelines',
      }),
  },
  {
    name: 'hc_article_versions',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(hcArticleVersions).values({
        id: hcVersionId[brandId] ?? '',
        brandId,
        articleId: hcArticleId[brandId] ?? '',
        locale: 'en',
        title: 'Refund timelines',
      }),
  },
  {
    name: 'hc_settings',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(hcSettings).values({ brandId, access: 'public' }),
  },
  {
    name: 'hc_media',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(hcMedia).values({
        id: hcMediaId[brandId] ?? '',
        brandId,
        s3Key: `hc/${brandId}/${uuidv7()}/original`,
        originalName: 'screenshot.png',
        mime: 'image/png',
        size: 1024,
      }),
  },
  {
    name: 'hc_import_assets',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(hcImportAssets).values({
        brandId,
        source: 'file',
        sourceAccountKey: 'a'.repeat(64),
        parentExternalId: 'original-article',
        assetExternalId: 'original-file',
        locale: 'en',
        usage: 'download',
        payloadHash: 'b'.repeat(64),
        contentHash: 'c'.repeat(64),
        mediaId: hcMediaId[brandId] ?? '',
        articleId: hcArticleId[brandId] ?? '',
      }),
  },
  // M5-05, M5-08. Search and feedback: brand-scoped like the content.
  {
    name: 'hc_search_documents',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(hcSearchDocuments).values({
        versionId: hcVersionId[brandId] ?? '',
        brandId,
        articleId: hcArticleId[brandId] ?? '',
        locale: 'en',
        title: 'Refund timelines',
        sourceChangedAt: new Date(),
      }),
  },
  {
    name: 'hc_search_log',
    insert: (tx: DbTransaction, brandId: string) =>
      tx
        .insert(hcSearchLog)
        .values({ brandId, query: 'refund', locale: 'en', source: 'widget', hits: 1 }),
  },
  {
    name: 'hc_article_views',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(hcArticleViews).values({
        brandId,
        articleId: hcArticleId[brandId] ?? '',
        visitorHash: `visitor-${nextNumber()}`,
        day: '2026-09-27',
        locale: 'en',
      }),
  },
  {
    name: 'hc_article_feedback',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(hcArticleFeedback).values({
        brandId,
        articleId: hcArticleId[brandId] ?? '',
        versionId: hcVersionId[brandId] ?? '',
        locale: 'en',
        visitorHash: `visitor-${nextNumber()}`,
        helpful: true,
      }),
  },
  // M7-01, M7-08. AI configuration, the call log and budget alerts: brand-scoped.
  {
    name: 'ai_settings',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(aiSettings).values({ brandId, systemPrompt: 'Answer briefly.' }),
  },
  {
    name: 'ai_calls',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(aiCalls).values({
        brandId,
        ticketId: ticketId[brandId] ?? '',
        feature: 'assist.suggest_reply',
        provider: 'openai',
        model: 'gpt-4o-mini',
        status: 'ok',
        prompt: { messages: [{ role: 'user', text: 'Where is my refund?' }] },
        response: 'Refunds take five days.',
      }),
  },
  {
    name: 'ai_budget_alerts',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(aiBudgetAlerts).values({
        brandId,
        period: 'day',
        periodStart: '2026-10-05',
        level: 'warning',
        spentUsd: 8,
        limitUsd: 10,
      }),
  },
  // M7-02. Knowledge: brand-scoped; visibility is a retrieval filter, not a tenant rule.
  {
    name: 'knowledge_sources',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(knowledgeSources).values({
        id: knowledgeSourceId[brandId] ?? '',
        brandId,
        kind: 'file',
        name: 'Returns policy.pdf',
      }),
  },
  {
    name: 'knowledge_documents',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(knowledgeDocuments).values({
        id: knowledgeDocumentId[brandId] ?? '',
        brandId,
        sourceId: knowledgeSourceId[brandId] ?? '',
        externalId: 'returns-policy.pdf',
        contentHash: 'sha256-fixture',
      }),
  },
  {
    name: 'knowledge_chunks',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(knowledgeChunks).values({
        brandId,
        sourceId: knowledgeSourceId[brandId] ?? '',
        documentId: knowledgeDocumentId[brandId] ?? '',
        ordinal: 0,
        locale: 'en',
        visibility: 'internal',
        content: 'Refunds are issued within five working days.',
        contentHash: 'sha256-fixture-chunk',
      }),
  },
  // M7-03. A source's sync log, under the brand's source.
  {
    name: 'knowledge_sync_log',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(knowledgeSyncLog).values({
        brandId,
        sourceId: knowledgeSourceId[brandId] ?? '',
        runId: knowledgeSourceId[brandId] ?? '',
        level: 'info',
        code: 'sync.started',
      }),
  },
  // M7-05, M7-07. Children of a ticket, refused by the shared trigger when the
  // ticket is not visible, like the thread they quote.
  {
    name: 'article_proposals',
    refusal: /not visible in this transaction/i,
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(articleProposals).values({
        brandId,
        ticketId: ticketId[brandId] ?? '',
        departmentId: departmentId[brandId] ?? '',
        locale: 'en',
        title: 'Customs on parcels to Germany',
        bodyMarkdown: 'Parcels under 150 euros pay no duty.',
      }),
  },
  {
    name: 'ticket_field_suggestions',
    refusal: /not visible in this transaction/i,
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(ticketFieldSuggestions).values({
        brandId,
        ticketId: ticketId[brandId] ?? '',
        departmentId: departmentId[brandId] ?? '',
        priority: 'high',
        source: 'assist',
      }),
  },
  // M8-01, M8-02, M8-03. The key hash is unique across the install, so each
  // brand's needs its own; the children point at their brand's parent rows.
  {
    name: 'api_keys',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(apiKeys).values({
        id: apiKeyId[brandId] ?? '',
        brandId,
        name: 'CRM sync',
        prefix: 'hd_live_abcd',
        keyHash: `fixture-${brandId}-${nextNumber()}`,
        scopes: ['tickets:read'],
      }),
  },
  {
    name: 'api_idempotency_keys',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(apiIdempotencyKeys).values({
        brandId,
        apiKeyId: apiKeyId[brandId] ?? '',
        key: `request-${nextNumber()}`,
        requestHash: 'hash',
      }),
  },
  {
    name: 'webhooks',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(webhooks).values({
        id: webhookId[brandId] ?? '',
        brandId,
        url: 'https://hooks.example.com/helpdock',
        events: ['ticket.created'],
        secret: 'v1.fixture.not-a-real-envelope',
      }),
  },
  {
    name: 'external_connections',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(externalConnections).values({
        brandId,
        kind: 'custom',
        name: 'Booking system',
        baseUrl: 'https://api.example.com/helpdock',
        secretEncrypted: 'v1.fixture.not-a-real-envelope',
        status: 'connected',
      }),
  },
  {
    name: 'webhook_deliveries',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(webhookDeliveries).values({
        brandId,
        webhookId: webhookId[brandId] ?? '',
        eventId: uuidv7(),
        event: 'ticket.created',
        payload: {},
      }),
  },
  // M6-01, M6-02.
  {
    name: 'telegram_bots',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(telegramBots).values({
        id: telegramBotId[brandId] ?? '',
        brandId,
        // Unique across the install, so each brand's fixture needs its own.
        telegramId: nextNumber(),
        username: 'acme_support_bot',
        displayName: 'Acme Support',
        departmentId: departmentId[brandId] ?? '',
        token: 'v1.sealed.token',
        tokenUpdatedAt: new Date(),
        webhookSecret: 'v1.sealed.secret',
      }),
  },
  {
    name: 'telegram_chats',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(telegramChats).values({
        brandId,
        botId: telegramBotId[brandId] ?? '',
        chatId: String(nextNumber()),
        contactId: contactId(brandId),
        ticketId: ticketId[brandId] ?? '',
      }),
  },
  {
    name: 'telegram_deliveries',
    // A child of a ticket, refused by the same trigger as `email_deliveries`.
    refusal: /not visible in this transaction/i,
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(telegramDeliveries).values({
        brandId,
        ticketId: ticketId[brandId] ?? '',
        departmentId: departmentId[brandId] ?? '',
        ticketMessageId: messageId[brandId] ?? '',
        botId: telegramBotId[brandId] ?? '',
        chatId: '42',
      }),
  },
  // M10-01.
  {
    name: 'meta_accounts',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(metaAccounts).values({
        id: metaAccountId[brandId] ?? '',
        brandId,
        platform: 'whatsapp',
        departmentId: departmentId[brandId] ?? '',
        // Unique across the install with the platform, so each brand needs its own.
        externalId: String(nextNumber()),
        displayName: 'Acme Support',
        accessToken: 'v1.sealed.token',
        tokenKind: 'system_user',
        tokenUpdatedAt: new Date(),
      }),
  },
  {
    name: 'meta_conversations',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(metaConversations).values({
        id: metaConversationId[brandId] ?? '',
        brandId,
        accountId: metaAccountId[brandId] ?? '',
        customerId: `US.${String(nextNumber())}`,
        contactId: contactId(brandId),
        ticketId: ticketId[brandId] ?? '',
      }),
  },
  {
    name: 'meta_deliveries',
    // A child of a ticket, refused by the same trigger as `telegram_deliveries`.
    refusal: /not visible in this transaction/i,
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(metaDeliveries).values({
        brandId,
        ticketId: ticketId[brandId] ?? '',
        departmentId: departmentId[brandId] ?? '',
        ticketMessageId: messageId[brandId] ?? '',
        accountId: metaAccountId[brandId] ?? '',
        conversationId: metaConversationId[brandId] ?? '',
        customerId: 'US.1',
      }),
  },
  {
    name: 'report_daily',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(reportDaily).values({
        brandId,
        day: '2026-10-01',
        departmentId: departmentId[brandId] ?? '',
        channel: 'email',
        priority: 'medium',
        assigneeId: userId,
        created: 1,
      }),
  },
  {
    name: 'report_agent_daily',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(reportAgentDaily).values({
        brandId,
        day: '2026-10-01',
        departmentId: departmentId[brandId] ?? '',
        channel: 'email',
        agentId: userId,
        replies: 1,
      }),
  },
  {
    name: 'report_search_daily',
    insert: (tx: DbTransaction, brandId: string) =>
      tx
        .insert(reportSearchDaily)
        .values({ brandId, day: '2026-10-01', locale: 'en', query: 'refund', searches: 1 }),
  },
  {
    name: 'report_help_center_daily',
    insert: (tx: DbTransaction, brandId: string) =>
      tx.insert(reportHelpCenterDaily).values({ brandId, day: '2026-10-01', articleViews: 1 }),
  },
] as const;

const brandIdsIn = async (tx: DbTransaction, table: string): Promise<string[]> => {
  const rows = await tx.execute<{ brand_id: string }>(
    sql`SELECT brand_id::text AS brand_id FROM ${sql.identifier(table)}`,
  );
  return [...rows].map((row) => row.brand_id);
};

describe.skipIf(!hasDocker)('row-level security', () => {
  let container: StartedPostgreSqlContainer;
  let app: DbHandle;
  let owner: DbHandle;
  let db: Db;

  beforeAll(async () => {
    container = await new PostgreSqlContainer(POSTGRES_IMAGE).start();
    await runMigrations({
      migrationUrl: container.getConnectionUri(),
      appRolePassword: APP_ROLE_PASSWORD,
      log: () => {},
    });

    const { host, port, database } = {
      host: container.getHost(),
      port: container.getPort(),
      database: container.getDatabase(),
    };
    app = createDb({
      url: `postgres://${APP_ROLE_NAME}:${APP_ROLE_PASSWORD}@${host}:${port}/${database}`,
    });
    owner = createDb({ url: container.getConnectionUri() });
    db = app.db;

    // `users` and `brands` are global tables, so they are seeded without a
    // tenant context; everything else is written by the brand that owns it.
    await db.insert(users).values({ id: userId, email: 'agent@example.com', name: 'Agent' });
    await db.insert(brands).values([
      { id: brandA, name: 'Acme', prefix: 'ACME' },
      { id: brandB, name: 'Globex', prefix: 'GLOBEX' },
    ]);

    for (const brandId of [brandA, brandB]) {
      await withSystem(db, brandId, async (tx) => {
        for (const fixture of fixtures) {
          await fixture.insert(tx, brandId);
        }
      });
    }
  });

  afterAll(async () => {
    await app?.close();
    await owner?.close();
    await container?.stop();
  });

  it('covers every tenant table', () => {
    expect(fixtures.map((fixture) => fixture.name).sort()).toEqual(
      TENANT_TABLES.map((table) => table.name).sort(),
    );
  });

  it.each(['media', 'article'] as const)(
    'refuses an importing article asset bound to another brand through its %s parent',
    async (parent) => {
      const [local] = await owner.db
        .select()
        .from(hcImportAssets)
        .where(eq(hcImportAssets.brandId, brandA));
      const [foreign] = await owner.db
        .select()
        .from(hcImportAssets)
        .where(eq(hcImportAssets.brandId, brandB));
      if (!local || !foreign) throw new Error('Missing article-asset isolation fixtures');
      const rejection = await withSystem(db, brandA, (tx) =>
        tx.insert(hcImportAssets).values({
          brandId: brandA,
          source: 'file',
          sourceAccountKey: 'a'.repeat(64),
          parentExternalId: 'new-source-article',
          assetExternalId: uuidv7(),
          locale: 'en',
          usage: 'download',
          payloadHash: 'b'.repeat(64),
          contentHash: 'c'.repeat(64),
          mediaId: parent === 'media' ? foreign.mediaId : local.mediaId,
          articleId: parent === 'article' ? foreign.articleId : local.articleId,
        }),
      ).then(
        () => undefined,
        (error: unknown) => error as { cause?: { message?: string } },
      );
      expect(rejection?.cause?.message).toContain(`hc_import_assets_${parent}_brand_fk`);
    },
  );

  describe.each(fixtures)('$name', ({ name, insert, ...fixture }) => {
    const refusal = 'refusal' in fixture ? fixture.refusal : /row-level security/i;
    it('shows brand A only its own rows', async () => {
      const visible = await withSystem(db, brandA, (tx) => brandIdsIn(tx, name));

      expect(new Set(visible)).toEqual(new Set([brandA]));
      expect(visible.length).toBeGreaterThan(0);
    });

    it('hides brand B behind an IN subquery', async () => {
      const visible = await withSystem(db, brandA, async (tx) => {
        const rows = await tx.execute<{ brand_id: string }>(
          sql`SELECT brand_id::text AS brand_id FROM ${sql.identifier(name)}
              WHERE brand_id IN (SELECT id FROM brands)`,
        );
        return [...rows].map((row) => row.brand_id);
      });

      expect(new Set(visible)).toEqual(new Set([brandA]));
    });

    it('hides brand B behind a join', async () => {
      const visible = await withSystem(db, brandA, async (tx) => {
        const rows = await tx.execute<{ brand_id: string }>(
          sql`SELECT t.brand_id::text AS brand_id FROM ${sql.identifier(name)} t
              JOIN brands b ON b.id = t.brand_id`,
        );
        return [...rows].map((row) => row.brand_id);
      });

      expect(new Set(visible)).toEqual(new Set([brandA]));
    });

    it('refuses to insert a row for brand B', async () => {
      const rejection = await withSystem(db, brandA, (tx) => insert(tx, brandB)).then(
        () => undefined,
        (error: unknown) => error as { cause?: { message?: string } },
      );

      expect(rejection?.cause?.message).toMatch(refusal);
    });

    it('updates none of brand B rows', async () => {
      const updated = await withSystem(db, brandA, async (tx) => {
        const result = await tx.execute(
          sql`UPDATE ${sql.identifier(name)} SET brand_id = brand_id WHERE brand_id = ${brandB}::uuid`,
        );
        return result.count;
      });

      expect(updated).toBe(0);
    });

    it('refuses to move its own row into brand B', async () => {
      const rejection = await withSystem(db, brandA, (tx) =>
        tx.execute(
          sql`UPDATE ${sql.identifier(name)} SET brand_id = ${brandB}::uuid WHERE brand_id = ${brandA}::uuid`,
        ),
      ).then(
        () => undefined,
        (error: unknown) => error as { cause?: { message?: string } },
      );

      // WITH CHECK is what catches this; USING alone would let the row walk out.
      expect(rejection?.cause?.message).toMatch(/row-level security/i);
    });

    it('deletes none of brand B rows', async () => {
      const deleted = await withSystem(db, brandA, async (tx) => {
        const result = await tx.execute(
          sql`DELETE FROM ${sql.identifier(name)} WHERE brand_id = ${brandB}::uuid`,
        );
        return result.count;
      });

      expect(deleted).toBe(0);
      // And brand B still has its row.
      const survivors = await withSystem(db, brandB, (tx) => brandIdsIn(tx, name));
      expect(new Set(survivors)).toEqual(new Set([brandB]));
    });

    it('shows nothing at all without a tenant context', async () => {
      const visible = await db.transaction((tx) => brandIdsIn(tx, name));

      expect(visible).toEqual([]);
    });

    // M21-01. A portal customer's transaction names its brand, so the brand
    // policies above would let it read every table of that brand. The
    // restrictive customer policies are what stops that, on every table.
    describe('for a portal customer', () => {
      const customerOf = (brandId: string) => ({
        brandId,
        contactId: contactId(brandId),
        accountId: accountId(brandId),
        sees: 'account' as const,
        departmentIds: 'all' as const,
      });
      // Their own sessions are the one thing a customer reads of the fixtures.
      const readable = name === 'customer_sessions' ? 1 : 0;

      it('reads none of it, bar what its own policy names', async () => {
        const rows = await withCustomer(db, customerOf(brandA), (tx) => brandIdsIn(tx, name));
        const asSystem = await withSystem(db, brandA, (tx) => brandIdsIn(tx, name));

        expect(asSystem.length).toBeGreaterThan(0);
        expect(rows).toHaveLength(readable);
      });

      it('reads nothing of brand B, even naming brand B', async () => {
        const rows = await withCustomer(
          db,
          customerOf(brandA),
          async (tx) =>
            [
              ...(await tx.execute<{ brand_id: string }>(
                sql`SELECT brand_id::text AS brand_id FROM ${sql.identifier(name)}
                  WHERE brand_id = ${brandB}::uuid`,
              )),
            ].length,
        );

        expect(rows).toBe(0);
      });

      it('writes none of it', async () => {
        const [rejection, updated, deleted] = await withCustomer(
          db,
          customerOf(brandA),
          async (tx) => {
            const refused = await tx
              .transaction((inner) => insert(inner, brandA))
              .then(
                () => undefined,
                (error: unknown) => error as { cause?: { message?: string } },
              );
            const update = await tx.execute(
              sql`UPDATE ${sql.identifier(name)} SET brand_id = brand_id WHERE brand_id = ${brandA}::uuid`,
            );
            const remove = await tx.execute(
              sql`DELETE FROM ${sql.identifier(name)} WHERE brand_id = ${brandA}::uuid`,
            );
            return [refused, update.count, remove.count] as const;
          },
        );

        expect(rejection?.cause?.message).toMatch(refusal);
        expect([updated, deleted]).toEqual([0, 0]);
        // Nothing the customer attempted took effect.
        const after = await withSystem(db, brandA, (tx) => brandIdsIn(tx, name));
        expect(after.length).toBeGreaterThan(0);
      });
    });

    it('has row security enabled and forced, so an owner is bound by it too', async () => {
      // A superuser bypasses policies whatever the table says, which is why the
      // container's own role cannot demonstrate this and why the boot check in
      // `assertRuntimeRoleIsSafe` refuses to serve as one.
      const [flags] = await owner.db.execute<{ enabled: boolean; forced: boolean }>(
        sql`SELECT relrowsecurity AS enabled, relforcerowsecurity AS forced
            FROM pg_class WHERE oid = ${name}::regclass`,
      );

      expect(flags).toEqual({ enabled: true, forced: true });
    });

    it('has one policy per command', async () => {
      const rows = await owner.db.execute<{ cmd: string }>(
        sql`SELECT cmd FROM pg_policies
            WHERE tablename = ${name} AND permissive = 'PERMISSIVE' ORDER BY cmd`,
      );

      expect([...rows].map((row) => row.cmd)).toEqual(['DELETE', 'INSERT', 'SELECT', 'UPDATE']);
    });
  });

  it('keeps a staff principal inside the brands it was given', async () => {
    const context = {
      brandIds: [brandA],
      departmentIds: 'all',
      principalType: 'staff',
      principalId: userId,
    } as const;

    const visible = await withTenant(db, context, (tx) => brandIdsIn(tx, 'user_brand_roles'));

    expect(visible).toEqual([brandA]);
  });

  it('lets a principal with both brands see both', async () => {
    const visible = await withTenant(
      db,
      {
        brandIds: [brandA, brandB],
        departmentIds: 'all',
        principalType: 'staff',
        principalId: userId,
      },
      (tx) => brandIdsIn(tx, 'outbox'),
    );

    expect(visible.sort()).toEqual([brandA, brandB].sort());
  });

  it('forgets the context when the transaction ends', async () => {
    await withSystem(db, brandA, (tx) => brandIdsIn(tx, 'outbox'));

    const [setting] = await db.execute<{ value: string }>(
      sql`SELECT current_setting('app.brand_ids', true) AS value`,
    );

    expect(setting?.value ?? '').toBe('');
  });

  it('does not let the contact merge function reach another brand', async () => {
    // `helpdock_contact_reassign_tickets` lifts the department predicate for
    // one call (M1-13) and must leave the brand predicate standing: named
    // from brand A's transaction, brand B's ticket does not move.
    await withSystem(db, brandB, (tx) =>
      tx
        .update(tickets)
        .set({ contactId: contactId(brandB) })
        .where(eq(tickets.id, ticketId[brandB] ?? '')),
    );

    const moved = await withSystem(db, brandA, async (tx) => {
      const [row] = await tx.execute<{ moved: string[] }>(
        sql`SELECT helpdock_contact_reassign_tickets(
              ${brandB}::uuid, ${contactId(brandB)}::uuid, ${otherContactId(brandB)}::uuid
            ) AS moved`,
      );
      return row?.moved ?? [];
    });

    expect(moved).toEqual([]);
  });

  describe('a personal view (M1-05)', () => {
    const colleagueId = uuidv7();
    const personal = uuidv7();
    const as = (principalId: string) =>
      ({
        brandIds: [brandA],
        departmentIds: 'all',
        principalType: 'staff',
        principalId,
      }) as const;
    const idsIn = async (tx: DbTransaction): Promise<string[]> => {
      const rows = await tx.select({ id: views.id }).from(views);
      return rows.map((row) => row.id);
    };

    beforeAll(async () => {
      await db
        .insert(users)
        .values({ id: colleagueId, email: 'colleague@example.com', name: 'Colleague' });
      await withTenant(db, as(userId), (tx) =>
        tx.insert(views).values({ id: personal, brandId: brandA, ownerId: userId, name: 'Mine' }),
      );
    });

    it('is visible to its owner', async () => {
      expect(await withTenant(db, as(userId), idsIn)).toContain(personal);
    });

    it('is invisible to a colleague with the whole brand, an Admin included', async () => {
      expect(await withTenant(db, as(colleagueId), idsIn)).not.toContain(personal);
      expect(await withSystem(db, brandA, idsIn)).not.toContain(personal);
    });

    it('cannot be renamed or deleted by a colleague', async () => {
      const [updated, deleted] = await withTenant(db, as(colleagueId), async (tx) => [
        (await tx.execute(sql`UPDATE views SET name = 'Taken' WHERE id = ${personal}::uuid`)).count,
        (await tx.execute(sql`DELETE FROM views WHERE id = ${personal}::uuid`)).count,
      ]);

      expect([updated, deleted]).toEqual([0, 0]);
    });

    it('cannot be written for somebody else', async () => {
      const rejection = await withTenant(db, as(colleagueId), (tx) =>
        tx.insert(views).values({ brandId: brandA, ownerId: userId, name: 'Planted' }),
      ).then(
        () => undefined,
        (error: unknown) => error as { cause?: { message?: string } },
      );

      expect(rejection?.cause?.message).toMatch(/row-level security/i);
    });

    it('cannot be taken over by moving it to another owner', async () => {
      const rejection = await withTenant(db, as(userId), (tx) =>
        tx.execute(
          sql`UPDATE views SET owner_id = ${colleagueId}::uuid WHERE id = ${personal}::uuid`,
        ),
      ).then(
        () => undefined,
        (error: unknown) => error as { cause?: { message?: string } },
      );

      expect(rejection?.cause?.message).toMatch(/row-level security/i);
    });

    it('is narrowed by a restrictive policy, not widened by a permissive one', async () => {
      const rows = await owner.db.execute<{ permissive: string }>(
        sql`SELECT permissive FROM pg_policies WHERE policyname = 'views_owner_only'`,
      );

      expect([...rows].map((row) => row.permissive)).toEqual(['RESTRICTIVE']);
    });
  });

  describe('a personal canned response (M3-06)', () => {
    const colleagueId = uuidv7();
    const personal = uuidv7();
    const as = (principalId: string) =>
      ({
        brandIds: [brandA],
        departmentIds: 'all',
        principalType: 'staff',
        principalId,
      }) as const;
    const idsIn = async (tx: DbTransaction): Promise<string[]> => {
      const rows = await tx.select({ id: cannedResponses.id }).from(cannedResponses);
      return rows.map((row) => row.id);
    };

    beforeAll(async () => {
      await db
        .insert(users)
        .values({ id: colleagueId, email: 'colleague-canned@example.com', name: 'Colleague' });
      await withTenant(db, as(userId), (tx) =>
        tx.insert(cannedResponses).values({
          id: personal,
          brandId: brandA,
          ownerId: userId,
          kind: 'canned',
          name: 'My follow-up line',
          bodies: { en: 'Talk soon', ar: '' },
        }),
      );
    });

    it('is visible to its owner and to nobody else, an Admin or a worker included', async () => {
      expect(await withTenant(db, as(userId), idsIn)).toContain(personal);
      expect(await withTenant(db, as(colleagueId), idsIn)).not.toContain(personal);
      expect(await withSystem(db, brandA, idsIn)).not.toContain(personal);
    });

    it('cannot be written for somebody else', async () => {
      const rejection = await withTenant(db, as(colleagueId), (tx) =>
        tx.insert(cannedResponses).values({
          brandId: brandA,
          ownerId: userId,
          kind: 'canned',
          name: 'Planted',
          bodies: { en: 'x', ar: '' },
        }),
      ).then(
        () => undefined,
        (error: unknown) => error as { cause?: { message?: string } },
      );

      expect(rejection?.cause?.message).toMatch(/row-level security/i);
    });
  });

  describe('the audit trail of a request (M3-08)', () => {
    const readBack = (request?: {
      requestId: string;
      ip: string | null;
      userAgent: string | null;
    }) =>
      withTenant(
        db,
        {
          brandIds: [brandA],
          departmentIds: 'all',
          principalType: 'staff',
          principalId: userId,
          request,
        },
        async (tx) => {
          const [row] = await tx
            .insert(auditLog)
            .values({
              brandId: brandA,
              actorType: 'staff',
              actorId: userId,
              action: 'probe.audit_context',
              targetType: 'probe',
            })
            .returning({
              ip: auditLog.ip,
              requestId: auditLog.requestId,
              userAgent: auditLog.userAgent,
            });
          return row;
        },
      );

    it('fills where it came from without the writer passing anything', async () => {
      expect(
        await readBack({ requestId: 'req-42', ip: '10.0.4.17', userAgent: 'Firefox/130' }),
      ).toEqual({ ip: '10.0.4.17', requestId: 'req-42', userAgent: 'Firefox/130' });
    });

    it('leaves all three null for a transaction that serves no request', async () => {
      expect(await readBack()).toEqual({ ip: null, requestId: null, userAgent: null });
    });
  });

  describe("a person's notifications (M3-07)", () => {
    const readerId = uuidv7();
    const mine = uuidv7();
    const as = (principalId: string) =>
      ({
        brandIds: [brandA],
        departmentIds: 'all',
        principalType: 'staff',
        principalId,
      }) as const;
    const idsIn = async (tx: DbTransaction): Promise<string[]> => {
      const rows = await tx.select({ id: notifications.id }).from(notifications);
      return rows.map((row) => row.id);
    };

    beforeAll(async () => {
      await db.insert(users).values({ id: readerId, email: 'reader@example.com', name: 'Reader' });
      // The worker writes a row for somebody else: allowed for `system` alone.
      await withSystem(db, brandA, (tx) =>
        tx.insert(notifications).values({
          id: mine,
          brandId: brandA,
          userId: readerId,
          ticketId: ticketId[brandA] ?? '',
          kind: 'mentioned',
          sourceEventId: uuidv7(),
          inApp: true,
          email: false,
          push: false,
        }),
      );
    });

    it('is visible to its recipient and to the worker', async () => {
      expect(await withTenant(db, as(readerId), idsIn)).toContain(mine);
      expect(await withSystem(db, brandA, idsIn)).toContain(mine);
    });

    it('is invisible to anyone else in the brand, an Admin included', async () => {
      expect(await withTenant(db, as(userId), idsIn)).not.toContain(mine);
    });

    it('cannot be marked read or deleted by somebody else', async () => {
      const [updated, deleted] = await withTenant(db, as(userId), async (tx) => [
        (await tx.execute(sql`UPDATE notifications SET read_at = now() WHERE id = ${mine}::uuid`))
          .count,
        (await tx.execute(sql`DELETE FROM notifications WHERE id = ${mine}::uuid`)).count,
      ]);

      expect([updated, deleted]).toEqual([0, 0]);
    });

    it('cannot be written for somebody else by a member of staff', async () => {
      const rejection = await withTenant(db, as(userId), (tx) =>
        tx.insert(notifications).values({
          brandId: brandA,
          userId: readerId,
          ticketId: ticketId[brandA] ?? '',
          kind: 'mentioned',
          sourceEventId: uuidv7(),
          inApp: true,
          email: false,
          push: false,
        }),
      ).then(
        () => undefined,
        (error: unknown) => error as { cause?: { message?: string } },
      );

      expect(rejection?.cause?.message).toMatch(/row-level security/i);
    });
  });

  describe("a person's email batches and pacing (M14-10)", () => {
    const ownerId = uuidv7();
    const as = (principalId: string) =>
      ({
        brandIds: [brandA],
        departmentIds: 'all',
        principalType: 'staff',
        principalId,
      }) as const;
    const batchOwners = async (tx: DbTransaction): Promise<string[]> =>
      (
        await tx.select({ userId: notificationEmailBatches.userId }).from(notificationEmailBatches)
      ).map((row) => row.userId);
    const pacingOwners = async (tx: DbTransaction): Promise<string[]> =>
      (
        await tx.select({ userId: notificationEmailPacing.userId }).from(notificationEmailPacing)
      ).map((row) => row.userId);

    beforeAll(async () => {
      await db.insert(users).values({ id: ownerId, email: 'paced@example.com', name: 'Paced' });
      await withSystem(db, brandA, async (tx) => {
        await tx.insert(notificationEmailBatches).values({
          brandId: brandA,
          userId: ownerId,
          kind: 'daily',
          scheduledFor: new Date(),
        });
        await tx.insert(notificationEmailPacing).values({ brandId: brandA, userId: ownerId });
      });
    });

    it('is its owner’s and the worker’s alone, an Admin of the brand included', async () => {
      expect(await withTenant(db, as(ownerId), batchOwners)).toEqual([ownerId]);
      expect(await withTenant(db, as(ownerId), pacingOwners)).toEqual([ownerId]);
      expect(await withSystem(db, brandA, batchOwners)).toContain(ownerId);
      expect(await withTenant(db, as(userId), batchOwners)).not.toContain(ownerId);
      expect(await withTenant(db, as(userId), pacingOwners)).not.toContain(ownerId);
    });

    it('cannot be written for somebody else by a member of staff', async () => {
      const rejection = await withTenant(db, as(userId), (tx) =>
        tx.insert(notificationEmailPacing).values({ brandId: brandA, userId: ownerId }),
      ).then(
        () => undefined,
        (error: unknown) => error as { cause?: { message?: string } },
      );

      expect(rejection?.cause?.message).toMatch(/row-level security/i);
    });
  });

  describe("a person's bulk operations (M14-03)", () => {
    const actorId = uuidv7();
    const as = (principalId: string) =>
      ({
        brandIds: [brandA],
        departmentIds: 'all',
        principalType: 'staff',
        principalId,
      }) as const;
    const actors = async (tx: DbTransaction): Promise<(string | null)[]> =>
      (await tx.select({ actorId: ticketBulkOperations.actorId }).from(ticketBulkOperations)).map(
        (row) => row.actorId,
      );

    beforeAll(async () => {
      await db.insert(users).values({ id: actorId, email: 'bulk@example.com', name: 'Bulk' });
      await withTenant(db, as(actorId), (tx) =>
        tx.insert(ticketBulkOperations).values({
          brandId: brandA,
          actorId,
          changes: { priority: 'urgent' },
          ticketCount: 2,
          undoUntil: new Date(Date.now() + 60_000),
        }),
      );
    });

    it('is its actor’s alone, an Admin of the brand included', async () => {
      expect(await withTenant(db, as(actorId), actors)).toEqual([actorId]);
      expect(await withTenant(db, as(userId), actors)).not.toContain(actorId);
    });

    it('cannot be written in somebody else’s name by a member of staff', async () => {
      const rejection = await withTenant(db, as(userId), (tx) =>
        tx.insert(ticketBulkOperations).values({
          brandId: brandA,
          actorId,
          changes: {},
          ticketCount: 1,
          undoUntil: new Date(),
        }),
      ).then(
        () => undefined,
        (error: unknown) => error as { cause?: { message?: string } },
      );

      expect(rejection?.cause?.message).toMatch(/row-level security/i);
    });
  });

  describe('who hid the setup checklist (M14-13)', () => {
    const hiderId = uuidv7();
    const as = (principalId: string) =>
      ({
        brandIds: [brandA],
        departmentIds: 'all',
        principalType: 'staff',
        principalId,
      }) as const;
    const hiders = async (tx: DbTransaction): Promise<string[]> =>
      (
        await tx.select({ userId: setupChecklistDismissals.userId }).from(setupChecklistDismissals)
      ).map((row) => row.userId);

    beforeAll(async () => {
      await db.insert(users).values({ id: hiderId, email: 'hider@example.com', name: 'Hider' });
      await withTenant(db, as(hiderId), (tx) =>
        tx.insert(setupChecklistDismissals).values({ brandId: brandA, userId: hiderId }),
      );
    });

    it('is its owner’s alone, an Admin of the brand included', async () => {
      expect(await withTenant(db, as(hiderId), hiders)).toEqual([hiderId]);
      expect(await withTenant(db, as(userId), hiders)).not.toContain(hiderId);
    });

    it('cannot be written for somebody else by a member of staff', async () => {
      const rejection = await withTenant(db, as(userId), (tx) =>
        tx.insert(setupChecklistDismissals).values({ brandId: brandA, userId: hiderId }),
      ).then(
        () => undefined,
        (error: unknown) => error as { cause?: { message?: string } },
      );

      expect(rejection?.cause?.message).toMatch(/row-level security/i);
    });
  });

  it('does not let the runtime role turn row security off', async () => {
    const rejection = await db
      .transaction(async (tx) => {
        await tx.execute(sql`SET LOCAL row_security = off`);
        return brandIdsIn(tx, 'outbox');
      })
      .then(
        () => undefined,
        (error: unknown) => error as { cause?: { message?: string } },
      );

    expect(rejection?.cause?.message).toMatch(/row-level security/i);
  });

  /**
   * M10-01. `meta_deliveries` is the one Meta table scoped to a department
   * (DOMAIN-RULES §1.3), so it gets the half of §1.6 the loop above cannot
   * show: same brand, other department.
   */
  describe('a Meta delivery and its ticket’s department (M10-01)', () => {
    const billing = uuidv7();
    const secondMessage = uuidv7();
    const secondDelivery = uuidv7();
    const asStaffIn = (departmentIds: string[]) =>
      ({
        brandIds: [brandA],
        departmentIds,
        principalType: 'staff',
        principalId: userId,
      }) as const;
    const deliveries = async (tx: DbTransaction): Promise<Record<string, string>> => {
      const rows = await tx
        .select({ id: metaDeliveries.id, departmentId: metaDeliveries.departmentId })
        .from(metaDeliveries);
      return Object.fromEntries(rows.map((row) => [row.id, row.departmentId]));
    };

    beforeAll(async () => {
      await withSystem(db, brandA, async (tx) => {
        await tx.insert(departments).values({ id: billing, brandId: brandA, name: 'Billing' });
        // A WhatsApp message and its delivery, naming the wrong department on
        // purpose: the trigger must overwrite it with the ticket's own.
        await tx.insert(ticketMessages).values({
          id: secondMessage,
          brandId: brandA,
          ticketId: ticketId[brandA] ?? '',
          departmentId: billing,
          seq: nextNumber(),
          kind: 'public',
          authorType: 'staff',
          bodyHtml: '<p>hello</p>',
          bodyText: 'hello',
          channel: 'whatsapp',
        });
        await tx.insert(metaDeliveries).values({
          id: secondDelivery,
          brandId: brandA,
          ticketId: ticketId[brandA] ?? '',
          departmentId: billing,
          ticketMessageId: secondMessage,
          accountId: metaAccountId[brandA] ?? '',
          conversationId: metaConversationId[brandA] ?? '',
          customerId: 'US.1',
        });
      });
    });

    it('is filed under the ticket’s department, whatever the insert said', async () => {
      const rows = await withSystem(db, brandA, deliveries);

      expect(rows[secondDelivery]).toBe(departmentId[brandA]);
    });

    it('is hidden from a principal who is in another department of the brand', async () => {
      const rows = await withTenant(db, asStaffIn([billing]), deliveries);

      expect(Object.keys(rows)).toEqual([]);
    });

    it('is shown to a principal in the ticket’s department, and to one in all of them', async () => {
      const inTheDepartment = await withTenant(
        db,
        asStaffIn([departmentId[brandA] ?? '']),
        deliveries,
      );
      const inAll = await withTenant(
        db,
        { brandIds: [brandA], departmentIds: 'all', principalType: 'staff', principalId: userId },
        deliveries,
      );

      expect(Object.keys(inTheDepartment)).toContain(secondDelivery);
      expect(Object.keys(inAll)).toContain(secondDelivery);
    });

    it('cannot be updated by a principal in another department', async () => {
      const updated = await withTenant(db, asStaffIn([billing]), async (tx) => {
        const result = await tx.execute(
          sql`UPDATE meta_deliveries SET attempts = attempts + 1 WHERE id = ${secondDelivery}::uuid`,
        );
        return result.count;
      });

      expect(updated).toBe(0);
    });

    it('follows its ticket when the ticket moves to another department', async () => {
      const move = (to: string) =>
        withSystem(db, brandA, (tx) =>
          tx
            .update(tickets)
            .set({ departmentId: to })
            .where(eq(tickets.id, ticketId[brandA] ?? '')),
        );

      await move(billing);
      const moved = await withSystem(db, brandA, deliveries);
      const hiddenFromTheOld = await withTenant(
        db,
        asStaffIn([departmentId[brandA] ?? '']),
        deliveries,
      );
      await move(departmentId[brandA] ?? '');
      const back = await withSystem(db, brandA, deliveries);

      expect(moved[secondDelivery]).toBe(billing);
      expect(Object.keys(hiddenFromTheOld)).not.toContain(secondDelivery);
      expect(back[secondDelivery]).toBe(departmentId[brandA]);
    });
  });

  /**
   * M8-07, last because it empties brand A. Every tenant table holds a row of
   * each brand by now — the fixtures above, plus the personal rows the owner
   * suites added — so a purge that missed a table, or could not delete from
   * one in the order it chose, fails here.
   */
  describe('the brand purge (M8-07)', () => {
    /** Rows per table for a brand, read as the superuser, which row security does not narrow. */
    const rowsOf = async (brandId: string): Promise<Record<string, number>> => {
      const tables = await withSystem(db, brandId, brandOwnedTables);
      const counts: Record<string, number> = {};
      for (const table of tables) {
        const [row] = await owner.db.execute<{ count: number }>(
          sql`SELECT count(*)::int AS count FROM ${sql.identifier(table)} WHERE brand_id = ${brandId}`,
        );
        counts[table] = row?.count ?? 0;
      }
      return counts;
    };

    it('reaches every tenant table, because it reads them from the schema', async () => {
      const purged = await withSystem(db, brandA, brandOwnedTables);

      expect(purged).toEqual(expect.arrayContaining(TENANT_TABLES.map((table) => table.name)));
    });

    it('deletes every row of the brand, its owners’ personal rows included, and nothing of another brand', async () => {
      const before = await rowsOf(brandA);
      const otherBefore = await rowsOf(brandB);
      expect(before.views).toBeGreaterThan(otherBefore.views ?? 0);
      for (const table of TENANT_TABLES) {
        expect(before[table.name], `${table.name} has a row to purge`).toBeGreaterThan(0);
      }

      // A batch of two, so every table with more than one row is drained in several.
      const removed = await purgeBrandRows({
        db,
        brandId: brandA,
        principalId: 'brand.purge.test',
        batchSize: 2,
      });

      const after = await rowsOf(brandA);
      expect(Object.entries(after).filter(([, count]) => count > 0)).toEqual([]);
      // A foreign key's cascade takes some rows before their own table's turn,
      // so the counts are what the purge's own statements removed.
      expect(Object.keys(removed)).toEqual(expect.arrayContaining(Object.keys(before)));
      expect(await rowsOf(brandB)).toEqual(otherBefore);
    });
  });
});
