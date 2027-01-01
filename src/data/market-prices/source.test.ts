import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createRetryBudget } from '@/lib/retry-budget';
import { BULK_THRESHOLD, PER_TYPE_CONCURRENCY, PRICE_SWEEP_RETRIES } from './constants';
import { fetchStoredMany } from '@/data/esi-store';
import { EsiBudgetExhaustedError, EsiServerError } from '@/platform/esi';
import { computeDepth, computeSide, fetchPricesFromSource as fetchSweep, fetchPricesPerType } from './source';
import type { RawMarketPrice } from './types';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';

const h = vi.hoisted(() => ({ esiFetch: vi.fn(), batchConcurrency: [] as number[] }));

vi.mock('@/platform/esi', async () => {
  const actual =
    await vi.importActual<typeof import('@/platform/esi')>('@/platform/esi');
  return {
    ...actual,
    esiFetch: h.esiFetch,
  };
});

/**
 * The store reduced to its transport: every key is due, and what ESI
 * answers comes back parsed, with a meta under that key. The batched read
 * keeps a thrown call (or a body its parser refused) to its key, as the
 * real one does, and records its concurrency.
 */
vi.mock('@/data/esi-store', async () => {
  const { resolvePath } = await vi.importActual<typeof import('@/data/esi-store/key')>('@/data/esi-store/key');
  type Init = { transient?: true; parse: (body: unknown, headers: Headers) => unknown };
  const fetchStored = async (key: { route: string }, init: Init) => {
    const passed = init.transient ? { transient: true } : undefined;
    const res: Response = await h.esiFetch(`https://esi.evetech.net${resolvePath(key as never)}`, passed);
    if (res.status === 304) return { kind: 'unchanged', expiresAt: EXPIRES_MS };
    if (res.status !== 200) return { kind: 'error', status: res.status };
    const value = init.parse(await res.json(), res.headers);
    return { kind: 'fresh', value, meta: { key, expiresAt: EXPIRES_MS, etags: [res.headers.get('ETag') ?? ''], lastModified: null, checkedAt: CHECKED_AT } };
  };
  return {
    fetchStoredMany: vi.fn(async (keys: { route: string }[], init: Init & { concurrency: number }) => {
      h.batchConcurrency.push(init.concurrency);
      return Promise.all(keys.map((key) => fetchStored(key, init).catch((error: unknown) => ({ kind: 'failed', error }))));
    }),
  };
});

const EXPIRES_MS = Date.parse('2026-10-12T12:05:00Z');
const CHECKED_AT = Date.parse('2026-10-12T12:00:00Z');

vi.mock('./source-fallback', () => ({
  fetchPricesFromFuzzwork: vi.fn(),
}));

import { esiFetch } from '@/platform/esi';
import { fetchPricesFromFuzzwork } from './source-fallback';

/** The cron's read, with `priced` naming the types that already hold a stored price. */
const readPriced = vi.fn(async (_held: number[]): Promise<ReadonlySet<number>> => new Set());
const fetchPricesFromSource = (typeIds: number[]) =>
  fetchSweep(typeIds, readPriced, createRetryBudget(PRICE_SWEEP_RETRIES));

const JITA_44 = 60003760;
const JITA_SYSTEM = 30000142;

interface SyntheticOrder {
  type_id: number;
  is_buy_order: boolean;
  price: number;
  volume_remain: number;
  location_id?: number;
  system_id?: number;
}

function ordersResponse(orders: SyntheticOrder[], xPages: string | null = '1'): Response {
  const filled = orders.map((o) => ({
    location_id: JITA_44,
    system_id: JITA_SYSTEM,
    ...o,
  }));
  return new Response(JSON.stringify(filled), {
    status: 200,
    headers: xPages === null ? {} : { 'X-Pages': xPages },
  });
}

function fuzzworkRow(typeId: number): RawMarketPrice {
  return {
    typeId,
    bestBuy: 1.0,
    bestSell: 2.0,
    pct5Buy: 1.1,
    pct5Sell: 1.9,
    buyVolume: BigInt(100),
    sellVolume: BigInt(100),
    buyDepth: null,
    sellDepth: null,
    regionalDiscount: null,
    source: 'fuzzwork',
  };
}

beforeEach(() => {
  vi.mocked(esiFetch).mockReset();
  vi.mocked(fetchPricesFromFuzzwork).mockReset();
  readPriced.mockReset();
  h.batchConcurrency.length = 0;
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('computeSide', () => {
  it('returns nulls for an empty side', () => {
    expect(computeSide([], 'asc')).toEqual({
      best: null,
      pct5: null,
      volume: null,
    });
  });

  it('sell side: pct5 is the volume-weighted average of the cheapest 5%', () => {
    const orders = [
      { price: 5.5, volume: BigInt(50) },
      { price: 5.6, volume: BigInt(200) },
      { price: 5.7, volume: BigInt(1000) },
      { price: 6.0, volume: BigInt(500) },
    ];
    const res = computeSide(orders, 'asc');
    expect(res.best).toBe(5.5);
    expect(res.pct5).toBeCloseTo(5.543, 3);
    expect(res.volume).toBe(BigInt(1750));
  });

  it('buy side: pct5 is the volume-weighted average of the most-expensive 5%', () => {
    const orders = [
      { price: 5.2, volume: BigInt(100) },
      { price: 5.1, volume: BigInt(500) },
      { price: 5.0, volume: BigInt(1000) },
      { price: 4.9, volume: BigInt(200) },
    ];
    const res = computeSide(orders, 'desc');
    expect(res.best).toBe(5.2);
    expect(res.pct5).toBeCloseTo(5.2, 3);
    expect(res.volume).toBe(BigInt(1800));
  });

  it('handles a single-order side', () => {
    const res = computeSide([{ price: 9.99, volume: BigInt(10) }], 'asc');
    expect(res.best).toBe(9.99);
    expect(res.pct5).toBeCloseTo(9.99, 6);
    expect(res.volume).toBe(BigInt(10));
  });

  it('matches Fuzzwork-style pct5 for a Tritanium-shaped orderbook', () => {
    const orders = [
      { price: 2.8, volume: BigInt(50_000_000) },
      { price: 2.85, volume: BigInt(120_000_000) },
      { price: 2.93, volume: BigInt(800_000_000) },
      { price: 2.95, volume: BigInt(300_000_000) },
      { price: 3.5, volume: BigInt(14_000_000_000) },
    ];
    const res = computeSide(orders, 'asc');
    expect(res.best).toBe(2.8);
    expect(res.pct5).toBeGreaterThan(2.9);
    expect(res.pct5).toBeLessThan(2.95);
  });

  describe('dust-filtered best', () => {
    it('sell side: skips a run of 1-unit sliver asks and lands on the real book front', () => {
      const orders = [
        { price: 90.0, volume: BigInt(1) },
        { price: 90.01, volume: BigInt(1) },
        { price: 90.02, volume: BigInt(1) },
        { price: 90.03, volume: BigInt(1) },
        { price: 90.04, volume: BigInt(1) },
        { price: 100, volume: BigInt(3_000) },
        { price: 101, volume: BigInt(5_000) },
      ];
      const res = computeSide(orders, 'asc');
      expect(res.best).toBe(100);
      const expectedPct5 = (90.0 + 90.01 + 90.02 + 90.03 + 90.04 + 396 * 100) / 401;
      expect(res.pct5).toBeCloseTo(expectedPct5, 6);
      expect(res.volume).toBe(BigInt(8_005));
    });

    it('sell side: corrects a mid-gap single sliver (Ishtar-shaped)', () => {
      const orders = [
        { price: 94.4, volume: BigInt(1) },
        { price: 100, volume: BigInt(300) },
        { price: 101, volume: BigInt(4_700) },
      ];
      const res = computeSide(orders, 'asc');
      expect(res.best).toBe(100);
    });

    it('buy side: skips a 1-unit sliver highball bid over a real wall', () => {
      const orders = [
        { price: 120, volume: BigInt(1) },
        { price: 100, volume: BigInt(1_500) },
        { price: 99.5, volume: BigInt(500) },
      ];
      const res = computeSide(orders, 'desc');
      expect(res.best).toBe(100);
    });

    it('keeps the raw touch on a small book where dust cannot be told from real', () => {
      const orders = [
        { price: 50, volume: BigInt(1) },
        { price: 60, volume: BigInt(300) },
      ];
      const res = computeSide(orders, 'asc');
      expect(res.best).toBe(50);
    });
  });
});

describe('computeDepth', () => {
  const bandPct = (d: NonNullable<ReturnType<typeof computeDepth>>, pct: number) =>
    d.find((b) => b.pct === pct)!.cumVolume;

  it('returns null for an empty side or a null best', () => {
    expect(computeDepth([], 'asc', null)).toBeNull();
    expect(computeDepth([{ price: 5, volume: BigInt(1) }], 'asc', null)).toBeNull();
  });

  it('sell side: accumulates volume within each band above the best ask', () => {
    const orders = [
      { price: 100, volume: BigInt(10) },
      { price: 100.4, volume: BigInt(5) },
      { price: 101.5, volume: BigInt(20) },
      { price: 104, volume: BigInt(30) },
      { price: 130, volume: BigInt(999) },
    ];
    const d = computeDepth(orders, 'asc', 100)!;
    expect(bandPct(d, 0.5)).toBe(15);
    expect(bandPct(d, 1)).toBe(15);
    expect(bandPct(d, 2)).toBe(35);
    expect(bandPct(d, 5)).toBe(65);
    expect(bandPct(d, 10)).toBe(65);
  });

  it('buy side: accumulates volume within each band below the best bid', () => {
    const orders = [
      { price: 100, volume: BigInt(10) },
      { price: 99.6, volume: BigInt(5) },
      { price: 98.5, volume: BigInt(20) },
      { price: 96, volume: BigInt(30) },
      { price: 80, volume: BigInt(999) },
    ];
    const d = computeDepth(orders, 'desc', 100)!;
    expect(bandPct(d, 0.5)).toBe(15);
    expect(bandPct(d, 2)).toBe(35);
    expect(bandPct(d, 5)).toBe(65);
    expect(bandPct(d, 10)).toBe(65);
  });

  it('is robust to a tiny 0.01-ISK top-of-book spoof (buy side)', () => {
    const real = [
      { price: 99.99, volume: BigInt(500) },
      { price: 99.95, volume: BigInt(500) },
    ];
    const honest = computeDepth(real, 'desc', 99.99)!;

    const spoofed = [{ price: 100, volume: BigInt(1) }, ...real];
    const attacked = computeDepth(spoofed, 'desc', 100)!;

    expect(bandPct(attacked, 0.5)).toBe(1001);
    expect(bandPct(honest, 0.5)).toBe(1000);
    expect(bandPct(attacked, 0.5)).toBeGreaterThan(900);
  });

  it('anchored to the dust-filtered best, the ladder captures the real book a sliver anchor excluded', () => {
    const orders = [
      { price: 90, volume: BigInt(1) },
      { price: 100, volume: BigInt(3_000) },
      { price: 100.4, volume: BigInt(5_000) },
    ];
    const sliverAnchored = computeDepth(orders, 'asc', 90)!;
    expect(bandPct(sliverAnchored, 10)).toBe(1);

    const hardenedBest = computeSide(orders, 'asc').best;
    expect(hardenedBest).toBe(100);
    const hardened = computeDepth(orders, 'asc', hardenedBest)!;
    expect(bandPct(hardened, 0.5)).toBe(8_001);
    expect(bandPct(hardened, 10)).toBe(8_001);
  });

  it('under-states (never over-states) depth under a far-out whale order', () => {
    const real = [
      { price: 100, volume: BigInt(500) },
      { price: 99.5, volume: BigInt(500) },
    ];
    const whale = [{ price: 200, volume: BigInt(10_000_000) }, ...real];
    const d = computeDepth(whale, 'desc', 200)!;
    expect(bandPct(d, 10)).toBe(10_000_000);
    expect(bandPct(d, 0.5)).toBe(10_000_000);
  });
});

describe('fetchPricesFromSource — per-type path (below BULK_THRESHOLD)', () => {
  it('dispatches one ESI call per type and aggregates orders into RawMarketPrice rows', async () => {
    vi.mocked(esiFetch).mockImplementation(async (url) => {
      const m = /type_id=(\d+)/.exec(url);
      if (!m) throw new Error(`unexpected url: ${url}`);
      const id = Number(m[1]);
      return ordersResponse([
        { type_id: id, is_buy_order: true, price: 100, volume_remain: 50 },
        { type_id: id, is_buy_order: false, price: 110, volume_remain: 30 },
      ]);
    });

    const { prices: result, budgetExhausted } = await fetchPricesFromSource([34, 35]);

    expect(result).toHaveLength(2);
    expect(result.every((r) => r.source === 'esi')).toBe(true);
    expect(budgetExhausted).toBe(false);
    const r34 = result.find((r) => r.typeId === 34)!;
    expect(r34.bestBuy).toBe(100);
    expect(r34.bestSell).toBe(110);
    expect(r34.buyVolume).toBe(BigInt(50));
    expect(r34.sellVolume).toBe(BigInt(30));
    // Both reads go to The Forge's order book.
    expect(vi.mocked(esiFetch).mock.calls.map(([url]) => url).sort()).toEqual([
      'https://esi.evetech.net/markets/10000002/orders/?order_type=all&type_id=34',
      'https://esi.evetech.net/markets/10000002/orders/?order_type=all&type_id=35',
    ]);
  });

  it('routes individual EsiServerError failures to Fuzzwork fallback (partial)', async () => {
    vi.mocked(esiFetch).mockImplementation(async (url) => {
      const m = /type_id=(\d+)/.exec(url);
      const id = Number(m![1]);
      if (id === 99) throw new EsiServerError(503);
      return ordersResponse([
        { type_id: id, is_buy_order: true, price: 1, volume_remain: 1 },
        { type_id: id, is_buy_order: false, price: 2, volume_remain: 1 },
      ]);
    });
    vi.mocked(fetchPricesFromFuzzwork).mockResolvedValue([fuzzworkRow(99)]);

    const { prices: result } = await fetchPricesFromSource([10, 20, 30, 99]);

    expect(result).toHaveLength(4);
    const sources = result.map((r) => r.source).sort();
    expect(sources).toEqual([
      'esi',
      'esi',
      'esi',
      'fuzzwork-fallback',
    ]);
    expect(vi.mocked(fetchPricesFromFuzzwork)).toHaveBeenCalledWith([99]);
  });

  it('routes remaining types to Fuzzwork when ESI budget is exhausted mid-batch', async () => {
    vi.mocked(esiFetch).mockRejectedValue(new EsiBudgetExhaustedError(5));
    vi.mocked(fetchPricesFromFuzzwork).mockImplementation(async (ids) =>
      ids.map(fuzzworkRow),
    );

    const { prices: result, budgetExhausted } = await fetchPricesFromSource([1, 2, 3, 4, 5]);

    expect(result).toHaveLength(5);
    expect(result.every((r) => r.source === 'fuzzwork-fallback')).toBe(true);
    expect(budgetExhausted).toBe(true);
    expect(vi.mocked(fetchPricesFromFuzzwork)).toHaveBeenCalledOnce();
    const calledWith = vi.mocked(fetchPricesFromFuzzwork).mock.calls[0]![0];
    expect([...calledWith].sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5]);
  });

  it('routes a malformed ESI body to Fuzzwork fallback (per-type path)', async () => {
    vi.mocked(esiFetch).mockImplementation(async (url) => {
      const id = Number(/type_id=(\d+)/.exec(url)![1]);
      if (id === 77) {
        return new Response(JSON.stringify({ unexpected: 'shape' }), {
          status: 200,
        });
      }
      return ordersResponse([
        { type_id: id, is_buy_order: true, price: 1, volume_remain: 1 },
        { type_id: id, is_buy_order: false, price: 2, volume_remain: 1 },
      ]);
    });
    vi.mocked(fetchPricesFromFuzzwork).mockResolvedValue([fuzzworkRow(77)]);

    const { prices: result } = await fetchPricesFromSource([10, 20, 77]);

    expect(result).toHaveLength(3);
    expect(result.map((r) => r.source).sort()).toEqual([
      'esi',
      'esi',
      'fuzzwork-fallback',
    ]);
    expect(vi.mocked(fetchPricesFromFuzzwork)).toHaveBeenCalledWith([77]);
  });

  it('emits a row with null prices for a type that ESI returns no orders for', async () => {
    vi.mocked(esiFetch).mockResolvedValue(ordersResponse([]));

    const { prices: result } = await fetchPricesFromSource([42]);
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      typeId: 42,
      bestBuy: null,
      bestSell: null,
      pct5Buy: null,
      pct5Sell: null,
      buyVolume: null,
      sellVolume: null,
      source: 'esi',
    });
  });
});

describe('fetchPricesFromSource — bulk path (≥ BULK_THRESHOLD types)', () => {
  function bulkTypeIds(): number[] {
    return Array.from({ length: BULK_THRESHOLD + 20 }, (_, i) => 1000 + i);
  }

  it('streams orders across 3 pages and aggregates per type', async () => {
    const pageOrders: Record<number, SyntheticOrder[]> = {
      1: [
        { type_id: 1000, is_buy_order: true, price: 50, volume_remain: 10 },
        { type_id: 1001, is_buy_order: false, price: 200, volume_remain: 5 },
        { type_id: 9999, is_buy_order: true, price: 99, volume_remain: 1 },
      ],
      2: [
        { type_id: 1000, is_buy_order: true, price: 55, volume_remain: 20 },
        { type_id: 1000, is_buy_order: false, price: 60, volume_remain: 100 },
      ],
      3: [
        { type_id: 1001, is_buy_order: true, price: 180, volume_remain: 40 },
        { type_id: 1001, is_buy_order: false, price: 220, volume_remain: 50 },
      ],
    };

    vi.mocked(esiFetch).mockImplementation(async (url) => {
      const m = /page=(\d+)/.exec(url);
      const page = m ? Number(m[1]) : 1;
      return ordersResponse(pageOrders[page] ?? [], '3');
    });

    const { prices: result, budgetExhausted } = await fetchPricesFromSource(bulkTypeIds());

    const requestedPages = vi.mocked(esiFetch).mock.calls.map(([url]) => /page=(\d+)/.exec(url)?.[1]);
    expect(requestedPages.toSorted()).toEqual(['1', '2', '3']);
    expect(result).toHaveLength(BULK_THRESHOLD + 20);
    expect(result.every((r) => r.source === 'esi')).toBe(true);
    expect(budgetExhausted).toBe(false);

    const r1000 = result.find((r) => r.typeId === 1000)!;
    expect(r1000.bestBuy).toBe(55);
    expect(r1000.bestSell).toBe(60);
    expect(r1000.buyVolume).toBe(BigInt(30));
    expect(r1000.sellVolume).toBe(BigInt(100));

    const r1001 = result.find((r) => r.typeId === 1001)!;
    expect(r1001.bestBuy).toBe(180);
    expect(r1001.bestSell).toBe(200);
    expect(r1001.buyVolume).toBe(BigInt(40));
    expect(r1001.sellVolume).toBe(BigInt(55));

    expect(result.find((r) => r.typeId === 9999)).toBeUndefined();
    const r1050 = result.find((r) => r.typeId === 1050)!;
    expect(r1050.bestBuy).toBeNull();
    expect(r1050.bestSell).toBeNull();
  });

  it('reads only the first region-dump page when X-Pages is missing, empty or malformed', async () => {
    for (const xPages of [null, '', 'abc']) {
      vi.mocked(esiFetch).mockReset().mockResolvedValue(
        ordersResponse([{ type_id: 1000, is_buy_order: true, price: 50, volume_remain: 10 }], xPages),
      );

      const { prices: result } = await fetchPricesFromSource(bulkTypeIds());

      expect(vi.mocked(esiFetch)).toHaveBeenCalledTimes(1);
      expect(result.every((r) => r.source === 'esi')).toBe(true);
      expect(result.find((r) => r.typeId === 1000)!.bestBuy).toBe(50);
    }
    expect(vi.mocked(fetchPricesFromFuzzwork)).not.toHaveBeenCalled();
  });

  it('falls back to Fuzzwork when ESI bulk returns a 5xx', async () => {
    vi.mocked(esiFetch).mockRejectedValue(new EsiServerError(503));
    vi.mocked(fetchPricesFromFuzzwork).mockImplementation(async (ids) =>
      ids.map(fuzzworkRow),
    );

    const ids = bulkTypeIds();
    const { prices: result, budgetExhausted } = await fetchPricesFromSource(ids);

    expect(result).toHaveLength(ids.length);
    expect(result.every((r) => r.source === 'fuzzwork-fallback')).toBe(true);
    expect(budgetExhausted).toBe(false);
    expect(vi.mocked(fetchPricesFromFuzzwork)).toHaveBeenCalledWith(ids);
  });

  it('falls back to Fuzzwork when ESI bulk trips the budget floor', async () => {
    vi.mocked(esiFetch).mockRejectedValue(new EsiBudgetExhaustedError(10));
    vi.mocked(fetchPricesFromFuzzwork).mockImplementation(async (ids) =>
      ids.map(fuzzworkRow),
    );

    const ids = bulkTypeIds();
    const { prices: result, budgetExhausted } = await fetchPricesFromSource(ids);

    expect(result).toHaveLength(ids.length);
    expect(result.every((r) => r.source === 'fuzzwork-fallback')).toBe(true);
    expect(budgetExhausted).toBe(true);
  });

  it('propagates a wrapped downtime lookup timeout without retrying the store', async () => {
    const error = new Error('status lookup failed', { cause: new DOMException('timed out', 'TimeoutError') });
    vi.mocked(fetchStoredMany).mockRejectedValueOnce(error);
    await expect(fetchPricesFromSource(bulkTypeIds())).rejects.toBe(error);
    expect(fetchStoredMany).toHaveBeenCalledOnce();
    expect(esiFetch).not.toHaveBeenCalled();
  });

  it('asks again for each stalled page on its own, so a wave of stalls no longer ends the sweep', async () => {
    // 23 December: about nine pages stalled together, and the one shared retry could save only one.
    const stalled = new Set([1, 3, 4, 7, 9, 12, 13, 15, 16]);
    vi.mocked(esiFetch).mockImplementation(async (url) => {
      const page = Number(new URL(url).searchParams.get('page'));
      if (stalled.delete(page)) throw new Error('fetch failed', { cause: new DOMException('timed out', 'TimeoutError') });
      return ordersResponse([], '40');
    });
    const { prices } = await fetchPricesFromSource(bulkTypeIds());
    expect(prices.every((price) => price.source === 'esi')).toBe(true);
    expect(esiFetch).toHaveBeenCalledTimes(40 + 9);
  });

  it('ends the sweep when one page stalls twice, and never retries without an allowance', async () => {
    const timeout = new DOMException('timed out', 'TimeoutError');
    const fetch = vi.mocked(esiFetch);
    fetch.mockResolvedValueOnce(ordersResponse([], '2')).mockRejectedValue(timeout);
    await expect(fetchPricesFromSource(bulkTypeIds())).rejects.toBe(timeout);
    expect(fetch.mock.calls.map(([url]) => new URL(url).searchParams.get('page'))).toEqual(['1', '2', '2']);

    fetch.mockClear();
    await expect(fetchSweep(bulkTypeIds(), readPriced)).rejects.toBe(timeout);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('does not retry an in-flight timeout after another page triggered fallback', async () => {
    const pending = Promise.withResolvers<Response>();
    vi.mocked(esiFetch).mockResolvedValueOnce(ordersResponse([], '3'))
      .mockRejectedValueOnce(new EsiServerError(503))
      .mockReturnValueOnce(pending.promise);
    vi.mocked(fetchPricesFromFuzzwork).mockResolvedValueOnce([]);

    await fetchPricesFromSource(bulkTypeIds());
    expect(fetchPricesFromFuzzwork).toHaveBeenCalledOnce();
    pending.reject(new DOMException('timed out', 'TimeoutError'));
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(esiFetch).toHaveBeenCalledTimes(3);
  });

  it('stops dispatching new region-dump pages after one worker fails', async () => {
    let calls = 0;
    vi.mocked(esiFetch).mockImplementation(async (url) => {
      calls++;
      if (url.includes('page=1') && !url.includes('page=10')) {
        return ordersResponse([], '100');
      }
      throw new EsiServerError(503);
    });
    vi.mocked(fetchPricesFromFuzzwork).mockImplementation(async (ids) =>
      ids.map(fuzzworkRow),
    );

    const ids = bulkTypeIds();
    const { prices: result } = await fetchPricesFromSource(ids);

    expect(result.every((r) => r.source === 'fuzzwork-fallback')).toBe(true);
    expect(calls).toBeLessThanOrEqual(20);
  });

  it('falls back to Fuzzwork when ESI bulk returns a malformed 200 body', async () => {
    vi.mocked(esiFetch).mockResolvedValue(
      new Response(JSON.stringify({ error: 'nope' }), {
        status: 200,
        headers: { 'X-Pages': '1' },
      }),
    );
    vi.mocked(fetchPricesFromFuzzwork).mockImplementation(async (ids) =>
      ids.map(fuzzworkRow),
    );

    const ids = bulkTypeIds();
    const { prices: result } = await fetchPricesFromSource(ids);

    expect(result).toHaveLength(ids.length);
    expect(result.every((r) => r.source === 'fuzzwork-fallback')).toBe(true);
    expect(vi.mocked(fetchPricesFromFuzzwork)).toHaveBeenCalledWith(ids);
  });

  it('keeps streaming when a later page carries a malformed UNTRACKED order', async () => {
    vi.mocked(esiFetch).mockImplementation(async (url) => {
      const page = Number(/page=(\d+)/.exec(url)?.[1] ?? '1');
      if (page === 1) {
        return ordersResponse(
          [{ type_id: 1000, is_buy_order: true, price: 50, volume_remain: 10 }],
          '2',
        );
      }
      return new Response(
        JSON.stringify([
          {
            type_id: 1001,
            is_buy_order: false,
            price: 200,
            volume_remain: 5,
            location_id: JITA_44,
            system_id: JITA_SYSTEM,
          },
          { type_id: 9999, is_buy_order: true, price: 'not-a-number', volume_remain: 1 },
        ]),
        { status: 200, headers: { 'X-Pages': '2' } },
      );
    });

    const { prices: result } = await fetchPricesFromSource(bulkTypeIds());

    expect(result.every((r) => r.source === 'esi')).toBe(true);
    expect(result.find((r) => r.typeId === 1000)!.bestBuy).toBe(50);
    expect(result.find((r) => r.typeId === 1001)!.bestSell).toBe(200);
    expect(result.find((r) => r.typeId === 9999)).toBeUndefined();
    expect(vi.mocked(fetchPricesFromFuzzwork)).not.toHaveBeenCalled();
  });

  it('falls back to Fuzzwork when ESI bulk returns a 4xx (non-array body)', async () => {
    vi.mocked(esiFetch).mockResolvedValue(
      new Response(JSON.stringify({ error: 'Bad Request' }), {
        status: 400,
        headers: { 'X-Pages': '1' },
      }),
    );
    vi.mocked(fetchPricesFromFuzzwork).mockImplementation(async (ids) =>
      ids.map(fuzzworkRow),
    );

    const ids = bulkTypeIds();
    const { prices: result } = await fetchPricesFromSource(ids);

    expect(result).toHaveLength(ids.length);
    expect(result.every((r) => r.source === 'fuzzwork-fallback')).toBe(true);
    expect(vi.mocked(fetchPricesFromFuzzwork)).toHaveBeenCalledWith(ids);
  });
});

describe('fetchPricesPerType — the page-view path', () => {
  it('never reaches the region dump, however many types a page asks for', async () => {
    const ids = Array.from({ length: 500 }, (_, i) => 1000 + i);
    vi.mocked(esiFetch).mockImplementation(async (url) => {
      const id = Number(/type_id=(\d+)/.exec(url)![1]);
      return ordersResponse([{ type_id: id, is_buy_order: false, price: 2, volume_remain: 1 }]);
    });

    const { prices, metaByType, budgetExhausted } = await fetchPricesPerType([...ids, ...ids], readPriced);

    expect(readPriced).not.toHaveBeenCalled();
    expect(ids.length).toBeGreaterThan(BULK_THRESHOLD);
    expect(prices).toHaveLength(500);
    expect(metaByType.size).toBe(500);
    expect(budgetExhausted).toBe(false);
    const urls = vi.mocked(esiFetch).mock.calls.map(([url]) => url);
    expect(urls).toHaveLength(500);
    expect(urls.every((url) => /type_id=\d+/.test(url) && !url.includes('page='))).toBe(true);
    expect(vi.mocked(esiFetch).mock.calls.every(([, init]) => init === undefined)).toBe(true);
    expect(h.batchConcurrency).toEqual([PER_TYPE_CONCURRENCY]);
    expect(vi.mocked(fetchPricesFromFuzzwork)).not.toHaveBeenCalled();
  });

  it('keeps the ESI rows and logs once when the batched Fuzzwork call fails, leaving the failed types unpriced', async () => {
    vi.mocked(esiFetch).mockImplementation(async (url) => {
      const id = Number(/type_id=(\d+)/.exec(url)![1]);
      if (id !== 34) throw new EsiServerError(502);
      return ordersResponse([{ type_id: id, is_buy_order: false, price: 2, volume_remain: 1 }]);
    });
    const failure = new Error('fuzzwork down');
    vi.mocked(fetchPricesFromFuzzwork).mockRejectedValue(failure);
    const errors = silenceConsolePrefixes('error', ['[market-prices/source] ']);

    const { prices, metaByType } = await fetchPricesPerType([34, 35, 36], readPriced);

    expect(vi.mocked(fetchPricesFromFuzzwork)).toHaveBeenCalledTimes(1);
    expect(vi.mocked(fetchPricesFromFuzzwork)).toHaveBeenCalledWith([35, 36]);
    expect(prices.map((r) => [r.typeId, r.source])).toEqual([[34, 'esi']]);
    expect([...metaByType.keys()]).toEqual([34]);
    expect(errors.mock.calls).toEqual([['[market-prices/source] Fuzzwork fallback failed', failure]]);
    errors.mockRestore();
  });

  it('keeps stored prices during a maintenance pause, and asks Fuzzwork only for types with none', async () => {
    vi.mocked(esiFetch).mockRejectedValue(new EsiBudgetExhaustedError(100, 'maintenance', 300));
    vi.mocked(fetchPricesFromFuzzwork).mockResolvedValue([]);

    readPriced.mockResolvedValue(new Set([34]));
    const answer = await fetchPricesPerType([34, 35], readPriced);

    expect(readPriced).toHaveBeenCalledExactlyOnceWith([34, 35]);
    expect(vi.mocked(fetchPricesFromFuzzwork)).toHaveBeenCalledExactlyOnceWith([35]);
    expect(answer).toEqual({ prices: [], budgetExhausted: false, metaByType: new Map(), renewed: new Map(), paused: true });
  });

  it('passes through a 304 expiry separately from new rows and metadata to commit', async () => {
    vi.mocked(esiFetch).mockResolvedValue(new Response(null, { status: 304 }));
    const result = await fetchPricesPerType([34], readPriced);
    expect(result.renewed).toEqual(new Map([[34, EXPIRES_MS]]));
    expect(result.prices).toEqual([]);
    expect(result.metaByType.size).toBe(0);
    expect(fetchPricesFromFuzzwork).not.toHaveBeenCalled();
  });

  it('still fails the cron\'s per-type read when the Fuzzwork fallback fails', async () => {
    vi.mocked(esiFetch).mockRejectedValue(new EsiServerError(502));
    const failure = new Error('fuzzwork down');
    vi.mocked(fetchPricesFromFuzzwork).mockRejectedValue(failure);

    await expect(fetchPricesFromSource([34, 35])).rejects.toBe(failure);
  });
});

describe('fetchPricesFromSource — a maintenance pause', () => {
  const paused = () => new EsiBudgetExhaustedError(100, 'maintenance', 300);
  const bulk = Array.from({ length: BULK_THRESHOLD }, (_, i) => 1000 + i);

  it.each([
    ['per type', [1000, 1001, 1002]],
    ['the region dump', bulk],
  ])('keeps stored prices when it stops %s, and asks Fuzzwork only for placeholders', async (_, ids) => {
    vi.mocked(esiFetch).mockRejectedValue(paused());
    readPriced.mockImplementation(async (held) => new Set(held.filter((id) => id !== 1001)));
    vi.mocked(fetchPricesFromFuzzwork).mockResolvedValue([fuzzworkRow(1001)]);

    const answer = await fetchPricesFromSource(ids);

    expect(readPriced).toHaveBeenCalledExactlyOnceWith(ids);
    expect(fetchPricesFromFuzzwork).toHaveBeenCalledExactlyOnceWith([1001]);
    expect(answer).toMatchObject({ paused: true, budgetExhausted: false });
    expect(answer.prices.map((price) => [price.typeId, price.source])).toEqual([[1001, 'fuzzwork-fallback']]);
    expect([...answer.metaByType.keys()]).toEqual([1001]);
  });

  it.each([['per type', [1000, 1001]], ['the region dump', bulk]])('asks nobody when every type it held back %s has a price', async (_, ids) => {
    vi.mocked(esiFetch).mockRejectedValue(paused());
    readPriced.mockImplementation(async (held) => new Set(held));
    expect(await fetchPricesFromSource(ids)).toMatchObject({ prices: [], paused: true });
    expect(fetchPricesFromFuzzwork).not.toHaveBeenCalled();
  });

  it('keeps what ESI priced before the pause on the per-type path, and still falls back for a server error', async () => {
    vi.mocked(esiFetch)
      .mockResolvedValueOnce(ordersResponse([{ type_id: 1000, is_buy_order: false, price: 5, volume_remain: 10 }]))
      .mockRejectedValueOnce(new EsiServerError(502))
      .mockRejectedValue(paused());
    readPriced.mockImplementation(async (held) => new Set(held));
    vi.mocked(fetchPricesFromFuzzwork).mockResolvedValue([fuzzworkRow(1001)]);

    const answer = await fetchPricesFromSource([1000, 1001, 1002]);

    expect(readPriced).toHaveBeenCalledExactlyOnceWith([1002]);
    expect(fetchPricesFromFuzzwork).toHaveBeenCalledExactlyOnceWith([1001]);
    expect(answer.prices.map((price) => [price.typeId, price.source])).toEqual([[1000, 'esi'], [1001, 'fuzzwork-fallback']]);
    expect(answer.paused).toBe(true);
  });

  it('drops a region dump the pause cut short, rather than publish half an order book', async () => {
    vi.mocked(esiFetch)
      .mockResolvedValueOnce(ordersResponse([{ type_id: 1000, is_buy_order: false, price: 5, volume_remain: 10 }], '3'))
      .mockRejectedValue(paused());
    readPriced.mockImplementation(async (held) => new Set(held));
    expect(await fetchPricesFromSource(bulk)).toEqual({ prices: [], budgetExhausted: false, metaByType: new Map(), paused: true });
  });
});

describe('fetchPricesFromSource — hub scoping + regional discount (3.7.26.1)', () => {
  const NIYABAINEN_STATION = 60000004;
  const NIYABAINEN_SYSTEM = 30000143;

  it('prices from the Jita 4-4 book only and surfaces the remote book as a discount', async () => {
    vi.mocked(esiFetch).mockResolvedValue(
      ordersResponse([
        { type_id: 42, is_buy_order: false, price: 255_000, volume_remain: 5_000 },
        { type_id: 42, is_buy_order: true, price: 200_000, volume_remain: 100 },
        {
          type_id: 42, is_buy_order: false, price: 28_000, volume_remain: 19,
          location_id: NIYABAINEN_STATION, system_id: NIYABAINEN_SYSTEM,
        },
      ]),
    );

    const { prices } = await fetchPricesFromSource([42]);
    const row = prices[0]!;
    expect(row.bestSell).toBe(255_000);
    expect(row.sellVolume).toBe(BigInt(5_000));
    expect(row.bestBuy).toBe(200_000);
    expect(row.regionalDiscount).toEqual({
      systemId: NIYABAINEN_SYSTEM,
      price: 28_000,
      units: 19,
      pct: expect.closeTo(89.02, 1),
    });
  });

  it('drops remote BUY orders entirely — the ruled hub-station-only scope', async () => {
    vi.mocked(esiFetch).mockResolvedValue(
      ordersResponse([
        { type_id: 42, is_buy_order: true, price: 100, volume_remain: 50 },
        {
          type_id: 42, is_buy_order: true, price: 150, volume_remain: 1_000_000,
          location_id: NIYABAINEN_STATION, system_id: NIYABAINEN_SYSTEM,
        },
      ]),
    );

    const { prices } = await fetchPricesFromSource([42]);
    expect(prices[0]!.bestBuy).toBe(100);
    expect(prices[0]!.buyVolume).toBe(BigInt(50));
  });

  it('never anchors a discount on a player structure', async () => {
    vi.mocked(esiFetch).mockResolvedValue(
      ordersResponse([
        { type_id: 42, is_buy_order: false, price: 1_000, volume_remain: 500 },
        {
          type_id: 42, is_buy_order: false, price: 100, volume_remain: 5_000,
          location_id: 1_035_466_617_946, system_id: NIYABAINEN_SYSTEM,
        },
      ]),
    );

    const { prices } = await fetchPricesFromSource([42]);
    expect(prices[0]!.bestSell).toBe(1_000);
    expect(prices[0]!.regionalDiscount).toBeNull();
  });

  it('stores null when no remote opportunity clears the gate — the byte-identical anchor', async () => {
    vi.mocked(esiFetch).mockResolvedValue(
      ordersResponse([
        { type_id: 42, is_buy_order: false, price: 1_000, volume_remain: 500 },
      ]),
    );

    const { prices } = await fetchPricesFromSource([42]);
    expect(prices[0]!.regionalDiscount).toBeNull();
  });

  it('an item with only remote sell orders goes null-priced with no discount', async () => {
    vi.mocked(esiFetch).mockResolvedValue(
      ordersResponse([
        {
          type_id: 42, is_buy_order: false, price: 100, volume_remain: 5_000,
          location_id: NIYABAINEN_STATION, system_id: NIYABAINEN_SYSTEM,
        },
      ]),
    );

    const { prices } = await fetchPricesFromSource([42]);
    expect(prices[0]!.bestSell).toBeNull();
    expect(prices[0]!.sellVolume).toBeNull();
    expect(prices[0]!.regionalDiscount).toBeNull();
  });
});

describe('fetchPricesFromSource — buy/sell spread floor', () => {
  it('drops a 1e9-at-0.01 hub wall so stored buy figures come from the real book', async () => {
    vi.mocked(esiFetch).mockResolvedValue(
      ordersResponse([
        { type_id: 42, is_buy_order: false, price: 31_000, volume_remain: 200 },
        { type_id: 42, is_buy_order: true, price: 0.01, volume_remain: 1_000_000_000 },
        { type_id: 42, is_buy_order: true, price: 1.01, volume_remain: 100_000 },
        { type_id: 42, is_buy_order: true, price: 30_250, volume_remain: 80 },
        { type_id: 42, is_buy_order: true, price: 30_200, volume_remain: 40 },
      ]),
    );

    const { prices } = await fetchPricesFromSource([42]);
    const row = prices[0]!;
    expect(row.bestSell).toBe(31_000);
    expect(row.bestBuy).toBe(30_250);
    expect(row.pct5Buy).toBeCloseTo(30_250, 0);
    expect(row.buyVolume).toBe(BigInt(120));
  });

  it('nulls the buy side when every hub bid fails the of-ask floor', async () => {
    vi.mocked(esiFetch).mockResolvedValue(
      ordersResponse([
        { type_id: 42, is_buy_order: false, price: 31_000, volume_remain: 200 },
        { type_id: 42, is_buy_order: true, price: 0.01, volume_remain: 1_000_000_000 },
      ]),
    );

    const { prices } = await fetchPricesFromSource([42]);
    expect(prices[0]!.bestSell).toBe(31_000);
    expect(prices[0]!.bestBuy).toBeNull();
    expect(prices[0]!.pct5Buy).toBeNull();
    expect(prices[0]!.buyVolume).toBeNull();
  });
});

describe('fetchPricesFromSource — dispatch', () => {
  it('returns [] for an empty type-ID list without calling ESI or Fuzzwork', async () => {
    const { prices: result, metaByType } = await fetchPricesFromSource([]);
    expect(result).toEqual([]);
    expect(metaByType.size).toBe(0);
    expect(vi.mocked(esiFetch)).not.toHaveBeenCalled();
    expect(vi.mocked(fetchPricesFromFuzzwork)).not.toHaveBeenCalled();
  });

  it('hands back each ESI-priced type\'s own meta on the per-type path, and a Fuzzwork row one that clears its ETag', async () => {
    vi.mocked(esiFetch).mockImplementation(async (url) => {
      const id = Number(/type_id=(\d+)/.exec(url)![1]);
      if (id === 36) throw new EsiServerError(502);
      return new Response(JSON.stringify([{ type_id: id, is_buy_order: false, price: 2, volume_remain: 1, location_id: JITA_44, system_id: JITA_SYSTEM }]), {
        status: 200,
        headers: { ETag: `"t${id}"` },
      });
    });
    vi.mocked(fetchPricesFromFuzzwork).mockResolvedValue([fuzzworkRow(36)]);

    const { prices: result, metaByType } = await fetchPricesFromSource([34, 36]);
    expect(result.map((r) => [r.typeId, r.source])).toEqual([[34, 'esi'], [36, 'fuzzwork-fallback']]);
    expect([...metaByType.keys()]).toEqual([34, 36]);
    expect(metaByType.get(34)).toMatchObject({
      key: { route: '/markets/{region_id}/orders/', holder: { kind: 'global' }, params: { region_id: 10000002, order_type: 'all', type_id: 34 } },
      etags: ['"t34"'],
      expiresAt: EXPIRES_MS,
    });
    // The Fuzzwork row replaced the price an old ETag vouched for: no ETag and no expiry, so the next view asks ESI unconditionally.
    expect(metaByType.get(36)).toMatchObject({
      key: { route: '/markets/{region_id}/orders/', holder: { kind: 'global' }, params: { region_id: 10000002, order_type: 'all', type_id: 36 } },
      etags: [],
      expiresAt: null,
      lastModified: null,
    });
  });

  it('records no meta for a type Fuzzwork could not price either, so its old ESI row and ETag stand together', async () => {
    vi.mocked(esiFetch).mockRejectedValue(new EsiServerError(502));
    vi.mocked(fetchPricesFromFuzzwork).mockResolvedValue([fuzzworkRow(34)]);

    const { prices: result, metaByType } = await fetchPricesPerType([34, 35], readPriced);

    expect(result.map((r) => r.typeId)).toEqual([34]);
    expect([...metaByType.keys()]).toEqual([34]);
    expect(metaByType.get(34)).toMatchObject({ etags: [], expiresAt: null });
  });

  it('clears the ETag of every type the cron prices from Fuzzwork when the region dump fails', async () => {
    const ids = Array.from({ length: BULK_THRESHOLD }, (_, i) => 1000 + i);
    vi.mocked(esiFetch).mockRejectedValue(new EsiServerError(503));
    vi.mocked(fetchPricesFromFuzzwork).mockResolvedValue(ids.map(fuzzworkRow));

    const { metaByType } = await fetchPricesFromSource(ids);

    expect(metaByType.size).toBe(ids.length);
    expect([...metaByType.values()].every((meta) => meta.etags.length === 0 && meta.expiresAt === null)).toBe(true);
  });

  it('leaves a type whose stored price is still current out of both lists', async () => {
    vi.mocked(esiFetch).mockImplementation(async (url) => {
      const id = Number(/type_id=(\d+)/.exec(url)![1]);
      if (id === 35) return new Response(null, { status: 304 });
      return ordersResponse([{ type_id: id, is_buy_order: true, price: 1, volume_remain: 1 }]);
    });

    const { prices: result, metaByType } = await fetchPricesFromSource([34, 35]);
    expect(result.map((r) => r.typeId)).toEqual([34]);
    expect(metaByType.has(35)).toBe(false);
    expect(vi.mocked(fetchPricesFromFuzzwork)).not.toHaveBeenCalled();
  });

  it('fans the dump\'s expiry out to every priced type without the page\'s ETag, and prices nothing when the store answers the dump without calling', async () => {
    const ids = Array.from({ length: BULK_THRESHOLD }, (_, i) => 1000 + i);
    vi.mocked(esiFetch).mockResolvedValue(
      new Response(JSON.stringify([{ type_id: ids[0], is_buy_order: false, price: 2, volume_remain: 1, location_id: JITA_44, system_id: JITA_SYSTEM }]), {
        status: 200,
        headers: { 'X-Pages': '1', ETag: '"dump"' },
      }),
    );
    const { prices: result, metaByType } = await fetchPricesFromSource(ids);
    expect(result).toHaveLength(ids.length);
    expect(metaByType.size).toBe(ids.length);
    expect(metaByType.get(ids[0]!)).toEqual({
      key: { route: '/markets/{region_id}/orders/', holder: { kind: 'global' }, params: { region_id: 10000002, order_type: 'all', type_id: ids[0] } },
      expiresAt: EXPIRES_MS,
      etags: [],
      lastModified: null,
      checkedAt: CHECKED_AT,
    });
    expect(vi.mocked(esiFetch).mock.calls[0]?.[1]).toEqual({ transient: true });

    vi.mocked(esiFetch).mockResolvedValue(new Response(null, { status: 304 }));
    const halted = await fetchPricesFromSource(ids);
    expect(halted).toEqual({ prices: [], budgetExhausted: false, metaByType: new Map() });
    expect(vi.mocked(fetchPricesFromFuzzwork)).not.toHaveBeenCalled();
  });

  it('asks the store for every type in one batch at PER_TYPE_CONCURRENCY on the per-type path', async () => {
    vi.mocked(esiFetch).mockImplementation(async () => ordersResponse([]));
    await fetchPricesFromSource([34, 35, 36]);
    expect(h.batchConcurrency).toEqual([PER_TYPE_CONCURRENCY]);
    expect(PER_TYPE_CONCURRENCY).toBe(32);
  });

  it('deduplicates incoming type IDs', async () => {
    vi.mocked(esiFetch).mockImplementation(async (url) => {
      const m = /type_id=(\d+)/.exec(url);
      const id = Number(m![1]);
      return ordersResponse([
        { type_id: id, is_buy_order: true, price: 1, volume_remain: 1 },
      ]);
    });

    const { prices: result } = await fetchPricesFromSource([5, 5, 5, 6, 6]);
    expect(result).toHaveLength(2);
    expect(vi.mocked(esiFetch).mock.calls).toHaveLength(2);
  });
});
