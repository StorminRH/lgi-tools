'use client';

import { useEffect, useEffectEvent } from 'react';
import { dedupe } from '@/lib/array';
import { apiFetch } from '@/transport/api-client';
import { refreshHistoryEndpoint } from './api-contract';
import type { MarketHistoryInputs } from './types';

// Public Forge history is shared by all views of a product in this document.
// The server's expiry applies to the series, independently of its latest day.
const historyByType = new Map<number, { inputs: MarketHistoryInputs; deadline: number; wallDeadline: number }>();

function freshHistory(ids: number[], now: number, wallNow: number): Map<number, MarketHistoryInputs> {
  // Sweep every product on access, including those a long-lived tab never revisits.
  for (const [id, entry] of historyByType) {
    if (entry.deadline <= now || entry.wallDeadline <= wallNow) historyByType.delete(id);
  }
  const fresh = new Map<number, MarketHistoryInputs>();
  for (const id of ids) {
    const entry = historyByType.get(id);
    if (entry) fresh.set(id, entry.inputs);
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
    const start = performance.now();
    const wallStart = Date.now();
    const cached = freshHistory(ids, start, wallStart);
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
      const { serverNow } = result.data;
      for (const { expiresAt, ...inputs } of result.data.inputs) {
        map.set(inputs.typeId, inputs);
        // Measure remaining life on the server's clock, then count from
        // request start to err early. Wall time also covers a sleeping tab.
        if (expiresAt == null || serverNow === undefined) continue;
        const remaining = expiresAt - serverNow;
        const deadline = start + remaining;
        if (deadline > performance.now()) {
          historyByType.set(inputs.typeId, { inputs, deadline, wallDeadline: wallStart + remaining });
        }
      }
      emitResult(map);
    })();

    return () => controller.abort();
  }, [enabled]);
}
