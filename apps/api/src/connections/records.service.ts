import { eligibleConnections } from '@helpdock/connections';
import type { Db, DbTransaction, ExternalConnectionRow } from '@helpdock/db';
import {
  type ConnectionRecords,
  type CustomerIdentifiers,
  type CustomerRecords,
  connectionKindSchema,
  connectionStatusSchema,
  MAX_RECORDS_PER_LOOKUP,
} from '@helpdock/schemas';
import { HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import type { RateLimiter, RateLimitRule } from '../auth/rate-limit.js';
import { inRequestTenant } from '../tenant/step-transactions.js';
import { statusAfter } from './connection-status.js';
import type { ConnectionsRepository } from './connections.repository.js';
import { ConnectionsFailure } from './connections-failure.js';
import type { ConnectionLookup, ConnectionLookupService } from './lookup.service.js';

/**
 * The customer records card (M24-01), on a ticket and on a contact. Staff only.
 * Both routes run under `@StepTransactions()`: the ticket is read under the
 * agent's own department policy, then the connected systems are asked with no
 * transaction open.
 */

/** The member of staff reading, and the record number they typed, if any. */
export interface RecordsReader {
  readonly brandId: string;
  readonly userId: string;
  readonly number: string | undefined;
}

/** Look-ups by number one person may make, in one brand. */
export const NUMBER_LOOKUP_RULE: RateLimitRule = {
  bucket: 'connection-number-lookup',
  limit: 20,
  windowSeconds: 60,
};

interface Subject {
  readonly customer: CustomerIdentifiers;
  readonly connections: readonly ExternalConnectionRow[];
}

const resultOf = ({ connection, outcome }: ConnectionLookup): ConnectionRecords => ({
  connectionId: connection.id,
  name: connection.name,
  kind: connectionKindSchema.parse(connection.kind),
  ...outcome,
});

export interface CustomerRecordsServiceDeps {
  readonly db: Db;
  readonly repository: ConnectionsRepository;
  readonly lookups: ConnectionLookupService;
  readonly limiter: Pick<RateLimiter, 'consume'>;
}

export class CustomerRecordsService {
  readonly #deps: CustomerRecordsServiceDeps;

  constructor(deps: CustomerRecordsServiceDeps) {
    this.#deps = deps;
  }

  async forTicket(reader: RecordsReader, ticketId: string): Promise<CustomerRecords> {
    const { db, repository } = this.#deps;
    await this.#spendNumberLookup(reader);
    const subject = await inRequestTenant(db, async (tx) => {
      const ticket = await repository.ticket(tx, ticketId);
      if (ticket === undefined) {
        throw new NotFoundException('No such ticket');
      }
      return this.#subject(tx, reader, ticket.contactId, ticket.departmentId);
    });
    return this.#lookUp(reader, subject, { ticketId });
  }

  async forContact(reader: RecordsReader, contactId: string): Promise<CustomerRecords> {
    const { db, repository } = this.#deps;
    await this.#spendNumberLookup(reader);
    const subject = await inRequestTenant(db, async (tx) => {
      if ((await repository.contact(tx, contactId)) === undefined) {
        throw new NotFoundException('No such contact');
      }
      return this.#subject(tx, reader, contactId, null);
    });
    return this.#lookUp(reader, subject, { contactId });
  }

  async #spendNumberLookup({ brandId, userId, number }: RecordsReader): Promise<void> {
    if (
      number !== undefined &&
      !(await this.#deps.limiter.consume(NUMBER_LOOKUP_RULE, `${brandId}:${userId}`))
    ) {
      throw new HttpException(
        'Too many look-ups by number; wait a moment',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  async #subject(
    tx: DbTransaction,
    { number }: RecordsReader,
    contactId: string | null,
    departmentId: string | null,
  ): Promise<Subject> {
    const { repository } = this.#deps;
    // An erased customer has no identifiers, so a number would open anybody's record.
    if (
      number !== undefined &&
      contactId !== null &&
      (await repository.contact(tx, contactId))?.anonymised === true
    ) {
      throw new ConnectionsFailure('connection-contact-anonymised');
    }
    const rows = await repository.list(tx);
    const facts = rows.map((row) => ({
      row,
      status: connectionStatusSchema.parse(row.status),
      showToAgents: row.showToAgents,
      useInAutoReply: row.useInAutoReply,
      departmentIds: row.departmentIds,
    }));
    return {
      connections: eligibleConnections(facts, { audience: 'agent', departmentId }).map(
        ({ row }) => row,
      ),
      customer: contactId === null ? {} : await repository.identifiers(tx, contactId),
    };
  }

  async #lookUp(
    reader: RecordsReader,
    { customer, connections }: Subject,
    about: { readonly ticketId: string } | { readonly contactId: string },
  ): Promise<CustomerRecords> {
    const { db, repository, lookups } = this.#deps;
    const { brandId, userId, number } = reader;
    const results = await lookups.lookUp(brandId, connections, {
      purpose: 'agent',
      customer,
      recordNumber: number ?? null,
      limit: MAX_RECORDS_PER_LOOKUP,
    });

    const changes = results.flatMap(({ connection, outcome, reachedSystem }) => {
      const change = reachedSystem ? statusAfter(connection, outcome, { test: false }) : undefined;
      return change === undefined ? [] : [{ connection, change }];
    });
    // Written before the answer leaves: a record that is not the customer's is not shown unaudited.
    const unmatched = results
      .filter(
        ({ outcome }) =>
          outcome.status === 'records' && outcome.records.some((record) => !record.matched),
      )
      .map(({ connection }) => ({
        brandId,
        actorType: 'staff' as const,
        actorId: userId,
        action: 'connection.unmatched_record_viewed',
        targetType: 'external_connection',
        targetId: connection.id,
        meta: { recordNumber: number, ...about },
      }));
    if (changes.length > 0 || unmatched.length > 0) {
      await inRequestTenant(db, async (tx) => {
        for (const { connection, change } of changes) {
          await repository.recordOutcome(tx, connection, change);
        }
        if (unmatched.length > 0) {
          await repository.recordViewedUnmatched(tx, unmatched);
        }
      });
    }

    return { customer, results: results.map(resultOf) };
  }
}
