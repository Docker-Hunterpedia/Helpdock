import { encryptSecret, type Keyring } from '@helpdock/config';
import { nextMessageSeq, uuidv7, widgetEmailCodes } from '@helpdock/db';
import { enqueueOutbox } from '@helpdock/jobs';
import {
  normaliseEmail,
  type WidgetEmailCodeConfirm,
  type WidgetEmailCodeRequest,
  type WidgetEmailCodeResult,
} from '@helpdock/schemas';
import { eq, sql } from 'drizzle-orm';
import { aiMeta } from '../ai/auto-reply/ai-meta.js';
import { isAiPaused, pauseAi, writeSystemEvent } from '../ai/auto-reply/ai-pause.js';
import { EMAIL_CONFIRMED_EVENT } from '../ai/auto-reply/auto-reply-events.js';
import {
  codesSpent,
  conversationCodeTotals,
  hasCodeAnswer,
  latestEmailStep,
} from '../ai/auto-reply/email-step.js';
import { liveCodeProof, openAddress } from '../ai/auto-reply/record-code-proof.js';
import type { RateLimiter, RateLimitRule } from '../auth/rate-limit.js';
import { enqueueTicketEvent, TICKET_EVENTS } from '../tickets/ticket-events.js';
import {
  addressDigests,
  CODE_ADDRESS_RULES,
  CODE_ATTEMPTS,
  CODE_IP_RULE,
  CODE_TTL_MS,
  CODE_VISITOR_RULE,
  CONVERSATION_CODE_LIMIT,
  CONVERSATION_WRONG_LIMIT,
  codeDigest,
  codeMatches,
  newCode,
  normaliseCode,
  PROOF_TTL_MS,
  unenterableCode,
} from './email-code.js';
import { endCode, endCodes, pendingCode, reserveAttempt } from './email-code.repository.js';
import { attachChatAddress } from './email-code-contact.js';
import { queueCodeEmail } from './email-code-email.js';
import type { TicketWithStatus } from './widget.repository.js';
import type { WidgetConversationsService } from './widget-conversations.service.js';
import { WidgetFailure } from './widget-failure.js';
import type { VisitorScope, WidgetGate, WidgetRequestFacts } from './widget-gate.js';

/**
 * A chat visitor proving their email with a one-time code (M24-13,
 * DOMAIN-RULES §22): the two routes behind the step the assistant offers.
 *
 * Asking for a code does the same work for every well-formed address and reads
 * nothing about it, so neither the answer nor its timing says whether anybody
 * is known by it. Both routes hold the ticket's row lock, so codes and guesses
 * in one conversation are counted one at a time.
 */

export interface WidgetEmailCodeDependencies {
  readonly gate: WidgetGate;
  readonly conversations: Pick<WidgetConversationsService, 'writable' | 'view'>;
  readonly keyring: Keyring;
  readonly limiter: Pick<RateLimiter, 'consume'>;
}

interface Step {
  /** The assistant is waiting for an address here. */
  readonly open: boolean;
  /** An answer proven by an earlier code is here, to be shown again. */
  readonly reconfirm: boolean;
}

type PendingRow = typeof widgetEmailCodes.$inferSelect;
type Outcome = WidgetEmailCodeResult['outcome'];

export class WidgetEmailCodeService {
  readonly #deps: WidgetEmailCodeDependencies;

  constructor(deps: WidgetEmailCodeDependencies) {
    this.#deps = deps;
  }

  request(
    brandId: string,
    facts: WidgetRequestFacts,
    conversationId: string,
    { email, locale }: WidgetEmailCodeRequest,
    now: Date = new Date(),
  ): Promise<WidgetEmailCodeResult> {
    return this.#locked(brandId, facts, conversationId, now, async (scope, entry, step) => {
      const address = normaliseEmail(email);
      if (!address.ok) {
        throw new WidgetFailure('invalid_payload');
      }
      const { tx, visitor } = scope;
      const { ticket } = entry;
      if (codesSpent(await conversationCodeTotals(tx, ticket.id))) {
        await this.#handOff(scope, entry, step, now);
        return 'handed_off';
      }
      await this.#throttle(CODE_VISITOR_RULE, visitor.id);
      await this.#throttle(CODE_IP_RULE, `${brandId}:${facts.ip ?? 'unknown'}`);
      // Over an address's limit nothing is sent and the answer is the same:
      // refusing would say that somebody had been asking for that address. The
      // row then holds a code that cannot be entered, so the address's limit
      // also bounds what anybody can guess at.
      const addressAllowed = await this.#addressAllows(`${brandId}:${address.value}`);

      await endCodes(tx, ticket.id, visitor.id, now);
      const id = uuidv7();
      const code = addressAllowed ? newCode() : unenterableCode();
      const expiresAt = new Date(now.getTime() + CODE_TTL_MS);
      const binding = { id, brandId, ticketId: ticket.id, visitorId: visitor.id };
      const [digest] = addressDigests(this.#deps.keyring, brandId, address.value);
      await tx.insert(widgetEmailCodes).values({
        ...binding,
        visitorContactId: visitor.verifiedContactId,
        ticketContactId: ticket.contactId,
        codeDigest: codeDigest(this.#deps.keyring, binding, code),
        addressEncrypted: encryptSecret(address.value, this.#deps.keyring),
        addressDigest: digest,
        expiresAt,
        createdAt: now,
      });
      if (addressAllowed) {
        await queueCodeEmail(tx, this.#deps.keyring, {
          brandId,
          to: address.value,
          code,
          expiresAt,
          locale,
        });
      }
      return 'sent';
    });
  }

  confirm(
    brandId: string,
    facts: WidgetRequestFacts,
    conversationId: string,
    body: WidgetEmailCodeConfirm,
    now: Date = new Date(),
  ): Promise<WidgetEmailCodeResult> {
    return this.#locked(brandId, facts, conversationId, now, async (scope, entry, step) => {
      const code = normaliseCode(body.code);
      if (code === null) {
        throw new WidgetFailure('invalid_payload');
      }
      const { tx, visitor } = scope;
      const { ticket } = entry;
      const pending = await pendingCode(tx, ticket.id, visitor.id);
      if (pending === undefined) {
        return 'expired';
      }
      if (
        pending.expiresAt <= now ||
        pending.visitorContactId !== visitor.verifiedContactId ||
        pending.ticketContactId !== ticket.contactId
      ) {
        await endCode(tx, pending.id, now);
        return 'expired';
      }
      const totals = await conversationCodeTotals(tx, ticket.id);
      if (totals.wrong >= CONVERSATION_WRONG_LIMIT) {
        await this.#handOff(scope, entry, step, now);
        return 'handed_off';
      }
      // Counted before it is checked, in one statement, so parallel guesses
      // cannot share an attempt; a right code gives it back below.
      const attempts = await reserveAttempt(tx, pending.id);
      if (attempts === undefined) {
        return 'exhausted';
      }
      const binding = {
        id: pending.id,
        brandId,
        ticketId: ticket.id,
        visitorId: visitor.id,
      };
      if (!codeMatches(this.#deps.keyring, binding, code, pending.codeDigest)) {
        return this.#refused(scope, entry, step, { pending, attempts, totals, now });
      }
      await this.#prove(scope, entry, step, pending, now);
      return 'confirmed';
    });
  }

  async #refused(
    scope: VisitorScope,
    entry: TicketWithStatus,
    step: Step,
    {
      pending,
      attempts,
      totals,
      now,
    }: {
      readonly pending: PendingRow;
      readonly attempts: number;
      readonly totals: { readonly codes: number; readonly wrong: number };
      readonly now: Date;
    },
  ): Promise<Outcome> {
    const conversationOut = totals.wrong + 1 >= CONVERSATION_WRONG_LIMIT;
    if (!conversationOut && attempts < CODE_ATTEMPTS) {
      return 'wrong';
    }
    await endCode(scope.tx, pending.id, now);
    if (conversationOut || totals.codes >= CONVERSATION_CODE_LIMIT) {
      await this.#handOff(scope, entry, step, now);
      return 'handed_off';
    }
    return 'exhausted';
  }

  /** The proof, the contact where it may carry the address, the line, and the waiting question. */
  async #prove(
    scope: VisitorScope,
    { ticket }: TicketWithStatus,
    step: Step,
    pending: PendingRow,
    now: Date,
  ): Promise<void> {
    const { tx, visitor } = scope;
    const { brandId } = pending;
    await endCodes(tx, ticket.id, visitor.id, now, pending.id);
    await tx
      .update(widgetEmailCodes)
      .set({
        wrongAttempts: sql`${widgetEmailCodes.wrongAttempts} - 1`,
        confirmedAt: now,
        proofExpiresAt: new Date(now.getTime() + PROOF_TTL_MS),
      })
      .where(eq(widgetEmailCodes.id, pending.id));
    const address =
      pending.addressEncrypted === null
        ? null
        : openAddress(pending.addressEncrypted, this.#deps.keyring);
    if (address !== null && ticket.contactId !== null) {
      await attachChatAddress(tx, {
        brandId,
        ticketId: ticket.id,
        contactId: ticket.contactId,
        address,
      });
    }
    // Read before the line below, which becomes the latest step.
    const waiting = step.open && (await latestEmailStep(tx, ticket.id)) !== 'email_confirmed';
    await writeSystemEvent(tx, brandId, ticket, visitor.id, {
      meta: aiMeta('email_confirmed'),
      key: 'emailConfirmed',
      values: {},
    });
    if (waiting) {
      await enqueueOutbox(tx, {
        brandId,
        event: EMAIL_CONFIRMED_EVENT,
        payload: { ticketId: ticket.id, codeId: pending.id },
      });
    }
    await enqueueTicketEvent(tx, brandId, TICKET_EVENTS.updated, {
      ticketId: ticket.id,
      departmentId: ticket.departmentId,
    });
  }

  /** The conversation has no codes left: a person takes it, if the assistant still had it. */
  async #handOff(
    { tx, visitor }: VisitorScope,
    { ticket }: TicketWithStatus,
    step: Step,
    now: Date,
  ): Promise<void> {
    if (!step.open) {
      return;
    }
    const paused = await pauseAi(tx, {
      brandId: ticket.brandId,
      ticketId: ticket.id,
      reason: 'needs_records',
      at: now,
      actorId: visitor.id,
    });
    if (paused !== undefined) {
      await enqueueTicketEvent(tx, ticket.brandId, TICKET_EVENTS.updated, {
        ticketId: paused.id,
        departmentId: paused.departmentId,
      });
    }
  }

  /**
   * Behind the gate, with the conversation writable, its ticket locked and the
   * step open; the answer carries the conversation as it then is.
   */
  #locked(
    brandId: string,
    facts: WidgetRequestFacts,
    conversationId: string,
    now: Date,
    act: (scope: VisitorScope, entry: TicketWithStatus, step: Step) => Promise<Outcome>,
  ): Promise<WidgetEmailCodeResult> {
    return this.#deps.gate.visitor(brandId, facts, { write: true }, async (scope) => {
      const entry = await this.#deps.conversations.writable(scope, conversationId);
      await nextMessageSeq(scope.tx, entry.ticket.id);
      const step = await this.#step(scope, entry, now);
      if (!step.open && !step.reconfirm) {
        throw new WidgetFailure('read_only');
      }
      const outcome = await act(scope, entry, step);
      return { outcome, conversation: await this.#deps.conversations.view(scope, entry, now) };
    });
  }

  async #step(
    { tx, visitor }: VisitorScope,
    { ticket, status }: TicketWithStatus,
    now: Date,
  ): Promise<Step> {
    // A signed-in visitor is proven already, and is never asked.
    if (ticket.channel !== 'chat' || visitor.verifiedContactId !== null) {
      return { open: false, reconfirm: false };
    }
    const latest = await latestEmailStep(tx, ticket.id);
    const waiting = status.systemState !== 'closed' && !isAiPaused(ticket, now) && latest !== null;
    const open =
      waiting &&
      (latest !== 'email_confirmed' ||
        (await liveCodeProof(tx, {
          ticketId: ticket.id,
          visitorId: visitor.id,
          keyring: this.#deps.keyring,
          now,
        })) === null);
    return { open, reconfirm: await hasCodeAnswer(tx, ticket.id, visitor.id) };
  }

  async #throttle(rule: RateLimitRule, subject: string): Promise<void> {
    if (!(await this.#deps.limiter.consume(rule, subject))) {
      throw new WidgetFailure('rate_limited');
    }
  }

  /** Every rule is charged, so neither window is skipped by the other. */
  async #addressAllows(subject: string): Promise<boolean> {
    const allowed = await Promise.all(
      CODE_ADDRESS_RULES.map((rule) => this.#deps.limiter.consume(rule, subject)),
    );
    return allowed.every(Boolean);
  }
}
