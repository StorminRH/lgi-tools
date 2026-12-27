import { liveIskFor } from './live-isk';
import type { SiteLiveRecipe } from './site-name-lookup';

export function recipeLiveIsk(
  recipe: SiteLiveRecipe,
  bestSell: number | null | undefined,
): number | null {
  return liveIskFor(recipe.units, bestSell ?? null) ?? recipe.seedIsk;
}

export function scannerLiveEstIsk(
  recipes: readonly SiteLiveRecipe[],
  priceOf: (typeId: number) => { bestSell: number | null } | undefined,
  isPending: (typeId: number) => boolean,
): { readonly total: number | null; readonly pending: boolean } {
  if (recipes.length === 0) {
    return { total: null, pending: false };
  }
  let total: number | null = null;
  let pending = false;
  for (const recipe of recipes) {
    const value = recipeLiveIsk(recipe, priceOf(recipe.typeId)?.bestSell);
    if (value !== null) total = (total ?? 0) + value;
    if (isPending(recipe.typeId)) pending = true;
  }
  return { total, pending };
}

export function scannerLiveTypeIdsForNames(
  names: readonly string[],
  recipesForName: (name: string) => readonly SiteLiveRecipe[],
): number[] {
  const ids = new Set<number>();
  for (const name of names) {
    for (const recipe of recipesForName(name)) {
      ids.add(recipe.typeId);
    }
  }
  return [...ids];
}

type SiteValueCatalogue = {
  readonly estIskForName: (name: string) => number | null;
  readonly liveRecipesForName: (name: string) => readonly SiteLiveRecipe[];
};

function siteEstIsk(
  name: string,
  catalogue: SiteValueCatalogue,
  priceOf: (typeId: number) => { bestSell: number | null } | undefined,
): number | null {
  const recipes = catalogue.liveRecipesForName(name);
  return recipes.length === 0
    ? catalogue.estIskForName(name)
    : scannerLiveEstIsk(recipes, priceOf, () => false).total;
}

/**
 * Adds up every site whose value is known. A site with no name yet or no
 * value adds nothing; the total is null only when no site has a value.
 */
export function scannerEstIskSum(
  names: readonly (string | null)[],
  catalogue: SiteValueCatalogue,
  priceOf: (typeId: number) => { bestSell: number | null } | undefined,
): number | null {
  const values = names
    .filter((name) => name !== null)
    .map((name) => siteEstIsk(name, catalogue, priceOf))
    .filter((value) => value !== null);
  return values.length === 0 ? null : values.reduce((total, value) => total + value, 0);
}
