import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recordMetas, storedRow } from '@/data/esi-store';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { __resetEsiGateForTests, __setScoreboardForTests } from '@/platform/esi';
import { setEsiPause } from '@/platform/esi/maintenance';
import { createMemoryScoreboard } from '@/platform/esi/scoreboard/memory';
import { BULK_THRESHOLD } from './constants';
import { refreshPrices, seedPlaceholderPrices } from './ingest';
import { priceKey } from './keys';
import { getPrices } from './queries';
import { marketPrices } from './schema';
import { fetchPricesFromFuzzwork } from './source-fallback';

vi.mock('./source-fallback', () => ({ fetchPricesFromFuzzwork: vi.fn() }));

const harness = await createDbTestHarness({
  schema: 'test_paused_price_sweep',
  tables: ['market_prices', 'esi_responses'],
  steerDbProxy: true,
  resetBetweenTests: 'delete',
});

const PRICED = 34;
const PLACEHOLDER = 35;
const AT = new Date('2026-12-20T12:00:00Z');

describe.skipIf(!harness.reachable)('a price sweep under a maintenance pause', () => {
  beforeEach(async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('the pause let a call out'); }));
    __resetEsiGateForTests();
    __setScoreboardForTests(createMemoryScoreboard());
    await setEsiPause(300);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    __resetEsiGateForTests();
  });

  it.each([2, BULK_THRESHOLD])('leaves the stored price and its ETag alone in a sweep of %i types', async (size) => {
    await harness.db.insert(marketPrices).values({
      typeId: PRICED, bestBuy: 3.9, bestSell: 4.1, pct5Buy: 3.95, pct5Sell: 4.05, buyVolume: BigInt(5), sellVolume: BigInt(6),
      buyDepth: [{ pct: 1, cumVolume: 5 }], sellDepth: [{ pct: 1, cumVolume: 6 }],
      regionalDiscount: { systemId: 30002187, price: 3, units: 10, pct: 25 },
      updatedAt: AT, staleAfter: AT, source: 'esi',
    });
    const ids = Array.from({ length: size }, (_, i) => PRICED + i);
    await seedPlaceholderPrices(harness.db, ids);
    await recordMetas([{ key: priceKey(PRICED), expiresAt: AT.getTime(), etags: ['"book"'], lastModified: null, checkedAt: AT.getTime() }]);
    const price = (await getPrices([PRICED])).get(PRICED);
    const answer = await storedRow(priceKey(PRICED));
    vi.mocked(fetchPricesFromFuzzwork).mockImplementation(async (typeIds) => typeIds.map((typeId) => ({
      typeId, bestBuy: 1, bestSell: 2, pct5Buy: 1, pct5Sell: 2, buyVolume: BigInt(1), sellVolume: BigInt(1),
      buyDepth: null, sellDepth: null, regionalDiscount: null, source: 'fuzzwork' as const,
    })));

    const summary = await refreshPrices(harness.db, ids);

    expect(summary).toMatchObject({ paused: true, esiCount: 0, fuzzworkFallbackCount: size - 1, budgetExhausted: false });
    expect((await getPrices([PRICED])).get(PRICED)).toEqual(price);
    expect(await storedRow(priceKey(PRICED))).toEqual(answer);
    expect((await getPrices([PLACEHOLDER])).get(PLACEHOLDER)).toMatchObject({ bestSell: 2, source: 'fuzzwork-fallback' });
    expect(fetch).not.toHaveBeenCalled();
  });
});
