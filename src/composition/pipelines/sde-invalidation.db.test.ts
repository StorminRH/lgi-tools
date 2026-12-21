import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SDE_CACHE_TAG, SDE_PENDING_INVALIDATION } from '@/data/eve-data/constants';
import { getSdeMetaValue, setSdeMetaValue } from '@/data/eve-data/meta';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { drainSdeInvalidation } from './sde-invalidation';

const cache = vi.hoisted(() => ({
  revalidate: vi.fn(),
  after: vi.fn<(task: () => Promise<void>) => void>(),
}));
vi.mock('next/cache', () => ({ revalidateTag: cache.revalidate }));
vi.mock('next/server', () => ({ after: cache.after }));

const harness = await createDbTestHarness({
  schema: 'test_sde_invalidation',
  tables: ['eve_data_meta'],
  resetBetweenTests: 'delete',
});

describe.skipIf(!harness.reachable)('committed SDE invalidation', () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    await setSdeMetaValue(harness.db, SDE_PENDING_INVALIDATION, 'publication');
  });

  it('replays an interruption before response close, then acknowledges only once', async () => {
    const { db } = harness;
    await drainSdeInvalidation(db);
    expect(await getSdeMetaValue(db, SDE_PENDING_INVALIDATION)).toBe('publication');
    await drainSdeInvalidation(db);
    await cache.after.mock.calls[1]![0]();
    expect(await getSdeMetaValue(db, SDE_PENDING_INVALIDATION)).toBeNull();
    await drainSdeInvalidation(db);
    expect(cache.revalidate).toHaveBeenCalledTimes(2);
    expect(cache.revalidate).toHaveBeenCalledWith(SDE_CACHE_TAG, { expire: 0 });
  });

  it('cannot acknowledge a rollback that overtook the original response', async () => {
    const { db } = harness;
    await drainSdeInvalidation(db);
    await setSdeMetaValue(db, SDE_PENDING_INVALIDATION, 'rollback');
    await cache.after.mock.calls[0]![0]();
    expect(await getSdeMetaValue(db, SDE_PENDING_INVALIDATION)).toBe('rollback');
  });

  it('leaves the token retryable if expiry fails', async () => {
    cache.revalidate.mockImplementationOnce(() => { throw new Error('expiry failed'); });
    await expect(drainSdeInvalidation(harness.db)).rejects.toThrow('expiry failed');
    expect(cache.after).not.toHaveBeenCalled();
    expect(await getSdeMetaValue(harness.db, SDE_PENDING_INVALIDATION)).toBe('publication');
  });
});
