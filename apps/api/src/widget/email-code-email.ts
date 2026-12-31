import { COLOURS, type EmailMessage, escapeHtml } from '@helpdock/channels';
import {
  decryptSecret,
  encryptSecret,
  type Keyring,
  SecretDecryptionError,
} from '@helpdock/config';
import { brands, type Db, type DbTransaction, mailboxes } from '@helpdock/db';
import { type CustomerLocale, dir } from '@helpdock/i18n';
import { createI18n } from '@helpdock/i18n/server';
import {
  createJobProcessor,
  enqueueOutbox,
  type JobHandler,
  type JobLogger,
  type OutboxEventHandler,
  silentLogger,
  type WidgetCodeEmailPayload,
  widgetCodeEmailJob,
  widgetCodeEmailJobId,
} from '@helpdock/jobs';
import { customerLocaleSchema } from '@helpdock/schemas';
import { fontFallbacks } from '@helpdock/ui/resolve';
import { type Job, UnrecoverableError } from 'bullmq';
import { eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { brandSender, type SenderDeps } from '../email/can-send.js';
import { sendSystemMail } from '../email/send-system-mail.js';
import type { SmtpTransportFactory } from '../email/transport.js';
import { withAllBrands } from '../tenant/all-brands.js';
import { findBlockingEntry } from '../ticketing/sender-gate.js';
import { limitedAddress } from './email-code.js';

/**
 * The email that carries a chat's one-time code (M24-13, artboard
 * `Email/Widget-Code`): the request becomes one outbox row, the worker's
 * `widget.code_email` job renders and sends it. No request waits on a mail
 * server, so how long it takes says nothing about the address.
 *
 * The address and the code are sealed together under `APP_MASTER_KEY` in the
 * outbox row and in the job, and neither is logged. The email has no code in
 * its subject, no link and no name.
 */

export const WIDGET_CODE_EVENT = 'widget.email_code_requested';

const eventSchema = z.object({ locale: customerLocaleSchema, sealed: z.string().min(1) });
const sealedSchema = z.object({
  to: z.string().min(3),
  code: z.string().regex(/^\d{6}$/),
  expiresAt: z.iso.datetime(),
});

/** Queues the email in the caller's transaction. */
export const queueCodeEmail = async (
  tx: DbTransaction,
  keyring: Keyring,
  input: { brandId: string; to: string; code: string; expiresAt: Date; locale: CustomerLocale },
): Promise<void> => {
  const { brandId, locale, to, code, expiresAt } = input;
  await enqueueOutbox(tx, {
    brandId,
    event: WIDGET_CODE_EVENT,
    payload: {
      locale,
      sealed: encryptSecret(
        JSON.stringify({ to, code, expiresAt: expiresAt.toISOString() }),
        keyring,
      ),
    },
  });
};

export interface CodeEmailQueue {
  add(jobId: string, payload: WidgetCodeEmailPayload): Promise<void>;
}

export const createCodeEmailEventHandler =
  (queue: CodeEmailQueue): OutboxEventHandler =>
  async ({ outboxId, brandId, payload }) => {
    const event = eventSchema.parse(payload);
    await queue.add(widgetCodeEmailJobId(outboxId), {
      ...event,
      brandId,
      sourceOutboxId: outboxId,
    });
  };

/** Both parts of the message, from the `email.widgetCode` catalog. */
export const renderCodeEmail = ({
  locale,
  brandName,
  code,
}: {
  readonly locale: CustomerLocale;
  readonly brandName: string;
  readonly code: string;
}): Pick<EmailMessage, 'subject' | 'text' | 'html' | 'locale'> => {
  const t = createI18n({ lng: locale }).getFixedT(locale, 'email');
  const direction = dir(locale);
  const subject = t('widgetCode.subject', { brand: brandName });
  const title = t('widgetCode.title');
  const body = t('widgetCode.body');
  const expiry = t('widgetCode.expiry');
  const ignore = t('widgetCode.ignore');
  const initial = escapeHtml(Array.from(brandName.trim())[0]?.toUpperCase() ?? 'H');

  const html = [
    `<!doctype html><html lang="${locale}" dir="${direction}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>`,
    `<body style="margin:0;padding:24px 0;background:${COLOURS.page};font-family:${fontFallbacks.sans};color:${COLOURS.text}">`,
    `<table role="presentation" dir="${direction}" width="600" cellpadding="0" cellspacing="0" style="width:600px;max-width:100%;margin:0 auto;background:${COLOURS.surface};border:1px solid ${COLOURS.border};border-radius:10px;border-collapse:separate">`,
    `<tr><td style="padding:20px 32px;border-bottom:1px solid ${COLOURS.divider}"><span style="display:inline-block;width:32px;height:32px;line-height:32px;border-radius:6px;background:#0F766E;color:#FFFFFF;font-weight:600;text-align:center;vertical-align:middle">${initial}</span>&nbsp;&nbsp;<span style="font-weight:600;font-size:16px;vertical-align:middle">${escapeHtml(brandName)}</span></td></tr>`,
    `<tr><td style="padding:24px 32px;font-size:16px;line-height:24px"><h1 style="margin:0 0 12px 0;font-size:20px;line-height:28px">${escapeHtml(title)}</h1><p style="margin:0 0 20px 0">${escapeHtml(body)}</p><p dir="ltr" style="margin:0 0 20px 0;padding:16px;border:1px solid ${COLOURS.border};border-radius:10px;background:${COLOURS.page};font-size:28px;line-height:36px;font-weight:600;letter-spacing:8px;text-align:center;font-family:${fontFallbacks.mono}">${code}</p><p style="margin:0 0 20px 0">${escapeHtml(expiry)}</p><p style="margin:0;font-size:13px;line-height:20px;color:${COLOURS.secondary}">${escapeHtml(ignore)}</p></td></tr>`,
    '</table></body></html>',
  ].join('');
  const text = [title, '', body, '', code, '', expiry, '', ignore].join('\n');

  return { subject, text, html, locale };
};

/** Raised when there is nowhere to send through; retried, then dead-lettered. */
export class NoCodeSenderError extends Error {
  constructor() {
    super('No SMTP server or sender is configured for this brand or the install.');
    this.name = 'NoCodeSenderError';
  }
}

export interface CodeEmailWorkerDeps extends SenderDeps {
  readonly transports: SmtpTransportFactory;
  /** Whether the address is one the install itself receives at, for any brand. */
  readonly isOwnMailbox: (address: string) => Promise<boolean>;
  readonly now?: () => Date;
}

export const createCodeEmailHandler =
  (deps: CodeEmailWorkerDeps): JobHandler<WidgetCodeEmailPayload> =>
  async ({ payload, tx, log, brandId }) => {
    let sealed: z.infer<typeof sealedSchema>;
    try {
      sealed = sealedSchema.parse(JSON.parse(decryptSecret(payload.sealed, deps.keyring)));
    } catch (error) {
      if (error instanceof SecretDecryptionError || error instanceof z.ZodError) {
        throw new UnrecoverableError('The chat code envelope could not be opened.');
      }
      throw error;
    }
    if (new Date(sealed.expiresAt) <= (deps.now?.() ?? new Date())) {
      log.info({ brandId }, 'chat code email not sent: the code expired while it waited');
      return;
    }
    const [brand] = await tx
      .select({ name: brands.name, status: brands.status })
      .from(brands)
      .where(eq(brands.id, brandId))
      .limit(1);
    if (brand === undefined || brand.status !== 'active') {
      log.info({ brandId }, 'chat code email not sent: the brand is not active');
      return;
    }
    // A blocked sender is sent nothing; the chat was told the same as anybody.
    if ((await findBlockingEntry(tx, brandId, { kind: 'email', value: sealed.to })) !== undefined) {
      log.info({ brandId }, 'chat code email not sent: the address is blocked');
      return;
    }
    // A code mailed to a mailbox of the install opens a ticket there with the
    // code in it; the chat was told the same as anybody.
    if (await deps.isOwnMailbox(sealed.to)) {
      log.info({ brandId }, 'chat code email not sent: the address is one of the mailboxes');
      return;
    }
    const through = await brandSender(tx, brandId, deps);
    if (through === undefined) {
      throw new NoCodeSenderError();
    }

    const message = renderCodeEmail({
      locale: payload.locale,
      brandName: brand.name,
      code: sealed.code,
    });
    await sendSystemMail(deps.transports(through.server, through.sender.from), {
      ...message,
      to: { address: sealed.to },
      ...(through.sender.replyTo === null ? {} : { replyTo: through.sender.replyTo }),
      headers: { 'Auto-Submitted': 'auto-generated' },
    });
    // Never the address or the code.
    log.info({ brandId, locale: payload.locale }, 'chat code email sent');
  };

export const createCodeEmailProcessor = (
  deps: Omit<CodeEmailWorkerDeps, 'isOwnMailbox'>,
  { db, log = silentLogger }: { readonly db: Db; readonly log?: JobLogger | undefined },
): ((job: Job) => Promise<void>) => {
  const isOwnMailbox = async (address: string): Promise<boolean> => {
    const lower = address.toLowerCase();
    const rows = await withAllBrands(db, 'widget.code_email', (tx) =>
      tx
        .select({ id: mailboxes.id })
        .from(mailboxes)
        // `name+tag@` is delivered to `name@`, so either being a mailbox counts.
        .where(inArray(sql`lower(${mailboxes.address})`, [lower, limitedAddress(lower)]))
        .limit(1),
    );
    return rows.length > 0;
  };
  return createJobProcessor(widgetCodeEmailJob, createCodeEmailHandler({ ...deps, isOwnMailbox }), {
    db,
    log,
  });
};
