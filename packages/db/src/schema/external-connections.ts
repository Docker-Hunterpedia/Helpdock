import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
import { uuidv7 } from '../uuid.js';
import { brands } from './brands.js';
import { users } from './users.js';

/**
 * A brand's connected system (M24-01, DOMAIN-RULES §22): a shop, or the
 * brand's own address, that Helpdock reads a customer's records from. No
 * record is ever written to the database.
 *
 * **`secret_encrypted` is a secret**: keys and tokens in the `v1.<keyId>.…`
 * envelope `@helpdock/config` writes under `APP_MASTER_KEY`, never returned.
 *
 * `status` is `pending | connected | needs_auth | error`; a `pending`
 * connection is never looked in. `last_error_code` is one of the fixed codes of
 * `@helpdock/schemas`, never what the system answered. An empty
 * `department_ids` means every department; an id of a deleted department is
 * left in place, so the connection narrows rather than opens.
 */
export const externalConnections = pgTable(
  'external_connections',
  {
    id: uuid('id')
      .primaryKey()
      .$defaultFn(() => uuidv7()),
    brandId: uuid('brand_id')
      .notNull()
      .references(() => brands.id, { onDelete: 'cascade' }),
    /** `woocommerce | shopify | zid | salla | custom`. */
    kind: text('kind').notNull(),
    name: varchar('name', { length: 60 }).notNull(),
    baseUrl: text('base_url').notNull(),
    secretEncrypted: text('secret_encrypted'),
    tokenExpiresAt: timestamp('token_expires_at', { withTimezone: true }),
    status: text('status').notNull(),
    lastErrorCode: text('last_error_code'),
    externalIdIsCustomerId: boolean('external_id_is_customer_id').notNull().default(false),
    showToAgents: boolean('show_to_agents').notNull().default(true),
    useInAutoReply: boolean('use_in_auto_reply').notNull().default(false),
    departmentIds: uuid('department_ids').array().notNull().default(sql`'{}'::uuid[]`),
    /** Bumped by every change an admin makes; a token refresh leaves it. */
    configVersion: integer('config_version').notNull().default(1),
    /** The lease of the one token refresh under way, and when it lapses. */
    refreshClaim: uuid('refresh_claim'),
    refreshClaimedUntil: timestamp('refresh_claimed_until', { withTimezone: true }),
    /**
     * Set when a refresh token that works once was refused. It is not tried
     * again, and the connection asks for attention until a refresh or the admin
     * replaces the tokens.
     */
    refreshRefusedAt: timestamp('refresh_refused_at', { withTimezone: true }),
    createdBy: uuid('created_by').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('external_connections_brand_created_idx').on(table.brandId, table.createdAt)],
);

export type ExternalConnectionRow = typeof externalConnections.$inferSelect;
