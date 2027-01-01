import { desc, inArray } from 'drizzle-orm';
import { cacheLife, cacheTag } from 'next/cache';
import { db } from '@/db';
import { withColdStartRetry } from '@/lib/neon-cold-start-retry';
import type { RetryBudget } from '@/lib/retry-budget';
import { refreshPrices, type RefreshSummary } from './ingest';
import { WH_SITE_PRICES_TAG } from './keys';
import { listStaleTypeIds } from './queries';
import { marketPrices } from './schema';
import type { AnyPgDb, PostgresJsDb } from '@/lib/db-types';

export type CachedRefreshResult =
  | { status: 'cached'; reason: 'empty-set'; lastUpdatedAt: Date | null }
  | { status: 'refreshed'; lastUpdatedAt: Date; summary: RefreshSummary };

async function getPricesFreshness(
  db: AnyPgDb,
  typeIds?: number[],
): Promise<{ lastUpdatedAt: Date | null }> {
  const [row] = await withColdStartRetry(() =>
    db.select({ updatedAt: marketPrices.updatedAt })
      .from(marketPrices)
      .where(typeIds && inArray(marketPrices.typeId, typeIds))
      .orderBy(desc(marketPrices.updatedAt))
      .limit(1),
  );
  return { lastUpdatedAt: row?.updatedAt ?? null };
}

/**
 * Shared by every site guide. Prerendering the timestamp under the global
 * market tag would evict every guide whenever Industry wrote any price.
 */
export async function getCachedPricesFreshness(siteTypeIds: number[]): Promise<{ lastUpdatedAt: Date | null }> {
  'use cache: remote';
  cacheLife('max');
  cacheTag(WH_SITE_PRICES_TAG);
  return siteTypeIds.length ? getPricesFreshness(db, siteTypeIds) : { lastUpdatedAt: null };
}

export async function refreshStalePrices(database: PostgresJsDb, retry?: RetryBudget): Promise<CachedRefreshResult> {
  const typeIds = await withColdStartRetry(() => listStaleTypeIds(database));
  if (typeIds.length === 0) {
    const { lastUpdatedAt } = await getPricesFreshness(database);
    return { status: 'cached', reason: 'empty-set', lastUpdatedAt };
  }

  const summary = await refreshPrices(database, typeIds, retry);
  const { lastUpdatedAt } = await getPricesFreshness(database);
  return {
    status: 'refreshed',
    lastUpdatedAt: lastUpdatedAt ?? new Date(),
    summary,
  };
}
