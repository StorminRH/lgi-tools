import { cacheLife, cacheTag } from 'next/cache';
import { SDE_CACHE_TAG } from '@/data/eve-data/constants';
import { withSdeSnapshot } from '@/data/eve-data/queries';
import {
  buildBlueprintSearchIndex, buildBlueprintStructure, collectTreeTypeIds, readPreparedBlueprint,
} from './prepared-blueprints';
import { getSystemCostIndicesOnView } from '@/data/industry-indices/on-view';
import { INDUSTRY_INDICES_TAG } from '@/data/industry-indices/keys';
import { getAdjustedPrices } from '@/data/industry-indices/queries';
import { MARKET_PRICES_TAG } from '@/data/market-prices/keys';
import { toClientPrice } from '@/data/market-prices/narrow';
import { getPrices } from '@/data/market-prices/queries';
import { dedupe } from '@/lib/array';
import { withColdStartRetry } from '@/lib/neon-cold-start-retry';
import { assemblePricing, pricedTypeIds } from './build-pricing';
import type {
  BlueprintIndexEntry,
  BlueprintPricing,
  BlueprintStructure,
  SystemJobCostIndex,
  TypeAdjustedPrice,
} from './types';

export async function getBlueprintStructure(
  blueprintId: number,
): Promise<BlueprintStructure | null> {
  'use cache';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);
  return withColdStartRetry(async () =>
    await readPreparedBlueprint(blueprintId) ?? withSdeSnapshot(database => buildBlueprintStructure(database, blueprintId)));
}

/**
 * A blueprint's tree priced from the stored Forge order books, cached
 * across instances until a price write clears the tag. It only aggregates
 * stored prices (the planner's price request refreshes them), and every
 * price write clears MARKET_PRICES_TAG, so it lives until then rather than
 * until the earliest book in the tree expires, which a never-stored or
 * never-refreshed type would hold in the past for good.
 */
export async function getBlueprintPricing(
  blueprintId: number,
): Promise<BlueprintPricing | null> {
  'use cache: remote';
  cacheLife('max');
  cacheTag(MARKET_PRICES_TAG, SDE_CACHE_TAG);

  const structure = await getBlueprintStructure(blueprintId);
  if (!structure) return null;

  const priceMap = await getPrices(pricedTypeIds(structure));

  return assemblePricing(
    structure,
    (typeId) => {
      const p = priceMap.get(typeId);
      return p === undefined ? undefined : toClientPrice(p, p.staleAfter?.getTime() ?? null);
    },
    { basis: 'marginal' },
  );
}

export async function getBlueprintSearchIndex(): Promise<BlueprintIndexEntry[]> {
  'use cache';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);

  return withColdStartRetry(async () =>
    await readPreparedBlueprint('search') ?? withSdeSnapshot(buildBlueprintSearchIndex));
}

/**
 * The adjusted price of every type a job in the build consumes, nested inputs
 * included, so each job's fee is valued on its own inputs. They depend on the
 * blueprint alone. They are stored rows only, refreshed by the daily
 * cron:industry-indices. The entry lives across instances until the next
 * industry-indices commit clears INDUSTRY_INDICES_TAG: the on-view cost-index
 * refresh (about hourly, per CCP's /industry/systems/ expiry) or the cron's
 * adjusted-price write, since both datasets share the one tag. So it is
 * rebuilt at most about hourly and never serves stale prices. Types CCP gives
 * no adjusted price are left out, and an unknown blueprint has none.
 */
export async function getBlueprintAdjustedPrices(blueprintId: number): Promise<TypeAdjustedPrice[]> {
  'use cache: remote';
  cacheLife('max');
  cacheTag(INDUSTRY_INDICES_TAG, SDE_CACHE_TAG);

  const structure = await getBlueprintStructure(blueprintId);
  if (!structure) return [];
  const adjusted = await withColdStartRetry(() => getAdjustedPrices(dedupe(collectTreeTypeIds(structure.tree))));
  return [...adjusted].map(([typeId, adjustedPrice]) => ({ typeId, adjustedPrice }));
}

/** Each system's manufacturing and reaction cost indices, in the order asked. */
export async function getJobCostIndices(systemIds: number[]): Promise<SystemJobCostIndex[]> {
  const ids = dedupe(systemIds);
  const indices = await getSystemCostIndicesOnView(ids);
  return ids.map((systemId) => ({
    systemId,
    manufacturing: indices.get(systemId)?.get('manufacturing') ?? null,
    reaction: indices.get(systemId)?.get('reaction') ?? null,
  }));
}
