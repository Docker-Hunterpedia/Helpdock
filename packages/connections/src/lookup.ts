import type { CustomerIdentifiers, LookedUpRecord } from '@helpdock/schemas';
import type { Connector, LookupQuery } from './connector.js';
import { ConnectionError } from './errors.js';
import { acceptedRecords } from './records.js';

/** The whole time a look-up may take, every connection in parallel. */
export const LOOKUP_TIMEOUT_MS = 5000;

export interface ConnectionSettings {
  /** The brand says its signed `user_id` is this system's customer id. */
  readonly externalIdIsCustomerId: boolean;
}

/**
 * The query as one connection may be asked it: only identifiers its system
 * searches by, the external id only when the brand says it is the customer id,
 * and for the assistant only proven ones.
 *
 * @throws {ConnectionError} `no_identifier` when nothing is left to search by,
 * unless an agent is looking a number up.
 */
export const queryFor = (
  connector: Pick<Connector, 'searchesBy'>,
  settings: ConnectionSettings,
  query: LookupQuery,
): LookupQuery => {
  const usable = connector.searchesBy.filter(
    (kind) => kind !== 'externalId' || settings.externalIdIsCustomerId,
  );
  const customer: CustomerIdentifiers = Object.fromEntries(
    usable.flatMap((kind) => {
      const identifier = query.customer[kind];
      return identifier === undefined || (query.purpose === 'assistant' && !identifier.verified)
        ? []
        : [[kind, identifier]];
    }),
  );

  const byNumberAlone = query.purpose === 'agent' && query.recordNumber !== null;
  if (Object.keys(customer).length === 0 && !byNumberAlone) {
    throw new ConnectionError('no_identifier');
  }
  return { ...query, customer };
};

/** Asks one connector an already narrowed query and filters what comes back. */
export const lookUpRecords = async (
  connector: Connector,
  query: LookupQuery,
  signal: AbortSignal,
): Promise<LookedUpRecord[]> =>
  acceptedRecords(await connector.find(query, signal), query, connector);
