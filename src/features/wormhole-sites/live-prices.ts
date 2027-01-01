import { getScalarPrices } from '@/data/market-prices/queries';
import { liveIskFor } from './live-isk';
import type { ApiSiteDetail } from './api-contract';

/** Every type the sites are priced live by, each once. */
export function livePricedTypeIds(sites: readonly ApiSiteDetail[]): number[] {
  const typeIds = new Set<number>();
  for (const site of sites) {
    for (const r of site.resources) {
      if (r.liveEligible && r.typeId !== null) typeIds.add(r.typeId);
    }
  }
  return [...typeIds];
}

/** Stored prices laid over the resources that can be priced live, and each site's total recomputed from them. */
export async function overlayLivePrices(sites: ApiSiteDetail[]): Promise<ApiSiteDetail[]> {
  const typeIds = livePricedTypeIds(sites);
  if (typeIds.length === 0) return sites;
  const prices = await getScalarPrices(typeIds);

  return sites.map((site) => {
    if (!site.resources.some((r) => r.liveEligible)) return site;
    const resources = site.resources.map((r) => {
      if (!r.liveEligible || r.typeId === null) return r;
      const liveIsk = liveIskFor(r.units, prices.get(r.typeId)?.bestSell ?? null);
      return { ...r, liveIsk, effectiveIsk: liveIsk ?? r.totalIsk };
    });
    return { ...site, resources, resourceValueIsk: resources.reduce((sum, r) => sum + (r.effectiveIsk ?? 0), 0) };
  });
}
