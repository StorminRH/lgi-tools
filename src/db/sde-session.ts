import { sql } from 'drizzle-orm';
import { SDE_MAX_DURATION_SECONDS } from '@/config/sde';
import type { AnyPgDb, PostgresJsDb } from '@/lib/db-types';
import { errorChainSome } from '@/lib/error-chain';
import { ADVISORY_LOCKS } from './lock-keys';

const settings = {
  statement_timeout: `${SDE_MAX_DURATION_SECONDS + 15}s`,
  // The lock is only ever held for database work, so a longer wait means a stuck writer.
  lock_timeout: '60s',
  idle_in_transaction_session_timeout: '60s',
  tcp_keepalives_idle: '30',
  tcp_keepalives_interval: '10',
  tcp_keepalives_count: '3',
};

export function configureSdePublication(tx: AnyPgDb) {
  return tx.execute(sql`
    SELECT set_config(key, value, true) FROM jsonb_each_text(${JSON.stringify(settings)}::text::jsonb)
  `);
}

/** Another writer kept the lock for the whole wait. Says nothing about the data. */
export class SdeLockBusy extends Error {}

function rethrowLockWait(error: unknown): never {
  if (!errorChainSome(error, node => (node as { code?: unknown }).code === '55P03')) throw error;
  throw new SdeLockBusy('Another SDE write is still going', { cause: error });
}

/** A claim that never got the lock answers as it would for a run in progress. */
export function busyIfLocked(error: unknown): 'busy' {
  if (error instanceof SdeLockBusy) return 'busy';
  throw error;
}

/** Waits for every other SDE writer to finish, then keeps them out until this
 * transaction ends. Nothing that holds it may call the network: read and ask
 * first, take it, and check that what was read still stands. */
export async function lockSdeWrites(tx: AnyPgDb): Promise<void> {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(${ADVISORY_LOCKS.sdeIngest})`).catch(rethrowLockWait);
}

/** One write to the installed SDE or its records, alone under the lock. */
export function withSdeWrite<T>(db: PostgresJsDb, work: (tx: AnyPgDb) => Promise<T>): Promise<T> {
  return db.transaction(async tx => {
    await configureSdePublication(tx);
    await lockSdeWrites(tx);
    return work(tx);
  });
}

type SdeLockHolder = {
  pid: number;
  backend_start: string | null;
  state: string | null;
  state_change: string | null;
};

// Static SQL for the HTTP admin read. No query text, connection details or
// parameters. The lock may already have been released.
const holderQuery = `
  SELECT a.pid, a.backend_start, a.state, a.state_change
  FROM pg_locks l JOIN pg_stat_activity a ON a.pid = l.pid
  WHERE l.locktype = 'advisory' AND l.granted AND l.objsubid = 1
    AND l.database = (SELECT oid FROM pg_database WHERE datname = current_database())
    AND (l.classid::bigint << 32 | l.objid::bigint) = ${ADVISORY_LOCKS.sdeIngest}
  LIMIT 1
`;

export const sdeLockHolder = sql<SdeLockHolder | null>`(SELECT row_to_json(h) FROM (${sql.raw(holderQuery)}) h)`;
