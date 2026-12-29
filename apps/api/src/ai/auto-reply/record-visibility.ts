import type { Keyring } from '@helpdock/config';
import { contactIdentities, type DbTransaction } from '@helpdock/db';
import { and, eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { addressDigests } from '../../widget/email-code.js';
import { codeOwnerSchema, identityOwnerSchema, isCodeOwner, type RecordOwner } from './ai-meta.js';
import { liveCodeProof } from './record-code-proof.js';

/**
 * M24-09, DOMAIN-RULES §22: who may read an answer written with a customer's
 * records. Every customer-facing read asks here; staff reads do not.
 *
 * Fail closed throughout: a `recordsFor` of any shape marks a record answer,
 * and a read that was given no set of visible answers shows none of them.
 */

const ownerSchema = z.object({
  recordsFor: z.union([identityOwnerSchema.pick({ identityId: true }), codeOwnerSchema]),
});

export interface StoredAnswer {
  readonly id: string;
  /** Needed to show an answer proven by an emailed code, which is one conversation's. */
  readonly ticketId?: string;
  readonly aiMeta?: unknown;
}

/**
 * Who is reading. In the widget the signed identity's contact, and the visitor
 * for M24-13's emailed codes; in the portal the signed-in contact and the
 * identity whose address the session was signed in with.
 */
export type RecordViewer =
  | {
      readonly surface: 'widget';
      readonly signedContactId: string | null;
      readonly visitorId: string;
    }
  | {
      readonly surface: 'portal';
      readonly contactId: string;
      /** Null hides every answer proven by an identity. */
      readonly identityId: string | null;
    };

export interface VisibilityContext {
  readonly keyring?: Keyring | undefined;
  readonly now?: Date | undefined;
}

export const isRecordAnswer = (aiMeta: unknown): boolean =>
  typeof aiMeta === 'object' && aiMeta !== null && 'recordsFor' in aiMeta;

/** Whether a customer's read may carry this message, given {@link visibleRecordAnswers}. */
export const mayShowMessage = (row: StoredAnswer, visible: ReadonlySet<string>): boolean =>
  !isRecordAnswer(row.aiMeta) || visible.has(row.id);

type Owned = {
  readonly id: string;
  readonly ticketId: string | undefined;
  readonly owner: z.infer<typeof ownerSchema>['recordsFor'];
};

/**
 * The record answers among `rows` that belong to the viewer.
 *
 * One proven by a signed identity or a sender: the contact that holds the
 * answer's identity **now** is the viewer's. Asked through the identity rather
 * than the stored contact id, so a merge in either direction moves the answers
 * with the person, and a removed identity hides them. In the portal the
 * viewer must also have signed in with that very identity, or with an address
 * something other than a portal sign-in has verified.
 *
 * One proven by an emailed code: in the widget, only the same visitor, in that
 * conversation, while they hold a live proof of the same address; in the portal,
 * only a viewer whose contact holds the address verified.
 */
export const visibleRecordAnswers = async (
  tx: DbTransaction,
  rows: readonly StoredAnswer[],
  viewer: RecordViewer,
  context: VisibilityContext = {},
): Promise<ReadonlySet<string>> => {
  const owned: Owned[] = rows.flatMap((row) => {
    const parsed = ownerSchema.safeParse(row.aiMeta);
    return parsed.success
      ? [{ id: row.id, ticketId: row.ticketId, owner: parsed.data.recordsFor }]
      : [];
  });
  if (owned.length === 0) {
    return new Set();
  }
  return new Set([
    ...(await byIdentity(tx, owned, viewer)),
    ...(await byCode(tx, owned, viewer, context)),
  ]);
};

const byIdentity = async (
  tx: DbTransaction,
  owned: readonly Owned[],
  viewer: RecordViewer,
): Promise<readonly string[]> => {
  const viewerContactId = viewer.surface === 'widget' ? viewer.signedContactId : viewer.contactId;
  const proofs = owned.flatMap(({ id, owner }) =>
    'identityId' in owner ? [{ id, identityId: owner.identityId }] : [],
  );
  if (viewerContactId === null || proofs.length === 0) {
    return [];
  }
  const mine =
    viewer.surface === 'widget' || (await isAddressProvenElsewhere(tx, viewer.identityId))
      ? proofs
      : proofs.filter(({ identityId }) => identityId === viewer.identityId);
  if (mine.length === 0) {
    return [];
  }
  const identities = await tx
    .select({ id: contactIdentities.id, contactId: contactIdentities.contactId })
    .from(contactIdentities)
    .where(
      inArray(
        contactIdentities.id,
        mine.map(({ identityId }) => identityId),
      ),
    );
  const viewers = new Set(
    identities.filter((row) => row.contactId === viewerContactId).map((row) => row.id),
  );
  return mine.filter(({ identityId }) => viewers.has(identityId)).map(({ id }) => id);
};

/**
 * A portal sign-in marks the address it used as verified, also one a stranger
 * holds because it was mistyped onto this contact. Such an identity keeps
 * `portal.sign_in` as its source, so it says nothing about who the contact is.
 */
const isAddressProvenElsewhere = async (
  tx: DbTransaction,
  identityId: string | null,
): Promise<boolean> => {
  if (identityId === null) {
    return false;
  }
  const [row] = await tx
    .select({ verified: contactIdentities.verified, source: contactIdentities.source })
    .from(contactIdentities)
    .where(eq(contactIdentities.id, identityId));
  return row?.verified === true && row.source !== 'portal.sign_in';
};

const byCode = async (
  tx: DbTransaction,
  owned: readonly Owned[],
  viewer: RecordViewer,
  { keyring, now = new Date() }: VisibilityContext,
): Promise<readonly string[]> => {
  const coded = owned.flatMap(({ id, ticketId, owner }) =>
    'addressDigest' in owner ? [{ id, ticketId, owner }] : [],
  );
  if (keyring === undefined || coded.length === 0) {
    return [];
  }
  if (viewer.surface === 'portal') {
    const held = await verifiedAddressDigests(tx, viewer.contactId, keyring);
    return coded.filter(({ owner }) => held.has(owner.addressDigest)).map(({ id }) => id);
  }
  // A copy of the answer on another ticket, by a split, is not this conversation's.
  const here = coded.filter(
    ({ ticketId, owner }) => owner.ticketId === ticketId && owner.visitorId === viewer.visitorId,
  );
  const proven = new Map<string, readonly string[]>();
  for (const ticketId of new Set(here.map(({ owner }) => owner.ticketId))) {
    const proof = await liveCodeProof(tx, {
      ticketId,
      visitorId: viewer.visitorId,
      keyring,
      now,
    });
    proven.set(ticketId, proof?.addressDigests ?? []);
  }
  return here
    .filter(({ owner }) => proven.get(owner.ticketId)?.includes(owner.addressDigest) === true)
    .map(({ id }) => id);
};

const verifiedAddressDigests = async (
  tx: DbTransaction,
  contactId: string,
  keyring: Keyring,
): Promise<ReadonlySet<string>> => {
  const rows = await tx
    .select({ brandId: contactIdentities.brandId, value: contactIdentities.value })
    .from(contactIdentities)
    .where(
      and(
        eq(contactIdentities.contactId, contactId),
        eq(contactIdentities.kind, 'email'),
        eq(contactIdentities.verified, true),
      ),
    );
  return new Set(rows.flatMap((row) => addressDigests(keyring, row.brandId, row.value)));
};

/** M24-13: whether a new code, asked for by this visitor here, would show a hidden answer again. */
export const confirmableByCode = (
  row: StoredAnswer,
  owner: RecordOwner | undefined,
  visitorId: string,
): boolean =>
  owner !== undefined &&
  isCodeOwner(owner) &&
  owner.visitorId === visitorId &&
  owner.ticketId === row.ticketId;
