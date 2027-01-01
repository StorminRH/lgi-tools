import { after } from 'next/server';
import { commit, isExpired, storedExpiries, type EsiResponseMeta } from '@/data/esi-store';
import { dedupe } from '@/lib/array';
import { runWriteBehind, type WriteBehindResult } from '@/lib/write-behind';
import { computeHistoryInputs } from './aggregate';
import { persistHistory } from './ingest';
import { historyKey, MARKET_HISTORY_TAG } from './keys';
import { getStoredHistory } from './queries';
import { fetchHistoryFromSource } from './source';
import type { HistoryDailyRow, MarketHistoryInputs, RawHistory } from './types';

export interface HistoryDegradation {
  fetched: number;
  budgetExhausted: boolean;
}

export interface LiveHistoryMetrics {
  requested: number;
  freshEsi: number;
  warmStored: number;
  staleStored: number;
  missing: number;
}

const SCOPE = 'market-history/refresh-on-view';

export interface LiveHistoryResult {
  inputs: Map<number, MarketHistoryInputs & { expiresAt: number | null }>;
  degraded: HistoryDegradation;
  metrics: LiveHistoryMetrics;
}

export async function getLiveHistory(
  typeIds: number[],
  onWriteBehind?: (result: WriteBehindResult) => void,
): Promise<LiveHistoryResult> {
  const ids = dedupe(typeIds);
  const degraded: HistoryDegradation = { fetched: 0, budgetExhausted: false };
  const metrics: LiveHistoryMetrics = {
    requested: ids.length,
    freshEsi: 0,
    warmStored: 0,
    staleStored: 0,
    missing: 0,
  };
  if (ids.length === 0) return { inputs: new Map(), degraded, metrics };

  // Expiries first, then the stored series. A write-behind saves its rows
  // before it commits their expiry, so rows read after an expiry are at
  // least as fresh as it; read together, an old series could pass as fresh.
  const expiries = await storedExpiries(ids.map(historyKey));
  const now = Date.now();
  const staleIds = ids.filter((_id, i) => isExpired(expiries[i] ?? null, now));

  const [stored, initial] = await Promise.all([
    getStoredHistory(ids),
    staleIds.length > 0 ? fetchHistoryFromSource(staleIds) : { results: [], budgetExhausted: false },
  ]);
  // This view refreshes only once. Include keys that expired while the
  // stored series was loading, without repeating any initial calls.
  const settled = Date.now();
  const elapsed = ids.filter((_id, i) => {
    const stamp = expiries[i] ?? null;
    return !isExpired(stamp, now) && isExpired(stamp, settled);
  });
  const extra = elapsed.length && !initial.budgetExhausted ? await fetchHistoryFromSource(elapsed) : null;
  const results = extra ? [...initial.results, ...extra.results] : initial.results;
  degraded.budgetExhausted = initial.budgetExhausted || extra?.budgetExhausted === true;
  degraded.fetched = results.length;

  const inputs = historyInputs(ids, expiries, stored, results, metrics, Date.now());

  if (results.length > 0) {
    after(() => runWriteBehind(SCOPE, results.length, () => persistAll(results), onWriteBehind));
  }

  return { inputs, degraded, metrics };
}

function historyInputs(
  ids: number[],
  expiries: (number | null)[],
  stored: Map<number, HistoryDailyRow[]>,
  results: RawHistory[],
  metrics: LiveHistoryMetrics,
  now: number,
): LiveHistoryResult['inputs'] {
  const freshByType = new Map(results.map((r) => [r.typeId, r]));
  const inputs: LiveHistoryResult['inputs'] = new Map();
  for (const [i, id] of ids.entries()) {
    const fresh = freshByType.get(id);
    const rows = fresh?.rows ?? stored.get(id);
    if (!rows?.length) {
      metrics.missing++;
      continue;
    }
    const expiry = expiries[i] ?? null;
    const stale = isExpired(expiry, now);
    // An expired seed can still be displayed, but cannot suppress a retry.
    const expiresAt = fresh ? fresh.meta.expiresAt : stale ? null : expiry;
    inputs.set(id, { ...computeHistoryInputs(id, rows), expiresAt });
    if (fresh) metrics.freshEsi++;
    else if (stale) metrics.staleStored++;
    else metrics.warmStored++;
  }
  return inputs;
}

/**
 * Persists the fetched series, then commits CCP's expiry for the types
 * written; the commit clears the dataset's tag for each of them.
 */
async function persistAll(results: RawHistory[]): Promise<{ succeeded: number; written: number }> {
  const { committed, written } = await persistIsolated(results);
  await commit(committed, { tag: MARKET_HISTORY_TAG });
  return { succeeded: committed.length, written };
}

/**
 * One request for all of them. Only when that fails is each type written on its
 * own, so one bad series is logged and skipped while the rest still land.
 */
async function persistIsolated(results: RawHistory[]): Promise<{ committed: EsiResponseMeta[]; written: number }> {
  try {
    const { written } = await persistHistory(results);
    return { committed: results.map((r) => r.meta), written };
  } catch (err) {
    if (results.length === 1) {
      console.error(`[${SCOPE}] write-behind failed`, err);
      return { committed: [], written: 0 };
    }
  }
  const committed: EsiResponseMeta[] = [];
  let written = 0;
  for (const result of results) {
    const alone = await persistIsolated([result]);
    committed.push(...alone.committed);
    written += alone.written;
  }
  return { committed, written };
}
