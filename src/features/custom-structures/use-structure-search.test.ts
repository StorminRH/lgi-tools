import { expect, test, vi } from 'vitest';

const rt = await vi.hoisted(async () => (await import('@/lib/__tests__/hook-runtime')).createHookRuntime());
const search = vi.hoisted(() => vi.fn());
vi.mock('react', () => rt.react);
vi.mock('./structure-search-client', () => ({ searchStructures: search }));

import { useStructureSearch } from './use-structure-search';

test('a pasted structure query starts immediately, hides unrelated hits and reuses recent matches', async () => {
  vi.useFakeTimers();
  const type = (query: string) => rt.render(useStructureSearch, query);
  const paste = (query: string) => rt.render(useStructureSearch, query, true);
  const hits = [{ structureId: 1, name: 'Perimeter - Fort', structureTypeId: 35826, systemId: 30000144 }];
  search.mockResolvedValueOnce(hits).mockResolvedValue([]);
  paste('Perimeter');
  await vi.advanceTimersByTimeAsync(0);
  expect(type('Perimeter ')).toEqual(hits);
  expect(type('Amarr')).toEqual([]);
  await vi.advanceTimersByTimeAsync(250);
  type('Perimeter');
  await vi.advanceTimersByTimeAsync(0);
  expect(type('Perimeter')).toEqual(hits);
  await vi.advanceTimersByTimeAsync(250);
  expect(search).toHaveBeenCalledTimes(2);
  type('Amarr');
  await vi.advanceTimersByTimeAsync(250);
  expect(search).toHaveBeenCalledTimes(3);
  rt.unmount();
  vi.useRealTimers();
});
