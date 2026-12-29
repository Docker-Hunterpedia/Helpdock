import type { ConnectionErrorCode, ConnectionKind } from '@helpdock/schemas';

/** A shop refuses a key for other reasons than an own system refuses a signature. */
export const problemKey = (kind: ConnectionKind, code: ConnectionErrorCode) => {
  if (kind === 'woocommerce') {
    return `connections:settings.woocommerce.problem.${code}` as const;
  }
  if (kind === 'zid') {
    return `connections:settings.zid.problem.${code}` as const;
  }
  if (kind === 'salla') {
    return `connections:settings.salla.problem.${code}` as const;
  }
  return kind === 'shopify'
    ? (`connections:settings.shopify.problem.${code}` as const)
    : (`connections:settings.problem.${code}` as const);
};
