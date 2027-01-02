import { createClientResource } from '@/lib/client-resource';
import { apiFetchData } from '@/transport/api-fetch-data';
import { sitesEndpoint } from './api-contract';
import type { SiteSearchEntry } from './queries';

// Other sections render independently. Let slow reads finish and release
// a hung shared request so a later focus or query can retry.
const INDEX_TIMEOUT_MS = 30_000;

const siteIndex = createClientResource(async (): Promise<SiteSearchEntry[]> => {
  const data = await apiFetchData(sitesEndpoint, 'site index', { signal: AbortSignal.timeout(INDEX_TIMEOUT_MS) });
  return data.map(({ sheetResourceValueIsk, ...site }) => ({
    ...site, resourceValueIsk: sheetResourceValueIsk,
  }));
});

// Keep failure local to this section without caching it as an empty index.
export function loadSiteSearchIndex(): Promise<SiteSearchEntry[]> {
  return siteIndex.load().catch(() => []);
}
