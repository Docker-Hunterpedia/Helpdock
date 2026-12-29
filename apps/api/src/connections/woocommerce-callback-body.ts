import type { FormBodyRoute } from '../channels/inbound/inbound-parse-body.js';
import { WOOCOMMERCE_CALLBACK_PATH } from './woocommerce-approvals.js';

/**
 * The callback's body is five short fields from a caller nobody has
 * authenticated yet, so it gets far less than Fastify's 1 MB.
 */
export const WOOCOMMERCE_CALLBACK_ROUTE: FormBodyRoute = {
  matches: (url) => url.split('?', 1)[0] === WOOCOMMERCE_CALLBACK_PATH,
  bodyLimit: 2 * 1024,
};
