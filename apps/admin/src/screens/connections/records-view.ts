import type {
  ConnectionRecords,
  CustomerIdentifiers,
  LookedUpRecord,
  StatusColor,
} from '@helpdock/schemas';

/** What the card shows of one connection's records at most (`Admin/Ticket-CustomerRecords`). */
export const RECORDS_SHOWN = 5;

/**
 * "Orders" for a shop. An own system names its own things, so a card with one
 * type of record takes that type as its title, and otherwise says "Records".
 */
export type CardTitle =
  | { readonly kind: 'orders' }
  | { readonly kind: 'records' }
  | { readonly kind: 'type'; readonly type: string };

export const cardTitle = (results: readonly ConnectionRecords[]): CardTitle => {
  if (results.some((result) => result.kind !== 'custom')) {
    return { kind: 'orders' };
  }
  const types = new Set(
    results.flatMap((result) =>
      result.status === 'records' ? result.records.map((entry) => entry.type) : [],
    ),
  );
  const [type, ...others] = types;
  return type !== undefined && others.length === 0 ? { kind: 'type', type } : { kind: 'records' };
};

export const newestFirst = (records: readonly LookedUpRecord[]): LookedUpRecord[] =>
  records.toSorted((a, b) => Date.parse(b.date) - Date.parse(a.date));

/**
 * The identifier the card names, in the warning and in "none found": what a
 * person recognises first.
 */
export const namedIdentifier = (customer: CustomerIdentifiers): string | null =>
  (customer.email ?? customer.phone ?? customer.externalId)?.value ?? null;

/**
 * The identifier a warning is about: a record of this customer's was found, and
 * the person has not proved the identifier is theirs. A record opened by number
 * that is not matched has its own warning instead.
 */
export const unprovedIdentifier = (
  customer: CustomerIdentifiers,
  results: readonly ConnectionRecords[],
): string | null => {
  const unproved = results.some(
    (result) =>
      result.status === 'records' &&
      result.records.some((entry) => entry.matched && !entry.verified),
  );
  if (!unproved) {
    return null;
  }
  const first = [customer.email, customer.phone, customer.externalId].find(
    (identifier) => identifier !== undefined && !identifier.verified,
  );
  return first?.value ?? namedIdentifier(customer);
};

/** A system's status is its own word; the common English ones get a hue, the rest none. */
const TONE_BY_WORD: Readonly<Record<string, StatusColor>> = {
  shipped: 'info',
  'in transit': 'info',
  delivered: 'success',
  completed: 'success',
  confirmed: 'success',
  paid: 'success',
  pending: 'warning',
  processing: 'warning',
  'on hold': 'warning',
  cancelled: 'danger',
  canceled: 'danger',
  failed: 'danger',
};

export const statusTone = (status: string): StatusColor | 'neutral' => {
  const word = status.trim().toLowerCase();
  // Not a bare lookup: a system may answer "constructor".
  return (Object.hasOwn(TONE_BY_WORD, word) ? TONE_BY_WORD[word] : undefined) ?? 'neutral';
};
