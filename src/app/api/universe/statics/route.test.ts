import { expect, test, vi } from 'vitest';
import { GET } from './route';

vi.mock('next/server', () => ({ connection: async () => {} }));
vi.mock('@/composition/catalogue-assets', () => ({ atlasVersions: async () => ({ statics: 'new', universe: 'sde' }) }));

test('an open picker can check the current statics digest without another browser cache window', async () => {
  const response = await GET();
  expect(response.headers.get('Cache-Control')).toBe('no-store');
  expect(await response.json()).toEqual({ version: 'new' });
});
