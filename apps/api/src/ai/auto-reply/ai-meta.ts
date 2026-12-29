import {
  aiFeedbackSchema,
  aiPauseReasonSchema,
  connectionKindSchema,
  type TicketMessageAi,
  type WidgetMessage,
} from '@helpdock/schemas';
import { z } from 'zod';

/**
 * `ticket_messages.ai_meta` for what auto-reply writes (M7-06): an answer with
 * its sources and the figures of its call, the handoff message, or the System
 * event of a pause or a resume. Parsed on the way out, so a row written by
 * another feature, or by an older shape, maps to nothing rather than failing
 * the thread.
 */

const articleCitationSchema = z.object({
  marker: z.int().positive(),
  chunkId: z.uuid(),
  title: z.string(),
  url: z.string().nullable(),
  articleId: z.uuid().nullable(),
  visibility: z.enum(['public', 'internal']),
});
export type ArticleCitation = z.infer<typeof articleCitationSchema>;

/** M24-09: a record the answer cites, by what names it and never by its fields. */
const recordCitationSchema = z.object({
  marker: z.int().positive(),
  record: z.object({
    connectionId: z.uuid(),
    connectionName: z.string(),
    connectionKind: connectionKindSchema,
    type: z.string(),
    /** The record's number, or its title where the system has no number. */
    title: z.string(),
  }),
});
export type RecordCitation = z.infer<typeof recordCitationSchema>;

export const storedCitationSchema = z.union([recordCitationSchema, articleCitationSchema]);
export type StoredCitation = z.infer<typeof storedCitationSchema>;

export const isRecordCitation = (citation: StoredCitation): citation is RecordCitation =>
  'record' in citation;

/**
 * Whether Helpdock calls it an order, which it then says in the reader's
 * language. An own system's type stays as that system writes it.
 */
export const isShopOrder = ({ record }: RecordCitation): boolean =>
  record.connectionKind !== 'custom' && record.type === 'Order';

/** Whose records, when a signed identity or an email's sender proved it: a contact identity. */
export const identityOwnerSchema = z.object({ contactId: z.uuid(), identityId: z.uuid() });

/**
 * M24-13: whose records, when an emailed code proved it: the conversation and
 * the visitor it was entered in, and the address as a keyed digest.
 */
export const codeOwnerSchema = z.object({
  ticketId: z.uuid(),
  visitorId: z.uuid(),
  addressDigest: z.string().min(1),
});

export type RecordOwner = z.infer<typeof identityOwnerSchema> | z.infer<typeof codeOwnerSchema>;

export const isCodeOwner = (owner: RecordOwner): owner is z.infer<typeof codeOwnerSchema> =>
  'addressDigest' in owner;

export const storedAiMetaSchema = z.object({
  feature: z.literal('auto_reply'),
  /**
   * M24-13: `email_offer` asks for the visitor's address, `email_no_records`
   * says no record was found for it, `email_confirmed` is the system line.
   */
  kind: z.enum([
    'answer',
    'handoff',
    'paused',
    'resumed',
    'email_offer',
    'email_no_records',
    'email_confirmed',
  ]),
  /**
   * The answer alone, without the sources the body lists under it for email
   * and Telegram. The widget and the admin draw their own CitationList.
   */
  answer: z.string().nullable(),
  callId: z.uuid().nullable(),
  model: z.string().nullable(),
  confidence: z.number().min(0).max(1).nullable(),
  threshold: z.number().min(0).max(1).nullable(),
  citations: z.array(storedCitationSchema),
  reason: aiPauseReasonSchema.nullable(),
  feedback: aiFeedbackSchema.nullable(),
  /**
   * M24-09. Set on an answer written with a proven customer's records, or with
   * an earlier such answer, in the prompt: only the same customer's next
   * question may show it to the model again.
   */
  recordsFor: z.union([identityOwnerSchema, codeOwnerSchema]).optional(),
  /**
   * The customer's message this reply was written for; on `email_offer`, the
   * message that drew it. It is what keeps a message from being answered twice.
   */
  answers: z.uuid().optional(),
});
export type StoredAiMeta = z.infer<typeof storedAiMetaSchema>;

/** A meta with every optional figure empty, for the caller to fill in. */
export const aiMeta = (
  kind: StoredAiMeta['kind'],
  fields: Partial<Omit<StoredAiMeta, 'feature' | 'kind'>> = {},
): StoredAiMeta => ({
  feature: 'auto_reply',
  kind,
  answer: null,
  callId: null,
  model: null,
  confidence: null,
  threshold: null,
  citations: [],
  reason: null,
  feedback: null,
  ...fields,
});

export const readAiMeta = (value: unknown): StoredAiMeta | undefined => {
  const parsed = storedAiMetaSchema.safeParse(value);
  return parsed.success ? parsed.data : undefined;
};

/** The staff thread's view: every citation, marked public or internal. */
export const toTicketMessageAi = (value: unknown): TicketMessageAi | undefined => {
  const meta = readAiMeta(value);
  if (meta === undefined) {
    return undefined;
  }
  return {
    kind: meta.kind,
    answer: meta.answer,
    callId: meta.callId,
    model: meta.model,
    confidence: meta.confidence,
    threshold: meta.threshold,
    citations: meta.citations.map((citation) =>
      isRecordCitation(citation)
        ? {
            marker: citation.marker,
            title: citation.record.title,
            url: null,
            visibility: 'public' as const,
            record: {
              connection: citation.record.connectionName,
              type: citation.record.type,
              ownConnector: citation.record.connectionKind !== 'custom',
            },
          }
        : {
            marker: citation.marker,
            title: citation.title,
            url: citation.url,
            visibility: citation.visibility,
          },
    ),
    reason: meta.reason,
    feedback: meta.feedback,
  };
};

/**
 * The visitor's view: the answer or handoff, its public sources, and their
 * own feedback. No confidence, model or reason — a visitor never sees a score
 * (`Widget/AI-EN` board 3).
 */
export const toWidgetMessageAi = (value: unknown): WidgetMessage['ai'] => {
  const meta = readAiMeta(value);
  if (
    meta === undefined ||
    meta.kind === 'paused' ||
    meta.kind === 'resumed' ||
    meta.kind === 'email_confirmed'
  ) {
    return undefined;
  }
  return {
    kind: meta.kind,
    citations: meta.citations.flatMap((citation) => {
      if (isRecordCitation(citation)) {
        return [
          {
            marker: citation.marker,
            title: citation.record.title,
            url: null,
            articleId: null,
            record: { type: citation.record.type, order: isShopOrder(citation) },
          },
        ];
      }
      const { marker, title, url, articleId, visibility } = citation;
      return visibility === 'public' ? [{ marker, title, url, articleId }] : [];
    }),
    ...(meta.reason === 'records_unavailable' ? { recordsUnavailable: true } : {}),
    feedback: meta.feedback,
  };
};
