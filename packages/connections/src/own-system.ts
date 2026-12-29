import { SIGNATURE_HEADER, signRequest } from '@helpdock/net';
import {
  customerRecordSchema,
  type IdentifierKind,
  MAX_RECORDS_PER_LOOKUP,
} from '@helpdock/schemas';
import { z } from 'zod';
import type { Connector, LookupQuery, RecordOwner } from './connector.js';
import { ConnectionError } from './errors.js';
import { type ConnectionTransport, requestJson } from './http.js';

/**
 * A brand's own system behind one HTTPS address (M24-02): the signed look-up
 * contract of `docs/guides/connections.md`.
 */

export const OWN_SYSTEM_CONTRACT_VERSION = 1;
export const OWN_SYSTEM_MAX_BYTES = 64 * 1024;
export const OWN_SYSTEM_SEARCHES_BY: readonly IdentifierKind[] = ['externalId', 'email', 'phone'];

const ownerSchema = z.object({
  externalId: z.string().max(320).optional(),
  email: z.string().max(320).optional(),
  phone: z.string().max(40).optional(),
});

const ownSystemResponseSchema = z.object({
  records: z
    .array(customerRecordSchema.extend({ customer: ownerSchema.optional() }))
    .max(MAX_RECORDS_PER_LOOKUP),
});

/** The body Helpdock sends: the bytes that are signed. */
export const ownSystemRequestBody = ({ purpose, customer, recordNumber }: LookupQuery): string =>
  JSON.stringify({ version: OWN_SYSTEM_CONTRACT_VERSION, purpose, customer, recordNumber });

/** An owner naming nobody says nothing, the same as no owner. */
const ownerOf = (owner: RecordOwner | undefined): RecordOwner | null =>
  owner !== undefined && Object.values(owner).some(Boolean) ? owner : null;

export interface OwnSystemOptions {
  readonly url: string;
  readonly secret: string;
  readonly transport?: ConnectionTransport;
  readonly now?: () => Date;
}

export const createOwnSystemConnector = ({
  url,
  secret,
  transport = {},
  now = () => new Date(),
}: OwnSystemOptions): Connector => ({
  searchesBy: OWN_SYSTEM_SEARCHES_BY,
  attributesRecords: false,
  async find(query, signal) {
    const body = ownSystemRequestBody(query);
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
    return parsed.data.records.map(({ customer, ...record }) => ({
      record,
      owner: ownerOf(customer),
    }));
  },
});
