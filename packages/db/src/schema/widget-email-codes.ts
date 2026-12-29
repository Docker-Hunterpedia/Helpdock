import { index, integer, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { uuidv7 } from '../uuid.js';
import { brands } from './brands.js';
import { contacts } from './contacts.js';
import { tickets } from './tickets.js';
import { widgetVisitors } from './widget-visitors.js';

/**
 * M24-13 (DOMAIN-RULES §22): a one-time code a visitor asked for in one chat,
 * and, once entered, the proof of the address that conversation holds.
 *
 * Neither the code nor the address is stored in clear: `code_digest` and
 * `address_digest` are keyed digests, and **`address_encrypted` is sealed** in
 * the `v1.<keyId>.…` envelope under `APP_MASTER_KEY`, emptied once the row can
 * prove nothing. A row is a live proof while `confirmed_at` is set,
 * `proof_expires_at` is ahead, `ended_at` is empty and both contacts are still
 * what they were. Triggers end it when either contact changes.
 */
export const widgetEmailCodes = pgTable(
  'widget_email_codes',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    brandId: uuid('brand_id')
      .notNull()
      .references(() => brands.id, { onDelete: 'cascade' }),
    ticketId: uuid('ticket_id')
      .notNull()
      .references(() => tickets.id, { onDelete: 'cascade' }),
    visitorId: uuid('visitor_id')
      .notNull()
      .references(() => widgetVisitors.id, { onDelete: 'cascade' }),
    /** The visitor's signed contact when the code was asked for; normally none. */
    visitorContactId: uuid('visitor_contact_id').references(() => contacts.id, {
      onDelete: 'cascade',
    }),
    ticketContactId: uuid('ticket_contact_id').references(() => contacts.id, {
      onDelete: 'cascade',
    }),
    codeDigest: text('code_digest').notNull(),
    addressEncrypted: text('address_encrypted'),
    addressDigest: text('address_digest').notNull(),
    wrongAttempts: integer('wrong_attempts').notNull().default(0),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    confirmedAt: timestamp('confirmed_at', { withTimezone: true }),
    proofExpiresAt: timestamp('proof_expires_at', { withTimezone: true }),
    endedAt: timestamp('ended_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('widget_email_codes_ticket_created_idx').on(table.ticketId, table.createdAt),
    index('widget_email_codes_brand_created_idx').on(table.brandId, table.createdAt),
    index('widget_email_codes_visitor_idx').on(table.visitorId),
    index('widget_email_codes_visitor_contact_idx').on(table.visitorContactId),
    index('widget_email_codes_ticket_contact_idx').on(table.ticketContactId),
  ],
);

export type WidgetEmailCodeRow = typeof widgetEmailCodes.$inferSelect;
