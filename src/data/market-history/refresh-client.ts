import { parseIdsKey } from '@/lib/array';
import { shareCancellable } from '@/lib/memoize';
import { apiFetch } from '@/transport/api-client';
import { refreshHistoryEndpoint } from './api-contract';

// Readers joining an existing request must use its original start for expiry.
export const readHistory = shareCancellable(async (key, signal) => {
  const start = performance.now();
  const wallStart = Date.now();
  const result = await apiFetch(refreshHistoryEndpoint, {
    body: { typeIds: parseIdsKey(key) },
    cache: 'no-store',
    signal,
  });
  return { result, start, wallStart };
});
