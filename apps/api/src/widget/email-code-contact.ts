import { contactIdentities, contacts, type DbTransaction, tickets } from '@helpdock/db';
import { and, eq, ne, or, sql } from 'drizzle-orm';
import { attachVerifiedIdentity, findByIdentity } from '../contacts/identity.js';

/**
 * Whether an address just proven by a code is also recorded on the chat's
 * contact as verified (M24-13, DOMAIN-RULES §4.4), and records it.
 *
 * A verified address opens that contact's tickets in the portal, so it is
 * recorded only where it can open nothing that was not this chat: nobody else
 * holds it, the contact has proven nothing else, and this is its only ticket.
 * On a shared browser two people can use one anonymous contact, and a second
 * proven address on it would show each the other's conversations. Otherwise no
 * contact changes: nothing is merged, moved or re-pointed. The chat proof does
 * not depend on this.
 */
export const attachChatAddress = async (
  tx: DbTransaction,
  {
    brandId,
    ticketId,
    contactId,
    address,
  }: {
    readonly brandId: string;
    readonly ticketId: string;
    readonly contactId: string;
    readonly address: string;
  },
): Promise<boolean> => {
  // Locked, so a merge or another proof for this contact waits.
  const [contact] = await tx
    .select({ anonymisedAt: contacts.anonymisedAt, mergedIntoId: contacts.mergedIntoId })
    .from(contacts)
    .where(eq(contacts.id, contactId))
    .for('update');
  if (contact === undefined || contact.anonymisedAt !== null || contact.mergedIntoId !== null) {
    return false;
  }
  const holder = await findByIdentity(tx, brandId, 'email', address);
  if (holder !== undefined && holder.contactId !== contactId) {
    return false;
  }
  const [otherProof] = await tx
    .select({ id: contactIdentities.id })
    .from(contactIdentities)
    .where(
      and(
        eq(contactIdentities.contactId, contactId),
        eq(contactIdentities.verified, true),
        // Every anonymous chat contact holds its visitor id.
        ne(contactIdentities.kind, 'visitor'),
        sql`not (${contactIdentities.kind} = 'email' and ${contactIdentities.value} = ${address})`,
      ),
    )
    .limit(1);
  const [otherTicket] = await tx
    .select({ id: tickets.id })
    .from(tickets)
    .where(
      and(
        ne(tickets.id, ticketId),
        or(
          eq(tickets.contactId, contactId),
          sql`${tickets.portalContactIds} @> ARRAY[${contactId}::uuid]`,
        ),
      ),
    )
    .limit(1);
  if (otherProof !== undefined || otherTicket !== undefined) {
    return false;
  }
  await attachVerifiedIdentity(tx, brandId, contactId, {
    kind: 'email',
    value: address,
    source: 'widget.email_code',
  });
  return true;
};
