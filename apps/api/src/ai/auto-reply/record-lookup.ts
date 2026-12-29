import { type CustomerRecordsPrompt, namedRecordNumbers } from '@helpdock/ai';
import { eligibleConnections, searchesByKind } from '@helpdock/connections';
import type { Db, DbTransaction, ExternalConnectionRow } from '@helpdock/db';
import {
  type ConnectionKind,
  connectionKindSchema,
  connectionStatusSchema,
  type LookedUpRecord,
} from '@helpdock/schemas';
import { statusAfter } from '../../connections/connection-status.js';
import { ConnectionsRepository } from '../../connections/connections.repository.js';
import type {
  ConnectionLookup,
  ConnectionLookupService,
} from '../../connections/lookup.service.js';
import { withSystemJob } from '../../tenant/system-job.js';
import { assistantQuery, type CustomerProof } from './record-proof.js';

/**
 * The assistant's half of a connected-system look-up (M24-09): which
 * connections serve a conversation, and what they say about the proven
 * customer. No transaction is open while a system is asked (ADR 0024).
 */

/** Newest records per connection, besides one the customer names by number. */
export const ASSISTANT_RECORDS_PER_CONNECTION = 5;

export type RecordLookups = Pick<ConnectionLookupService, 'lookUp'>;

export interface FoundForAssistant {
  readonly connectionId: string;
  readonly connectionName: string;
  readonly connectionKind: ConnectionKind;
  readonly record: LookedUpRecord;
}

export interface AssistantRecords {
  readonly found: readonly FoundForAssistant[];
  readonly lookup: CustomerRecordsPrompt['lookup'];
  /** Set when a system only showed that far back: an older record may exist. */
  readonly recentOnlyDays?: number;
}

export const NOT_LOOKED_UP: AssistantRecords = { found: [], lookup: 'not_run' };

const repository = new ConnectionsRepository();

/** The connections that serve the assistant for a department: none leaves the assistant as it was. */
export const assistantConnections = async (
  tx: DbTransaction,
  departmentId: string,
): Promise<ExternalConnectionRow[]> => {
  const facts = (await repository.list(tx)).map((row) => ({
    row,
    status: connectionStatusSchema.parse(row.status),
    showToAgents: row.showToAgents,
    useInAutoReply: row.useInAutoReply,
    departmentIds: row.departmentIds,
  }));
  return eligibleConnections(facts, { audience: 'assistant', departmentId })
    .map(({ row }) => row)
    .filter((row) => searchesByKind(connectionKindSchema.parse(row.kind)).length > 0);
};

/** Those of them that can be asked about a customer known this way. */
export const connectionsSearchableBy = (
  connections: readonly ExternalConnectionRow[],
  proof: CustomerProof,
): ExternalConnectionRow[] =>
  connections.filter(
    (connection) =>
      searchesByKind(connectionKindSchema.parse(connection.kind)).includes(proof.kind) &&
      (proof.kind !== 'externalId' || connection.externalIdIsCustomerId),
  );

export interface AssistantLookupInput {
  readonly db: Db;
  readonly lookups: RecordLookups;
  readonly brandId: string;
  readonly jobId: string;
  readonly connections: readonly ExternalConnectionRow[];
  readonly proof: CustomerProof;
  /** The message being answered, for the record numbers it names. */
  readonly text: string;
}

export const lookUpForAssistant = async (
  input: AssistantLookupInput,
): Promise<AssistantRecords> => {
  const { db, lookups, brandId, jobId, connections, proof, text } = input;
  if (connections.length === 0) {
    return NOT_LOOKED_UP;
  }
  const queries = [
    assistantQuery(proof, null, ASSISTANT_RECORDS_PER_CONNECTION),
    ...namedRecordNumbers(text).map((number) => assistantQuery(proof, number, 1)),
  ];
  const answers = await Promise.all(
    queries.map((query) => lookups.lookUp(brandId, connections, query)),
  );
  const results = answers.flat();
  await recordOutcomes(db, brandId, jobId, results);

  const found = new Map<string, FoundForAssistant>();
  for (const { connection, outcome } of results) {
    for (const record of outcome.status === 'records' ? outcome.records : []) {
      // The shared filter already refused anybody else's; this is the second look.
      if (record.matched && record.verified) {
        found.set(`${connection.id}:${record.id}`, {
          connectionId: connection.id,
          connectionName: connection.name,
          connectionKind: connectionKindSchema.parse(connection.kind),
          record,
        });
      }
    }
  }
  const windows = results.flatMap(({ outcome }) =>
    outcome.status !== 'error' && outcome.recentOnlyDays !== undefined
      ? [outcome.recentOnlyDays]
      : [],
  );
  return {
    found: [...found.values()],
    lookup: results.some(({ outcome }) => outcome.status === 'error') ? 'incomplete' : 'complete',
    ...(windows.length === 0 ? {} : { recentOnlyDays: Math.min(...windows) }),
  };
};

/** The connection's status, as the staff's card records it. */
const recordOutcomes = async (
  db: Db,
  brandId: string,
  jobId: string,
  results: readonly ConnectionLookup[],
): Promise<void> => {
  const changes = results.flatMap(({ connection, outcome, reachedSystem }) => {
    const change = reachedSystem ? statusAfter(connection, outcome, { test: false }) : undefined;
    return change === undefined ? [] : [{ connection, change }];
  });
  if (changes.length === 0) {
    return;
  }
  await withSystemJob(db, brandId, jobId, async (tx) => {
    for (const { connection, change } of changes) {
      await repository.recordOutcome(tx, connection, change);
    }
  });
};
