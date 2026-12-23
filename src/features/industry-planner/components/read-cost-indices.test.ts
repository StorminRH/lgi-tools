import { expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('@/transport/api-client', () => ({ apiFetch: h.apiFetch }));

import { readCostIndices } from './read-cost-indices';

test('the build job and its component jobs in the same system share one request', async () => {
  const jita = { systemId: 30000142, manufacturing: 0.04, reaction: null };
  h.apiFetch.mockResolvedValue({ ok: true, data: { systems: [jita] } });
  const { signal } = new AbortController();
  const [build, components] = await Promise.all([readCostIndices([30000142], signal), readCostIndices([30000142], signal)]);
  expect(h.apiFetch).toHaveBeenCalledTimes(1);
  expect(build!.get(30000142)).toEqual(jita);
  expect(components!.get(30000142)).toEqual(jita);
});
