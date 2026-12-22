import { expect, test, vi } from 'vitest';
import { __resetEsiGateForTests, __setScoreboardForTests, esiFetch, esiUrl } from '@/platform/esi';
import { createMemoryScoreboard } from '@/platform/esi/scoreboard/memory';
import type { EsiReport } from '@/platform/esi/scoreboard';

const h = vi.hoisted(() => ({
  recordCapabilityOutcome: vi.fn(),
  after: vi.fn(),
}));

vi.mock('@/data/telemetry/capability', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/data/telemetry/capability')>()),
  recordCapabilityOutcome: (...args: unknown[]) => h.recordCapabilityOutcome(...args),
}));

vi.mock('next/server', async importOriginal => ({
  ...(await importOriginal<typeof import('next/server')>()),
  after: h.after,
}));

import { capabilityRoute, runCapabilityRoute } from './capability-route';

function post(signal?: AbortSignal): Request {
  return new Request('https://lgi.tools/api/example', {
    method: 'POST',
    ...(signal ? { signal } : {}),
  });
}

function recordedOutcomes(): unknown[] {
  return h.recordCapabilityOutcome.mock.calls.map(([, outcome]) => (outcome as { outcome: unknown }).outcome);
}

test('capabilityRoute records an outage the client waited for, but not one after it hung up', async () => {
  h.recordCapabilityOutcome.mockReset();
  const unavailable = () => Promise.resolve(new Response(null, { status: 503 }));
  const route = capabilityRoute('planner.read-cost-indices', unavailable);

  expect((await route(post())).status).toBe(503);
  expect(h.recordCapabilityOutcome).toHaveBeenCalledExactlyOnceWith(
    'planner.read-cost-indices',
    expect.objectContaining({ outcome: 'dependency_unavailable', retry: null }),
  );

  const controller = new AbortController();
  controller.abort();
  expect((await route(post(controller.signal))).status).toBe(503);
  expect(recordedOutcomes()).toEqual(['dependency_unavailable']);

  const answered = capabilityRoute('planner.read-cost-indices', () =>
    Promise.resolve(Response.json({ indices: [] })),
  );
  expect((await answered(post(controller.signal))).status).toBe(200);
  expect(recordedOutcomes()).toEqual(['dependency_unavailable', 'succeeded']);
});

test('runCapabilityRoute rethrows a failure after an abort without recording it', async () => {
  h.recordCapabilityOutcome.mockReset();
  const error = new Error('search failed');
  const failing = () => Promise.reject(error);

  await expect(runCapabilityRoute('maps.search-characters', failing)).rejects.toBe(error);
  expect(recordedOutcomes()).toEqual(['unexpected']);

  const controller = new AbortController();
  controller.abort();
  await expect(runCapabilityRoute('maps.search-characters', failing, controller.signal)).rejects.toBe(error);
  expect(recordedOutcomes()).toEqual(['unexpected']);
});

test('concurrent routes defer only their own successful ESI reports without startup registration', async () => {
  const reportMany = vi.fn(async (_reports: readonly EsiReport[]) => {});
  __setScoreboardForTests(Object.assign(createMemoryScoreboard(), { reportMany }));
  const tasks: (() => Promise<void>)[] = [];
  h.after.mockImplementation((task: () => Promise<void>) => tasks.push(task));
  vi.stubGlobal('fetch', async () => new Response(null, { status: 304 }));
  const run = (id: number) => runCapabilityRoute('market.refresh-market-prices', async () => {
    const url = esiUrl('/markets/10000002/orders/?type_id=' + id);
    await esiFetch(url);
    await esiFetch(url);
    return Response.json({});
  });
  try {
    await Promise.all([run(34), run(35)]);
    expect(reportMany).not.toHaveBeenCalled();
    expect(tasks).toHaveLength(2);
    await tasks[1]!();
    await tasks[0]!();
    const batches = reportMany.mock.calls.map(([rows]) => rows.map(row => row.url.split('=').at(-1)));
    expect(batches).toEqual(expect.arrayContaining([['34', '34'], ['35', '35']]));

    h.after.mockImplementation(() => { throw new Error('outside request'); });
    await run(36);
    expect(reportMany).toHaveBeenCalledTimes(4);
  } finally {
    vi.unstubAllGlobals();
    h.after.mockReset();
    __resetEsiGateForTests();
  }
});
