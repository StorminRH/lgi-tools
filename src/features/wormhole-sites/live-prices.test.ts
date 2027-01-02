import { expect, test, vi } from 'vitest';
import { siteDetail, siteResource } from './__tests__/site-fixtures';
import type { ApiSiteDetail, ApiSiteResource } from './api-contract';

const h = vi.hoisted(() => ({
  getScalarPrices: vi.fn(),
}));

vi.mock('@/data/market-prices/queries', () => ({
  getScalarPrices: h.getScalarPrices,
}));

import { overlayLivePrices } from './live-prices';

const resource = (id: number, values: Partial<ApiSiteResource> = {}): ApiSiteResource =>
  siteResource({ id, units: 1, ...values });

const site = (id: number, resources: ApiSiteResource[], resourceValueIsk = 999): ApiSiteDetail =>
  siteDetail({ id, siteType: 'gas', wormholeClass: null, resources, resourceValueIsk });

test('overlayLivePrices prices eligible resources from one deduplicated read and recomputes copied site totals', async () => {
  // With nothing to price live there is nothing to read and the input comes back as is.
  const unpriced = [
    site(1, [resource(1, { typeId: 10, liveEligible: false })]),
    site(2, []),
  ];
  expect(await overlayLivePrices(unpriced)).toBe(unpriced);
  expect(h.getScalarPrices).not.toHaveBeenCalled();

  const priced = resource(1, { typeId: 10, units: 2, totalIsk: 100, liveEligible: true });
  const noPrice = resource(2, { typeId: 20, units: 3, totalIsk: 200, liveEligible: true });
  const ineligible = resource(3, { typeId: 30, totalIsk: 300, effectiveIsk: 300, liveEligible: false });
  const duplicateType = resource(9, { typeId: 10, units: 1, totalIsk: 900, liveEligible: true });
  const resourceSite = site(1, [priced, noPrice, ineligible]);
  const duplicateSite = site(2, [duplicateType]);
  const emptySite = site(3, [], 321);
  const sites = [resourceSite, duplicateSite, emptySite];
  const original = structuredClone(sites);

  h.getScalarPrices.mockResolvedValue(new Map([[10, { pct5Buy: 0.01, bestSell: 5.5 }]]));

  const result = await overlayLivePrices(sites);

  expect(h.getScalarPrices).toHaveBeenCalledExactlyOnceWith([10, 20]);
  expect(result[2]).toBe(emptySite);
  expect(sites).toEqual(original);
  expect(result[0]?.resources).toEqual([
    { ...priced, liveIsk: 11, effectiveIsk: 11 },
    { ...noPrice, liveIsk: null, effectiveIsk: 200 },
    ineligible,
  ]);
  expect(result[0]?.resourceValueIsk).toBe(511);
  expect(result[1]?.resources).toEqual([{ ...duplicateType, liveIsk: 6, effectiveIsk: 6 }]);
  expect(result[1]?.resourceValueIsk).toBe(6);
});
