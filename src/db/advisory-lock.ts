import type { ReservedConnection, Sql } from './index';
import { ADVISORY_LOCKS } from './lock-keys';

export { ADVISORY_LOCKS };
export type { ReservedConnection };

export type AdvisoryLockOutcome<T> =
  | { busy: true }
  | { busy: false; result: T };

export async function withAdvisoryLock<T>(
  client: Sql,
  lockKey: number,
  work: (reserved: ReservedConnection) => Promise<T>,
): Promise<AdvisoryLockOutcome<T>> {
  const reserved = await client.reserve();
  try {
    const [row] = await reserved<{ got: boolean }[]>`
      SELECT pg_try_advisory_lock(${lockKey}) AS got
    `;
    if (!row) throw new Error('advisory lock query returned no row');
    if (!row.got) return { busy: true };
    try {
      return { busy: false, result: await work(reserved) };
    } finally {
      await reserved`SELECT pg_advisory_unlock(${lockKey})`;
    }
  } finally {
    reserved.release();
  }
}
