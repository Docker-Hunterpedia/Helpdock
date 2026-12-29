import type { Keyring } from '@helpdock/config';
import type { LookupQuery } from '@helpdock/connections';
import {
  contactIdentities,
  contacts,
  type DbTransaction,
  mailboxes,
  type TicketMessage as TicketMessageRow,
  type Ticket as TicketRow,
  ticketActivity,
  ticketMessages,
  ticketParticipants,
  widgetSettings,
  widgetVisitors,
} from '@helpdock/db';
import { emailMessageMetaSchema, normaliseEmail } from '@helpdock/schemas';
import { and, eq, sql } from 'drizzle-orm';
import { EmailRepository } from '../../email/email.repository.js';
import { isCodeOwner, type RecordOwner } from './ai-meta.js';
import { type LiveCodeProof, liveCodeProof } from './record-code-proof.js';

/**
 * Who a conversation proves is asking, for the assistant's record look-up
 * (M24-09, DOMAIN-RULES §22). The one place that decides it, and the one place
 * that builds the assistant's query.
 *
 * Proof belongs to the conversation and its latest customer message, never to
 * the contact: a contact with a verified address proves nothing about who is
 * typing now. So `ConnectionsRepository.identifiers()`, whose flags are the
 * contact's, is not used here. Every doubt answers `null`.
 */

interface Proven {
  readonly contactId: string;
  readonly kind: 'externalId' | 'email';
  readonly value: string;
}

/** Proven by a signed identity or an email's sender. */
interface IdentityProof extends Proven {
  /** The `contact_identities` row, which says "the same customer" without storing who. */
  readonly identityId: string;
  readonly code?: never;
}

/** M24-13: proven by a code emailed to the address and entered in this chat. */
interface CodeProof extends Proven {
  readonly kind: 'email';
  readonly identityId?: never;
  readonly code: Pick<LiveCodeProof, 'id' | 'ticketId' | 'visitorId' | 'addressDigests'>;
}

export type CustomerProof = IdentityProof | CodeProof;

export interface Asking {
  readonly ticket: Pick<
    TicketRow,
    'id' | 'brandId' | 'channel' | 'contactId' | 'visitorId' | 'visitorClientId'
  >;
  /** The message being answered. */
  readonly message: Pick<
    TicketMessageRow,
    'id' | 'ticketId' | 'kind' | 'authorType' | 'authorId' | 'channel' | 'clientId' | 'email'
  >;
}

/** What the database says about a widget conversation's writer. */
export interface VisitorFacts {
  /** The contact the writer of the message holds by a signed identity now; null when none, or unknown. */
  readonly writerVerifiedContactId: string | null;
  readonly signedIdentityEnabled: boolean;
  /** The contact's verified external ids, two being enough to know there are several. */
  readonly signedIds: readonly { readonly id: string; readonly value: string }[];
}

/** What the database says about an email conversation. */
export interface EmailFacts {
  /** The contact's verified identity for the sender's address. */
  readonly senderIdentityId: string | null;
  /** Where a reply is delivered, and who is copied. */
  readonly deliveredTo: string | null;
  readonly deliveredCc: readonly string[];
  readonly hasParticipants: boolean;
  /** The addresses the brand's mailboxes receive for, lower-cased. */
  readonly ownAddresses: ReadonlySet<string>;
  /** Every public message a customer wrote on the ticket. */
  readonly customerMessages: readonly {
    readonly authorId: string | null;
    readonly email: unknown;
  }[];
}

export interface ProofFacts {
  readonly contactAnonymised: boolean;
  readonly visitor?: VisitorFacts;
  readonly email?: EmailFacts;
  /** M24-13: the writer's live proof by emailed code in this conversation. */
  readonly code?: LiveCodeProof | null;
}

const emails = new EmailRepository();

/** What an answer written with this proof's records remembers of its owner. */
export const ownerOf = (proof: CustomerProof): RecordOwner =>
  proof.code === undefined
    ? { contactId: proof.contactId, identityId: proof.identityId }
    : {
        ticketId: proof.code.ticketId,
        visitorId: proof.code.visitorId,
        addressDigest: proof.code.addressDigests[0],
      };

/** Whether the customer proven now is the one an earlier answer's records belong to. */
export const ownsRecords = (
  proof: CustomerProof | null,
  owner: RecordOwner | undefined,
): boolean => {
  if (proof === null || owner === undefined) {
    return false;
  }
  if (isCodeOwner(owner)) {
    return (
      proof.code !== undefined &&
      proof.code.ticketId === owner.ticketId &&
      proof.code.visitorId === owner.visitorId &&
      proof.code.addressDigests.includes(owner.addressDigest)
    );
  }
  return (
    proof.code === undefined &&
    proof.contactId === owner.contactId &&
    proof.identityId === owner.identityId
  );
};

/** The assistant's only query: the proven identifier and nothing else about the customer. */
export const assistantQuery = (
  proof: CustomerProof,
  recordNumber: string | null,
  limit: number,
): LookupQuery => ({
  purpose: 'assistant',
  customer: { [proof.kind]: { value: proof.value, verified: true } },
  recordNumber,
  limit,
});

const normalised = (address: string): string | null => {
  const result = normaliseEmail(address);
  return result.ok ? result.value : null;
};

/**
 * DOMAIN-RULES §22's proof table. The widget: the writer of the latest message
 * holds, now, the contact a signed identity named, and it is the ticket's. The
 * id looked up is the signed `user_id`; the signed email verifies nothing (§4.4)
 * and is never used, and a contact with two signed ids, after a merge, proves
 * neither.
 *
 * Email: the receiving server's report supports the sender, the sender is the
 * requester, nobody else takes part, and the reply will be delivered to that
 * same address. A forged message can then only send the records to their owner.
 */
export const proofFrom = (
  { ticket, message }: Asking,
  { contactAnonymised, visitor, email, code }: ProofFacts,
): CustomerProof | null => {
  const { contactId } = ticket;
  if (
    message.ticketId !== ticket.id ||
    message.kind !== 'public' ||
    message.authorType !== 'contact' ||
    contactId === null ||
    message.authorId !== contactId ||
    message.channel !== ticket.channel ||
    contactAnonymised
  ) {
    return null;
  }
  if (ticket.channel === 'chat') {
    const signed = visitor === undefined ? null : visitorProof(contactId, visitor);
    return signed ?? codeProof(contactId, ticket.id, code);
  }
  if (ticket.channel !== 'email' || email === undefined) {
    return null;
  }
  return senderProof(contactId, message.email, email);
};

const visitorProof = (contactId: string, facts: VisitorFacts): CustomerProof | null => {
  const [identity, ...others] = facts.signedIds;
  return !facts.signedIdentityEnabled ||
    facts.writerVerifiedContactId !== contactId ||
    identity === undefined ||
    others.length > 0
    ? null
    : { contactId, identityId: identity.id, kind: 'externalId', value: identity.value };
};

const codeProof = (
  contactId: string,
  ticketId: string,
  code: LiveCodeProof | null | undefined,
): CustomerProof | null =>
  code == null || code.ticketId !== ticketId
    ? null
    : {
        contactId,
        kind: 'email',
        value: code.address,
        code: {
          id: code.id,
          ticketId,
          visitorId: code.visitorId,
          addressDigests: code.addressDigests,
        },
      };

/** The sender of the message being answered, when the server's report supports it. */
const alignedSender = (meta: unknown): string | null => {
  const parsed = emailMessageMetaSchema.safeParse(meta);
  return parsed.success && parsed.data.senderCheck === 'aligned' && !parsed.data.authFailed
    ? normalised(parsed.data.from.address)
    : null;
};

/**
 * Whether one of the customer's messages on the ticket came from them alone, to
 * the brand alone. `null` metadata is a message that did not arrive by email.
 */
const fromSenderAlone = (
  meta: unknown,
  sender: string,
  ownAddresses: ReadonlySet<string>,
): boolean => {
  if (meta === null) {
    return true;
  }
  const parsed = emailMessageMetaSchema.safeParse(meta);
  return (
    parsed.success &&
    // Anybody can have written a message the server's report speaks against.
    parsed.data.senderCheck !== 'misaligned' &&
    !parsed.data.authFailed &&
    normalised(parsed.data.from.address) === sender &&
    parsed.data.cc.length === 0 &&
    parsed.data.to.every((to) => ownAddresses.has(to.address.trim().toLowerCase()))
  );
};

const senderProof = (contactId: string, meta: unknown, facts: EmailFacts): CustomerProof | null => {
  const sender = alignedSender(meta);
  const identityId = facts.senderIdentityId;
  const alone =
    sender !== null &&
    identityId !== null &&
    facts.deliveredTo !== null &&
    normalised(facts.deliveredTo) === sender &&
    facts.deliveredCc.length === 0 &&
    !facts.hasParticipants &&
    facts.customerMessages.every(
      (earlier) =>
        earlier.authorId === contactId &&
        fromSenderAlone(earlier.email, sender, facts.ownAddresses),
    );
  return alone ? { contactId, identityId, kind: 'email', value: sender } : null;
};

/**
 * The visitor who wrote the message. The activity written with it names them;
 * a conversation's first message has none, and is its starter's.
 */
export const writerOf = async (
  tx: DbTransaction,
  { ticket, message }: Asking,
): Promise<string | null> => {
  const [written] = await tx
    .select({ actorType: ticketActivity.actorType, actorId: ticketActivity.actorId })
    .from(ticketActivity)
    .where(
      and(
        eq(ticketActivity.ticketId, ticket.id),
        eq(ticketActivity.action, 'ticket.replied'),
        sql`${ticketActivity.to} ->> 'messageId' = ${message.id}`,
      ),
    )
    .limit(1);
  if (written !== undefined) {
    return written.actorType === 'visitor' ? written.actorId : null;
  }
  return message.clientId !== null && message.clientId === ticket.visitorClientId
    ? ticket.visitorId
    : null;
};

const visitorFacts = async (
  tx: DbTransaction,
  asking: Asking,
  contactId: string,
  writer: string | null,
): Promise<VisitorFacts> => {
  const [visitor] =
    writer === null
      ? []
      : await tx
          .select({ verifiedContactId: widgetVisitors.verifiedContactId })
          .from(widgetVisitors)
          .where(eq(widgetVisitors.id, writer))
          .limit(1);
  const [settings] = await tx
    .select({ signedIdentityEnabled: widgetSettings.signedIdentityEnabled })
    .from(widgetSettings)
    .where(eq(widgetSettings.brandId, asking.ticket.brandId))
    .limit(1);
  const signedIds = await tx
    .select({ id: contactIdentities.id, value: contactIdentities.value })
    .from(contactIdentities)
    .where(
      and(
        eq(contactIdentities.contactId, contactId),
        eq(contactIdentities.kind, 'external'),
        eq(contactIdentities.verified, true),
      ),
    )
    .limit(2);
  return {
    writerVerifiedContactId: visitor?.verifiedContactId ?? null,
    signedIdentityEnabled: settings?.signedIdentityEnabled === true,
    signedIds,
  };
};

const emailFacts = async (
  tx: DbTransaction,
  { ticket, message }: Asking,
  contactId: string,
): Promise<EmailFacts> => {
  const sender = alignedSender(message.email);
  const [identity] =
    sender === null
      ? []
      : await tx
          .select({ id: contactIdentities.id })
          .from(contactIdentities)
          .where(
            and(
              eq(contactIdentities.contactId, contactId),
              eq(contactIdentities.kind, 'email'),
              eq(contactIdentities.value, sender),
              eq(contactIdentities.verified, true),
            ),
          )
          .limit(1);
  // The same function the reply is addressed with, in the same transaction.
  const addressing = await emails.replyAddressing(tx, ticket.id);
  const participants = await tx
    .select({ id: ticketParticipants.id })
    .from(ticketParticipants)
    .where(eq(ticketParticipants.ticketId, ticket.id))
    .limit(1);
  const own = await tx.select({ address: mailboxes.address }).from(mailboxes);
  const customerMessages = await tx
    .select({ authorId: ticketMessages.authorId, email: ticketMessages.email })
    .from(ticketMessages)
    .where(
      and(
        eq(ticketMessages.ticketId, ticket.id),
        eq(ticketMessages.kind, 'public'),
        eq(ticketMessages.authorType, 'contact'),
      ),
    );
  return {
    senderIdentityId: identity?.id ?? null,
    deliveredTo: addressing?.contact?.address ?? null,
    deliveredCc: addressing?.cc ?? [],
    hasParticipants: participants.length > 0,
    ownAddresses: new Set(own.map((row) => row.address.toLowerCase())),
    customerMessages,
  };
};

/** M24-13: what reading a proof by emailed code needs. */
export interface ProofContext {
  readonly keyring: Keyring;
  readonly now: Date;
}

export const proveCustomer = async (
  tx: DbTransaction,
  asking: Asking,
  context: ProofContext,
): Promise<CustomerProof | null> => {
  const { ticket } = asking;
  if (ticket.contactId === null || (ticket.channel !== 'chat' && ticket.channel !== 'email')) {
    return null;
  }
  const [contact] = await tx
    .select({ anonymisedAt: contacts.anonymisedAt })
    .from(contacts)
    .where(eq(contacts.id, ticket.contactId))
    .limit(1);
  const contactAnonymised = contact === undefined || contact.anonymisedAt !== null;
  if (ticket.channel === 'email') {
    return proofFrom(asking, {
      contactAnonymised,
      email: await emailFacts(tx, asking, ticket.contactId),
    });
  }
  const writer = await writerOf(tx, asking);
  return proofFrom(asking, {
    contactAnonymised,
    visitor: await visitorFacts(tx, asking, ticket.contactId, writer),
    code:
      writer === null
        ? null
        : await liveCodeProof(tx, { ticketId: ticket.id, visitorId: writer, ...context }),
  });
};
