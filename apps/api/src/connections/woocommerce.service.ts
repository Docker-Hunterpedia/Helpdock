import { encryptSecret, type Keyring } from '@helpdock/config';
import { wooCommerceSecret } from '@helpdock/connections';
import { type Db, type DbTransaction, type ExternalConnectionRow, withSystem } from '@helpdock/db';
import {
  type ConnectionApprovalLink,
  type ConnectionApprovalState,
  wooCommerceCallbackSchema,
} from '@helpdock/schemas';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { isBrandGone } from '../brands/brand-availability.js';
import type { BrandActor } from '../context/brand-actor.js';
import { auditConnection } from './connection-audit.js';
import type { ConnectionsRepository } from './connections.repository.js';
import { ConnectionsFailure } from './connections-failure.js';
import type { ApprovalBinding, WooCommerceApprovals } from './woocommerce-approvals.js';

/**
 * What only a WooCommerce connection has (M24-03): asking the shop's owner to
 * approve and receiving the key their shop posts. The connection stays
 * `pending` through all of it.
 */

export interface WooCommerceServiceDeps {
  readonly db: Db;
  readonly repository: ConnectionsRepository;
  readonly keyring: Keyring;
  readonly approvals: WooCommerceApprovals;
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
    if (
      !keys.success ||
      keys.data.user_id !== bound.connectionId ||
      (await isBrandGone(db, bound.brandId))
    ) {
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

  async #require(tx: DbTransaction, connectionId: string): Promise<ExternalConnectionRow> {
    const row = await this.#deps.repository.find(tx, connectionId);
    if (row === undefined || row.kind !== 'woocommerce') {
      throw new NotFoundException('No such connection');
    }
    return row;
  }
}
