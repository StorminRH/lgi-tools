'use client';

import { useEffect, useState } from 'react';
import { chunk, parseIdsKey } from '@/lib/array';
import { entityNamesClient, typeNamesClient } from './names-client';

const MAX_IN_FLIGHT = 3;

function loadBatches(
  queue: number[][],
  client: typeof typeNamesClient,
  publish: (resolved: Record<string, string>) => void,
) {
  let cancelled = false;
  let active = 0;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  // A slow sibling must not hold up another batch's retry. Rejoin the same
  // queue when due so retries share the concurrency limit with initial reads.
  function retry(batch: number[]) {
    if (cancelled) return;
    const timer = setTimeout(() => {
      timers.delete(timer);
      queue.push(batch);
      drain();
    }, client.retryMs);
    timers.add(timer);
  }

  async function load(batch: number[]) {
    try {
      const { names, pending } = await client.loadOutcome(batch);
      if (!cancelled) publish(names);
      if (pending.length > 0) retry(batch);
    } catch {
      retry(batch);
    } finally {
      active--;
      drain();
    }
  }

  function drain() {
    while (!cancelled && active < MAX_IN_FLIGHT && queue.length) {
      active++;
      void load(queue.shift()!);
    }
  }

  drain();
  return () => {
    cancelled = true;
    for (const timer of timers) clearTimeout(timer);
  };
}

function useNames(ids: readonly number[], client: typeof typeNamesClient): Record<string, string> {
  const [names, setNames] = useState<Record<string, string>>({});
  const key = client.normalize(ids).join(',');
  useEffect(() => {
    if (key === '') return;
    return loadBatches(chunk(parseIdsKey(key), client.maxIds), client, (resolved) => {
      setNames((previous) => ({ ...previous, ...resolved }));
    });
  }, [key, client]);
  return names;
}

export function useTypeNames(typeIds: readonly number[]): Record<string, string> {
  return useNames(typeIds, typeNamesClient);
}

export function useEntityNames(entityIds: readonly number[]): Record<string, string> {
  return useNames(entityIds, entityNamesClient);
}
