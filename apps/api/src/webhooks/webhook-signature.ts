import { randomBytes } from 'node:crypto';
import { WEBHOOK_SECRET_PREFIX } from '@helpdock/schemas';

/**
 * The signature every delivery carries (M8-03, REQUIREMENTS §4.12). The scheme
 * lives in `@helpdock/net`, which the own-system look-up of M24-02 signs with
 * too.
 */
export {
  SIGNATURE_TOLERANCE_SECONDS,
  signRequest as signWebhook,
  verifyRequestSignature as verifyWebhookSignature,
} from '@helpdock/net';

const SECRET_BYTES = 32;

/** Also an own system's signing secret (M24-02): the receiver verifies both the same way. */
export const issueWebhookSecret = (): string =>
  `${WEBHOOK_SECRET_PREFIX}${randomBytes(SECRET_BYTES).toString('base64url')}`;
