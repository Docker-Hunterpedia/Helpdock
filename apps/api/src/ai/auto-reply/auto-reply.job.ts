import {
  type Ai,
  AUTO_REPLY_HISTORY_TURNS,
  asksForHuman,
  detectLocale,
  type KnowledgeLocale,
  offersMoreLanguages,
  withoutMarkers,
} from '@helpdock/ai';
import type { Keyring } from '@helpdock/config';
import {
  type Db,
  type DbTransaction,
  type ExternalConnectionRow,
  nextMessageSeq,
  type TicketMessage as TicketMessageRow,
} from '@helpdock/db';
import { storedTextLocale } from '@helpdock/i18n/registry';
import { createI18n } from '@helpdock/i18n/server';
import {
  type AiAutoReplyPayload,
  aiAutoReplyJob,
  claimReceipt,
  idempotencyKeyFor,
  isLastAttempt,
  type JobLogger,
  parseJobPayload,
} from '@helpdock/jobs';
import { type Job, UnrecoverableError } from 'bullmq';
import type { RetrievedChunk, Retriever } from '../../knowledge/retrieval/retrieve.js';
import { withSystemJob } from '../../tenant/system-job.js';
import type { LifecycleResponseEvent } from '../../tickets/lifecycle/hooks.js';
import type { ReplyDeliveryHook } from '../../tickets/reply-delivery.hook.js';
import { writeTicketActivity } from '../../tickets/ticket-activity.js';
import { enqueueTicketEvent, TICKET_EVENTS } from '../../tickets/ticket-events.js';
import { TicketRepository } from '../../tickets/tickets.repository.js';
import { CODE_ATTEMPTS } from '../../widget/email-code.js';
import { pendingCode } from '../../widget/email-code.repository.js';
import {
  aiMeta,
  isRecordCitation,
  readAiMeta,
  type StoredAiMeta,
  type StoredCitation,
} from './ai-meta.js';
import { isAiPaused, pauseAi } from './ai-pause.js';
import { answerBody } from './answer-body.js';
import { AutoReplyRepository, type ConversationRow } from './auto-reply.repository.js';
import { type Generated, generateAutoReply } from './auto-reply-generate.js';
import type { AutoReplySettings, AutoReplySettingsReader } from './auto-reply-settings.js';
import {
  codesSpent,
  conversationCodeTotals,
  isSignedIn,
  latestEmailStep,
  searchesByEmail,
} from './email-step.js';
import { liveCodeProof } from './record-code-proof.js';
import {
  type AssistantRecords,
  assistantConnections,
  connectionsSearchableBy,
  type FoundForAssistant,
  lookUpForAssistant,
  type RecordLookups,
} from './record-lookup.js';
import {
  type CustomerProof,
  ownerOf,
  ownsRecords,
  proveCustomer,
  writerOf,
} from './record-proof.js';
import { isRecordAnswer } from './record-visibility.js';

/**
 * `ai.auto_reply` (M7-06, REQUIREMENTS §4.7, DOMAIN-RULES §5 and §9): one
 * customer message answered from public knowledge, or the conversation handed
 * to the team.
 *
 * ```
 * brand tx      still open, not paused, channel on, still the newest message?
 * no tx         asks for a person?   → handoff (customer_request)
 *               retrieve (audience visitor), look up the proven customer's records
 *               → complete → validate → confidence
 *               budget spent / no model → stop, silently
 * brand tx      receipt · lock the ticket · paused or superseded now? → stop
 *               answer: AI message, first response (§3.1), channel delivery
 *               handoff: the brand's handoff text, pause, channel delivery
 * ```
 *
 * The model call (`auto-reply-generate.ts`) runs outside any transaction, so
 * a slow provider holds no lock. That is why the pause is read twice: the
 * second read is under the ticket's row lock, which a staff reply and the
 * widget's "Talk to a human" take too, so a job that fires late — after a
 * handoff, an agent's reply or a newer message — sends nothing (DOMAIN-RULES
 * §9: "checked immediately before every send").
 *
 * M24-13: in a chat with no proof, `NEEDS_RECORDS` asks for the visitor's email
 * instead of handing off. Confirming the emailed code runs the job again with
 * `proofId`; that run looks the records up first and says so when there are none.
 *
 * M24-09 reads the proof of who is asking twice too (`record-proof.ts`): an
 * answer that had records, or earlier answers from records, in its prompt is
 * dropped when the proof under the lock is gone or is somebody else's.
 */

export const AUTO_REPLY_ACTOR = 'ai:auto_reply';

export interface AutoReplyDeps {
  readonly db: Db;
  readonly ai: Pick<Ai, 'complete'>;
  readonly retriever: Retriever;
  /** M24-09: the connected systems. */
  readonly lookups: RecordLookups;
  /** M24-13: opens the address a chat proof holds. */
  readonly keyring: Keyring;
  /** M24-13: whether the brand is at its ceiling of wrong code entries. */
  readonly codesClosed: (brandId: string) => Promise<boolean>;
  /** M24-13: whether the brand or the install can send a code at all. */
  readonly canEmail: (tx: DbTransaction, brandId: string) => Promise<boolean>;
  readonly settings: AutoReplySettingsReader;
  /** Email and Telegram carry the message, exactly as they carry an agent's reply. */
  readonly delivery: Pick<ReplyDeliveryHook, 'onStaffPublicReply'>;
  /** M3-02's response clock: `SlaLifecycleHooks.onResponded`. */
  readonly responded: (tx: DbTransaction, event: LifecycleResponseEvent) => Promise<void>;
  readonly log: JobLogger;
  readonly now?: () => Date;
}

interface Prepared {
  readonly conversation: ConversationRow;
  readonly messageSeq: number;
  readonly text: string;
  readonly locale: KnowledgeLocale;
  /** The brand's default language, for a text the brand wrote in two languages only. */
  readonly fallbackLocale: KnowledgeLocale;
  /** The brand offers more than English and Arabic: the model mirrors the message. */
  readonly mirror: boolean;
  readonly settings: AutoReplySettings;
  readonly turns: readonly { from: 'customer' | 'assistant'; text: string }[];
  /** The connections that serve the assistant for this ticket's department. */
  readonly connections: readonly ExternalConnectionRow[];
  /** Who the message proves is asking; only worked out when a connection serves. */
  readonly proof: CustomerProof | null;
  /** An earlier answer from this customer's records is among the turns. */
  readonly recordsInTurns: boolean;
}

const repository = new AutoReplyRepository();
const tickets = new TicketRepository();

export const createAutoReplyProcessor =
  (deps: AutoReplyDeps) =>
  (job: Job): Promise<void> | null => {
    if (job.name !== aiAutoReplyJob.name) {
      return null;
    }
    let payload: AiAutoReplyPayload;
    try {
      payload = parseJobPayload(aiAutoReplyJob, job.data);
    } catch (error) {
      throw new UnrecoverableError(error instanceof Error ? error.message : String(error));
    }
    const jobId = job.id ?? aiAutoReplyJob.name;
    return runAutoReply(deps, payload, jobId).catch(async (error: unknown) => {
      if (isLastAttempt(aiAutoReplyJob, job, error)) {
        await giveUp(deps, payload, jobId, deps.now?.() ?? new Date());
      }
      throw error;
    });
  };

export const runAutoReply = async (
  deps: AutoReplyDeps,
  payload: AiAutoReplyPayload,
  jobId: string,
): Promise<void> => {
  const now = deps.now ?? (() => new Date());
  const prepared = await withSystemJob(deps.db, payload.brandId, jobId, (tx) =>
    prepare(tx, deps, payload, now()),
  );
  if (prepared === null) {
    await giveUp(deps, payload, jobId, now());
    return;
  }

  const { connections, proof } = prepared;
  let looked: Promise<AssistantRecords> | undefined;
  const lookUp =
    proof === null
      ? null
      : () => {
          looked ??= lookUpForAssistant({
            db: deps.db,
            lookups: deps.lookups,
            brandId: payload.brandId,
            jobId,
            connections: connectionsSearchableBy(connections, proof),
            proof,
            text: prepared.text,
          });
          return looked;
        };
  // Just proven by a code and nothing found: that is the answer, with no model asked.
  if (
    payload.proofId !== undefined &&
    lookUp !== null &&
    proof !== null &&
    !asksForHuman(prepared.text) &&
    connectionsSearchableBy(connections, proof).length > 0
  ) {
    const records = await lookUp();
    if (records.lookup === 'complete' && records.found.length === 0) {
      const { recentOnlyDays } = records;
      await sendNoRecords(deps, { payload, jobId, prepared, proof, now, recentOnlyDays });
      return;
    }
  }
  const generated = await generateAutoReply(deps, {
    brandId: payload.brandId,
    ticketId: payload.ticketId,
    text: prepared.text,
    locale: prepared.locale,
    mirror: prepared.mirror,
    turns: prepared.turns,
    threshold: prepared.settings.threshold,
    ...(connections.length === 0 ? {} : { records: { lookUp } }),
  });
  if (generated === null) {
    await giveUp(deps, payload, jobId, now());
    return;
  }

  await underTicketLock(deps, { payload, jobId, prepared, now }, (tx, conversation, at) =>
    send(tx, deps, { payload, prepared, generated, conversation, at }),
  );
};

/**
 * The second half of a run: once, with the ticket locked, and only if nothing
 * since the first half took the conversation away.
 */
const underTicketLock = async (
  deps: AutoReplyDeps,
  {
    payload,
    jobId,
    prepared,
    now,
  }: {
    readonly payload: AiAutoReplyPayload;
    readonly jobId: string;
    readonly prepared: Prepared;
    readonly now: () => Date;
  },
  write: (tx: DbTransaction, conversation: ConversationRow, at: Date) => Promise<void>,
): Promise<void> => {
  await withSystemJob(deps.db, payload.brandId, jobId, async (tx) => {
    if (!(await claimReceipt(tx, idempotencyKeyFor(aiAutoReplyJob, payload, jobId)))) {
      return;
    }
    await nextMessageSeq(tx, payload.ticketId);
    const current = await repository.conversation(tx, payload.ticketId);
    const at = now();
    if (
      current === undefined ||
      !answerable(current, at) ||
      (await movedOn(tx, payload, prepared.messageSeq))
    ) {
      deps.log.info(
        { job: aiAutoReplyJob.name, ticketId: payload.ticketId },
        'auto-reply dropped: the conversation was handed off or moved on before it could send',
      );
      return;
    }
    await repository.markEligible(tx, payload.ticketId, at);
    await write(tx, current, at);
  });
};

/**
 * "I found no orders for this email", or "none from the last 60 days" when a shop
 * shows no further back. It is from the records of that address, so only its
 * owner reads it, and it is neither an answer nor a first response.
 */
const sendNoRecords = async (
  deps: AutoReplyDeps,
  {
    payload,
    jobId,
    prepared,
    proof,
    now,
    recentOnlyDays,
  }: {
    readonly payload: AiAutoReplyPayload;
    readonly jobId: string;
    readonly prepared: Prepared;
    readonly proof: CustomerProof;
    readonly now: () => Date;
    readonly recentOnlyDays: number | undefined;
  },
): Promise<void> => {
  const searched = connectionsSearchableBy(prepared.connections, proof);
  const noun = searched.every((connection) => connection.kind !== 'custom') ? 'Orders' : 'Records';
  const t = createI18n({ lng: prepared.locale }).getFixedT(prepared.locale, 'ticket');
  const wording =
    recentOnlyDays === undefined
      ? t(`system.aiNo${noun}ForEmail`)
      : t(`system.aiNoRecent${noun}ForEmail`, { days: recentOnlyDays });

  await underTicketLock(deps, { payload, jobId, prepared, now }, async (tx, conversation) => {
    const at = now();
    if (!(await stillProven(tx, deps, conversation, payload.messageId, prepared, at))) {
      await handToTeam(tx, payload, at);
      return;
    }
    const body = answerBody(wording, [], prepared.locale);
    await writeAiMessage(tx, deps, conversation, {
      html: body.html,
      text: body.text,
      meta: aiMeta('email_no_records', {
        answer: wording,
        recordsFor: ownerOf(proof),
        answers: payload.messageId,
      }),
    });
    await enqueueTicketEvent(tx, payload.brandId, TICKET_EVENTS.updated, {
      ticketId: conversation.ticket.id,
      departmentId: conversation.ticket.departmentId,
    });
  });
};

/**
 * Whether the message is no longer this run's to answer: something newer took
 * its place, or another run has replied to it (a confirmed code queues a run
 * for a message whose own job may still be waiting).
 */
const movedOn = async (
  tx: DbTransaction,
  { ticketId, messageId, proofId }: AiAutoReplyPayload,
  seq: number,
): Promise<boolean> => {
  if (proofId === undefined) {
    return (
      (await repository.answered(tx, ticketId, messageId)) ||
      (await repository.supersededAfter(tx, ticketId, seq))
    );
  }
  // The run for a confirmed code may answer an older message. Only a person's
  // reply takes it away, or a newer message still waiting for its own job.
  const latest = await repository.latestCustomerMessage(tx, ticketId);
  return (
    (await repository.answered(tx, ticketId, messageId, { afresh: true })) ||
    (await repository.staffRepliedAfter(tx, ticketId, seq)) ||
    (latest !== undefined &&
      latest.seq > seq &&
      !(await repository.answered(tx, ticketId, latest.id)))
  );
};

/**
 * "Email confirmed" is never followed by silence: a confirmed run that cannot
 * answer hands the conversation to the team.
 */
export const handToTeam = async (
  tx: DbTransaction,
  { brandId, ticketId }: Pick<AiAutoReplyPayload, 'brandId' | 'ticketId'>,
  at: Date,
): Promise<void> => {
  const paused = await pauseAi(tx, {
    brandId,
    ticketId,
    reason: 'needs_records',
    at,
    actorId: AUTO_REPLY_ACTOR,
  });
  if (paused !== undefined) {
    await enqueueTicketEvent(tx, brandId, TICKET_EVENTS.updated, {
      ticketId: paused.id,
      departmentId: paused.departmentId,
    });
  }
};

/** {@link handToTeam} for a confirmed run that stops before it takes the ticket's lock. */
const giveUp = async (
  deps: AutoReplyDeps,
  payload: AiAutoReplyPayload,
  jobId: string,
  at: Date,
): Promise<void> => {
  if (payload.proofId === undefined) {
    return;
  }
  await withSystemJob(deps.db, payload.brandId, jobId, async (tx) => {
    await nextMessageSeq(tx, payload.ticketId);
    const current = await repository.conversation(tx, payload.ticketId);
    const message = await repository.message(tx, payload.messageId);
    if (
      current !== undefined &&
      message !== undefined &&
      answerable(current, at) &&
      !(await movedOn(tx, payload, message.seq))
    ) {
      await handToTeam(tx, payload, at);
    }
  });
};

const answerable = ({ ticket, status }: ConversationRow, at: Date): boolean =>
  status.systemState !== 'closed' &&
  ticket.mergedIntoId === null &&
  ticket.deletedAt === null &&
  !isAiPaused(ticket, at);

const prepare = async (
  tx: DbTransaction,
  deps: AutoReplyDeps,
  payload: AiAutoReplyPayload,
  at: Date,
): Promise<Prepared | null> => {
  const conversation = await repository.conversation(tx, payload.ticketId);
  if (conversation === undefined || !answerable(conversation, at)) {
    return null;
  }
  const settings = await deps.settings(tx, payload.brandId, conversation.ticket.channel);
  if (settings === null) {
    return null;
  }
  const message = await repository.message(tx, payload.messageId);
  if (
    message === undefined ||
    message.ticketId !== payload.ticketId ||
    message.kind !== 'public' ||
    message.authorType !== 'contact' ||
    message.bodyText.trim() === '' ||
    (await movedOn(tx, payload, message.seq))
  ) {
    return null;
  }
  const turns = await repository.turns(tx, payload.ticketId, message.seq, AUTO_REPLY_HISTORY_TURNS);
  const { ticket } = conversation;
  const connections = await assistantConnections(tx, ticket.departmentId);
  const proof =
    connections.length === 0
      ? null
      : await proveCustomer(tx, { ticket, message }, { keyring: deps.keyring, now: at });
  // The run for a confirmed code answers under that proof or not at all.
  if (payload.proofId !== undefined && proof?.code?.id !== payload.proofId) {
    return null;
  }
  // An answer from records is shown to the model again only to the same customer,
  // and the request for an email is the widget's business, not the model's.
  const shown = turns.filter(
    (turn) => mayShow(turn, proof) && readAiMeta(turn.aiMeta)?.kind !== 'email_offer',
  );
  const languages = await repository.languages(tx, payload.brandId, ticket.contactId);
  return {
    conversation,
    messageSeq: message.seq,
    text: message.bodyText,
    locale: detectLocale(message.bodyText, {
      offered: languages.offered,
      preferred: [languages.contact, languages.fallback],
    }),
    fallbackLocale: languages.fallback,
    mirror: offersMoreLanguages(languages.offered),
    settings,
    turns: shown.map((turn) => ({
      from: turn.authorType === 'ai' ? 'assistant' : 'customer',
      text: turn.bodyText,
    })),
    connections,
    proof,
    recordsInTurns: shown.some((turn) => isRecordAnswer(turn.aiMeta)),
  };
};

const mayShow = (turn: TicketMessageRow, proof: CustomerProof | null): boolean => {
  const owner = readAiMeta(turn.aiMeta)?.recordsFor;
  return !isRecordAnswer(turn.aiMeta) || ownsRecords(proof, owner);
};

/**
 * Under the ticket's lock: whether the customer the records were looked up for
 * is still the one the conversation proves.
 */
const stillProven = async (
  tx: DbTransaction,
  { keyring }: AutoReplyDeps,
  conversation: ConversationRow,
  messageId: string,
  { proof }: Prepared,
  at: Date,
): Promise<boolean> => {
  const message = await repository.message(tx, messageId);
  const now =
    message === undefined
      ? null
      : await proveCustomer(tx, { ticket: conversation.ticket, message }, { keyring, now: at });
  return proof !== null && ownsRecords(now, ownerOf(proof)) && now?.value === proof.value;
};

/**
 * Under the ticket's lock: whether every connection a record came from still
 * serves the assistant for the ticket's department, unchanged by an admin.
 * `config_version` moves on their changes, not on a look-up's status write.
 */
const stillServing = async (
  tx: DbTransaction,
  { ticket }: ConversationRow,
  { connections }: Prepared,
  { records }: Generated,
): Promise<boolean> => {
  if (records.length === 0) {
    return true;
  }
  const now = new Map(
    (await assistantConnections(tx, ticket.departmentId)).map((row) => [row.id, row.configVersion]),
  );
  const asked = new Map(connections.map((row) => [row.id, row.configVersion]));
  return records.every(({ connectionId }) => now.get(connectionId) === asked.get(connectionId));
};

/** Whether anything only the proven customer may read went into the prompt. */
const usedRecords = ({ recordsInTurns, connections, proof }: Prepared): boolean =>
  proof !== null && (recordsInTurns || connectionsSearchableBy(connections, proof).length > 0);

type Handoff = Pick<
  Extract<Generated['outcome'], { kind: 'handoff' }>,
  'reason' | 'confidence' | 'withMessage'
>;

interface SendInput {
  readonly payload: AiAutoReplyPayload;
  readonly prepared: Prepared;
  readonly generated: Generated;
  readonly conversation: ConversationRow;
  readonly at: Date;
}

const send = async (tx: DbTransaction, deps: AutoReplyDeps, input: SendInput): Promise<void> => {
  const { payload, prepared, generated, conversation, at } = input;
  const { outcome } = generated;
  const common = {
    callId: generated.callId,
    model: generated.model,
    threshold: prepared.settings.threshold,
  };

  const fromRecords = usedRecords(prepared);
  // Not sent, and nothing of it kept in the thread.
  const unproven =
    outcome.kind === 'answer' &&
    ((fromRecords &&
      !(await stillProven(tx, deps, conversation, payload.messageId, prepared, at))) ||
      !(await stillServing(tx, conversation, prepared, generated)));

  if (outcome.kind === 'answer' && !unproven) {
    const citations = citationsOf(outcome.decision.citations, generated.chunks, generated.records);
    const answer = withoutMarkers(
      outcome.decision.text,
      new Set(citations.filter(isRecordCitation).map(({ marker }) => marker)),
    );
    const body = answerBody(answer, citations, prepared.locale);
    await writeAiMessage(tx, deps, conversation, {
      html: body.html,
      text: body.text,
      meta: aiMeta('answer', {
        ...common,
        answers: payload.messageId,
        answer,
        confidence: outcome.decision.confidence,
        citations,
        ...(fromRecords && prepared.proof !== null ? { recordsFor: ownerOf(prepared.proof) } : {}),
      }),
    });
    await repository.markAnswered(tx, payload.ticketId, at);
    await deps.responded(tx, {
      brandId: payload.brandId,
      ticket: conversation.ticket,
      status: conversation.status,
      at,
      by: 'ai',
    });
    return;
  }

  const handoff: Handoff =
    outcome.kind === 'handoff'
      ? outcome
      : { reason: 'needs_records', confidence: null, withMessage: true };
  const asksForRecords =
    outcome.kind === 'handoff' && outcome.reason === 'needs_records' && prepared.proof === null;
  if (asksForRecords && (await leftToTheCode(tx, deps, conversation, payload.messageId, at))) {
    return;
  }
  // Only the model's own "I need the records" offers the step, and never to
  // somebody already proven, so a proof that finds it again hands off.
  if (asksForRecords && (await mayOfferEmail(tx, deps, conversation, payload, prepared))) {
    await offerEmail(tx, deps, conversation, prepared, { ...common, answers: payload.messageId });
    return;
  }
  if (handoff.withMessage) {
    const wording =
      handoff.reason === 'records_unavailable'
        ? createI18n({ lng: prepared.locale }).getFixedT(
            prepared.locale,
            'ticket',
          )('system.aiRecordsUnavailable')
        : prepared.settings.handoffMessage(
            storedTextLocale(prepared.locale, prepared.fallbackLocale),
          );
    const body = answerBody(wording, [], prepared.locale);
    await writeAiMessage(tx, deps, conversation, {
      html: body.html,
      text: body.text,
      meta: aiMeta('handoff', {
        ...common,
        answers: payload.messageId,
        answer: wording,
        confidence: handoff.confidence,
        reason: handoff.reason,
      }),
    });
  }
  await pauseAi(tx, {
    brandId: payload.brandId,
    ticketId: payload.ticketId,
    reason: handoff.reason,
    at,
    actorId: AUTO_REPLY_ACTOR,
    ...(handoff.confidence === null
      ? {}
      : { confidence: handoff.confidence, threshold: prepared.settings.threshold }),
  });
  await enqueueTicketEvent(tx, payload.brandId, TICKET_EVENTS.updated, {
    ticketId: conversation.ticket.id,
    departmentId: conversation.ticket.departmentId,
  });
};

/**
 * Whether a message that needs records is the code's to deal with, so nothing
 * is said about it: a code is waiting to be entered, and the field stays, or one
 * was entered while this run was away, and the confirmed run answers.
 */
const leftToTheCode = async (
  tx: DbTransaction,
  deps: AutoReplyDeps,
  { ticket }: ConversationRow,
  messageId: string,
  at: Date,
): Promise<boolean> => {
  const message = await repository.message(tx, messageId);
  const writer = message === undefined ? null : await writerOf(tx, { ticket, message });
  if (writer === null) {
    return false;
  }
  const code = await pendingCode(tx, ticket.id, writer);
  if (code !== undefined && code.expiresAt > at && code.wrongAttempts < CODE_ATTEMPTS) {
    return true;
  }
  const proof = await liveCodeProof(tx, {
    ticketId: ticket.id,
    visitorId: writer,
    keyring: deps.keyring,
    now: at,
  });
  return proof !== null;
};

/**
 * A chat whose writer is not signed in, a connection that can be asked about an
 * address, somewhere to send a code from, codes left in this conversation, and a
 * brand not at its ceiling of wrong entries. A request that was ignored, or that
 * ended in "no records", is not made again: a person takes it.
 */
const mayOfferEmail = async (
  tx: DbTransaction,
  deps: AutoReplyDeps,
  { ticket }: ConversationRow,
  payload: AiAutoReplyPayload,
  { connections }: Prepared,
): Promise<boolean> => {
  if (ticket.channel !== 'chat' || ticket.contactId === null || !searchesByEmail(connections)) {
    return false;
  }
  const step = await latestEmailStep(tx, ticket.id);
  if (step === 'email_offer' || step === 'email_no_records') {
    return false;
  }
  if (await deps.codesClosed(payload.brandId)) {
    return false;
  }
  const message = await repository.message(tx, payload.messageId);
  const writer = message === undefined ? null : await writerOf(tx, { ticket, message });
  return (
    writer !== null &&
    !(await isSignedIn(tx, writer)) &&
    !codesSpent(await conversationCodeTotals(tx, ticket.id)) &&
    (await deps.canEmail(tx, payload.brandId))
  );
};

/** Asks for the address. It does not pause the assistant and answers nothing yet. */
const offerEmail = async (
  tx: DbTransaction,
  deps: AutoReplyDeps,
  conversation: ConversationRow,
  { locale }: Prepared,
  call: Pick<StoredAiMeta, 'callId' | 'model' | 'threshold' | 'answers'>,
): Promise<void> => {
  const wording = createI18n({ lng: locale }).getFixedT(locale, 'ticket')('system.aiEmailOffer');
  const body = answerBody(wording, [], locale);
  await writeAiMessage(tx, deps, conversation, {
    html: body.html,
    text: body.text,
    meta: aiMeta('email_offer', { ...call, answer: wording }),
  });
  await enqueueTicketEvent(tx, conversation.ticket.brandId, TICKET_EVENTS.updated, {
    ticketId: conversation.ticket.id,
    departmentId: conversation.ticket.departmentId,
  });
};

const citationsOf = (
  cited: readonly { marker: number; chunkId: string }[],
  chunks: readonly RetrievedChunk[],
  records: readonly FoundForAssistant[],
): StoredCitation[] =>
  cited.flatMap(({ marker, chunkId }): StoredCitation[] => {
    // The sources are numbered chunks first, then records, as the model saw them.
    const found = records[marker - chunks.length - 1];
    if (found !== undefined) {
      const { connectionId, connectionName, connectionKind, record } = found;
      return [
        {
          marker,
          record: {
            connectionId,
            connectionName,
            connectionKind,
            type: record.type,
            title: record.title,
          },
        },
      ];
    }
    const chunk = chunks.find((candidate) => candidate.chunkId === chunkId);
    return chunk === undefined
      ? []
      : [
          {
            marker,
            chunkId,
            title: chunk.title === '' ? chunk.sourceName : chunk.title,
            url: chunk.url,
            articleId: chunk.articleId,
            visibility: chunk.visibility,
          },
        ];
  });

/** The AI-authored public row, its activity, and the events that carry it to every channel. */
const writeAiMessage = async (
  tx: DbTransaction,
  deps: AutoReplyDeps,
  { ticket }: ConversationRow,
  message: { html: string; text: string; meta: StoredAiMeta },
): Promise<void> => {
  const seq = await tickets.nextSeq(tx, ticket.id);
  const row = await tickets.insertMessage(tx, {
    brandId: ticket.brandId,
    ticketId: ticket.id,
    departmentId: ticket.departmentId,
    seq,
    kind: 'ai',
    authorType: 'ai',
    authorId: AUTO_REPLY_ACTOR,
    bodyHtml: message.html,
    bodyText: message.text,
    channel: ticket.channel,
    aiMeta: message.meta,
  });
  await writeTicketActivity(tx, {
    brandId: ticket.brandId,
    ticketId: ticket.id,
    departmentId: ticket.departmentId,
    actor: { actorType: 'system', actorId: AUTO_REPLY_ACTOR, via: 'ai' },
    action: 'ticket.replied',
    to: { messageId: row.id, seq },
  });
  await tickets.updateTicket(tx, ticket.id, {});
  // The widget hears it through `ticket.replied`; email and Telegram queue
  // their delivery here, in this transaction, as for an agent's reply.
  await deps.delivery.onStaffPublicReply(tx, {
    brandId: ticket.brandId,
    ticket,
    messageId: row.id,
  });
  await enqueueTicketEvent(tx, ticket.brandId, TICKET_EVENTS.replied, {
    ticketId: ticket.id,
    departmentId: ticket.departmentId,
    messageId: row.id,
    seq,
    kind: 'ai',
  });
};
