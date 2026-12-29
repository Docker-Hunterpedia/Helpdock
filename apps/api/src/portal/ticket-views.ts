import { z } from 'zod';
import { CUSTOMER_STATUSES } from './ticket-status.js';

/**
 * What a customer is told about a ticket (M21-03), as Zod output schemas.
 *
 * A row policy cannot hide a column, so the guarantee that a note, a priority
 * or an object key never reaches a portal page is made here: each shape lists
 * the fields it has and `strictObject` refuses any other, so a field added to a
 * table is not a field of a page until somebody writes it down below. The
 * builders in `db-ticket-reader.ts` pass everything through `.parse`, and the
 * pages read these types and nothing else. Every deny-listed column of the
 * milestone doc is absent by construction, and `ticket-views.test.ts` checks it
 * on the serialised output of a row with all of them set.
 */

const isoInstant = z.iso.datetime();
const status = z.enum(CUSTOMER_STATUSES);

/** Who opened a ticket, as the viewer reads it. `person` is a coworker or somebody else of the requester's. */
const openedBy = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('you') }),
  z.strictObject({ kind: z.literal('person'), name: z.string().max(200) }),
  z.strictObject({ kind: z.literal('unknown') }),
]);
export type PortalOpenedBy = z.infer<typeof openedBy>;

export const portalTicketRowSchema = z.strictObject({
  reference: z.string().max(40),
  subject: z.string().max(1000),
  status,
  updatedAt: isoInstant,
  /** Only on the company's list; null on Mine. */
  openedBy: openedBy.nullable(),
  /** The customer's own ticket that staff or they marked private. */
  onlyYou: z.boolean(),
});
export type PortalTicketRow = z.infer<typeof portalTicketRowSchema>;

export const portalTicketListSchema = z.strictObject({
  rows: z.array(portalTicketRowSchema).max(100),
  /** Opaque; null on the last page. */
  nextCursor: z.string().max(200).nullable(),
  /** Open (or Solved, with that filter) tickets in each list, capped at 100 so a count is never a table scan. */
  counts: z.strictObject({
    mine: z.number().int().min(0),
    company: z.number().int().min(0).nullable(),
  }),
});
export type PortalTicketList = z.infer<typeof portalTicketListSchema>;

export const portalAttachmentSchema = z.strictObject({
  id: z.uuid(),
  name: z.string().max(255),
  mime: z.string().max(255),
  size: z.number().int().min(0),
  kind: z.string().max(40),
});
export type PortalAttachment = z.infer<typeof portalAttachmentSchema>;

/**
 * Who wrote a message. `staff` is the public name of §2.10 and nothing more
 * (never the full name, the address or a photo); `brand` is the assistant and
 * the system, which carry the brand's name alone.
 */
const author = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('you') }),
  z.strictObject({ kind: z.literal('coworker'), name: z.string().max(200) }),
  z.strictObject({ kind: z.literal('other'), name: z.string().max(200).nullable() }),
  z.strictObject({ kind: z.literal('staff'), name: z.string().max(200) }),
  z.strictObject({ kind: z.literal('brand') }),
]);
export type PortalAuthor = z.infer<typeof author>;

export const portalMessageSchema = z.strictObject({
  id: z.uuid(),
  author,
  at: isoInstant,
  /** Plain text: the page escapes it and splits it into paragraphs; it is never parsed as markup. */
  text: z.string().max(200_000),
  /** The text was cut (`portal-clip.ts`); the page says so. */
  truncated: z.boolean(),
  /** M24-09: an answer from another customer's records; `text` is empty. */
  hidden: z.boolean(),
  attachments: z.array(portalAttachmentSchema).max(50),
  /** Files beyond the first 50 on this message, not listed. */
  moreFiles: z.number().int().min(0),
});
export type PortalMessage = z.infer<typeof portalMessageSchema>;

/**
 * What the ticket page may offer this viewer (M21-04). Every flag is the answer
 * of the rules in `portal-actions.ts` for this customer and this ticket, read on
 * this request: the page draws a control only when its flag is set, and the
 * route behind it asks again before it writes.
 */
export const portalTicketActionsSchema = z.strictObject({
  /**
   * The reply box. `open`: the ticket takes a reply. `reopens`: it is solved and a
   * reply brings it back (the solved card). `closed`: past the brand's reopen
   * window, so the closed card draws instead; `days` is the window, null when the
   * brand never reopens.
   */
  reply: z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('open') }),
    z.strictObject({ kind: z.literal('reopens') }),
    z.strictObject({ kind: z.literal('closed'), days: z.number().int().min(1).nullable() }),
  ]),
  /** Mark as solved: the requester, while the ticket is not closed. */
  solve: z.boolean(),
  /** "New ticket about this" on the closed card: the requester only. */
  newAbout: z.boolean(),
  /** The rating card of a solved ticket, when the brand asks for one: open, or already given. */
  rating: z
    .discriminatedUnion('state', [
      z.strictObject({ state: z.literal('offer') }),
      z.strictObject({ state: z.literal('rated'), rating: z.number().int().min(1).max(5) }),
    ])
    .nullable(),
  /** The attach control, worded for the page's language; null when the brand takes no files. */
  attachments: z
    .strictObject({
      max: z.number().int().min(1).max(5),
      accept: z.array(z.string().max(255)).max(40),
      hint: z.string().max(500),
    })
    .nullable(),
});
export type PortalTicketActions = z.infer<typeof portalTicketActionsSchema>;

export const portalTicketSchema = z.strictObject({
  reference: z.string().max(40),
  subject: z.string().max(1000),
  status,
  openedBy,
  createdAt: isoInstant,
  channel: z.enum([
    'email',
    'chat',
    'telegram',
    'form',
    'api',
    'manual',
    'whatsapp',
    'messenger',
    'instagram',
    'portal',
  ]),
  /** Whether the viewer opened it themselves. A coworker's ticket is read in company mode. */
  mine: z.boolean(),
  actions: portalTicketActionsSchema,
  messages: z.array(portalMessageSchema),
});
export type PortalTicket = z.infer<typeof portalTicketSchema>;

export type TicketLookup =
  | { readonly kind: 'found'; readonly ticket: PortalTicket }
  /** A merged-away ticket's reference, when the viewer can see what it was merged into. */
  | { readonly kind: 'moved'; readonly reference: string }
  | { readonly kind: 'missing' };

/** A short-lived address for one file, or nothing: the same answer for every reason. */
export type AttachmentLookup = { readonly url: string } | null;
