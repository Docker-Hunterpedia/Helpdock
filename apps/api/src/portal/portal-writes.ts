import type { HcLocale, WebFormFieldError } from '@helpdock/schemas';
import type { PageAttachments, PageField } from '../web-form/page/render.js';
import type { UploadedFile } from '../web-form/submission.js';
import type { LiveSession } from './portal-store.js';
import type { TicketReference } from './ticket-reference.js';

/**
 * What the portal's customer writes are, as the pages and the stores agree on
 * them (M21-04). `PortalWrites` is the half of `PortalStore` that changes
 * something; `DbTicketWriter` implements it over Postgres on the explicit system
 * path, `MemoryPortalStore` over fixtures for the unit suite and the Playwright
 * server.
 *
 * Every method re-checks, under the customer's own policies and in the same
 * request, that the customer may read the ticket and that the action is theirs
 * (`portal-actions.ts`), and answers `missing` for every refusal: a ticket that
 * is not the customer's is the 404 page, whatever was asked of it.
 */

/** What went wrong with a file, and which one, for the field's error line. */
export interface FileProblem {
  readonly code: Extract<WebFormFieldError, 'too_many_files' | 'file_type' | 'file_too_large'>;
  /** The refused file's cleaned name; null when the count was the problem. */
  readonly fileName: string | null;
}

export type ReplyOutcome =
  | { readonly kind: 'sent'; readonly messageId: string }
  | { readonly kind: 'missing' }
  /** Past the reopen window: the page now draws the closed card. */
  | { readonly kind: 'closed' }
  | { readonly kind: 'invalid'; readonly problem: FileProblem };

export type SolveOutcome = { readonly kind: 'done' } | { readonly kind: 'missing' };

export type RateOutcome =
  | { readonly kind: 'done' }
  | { readonly kind: 'missing' }
  /** Not asked, already answered, or past its thirty days. */
  | { readonly kind: 'unavailable' };

export interface NewTicketDepartment {
  readonly id: string;
  readonly name: string;
}

/** The new-ticket form as the brand has it: what to draw, and what the customer may choose. */
export interface NewTicketForm {
  /** The departments the portal shows (D-65). One means the form does not ask. */
  readonly departments: readonly NewTicketDepartment[];
  /** The web form's shown fields, minus the ones a signed-in customer already answered. */
  readonly fields: readonly PageField[];
  readonly attachments: PageAttachments | null;
  /** "Only I should see this ticket" is offered; the company's name goes in its caption. */
  readonly privateOption: { readonly company: string } | null;
  /** The closed ticket this one follows, when the customer came from "New ticket about this". */
  readonly about: { readonly reference: string } | null;
}

export type CreateOutcome =
  | { readonly kind: 'created'; readonly reference: string }
  | {
      readonly kind: 'invalid';
      /** By field reference; `department` and `attachments` are fields of the form too. */
      readonly errors: ReadonlyMap<string, WebFormFieldError>;
      readonly fileName: string | null;
    };

export interface PortalWrites {
  reply(
    session: LiveSession,
    reference: TicketReference,
    input: {
      readonly text: string;
      readonly files: readonly UploadedFile[];
      /** The form's one-time key; a second post with the same key stores nothing more. */
      readonly key: string;
    },
  ): Promise<ReplyOutcome>;
  solve(session: LiveSession, reference: TicketReference): Promise<SolveOutcome>;
  rate(session: LiveSession, reference: TicketReference, rating: number): Promise<RateOutcome>;
  /** The new-ticket form for this customer, or null when the portal shows no department. */
  newTicketForm(
    session: LiveSession,
    locale: HcLocale,
    about: TicketReference | null,
  ): Promise<NewTicketForm | null>;
  createTicket(
    session: LiveSession,
    locale: HcLocale,
    input: {
      readonly fields: ReadonlyMap<string, readonly string[]>;
      readonly files: readonly UploadedFile[];
      readonly key: string;
      readonly department: string;
      readonly about: TicketReference | null;
      readonly private: boolean;
    },
  ): Promise<CreateOutcome | { readonly kind: 'unavailable' }>;
}
