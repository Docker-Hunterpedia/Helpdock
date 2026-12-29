import type {
  CustomerIdentifiers,
  CustomerRecord,
  IdentifierKind,
  RecordAudience,
} from '@helpdock/schemas';

/**
 * What one connector is, whatever system it talks to. A connector only reads:
 * `find` changes nothing in the connected system. It has no separate "test":
 * testing a connection is a `find` for an address the admin types.
 */

export interface LookupQuery {
  /** Who the answer is for. For `assistant`, every identifier here is proven. */
  readonly purpose: RecordAudience;
  /** One identifier of each kind at most, already narrowed to what this connector searches by. */
  readonly customer: CustomerIdentifiers;
  /**
   * Set for a look-up by number: return that record only. For `assistant`,
   * only if it is the customer's; for `agent`, also if it is another's.
   */
  readonly recordNumber: string | null;
  /** The most records wanted, newest first. */
  readonly limit: number;
}

/** Who the connected system says a record belongs to. Phone in E.164. */
export interface RecordOwner {
  readonly externalId?: string | undefined;
  readonly email?: string | undefined;
  readonly phone?: string | undefined;
}

export interface FoundRecord {
  readonly record: CustomerRecord;
  readonly owner: RecordOwner | null;
  /** Other forms of its number a customer may name, beside its id and title. */
  readonly numbers?: readonly string[];
}

/**
 * An identifier the system gave for one that was asked (a shop's customer id
 * for an email), to check ownership against. It counts only if the system's own
 * customer record has the asked identifier exactly, and is proved no more than
 * that identifier is. The shared filter applies both rules.
 */
export interface ResolvedIdentifier {
  readonly kind: IdentifierKind;
  readonly value: string;
  /** The kind of the asked identifier it was found by. */
  readonly from: IdentifierKind;
  /** The identifiers of the system's customer record that matched. */
  readonly customer: RecordOwner;
}

export interface LookupResult {
  readonly records: readonly FoundRecord[];
  readonly resolved?: readonly ResolvedIdentifier[];
  /**
   * Set when the system only showed records of the last so many days: an older
   * one may exist. Finding nothing then does not mean there is nothing.
   */
  readonly windowDays?: number | undefined;
}

export interface Connector {
  readonly searchesBy: readonly IdentifierKind[];
  /**
   * Whether the system names each record's customer. A record without an owner
   * from such a system is dropped. `false` only for an own system, whose code
   * decides what belongs to whom.
   */
  readonly attributesRecords: boolean;
  /** @throws {ConnectionError} */
  find(query: LookupQuery, signal: AbortSignal): Promise<LookupResult>;
}
