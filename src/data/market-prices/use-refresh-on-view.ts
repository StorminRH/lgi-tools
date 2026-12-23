'use client';

import { useCallback, useEffect, useEffectEvent, useState } from 'react';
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

/**
 * One request's refreshed prices: null when the server didn't answer, 'aborted'
 * once the read is cancelled. Windows that mount together ask for the same
 * prices, so they share the request.
 */
const readBatch = shareCancellable(async (key, signal): Promise<RefreshedPrice[] | 'aborted' | null> => {
  const result = await apiFetch(refreshPricesEndpoint, { body: { typeIds: parseIdsKey(key) }, cache: 'no-store', signal });
  if (!result.ok) return result.kind === 'network' && result.aborted ? 'aborted' : null;
  return result.data.prices.map((p) => ({
    typeId: p.typeId,
    ...toClientPrice(p, Date.parse(p.staleAfter)),
  }));
});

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

  useEffect(() => {
    if (!enabled) return;
    const wanted = readIds();
    if (wanted.length === 0) return;
    const map = freshPrices(wanted, Date.now());
    const toRefresh = wanted.filter((typeId) => !map.has(typeId));

    const controller = new AbortController();
    // Every due id goes in one request; the server fans out per type. Only a
    // page past the contract's safety ceiling splits, so no request is refused.
    const batches = chunk(toRefresh, ON_DEMAND_REFRESH_MAX_TYPE_IDS);
    const publish = () => {
      const snapshot = new Map(map);
      setPrices(snapshot);
      emitBatch(snapshot);
    };

    const clearBatch = (batch: number[]) =>
      setPending((prev) => {
        const next = new Set(prev);
        for (const t of batch) next.delete(t);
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
          try {
            const prices = await readBatch(idsKey(batch), controller.signal);
            if (prices === 'aborted') break;
            for (const price of prices ?? []) {
              map.set(price.typeId, price);
              refreshed.set(price.typeId, price);
            }
            if (controller.signal.aborted) break;
            if (prices !== null) publish();
          } finally {
            if (!controller.signal.aborted) clearBatch(batch);
          }
        }
      } finally {
        if (!controller.signal.aborted) {
          setRefreshing(false);
          setPending(new Set());
        }
      }
    })();

    return () => controller.abort();
  }, [enabled, refreshKey]);

  const isPending = useCallback((typeId: number) => pending.has(typeId), [pending]);

  return { prices, isPending, refreshing };
}
