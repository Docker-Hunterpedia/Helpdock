import type { Ai } from '@helpdock/ai';
import { createKeyring } from '@helpdock/config';
import type { ConnectionTransport } from '@helpdock/connections';
import type { Db } from '@helpdock/db';
import type { JobLogger } from '@helpdock/jobs';
import type { Redis } from 'ioredis';
import { RateLimiter } from '../../auth/rate-limit.js';
import { createConnectionLookups } from '../../connections/connection-lookups.js';
import { brandSender } from '../../email/can-send.js';
import { EmailRepository } from '../../email/email.repository.js';
import { EmailReplyHook } from '../../email/email-reply.hook.js';
import { OutboundEmailService } from '../../email/outbound-email.service.js';
import type { InstallSmtp } from '../../email/transport.js';
import { createQueryEmbedder, createRetriever } from '../../knowledge/retrieval/retrieve.js';
import { MetaRepository } from '../../meta/meta.repository.js';
import { MetaReplyHook } from '../../meta/meta-reply.hook.js';
import { OutboundMetaService } from '../../meta/outbound-meta.service.js';
import { SlaRepository } from '../../sla/sla.repository.js';
import { SlaService } from '../../sla/sla.service.js';
import { SlaLifecycleHooks } from '../../sla/sla-hooks.js';
import { OutboundTelegramService } from '../../telegram/outbound-telegram.service.js';
import { TelegramRepository } from '../../telegram/telegram.repository.js';
import { TelegramReplyHook } from '../../telegram/telegram-reply.hook.js';
import { TicketLifecycleRepository } from '../../tickets/lifecycle/lifecycle.repository.js';
import { ChannelReplyDeliveryHooks } from '../../tickets/reply-delivery.hook.js';
import { CODE_WRONG_BRAND_RULE } from '../../widget/email-code.js';
import type { AutoReplyDeps } from './auto-reply.job.js';
import { readAutoReplySettings } from './auto-reply-settings.js';

/**
 * What `ai.auto_reply` runs with in the worker, built outside Nest as the
 * rules engine's are (`rules/engine-deps.ts`): the same reply delivery
 * `TicketsModule` gives an agent's reply, and M3-02's clocks.
 */
export const createAutoReplyDeps = ({
  db,
  ai,
  installSmtp,
  log,
  redis,
  env,
  transport = {},
}: {
  readonly db: Db;
  readonly ai: Pick<Ai, 'complete' | 'embed'>;
  readonly installSmtp: InstallSmtp;
  readonly log: JobLogger;
  readonly redis: Redis;
  readonly env: Parameters<typeof createConnectionLookups>[0]['env'];
  /** The outbound request to a connected system, which suites replace. */
  readonly transport?: ConnectionTransport;
}): AutoReplyDeps => {
  const hooks = new SlaLifecycleHooks(
    new TicketLifecycleRepository(),
    new SlaService(new SlaRepository()),
  );
  const keyring = createKeyring(env);
  const emails = new EmailRepository();
  const limiter = new RateLimiter(redis);
  return {
    db,
    ai,
    keyring,
    codesClosed: (brandId) => limiter.full(CODE_WRONG_BRAND_RULE, brandId),
    canEmail: async (tx, brandId) =>
      (await brandSender(tx, brandId, { repository: emails, keyring, installSmtp })) !== undefined,
    lookups: createConnectionLookups({ env, db, redis, log, transport }).lookups,
    retriever: createRetriever({
      db,
      embedQuery: createQueryEmbedder(db, ai, (error) =>
        log.warn({ err: error }, 'auto-reply query embedding failed; full text only'),
      ),
    }),
    settings: readAutoReplySettings,
    delivery: new ChannelReplyDeliveryHooks([
      new EmailReplyHook(new OutboundEmailService(new EmailRepository(), installSmtp)),
      new TelegramReplyHook(new OutboundTelegramService(new TelegramRepository())),
      // M10-06. Never asked about a window first; a message past it is written
      // `refused` and stays in the thread.
      new MetaReplyHook(new OutboundMetaService(new MetaRepository())),
    ]),
    responded: (tx, event) => hooks.onResponded(tx, event),
    log,
  };
};
