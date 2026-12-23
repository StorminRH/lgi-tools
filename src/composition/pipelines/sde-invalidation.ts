import { after } from 'next/server';
import { SDE_CACHE_TAG, SDE_VERSION_CACHE_TAG } from '@/data/eve-data/constants';
import { pendingSdeExpiry, readSdeGenerations, recordExpiredGeneration, recordExpiredStatus } from '@/data/eve-data/sde-state';
import { expireNow } from '@/lib/cache-expiry';
import type { AnyPgDb } from '@/lib/db-types';

/** Next queues expiry during the request. Keep the generation retryable
 * until the response closes, even if the next scheduled check skips import.
 * A handler that throws later drops its queue but still runs this callback,
 * so the callback expires the tag itself before it acknowledges anything.
 * A status that changed alone, by a command-line check for one, expires only
 * the version read. New data expires that read too. */
export async function drainSdeInvalidation(db: AnyPgDb): Promise<boolean> {
  const observed = await readSdeGenerations(db);
  const pending = pendingSdeExpiry(observed);
  if (pending === null) return false;

  const tag = pending === 'data' ? SDE_CACHE_TAG : SDE_VERSION_CACHE_TAG;
  expireNow(tag);
  after(async () => {
    expireNow(tag);
    if (pending === 'data' && observed.generation) await recordExpiredGeneration(db, observed.generation);
    await recordExpiredStatus(db, observed.displayed);
  });
  return true;
}
