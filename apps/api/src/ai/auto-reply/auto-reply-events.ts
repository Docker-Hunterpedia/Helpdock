import {
  type AiAutoReplyPayload,
  aiAutoReplyJobId,
  aiAutoReplyProofJobId,
  type OutboxDispatcher,
  type OutboxEventHandler,
  outboxEvents,
} from '@helpdock/jobs';
import { z } from 'zod';
import { TICKET_EVENTS, ticketEventPayloadSchema } from '../../tickets/ticket-events.js';
import { isAiPaused } from './ai-pause.js';
import { handToTeam } from './auto-reply.job.js';
import { AutoReplyRepository } from './auto-reply.repository.js';
import type { AutoReplySettingsReader } from './auto-reply-settings.js';

/**
 * How a customer message becomes an `ai.auto_reply` job (M7-06), through the
 * outbox like every side effect (DOMAIN-RULES §6): the inbound paths of the
 * widget, Telegram and email already write `ticket.created` and
 * `ticket.replied` in the transaction that stored the message, and this
 * subscriber adds the job after that commits.
 *
 * The job id is the message's, so the widget's start — which writes both
 * events for its first message — adds one job, and a redelivered event adds
 * nothing. What is checked here is only what saves a job: the job checks
 * everything again, twice.
 */

export const AUTO_REPLY_SUBSCRIBER = 'ai';

/**
 * M24-13: a visitor confirmed an emailed code, so the question that was waiting
 * for it can be answered.
 */
export const EMAIL_CONFIRMED_EVENT = 'widget.email_confirmed';
export const emailConfirmedPayloadSchema = z.object({ ticketId: z.uuid(), codeId: z.uuid() });

export interface AutoReplyQueue {
  add(payload: AiAutoReplyPayload, jobId: string): Promise<void>;
}

const repository = new AutoReplyRepository();

export const createAutoReplyEventHandler =
  (queue: AutoReplyQueue, settings: AutoReplySettingsReader): OutboxEventHandler =>
  async ({ tx, brandId, event, payload }) => {
    const parsed = ticketEventPayloadSchema.parse(payload);
    if (event === TICKET_EVENTS.replied && parsed.kind !== 'public') {
      return;
    }
    const conversation = await repository.conversation(tx, parsed.ticketId);
    if (
      conversation === undefined ||
      conversation.status.systemState === 'closed' ||
      isAiPaused(conversation.ticket, new Date()) ||
      (await settings(tx, brandId, conversation.ticket.channel)) === null
    ) {
      return;
    }
    const message =
      parsed.messageId === undefined
        ? await repository.latestCustomerMessage(tx, parsed.ticketId)
        : await repository.message(tx, parsed.messageId);
    if (message === undefined || message.authorType !== 'contact' || message.kind !== 'public') {
      return;
    }
    await queue.add(
      { brandId, ticketId: parsed.ticketId, messageId: message.id },
      aiAutoReplyJobId(message.id),
    );
  };

/**
 * The waiting question, run again under the proof just made: the customer's
 * latest message if nothing has replied to it, else the one that drew the
 * request for an email. With the assistant switched off since the code was
 * offered, the conversation goes to the team instead.
 */
export const createEmailConfirmedHandler =
  (queue: AutoReplyQueue, settings: AutoReplySettingsReader): OutboxEventHandler =>
  async ({ tx, brandId, payload }) => {
    const { ticketId, codeId } = emailConfirmedPayloadSchema.parse(payload);
    const conversation = await repository.conversation(tx, ticketId);
    if (
      conversation === undefined ||
      conversation.status.systemState === 'closed' ||
      isAiPaused(conversation.ticket, new Date())
    ) {
      return;
    }
    if ((await settings(tx, brandId, conversation.ticket.channel)) === null) {
      await handToTeam(tx, { brandId, ticketId }, new Date());
      return;
    }
    const latest = await repository.latestCustomerMessage(tx, ticketId);
    if (latest === undefined) {
      return;
    }
    const replied =
      (await repository.answered(tx, ticketId, latest.id)) ||
      (await repository.staffRepliedAfter(tx, ticketId, latest.seq));
    const messageId = replied ? await repository.drewEmailOffer(tx, ticketId) : latest.id;
    if (messageId === null) {
      return;
    }
    await queue.add(
      { brandId, ticketId, messageId, proofId: codeId },
      aiAutoReplyProofJobId(codeId),
    );
  };

/** Called by the worker's start-up with the other handlers (`worker/start-worker.ts`). */
export const registerAutoReplyEventHandlers = (
  queue: AutoReplyQueue,
  settings: AutoReplySettingsReader,
  dispatcher: Pick<OutboxDispatcher, 'register'> = outboxEvents,
): void => {
  const handler = createAutoReplyEventHandler(queue, settings);
  for (const event of [TICKET_EVENTS.created, TICKET_EVENTS.replied]) {
    dispatcher.register(event, handler, AUTO_REPLY_SUBSCRIBER);
  }
  dispatcher.register(
    EMAIL_CONFIRMED_EVENT,
    createEmailConfirmedHandler(queue, settings),
    AUTO_REPLY_SUBSCRIBER,
  );
};
