import { brands, csatResponses, type Db, systemContext, withTenant } from '@helpdock/db';
import type { CustomerLocale } from '@helpdock/i18n';
import { parseBrandSettings } from '@helpdock/schemas';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { readContentPolicy } from '../media/content-policy.js';
import { attachmentsFor } from '../web-form/web-form-public.service.js';
import { mayAct, replyDecision, type ViewerRole } from './portal-actions.js';
import type { PortalTicketActions } from './ticket-views.js';

/**
 * What the ticket page offers one viewer (M21-04): the rules of
 * `portal-actions.ts` applied to the brand's settings and, for the rating, to
 * the survey of the close the ticket is in.
 *
 * It reads three things a customer has no row-level access to, on the system
 * path, keyed by the brand id the guard loaded and the ticket id the customer
 * read a moment ago, and projects only what the page needs: the brand's reopen
 * policy, whether it asks for ratings and its content policy (all on `brands`,
 * a global table), and one survey's state and score (DOMAIN-RULES §1.3).
 */

const PROJECTION_JOB = 'portal:actions';

/** The brand's own settings the portal's writes follow. */
export interface BrandWriteFacts {
  readonly settings: ReturnType<typeof parseBrandSettings>;
  readonly contentPolicy: ReturnType<typeof readContentPolicy>;
}

export const readBrandWriteFacts = async (db: Db, brandId: string): Promise<BrandWriteFacts> =>
  withTenant(db, systemContext(brandId, PROJECTION_JOB), async (tx) => {
    const [brand] = await tx
      .select({ settings: brands.settings })
      .from(brands)
      .where(eq(brands.id, brandId))
      .limit(1);
    return {
      settings: parseBrandSettings(brand?.settings),
      contentPolicy: readContentPolicy(
        (brand?.settings as { contentPolicy?: unknown } | undefined)?.contentPolicy,
      ),
    };
  });

export interface ActionTicket {
  readonly id: string;
  readonly brandId: string;
  readonly closed: boolean;
  readonly closedAt: Date | null;
}

/** Whether the survey of this ticket's current close can still be answered, or was. */
const ratingState = async (
  db: Db,
  brandId: string,
  ticket: ActionTicket,
  now: Date,
): Promise<PortalTicketActions['rating']> => {
  if (!ticket.closed || ticket.closedAt === null) {
    return null;
  }
  const closedAt = ticket.closedAt;
  return withTenant(db, systemContext(brandId, PROJECTION_JOB), async (tx) => {
    const [survey] = await tx
      .select({
        closedAt: csatResponses.closedAt,
        rating: csatResponses.rating,
        ratedAt: csatResponses.ratedAt,
        expiresAt: csatResponses.expiresAt,
      })
      .from(csatResponses)
      .where(and(eq(csatResponses.ticketId, ticket.id), isNull(csatResponses.importedExternalId)))
      .orderBy(desc(csatResponses.closedAt))
      .limit(1);
    // A survey of an earlier close is not this one's, and a reopened ticket has none.
    if (survey?.closedAt?.getTime() !== closedAt.getTime()) {
      return null;
    }
    if (survey.ratedAt !== null) {
      return survey.rating === null ? null : { state: 'rated', rating: survey.rating };
    }
    return survey.expiresAt.getTime() > now.getTime() ? { state: 'offer' } : null;
  });
};

export const ticketActions = async (
  db: Db,
  input: {
    readonly brandId: string;
    readonly role: ViewerRole;
    readonly ticket: ActionTicket;
    readonly locale: CustomerLocale;
    readonly now: Date;
  },
): Promise<PortalTicketActions> => {
  const { role, ticket } = input;
  const facts = await readBrandWriteFacts(db, input.brandId);
  const decision = replyDecision({
    closed: ticket.closed,
    closedAt: ticket.closedAt,
    policy: facts.settings.reopenPolicy,
    now: input.now,
  });
  const requester = mayAct(role, 'solve');
  const rating =
    mayAct(role, 'rate') && facts.settings.csatEnabled
      ? await ratingState(db, input.brandId, ticket, input.now)
      : null;
  const attached = attachmentsFor(facts.contentPolicy, input.locale);
  return {
    reply:
      decision.kind === 'closed'
        ? { kind: 'closed', days: decision.days }
        : { kind: decision.kind === 'reopens' ? 'reopens' : 'open' },
    solve: requester && !ticket.closed,
    newAbout: mayAct(role, 'new_about') && decision.kind === 'closed',
    rating,
    attachments: attached === null ? null : { ...attached, accept: [...attached.accept] },
  };
};
