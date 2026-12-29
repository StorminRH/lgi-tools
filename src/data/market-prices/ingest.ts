import { sql } from 'drizzle-orm';
import { recordMetas, type EsiResponseMeta } from '@/data/esi-store';
import type { PriceSourceCounts } from '@/lib/alerts';
import { chunk } from '@/lib/array';
import type { AnyPgDb } from '@/lib/db-types';
import { excluded, excludedSet } from '@/lib/db-upsert';
import { withColdStartRetry } from '@/lib/neon-cold-start-retry';
import type { RetryBudget } from '@/lib/retry-budget';
import { readPricedTypeIds } from './queries';
import { marketPrices } from './schema';
import { fetchPricesFromSource } from './source';
import type { RawMarketPrice } from './types';

/** Rows per market_prices insert: 13 binds a row for a priced upsert, far below the bind-parameter cap. */
const INSERT_BATCH = 1000;

export interface RefreshSummary extends PriceSourceCounts {
  requested: number;
  written: number;
  durationMs: number;
  /** ESI's maintenance pause held types back, so their stored prices are not from this sweep. */
  paused?: boolean;
}

export async function refreshPrices(
  db: AnyPgDb,
  typeIds: number[],
  retry?: RetryBudget,
): Promise<RefreshSummary> {
  if (typeIds.length === 0) {
    return {
      requested: 0,
      fetched: 0,
      written: 0,
      durationMs: 0,
      esiCount: 0,
      fuzzworkFallbackCount: 0,
      budgetExhausted: false,
    };
  }
  const { prices: raw, budgetExhausted, metaByType, paused } = await fetchPricesFromSource(
    typeIds,
    (held) => withColdStartRetry(() => readPricedTypeIds(db, held)),
    retry,
  );
  const summary = await persistPrices(db, raw, {
    requested: typeIds.length,
    budgetExhausted,
    // Use the same observation time as the validator, as on-view writes do.
    // A long sweep can finish after a newer interactive read.
    fetchedAtByType: new Map([...metaByType].map(([id, meta]) => [id, new Date(meta.checkedAt)])),
    staleAfterByType: staleAfterFromMetas(metaByType),
  });
  // Outside a request, so the cron clears its own tag once it has run.
  await recordMetas([...metaByType.values()]);
  return paused ? { ...summary, paused } : summary;
}

/** Each ESI-priced type expires when CCP said; an answer with no expiry at all is due at once. */
function staleAfterFromMetas(metaByType: ReadonlyMap<number, EsiResponseMeta>): Map<number, Date> {
  return new Map([...metaByType].map(([typeId, meta]) => [typeId, new Date(meta.expiresAt ?? meta.checkedAt)]));
}

/**
 * NULL-priced rows with epoch staleness and source 'esi', so the nightly bulk sweep prices newly seen
 * types overnight. The SDE pipeline seeds every tracked type through here and the board seeds unpriced
 * owned types. Existing rows are never touched; returns how many rows this call inserted.
 */
export async function seedPlaceholderPrices(db: AnyPgDb, typeIds: readonly number[]): Promise<number> {
  const updatedAt = new Date();
  const staleAfter = new Date(0);
  let inserted = 0;
  for (const batch of chunk(typeIds, INSERT_BATCH)) {
    const written = await db
      .insert(marketPrices)
      .values(batch.map((typeId) => ({ typeId, updatedAt, staleAfter, source: 'esi' as const })))
      .onConflictDoNothing()
      .returning({ typeId: marketPrices.typeId });
    inserted += written.length;
  }
  return inserted;
}

/**
 * Writes the priced rows. `stale_after` is CCP's expiry for an ESI row and
 * the fetch time for a Fuzzwork one, which has no ESI expiry and is due
 * again at once; the response store, not this column, decides freshness.
 */
export async function persistPrices(
  db: AnyPgDb,
  raw: RawMarketPrice[],
  meta?: {
    requested?: number;
    budgetExhausted?: boolean;
    fetchedAtByType?: ReadonlyMap<number, Date>;
    staleAfterByType?: ReadonlyMap<number, Date>;
    /** Report only rows that won the upsert, before the next batch can fail. */
    onBatchWritten?: (typeIds: number[]) => void;
  },
): Promise<RefreshSummary> {
  const start = Date.now();
  const summary: RefreshSummary = {
    requested: meta?.requested ?? raw.length,
    fetched: raw.length,
    written: 0,
    durationMs: 0,
    esiCount: 0,
    fuzzworkFallbackCount: 0,
    budgetExhausted: meta?.budgetExhausted ?? false,
  };

  for (const r of raw) {
    if (r.source === 'esi') summary.esiCount++;
    else summary.fuzzworkFallbackCount++;
  }
  if (raw.length === 0) {
    summary.durationMs = Date.now() - start;
    return summary;
  }

  const now = new Date();
  const rows = raw.map((r) => {
    const updatedAt = meta?.fetchedAtByType?.get(r.typeId) ?? now;
    return {
      typeId: r.typeId,
      bestBuy: r.bestBuy,
      bestSell: r.bestSell,
      pct5Buy: r.pct5Buy,
      pct5Sell: r.pct5Sell,
      buyVolume: r.buyVolume,
      sellVolume: r.sellVolume,
      buyDepth: r.buyDepth,
      sellDepth: r.sellDepth,
      regionalDiscount: r.regionalDiscount ?? null,
      updatedAt,
      staleAfter: meta?.staleAfterByType?.get(r.typeId) ?? updatedAt,
      source: r.source,
    };
  });

  for (const batch of chunk(rows, INSERT_BATCH)) {
    const written = await db
      .insert(marketPrices)
      .values(batch)
      .onConflictDoUpdate({
        target: marketPrices.typeId,
        set: excludedSet(marketPrices, [
          'bestBuy',
          'bestSell',
          'pct5Buy',
          'pct5Sell',
          'buyVolume',
          'sellVolume',
          'buyDepth',
          'sellDepth',
          'regionalDiscount',
          'updatedAt',
          'staleAfter',
          'source',
        ]),
        setWhere: sql`${marketPrices.updatedAt} <= ${excluded(marketPrices.updatedAt)}`,
      })
      .returning({ typeId: marketPrices.typeId });
    summary.written += written.length;
    meta?.onBatchWritten?.(written.map(({ typeId }) => typeId));
  }

  summary.durationMs = Date.now() - start;
  return summary;
}
