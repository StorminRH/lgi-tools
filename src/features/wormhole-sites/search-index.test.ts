import { expect, test, vi } from 'vitest';
import { loadSiteSearchIndex } from './search-index';

const read = vi.hoisted(() => vi.fn());
vi.mock('@/transport/api-client', () => ({ apiFetch: read }));

test('focus and a query share one index, retrying a failed warmup', async () => {
  read.mockResolvedValueOnce({ ok: false });
  expect(await loadSiteSearchIndex()).toEqual([]);
  read.mockResolvedValueOnce({ ok: true, data: [{ id: 1, sheetResourceValueIsk: 42 }] });
  const first = loadSiteSearchIndex();
  expect(loadSiteSearchIndex()).toBe(first);
  expect(await first).toEqual([{ id: 1, resourceValueIsk: 42 }]);
  expect(loadSiteSearchIndex()).toBe(first);
  expect(read).toHaveBeenCalledTimes(2);
});
