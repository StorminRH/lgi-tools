import { expect, test, vi } from 'vitest';
import { searchAll } from '@/platform/search';
import { sitesSearchSource } from './search';
import { loadSiteSearchIndex } from './search-index';

const read = vi.hoisted(() => vi.fn());
vi.mock('@/transport/api-client', () => ({ apiFetch: read }));

test('a stalled focus warmup releases local results at its deadline and the next search retries', async () => {
  const controller = new AbortController();
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(controller.signal);
  const tool = { id: 'atlas', kind: 'tool', label: 'Atlas', href: '/atlas' };
  read.mockImplementationOnce((_, { signal }: { signal: AbortSignal }) =>
    new Promise(resolve => {
      signal.addEventListener('abort', () => resolve({ ok: false, aborted: true }), { once: true });
    }));
  try {
    const warmup = loadSiteSearchIndex();
    const results = searchAll([
      sitesSearchSource, { id: 'tools', name: 'Tools', search: async () => [tool] },
    ], 'atlas', { session: null, isAdmin: false, recents: [] });
    expect(timeout).toHaveBeenCalledExactlyOnceWith(1_000);
    controller.abort();
    expect(await warmup).toEqual([]);
    expect(await results).toEqual([{ name: 'Tools', results: [tool] }]);
  } finally {
    timeout.mockRestore();
  }
  read.mockResolvedValueOnce({ ok: true, data: [{ id: 1, sheetResourceValueIsk: 42 }] });
  const first = loadSiteSearchIndex();
  expect(loadSiteSearchIndex()).toBe(first);
  expect(await first).toEqual([{ id: 1, resourceValueIsk: 42 }]);
  expect(loadSiteSearchIndex()).toBe(first);
  expect(read).toHaveBeenCalledTimes(2);
});
