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
