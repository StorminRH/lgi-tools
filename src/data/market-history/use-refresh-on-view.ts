'use client';

import { useEffect, useEffectEvent } from 'react';
import { dedupe } from '@/lib/array';
import { apiFetch } from '@/transport/api-client';
import { refreshHistoryEndpoint } from './api-contract';
import type { MarketHistoryInputs } from './types';

// Public Forge history is shared by all views of a product in this document.
// The server's expiry applies to the series, independently of its latest day.
const historyByType = new Map<number, { inputs: MarketHistoryInputs; expiresAt: number }>();

function freshHistory(ids: number[], now: number): Map<number, MarketHistoryInputs> {
  const fresh = new Map<number, MarketHistoryInputs>();
  for (const id of ids) {
    const entry = historyByType.get(id);
    if (entry && entry.expiresAt > now) fresh.set(id, entry.inputs);
    else historyByType.delete(id);
  }
  return fresh;
}

export function useRefreshHistoryOnView(
  typeIds: number[],
  opts: {
    enabled: boolean;
    onResult: (inputs: Map<number, MarketHistoryInputs>) => void;
  },
): void {
  const { enabled, onResult } = opts;
  // typeIds are read once per run, and only `enabled` starts a run.
  const readIds = useEffectEvent(() => dedupe(typeIds));
  const emitResult = useEffectEvent(onResult);

  useEffect(() => {
    if (!enabled) return;
    const ids = readIds();
    const cached = freshHistory(ids, Date.now());
    if (cached.size > 0) emitResult(cached);
    const due = ids.filter(id => !cached.has(id));
    if (!due.length) return;

    const controller = new AbortController();
    (async () => {
      const result = await apiFetch(refreshHistoryEndpoint, {
        body: { typeIds: due },
        cache: 'no-store',
        signal: controller.signal,
      });
      if (!result.ok || controller.signal.aborted) return;
      const map = new Map(cached);
      for (const { expiresAt, ...inputs } of result.data.inputs) {
        map.set(inputs.typeId, inputs);
        if (expiresAt != null && expiresAt > Date.now()) {
          historyByType.set(inputs.typeId, { inputs, expiresAt });
        }
      }
      emitResult(map);
    })();

    return () => controller.abort();
  }, [enabled]);
}
