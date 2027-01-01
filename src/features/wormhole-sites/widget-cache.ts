import { shareCancellable } from '@/lib/memoize';
import { apiFetch } from '@/transport/api-client';
import { siteDetailEndpoint, type ApiSiteDetail as SiteDetail } from './api-contract';

export type WidgetState =
  | { siteId: number; status: 'loading' }
  | { siteId: number; status: 'ready'; site: SiteDetail }
  | { siteId: number; status: 'error' };

// Coalesce concurrent windows only. The browser tracks response age, including
// time spent in upstream caches, when a later window requests the same card.
export const loadWidgetState = shareCancellable<WidgetState>(async (key, signal) => {
  const siteId = Number(key);
  const result = await apiFetch(siteDetailEndpoint, { params: { id: siteId }, signal });
  if (!result.ok || signal.aborted) return { siteId, status: 'error' };
  return { siteId, status: 'ready', site: result.data };
});
