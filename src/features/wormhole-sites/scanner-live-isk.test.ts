import { expect, test } from 'vitest';
import {
  recipeLiveIsk,
  scannerEstIskSum,
  scannerLiveEstIsk,
  scannerLiveTypeIdsForNames,
} from './scanner-live-isk';
import type { SiteLiveRecipe } from './site-name-lookup';

const RECIPE: SiteLiveRecipe = {
  typeId: 30370,
  units: 1_000,
  seedIsk: 28_100_000,
};

test('scanner live Est. ISK sums recipes, tracks pending, and collects unique type ids', () => {
  expect(recipeLiveIsk(RECIPE, 30)).toBe(30_000);
  expect(recipeLiveIsk(RECIPE, null)).toBe(28_100_000);
  expect(recipeLiveIsk(RECIPE, undefined)).toBe(28_100_000);

  expect(
    scannerLiveEstIsk(
      [RECIPE, { typeId: 1, units: 2, seedIsk: 100 }],
      (typeId) => (typeId === 30370 ? { bestSell: 10 } : undefined),
      () => false,
    ),
  ).toEqual({ total: 10_100, pending: false });

  expect(
    scannerLiveEstIsk(
      [RECIPE],
      () => undefined,
      (typeId) => typeId === 30370,
    ),
  ).toEqual({ total: 28_100_000, pending: true });

  expect(scannerLiveEstIsk([], () => undefined, () => false)).toEqual({
    total: null,
    pending: false,
  });
  expect(
    scannerLiveEstIsk(
      [{ typeId: 30370, units: 1_000, seedIsk: null }],
      () => undefined,
      () => false,
    ),
  ).toEqual({ total: null, pending: false });

  const recipes = new Map<string, readonly SiteLiveRecipe[]>([
    ['A', [RECIPE, { typeId: 1, units: 1, seedIsk: 1 }]],
    ['B', [{ typeId: 1, units: 2, seedIsk: 2 }]],
    ['C', []],
  ]);
  expect(
    scannerLiveTypeIdsForNames(['A', 'B', 'C', 'missing'], (name) =>
      recipes.get(name) ?? [],
    ),
  ).toEqual([30370, 1]);
});

test('site totals count duplicate sites and add nothing for a site without a value', () => {
  const catalogue = {
    estIskForName: (name: string) => name === 'Seeded' ? 50 : null,
    liveRecipesForName: (name: string) => name === 'Gas' ? [RECIPE] : [],
  };
  const prices = () => ({ bestSell: 30 });
  expect(scannerEstIskSum(['Gas', 'Gas', 'Seeded'], catalogue, prices)).toBe(60_050);
  expect(scannerEstIskSum(['Gas', 'Unknown'], catalogue, prices)).toBe(30_000);
  expect(scannerEstIskSum([null, 'Gas', 'Seeded'], catalogue, prices)).toBe(30_050);
  expect(scannerEstIskSum(['Unknown', null], catalogue, prices)).toBeNull();
  expect(scannerEstIskSum([], catalogue, prices)).toBeNull();
  expect(scannerEstIskSum(['Gas'], catalogue, () => undefined)).toBe(28_100_000);

  // One resource without a price still leaves the site's others counted.
  const mixed = {
    ...catalogue,
    liveRecipesForName: () => [RECIPE, { typeId: 1, units: 5, seedIsk: null }],
  };
  expect(
    scannerEstIskSum(['Mixed'], mixed, (typeId) => (typeId === 30370 ? { bestSell: 30 } : undefined)),
  ).toBe(30_000);
});
