import { SIGNATURE_HEADER, signRequest } from '@helpdock/net';
import {
  customerRecordSchema,
  type IdentifierKind,
  MAX_RECORD_FIELDS,
  MAX_RECORDS_PER_LOOKUP,
  normalisePhone,
  recordFieldSchema,
} from '@helpdock/schemas';
import { z } from 'zod';
import type { Connector, LookupQuery, RecordOwner } from './connector.js';
import type { CredentialStore } from './credentials.js';
import { ConnectionError } from './errors.js';
import { type ConnectionTransport, requestJson } from './http.js';

/**
 * A brand's own system behind one HTTPS address (M24-02): the signed look-up
 * contract of `docs/guides/connections.md`.
 */

export const OWN_SYSTEM_CONTRACT_VERSION = 1;
export const OWN_SYSTEM_MAX_BYTES = 64 * 1024;
export const OWN_SYSTEM_SEARCHES_BY: readonly IdentifierKind[] = ['externalId', 'email', 'phone'];

/** Strict: a misspelt key would leave a record looking like nobody's. */
const ownerSchema = z.strictObject({
  externalId: z.string().max(320).optional(),
  email: z.string().max(320).optional(),
  phone: z.string().max(40).optional(),
});

/** A `key` an own system sends is dropped, so the label it wrote is what shows. */
const fieldSchema = recordFieldSchema.omit({ key: true });

const ownSystemResponseSchema = z.object({
  records: z
    .array(
      customerRecordSchema.extend({
        fields: z.array(fieldSchema).max(MAX_RECORD_FIELDS).default([]),
        customer: ownerSchema.optional(),
      }),
    )
    .max(MAX_RECORDS_PER_LOOKUP),
});

/** The body Helpdock sends: the bytes that are signed. */
export const ownSystemRequestBody = ({ purpose, customer, recordNumber }: LookupQuery): string =>
  JSON.stringify({ version: OWN_SYSTEM_CONTRACT_VERSION, purpose, customer, recordNumber });

/**
 * An owner that cannot be compared with what was sent is a mistake in the
 * system's answer, not a record that is somebody else's: it would otherwise
 * read as "no records".
 *
 * @throws {ConnectionError}
 */
const ownerOf = (owner: RecordOwner | undefined, query: LookupQuery): RecordOwner | null => {
  if (owner === undefined) {
    return null;
  }
  const asked = Object.keys(query.customer) as IdentifierKind[];
  const comparable = asked.length === 0 || asked.some((kind) => owner[kind]);
  if (!comparable || (owner.phone !== undefined && !normalisePhone(owner.phone).ok)) {
    throw new ConnectionError('invalid_response');
  }
  return owner;
};

export interface OwnSystemOptions {
  readonly url: string;
  /** The signing secret. */
  readonly credentials: Pick<CredentialStore, 'read'>;
  readonly transport?: ConnectionTransport;
  readonly now?: () => Date;
}

export const createOwnSystemConnector = ({
  url,
  credentials,
  transport = {},
  now = () => new Date(),
}: OwnSystemOptions): Connector => ({
  searchesBy: OWN_SYSTEM_SEARCHES_BY,
  attributesRecords: false,
  async find(query, signal) {
    const body = ownSystemRequestBody(query);
    const { secret } = await credentials.read();
    const answer = await requestJson(
      url,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          'user-agent': 'Helpdock-Connections/1',
          [SIGNATURE_HEADER]: signRequest(secret, Math.floor(now().getTime() / 1000), body),
        },
        body,
      },
      { transport, maxBodyBytes: OWN_SYSTEM_MAX_BYTES, signal },
    );

    const parsed = ownSystemResponseSchema.safeParse(answer);
    if (!parsed.success) {
      throw new ConnectionError('invalid_response');
    }
    return {
      records: parsed.data.records.map(({ customer, ...record }) => ({
        record,
        owner: ownerOf(customer, query),
      })),
    };
  },
});
