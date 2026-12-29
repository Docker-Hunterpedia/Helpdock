import {
  auditLog,
  contactIdentities,
  contacts,
  type DbTransaction,
  departments,
  type ExternalConnectionRow,
  externalConnections,
  tickets,
} from '@helpdock/db';
import type { ConnectionErrorCode, CustomerIdentifiers } from '@helpdock/schemas';
import { and, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { ConnectionsFailure } from './connections-failure.js';

/**
 * The `external_connections` table and what a look-up reads about a customer
 * (M24-01). Every method takes the caller's transaction, so row-level security
 * decides what it sees: a ticket of another department is not found.
 */

export type NewConnection = Pick<
  ExternalConnectionRow,
  'brandId' | 'kind' | 'name' | 'baseUrl' | 'secretEncrypted' | 'status' | 'createdBy'
> &
  Partial<
    Pick<
      ExternalConnectionRow,
      'id' | 'externalIdIsCustomerId' | 'showToAgents' | 'useInAutoReply' | 'departmentIds'
    >
  >;

export type ConnectionChanges = Partial<Omit<ExternalConnectionRow, 'id' | 'brandId'>>;

export class ConnectionsRepository {
  async list(tx: DbTransaction): Promise<ExternalConnectionRow[]> {
    return tx.select().from(externalConnections).orderBy(externalConnections.createdAt);
  }

  /** `lock` holds the row until the transaction ends. */
  async find(
    tx: DbTransaction,
    id: string,
    { lock = false }: { readonly lock?: boolean } = {},
  ): Promise<ExternalConnectionRow | undefined> {
    const query = tx
      .select()
      .from(externalConnections)
      .where(eq(externalConnections.id, id))
      .limit(1);
    const [row] = await (lock ? query.for('update') : query);
    return row;
  }

  /**
   * How many the brand has, holding a brand-wide lock until the transaction
   * ends, so two creates at once cannot both see room for one more.
   */
  async countForInsert(tx: DbTransaction, brandId: string): Promise<number> {
    await tx.execute(
      sql`SELECT pg_advisory_xact_lock(hashtextextended(${`external_connections:${brandId}`}, 0))`,
    );
    const [row] = await tx.select({ total: count() }).from(externalConnections);
    return row?.total ?? 0;
  }

  async insert(tx: DbTransaction, values: NewConnection): Promise<ExternalConnectionRow> {
    const [row] = await tx
      .insert(externalConnections)
      .values(values)
      .onConflictDoNothing({ target: externalConnections.id })
      .returning();
    // A Salla address used twice; a policy refusal throws by itself.
    if (row === undefined) {
      throw new ConnectionsFailure('connection-changed');
    }
    return row;
  }

  async update(
    tx: DbTransaction,
    id: string,
    changes: ConnectionChanges,
  ): Promise<ExternalConnectionRow | undefined> {
    const [row] = await tx
      .update(externalConnections)
      .set({ ...changes, updatedAt: new Date() })
      .where(eq(externalConnections.id, id))
      .returning();
    return row;
  }

  /**
   * What a look-up or a test learned. Written only while no admin has changed
   * the connection since it was read, so a slow answer cannot mark a changed
   * one. A token refresh is not such a change.
   */
  async recordOutcome(
    tx: DbTransaction,
    used: ExternalConnectionRow,
    changes: Pick<ConnectionChanges, 'status' | 'lastErrorCode'>,
  ): Promise<void> {
    await tx
      .update(externalConnections)
      .set(changes)
      .where(
        and(
          eq(externalConnections.id, used.id),
          eq(externalConnections.configVersion, used.configVersion),
          // A refused refresh is not undone by the old token still answering.
          isNull(externalConnections.refreshRefusedAt),
        ),
      );
  }

  async claimRefresh(
    tx: DbTransaction,
    id: string,
    claimId: string,
    leaseMs: number,
  ): Promise<void> {
    await tx
      .update(externalConnections)
      .set({ refreshClaim: claimId, refreshClaimedUntil: new Date(Date.now() + leaseMs) })
      .where(eq(externalConnections.id, id));
  }

  /** Stores new credentials if the lease is still this one. */
  async storeRefresh(
    tx: DbTransaction,
    id: string,
    claimId: string,
    credentials: Pick<ExternalConnectionRow, 'secretEncrypted' | 'tokenExpiresAt'>,
  ): Promise<void> {
    await tx
      .update(externalConnections)
      .set({
        ...credentials,
        refreshClaim: null,
        refreshClaimedUntil: null,
        refreshRefusedAt: null,
      })
      .where(and(eq(externalConnections.id, id), eq(externalConnections.refreshClaim, claimId)));
  }

  /** Gives the lease up; a refused credential also asks the admin to connect again. */
  async releaseRefresh(
    tx: DbTransaction,
    id: string,
    claimId: string,
    {
      refused,
      singleUse,
    }: { readonly refused: ConnectionErrorCode | null; readonly singleUse: boolean },
  ): Promise<void> {
    await tx
      .update(externalConnections)
      .set({
        refreshClaim: null,
        refreshClaimedUntil: null,
        ...(refused !== null
          ? {
              ...(singleUse ? { refreshRefusedAt: new Date() } : {}),
              lastErrorCode: refused,
              status: sql`CASE WHEN ${externalConnections.status} = 'pending' THEN 'pending' ELSE 'needs_auth' END`,
            }
          : {}),
      })
      .where(and(eq(externalConnections.id, id), eq(externalConnections.refreshClaim, claimId)));
  }

  async delete(tx: DbTransaction, id: string): Promise<boolean> {
    const rows = await tx
      .delete(externalConnections)
      .where(eq(externalConnections.id, id))
      .returning({ id: externalConnections.id });
    return rows.length > 0;
  }

  /** How many of these department ids the brand has. */
  async countDepartments(tx: DbTransaction, ids: readonly string[]): Promise<number> {
    const [row] = await tx
      .select({ total: count() })
      .from(departments)
      .where(inArray(departments.id, [...ids]));
    return row?.total ?? 0;
  }

  async ticket(
    tx: DbTransaction,
    ticketId: string,
  ): Promise<{ departmentId: string; contactId: string | null } | undefined> {
    const [row] = await tx
      .select({ departmentId: tickets.departmentId, contactId: tickets.contactId })
      .from(tickets)
      .where(and(eq(tickets.id, ticketId), isNull(tickets.deletedAt)))
      .limit(1);
    return row;
  }

  async contact(
    tx: DbTransaction,
    contactId: string,
  ): Promise<{ anonymised: boolean } | undefined> {
    const [row] = await tx
      .select({ anonymisedAt: contacts.anonymisedAt })
      .from(contacts)
      .where(eq(contacts.id, contactId))
      .limit(1);
    return row === undefined ? undefined : { anonymised: row.anonymisedAt !== null };
  }

  async recordViewedUnmatched(
    tx: DbTransaction,
    entries: readonly (typeof auditLog.$inferInsert)[],
  ): Promise<void> {
    await tx.insert(auditLog).values([...entries]);
  }

  /**
   * One identifier of each kind: a verified one first, then the newest.
   * `contacts.external_id` alone is never proof, since an agent, an import or
   * the API can write it; a signed `external` identity is.
   */
  async identifiers(tx: DbTransaction, contactId: string): Promise<CustomerIdentifiers> {
    const [contact] = await tx
      .select({ externalId: contacts.externalId, anonymisedAt: contacts.anonymisedAt })
      .from(contacts)
      .where(eq(contacts.id, contactId))
      .limit(1);
    if (contact === undefined || contact.anonymisedAt !== null) {
      return {};
    }

    const rows = await tx
      .select({
        kind: contactIdentities.kind,
        value: contactIdentities.value,
        verified: contactIdentities.verified,
      })
      .from(contactIdentities)
      .where(
        and(
          eq(contactIdentities.contactId, contactId),
          inArray(contactIdentities.kind, ['email', 'phone', 'external']),
        ),
      )
      .orderBy(desc(contactIdentities.verified), desc(contactIdentities.createdAt));

    const best = (kind: 'email' | 'phone' | 'external') => {
      const found = rows.find((row) => row.kind === kind);
      return found === undefined ? undefined : { value: found.value, verified: found.verified };
    };
    const email = best('email');
    const phone = best('phone');
    const externalId =
      best('external') ??
      (contact.externalId === null ? undefined : { value: contact.externalId, verified: false });

    return {
      ...(externalId === undefined ? {} : { externalId }),
      ...(email === undefined ? {} : { email }),
      ...(phone === undefined ? {} : { phone }),
    };
  }
}
