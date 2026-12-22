import { after } from 'next/server';
import { SDE_CACHE_TAG } from '@/data/eve-data/constants';
import { readSdeGenerations, recordExpiredGeneration } from '@/data/eve-data/sde-state';
import { expireNow } from '@/lib/cache-expiry';
import type { AnyPgDb } from '@/lib/db-types';

/** Next queues expiry during the request. Keep the generation retryable
 * until the response closes, even if the next scheduled check skips import.
 * A handler that throws later drops its queue but still runs this callback,
 * so the callback expires the tag itself before it acknowledges anything. */
export async function drainSdeInvalidation(db: AnyPgDb): Promise<boolean> {
  const { generation, invalidated } = await readSdeGenerations(db);
  if (!generation || generation === invalidated) return false;

  expireNow(SDE_CACHE_TAG);
  after(() => {
    expireNow(SDE_CACHE_TAG);
    return recordExpiredGeneration(db, generation);
  });
  return true;
}
