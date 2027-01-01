import type { ApiSiteDetail } from './api-contract';

/** Keep the API and stored data complete. Pages need the effective price and group totals only. */
export function siteForDisplay({ iskPerEhp: _rate, resources, waves, ...site }: ApiSiteDetail) {
  return {
    ...site,
    resources: resources.map(({
      orderInSite: _order, iskPerM3: _price, totalIsk: _sheet, liveIsk: _live, ...resource
    }) => resource),
    waves: waves.map(({ npcs, ...wave }) => ({
      ...wave,
      npcs: npcs.map(({
        orderInWave: _order, sig: _sig, speed: _speed, velocity: _velocity, alpha: _alpha, ehp: _ehp, ...npc
      }) => npc),
    })),
  };
}
