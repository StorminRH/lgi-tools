import { expect, test, vi } from 'vitest';
import { facilitySystems } from './facility-systems';

const facts = vi.hoisted(() => vi.fn());
vi.mock('@/data/eve-data/character-facts', () => ({ getSystemFacts: facts }));

test('loads only pinned systems and keeps account responses limited to public labels and security', async () => {
  expect(await facilitySystems([{ systemId: null }, { systemId: 2 ** 32 }])).toEqual(new Map());
  expect(facts).not.toHaveBeenCalled();
  facts.mockResolvedValue(new Map([[42, { name: 'Jita', security: 0.9, secClass: 'high' }]]));
  const result = await facilitySystems([{ systemId: 42 }, { systemId: null }, { systemId: 100 }]);
  expect(facts).toHaveBeenCalledExactlyOnceWith([42, 100]);
  expect(result).toEqual(new Map([[42, { id: 42, name: 'Jita', security: 0.9 }]]));
});
