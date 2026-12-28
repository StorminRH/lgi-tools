import { and, asc, eq, gt, inArray, sql } from 'drizzle-orm';
import { cacheLife, cacheTag } from 'next/cache';
import { storedExpiry, untilExpires } from '@/data/esi-store';
import { db as defaultDb } from '@/db';
import { groupBy, sortedUniqueIds } from '@/lib/array';
import { withColdStartRetry } from '@/lib/neon-cold-start-retry';
import { computeHistoryInputs } from './aggregate';
import { HISTORY_ADV_WINDOWS, HISTORY_STABILITY_WINDOW_DAYS } from './constants';
import { historyKey, MARKET_HISTORY_TAG } from './keys';
import { marketHistory } from './schema';
import type { HistoryDailyRow, MarketHistoryInputs } from './types';

/** The longest window any scoring input looks back over. */
const LONGEST_WINDOW_DAYS = Math.max(...HISTORY_ADV_WINDOWS, HISTORY_STABILITY_WINDOW_DAYS);

/**
 * The stored days the scoring inputs read. Their windows count back from each
 * type's latest stored day, not from today, so a thinly traded type keeps its
 * whole window however long ago it last traded.
 */
export async function getStoredHistory(
  typeIds: number[],
): Promise<Map<number, HistoryDailyRow[]>> {
  if (typeIds.length === 0) return new Map();
  const newest = defaultDb
    .select({
      typeId: marketHistory.typeId,
      before: sql<string>`max(${marketHistory.date}) - ${LONGEST_WINDOW_DAYS}::integer`.as('before'),
    })
    .from(marketHistory)
    .where(inArray(marketHistory.typeId, typeIds))
    .groupBy(marketHistory.typeId)
    .as('newest');
  const rows = await defaultDb
    .select({
      typeId: marketHistory.typeId,
      date: marketHistory.date,
      average: marketHistory.average,
      highest: marketHistory.highest,
      lowest: marketHistory.lowest,
      volume: marketHistory.volume,
      orderCount: marketHistory.orderCount,
    })
    .from(marketHistory)
    .innerJoin(newest, and(eq(marketHistory.typeId, newest.typeId), gt(marketHistory.date, newest.before)))
    .orderBy(asc(marketHistory.date));

  return groupBy(rows, (r) => r.typeId, ({ typeId: _typeId, ...day }): HistoryDailyRow => day);
}

/** The scoring inputs of each type's stored history, by ascending type id. The same ids in any order share one entry. */
export function getMarketHistoryInputs(typeIds: readonly number[]): Promise<MarketHistoryInputs[]> {
  return readHistoryInputs(sortedUniqueIds(typeIds));
}

/**
 * The scoring inputs of each type's stored history, cached across instances
 * under the dataset's tag until the earliest of the requested series
 * expires; a history commit clears the tag sooner.
 */
async function readHistoryInputs(typeIds: number[]): Promise<MarketHistoryInputs[]> {
  'use cache: remote';
  cacheTag(MARKET_HISTORY_TAG);
  const [stored, expiresAt] = await Promise.all([
    withColdStartRetry(() => getStoredHistory(typeIds)),
    storedExpiry(typeIds.map(historyKey)),
  ]);
  cacheLife(untilExpires(expiresAt));
  const out: MarketHistoryInputs[] = [];
  for (const id of typeIds) {
    const rows = stored.get(id);
    if (rows && rows.length > 0) out.push(computeHistoryInputs(id, rows));
  }
  return out;
}
