import type { ConnectionErrorCode, ConnectionKind } from '@helpdock/schemas';

/** A shop refuses a key for other reasons than an own system refuses a signature. */
export const problemKey = (kind: ConnectionKind, code: ConnectionErrorCode) =>
  kind === 'woocommerce'
    ? (`connections:settings.woocommerce.problem.${code}` as const)
    : (`connections:settings.problem.${code}` as const);
