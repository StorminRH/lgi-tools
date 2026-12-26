'use client';

import {
  useCallback, useEffect, useEffectEvent, useLayoutEffect, useState, type Dispatch, type SetStateAction,
} from 'react';
import { apiFetch } from '@/transport/api-client';
import { chunk, dedupe, idsKey, parseIdsKey } from '@/lib/array';
import { shareCancellable } from '@/lib/memoize';
import { refreshPricesEndpoint } from './api-contract';
import { ON_DEMAND_REFRESH_MAX_TYPE_IDS } from './constants';
import { toClientPrice } from './narrow';

export type RefreshedPrice = { typeId: number } & ReturnType<typeof toClientPrice<number>>;

export interface RefreshOnViewResult {
  prices: Map<number, RefreshedPrice>;
  isPending: (typeId: number) => boolean;
  refreshing: boolean;
}

// Prices this document refreshed, each kept until the server says it is stale.
// A page that mounts again shows them without asking again or flashing them
// pending; only the stale ones are refreshed.
const refreshed = new Map<number, RefreshedPrice>();

function freshPrices(typeIds: readonly number[], now: number): Map<number, RefreshedPrice> {
  const fresh = new Map<number, RefreshedPrice>();
  for (const typeId of typeIds) {
    const price = refreshed.get(typeId);
    if (price !== undefined && price.staleAfterMs > now) fresh.set(typeId, price);
  }
  return fresh;
}

/** Puts the fresh prices held for these ids on screen. Nothing held and nothing shown leaves the reader as it was. */
function showHeld(
  typeIds: readonly number[],
  now: number,
  setPrices: Dispatch<SetStateAction<Map<number, RefreshedPrice>>>,
) {
  const fresh = freshPrices(typeIds, now);
  setPrices((shown) => (fresh.size > 0 || shown.size > 0 ? fresh : shown));
}

// Each type belongs to just one active batch. A late response from a cancelled
// batch must never remove its replacement, even if both have the same key.
const pendingByType = new Map<number, { key: string }>();

const readBatch = shareCancellable(async (key, signal) => {
  const typeIds = parseIdsKey(key);
  const batch = { key };
  for (const id of typeIds) pendingByType.set(id, batch);
  const release = () => {
    for (const id of typeIds) {
      if (pendingByType.get(id) === batch) pendingByType.delete(id);
    }
  };
  signal.addEventListener('abort', release, { once: true });
  try {
    const result = await apiFetch(refreshPricesEndpoint, { body: { typeIds }, cache: 'no-store', signal });
    if (!result.ok || signal.aborted) return null;
    const prices = result.data.prices.map((p) => ({
      typeId: p.typeId,
      ...toClientPrice(p, Date.parse(p.staleAfter)),
    }));
    // Kept here, whole, since a reader that left may have asked for ids the others did not.
    for (const price of prices) refreshed.set(price.typeId, price);
    return prices;
  } finally {
    signal.removeEventListener('abort', release);
    release();
  }
});

// Join overlapping requests and start one additional request for uncovered IDs.
// Settle each part as it ends, answered or not, so a slow shared batch cannot
// hold back the ids of a finished one.
function readPrices(
  ids: number[],
  signal: AbortSignal,
  settle: (ids: number[], prices: RefreshedPrice[] | null) => void,
) {
  const keys = new Set<string>();
  const missing: number[] = [];
  for (const id of ids) {
    const batch = pendingByType.get(id);
    if (batch) keys.add(batch.key);
    else missing.push(id);
  }
  if (missing.length) keys.add(idsKey(missing));
  const wanted = new Set(ids);
  return Promise.all([...keys].map(async (key) => {
    const prices = await readBatch(key, signal);
    if (signal.aborted) return;
    settle(
      parseIdsKey(key).filter((id) => wanted.has(id)),
      prices && prices.filter((price) => wanted.has(price.typeId)),
    );
  }));
}

export function useRefreshOnView(
  typeIds: number[],
  opts: {
    enabled: boolean;
    onBatch?: (prices: Map<number, RefreshedPrice>) => void;
    // typeIds are read once per run on purpose: the planner's list changes on
    // every plan edit and must not refire refreshes. Changing this starts a
    // new run for the current typeIds, without a `key` remounting whatever
    // the caller renders around the hook.
    refreshKey?: string;
  },
): RefreshOnViewResult {
  const [prices, setPrices] = useState<Map<number, RefreshedPrice>>(() => new Map());
  const [pending, setPending] = useState<Set<number>>(() => new Set());
  const [refreshing, setRefreshing] = useState(false);

  const { enabled, onBatch, refreshKey } = opts;
  const readIds = useEffectEvent(() => dedupe(typeIds));
  const emitBatch = useEffectEvent((snapshot: Map<number, RefreshedPrice>) => onBatch?.(snapshot));

  // Every start shows just the fresh prices this document holds, asked for or
  // not. It runs before paint, so a card that mounts again or returns from a
  // hidden page never flashes its stored price, and it drops an expired price
  // first, so a refresh that fails cannot leave one on screen.
  useLayoutEffect(() => {
    showHeld(readIds(), Date.now(), setPrices);
  }, [enabled, refreshKey]);

  useEffect(() => {
    if (!enabled) return;
    const wanted = readIds();
    if (wanted.length === 0) return;
    const map = freshPrices(wanted, Date.now());
    const toRefresh = wanted.filter((typeId) => !map.has(typeId));

    const controller = new AbortController();
    // Bound even a page with no in-flight requests by the endpoint's ceiling.
    const batches = chunk(toRefresh, ON_DEMAND_REFRESH_MAX_TYPE_IDS);
    const publish = () => {
      const snapshot = new Map(map);
      setPrices(snapshot);
      emitBatch(snapshot);
    };

    const clearPending = (settled: number[]) =>
      setPending((prev) => {
        const next = new Set(prev);
        for (const t of settled) next.delete(t);
        return next;
      });

    (async () => {
      if (map.size > 0) publish();
      if (toRefresh.length === 0) {
        setPending(new Set());
        setRefreshing(false);
        return;
      }
      setPending(new Set(toRefresh));
      setRefreshing(true);
      try {
        for (const batch of batches) {
          await readPrices(batch, controller.signal, (settled, prices) => {
            clearPending(settled);
            if (!prices) return;
            for (const price of prices) map.set(price.typeId, price);
            publish();
          });
          if (controller.signal.aborted) break;
        }
      } finally {
        if (!controller.signal.aborted) {
          setRefreshing(false);
          setPending(new Set());
        }
      }
    })();

    // The run that ends here answers for nothing more, so nothing may keep waiting on it.
    return () => {
      controller.abort();
      setPending(new Set());
      setRefreshing(false);
    };
  }, [enabled, refreshKey]);

  const isPending = useCallback((typeId: number) => pending.has(typeId), [pending]);

  return { prices, isPending, refreshing };
}
