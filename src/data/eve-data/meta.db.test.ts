import { expect, test, vi } from 'vitest';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import {
  SDE_CACHE_TAG,
  SDE_META_KEY_LATEST_PUBLISHED,
  SDE_META_KEY_VERSION,
  SDE_VERSION_CACHE_TAG,
} from './constants';

const cache = vi.hoisted(() => ({ cacheTag: vi.fn() }));
vi.mock('next/cache', () => ({ cacheLife: vi.fn(), cacheTag: cache.cacheTag }));

const { getCachedSdeVersion, getSdeMetaValue, setSdeMetaValue } = await import('./meta');

const harness = await createDbTestHarness({
  schema: 'test_eve_data_meta',
  tables: ['eve_data_meta'],
  steerDbProxy: true,
  resetBetweenTests: 'truncate',
});

test.skipIf(!harness.reachable)('reads the loaded and the published SDE builds as the cron and the ingest record them', async () => {
  // Nothing before the first ingest or cron check, under the tag the cron refreshes.
  await expect(getCachedSdeVersion()).resolves.toEqual({
    version: null,
    ingestedAt: null,
    latestPublished: null,
  });
  expect(cache.cacheTag).toHaveBeenCalledWith(SDE_CACHE_TAG, SDE_VERSION_CACHE_TAG);

  // The cron can see a published build before any load finishes.
  await setSdeMetaValue(harness.db, SDE_META_KEY_LATEST_PUBLISHED, '3001300');
  await expect(getCachedSdeVersion()).resolves.toEqual({
    version: null,
    ingestedAt: null,
    latestPublished: '3001300',
  });

  // A load records its build and when it landed; a later cron write replaces the published one.
  await setSdeMetaValue(harness.db, SDE_META_KEY_VERSION, '3001234');
  await setSdeMetaValue(harness.db, SDE_META_KEY_LATEST_PUBLISHED, '3001400');
  const read = await getCachedSdeVersion();
  expect(read).toMatchObject({ version: '3001234', latestPublished: '3001400' });
  expect(read.ingestedAt).toBeInstanceOf(Date);
  expect(await getSdeMetaValue(harness.db, SDE_META_KEY_LATEST_PUBLISHED)).toBe('3001400');
});
