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
import { liveCodeProof } from '../ai/auto-reply/record-code-proof.js';
import type { RateLimiter, RateLimitRule } from '../auth/rate-limit.js';
import type { Logger } from '../logging/logger.js';
import { enqueueTicketEvent, TICKET_EVENTS } from '../tickets/ticket-events.js';
import {
  addressDigests,
  CODE_ADDRESS_DAY_RULE,
  CODE_ADDRESS_IP_RULE,
  CODE_ADDRESS_RULE,
  CODE_ADDRESS_VISITOR_RULE,
  CODE_ATTEMPTS,
  CODE_BRAND_DAY_RULE,
  CODE_BRAND_RULE,
  CODE_IP_RULE,
  CODE_TTL_MS,
  CODE_VISITOR_RULE,
  CODE_WRONG_BRAND_RULE,
  CODE_WRONG_IP_RULE,
  CONVERSATION_CODE_LIMIT,
  CONVERSATION_WRONG_LIMIT,
  codeDigest,
  codeMatches,
  limitedAddress,
  newCode,
  normaliseCode,
  PROOF_TTL_MS,
  unenterableCode,
} from './email-code.js';
import { endCode, endCodes, pendingCode, reserveAttempt } from './email-code.repository.js';
import { queueCodeEmail } from './email-code-email.js';
import type { TicketWithStatus } from './widget.repository.js';
import type { WidgetConversationsService } from './widget-conversations.service.js';
import { WidgetFailure } from './widget-failure.js';
import type { VisitorScope, WidgetGate, WidgetRequestFacts } from './widget-gate.js';
import { offeredLocale } from './widget-settings.repository.js';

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
  readonly limiter: Pick<RateLimiter, 'consume' | 'reserve' | 'first'>;
  readonly log: Pick<Logger, 'warn'>;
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
      // Over a limit nothing is sent and the answer is the same: refusing would
      // say that somebody had been asking for that address. The row then holds
      // a code that cannot be entered, so the limits also bound what anybody
      // can guess at.
      const sends = await this.#mayEmail(brandId, facts.ip, visitor.id, address.value);

      await endCodes(tx, ticket.id, visitor.id, now);
      const id = uuidv7();
      const code = sends ? newCode() : unenterableCode();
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
      if (sends) {
        await queueCodeEmail(tx, this.#deps.keyring, {
          brandId,
          to: address.value,
          code,
          expiresAt,
          locale: offeredLocale(scope.brand, locale),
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
      // Counted before it is checked, so parallel guesses cannot share an
      // attempt; a right code gives each count back below.
      const refund = await this.#reserveWrongEntry(brandId, facts.ip);
      if (refund === null) {
        await endCode(tx, pending.id, now);
        await this.#handOff(scope, entry, step, now);
        return 'handed_off';
      }
      const attempts = await reserveAttempt(tx, pending.id);
      if (attempts === undefined) {
        await refund();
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
      await refund();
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

  /**
   * The proof, the line and the waiting question. No contact is changed: a code
   * proves the address for this conversation only, and a contact on a shared
   * browser outlives the person who entered it.
   */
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

  /**
   * Whether every limit on the email allows it, charged in order and only while
   * the ones before allow (`email-code.ts`).
   */
  async #mayEmail(
    brandId: string,
    ip: string | null,
    visitorId: string,
    address: string,
  ): Promise<boolean> {
    const { limiter } = this.#deps;
    const counted = limitedAddress(address);
    const subject = `${brandId}:${counted}`;
    const allowed =
      (await limiter.consume(CODE_ADDRESS_VISITOR_RULE, `${visitorId}:${counted}`)) &&
      (await limiter.consume(CODE_ADDRESS_IP_RULE, `${subject}:${ip ?? 'unknown'}`)) &&
      (await limiter.consume(CODE_ADDRESS_RULE, subject)) &&
      (await limiter.consume(CODE_ADDRESS_DAY_RULE, subject));
    if (!allowed) {
      return false;
    }
    for (const rule of [CODE_BRAND_RULE, CODE_BRAND_DAY_RULE]) {
      if (!(await limiter.consume(rule, brandId))) {
        await this.#warnCeiling(brandId, rule, 'chat code emails are at the brand ceiling');
        return false;
      }
    }
    return true;
  }

  /** A slot in both wrong-entry windows, as a function that gives them back; null when either is full. */
  async #reserveWrongEntry(
    brandId: string,
    ip: string | null,
  ): Promise<(() => Promise<void>) | null> {
    const { limiter } = this.#deps;
    const byIp = await limiter.reserve(CODE_WRONG_IP_RULE, `${brandId}:${ip ?? 'unknown'}`);
    if (byIp === null) {
      return null;
    }
    const byBrand = await limiter.reserve(CODE_WRONG_BRAND_RULE, brandId);
    if (byBrand === null) {
      await byIp();
      await this.#warnCeiling(
        brandId,
        CODE_WRONG_BRAND_RULE,
        'wrong chat code entries are at the brand ceiling',
      );
      return null;
    }
    return async () => {
      await byIp();
      await byBrand();
    };
  }

  async #warnCeiling(brandId: string, rule: RateLimitRule, message: string): Promise<void> {
    const name = `${rule.bucket}-warned`;
    if (await this.#deps.limiter.first(name, brandId, rule.windowSeconds)) {
      this.#deps.log.warn({ brandId }, message);
    }
  }
}
