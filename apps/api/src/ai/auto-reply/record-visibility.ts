import { contactIdentities, type DbTransaction } from '@helpdock/db';
import { inArray } from 'drizzle-orm';
import { z } from 'zod';

/**
 * M24-09, DOMAIN-RULES §22: who may read an answer written with a customer's
 * records. Every customer-facing read asks here; staff reads do not.
 *
 * Fail closed throughout: a `recordsFor` of any shape marks a record answer,
 * and a read that was given no set of visible answers shows none of them.
 */

const ownerSchema = z.object({ recordsFor: z.object({ identityId: z.uuid() }) });

export interface StoredAnswer {
  readonly id: string;
  readonly aiMeta?: unknown;
}

export const isRecordAnswer = (aiMeta: unknown): boolean =>
  typeof aiMeta === 'object' && aiMeta !== null && 'recordsFor' in aiMeta;

/** Whether a customer's read may carry this message, given {@link visibleRecordAnswers}. */
export const mayShowMessage = (row: StoredAnswer, visible: ReadonlySet<string>): boolean =>
  !isRecordAnswer(row.aiMeta) || visible.has(row.id);

/**
 * The record answers among `rows` that belong to the viewer: the contact that
 * holds the answer's identity **now** is the viewer's. Asked through the
 * identity rather than the stored contact id, so a merge in either direction
 * moves the answers with the person, and a removed identity hides them.
 */
export const visibleRecordAnswers = async (
  tx: DbTransaction,
  rows: readonly StoredAnswer[],
  viewerContactId: string | null,
): Promise<ReadonlySet<string>> => {
  const owned = rows.flatMap((row) => {
    const owner = ownerSchema.safeParse(row.aiMeta);
    return owner.success ? [{ id: row.id, identityId: owner.data.recordsFor.identityId }] : [];
  });
  if (viewerContactId === null || owned.length === 0) {
    return new Set();
  }
  const identities = await tx
    .select({ id: contactIdentities.id, contactId: contactIdentities.contactId })
    .from(contactIdentities)
    .where(
      inArray(
        contactIdentities.id,
        owned.map(({ identityId }) => identityId),
      ),
    );
  const viewers = new Set(
    identities.filter((row) => row.contactId === viewerContactId).map((row) => row.id),
  );
  return new Set(owned.filter(({ identityId }) => viewers.has(identityId)).map(({ id }) => id));
};
