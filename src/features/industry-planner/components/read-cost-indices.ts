import { idsKey, parseIdsKey } from '@/lib/array';
import { shareCancellable } from '@/lib/memoize';
import { readWithRetries } from '@/lib/retry';
import { apiFetch } from '@/transport/api-client';
import { costIndicesEndpoint } from '../api-contract';
import type { SystemJobCostIndex } from '../types';

// The build's own job and its component jobs often sit in the same systems, and
// both ask at once.
const requestIndices = shareCancellable(async (key, signal) => {
  const res = await apiFetch(costIndicesEndpoint, {
    body: { systemIds: parseIdsKey(key) },
    cache: 'no-store',
    signal,
  });
  return res.ok ? res.data : null;
});

/**
 * Each system's job cost indices, by system, in one read that retries a
 * passing blip. Null once every attempt has failed, or when the read is
 * cancelled.
 */
export async function readCostIndices(
  systemIds: number[],
  signal: AbortSignal,
): Promise<ReadonlyMap<number, SystemJobCostIndex> | null> {
  const data = await readWithRetries(() => requestIndices(idsKey(systemIds), signal), signal);
  return data ? new Map(data.systems.map((system) => [system.systemId, system])) : null;
}

// Both effects run in the same commit. Collect their ids until the next
// microtask, retaining cancellation for each consumer through shareCancellable.
// The public indices change hourly. Keep the last successful set for a minute
// within this planner only, including a reaction read on the next render.
export function createPlannerIndexReader(): typeof readCostIndices {
  let cached: ReadonlyMap<number, SystemJobCostIndex> | null = null;
  let until = 0;
  let pending: {
    ids: Set<number>;
    sent: boolean;
    read: ReturnType<typeof shareCancellable<ReadonlyMap<number, SystemJobCostIndex> | null>>;
  } | null = null;

  function startBatch() {
    const ids = new Set<number>();
    const forget = () => {
      if (pending?.ids === ids) pending = null;
    };
    const read = shareCancellable(async (_key, signal) => {
      signal.addEventListener('abort', forget, { once: true });
      try {
        await Promise.resolve();
        if (signal.aborted) return null;
        if (pending?.ids === ids) pending.sent = true;
        const rows = await readCostIndices([...ids], signal);
        if (rows && !signal.aborted) {
          cached = rows;
          until = Date.now() + 60_000;
        }
        return rows;
      } finally {
        signal.removeEventListener('abort', forget);
        forget();
      }
    });
    return { ids, read, sent: false };
  }

  return async (systemIds, signal) => {
    if (signal.aborted) return null;
    if (cached && Date.now() < until && systemIds.every(id => cached?.has(id))) return cached;
    // A reaction's location is applied a render later. It can still join an
    // in-flight batch covering its system even after the request has left.
    if (!pending || (pending.sent && systemIds.some(id => !pending?.ids.has(id)))) pending = startBatch();
    for (const id of systemIds) pending.ids.add(id);
    return pending.read('planner', signal);
  };
}
