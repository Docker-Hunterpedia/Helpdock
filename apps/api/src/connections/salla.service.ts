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
  type SallaEvent,
  type SallaState,
  sallaAuthorizeEventSchema,
  sallaEventSchema,
} from '@helpdock/schemas';
import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import { isBrandGone } from '../brands/brand-availability.js';
import type { BrandActor } from '../context/brand-actor.js';
import { withAllBrands } from '../tenant/all-brands.js';
import { auditConnection, type ConnectionAuditAction } from './connection-audit.js';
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

/**
 * Whether Salla's tokens have arrived and still hold: a store that removed the
 * app, or whose refresh was refused, has to install it again.
 */
export const sallaReceived = (row: ExternalConnectionRow, keyring: Keyring): boolean =>
  row.refreshRefusedAt === null &&
  row.secretEncrypted !== null &&
  openSallaSecret(decryptSecret(row.secretEncrypted, keyring)).merchantId !== undefined;

/** Over the bytes as they arrived, compared in constant time. */
const signedBy = (raw: Buffer, signature: string, secret: string): boolean => {
  const expected = Buffer.from(createHmac('sha256', secret).update(raw).digest('hex'));
  const given = Buffer.from(signature);
  return given.length === expected.length && timingSafeEqual(given, expected);
};

const jsonOf = (raw: Buffer): unknown => {
  try {
    return JSON.parse(raw.toString('utf8')) as unknown;
  } catch {
    return undefined;
  }
};

/** A date and time, and the offset it may name: `+03:00`, `+0300`, `GMT+0300` or `Z`. */
const STAMP =
  /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(?:\.\d+)?(?: ?(?:GMT|UTC)? ?(Z|[+-]\d\d:?\d\d))?$/;
/** The furthest a time without an offset can be from the instant it names. */
const WIDEST_OFFSET_MS = 14 * 60 * 60 * 1000;

interface Stamp {
  /** Read as UTC when no offset was named. */
  readonly at: number;
  readonly zoned: boolean;
}

/** A time written out in words that names its offset: `… 09:35:16 GMT+0300`. */
const SPELLED_OFFSET = /GMT[+-]\d{4}/;

/** One of Salla's timestamps; `undefined` when unreadable. */
const stampOf = (createdAt: string): Stamp | undefined => {
  const parts = STAMP.exec(createdAt.trim());
  if (parts === null) {
    const spelled = SPELLED_OFFSET.test(createdAt) ? Date.parse(createdAt) : Number.NaN;
    return Number.isNaN(spelled) ? undefined : { at: spelled, zoned: true };
  }
  const [, date, time, offset] = parts;
  const zone = offset?.replace(/^([+-]\d\d)(\d\d)$/, '$1:$2') ?? 'Z';
  const at = Date.parse(`${date}T${time}${zone}`);
  return Number.isNaN(at) ? undefined : { at, zoned: offset !== undefined };
};

/**
 * Whether an install is no newer than what is held. A time with an offset and
 * one without cannot be ordered, and then the install is taken.
 */
const isStaleInstall = (incoming: Stamp, held: Stamp | undefined): boolean =>
  held !== undefined && incoming.zoned === held.zoned && incoming.at <= held.at;

/**
 * Whether a removal came after what is held. Where only one of the two names an
 * offset, only a removal that is clearly older is ignored.
 */
const isLaterRemoval = (removal: Stamp | undefined, held: Stamp | undefined): boolean => {
  if (removal === undefined || held === undefined) {
    return false;
  }
  return removal.zoned === held.zoned
    ? removal.at > held.at
    : removal.at > held.at - WIDEST_OFFSET_MS;
};

interface Delivery {
  readonly connectionId: string;
  readonly raw: Buffer;
  readonly signature: string;
}

interface Signed {
  readonly row: ExternalConnectionRow;
  readonly held: SallaSecret;
}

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
   * older than what is held, is answered and ignored. Every other signed event
   * is answered too, or Salla would send it again; only the store's removal of
   * the app changes anything. Nothing of the body is logged.
   *
   * @throws {UnauthorizedException} The same one for every refusal.
   */
  async receive(connectionId: string, raw: unknown, signature: unknown): Promise<void> {
    const { db } = this.#deps;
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
    if (brandId === undefined || (await isBrandGone(db, brandId))) {
      return refuse();
    }
    const delivery = { connectionId, raw, signature };
    // Checked before the row is locked, so a stranger's posts hold nothing up,
    // and again under the lock, since the secret may have been replaced.
    const unlocked = await withSystem(db, brandId, (tx) => this.#signed(tx, delivery));
    if (unlocked === undefined) {
      return refuse();
    }
    const taken = await withSystem(db, brandId, async (tx) => {
      // Locked, so of two stores delivering at once only one can bind it.
      const signed = await this.#signed(tx, delivery, { lock: true });
      return signed !== undefined && (await this.#apply(tx, brandId, signed, jsonOf(raw)));
    });
    if (!taken) {
      refuse();
    }
  }

  /** The connection, when this delivery is signed with its webhook secret. */
  async #signed(
    tx: DbTransaction,
    { connectionId, raw, signature }: Delivery,
    options: { readonly lock?: boolean } = {},
  ): Promise<Signed | undefined> {
    const row = await this.#deps.repository.find(tx, connectionId, options);
    if (row === undefined || row.kind !== 'salla' || row.secretEncrypted === null) {
      return undefined;
    }
    const held = openSallaSecret(decryptSecret(row.secretEncrypted, this.#deps.keyring));
    return signedBy(raw, signature, held.webhookSecret) ? { row, held } : undefined;
  }

  /** `false` refuses the delivery. */
  async #apply(
    tx: DbTransaction,
    brandId: string,
    { row, held }: Signed,
    body: unknown,
  ): Promise<boolean> {
    const envelope = sallaEventSchema.safeParse(body).data;
    if (envelope === undefined) {
      return false;
    }
    if (envelope.event === 'app.store.authorize') {
      const event = sallaAuthorizeEventSchema.safeParse(body).data;
      if (event === undefined || !this.#mayBind(row, held, event)) {
        return false;
      }
      await this.#take(tx, brandId, row, held, event);
      return true;
    }
    const sameStore = held.merchantId !== undefined && envelope.merchant === held.merchantId;
    if (sameStore && envelope.event === 'app.uninstalled') {
      await this.#remove(tx, brandId, row, held, envelope);
    }
    return sameStore || row.status === 'pending';
  }

  /** Still waiting for its store, or already this store's. */
  #mayBind(
    row: ExternalConnectionRow,
    { merchantId }: SallaSecret,
    event: SallaAuthorizeEvent,
  ): boolean {
    if (stampOf(event.created_at) === undefined) {
      return false;
    }
    return merchantId === undefined ? row.status === 'pending' : merchantId === event.merchant;
  }

  /**
   * The store removed the app. Both tokens are deleted, since one may answer a
   * little longer, and the refusal is kept until a reinstall.
   */
  async #remove(
    tx: DbTransaction,
    brandId: string,
    row: ExternalConnectionRow,
    held: SallaSecret,
    { created_at: createdAt = '' }: SallaEvent,
  ): Promise<void> {
    // Older than the tokens held, or a repeat: a later install stands.
    if (!isLaterRemoval(stampOf(createdAt), stampOf(held.eventAt ?? ''))) {
      return;
    }
    const { accessToken: _access, refreshToken: _refresh, ...kept } = held;
    await this.#deps.repository.update(tx, row.id, {
      secretEncrypted: encryptSecret(
        sallaSecret({ ...kept, eventAt: createdAt }),
        this.#deps.keyring,
      ),
      refreshClaim: null,
      refreshClaimedUntil: null,
      refreshRefusedAt: new Date(),
      lastErrorCode: 'auth_failed',
      status: row.status === 'pending' ? 'pending' : 'needs_auth',
      configVersion: row.configVersion + 1,
    });
    await this.#audit(tx, brandId, row.id, 'connection.app_removed');
  }

  async #take(
    tx: DbTransaction,
    brandId: string,
    row: ExternalConnectionRow,
    held: SallaSecret,
    { merchant, created_at: createdAt, data }: SallaAuthorizeEvent,
  ): Promise<void> {
    const expiresAt = sallaExpiry(data.expires);
    const incoming = stampOf(createdAt);
    const stale =
      incoming === undefined ||
      isStaleInstall(incoming, stampOf(held.eventAt ?? '')) ||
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
    await this.#audit(tx, brandId, row.id, 'connection.keys_received');
  }

  #audit(
    tx: DbTransaction,
    brandId: string,
    connectionId: string,
    action: ConnectionAuditAction,
  ): Promise<void> {
    return auditConnection(
      tx,
      { brandId, principalType: 'system', principalId: 'salla-webhook' },
      action,
      connectionId,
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
