'use client';

import { useEffect, useState } from 'react';
import { chunk, parseIdsKey } from '@/lib/array';
import { mapConcurrent } from '@/lib/fan-out';
import { entityNamesClient, typeNamesClient } from './names-client';

function useNames(ids: readonly number[], client: typeof typeNamesClient): Record<string, string> {
  const [names, setNames] = useState<Record<string, string>>({});
  const key = client.normalize(ids).join(',');
  useEffect(() => {
    if (key === '') return;
    let cancelled = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // Show each batch as it arrives. A rate-limited batch must not lose other
    // answers or spend the next window fetching those answers all over again.
    const load = async (batches: number[][]) => {
      const retryBatch = await mapConcurrent(batches, 3, async (batch) => {
        if (cancelled) return false;
        try {
          const { names: resolved, pending } = await client.loadOutcome(batch);
          if (!cancelled) setNames((previous) => ({ ...previous, ...resolved }));
          return pending.length > 0;
        } catch {
          return true;
        }
      });
      const remaining = batches.filter((_, index) => retryBatch[index]);
      if (!cancelled && remaining.length > 0 && client.retryMs !== undefined) {
        retry = setTimeout(() => void load(remaining), client.retryMs);
      }
    };
    void load(chunk(parseIdsKey(key), client.maxIds));
    return () => {
      cancelled = true;
      clearTimeout(retry);
    };
  }, [key, client]);
  return names;
}

export function useTypeNames(typeIds: readonly number[]): Record<string, string> {
  return useNames(typeIds, typeNamesClient);
}

export function useEntityNames(entityIds: readonly number[]): Record<string, string> {
  return useNames(entityIds, entityNamesClient);
}
