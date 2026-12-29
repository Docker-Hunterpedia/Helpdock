import {
  type CustomerIdentifiers,
  type CustomerRecord,
  type IdentifierKind,
  type LookedUpRecord,
  normaliseEmail,
  normalisePhone,
  type RecordAudience,
} from '@helpdock/schemas';
import type {
  Connector,
  FoundRecord,
  LookupQuery,
  LookupResult,
  ResolvedIdentifier,
} from './connector.js';

/**
 * The two rules every connector's results pass through (DOMAIN-RULES §22): a
 * record is kept only if it is the customer's, and each audience gets only the
 * fields it may see.
 */

const IDENTIFIER_KINDS: readonly IdentifierKind[] = ['externalId', 'email', 'phone'];

const comparable = (kind: IdentifierKind, value: string): string | null => {
  if (kind === 'externalId') {
    return value;
  }
  const result = kind === 'email' ? normaliseEmail(value) : normalisePhone(value);
  return result.ok ? result.value : null;
};

/** One identifier a record's owner may be recognised by. */
interface Known {
  readonly kind: IdentifierKind;
  readonly value: string;
  readonly verified: boolean;
}

const sameAs = (kind: IdentifierKind, value: string, other: string | undefined): boolean => {
  const left = comparable(kind, value);
  return left !== null && other !== undefined && left === comparable(kind, other);
};

/**
 * What was asked for, plus what the system resolved from it: only from a
 * customer record that has the asked identifier exactly, and proved exactly as
 * much as that one.
 */
const knownIdentifiers = (
  customer: CustomerIdentifiers,
  resolved: readonly ResolvedIdentifier[],
): Known[] => [
  ...IDENTIFIER_KINDS.flatMap((kind) => {
    const asked = customer[kind];
    return asked === undefined ? [] : [{ kind, value: asked.value, verified: asked.verified }];
  }),
  ...resolved.flatMap(({ kind, value, from, customer: theirs }) => {
    const asked = customer[from];
    return asked !== undefined && sameAs(from, asked.value, theirs[from])
      ? [{ kind, value, verified: asked.verified }]
      : [];
  }),
];

const comparableNumber = (value: string): string => value.trim().replace(/^#/, '').toLowerCase();

const hasNumber = ({ record, numbers = [] }: FoundRecord, number: string): boolean =>
  [record.id, record.title, ...numbers].some(
    (candidate) => comparableNumber(candidate) === comparableNumber(number),
  );

type Ownership = Pick<LookedUpRecord, 'matched' | 'verified'>;

/** `undefined` when the record is not to be shown at all. */
const ownershipIfKept = (
  { owner }: FoundRecord,
  query: LookupQuery,
  known: readonly Known[],
  attributesRecords: boolean,
): Ownership | undefined => {
  if (owner !== null) {
    const owned = known.filter(({ kind, value }) => sameAs(kind, value, owner[kind]));
    if (owned.length > 0) {
      return { matched: true, verified: owned.some((identifier) => identifier.verified) };
    }
  }

  // "Find by order number" (the card): a member of staff may open a record
  // bought with another address. It is shown as not matched, and audited. The
  // assistant never does.
  if (query.recordNumber !== null) {
    return query.purpose === 'agent' ? { matched: false, verified: false } : undefined;
  }

  if (owner !== null || attributesRecords) {
    return undefined;
  }
  const asked = Object.values(query.customer);
  return {
    matched: true,
    verified: asked.length > 0 && asked.every((identifier) => identifier?.verified === true),
  };
};

/**
 * The record as one audience may see it, built field by field so that a
 * property nobody listed here cannot reach the model. The assistant gets no
 * link into the shop's admin and only the fields marked `customer`.
 */
export const recordForAudience = (
  record: CustomerRecord,
  audience: RecordAudience,
): CustomerRecord => ({
  id: record.id,
  type: record.type,
  title: record.title,
  status: record.status,
  date: record.date,
  url: audience === 'agent' ? record.url : null,
  fields: record.fields
    .filter((field) => audience === 'agent' || field.audience === 'customer')
    .map(({ key, label, value, audience: tag }) => ({
      ...(key === undefined ? {} : { key }),
      label,
      value,
      audience: tag,
    })),
});

/** The second filter, newest first, capped, and narrowed to the query's audience. */
export const acceptedRecords = (
  { records, resolved = [] }: LookupResult,
  query: LookupQuery,
  { attributesRecords }: Pick<Connector, 'attributesRecords'>,
): LookedUpRecord[] => {
  const known = knownIdentifiers(query.customer, resolved);
  return records
    .flatMap((entry) => {
      if (query.recordNumber !== null && !hasNumber(entry, query.recordNumber)) {
        return [];
      }
      const ownership = ownershipIfKept(entry, query, known, attributesRecords);
      return ownership === undefined
        ? []
        : [{ ...recordForAudience(entry.record, query.purpose), ...ownership }];
    })
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .slice(0, query.limit);
};
