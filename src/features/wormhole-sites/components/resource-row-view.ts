import { formatIskShort } from '@/lib/format/isk';
import { formatQuantity } from '@/lib/format/number';
import { isLivePricedResource } from '../live-isk';
import { matchesSiteText } from '../site-search';
import type { SiteResource } from '../types';
import type { LivePriceLookup } from './live-price-lookup';
import { resourceLiveIsk } from './site-live-context';

function resourceQuote(resource: SiteResource, live: LivePriceLookup) {
  const eligible = isLivePricedResource(resource);
  const pending = eligible && live.isPending(resource.typeId);
  const isk = pending ? resource.effectiveIsk : resourceLiveIsk(resource, live);
  return { eligible, pending, isk };
}

/** The total a site's resources add up to at the prices their rows show. */
export function resourceTotal(resources: SiteResource[], live: LivePriceLookup) {
  const quotes = resources.map((resource) => resourceQuote(resource, live));
  return {
    isk: quotes.reduce((sum, quote) => sum + (quote.isk ?? 0), 0),
    pending: quotes.some((quote) => quote.pending),
  };
}

export function deriveResourceRowView(resource: SiteResource, live: LivePriceLookup, query: string) {
  const { eligible, pending, isk } = resourceQuote(resource, live);
  const volume = resource.volumeM3;
  return {
    id: resource.id,
    name: resource.resourceName,
    matched: !!query.trim() && matchesSiteText(resource.resourceName, query),
    units: formatQuantity(resource.units),
    volume: formatQuantity(volume),
    rate: formatQuantity(isk != null && volume != null && volume > 0 ? isk / volume : null),
    value: formatIskShort(isk),
    eligible,
    pending,
  };
}

export type ResourceRowView = ReturnType<typeof deriveResourceRowView>;
