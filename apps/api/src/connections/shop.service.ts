import type { ConnectionTransport, CredentialStore } from '@helpdock/connections';
import { ConnectionError, isShopKind, LOOKUP_TIMEOUT_MS, readShop } from '@helpdock/connections';
import type { Db, ExternalConnectionRow } from '@helpdock/db';
import { type ConnectionShop, connectionKindSchema } from '@helpdock/schemas';
import { NotFoundException } from '@nestjs/common';
import { inRequestTenant } from '../tenant/step-transactions.js';
import { auditConnection, type Who } from './connection-audit.js';
import { statusAfter } from './connection-status.js';
import type { ConnectionsRepository } from './connections.repository.js';
import type { ConnectionLookupService } from './lookup.service.js';

/**
 * Showing a shop's own name before its key is used (M24-03, M24-04): the admin
 * confirms what was read, and only then is the connection used.
 */

export interface ShopServiceDeps {
  readonly db: Db;
  readonly repository: ConnectionsRepository;
  readonly lookups: ConnectionLookupService;
  readonly credentials: (brandId: string, connection: ExternalConnectionRow) => CredentialStore;
  readonly transport: ConnectionTransport;
}

export class ShopService {
  readonly #deps: ShopServiceDeps;

  constructor(deps: ShopServiceDeps) {
    this.#deps = deps;
  }

  /**
   * The shop's name, read with the stored key. Runs under
   * `@StepTransactions()`: the shop is asked with no transaction open. The
   * `revision` returned is that of the key that was used, so confirming cannot
   * apply to one that arrived since.
   */
  async shop(who: Who, connectionId: string): Promise<ConnectionShop> {
    const { db, repository, lookups } = this.#deps;
    const connection = await inRequestTenant(db, async (tx) => {
      const row = await repository.find(tx, connectionId);
      if (row === undefined || !isShopKind(connectionKindSchema.parse(row.kind))) {
        throw new NotFoundException('No such connection');
      }
      return row;
    });

    const answer = await this.#read(who.brandId, connection);

    await inRequestTenant(db, async (tx) => {
      const change = statusAfter(
        connection,
        answer.outcome === 'ok' ? { status: 'empty' } : { status: 'error', code: answer.code },
        { test: true },
      );
      if (change !== undefined) {
        await repository.recordOutcome(tx, connection, change);
      }
      await auditConnection(tx, who, 'connection.tested', connectionId, {
        outcome: answer.outcome === 'ok' ? 'ok' : answer.code,
      });
    });
    await lookups.forget(who.brandId, connectionId);
    return answer;
  }

  async #read(brandId: string, connection: ExternalConnectionRow): Promise<ConnectionShop> {
    const { credentials, transport } = this.#deps;
    const signal = AbortSignal.timeout(LOOKUP_TIMEOUT_MS);
    try {
      if (connection.secretEncrypted === null) {
        throw new ConnectionError('auth_failed');
      }
      const identity = await readShop(
        connectionKindSchema.parse(connection.kind),
        {
          baseUrl: connection.baseUrl,
          credentials: credentials(brandId, connection),
          transport,
        },
        signal,
      );
      /* c8 ignore next 3 -- every shop kind can be read; `isShopKind` was checked. */
      if (identity === undefined) {
        throw new ConnectionError('unsupported');
      }
      return { outcome: 'ok', revision: connection.configVersion, ...identity };
    } catch (error) {
      if (!(error instanceof ConnectionError)) {
        throw error;
      }
      return { outcome: 'error', code: error.code };
    }
  }
}
