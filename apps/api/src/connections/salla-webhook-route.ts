/**
 * Where Salla posts a store's tokens (M24-06). The body is kept as the bytes
 * Salla wrote, because the signature is over them, and is parsed only after the
 * signature was checked. The sender is not authenticated yet when it is read,
 * so it gets far less than Fastify's 1 MB.
 */
export const sallaWebhookPath = (connectionId: string): string =>
  `/api/connections/salla/${connectionId}/webhook`;

const PATH = /^\/api\/connections\/salla\/[^/]+\/webhook$/;

export const SALLA_WEBHOOK_ROUTE = {
  matches: (url: string): boolean => PATH.test(url.split('?', 1)[0] ?? ''),
  bodyLimit: 64 * 1024,
};
