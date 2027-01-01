import { afterEach, expect, test, vi } from 'vitest';
import { readCatalogue } from './catalogue-client';

afterEach(() => vi.unstubAllGlobals());

test('the shell digest saves the manifest read and old tabs can recover', async () => {
  const fallback = vi.fn(async () => ({ names: ['current'] }));
  const load = vi.fn(async (version: string) => ({ version, names: ['seeded'] }));
  expect(await readCatalogue('systems', load, fallback)).toEqual({ names: ['current'] });
  expect(load).not.toHaveBeenCalled();
  vi.stubGlobal('document', { querySelector: () => ({ content: 'digest' }) });
  expect(await readCatalogue('systems', load, fallback)).toMatchObject({ names: ['seeded'] });
  expect(load).toHaveBeenCalledWith('digest');
  expect(fallback).toHaveBeenCalledOnce();
  load.mockRejectedValueOnce(new Error('404'));
  expect(await readCatalogue('systems', load, fallback)).toEqual({ names: ['current'] });
  load.mockResolvedValueOnce({ version: 'wrong', names: [] });
  expect(await readCatalogue('systems', load, fallback)).toEqual({ names: ['current'] });
});
