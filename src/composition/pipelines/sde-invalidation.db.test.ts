import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SDE_CACHE_TAG, SDE_GENERATION, SDE_INVALIDATED_GENERATION, SDE_INVALIDATED_STATUS_REVISION, SDE_STATUS, SDE_VERSION_CACHE_TAG,
} from '@/data/eve-data/constants';
import { getSdeMetaValue, setSdeMetaValue } from '@/data/eve-data/meta';
import { recordSdeStatus } from '@/data/eve-data/sde-state';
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

const setStatus = (status: string) => harness.db.transaction(tx => recordSdeStatus(tx, { [SDE_STATUS]: status }));

describe.skipIf(!harness.reachable)('committed SDE invalidation', () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    await setSdeMetaValue(harness.db, SDE_GENERATION, '1');
  });

  it('replays an interruption before response close, then acknowledges only once', async () => {
    const { db } = harness;
    await drainSdeInvalidation(db);
    expect(await getSdeMetaValue(db, SDE_GENERATION)).toBe('1');
    await drainSdeInvalidation(db);
    await cache.after.mock.calls[1]![0]();
    expect(await getSdeMetaValue(db, SDE_INVALIDATED_GENERATION)).toBe('1');
    await drainSdeInvalidation(db);
    expect(cache.revalidate).toHaveBeenCalledTimes(3);
    expect(cache.revalidate).toHaveBeenCalledWith(SDE_CACHE_TAG, { expire: 0 });
  });

  it('cannot acknowledge a rollback that overtook the original response', async () => {
    const { db } = harness;
    await drainSdeInvalidation(db);
    await setSdeMetaValue(db, SDE_GENERATION, '2');
    await cache.after.mock.calls[0]![0]();
    expect(await getSdeMetaValue(db, SDE_INVALIDATED_GENERATION)).toBeNull();
    await drainSdeInvalidation(db);
    await cache.after.mock.calls[1]![0]();
    await cache.after.mock.calls[0]![0]();
    expect(await getSdeMetaValue(db, SDE_INVALIDATED_GENERATION)).toBe('2');
  });

  it('expires again before acknowledging, since a handler that throws drops its queued expiry', async () => {
    const { db } = harness;
    await drainSdeInvalidation(db);
    cache.revalidate.mockClear();
    await cache.after.mock.calls[0]![0]();
    expect(cache.revalidate).toHaveBeenCalledExactlyOnceWith(SDE_CACHE_TAG, { expire: 0 });
    expect(await getSdeMetaValue(db, SDE_INVALIDATED_GENERATION)).toBe('1');
  });

  it('expires only the version read when a status changed alone, and nothing while what it shows stays the same', async () => {
    const { db } = harness;
    const drain = async () => {
      cache.revalidate.mockClear();
      cache.after.mockClear();
      const pending = await drainSdeInvalidation(db);
      await cache.after.mock.calls[0]?.[0]();
      return pending ? cache.revalidate.mock.calls : null;
    };
    const versionOnly = [[SDE_VERSION_CACHE_TAG, { expire: 0 }], [SDE_VERSION_CACHE_TAG, { expire: 0 }]];
    await setStatus('current');
    // New data takes the version read with it, so no second expiry follows.
    expect(await drain()).toEqual([[SDE_CACHE_TAG, { expire: 0 }], [SDE_CACHE_TAG, { expire: 0 }]]);
    expect(await drain()).toBeNull();

    await setStatus('failed');
    expect(await drain()).toEqual(versionOnly);
    // Pending and held read as behind too.
    await setStatus('pending');
    expect(await drain()).toBeNull();

    // A command-line check acknowledged the installed content. The next scheduled check is up to date but still drains.
    await setStatus('current');
    expect(await drain()).toEqual(versionOnly);
    expect(await drain()).toBeNull();
  });

  it('leaves a status that changed again before the response closed pending', async () => {
    const { db } = harness;
    await setStatus('failed');
    await drainSdeInvalidation(db);
    await setStatus('current');
    await cache.after.mock.calls[0]![0]();
    cache.revalidate.mockClear();
    expect(await drainSdeInvalidation(db)).toBe(true);
    expect(cache.revalidate).toHaveBeenCalledExactlyOnceWith(SDE_VERSION_CACHE_TAG, { expire: 0 });
  });

  it('expires again when a status changed and changed back while its acknowledgement was lost', async () => {
    const { db } = harness;
    await setStatus('current');
    await drainSdeInvalidation(db);
    await cache.after.mock.calls[0]![0]();

    // The failed import's response expires the tag, but is interrupted before after() records it.
    await setStatus('failed');
    expect(await drainSdeInvalidation(db)).toBe(true);
    // A reader can cache "behind" here, so restoring "current" still has something to expire.
    await setStatus('current');
    cache.revalidate.mockClear();
    expect(await drainSdeInvalidation(db)).toBe(true);
    expect(cache.revalidate).toHaveBeenCalledExactlyOnceWith(SDE_VERSION_CACHE_TAG, { expire: 0 });

    await cache.after.mock.calls[2]![0]();
    expect(await getSdeMetaValue(db, SDE_INVALIDATED_STATUS_REVISION)).toBe('3');
    // The interrupted response's acknowledgement turns up late and changes nothing.
    await cache.after.mock.calls[1]![0]();
    expect(await getSdeMetaValue(db, SDE_INVALIDATED_STATUS_REVISION)).toBe('3');
    expect(await drainSdeInvalidation(db)).toBe(false);
  });

  it('leaves the generation retryable if expiry fails', async () => {
    cache.revalidate.mockImplementationOnce(() => { throw new Error('expiry failed'); });
    await expect(drainSdeInvalidation(harness.db)).rejects.toThrow('expiry failed');
    expect(cache.after).not.toHaveBeenCalled();
    expect(await getSdeMetaValue(harness.db, SDE_GENERATION)).toBe('1');
  });
});
