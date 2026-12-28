import { expect, test, vi } from 'vitest';
import { getBlueprintOutput, listTrackedTypeIds } from '@/data/eve-data/queries';
import { eveTypes, industryBlueprints, typeDogma } from '@/data/eve-data/schema';
import { marketPrices } from '@/data/market-prices/schema';
import missiles from '@/data/npc-stats/__fixtures__/missile-attributes.json';
import sleepers from '@/data/npc-stats/__fixtures__/sleeper-attributes.json';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { siteDetailSchema } from '@/features/wormhole-sites/api-contract';
import { npcs, siteResources, sites, waves } from '@/features/wormhole-sites/schema';
import { GET } from './route';

vi.mock('next/cache', () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));

const harness = await createDbTestHarness({
  schema: 'test_site_workflow',
  tables: [
    'eve_data_meta', 'eve_types', 'type_dogma', 'industry_blueprints', 'market_prices',
    'sites', 'waves', 'npcs', 'site_resources',
  ],
  steerDbProxy: true,
});

test.skipIf(!harness.reachable)(
  'a tracked reaction input prices a gas site alongside missile-equipped Sleeper defenders',
  async () => {
    const { db } = harness;
    const { name: sleeperName, ...sentinel } = sleepers[30196];
    const { name: missileName, ...missile } = missiles[30426];
    await db.insert(typeDogma).values([
      { typeId: 30196, attributes: sentinel },
      { typeId: 30426, attributes: missile },
    ]);

    // A synthetic single-input reaction keeps the test independent of live recipes.
    const gas = { id: 62406, name: 'Compressed Fullerite-C320', groupId: 4168, volume: 0.5, published: true };
    await db.insert(eveTypes).values([
      gas,
      { id: 1000, name: 'Test Formula', groupId: 1, published: true },
      { id: 30426, name: missileName, groupId: 2, published: false },
    ]);
    await db.insert(industryBlueprints).values({
      blueprintTypeId: 1000,
      maxProductionLimit: 1,
      activities: { reaction: {
        time: 60, materials: [{ typeID: gas.id, quantity: 20 }],
        products: [{ typeID: 2000, quantity: 3 }],
      } },
    });
    expect(new Set(await listTrackedTypeIds(db))).toEqual(new Set([62406, 2000]));
    expect(await getBlueprintOutput(1000)).toEqual({ activityId: 11, productTypeId: 2000, quantity: 3 });
    await db.insert(marketPrices).values({
      typeId: gas.id, bestBuy: 30_000, bestSell: 38_240, updatedAt: new Date('2026-05-01T00:00:00Z'),
    });
    await db.insert(sites).values({
      id: 51, sourceTab: 'Gas Signatures', siteType: 'gas', signatureLabel: 'Gas Signature', name: 'Instrumental Core Reservoir',
    });
    await db.insert(siteResources).values({
      siteId: 51, orderInSite: 0, resourceKind: 'gas', resourceName: 'Fullerite-C320',
      typeId: gas.id, units: 24_000, totalIsk: 913_879_440,
    });
    await db.insert(waves).values({ id: 1, siteId: 51, waveNumber: 0, waveLabel: 'Defenders' });
    await db.insert(npcs).values({
      waveId: 1, orderInWave: 0, quantity: 4, sleeperName, sleeperClassCode: 'B', typeId: 30196,
    });

    const response = await GET(new Request('https://lgi.tools/api/sites/51'), {
      params: Promise.resolve({ id: '51' }),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toContain('s-maxage=300');
    expect(siteDetailSchema.parse(await response.json())).toMatchObject({
      resourceValueIsk: 917_760_000,
      resources: [{ liveEligible: true, liveIsk: 917_760_000, effectiveIsk: 917_760_000 }],
      waves: [{
        // Round after summing the four ships, not before.
        dpsTotal: 1_859, alphaTotal: 22_982, ehpTotal: 590_857,
        npcs: [{ quantity: 4, dps: 465, alpha: 5_746, ehp: 147_714, scram: 1, neut: -18 }],
      }],
    });
  },
);
