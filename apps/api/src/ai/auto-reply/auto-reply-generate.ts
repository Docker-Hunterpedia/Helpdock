import {
  type Ai,
  AiNotConfiguredError,
  AUTO_REPLY_MAX_TOKENS,
  type AutoReplyDecision,
  asksForHuman,
  autoReplyInstructions,
  autoReplyMessages,
  BudgetExceededError,
  type ConversationTurn,
  type CustomerRecordsPrompt,
  decideAutoReply,
  type KnowledgeLocale,
} from '@helpdock/ai';
import type { JobLogger } from '@helpdock/jobs';
import type { AiPauseReason } from '@helpdock/schemas';
import type { RetrievedChunk, Retriever } from '../../knowledge/retrieval/retrieve.js';
import { type AssistantRecords, type FoundForAssistant, NOT_LOOKED_UP } from './record-lookup.js';

/**
 * The generation step of `ai.auto_reply` (M7-06): everything between the
 * customer's message and the decision, outside any transaction. The job
 * wraps it in the conversation's reads and writes; the evaluation harness
 * (M7-11, DOMAIN-RULES §9) calls it directly, so what the nightly run
 * measures is the path a visitor's message takes.
 *
 * ```
 * asks for a person?                       → handoff (customer_request), no model
 * retrieve (audience visitor), and look up the proven customer's records
 *   nothing, and no connected system       → handoff (low_confidence)
 * complete → validate citations → confidence → answer, or handoff
 * budget spent / no model                  → null: stop without a word
 * ```
 */

export const AUTO_REPLY_FEATURE = 'auto_reply';
const RETRIEVE_K = 6;

export interface GenerateDeps {
  readonly ai: Pick<Ai, 'complete'>;
  readonly retriever: Retriever;
  readonly log: JobLogger;
}

export interface GenerateInput {
  readonly brandId: string;
  /** Null outside a conversation, as the evaluation harness runs it. */
  readonly ticketId: string | null;
  /** The customer's latest message. */
  readonly text: string;
  readonly locale: KnowledgeLocale;
  /** Tell the model to answer in the message's own language, `locale` being the fallback. */
  readonly mirror?: boolean;
  /** The conversation so far, the latest message last. */
  readonly turns: readonly ConversationTurn[];
  /** The brand's confidence threshold for this channel. */
  readonly threshold: number;
  /**
   * M24-09: set when a connected system serves the assistant here. `lookUp` is
   * null when nothing proves who is asking.
   */
  readonly records?: { readonly lookUp: (() => Promise<AssistantRecords>) | null };
}

export type GenerateOutcome =
  | { readonly kind: 'answer'; readonly decision: Extract<AutoReplyDecision, { kind: 'answer' }> }
  | {
      readonly kind: 'handoff';
      readonly reason: AiPauseReason;
      readonly confidence: number | null;
      /** False for the customer's own request: the widget already says it, and there is no answer to replace. */
      readonly withMessage: boolean;
    };

export interface Generated {
  readonly outcome: GenerateOutcome;
  readonly chunks: readonly RetrievedChunk[];
  /** The records the model was shown, numbered after the chunks. */
  readonly records: readonly FoundForAssistant[];
  /** The model's text as it wrote it, confidence line and all; null when no model ran. */
  readonly rawAnswer: string | null;
  readonly callId: string | null;
  readonly model: string | null;
}

/** Null: a spent budget or no model; the assistant stays quiet and a person answers. */
export const generateAutoReply = async (
  deps: GenerateDeps,
  input: GenerateInput,
): Promise<Generated | null> => {
  if (asksForHuman(input.text)) {
    return {
      outcome: {
        kind: 'handoff',
        reason: 'customer_request',
        confidence: null,
        withMessage: false,
      },
      chunks: [],
      records: [],
      rawAnswer: null,
      callId: null,
      model: null,
    };
  }

  const [{ chunks, mode }, looked] = await Promise.all([
    deps.retriever.retrieve({
      brandId: input.brandId,
      query: input.text,
      audience: 'visitor',
      locale: input.locale,
      k: RETRIEVE_K,
    }),
    input.records?.lookUp?.() ?? NOT_LOOKED_UP,
  ]);
  if (chunks.length === 0 && input.records === undefined) {
    return {
      outcome: { kind: 'handoff', reason: 'low_confidence', confidence: 0, withMessage: true },
      chunks,
      records: [],
      rawAnswer: null,
      callId: null,
      model: null,
    };
  }
  const prompted: CustomerRecordsPrompt | undefined =
    input.records === undefined
      ? undefined
      : {
          records: looked.found.map(({ record }) => record),
          lookup: looked.lookup,
          ...(looked.recentOnlyDays === undefined ? {} : { recentOnlyDays: looked.recentOnlyDays }),
        };
  const recordIds = looked.found.map(
    ({ connectionId, record }) => `record:${connectionId}:${record.id}`,
  );

  let completion: Awaited<ReturnType<GenerateDeps['ai']['complete']>>;
  try {
    completion = await deps.ai.complete({
      brandId: input.brandId,
      feature: AUTO_REPLY_FEATURE,
      ticketId: input.ticketId,
      locale: input.locale,
      instructions: autoReplyInstructions(chunks, input.locale, prompted, {
        mirror: input.mirror ?? false,
      }),
      messages: autoReplyMessages(input.turns),
      sources: [...chunks.map((chunk) => chunk.chunkId), ...recordIds],
      maxTokens: AUTO_REPLY_MAX_TOKENS,
      temperature: 0.2,
    });
  } catch (error) {
    // DOMAIN-RULES §9 and REQUIREMENTS §4.7: a spent budget or no model means
    // the assistant stays quiet and a person answers; the visitor is never
    // told why. The refusal is already in `ai_calls`.
    if (error instanceof BudgetExceededError || error instanceof AiNotConfiguredError) {
      deps.log.info(
        { feature: AUTO_REPLY_FEATURE, brandId: input.brandId, reason: error.name },
        'auto-reply skipped',
      );
      return null;
    }
    throw error;
  }

  const decision = decideAutoReply({
    answer: completion.text,
    chunks: [
      ...chunks,
      ...recordIds.map((chunkId) => ({ chunkId, score: 0, locale: input.locale, record: true })),
    ],
    mode,
    locale: input.locale,
    threshold: input.threshold,
    offersRecords: input.records !== undefined,
  });
  return {
    outcome:
      decision.kind === 'answer'
        ? { kind: 'answer', decision }
        : {
            kind: 'handoff',
            // A question about their records that a failed system could not answer.
            reason:
              decision.reason === 'needs_records' && looked.lookup === 'incomplete'
                ? 'records_unavailable'
                : decision.reason,
            confidence: decision.confidence,
            withMessage: true,
          },
    chunks,
    records: looked.found,
    rawAnswer: completion.text,
    callId: completion.callId,
    model: completion.model,
  };
};
