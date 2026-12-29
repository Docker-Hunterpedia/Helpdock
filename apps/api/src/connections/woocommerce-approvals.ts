import { createHash, randomBytes } from 'node:crypto';
import { wooCommerceUrl } from '@helpdock/connections';
import type { ConnectionApprovalLink } from '@helpdock/schemas';
import type { Redis } from 'ioredis';
import { z } from 'zod';

/**
 * The one-time state of a WooCommerce approval (M24-03, DOMAIN-RULES §22): 256
 * random bits, kept only as their SHA-256, bound to a brand and a connection,
 * good once and for 15 minutes. A connection has one approval out at a time;
 * asking for another ends the earlier one.
 */

export const APPROVAL_TTL_SECONDS = 15 * 60;
export const WOOCOMMERCE_CALLBACK_PATH = '/api/connections/woocommerce/callback';

const stateKey = (hash: string): string => `conn:woo:state:${hash}`;
const pointerKey = (brandId: string, connectionId: string): string =>
  `conn:woo:approval:${brandId}:${connectionId}`;
const hashOf = (state: string): string => createHash('sha256').update(state).digest('hex');

const boundSchema = z.object({ brandId: z.uuid(), connectionId: z.uuid() });
export type ApprovalBinding = z.infer<typeof boundSchema>;

const DELETE_IF_EQUAL = `if redis.call('get', KEYS[1]) == ARGV[1] then
  return redis.call('del', KEYS[1])
end
return 0`;

export interface ConsumedApproval extends ApprovalBinding {
  /** Ends the approval, once its key was stored or refused. */
  release(): Promise<void>;
}

export class WooCommerceApprovals {
  readonly #redis: Redis;
  readonly #appUrl: string;

  constructor(redis: Redis, appUrl: string) {
    this.#redis = redis;
    this.#appUrl = appUrl;
  }

  /** WooCommerce posts the keys only to an `https` address. */
  get available(): boolean {
    return new URL(this.#appUrl).protocol === 'https:';
  }

  /**
   * The address on the shop where its owner approves read access. The state
   * travels in the callback's address alone: `user_id` comes back to the
   * owner's browser in `return_url`, so it carries nothing secret.
   */
  async issue(
    { brandId, connectionId }: ApprovalBinding,
    shopUrl: string,
  ): Promise<ConnectionApprovalLink> {
    const state = randomBytes(32).toString('hex');
    const hash = hashOf(state);
    await this.#redis.set(
      stateKey(hash),
      JSON.stringify({ brandId, connectionId }),
      'EX',
      APPROVAL_TTL_SECONDS,
    );
    const earlier = await this.#redis.set(
      pointerKey(brandId, connectionId),
      hash,
      'EX',
      APPROVAL_TTL_SECONDS,
      'GET',
    );
    if (earlier !== null) {
      await this.#redis.del(stateKey(earlier));
    }

    const callback = new URL(WOOCOMMERCE_CALLBACK_PATH, this.#appUrl);
    callback.searchParams.set('state', state);
    const back = new URL('/settings/brand/connections', this.#appUrl);
    back.searchParams.set('woocommerce', connectionId);
    const url = wooCommerceUrl(shopUrl, 'wc-auth/v1/authorize');
    url.search = new URLSearchParams({
      app_name: 'Helpdock',
      scope: 'read',
      user_id: connectionId,
      return_url: back.href,
      callback_url: callback.href,
    }).toString();
    return {
      url: url.href,
      expiresAt: new Date(Date.now() + APPROVAL_TTL_SECONDS * 1000).toISOString(),
    };
  }

  /**
   * Spends a state. Of two callers at once, one gets the binding. The approval
   * still reads as waiting until {@link ConsumedApproval.release}, so a poll
   * made while the key is being stored does not read "expired".
   */
  async consume(state: string): Promise<ConsumedApproval | undefined> {
    const hash = hashOf(state);
    const stored = await this.#redis.getdel(stateKey(hash));
    if (stored === null) {
      return undefined;
    }
    const bound = boundSchema.parse(JSON.parse(stored));
    return {
      ...bound,
      // Only its own pointer: a newer approval asked for meanwhile stays.
      release: async () => {
        await this.#redis.eval(
          DELETE_IF_EQUAL,
          1,
          pointerKey(bound.brandId, bound.connectionId),
          hash,
        );
      },
    };
  }

  async waiting(brandId: string, connectionId: string): Promise<boolean> {
    return (await this.#redis.exists(pointerKey(brandId, connectionId))) === 1;
  }

  async revoke(brandId: string, connectionId: string): Promise<void> {
    const hash = await this.#redis.getdel(pointerKey(brandId, connectionId));
    if (hash !== null) {
      await this.#redis.del(stateKey(hash));
    }
  }
}
