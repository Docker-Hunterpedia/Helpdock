import {
  type CustomerIdentifiers,
  type CustomerRecord,
  type IdentifierKind,
  type LookedUpRecord,
  normaliseEmail,
  normalisePhone,
  type RecordAudience,
} from '@helpdock/schemas';
import type { Connector, FoundRecord, LookupQuery, RecordOwner } from './connector.js';

/**
 * The two rules every connector's results pass through (DOMAIN-RULES §21): a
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

/** The identifiers of the query that the record's owner has exactly. */
const matches = (customer: CustomerIdentifiers, owner: RecordOwner) =>
  IDENTIFIER_KINDS.flatMap((kind) => {
    const asked = customer[kind];
    const owned = owner[kind];
    if (asked === undefined || owned === undefined) {
      return [];
    }
    const left = comparable(kind, asked.value);
    return left !== null && left === comparable(kind, owned) ? [asked] : [];
  });

const comparableNumber = (value: string): string => value.trim().replace(/^#/, '').toLowerCase();

const hasNumber = (record: CustomerRecord, number: string): boolean =>
  [record.id, record.title].some(
    (candidate) => comparableNumber(candidate) === comparableNumber(number),
  );

/** `undefined` when the record is not to be shown at all. */
const verifiedIfKept = (
  { owner }: FoundRecord,
  query: LookupQuery,
  attributesRecords: boolean,
): boolean | undefined => {
  if (owner !== null) {
    const matched = matches(query.customer, owner);
    if (matched.length > 0) {
      return matched.some((identifier) => identifier.verified);
    }
  }

  // "Find by order number" (the card): an agent may open a record bought with
  // another address. It is shown as unproved. The assistant never does.
  if (query.recordNumber !== null) {
    return query.purpose === 'agent' ? false : undefined;
  }

  if (owner !== null || attributesRecords) {
    return undefined;
  }
  const asked = Object.values(query.customer);
  return asked.length > 0 && asked.every((identifier) => identifier?.verified === true);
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
    .map(({ label, value, audience: tag }) => ({ label, value, audience: tag })),
});

/** The second filter, newest first, capped, and narrowed to the query's audience. */
export const acceptedRecords = (
  found: readonly FoundRecord[],
  query: LookupQuery,
  { attributesRecords }: Pick<Connector, 'attributesRecords'>,
): LookedUpRecord[] =>
  found
    .flatMap((entry) => {
      if (query.recordNumber !== null && !hasNumber(entry.record, query.recordNumber)) {
        return [];
      }
      const verified = verifiedIfKept(entry, query, attributesRecords);
      return verified === undefined
        ? []
        : [{ ...recordForAudience(entry.record, query.purpose), verified }];
    })
    .sort((a, b) => Date.parse(b.date) - Date.parse(a.date))
    .slice(0, query.limit);
