import type { Redis } from 'ioredis';
import { describe, expect, it } from 'vitest';
import { WooCommerceApprovals } from './woocommerce-approvals.js';

describe('whether a shop can be asked to approve', () => {
  const at = (appUrl: string) => new WooCommerceApprovals({} as Redis, appUrl);

  it('can only when Helpdock is on https, where WooCommerce will post the keys', () => {
    expect(at('https://support.example.com').available).toBe(true);
    expect(at('http://localhost:3000').available).toBe(false);
  });
});
