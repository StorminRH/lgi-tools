import { isDeepStrictEqual } from 'node:util';
import { after } from 'next/server';
import { commit, isExpired, storedExpiries, storedRows, type EsiResponseMeta, type StoredRow } from '@/data/esi-store';
import { db } from '@/db';
import type { PriceSourceCounts } from '@/lib/alerts';
import { dedupe } from '@/lib/array';
import { bestEffort } from '@/lib/best-effort';
import { runWriteBehind, type WriteBehindResult } from '@/lib/write-behind';
import { persistPrices } from './ingest';
import { MARKET_PRICES_TAG, priceKey } from './keys';
import { getPrices } from './queries';
import { fetchPricesPerType, type ReadPriced, type SourcePrices } from './source';
import type { MarketPrice, RawMarketPrice } from './types';

export interface LivePricesMetrics {
  requested: number;
  returned: number;
  esiCount: number;
  fuzzworkFallbackCount: number;
}

const SCOPE = 'market-prices/refresh-on-view';

export interface LivePricesResult {
  prices: Map<number, MarketPrice>;
  degraded: PriceSourceCounts;
  metrics: LivePricesMetrics;
}

const NOTHING_FETCHED: SourcePrices = { prices: [], budgetExhausted: false, metaByType: new Map() };

/** A row seeded before its first fetch holds no price yet. */
function hasPrice(row: MarketPrice | undefined): boolean {
  return row !== undefined && (row.bestBuy !== null || row.bestSell !== null || row.pct5Buy !== null || row.pct5Sell !== null);
}

/** A stored price with the store's expiry as its stale-after; a key with none is already due. */
function served(row: MarketPrice, expiresAt: number | null): MarketPrice {
  return { ...row, staleAfter: new Date(expiresAt ?? row.updatedAt.getTime()) };
}

// An earlier request can finish writing a different price after a 304.
// Renew only the unchanged seed or a replacement that carries the winning
// answer's own timestamps. A replacement never borrows a longer lifetime.
function validatedExpiry(row: MarketPrice, seed: MarketPrice | undefined, stamp: StoredRow | null | undefined): number | null {
  if (!stamp || row.source !== 'esi' || row.updatedAt.getTime() > stamp.checkedAt) return null;
  if (isDeepStrictEqual(row, seed)) return stamp.expiresAt;
  if (row.updatedAt.getTime() === stamp.checkedAt && row.staleAfter?.getTime() === stamp.expiresAt) return stamp.expiresAt;
  return null;
}

/** A 304 or another worker's refresh can renew an expiry after we read the
 * seed. Read those prices together, after validation, so a newer expiry
 * never vouches for an older price. A concurrent fallback stays due. */
async function readRenewed(
  prices: Map<number, MarketPrice>,
  seed: ReadonlyMap<number, MarketPrice>,
  renewed: ReadonlyMap<number, number>,
): Promise<void> {
  if (!renewed.size) return;
  const now = Date.now();
  const ids = [...renewed.keys()].filter(id => !isExpired(renewed.get(id)!, now));
  if (!ids.length) return;
  // A later answer can win the store's conditional upsert. Read the winning
  // stamps first, then the rows, leaving any still-newer write due.
  const stamps = await storedRows(ids.map(priceKey));
  const rows = await getPrices(ids);
  ids.forEach((id, i) => {
    const row = rows.get(id);
    if (!row) return;
    prices.set(id, served(row, validatedExpiry(row, seed.get(id), stamps[i])));
  });
}

export type PriceWriteObserver = (result: WriteBehindResult, writtenTypeIds: readonly number[]) => void | Promise<void>;

/** The write that lands after the response: the rows first, then their ESI meta, so a failed write records no expiry. */
function writeBehind(
  live: SourcePrices,
  stamps: { fetchedAtByType: Map<number, Date>; staleAfterByType: Map<number, Date> },
  onWriteBehind: PriceWriteObserver | undefined,
): void {
  // A later batch or metadata failure does not roll back earlier price writes.
  const writtenTypeIds: number[] = [];
  after(() =>
    runWriteBehind(
      SCOPE,
      live.prices.length,
      async () => {
        const { written } = await persistPrices(db, live.prices, {
          ...stamps,
          onBatchWritten: (ids) => writtenTypeIds.push(...ids),
        });
        await commit([...live.metaByType.values()], { tag: MARKET_PRICES_TAG });
        return { succeeded: live.prices.length, written };
      },
      (result) => onWriteBehind?.({ ...result, written: writtenTypeIds.length }, writtenTypeIds),
    ),
  );
}

/**
 * The prices a view asks for: every type whose stored copy is unexpired is
 * served from Neon without a call; the rest are asked of ESI through the
 * store, one order-book call per type however many there are (or Fuzzwork
 * when ESI cannot answer), and written behind the response, with CCP's
 * expiry committed in the same after(). A view never reads the region
 * dump; that is the cron sweep's alone.
 */
export async function getLivePrices(
  typeIds: number[],
  onWriteBehind?: PriceWriteObserver,
): Promise<LivePricesResult> {
  const ids = dedupe(typeIds);
  const degraded: PriceSourceCounts = {
    fetched: 0,
    esiCount: 0,
    fuzzworkFallbackCount: 0,
    budgetExhausted: false,
  };
  const metrics: LivePricesMetrics = { requested: ids.length, returned: 0, esiCount: 0, fuzzworkFallbackCount: 0 };
  if (ids.length === 0) return { prices: new Map(), degraded, metrics };

  // Expiries first, then the seed: the write-behind saves the rows before it
  // commits their expiry, so a seed read after the expiries is at least as
  // fresh as they say. Read together, an old row could pass as fresh.
  const expiries = await storedExpiries(ids.map(priceKey));
  const now = Date.now();
  const dueIds = ids.filter((_id, i) => isExpired(expiries[i] ?? null, now));
  const pendingSeed = getPrices(ids);
  const readPriced: ReadPriced = async (paused) => {
    const rows = await pendingSeed;
    return new Set(paused.filter((id) => hasPrice(rows.get(id))));
  };
  const [seed, live] = await Promise.all([
    pendingSeed,
    dueIds.length > 0 ? fetchPricesPerType(dueIds, readPriced) : NOTHING_FETCHED,
  ]);

  const prices = new Map<number, MarketPrice>();
  // A current key with no seed also needs a second look at the winning
  // stamp and row. The store would skip its order-book call.
  const renewed = new Map(live.renewed);
  ids.forEach((id, i) => {
    const expiresAt = expiries[i] ?? null;
    if (expiresAt !== null && expiresAt > now && !seed.has(id)) renewed.set(id, expiresAt);
  });
  degraded.budgetExhausted = live.budgetExhausted;
  const fetchedAtByType = new Map<number, Date>();
  const staleAfterByType = new Map<number, Date>();
  for (const raw of live.prices) {
    const meta: EsiResponseMeta | undefined = live.metaByType.get(raw.typeId);
    const updatedAt = new Date(meta?.checkedAt ?? now);
    const staleAfter = new Date(meta?.expiresAt ?? updatedAt.getTime());
    countFetched(degraded, metrics, raw);
    fetchedAtByType.set(raw.typeId, updatedAt);
    staleAfterByType.set(raw.typeId, staleAfter);
    prices.set(raw.typeId, { ...raw, updatedAt, staleAfter });
  }
  await bestEffort(SCOPE, 'renewal read', null, () => readRenewed(prices, seed, renewed));
  ids.forEach((id, i) => {
    const seeded = seed.get(id);
    if (!prices.has(id) && seeded !== undefined) prices.set(id, served(seeded, expiries[i] ?? null));
  });

  if (live.prices.length > 0) writeBehind(live, { fetchedAtByType, staleAfterByType }, onWriteBehind);

  metrics.returned = prices.size;
  return { prices, degraded, metrics };
}

function countFetched(degraded: PriceSourceCounts, metrics: LivePricesMetrics, raw: RawMarketPrice): void {
  degraded.fetched++;
  if (raw.source === 'esi') {
    degraded.esiCount++;
    metrics.esiCount++;
  } else {
    degraded.fuzzworkFallbackCount++;
    metrics.fuzzworkFallbackCount++;
  }
}
