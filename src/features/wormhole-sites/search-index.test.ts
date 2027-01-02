import { expect, test, vi } from 'vitest';
import { searchAll } from '@/platform/search';
import { sitesSearchSource } from './search';
import { loadSiteSearchIndex } from './search-index';

const read = vi.hoisted(() => vi.fn());
vi.mock('@/transport/api-client', () => ({ apiFetch: read }));

test('local hits arrive immediately and a healthy slow Sites warmup adds hits without a new query', async () => {
  vi.useFakeTimers();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation((ms) => {
    const controller = new AbortController();
    setTimeout(() => controller.abort(), ms);
    return controller.signal;
  });
  try {
    read.mockResolvedValueOnce({ ok: false, aborted: true });
    expect(await loadSiteSearchIndex()).toEqual([]);

    const slow = Promise.withResolvers<unknown>();
    read.mockReturnValueOnce(slow.promise);
    const warmup = loadSiteSearchIndex();
    const tool = { id: 'atlas', kind: 'tool', label: 'Atlas', href: '/atlas' };
    const progress = vi.fn();
    const results = searchAll([
      sitesSearchSource, { id: 'tools', name: 'Tools', search: async () => [tool] },
    ], 'atlas', { session: null, isAdmin: false, recents: [] }, progress);

    await vi.advanceTimersByTimeAsync(0);
    expect(progress).toHaveBeenCalledExactlyOnceWith([{ name: 'Tools', results: [tool] }]);
    await vi.advanceTimersByTimeAsync(1_100);
    expect(read.mock.lastCall?.[1].signal.aborted).toBe(false);
    slow.resolve({
      ok: true,
      data: [{ id: 1, name: 'Atlas', siteType: 'gas', wormholeClass: null, blueLootIsk: null, sheetResourceValueIsk: 42 }],
    });
    expect((await results).map(section => section.name)).toEqual(['Sites', 'Tools']);
    expect(await warmup).toMatchObject([{ id: 1, resourceValueIsk: 42 }]);
    expect(await loadSiteSearchIndex()).toBe(await warmup);
    expect(read).toHaveBeenCalledTimes(2);
  } finally {
    timeout.mockRestore();
    vi.useRealTimers();
  }
});
