import { eq, inArray, type SQL } from 'drizzle-orm';
import { cacheLife, cacheTag, revalidateTag } from 'next/cache';
import { db } from '@/db';
import { npcs, siteResources, sites, waves } from './schema';
import { SDE_CACHE_TAG } from '@/data/eve-data/constants';
import { getTypesByIds } from '@/data/eve-data/queries';
import { getEncounterStatsBatch } from '@/data/npc-stats/queries';
import { summariseWave } from '@/data/npc-stats/math';
import type { EncounterStats } from '@/data/npc-stats/types';
import { dedupe, groupBy } from '@/lib/array';
import { withColdStartRetry } from '@/lib/neon-cold-start-retry';
import { waveEwar } from './ewar';
import { withGroupDps } from './wave-damage';
import { WH_SITE_PRICES_TAG } from '@/data/market-prices/keys';
import { livePricedTypeIds, overlayLivePrices } from './live-prices';
import { liveRecipesForSearch } from './live-recipes-for-search';
import { siteClassSet } from './site-filter';
import type { SiteLiveRecipe } from './site-name-lookup';
import type { ApiNpc, ApiSiteDetail, ApiSiteResource, ApiWave } from './api-contract';
import type { SiteListItem, WormholeClass, SiteType } from './types';

const SITE_LIST_COLUMNS = {
  id: sites.id,
  name: sites.name,
  siteType: sites.siteType,
  wormholeClass: sites.wormholeClass,
  signatureLabel: sites.signatureLabel,
  sourceTab: sites.sourceTab,
  blueLootIsk: sites.blueLootIsk,
  iskPerEhp: sites.iskPerEhp,
  resourceValueIsk: sites.resourceValueIsk,
} as const;

const WAVE_COLUMNS = {
  id: waves.id,
  siteId: waves.siteId,
  waveNumber: waves.waveNumber,
  waveLabel: waves.waveLabel,
} as const;

const NPC_COLUMNS = {
  id: npcs.id,
  waveId: npcs.waveId,
  typeId: npcs.typeId,
  orderInWave: npcs.orderInWave,
  triggerLabel: npcs.triggerLabel,
  quantity: npcs.quantity,
  sleeperName: npcs.sleeperName,
  sleeperClassCode: npcs.sleeperClassCode,
} as const;

const SITE_RESOURCE_COLUMNS = {
  id: siteResources.id,
  siteId: siteResources.siteId,
  orderInSite: siteResources.orderInSite,
  resourceKind: siteResources.resourceKind,
  resourceName: siteResources.resourceName,
  units: siteResources.units,
  volumeM3: siteResources.volumeM3,
  iskPerM3: siteResources.iskPerM3,
  totalIsk: siteResources.totalIsk,
  typeId: siteResources.typeId,
} as const;

type NpcRow = {
  id: number;
  waveId: number;
  typeId: number;
  orderInWave: number;
  triggerLabel: string | null;
  quantity: number;
  sleeperName: string;
  sleeperClassCode: string;
};

type WaveRow = {
  id: number;
  siteId: number;
  waveNumber: number;
  waveLabel: string;
};

function mergeNpc(base: NpcRow, stats: EncounterStats | undefined): ApiNpc {
  const { waveId: _waveId, typeId: _typeId, ...rest } = base;
  if (!stats) {
    return { ...rest, scram: null, web: null, neut: null, rrep: null,
      sig: null, speed: null, distance: null, velocity: null,
      dps: null, alpha: null, ehp: null };
  }
  return {
    ...rest,
    neutGjPerSecond: stats.neutGjPerSecond,
    scram: stats.ewar.scram,
    web: stats.ewar.web !== 0 ? 1 : 0,
    neut: -stats.ewar.neutCount,
    rrep: stats.ewar.rrepCount,
    sig: stats.movement.sigRadius,
    speed: stats.movement.maxVelocity,
    distance: stats.movement.orbitDistance,
    velocity: stats.movement.orbitVelocity,
    dps: Math.round(stats.total.dps),
    groupDps: stats.total.dps * base.quantity,
    alpha: Math.round(stats.total.alpha),
    ehp: Math.round(stats.hp.ehp),
  };
}

function aggregateWave(
  row: WaveRow,
  npcRows: NpcRow[],
  statsByType: Map<number, EncounterStats>,
): ApiWave {
  const enriched: ApiNpc[] = npcRows.map((n) => mergeNpc(n, statsByType.get(n.typeId)));

  const contributing = npcRows
    .map((n) => ({ stats: statsByType.get(n.typeId), quantity: n.quantity }))
    .filter((x): x is { stats: EncounterStats; quantity: number } => x.stats !== undefined);
  const totals = summariseWave(contributing);

  return {
    id: row.id,
    waveNumber: row.waveNumber,
    waveLabel: row.waveLabel,
    ...waveEwar(enriched),
    dpsTotal: totals.dpsTotal,
    alphaTotal: totals.alphaTotal,
    ehpTotal: totals.ehpTotal,
    npcs: withGroupDps(enriched, totals.dpsTotal),
  };
}

async function selectSiteRows(where?: SQL): Promise<SiteListItem[]> {
  return db
    .select(SITE_LIST_COLUMNS)
    .from(sites)
    .where(where)
    .orderBy(sites.sourceTab, sites.name);
}

/** The resources' types that have a volume: one without it cannot be hauled out, so it is never priced live. */
async function readTypesWithVolume(resources: readonly { typeId: number | null }[]): Promise<ReadonlySet<number>> {
  const typeIds = dedupe(resources.flatMap((r) => (r.typeId === null ? [] : [r.typeId])));
  if (typeIds.length === 0) return new Set();
  const types = await getTypesByIds(typeIds);
  return new Set(types.filter((type) => type.volume).map((type) => type.id));
}

/**
 * Builds each site's waves (NPCs enriched with combat stats) and unpriced
 * resources, in siteRows order. An empty list makes no further reads.
 */
async function assembleSiteDetails(siteRows: SiteListItem[]): Promise<ApiSiteDetail[]> {
  if (siteRows.length === 0) return [];
  const siteIds = siteRows.map((s) => s.id);

  const [waveRows, resourceRows, npcRows] = await Promise.all([
    db
      .select(WAVE_COLUMNS)
      .from(waves)
      .where(inArray(waves.siteId, siteIds))
      .orderBy(waves.siteId, waves.waveNumber),
    db
      .select(SITE_RESOURCE_COLUMNS)
      .from(siteResources)
      .where(inArray(siteResources.siteId, siteIds))
      .orderBy(siteResources.orderInSite),
    db
      .select(NPC_COLUMNS)
      .from(npcs)
      .innerJoin(waves, eq(npcs.waveId, waves.id))
      .where(inArray(waves.siteId, siteIds))
      .orderBy(npcs.orderInWave),
  ]);

  const [statsByType, hasVolume] = await Promise.all([
    getEncounterStatsBatch(dedupe(npcRows.map((n) => n.typeId))),
    readTypesWithVolume(resourceRows),
  ]);
  const npcsByWaveId = groupBy(npcRows, (n) => n.waveId);

  const wavesBySiteId = groupBy(
    waveRows,
    (w) => w.siteId,
    (w) => aggregateWave(w, npcsByWaveId.get(w.id) ?? [], statsByType),
  );

  const resourcesBySiteId = groupBy(
    resourceRows,
    (r) => r.siteId,
    ({ siteId: _siteId, ...resource }): ApiSiteResource => ({
      ...resource,
      liveIsk: null,
      effectiveIsk: resource.totalIsk,
      liveEligible: resource.typeId !== null && (resource.units ?? 0) > 0 && hasVolume.has(resource.typeId),
    }),
  );

  return siteRows.map((site) => ({
    ...site,
    waves: wavesBySiteId.get(site.id) ?? [],
    resources: resourcesBySiteId.get(site.id) ?? [],
  }));
}

export async function listSites(filters: {
  type?: SiteType;
  wormholeClass?: WormholeClass;
}): Promise<SiteListItem[]> {
  'use cache';
  cacheLife('max');
  const { type, wormholeClass } = filters;
  const rows = await withColdStartRetry(() =>
    selectSiteRows(type ? eq(sites.siteType, type) : undefined),
  );
  return wormholeClass ? rows.filter((s) => siteClassSet(s).includes(wormholeClass)) : rows;
}

/** Every site with its waves and unpriced resources: SDE and sheet data alone. */
export async function listSiteDetails(): Promise<ApiSiteDetail[]> {
  'use cache: remote';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);
  return withColdStartRetry(async () => assembleSiteDetails(await selectSiteRows()));
}

export type SiteSearchEntry = {
  id: number;
  name: string;
  siteType: SiteType;
  wormholeClass: WormholeClass | null;
  blueLootIsk: number | null;
  resourceValueIsk: number | null;
  liveRecipes?: readonly SiteLiveRecipe[];
};

export async function getSiteSearchIndex(): Promise<SiteSearchEntry[]> {
  'use cache';
  cacheLife('max');
  return withColdStartRetry(() =>
    db
      .select({
        id: sites.id,
        name: sites.name,
        siteType: sites.siteType,
        wormholeClass: sites.wormholeClass,
        blueLootIsk: sites.blueLootIsk,
        resourceValueIsk: sites.resourceValueIsk,
      })
      .from(sites)
      .orderBy(sites.sourceTab, sites.name),
  );
}

/** The scanner's catalogue uses the same price and SDE inputs as the sites list. */
export async function getScannerSiteIndex(): Promise<SiteSearchEntry[]> {
  'use cache: remote';
  cacheLife('max');
  cacheTag(WH_SITE_PRICES_TAG, SDE_CACHE_TAG);
  const priced = await listPricedSiteDetails();
  return priced.map((site) => ({
    id: site.id,
    name: site.name,
    siteType: site.siteType,
    wormholeClass: site.wormholeClass,
    blueLootIsk: site.blueLootIsk,
    resourceValueIsk: site.resourceValueIsk,
    liveRecipes: liveRecipesForSearch(site.resources),
  }));
}

/**
 * The whole catalogue priced from the stored Forge order books, cached
 * across instances until one of its own types' prices is written or the SDE
 * is published. It only aggregates stored prices and never refreshes them,
 * so it lives until then rather than until the earliest book expires: one of
 * those has nearly always expired, and the entry would be rebuilt on every
 * request.
 */
export async function listPricedSiteDetails(): Promise<ApiSiteDetail[]> {
  'use cache: remote';
  cacheLife('max');
  cacheTag(WH_SITE_PRICES_TAG, SDE_CACHE_TAG);
  const raw = await listSiteDetails();
  return withColdStartRetry(() => overlayLivePrices(raw));
}

/**
 * One site out of the shared catalogue. A site nothing prices live never
 * reads the priced copy, so its page depends on the SDE alone and no price
 * write rebuilds it.
 */
export async function getPricedSiteDetail(id: number): Promise<ApiSiteDetail | null> {
  const raw = (await listSiteDetails()).find((site) => site.id === id);
  if (!raw) return null;
  if (livePricedTypeIds([raw]).length === 0) return raw;
  return (await listPricedSiteDetails()).find((site) => site.id === id) ?? null;
}

/** Price writes need only the eligible types, independent of waves and NPCs. */
export async function sitePriceTypeIds(): Promise<number[]> {
  'use cache: remote';
  cacheLife('max');
  cacheTag(SDE_CACHE_TAG);
  return withColdStartRetry(async () => {
    const rows = await db.select({ typeId: siteResources.typeId, units: siteResources.units }).from(siteResources);
    return [...await readTypesWithVolume(rows.filter(row => (row.units ?? 0) > 0))].sort((a, b) => a - b);
  });
}

/**
 * Marks the priced catalogue stale when a view's refresh wrote a price it is
 * built from. The old copy is served while it rebuilds: the page refreshes
 * its own figures in the browser, so no viewer waits on this one.
 */
export async function noteSitePricesWritten(typeIds: readonly number[]): Promise<void> {
  if (!typeIds.length) return;
  const priced = new Set(await sitePriceTypeIds().catch((error: unknown) => {
    // The write already succeeded. Invalidate conservatively and let the observer log the error.
    revalidateTag(WH_SITE_PRICES_TAG, 'max');
    throw error;
  }));
  if (typeIds.some((typeId) => priced.has(typeId))) revalidateTag(WH_SITE_PRICES_TAG, 'max');
}
