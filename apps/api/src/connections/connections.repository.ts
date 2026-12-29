import {
  contactIdentities,
  contacts,
  type DbTransaction,
  departments,
  type ExternalConnectionRow,
  externalConnections,
  tickets,
} from '@helpdock/db';
import type { CustomerIdentifiers } from '@helpdock/schemas';
import { and, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';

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
      'externalIdIsCustomerId' | 'showToAgents' | 'useInAutoReply' | 'departmentIds'
    >
  >;

export type ConnectionChanges = Partial<Omit<ExternalConnectionRow, 'id' | 'brandId'>>;

export class ConnectionsRepository {
  async list(tx: DbTransaction): Promise<ExternalConnectionRow[]> {
    return tx.select().from(externalConnections).orderBy(externalConnections.createdAt);
  }

  async find(tx: DbTransaction, id: string): Promise<ExternalConnectionRow | undefined> {
    const [row] = await tx
      .select()
      .from(externalConnections)
      .where(eq(externalConnections.id, id))
      .limit(1);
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
    const [row] = await tx.insert(externalConnections).values(values).returning();
    /* c8 ignore next 3 -- an insert refused by a policy throws rather than returning nothing. */
    if (row === undefined) {
      throw new Error('The connection insert returned no row');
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
   * What a look-up or a test learned. Written only while the status, address
   * and secret are still the ones read, so a slow answer cannot mark a changed
   * connection.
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
          eq(externalConnections.status, used.status),
          eq(externalConnections.baseUrl, used.baseUrl),
          used.secretEncrypted === null
            ? isNull(externalConnections.secretEncrypted)
            : eq(externalConnections.secretEncrypted, used.secretEncrypted),
        ),
      );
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

  async contactExists(tx: DbTransaction, contactId: string): Promise<boolean> {
    const rows = await tx
      .select({ id: contacts.id })
      .from(contacts)
      .where(eq(contacts.id, contactId))
      .limit(1);
    return rows.length > 0;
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
