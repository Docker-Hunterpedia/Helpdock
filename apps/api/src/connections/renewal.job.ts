import { createHash } from 'node:crypto';
import type { Keyring } from '@helpdock/config';
import {
  ConnectionError,
  type ConnectionTransport,
  type CredentialStore,
  RENEWABLE_KINDS,
  renewConnection,
} from '@helpdock/connections';
import { type Db, type ExternalConnectionRow, externalConnections, withSystem } from '@helpdock/db';
import {
  type ConnectionsRenewPayload,
  connectionsRenewJob,
  connectionsRenewJobId,
  connectionsRenewScheduleJob,
  type JobLogger,
  parseJobPayloadOrFail,
} from '@helpdock/jobs';
import { connectionKindSchema } from '@helpdock/schemas';
import type { Job } from 'bullmq';
import { and, inArray } from 'drizzle-orm';
import { isBrandGone } from '../brands/brand-availability.js';
import { liveBrandIds } from '../tenant/live-brands.js';
import { ConnectionsRepository } from './connections.repository.js';
import { createCredentialStore } from './credential-store.js';

/**
 * Keeps the tokens of a quiet store from ending (M24-05, M24-06): once a day,
 * spread over an hour, one job per active brand replaces the tokens that are due, through the same
 * lease as a look-up. One attempt per connection and run; a job is never
 * retried, and each refresh stores its own answer with no transaction held
 * while the vendor is asked.
 */

export interface ConnectionRenewalOptions {
  readonly db: Db;
  readonly keyring: Keyring;
  readonly transport: ConnectionTransport;
  readonly log: JobLogger;
  readonly queue: {
    add(payload: ConnectionsRenewPayload, jobId: string, delayMs: number): Promise<void>;
  };
  readonly now?: () => Date;
}

const SPREAD_MS = 60 * 60 * 1000;

/**
 * A brand's place in the hour: from its random id, so that installs do not all
 * ask a vendor at the same minute.
 */
const delayOf = (brandId: string): number =>
  createHash('sha256').update(brandId).digest().readUInt32BE(0) % SPREAD_MS;

/** `undefined` for a job that is not one of these. */
export const createConnectionRenewalProcessor = ({
  db,
  keyring,
  transport,
  log,
  queue,
  now = () => new Date(),
}: ConnectionRenewalOptions): ((job: Job) => Promise<void> | undefined) => {
  const repository = new ConnectionsRepository();

  const schedule = async (): Promise<void> => {
    const runDate = now().toISOString().slice(0, 10);
    for (const brandId of await liveBrandIds(db, 'active')) {
      const payload = { brandId, runDate };
      await queue.add(payload, connectionsRenewJobId(payload), delayOf(brandId));
    }
  };

  const credentialsOf = (brandId: string, connection: ExternalConnectionRow): CredentialStore =>
    createCredentialStore({ db, keyring, repository, brandId, connection });

  const renewBrand = async ({ brandId }: ConnectionsRenewPayload): Promise<void> => {
    // Disabled or awaiting deletion since the job was queued: nothing is sent for it.
    if (await isBrandGone(db, brandId)) {
      return;
    }
    const rows = await withSystem(db, brandId, (tx) =>
      tx
        .select()
        .from(externalConnections)
        .where(
          and(
            inArray(externalConnections.kind, [...RENEWABLE_KINDS]),
            inArray(externalConnections.status, ['connected', 'error', 'needs_auth']),
          ),
        ),
    );
    for (const row of rows) {
      const fields = { job: connectionsRenewJob.name, brandId, connectionId: row.id };
      try {
        const renewed = await renewConnection(connectionKindSchema.parse(row.kind), {
          baseUrl: row.baseUrl,
          credentials: credentialsOf(brandId, row),
          transport,
        });
        if (renewed) {
          log.info(fields, 'connected system tokens renewed');
        }
      } catch (error) {
        // The code alone: a message or a cause could carry what the system sent.
        const code = error instanceof ConnectionError ? error.code : 'unexpected';
        log.warn({ ...fields, code }, 'connected system tokens not renewed');
      }
    }
  };

  return (job) => {
    if (job.name === connectionsRenewScheduleJob.name) {
      return schedule();
    }
    if (job.name !== connectionsRenewJob.name) {
      return undefined;
    }
    return renewBrand(parseJobPayloadOrFail(connectionsRenewJob, job.data));
  };
};
