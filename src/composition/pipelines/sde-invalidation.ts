import { after } from 'next/server';
import { SDE_CACHE_TAG, SDE_PENDING_INVALIDATION } from '@/data/eve-data/constants';
import { getSdeMetaValue } from '@/data/eve-data/meta';
import { acknowledgeSdeInvalidation } from '@/data/eve-data/sde-state';
import { expireNow } from '@/lib/cache-expiry';
import type { AnyPgDb } from '@/lib/db-types';

/** Run under the SDE lock in a Route Handler. Publication and rollback write a
 * unique token with their data. Next queues tag expiry during the request, so
 * leave the token retryable until the response closes. */
export async function drainSdeInvalidation(db: AnyPgDb): Promise<void> {
  const token = await getSdeMetaValue(db, SDE_PENDING_INVALIDATION);
  if (!token) return;

  // Includes the version reader, which also has its own status-only tag.
  expireNow(SDE_CACHE_TAG);
  after(() => acknowledgeSdeInvalidation(db, token));
}
