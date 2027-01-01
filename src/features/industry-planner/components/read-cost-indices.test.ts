import { expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({ apiFetch: vi.fn() }));
vi.mock('@/transport/api-client', () => ({ apiFetch: h.apiFetch }));

import { createPlannerIndexReader, readCostIndices } from './read-cost-indices';

test('the build job and its component jobs in the same system share one request', async () => {
  const jita = { systemId: 30000142, manufacturing: 0.04, reaction: null };
  h.apiFetch.mockResolvedValue({ ok: true, data: { systems: [jita] } });
  const { signal } = new AbortController();
  const [build, components] = await Promise.all([readCostIndices([30000142], signal), readCostIndices([30000142], signal)]);
  expect(h.apiFetch).toHaveBeenCalledTimes(1);
  expect(build!.get(30000142)).toEqual(jita);
  expect(components!.get(30000142)).toEqual(jita);
});

test('one planner combines partly overlapping sets and expires cached indices after a minute', async () => {
  const read = createPlannerIndexReader();
  const systems = [10, 20].map(systemId => ({ systemId, manufacturing: 0.04, reaction: null }));
  h.apiFetch.mockReset().mockResolvedValue({ ok: true, data: { systems } });
  const controller = new AbortController();
  const { signal } = new AbortController();
  vi.useFakeTimers();
  try {
    const build = read([20], controller.signal);
    const components = read([10, 20], signal);
    controller.abort();
    expect((await components)?.get(20)).toEqual(systems[1]);
    await build;
    expect(h.apiFetch).toHaveBeenCalledExactlyOnceWith(expect.anything(), expect.objectContaining({
      body: { systemIds: [10, 20] },
    }));
    expect((await read([10], signal))?.get(10)).toEqual(systems[0]);
    expect(h.apiFetch).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(60_000);
    await read([20], signal);
    expect(h.apiFetch).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});
