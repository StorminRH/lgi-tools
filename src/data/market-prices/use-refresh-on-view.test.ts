import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  cleanups: [] as Array<() => void>,
  stateSetters: [] as ReturnType<typeof vi.fn>[],
}));

vi.mock('react', () => ({
  useCallback: <T>(callback: T): T => callback,
  useEffect: (effect: () => void | (() => void)) => {
    const cleanup = effect();
    if (cleanup) h.cleanups.push(cleanup);
  },
  useEffectEvent: <F>(fn: F): F => fn,
  useLayoutEffect: (effect: () => void) => effect(),
  useState: <T>(initial: T | (() => T)) => {
    const setter = vi.fn();
    h.stateSetters.push(setter);
    return [typeof initial === 'function' ? (initial as () => T)() : initial, setter];
  },
}));
vi.mock('@/transport/api-client', () => ({
  apiFetch: (...args: unknown[]) => h.apiFetch(...args),
}));

import { ON_DEMAND_REFRESH_MAX_TYPE_IDS } from './constants';
import { useRefreshOnView } from './use-refresh-on-view';

beforeEach(() => {
  h.apiFetch.mockReset();
  h.cleanups.length = 0;
  h.stateSetters.length = 0;
});

const price = (typeId: number, staleAfter: string) => ({
  typeId,
  bestBuy: 10,
  bestSell: 12,
  pct5Buy: null,
  pct5Sell: null,
  buyVolume: null,
  sellVolume: null,
  buyDepth: null,
  sellDepth: null,
  regionalDiscount: null,
  source: 'esi',
  staleAfter,
});

describe('useRefreshOnView', () => {
  it('sends every due type id of a page in one request, and splits only past the contract ceiling', async () => {
    h.apiFetch.mockReturnValue(new Promise(() => {}));
    const page = Array.from({ length: 320 }, (_, index) => 500_000 + index);
    useRefreshOnView(page, { enabled: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.apiFetch).toHaveBeenCalledTimes(1);
    expect(h.apiFetch.mock.calls[0]?.[1]?.body).toEqual({ typeIds: page });

    h.apiFetch.mockReset().mockResolvedValue({ ok: true, data: { prices: [] } });
    const oversized = Array.from({ length: ON_DEMAND_REFRESH_MAX_TYPE_IDS + 1 }, (_, index) => 600_000 + index);
    useRefreshOnView(oversized, { enabled: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.apiFetch).toHaveBeenCalledTimes(2);
    expect(h.apiFetch.mock.calls[0]?.[1]?.body.typeIds).toHaveLength(ON_DEMAND_REFRESH_MAX_TYPE_IDS);
    expect(h.apiFetch.mock.calls[1]?.[1]?.body.typeIds).toEqual([oversized.at(-1)]);
  });

  it('stops scheduling batches when an in-flight request is aborted on unmount', async () => {
    let resolveFirst!: (value: unknown) => void;
    h.apiFetch.mockReturnValueOnce(
      new Promise((resolve) => {
        resolveFirst = resolve;
      }),
    );
    const typeIds = Array.from(
      { length: ON_DEMAND_REFRESH_MAX_TYPE_IDS + 1 },
      (_, index) => index + 1,
    );

    useRefreshOnView(typeIds, { enabled: true });

    expect(h.apiFetch).toHaveBeenCalledTimes(1);
    const firstSignal = h.apiFetch.mock.calls[0]?.[1]?.signal as
      | AbortSignal
      | undefined;
    expect(firstSignal?.aborted).toBe(false);

    h.cleanups.at(-1)?.();
    expect(firstSignal?.aborted).toBe(true);
    resolveFirst({
      ok: false,
      kind: 'network',
      aborted: true,
      cause: new DOMException('aborted', 'AbortError'),
    });
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(h.apiFetch).toHaveBeenCalledTimes(1);
  });

  it('keeps fresh prices for the next mount and refreshes only the stale ones', async () => {
    const later = new Date(Date.now() + 5 * 60_000).toISOString();
    const earlier = new Date(Date.now() - 60_000).toISOString();
    h.apiFetch.mockResolvedValueOnce({
      ok: true,
      data: { prices: [price(910001, later), price(910002, earlier)] },
    });
    useRefreshOnView([910001, 910002], { enabled: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.apiFetch).toHaveBeenCalledTimes(1);

    // Mounting again draws the fresh price at once and asks only for the stale one.
    h.apiFetch.mockReturnValue(new Promise(() => {}));
    const onBatch = vi.fn();
    useRefreshOnView([910001, 910002], { enabled: true, onBatch });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([...(onBatch.mock.calls[0]?.[0] as Map<number, unknown>).keys()]).toEqual([910001]);
    expect(h.apiFetch).toHaveBeenCalledTimes(2);
    expect(h.apiFetch.mock.calls[1]?.[1]?.body).toEqual({ typeIds: [910002] });

    // With everything fresh there is nothing to ask for.
    useRefreshOnView([910001], { enabled: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.apiFetch).toHaveBeenCalledTimes(2);
    expect(h.stateSetters.at(-2)).toHaveBeenCalledWith(new Set());
    expect(h.stateSetters.at(-1)).toHaveBeenCalledWith(false);
  });

  it('two windows that mount together share one request, and one closing leaves it to the other', async () => {
    const answer = Promise.withResolvers<unknown>();
    h.apiFetch.mockReturnValue(answer.promise);
    const closed = vi.fn();
    const open = vi.fn();
    useRefreshOnView([920002, 920001], { enabled: true, onBatch: closed });
    useRefreshOnView([920001, 920002], { enabled: true, onBatch: open });
    expect(h.apiFetch).toHaveBeenCalledTimes(1);
    h.cleanups[0]!();
    expect(h.apiFetch.mock.calls[0]![1].signal.aborted).toBe(false);
    answer.resolve({ ok: true, data: { prices: [] } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(closed).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it('shares overlapping and subset batches, only publishing each reader’s own prices', async () => {
    const answer = Promise.withResolvers<unknown>();
    const later = new Date(Date.now() + 300_000).toISOString();
    const reply = (...ids: number[]) => ({ ok: true, data: { prices: ids.map((id) => price(id, later)) } });
    h.apiFetch.mockReturnValueOnce(answer.promise).mockResolvedValue(reply(930003));
    const overlap = vi.fn();
    const subset = vi.fn();
    useRefreshOnView([930001, 930002], { enabled: true });
    useRefreshOnView([930002, 930003], { enabled: true, onBatch: overlap });
    useRefreshOnView([930001], { enabled: true, onBatch: subset });
    expect(h.apiFetch.mock.calls.map(([, init]) => init.body.typeIds)).toEqual([[930001, 930002], [930003]]);
    h.cleanups[0]!();
    expect(h.apiFetch.mock.calls[0]![1].signal.aborted).toBe(false);
    answer.resolve(reply(930001, 930002));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([...overlap.mock.calls.at(-1)![0].keys()].sort()).toEqual([930002, 930003]);
    expect([...subset.mock.calls.at(-1)![0].keys()]).toEqual([930001]);
  });

  // The mocked setters hold no state, so replay their calls.
  function replay<T>(setter: ReturnType<typeof vi.fn>, initial: T): T {
    return setter.mock.calls.reduce<T>((state, [next]) => typeof next === 'function' ? next(state) : next, initial);
  }

  it.each([
    ['answered', (id: number) => ({ ok: true, data: { prices: [price(id, new Date(Date.now() + 300_000).toISOString())] } }), 1],
    ['answered without the price', () => ({ ok: true, data: { prices: [] } }), 1],
    ['failed', () => ({ ok: false, kind: 'network', aborted: false }), 0],
  ])('stops waiting for an id once its own request has %s, while a slower shared one runs on', async (outcome, reply, published) => {
    const base = { answered: 950000, 'answered without the price': 951000, failed: 952000 }[outcome]!;
    const slow = Promise.withResolvers<unknown>();
    h.apiFetch.mockReturnValueOnce(slow.promise).mockResolvedValueOnce(reply(base + 3));
    const onBatch = vi.fn();
    useRefreshOnView([base + 1, base + 2], { enabled: true });
    useRefreshOnView([base + 2, base + 3], { enabled: true, onBatch });
    const [setPending, setRefreshing] = h.stateSetters.slice(-2);
    expect(replay(setPending!, new Set())).toEqual(new Set([base + 2, base + 3]));
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.apiFetch).toHaveBeenCalledTimes(2);
    expect(replay(setPending!, new Set())).toEqual(new Set([base + 2]));
    expect(replay(setRefreshing!, false)).toBe(true);
    expect(onBatch).toHaveBeenCalledTimes(published);

    slow.resolve({ ok: false, kind: 'network', aborted: false });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(replay(setPending!, new Set())).toEqual(new Set());
    expect(replay(setRefreshing!, true)).toBe(false);
  });

  it('keeps every price of a shared refresh, including those only a departed reader asked for', async () => {
    let answer!: (value: unknown) => void;
    h.apiFetch.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    h.apiFetch.mockReturnValue(new Promise(() => {}));
    useRefreshOnView([980070, 980072], { enabled: true });
    const onBatch = vi.fn();
    useRefreshOnView([980072, 980084], { enabled: true, onBatch });
    h.cleanups[0]!();
    const later = new Date(Date.now() + 300_000).toISOString();
    answer({ ok: true, data: { prices: [price(980070, later), price(980072, later)] } });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect([...onBatch.mock.lastCall![0].keys()]).toEqual([980072]);

    // The first reader comes back to both of its prices without asking again.
    useRefreshOnView([980070, 980072], { enabled: true });
    expect([...h.stateSetters.at(-3)!.mock.lastCall![0].keys()]).toEqual([980070, 980072]);
    expect(h.apiFetch.mock.calls.map(([, options]) => options.body.typeIds)).toEqual([[980070, 980072], [980084]]);
  });

  it('leaves nothing pending when a run is stopped before its answer', async () => {
    h.apiFetch.mockReturnValue(new Promise(() => {}));
    useRefreshOnView([990001], { enabled: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const [, setPending, setRefreshing] = h.stateSetters.slice(-3);
    expect(replay(setPending!, new Set())).toEqual(new Set([990001]));
    h.cleanups[0]!();
    expect(replay(setPending!, new Set())).toEqual(new Set());
    expect(setRefreshing).toHaveBeenLastCalledWith(false);
  });

  it('releases cancelled batches even when the old response arrives after a retry', async () => {
    const old = Promise.withResolvers<unknown>();
    h.apiFetch.mockReturnValueOnce(old.promise).mockReturnValue(new Promise(() => {}));
    useRefreshOnView([940001, 940002], { enabled: true });
    h.cleanups[0]!();
    useRefreshOnView([940001, 940002], { enabled: true });
    old.resolve({ ok: false, kind: 'network', aborted: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    useRefreshOnView([940002], { enabled: true });
    expect(h.apiFetch).toHaveBeenCalledTimes(2);
    h.cleanups[1]!();
    h.cleanups[2]!();
    expect(h.apiFetch.mock.calls[1]![1].signal.aborted).toBe(true);
  });

  it('shows a reader that asked for nothing the fresh prices already here, until they expire', async () => {
    const now = Date.now();
    h.apiFetch.mockResolvedValueOnce({ ok: true, data: { prices: [
      price(960001, new Date(now + 300_000).toISOString()),
    ] } });
    useRefreshOnView([960001], { enabled: true });
    await new Promise((resolve) => setTimeout(resolve, 0));

    const onBatch = vi.fn();
    useRefreshOnView([960001, 960002], { enabled: false, onBatch });
    expect([...replay(h.stateSetters.at(-3)!, new Map()).keys()]).toEqual([960001]);

    // With nothing held, the same map comes back and the reader does not render again.
    const nothing = new Map();
    useRefreshOnView([960002], { enabled: false, onBatch });
    expect(replay(h.stateSetters.at(-3)!, nothing)).toBe(nothing);

    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 300_000);
    try {
      useRefreshOnView([960001], { enabled: false, onBatch });
      expect(replay(h.stateSetters.at(-3)!, new Map([[960001, {}]]))).toEqual(new Map());
    } finally {
      clock.mockRestore();
    }
    expect(onBatch).not.toHaveBeenCalled();
    expect(h.apiFetch).toHaveBeenCalledTimes(1);
  });

  it('drops an expired price before asking again, so a refresh that fails cannot leave it on screen', async () => {
    const now = Date.now();
    h.apiFetch.mockResolvedValueOnce({ ok: true, data: { prices: [
      price(970001, new Date(now + 60_000).toISOString()),
      price(970002, new Date(now + 300_000).toISOString()),
    ] } });
    useRefreshOnView([970001, 970002], { enabled: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    const shown = replay(h.stateSetters.at(-3)!, new Map());
    expect([...shown.keys()]).toEqual([970001, 970002]);

    h.apiFetch.mockResolvedValue({ ok: false, kind: 'http', status: 503 });
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 60_000);
    try {
      const onBatch = vi.fn();
      useRefreshOnView([970001, 970002], { enabled: true, onBatch });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(h.apiFetch.mock.calls.at(-1)![1].body).toEqual({ typeIds: [970001] });
      const [setPrices, setPending] = h.stateSetters.slice(-3);
      expect([...replay(setPrices!, shown).keys()]).toEqual([970002]);
      expect(replay(setPending!, new Set([970001]))).toEqual(new Set());
      expect(onBatch).toHaveBeenCalledOnce();

      // With nothing fresh to show, a reader that listens for batches hears nothing.
      const silent = vi.fn();
      useRefreshOnView([970001], { enabled: true, onBatch: silent });
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(replay(h.stateSetters.at(-3)!, shown)).toEqual(new Map());
      expect(silent).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });

  it('requests a price again on a view at the five-minute expiry', async () => {
    const now = Date.now();
    h.apiFetch.mockResolvedValueOnce({ ok: true, data: { prices: [{
      typeId: 910003, bestBuy: 10, bestSell: 12, pct5Buy: null, pct5Sell: null,
      buyVolume: null, sellVolume: null, buyDepth: null, sellDepth: null,
      regionalDiscount: null, source: 'esi', staleAfter: new Date(now + 300_000).toISOString(),
    }] } });
    useRefreshOnView([910003], { enabled: true });
    await new Promise((resolve) => setTimeout(resolve, 0));
    h.apiFetch.mockReturnValue(new Promise(() => {}));
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 299_999);
    try {
      useRefreshOnView([910003], { enabled: true });
      expect(h.apiFetch).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(now + 300_000);
      useRefreshOnView([910003], { enabled: true });
      expect(h.apiFetch).toHaveBeenCalledTimes(2);
      expect(h.apiFetch.mock.calls[1]?.[1]?.body).toEqual({ typeIds: [910003] });
    } finally {
      clock.mockRestore();
    }
  });

});
