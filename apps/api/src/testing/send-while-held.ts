import { type Db, type DbTransaction, withSystem } from '@helpdock/db';
import { sql } from 'drizzle-orm';

/**
 * Sends a request while another transaction holds what it wrote, uncommitted,
 * and commits only once the request is waiting on that lock. A lost update
 * then happens every time or never, not by timing.
 */
export const sendWhileHeld = async <T>(
  db: Db,
  brandId: string,
  write: (tx: DbTransaction) => Promise<unknown>,
  send: () => Promise<T>,
): Promise<T> => {
  const { pending } = await withSystem(db, brandId, async (tx) => {
    await write(tx);
    const sent = send();
    await untilSomethingWaits(db);

    return { pending: sent };
  });

  return pending;
};

const ATTEMPTS = 500;
const PAUSE_MS = 10;

const untilSomethingWaits = async (db: Db): Promise<void> => {
  for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
    const waiting = await db.execute(
      sql`SELECT 1 FROM pg_stat_activity WHERE wait_event_type = 'Lock'`,
    );
    if (waiting.length > 0) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
  }
  throw new Error('The request never waited for the held row');
};
