import { expect, test, vi } from 'vitest';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { getEngagement } from './engagement';
import { usageLogs } from './schema';

vi.mock('next/cache', () => ({ cacheLife: vi.fn(), cacheTag: vi.fn() }));

const harness = await createDbTestHarness({
  schema: 'test_feature_engagement',
  tables: ['usage_logs'],
  steerDbProxy: true,
});

test.skipIf(!harness.reachable)('counts completed windows per action, excluding untagged and immature browsers', async () => {
  const day = (offset: number) => new Date(Date.UTC(2026, 0, 1 + offset));
  const event = (offset: number, visitor?: string, action = 'site_expanded') => ({
    action, timestamp: day(offset), metadata: { visitor_id: visitor },
  });
  const range = { from: day(0), to: day(31) };
  expect(await getEngagement(range)).toEqual([]);
  await harness.db.insert(usageLogs).values([
    event(-1, 'a'), event(0, 'a'), event(7, 'a'), event(7, 'a'), event(30, 'a'),
    event(1, 'b'), event(9, 'b'), event(30, 'c'), event(2), event(31, 'd'),
    event(7, 'b', 'page_view'),
  ]);
  expect(await getEngagement(range)).toMatchObject([
    { action: 'page_view', total: 1, browsers: 1, repeat: 0, eligible7: 1, returned7: 0 },
    { action: 'site_expanded', total: 8, browsers: 3, repeat: 2,
      eligible7: 2, returned7: 1, eligible30: 1, returned30: 1 },
  ]);
});

test.skipIf(!harness.reachable)('leaves out a window still open when the database answers, inside the rounded range end', async () => {
  const hour = 3_600_000;
  const now = Date.now();
  const event = (offset: number, visitor: string) => ({
    action: 'multibuy_copied', timestamp: new Date(now + offset), metadata: { visitor_id: visitor },
  });
  await harness.db.insert(usageLogs).values([
    event(-192 * hour - 30_000, 'closed'),
    event(-192 * hour + 30_000, 'open'),
  ]);
  const range = { from: new Date(now - 200 * hour), to: new Date(now + 60_000) };
  expect(await getEngagement(range)).toEqual([expect.objectContaining({
    action: 'multibuy_copied', browsers: 2, eligible7: 1, returned7: 0,
  })]);
});
