import { decryptSecret, encryptSecret, type Keyring } from '@helpdock/config';
import {
  ConnectionError,
  type ConnectionTransport,
  LOOKUP_TIMEOUT_MS,
  readWooCommerceShop,
  wooCommerceSecret,
} from '@helpdock/connections';
import { type Db, type DbTransaction, type ExternalConnectionRow, withSystem } from '@helpdock/db';
import {
  type ConnectionApprovalLink,
  type ConnectionApprovalState,
  type ConnectionShop,
  wooCommerceCallbackSchema,
} from '@helpdock/schemas';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import type { BrandActor } from '../context/brand-actor.js';
import { inRequestTenant } from '../tenant/step-transactions.js';
import { auditConnection, type Who } from './connection-audit.js';
import { statusAfter } from './connection-status.js';
import type { ConnectionsRepository } from './connections.repository.js';
import { ConnectionsFailure } from './connections-failure.js';
import type { ConnectionLookupService } from './lookup.service.js';
import type { ApprovalBinding, WooCommerceApprovals } from './woocommerce-approvals.js';

/**
 * What only a WooCommerce connection has (M24-03): asking the shop's owner to
 * approve, receiving the key their shop posts, and showing the shop's own name
 * before the key is used. The connection stays `pending` through all of it.
 */

export interface WooCommerceServiceDeps {
  readonly db: Db;
  readonly repository: ConnectionsRepository;
  readonly keyring: Keyring;
  readonly lookups: ConnectionLookupService;
  readonly approvals: WooCommerceApprovals;
  readonly transport: ConnectionTransport;
}

/** One answer for every callback that is refused, whatever was wrong with it. */
export const CALLBACK_REFUSED = 'This approval cannot be accepted';

export class WooCommerceService {
  readonly #deps: WooCommerceServiceDeps;

  constructor(deps: WooCommerceServiceDeps) {
    this.#deps = deps;
  }

  /** A new approval link for a shop that is still waiting for its key. */
  async approve(
    { tx, brandId }: BrandActor,
    connectionId: string,
  ): Promise<ConnectionApprovalLink> {
    const row = await this.#require(tx, connectionId);
    if (row.status !== 'pending') {
      throw new ConnectionsFailure('connection-changed');
    }
    if (!this.#deps.approvals.available) {
      throw new ConnectionsFailure('connection-approval-unavailable');
    }
    return this.#deps.approvals.issue({ brandId, connectionId }, row.baseUrl);
  }

  async approvalState(
    { tx, brandId }: BrandActor,
    connectionId: string,
  ): Promise<ConnectionApprovalState> {
    const row = await this.#require(tx, connectionId);
    if (row.secretEncrypted !== null) {
      return { state: 'received' };
    }
    const waiting = await this.#deps.approvals.waiting(brandId, connectionId);
    return { state: waiting ? 'waiting' : 'expired' };
  }

  /**
   * The shop's name, read with the stored key. Runs under
   * `@StepTransactions()`: the shop is asked with no transaction open. The
   * `revision` returned is that of the key that was used, so confirming cannot
   * apply to one that arrived since.
   */
  async shop(who: Who, connectionId: string): Promise<ConnectionShop> {
    const { db, repository, lookups, transport } = this.#deps;
    const connection = await inRequestTenant(db, (tx) => this.#require(tx, connectionId));

    let answer: ConnectionShop;
    try {
      const { name } = await readWooCommerceShop(
        {
          baseUrl: connection.baseUrl,
          credentials: { read: async () => this.#credentials(connection) },
          transport,
        },
        AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
      );
      answer = { outcome: 'ok', name, revision: connection.configVersion };
    } catch (error) {
      if (!(error instanceof ConnectionError)) {
        throw error;
      }
      answer = { outcome: 'error', code: error.code };
    }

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

  /**
   * The keys a shop posts after its owner pressed Approve. The state is spent
   * before anything else is read, the key is stored only if the shop says it
   * can read and nothing more, and nothing is looked up. A refusal makes
   * WooCommerce delete the key it had made.
   *
   * @throws {BadRequestException} The same one for every refusal.
   */
  async receive(state: unknown, body: unknown): Promise<void> {
    const bound = typeof state === 'string' ? await this.#deps.approvals.consume(state) : undefined;
    if (bound === undefined) {
      throw new BadRequestException(CALLBACK_REFUSED);
    }
    try {
      if (!(await this.#store(bound, body))) {
        throw new BadRequestException(CALLBACK_REFUSED);
      }
    } finally {
      await bound.release();
    }
  }

  /** `false`: nothing was stored, because the body or the connection is not one to store for. */
  async #store(bound: ApprovalBinding, body: unknown): Promise<boolean> {
    const { db, repository, keyring } = this.#deps;
    const keys = wooCommerceCallbackSchema.safeParse(body);
    if (!keys.success || keys.data.user_id !== bound.connectionId) {
      return false;
    }

    return withSystem(db, bound.brandId, async (tx) => {
      const row = await repository.find(tx, bound.connectionId, { lock: true });
      if (row === undefined || row.kind !== 'woocommerce' || row.status !== 'pending') {
        return false;
      }
      await repository.update(tx, row.id, {
        secretEncrypted: encryptSecret(
          wooCommerceSecret(keys.data.consumer_key, keys.data.consumer_secret),
          keyring,
        ),
        lastErrorCode: null,
        configVersion: row.configVersion + 1,
      });
      await auditConnection(
        tx,
        { brandId: bound.brandId, principalType: 'system', principalId: 'woocommerce-approval' },
        'connection.keys_received',
        row.id,
      );
      return true;
    });
  }

  #credentials({ secretEncrypted }: ExternalConnectionRow): { secret: string; expiresAt: null } {
    if (secretEncrypted === null) {
      throw new ConnectionError('auth_failed');
    }
    return { secret: decryptSecret(secretEncrypted, this.#deps.keyring), expiresAt: null };
  }

  async #require(tx: DbTransaction, connectionId: string): Promise<ExternalConnectionRow> {
    const row = await this.#deps.repository.find(tx, connectionId);
    if (row === undefined || row.kind !== 'woocommerce') {
      throw new NotFoundException('No such connection');
    }
    return row;
  }
}
