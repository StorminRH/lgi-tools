import { shareCancellable } from '@/lib/memoize';
import { apiFetch } from '@/transport/api-client';
import { siteDetailEndpoint, type ApiSiteDetail as SiteDetail } from './api-contract';

export type WidgetState =
  | { siteId: number; status: 'loading' }
  | { siteId: number; status: 'ready'; site: SiteDetail }
  | { siteId: number; status: 'error' };

// Atlas can show several windows for a site. Share their request, then
// reuse only successful reads for at most the API's browser freshness window.
const cards = new Map<number, { site: SiteDetail; until: number }>();
export const loadWidgetState = shareCancellable<WidgetState>(async (key, signal) => {
  const siteId = Number(key);
  const cached = cards.get(siteId);
  if (cached && cached.until > Date.now()) return { siteId, status: 'ready', site: cached.site };
  const result = await apiFetch(siteDetailEndpoint, { params: { id: siteId }, signal });
  if (!result.ok || signal.aborted) return { siteId, status: 'error' };
  cards.set(siteId, { site: result.data, until: Date.now() + 60_000 });
  return { siteId, status: 'ready', site: result.data };
});
