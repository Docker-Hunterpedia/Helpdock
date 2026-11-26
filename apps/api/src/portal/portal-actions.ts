import type { PortalVisibility, ReopenPolicy } from '@helpdock/schemas';
import { decideReopen } from '../tickets/lifecycle/reopen-policy.js';

/**
 * Who may do what to a ticket in the portal (M21-04, DOMAIN-RULES §2.2, §2.3,
 * ADR 0060). Pure, so the truth table is proved alone and the page, the store
 * and the tests cannot disagree about it.
 *
 * A customer reaches a ticket in one of three ways, and the way decides the
 * rights:
 *
 * - **requester**: the ticket's own contact. Everything.
 * - **staff CC**: a staff-added CC whose verified address is theirs (`portal_contact_ids`).
 *   They may write on it; it is not theirs to close, rate or follow up.
 * - **account viewer**: the ticket is a coworker's and the account's setting lets
 *   this customer see it (D-64). They may reply, which makes them a participant
 *   whose access stays the account's setting (DOMAIN-RULES §2.5, source `portal`).
 *
 * Anyone else is a stranger: the ticket is not found, and nothing here is asked.
 */

export type ViewerRole = 'requester' | 'staff_cc' | 'account_viewer' | 'stranger';

export type PortalAction = 'reply' | 'solve' | 'rate' | 'new_about';

const ALLOWED: Readonly<Record<ViewerRole, readonly PortalAction[]>> = {
  requester: ['reply', 'solve', 'rate', 'new_about'],
  staff_cc: ['reply'],
  account_viewer: ['reply'],
  stranger: [],
};

export const mayAct = (role: ViewerRole, action: PortalAction): boolean =>
  ALLOWED[role].includes(action);

/**
 * How the customer reaches a ticket they could read. `ccIds` is the ticket's
 * `portal_contact_ids`: the requester and every staff-added CC. A ticket read
 * through none of them was read through the account's setting.
 */
export const roleOf = (input: {
  readonly contactId: string;
  readonly ticketContactId: string | null;
  readonly portalContactIds: readonly string[];
}): ViewerRole => {
  if (input.ticketContactId === input.contactId) {
    return 'requester';
  }
  return input.portalContactIds.includes(input.contactId) ? 'staff_cc' : 'account_viewer';
};

/**
 * Whether a reply is taken, and what the page then draws instead of the box
 * (§2.3). An open ticket always takes one; a closed one only while the brand's
 * reopen policy would reopen it, because a portal reply is never a continuation:
 * past the window the customer opens a new ticket that names this one.
 */
export type ReplyDecision =
  | { readonly kind: 'open' }
  | { readonly kind: 'reopens' }
  | { readonly kind: 'closed'; readonly days: number | null };

export const replyDecision = (input: {
  readonly closedAt: Date | null;
  readonly closed: boolean;
  readonly policy: ReopenPolicy;
  readonly now: Date;
}): ReplyDecision => {
  if (!input.closed) {
    return { kind: 'open' };
  }
  const decision = decideReopen({
    policy: input.policy,
    closedAt: input.closedAt,
    now: input.now,
  });
  return decision.kind === 'reopen'
    ? { kind: 'reopens' }
    : { kind: 'closed', days: input.policy.kind === 'within_days' ? input.policy.days : null };
};

/**
 * "Only I should see this ticket" is offered, and honoured, only to a customer
 * whose company can see their tickets: under `all` every member's are visible to
 * every member, and under `managers` a member's are visible to the managers. For
 * a customer with no account, or whose account keeps tickets to their requesters
 * (`own`), there is nobody to hide the ticket from. A forged `private=on` from
 * such a customer is ignored (the ticket is stored not private), never an error:
 * it asks for less than what already happens.
 */
export const mayMarkPrivate = (input: {
  readonly visibility: PortalVisibility;
  readonly accountId: string | null;
}): boolean => input.accountId !== null && input.visibility !== 'own';

/** How many files one reply takes, before the brand's own content policy lowers it. */
export const PORTAL_MAX_FILES = 5;
