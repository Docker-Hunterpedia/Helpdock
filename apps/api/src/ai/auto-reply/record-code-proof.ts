import { decryptSecret, type Keyring, SecretDecryptionError } from '@helpdock/config';
import { type DbTransaction, tickets, widgetEmailCodes, widgetVisitors } from '@helpdock/db';
import { and, desc, eq, gt, isNotNull, isNull, sql } from 'drizzle-orm';
import { addressDigests } from '../../widget/email-code.js';

/**
 * The address a chat visitor has proven by an emailed code (M24-13,
 * DOMAIN-RULES §22), if the proof is still live: confirmed, inside its thirty
 * minutes, never ended, and with the ticket's contact and the visitor's signed
 * contact both what they were when the code was asked for. The proof is one
 * conversation's and one visitor's.
 */
export interface LiveCodeProof {
  readonly id: string;
  readonly ticketId: string;
  readonly visitorId: string;
  readonly address: string;
  /** The current key's first; see `addressDigests`. */
  readonly addressDigests: readonly [string, ...string[]];
}

export const liveCodeProof = async (
  tx: DbTransaction,
  {
    ticketId,
    visitorId,
    keyring,
    now,
  }: {
    readonly ticketId: string;
    readonly visitorId: string;
    readonly keyring: Keyring;
    readonly now: Date;
  },
): Promise<LiveCodeProof | null> => {
  const [row] = await tx
    .select({
      id: widgetEmailCodes.id,
      brandId: widgetEmailCodes.brandId,
      sealed: widgetEmailCodes.addressEncrypted,
    })
    .from(widgetEmailCodes)
    .innerJoin(tickets, eq(tickets.id, widgetEmailCodes.ticketId))
    .innerJoin(widgetVisitors, eq(widgetVisitors.id, widgetEmailCodes.visitorId))
    .where(
      and(
        eq(widgetEmailCodes.ticketId, ticketId),
        eq(widgetEmailCodes.visitorId, visitorId),
        isNotNull(widgetEmailCodes.confirmedAt),
        isNull(widgetEmailCodes.endedAt),
        gt(widgetEmailCodes.proofExpiresAt, now),
        sql`${widgetEmailCodes.ticketContactId} is not distinct from ${tickets.contactId}`,
        sql`${widgetEmailCodes.visitorContactId} is not distinct from ${widgetVisitors.verifiedContactId}`,
      ),
    )
    .orderBy(desc(widgetEmailCodes.confirmedAt))
    .limit(1)
    // A change that would end it waits for the answer being written with it.
    .for('share', { of: widgetEmailCodes });
  if (row === undefined || row.sealed === null) {
    return null;
  }
  const address = openAddress(row.sealed, keyring);
  return address === null
    ? null
    : {
        id: row.id,
        ticketId,
        visitorId,
        address,
        addressDigests: addressDigests(keyring, row.brandId, address),
      };
};

/** Null, never a throw, for an envelope neither key opens: no proof. */
export const openAddress = (sealed: string, keyring: Keyring): string | null => {
  try {
    return decryptSecret(sealed, keyring);
  } catch (error) {
    if (error instanceof SecretDecryptionError) {
      return null;
    }
    throw error;
  }
};
