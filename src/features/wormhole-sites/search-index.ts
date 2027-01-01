import { apiFetch } from '@/transport/api-client';
import { sitesEndpoint } from './api-contract';
import type { SiteSearchEntry } from './queries';

// Global search waits for all sources. Bound the shared warmup even if the
// user keeps changing the query while the index is unavailable.
const INDEX_TIMEOUT_MS = 1_000;
let index: Promise<SiteSearchEntry[]> | undefined;

// Focus and the first keystroke share a read. A failed warmup can retry.
export function loadSiteSearchIndex(): Promise<SiteSearchEntry[]> {
  index ??= apiFetch(sitesEndpoint, { signal: AbortSignal.timeout(INDEX_TIMEOUT_MS) }).then((response) => {
    if (!response.ok) {
      index = undefined;
      return [];
    }
    return response.data.map(({ sheetResourceValueIsk, ...site }) => ({
      ...site, resourceValueIsk: sheetResourceValueIsk,
    }));
  });
  return index;
}
