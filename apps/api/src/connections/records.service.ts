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
import { NotFoundException } from '@nestjs/common';
import { inRequestTenant } from '../tenant/step-transactions.js';
import { statusAfter } from './connection-status.js';
import type { ConnectionsRepository } from './connections.repository.js';
import type { ConnectionLookup, ConnectionLookupService } from './lookup.service.js';

/**
 * The customer records card (M24-01), on a ticket and on a contact. Staff only.
 * Both routes run under `@StepTransactions()`: the ticket is read under the
 * agent's own department policy, then the connected systems are asked with no
 * transaction open.
 */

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

export class CustomerRecordsService {
  readonly #db: Db;
  readonly #repository: ConnectionsRepository;
  readonly #lookups: ConnectionLookupService;

  constructor(db: Db, repository: ConnectionsRepository, lookups: ConnectionLookupService) {
    this.#db = db;
    this.#repository = repository;
    this.#lookups = lookups;
  }

  async forTicket(
    brandId: string,
    ticketId: string,
    number: string | undefined,
  ): Promise<CustomerRecords> {
    const subject = await inRequestTenant(this.#db, async (tx) => {
      const ticket = await this.#repository.ticket(tx, ticketId);
      if (ticket === undefined) {
        throw new NotFoundException('No such ticket');
      }
      return this.#subject(tx, ticket.contactId, ticket.departmentId);
    });
    return this.#lookUp(brandId, subject, number);
  }

  async forContact(
    brandId: string,
    contactId: string,
    number: string | undefined,
  ): Promise<CustomerRecords> {
    const subject = await inRequestTenant(this.#db, async (tx) => {
      if (!(await this.#repository.contactExists(tx, contactId))) {
        throw new NotFoundException('No such contact');
      }
      return this.#subject(tx, contactId, null);
    });
    return this.#lookUp(brandId, subject, number);
  }

  async #subject(
    tx: DbTransaction,
    contactId: string | null,
    departmentId: string | null,
  ): Promise<Subject> {
    const rows = await this.#repository.list(tx);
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
      customer: contactId === null ? {} : await this.#repository.identifiers(tx, contactId),
    };
  }

  async #lookUp(
    brandId: string,
    { customer, connections }: Subject,
    number: string | undefined,
  ): Promise<CustomerRecords> {
    const lookups = await this.#lookups.lookUp(brandId, connections, {
      purpose: 'agent',
      customer,
      recordNumber: number ?? null,
      limit: MAX_RECORDS_PER_LOOKUP,
    });

    const changes = lookups.flatMap(({ connection, outcome, reachedSystem }) => {
      const change = reachedSystem ? statusAfter(connection, outcome, { test: false }) : undefined;
      return change === undefined ? [] : [{ connection, change }];
    });
    if (changes.length > 0) {
      await inRequestTenant(this.#db, async (tx) => {
        for (const { connection, change } of changes) {
          await this.#repository.recordOutcome(tx, connection, change);
        }
      });
    }

    return { customer, results: lookups.map(resultOf) };
  }
}
