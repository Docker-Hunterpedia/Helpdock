import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { decryptSecret, encryptSecret, type Keyring } from '@helpdock/config';
import { openSallaSecret, type SallaSecret, sallaExpiry, sallaSecret } from '@helpdock/connections';
import {
  type Db,
  type DbTransaction,
  type ExternalConnectionRow,
  externalConnections,
  withSystem,
} from '@helpdock/db';
import {
  type SallaAddress,
  type SallaAuthorizeEvent,
  type SallaState,
  sallaAuthorizeEventSchema,
} from '@helpdock/schemas';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import type { BrandActor } from '../context/brand-actor.js';
import { withAllBrands } from '../tenant/all-brands.js';
import { auditConnection } from './connection-audit.js';
import type { ConnectionsRepository } from './connections.repository.js';
import { ConnectionsFailure } from './connections-failure.js';
import { sallaWebhookPath } from './salla-webhook-route.js';

/**
 * What only a Salla connection has (M24-06): the address the merchant puts in
 * their private app, and receiving the tokens Salla posts there when the app is
 * installed.
 */

export interface SallaServiceDeps {
  readonly db: Db;
  readonly repository: ConnectionsRepository;
  readonly keyring: Keyring;
  readonly appUrl: string;
}

/** One answer for every delivery that is refused, whatever was wrong with it. */
export const SALLA_REFUSED = 'This delivery cannot be accepted';

/** Whether Salla's tokens have arrived. */
export const sallaReceived = (row: ExternalConnectionRow, keyring: Keyring): boolean =>
  row.secretEncrypted !== null &&
  openSallaSecret(decryptSecret(row.secretEncrypted, keyring)).merchantId !== undefined;

/** Over the bytes as they arrived, compared in constant time. */
const signedBy = (raw: Buffer, signature: string, secret: string): boolean => {
  const expected = Buffer.from(createHmac('sha256', secret).update(raw).digest('hex'));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
};

const eventOf = (raw: Buffer): SallaAuthorizeEvent | undefined => {
  try {
    return sallaAuthorizeEventSchema.safeParse(JSON.parse(raw.toString('utf8'))).data;
  } catch {
    return undefined;
  }
};

/** Salla's timestamps, compared only with each other. `NaN` when unreadable. */
const instantOf = (createdAt: string): number =>
  Date.parse(/^\d{4}-\d\d-\d\d \d/.test(createdAt) ? `${createdAt.replace(' ', 'T')}Z` : createdAt);

export class SallaService {
  readonly #deps: SallaServiceDeps;

  constructor(deps: SallaServiceDeps) {
    this.#deps = deps;
  }

  /** The id and address of a connection about to be added. */
  address(): SallaAddress {
    const connectionId = randomUUID();
    return { connectionId, webhookUrl: this.#webhookUrl(connectionId) };
  }

  async state({ tx }: BrandActor, connectionId: string): Promise<SallaState> {
    const row = await this.#deps.repository.find(tx, connectionId);
    if (row === undefined || row.kind !== 'salla') {
      throw new NotFoundException('No such connection');
    }
    return {
      state: sallaReceived(row, this.#deps.keyring) ? 'received' : 'waiting',
      webhookUrl: this.#webhookUrl(connectionId),
    };
  }

  /**
   * A delivery from the public address. The signature is checked before
   * anything in the body is read. Tokens are taken only for a connection still
   * waiting for them, or already bound to the same store; a repeat, and one
   * older than what is held, is answered and ignored. Nothing of the body is
   * logged, and nothing of another event is kept.
   *
   * @throws {UnauthorizedException} The same one for every refusal.
   */
  async receive(connectionId: string, raw: unknown, signature: unknown): Promise<void> {
    const { db, repository, keyring } = this.#deps;
    const refuse = (): never => {
      throw new UnauthorizedException(SALLA_REFUSED);
    };

    if (
      !z.uuid().safeParse(connectionId).success ||
      !Buffer.isBuffer(raw) ||
      typeof signature !== 'string'
    ) {
      return refuse();
    }
    const brandId = await this.#brandOf(connectionId);
    if (brandId === undefined) {
      return refuse();
    }

    const taken = await withSystem(db, brandId, async (tx) => {
      // Locked, so of two stores delivering at once only one can bind it.
      const row = await repository.find(tx, connectionId, { lock: true });
      if (row === undefined || row.kind !== 'salla' || row.secretEncrypted === null) {
        return false;
      }
      const held = openSallaSecret(decryptSecret(row.secretEncrypted, keyring));
      if (!signedBy(raw, signature, held.webhookSecret)) {
        return false;
      }
      const event = eventOf(raw);
      if (event === undefined || !this.#mayBind(row, held, event)) {
        return false;
      }
      await this.#take(tx, brandId, row, held, event);
      return true;
    });
    if (!taken) {
      refuse();
    }
  }

  /** Still waiting for its store, or already this store's. */
  #mayBind(
    row: ExternalConnectionRow,
    { merchantId }: SallaSecret,
    event: SallaAuthorizeEvent,
  ): boolean {
    if (Number.isNaN(instantOf(event.created_at))) {
      return false;
    }
    return merchantId === undefined ? row.status === 'pending' : merchantId === event.merchant;
  }

  async #take(
    tx: DbTransaction,
    brandId: string,
    row: ExternalConnectionRow,
    held: SallaSecret,
    { merchant, created_at: createdAt, data }: SallaAuthorizeEvent,
  ): Promise<void> {
    const expiresAt = sallaExpiry(data.expires);
    const stale =
      (held.eventAt !== undefined && instantOf(createdAt) <= instantOf(held.eventAt)) ||
      expiresAt.getTime() <= Date.now();
    if (stale) {
      return;
    }
    await this.#deps.repository.update(tx, row.id, {
      secretEncrypted: encryptSecret(
        sallaSecret({
          ...held,
          merchantId: merchant,
          accessToken: data.access_token,
          refreshToken: data.refresh_token,
          scope: data.scope,
          eventAt: createdAt,
        }),
        this.#deps.keyring,
      ),
      tokenExpiresAt: expiresAt,
      // New tokens: a refresh under way is moot, and an earlier refusal over.
      refreshClaim: null,
      refreshClaimedUntil: null,
      refreshRefusedAt: null,
      lastErrorCode: null,
      status: row.status === 'pending' ? 'pending' : 'connected',
      configVersion: row.configVersion + 1,
    });
    await auditConnection(
      tx,
      { brandId, principalType: 'system', principalId: 'salla-webhook' },
      'connection.keys_received',
      row.id,
    );
  }

  /** Not audited: a stranger posting to the route would otherwise fill the log. */
  async #brandOf(connectionId: string): Promise<string | undefined> {
    const [row] = await withAllBrands(this.#deps.db, 'connections.salla.webhook', (tx) =>
      tx
        .select({ brandId: externalConnections.brandId })
        .from(externalConnections)
        .where(eq(externalConnections.id, connectionId))
        .limit(1),
    );
    return row?.brandId;
  }

  #webhookUrl(connectionId: string): string {
    const url = new URL(sallaWebhookPath(connectionId), this.#deps.appUrl);
    // Salla is only given an https address.
    if (url.protocol !== 'https:') {
      throw new ConnectionsFailure('connection-approval-unavailable');
    }
    return url.href;
  }
}
