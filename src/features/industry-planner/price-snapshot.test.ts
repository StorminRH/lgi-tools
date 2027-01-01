import type { RefreshedPrice } from '@/data/market-prices/use-refresh-on-view';
import { describe, expect, it } from 'vitest';
import { capturePriceSeed, priceLookup } from './price-snapshot';
import type { BlueprintPricing, MaterialCostRow } from './types';

function row(typeId: number, unitBuy: number): MaterialCostRow {
  return {
    typeId,
    name: `Type ${typeId}`,
    quantity: 1,
    unitBuy,
    extendedCost: unitBuy,
    bestSell: unitBuy + 1,
    pct5Buy: unitBuy,
    pct5Sell: unitBuy + 1,
    buyVolume: 10,
    sellVolume: 20,
    source: 'esi',
    staleAfterMs: 1,
  };
}

function pricing(rows: MaterialCostRow[] = []): BlueprintPricing {
  return {
    rows,
    intermediatePrices: [],
    product: {
      typeId: 999,
      name: 'Product',
      quantityPerRun: 1,
      bestSell: 100,
      pct5Sell: 101,
      staleAfterMs: 1,
      buyDepth: null,
      sellDepth: null,
      regionalDiscount: null,
    },
    summary: {
      basis: 'marginal',
      bases: { batched: 0, marginal: 0 },
      inputCost: 0,
      revenue: 100,
      margin: 100,
      marginPct: 100,
      incomplete: false,
    },
    net: null,
  };
}

function live(typeId: number, bestBuy: number): RefreshedPrice {
  return {
    typeId,
    bestBuy,
    bestSell: bestBuy + 1,
    pct5Buy: bestBuy,
    pct5Sell: bestBuy + 1,
    buyVolume: 30,
    sellVolume: 40,
    buyDepth: null,
    sellDepth: null,
    regionalDiscount: null,
    source: 'esi',
    staleAfterMs: 2,
  };
}

describe('planner price snapshots', () => {
  it('keeps only the first seed, including an unavailable one', () => {
    const first = capturePriceSeed(undefined, pricing([row(34, 4)]));
    const later = pricing([row(35, 5)]);
    expect(capturePriceSeed(first, later)).toBe(first);
    expect(first?.get(34)?.bestBuy).toBe(4);
    expect(first?.get(35)).toBeUndefined();
    expect(capturePriceSeed(undefined, null)).toBeNull();
    expect(capturePriceSeed(null, later)).toBeNull();
  });

  it.each(['live', 'seed'])('preserves both sources when %s arrives first', first => {
    const seed = () => capturePriceSeed(undefined, pricing([row(34, 4), row(35, 5)]))!;
    const fresh = () => new Map([[34, live(34, 40)]]);
    const initial = first === 'seed' ? seed() : null;
    const prices = fresh();
    const lookup = priceLookup(initial ?? seed(), prices);
    expect(lookup(34)?.bestBuy).toBe(40);
    expect(lookup(35)?.bestBuy).toBe(5);
  });

  it('a new cumulative batch leaves earlier render snapshots alone', () => {
    const seed = capturePriceSeed(undefined, pricing([row(34, 4)]))!;
    const first = priceLookup(seed, new Map([[34, live(34, 40)]]));
    const next = priceLookup(seed, new Map([[35, live(35, 50)]]));
    expect(next(34)?.bestBuy).toBe(4);
    expect(next(35)?.bestBuy).toBe(50);
    expect(first(34)?.bestBuy).toBe(40);
  });
});
