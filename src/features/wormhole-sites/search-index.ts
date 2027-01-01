import { apiFetch } from '@/transport/api-client';
import { sitesEndpoint } from './api-contract';
import type { SiteSearchEntry } from './queries';

let index: Promise<SiteSearchEntry[]> | undefined;

// Focus and the first keystroke share a read. A failed warmup can retry.
export function loadSiteSearchIndex(): Promise<SiteSearchEntry[]> {
  index ??= apiFetch(sitesEndpoint).then((response) => {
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
