import { apiFetch } from '@/transport/api-client';
import { sitesEndpoint } from './api-contract';
import type { SiteSearchEntry } from './queries';

// Other sections render independently. Let slow reads finish and release
// a hung shared request so a later focus or query can retry.
const INDEX_TIMEOUT_MS = 30_000;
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
