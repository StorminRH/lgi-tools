import type { RefreshedPrice } from '@/data/market-prices/use-refresh-on-view';
import type { PriceLite, PriceLiteOf } from './build-pricing';
import { initialPriceMap } from './initial-price-map';
import type { BlueprintPricing } from './types';

// Undefined is still streaming. Null is a completed read with no stored
// pricing. A same-route rerender must not overwrite a settled snapshot.
export function capturePriceSeed(
  current: ReadonlyMap<number, PriceLite> | null | undefined,
  initial: BlueprintPricing | null,
) {
  if (current !== undefined) return current;
  return initial === null ? null : initialPriceMap(initial);
}

/** The cumulative live map wins, regardless of which source arrived first. */
export function priceLookup(
  initial: ReadonlyMap<number, PriceLite> | null | undefined,
  live: ReadonlyMap<number, RefreshedPrice>,
): PriceLiteOf {
  return typeId => live.get(typeId) ?? initial?.get(typeId);
}
