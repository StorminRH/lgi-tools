import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';

vi.mock('./account-lifecycle/tracking-merge-retry', () => ({ reconcileTrackingMerges: vi.fn().mockResolvedValue({ succeeded: 0, failed: 0, deferred: 0 }) }));

const mocks = vi.hoisted(() => ({
  readPendingMapAccessChanges: vi.fn(),
  acknowledgeMapAccessChanges: vi.fn(),
  projectMapAccess: vi.fn(),
  refreshAffiliationsWithOutcome: vi.fn(),
  enqueueAffectedMapAccessChanges: vi.fn(),
}));
vi.mock('@/data/maps/queries', () => ({ enqueueAffectedMapAccessChanges: mocks.enqueueAffectedMapAccessChanges }));
vi.mock('@/platform/auth/affiliation-store', () => ({
  MAX_PENDING_BATCH: 100,
  readPendingMapAccessChanges: mocks.readPendingMapAccessChanges,
  acknowledgeMapAccessChanges: mocks.acknowledgeMapAccessChanges,
}));
vi.mock('@/platform/auth/affiliation', () => ({ refreshAffiliationsWithOutcome: mocks.refreshAffiliationsWithOutcome }));
vi.mock('./map-access-projection', async (importOriginal) => ({
  ...await importOriginal<typeof import('./map-access-projection')>(),
  projectMapAccess: mocks.projectMapAccess,
}));

import { ProjectionUnavailableError } from './map-access-projection';
import {
  deliverCapturedMapAccessChanges,
  reconcileAffiliationAccess,
  refreshAffiliationsAndReconcile,
} from './map-affiliation-access';

const pending = [{ mapId: 'first-map', version: 'first' }, { mapId: 'second-map', version: 'second' }];
beforeEach(() => {
  vi.resetAllMocks();
  mocks.readPendingMapAccessChanges.mockResolvedValue(pending);
  mocks.projectMapAccess.mockResolvedValue({ outcome: 'applied' });
  mocks.enqueueAffectedMapAccessChanges.mockResolvedValue([]);
  silenceConsolePrefixes('error', ['[map-affiliation-access] projection retained for retry']);
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

it('does one pending read and no other work on an empty queue', async () => {
  mocks.readPendingMapAccessChanges.mockResolvedValue([]);
  expect(await reconcileAffiliationAccess()).toEqual({ processed: 0, failed: 0 });
  expect(mocks.projectMapAccess).not.toHaveBeenCalled();
  expect(mocks.acknowledgeMapAccessChanges).not.toHaveBeenCalled();
});

it('delivers captured generations without a queue read when they fit one batch', async () => {
  const captured = Array.from({ length: 100 }, (_, i) => ({ mapId: `map-${i}`, version: `v-${i}` }));
  expect(await deliverCapturedMapAccessChanges(captured)).toEqual({ processed: 100, failed: 0 });
  expect(mocks.readPendingMapAccessChanges).not.toHaveBeenCalled();
  expect(mocks.acknowledgeMapAccessChanges).toHaveBeenCalledWith(captured, []);
});

it('drains the queue after delivering the first batch of an overflowing capture', async () => {
  const captured = Array.from({ length: 101 }, (_, i) => ({ mapId: `map-${i}`, version: `v-${i}` }));
  mocks.readPendingMapAccessChanges.mockResolvedValue([captured[100]]);
  expect(await deliverCapturedMapAccessChanges(captured)).toEqual({ processed: 101, failed: 0 });
  expect(mocks.projectMapAccess).toHaveBeenCalledWith('map-100', { timeoutMs: 4_000 });
  expect(mocks.acknowledgeMapAccessChanges).toHaveBeenNthCalledWith(1, captured.slice(0, 100), []);
  expect(mocks.acknowledgeMapAccessChanges).toHaveBeenNthCalledWith(2, [captured[100]], []);
});

it('projects each pending map once and acknowledges captured generations after delivery', async () => {
  expect(await reconcileAffiliationAccess()).toEqual({ processed: 2, failed: 0 });
  expect(mocks.projectMapAccess).toHaveBeenCalledTimes(2);
  expect(mocks.projectMapAccess).toHaveBeenCalledWith('first-map', { timeoutMs: 4_000 });
  expect(mocks.acknowledgeMapAccessChanges).toHaveBeenCalledWith(pending, []);
  expect(mocks.projectMapAccess.mock.invocationCallOrder[1]).toBeLessThan(
    mocks.acknowledgeMapAccessChanges.mock.invocationCallOrder[0]!,
  );
});

it.each(['throw', 'stale'])('retains failed work (%s) while completing independent maps', async (failure) => {
  mocks.projectMapAccess.mockImplementation(async (mapId: string) => {
    if (mapId === 'first-map') {
      if (failure === 'throw') throw new Error('Convex unavailable');
      throw new ProjectionUnavailableError('Map access projection unavailable: a newer projection already won');
    }
    return { outcome: 'applied' };
  });
  expect(await reconcileAffiliationAccess()).toEqual({ processed: 1, failed: 1 });
  expect(mocks.acknowledgeMapAccessChanges).toHaveBeenCalledWith([pending[1]], [pending[0]]);
});

it('bounds concurrent attempts, stops within the run budget, and saves completed progress', async () => {
  vi.useFakeTimers();
  const batch = Array.from({ length: 24 }, (_, i) => ({ mapId: `map-${i}`, version: `v-${i}` }));
  mocks.readPendingMapAccessChanges.mockResolvedValue(batch);
  let active = 0;
  let peak = 0;
  mocks.projectMapAccess.mockImplementation(async (_mapId: string, { timeoutMs }: { timeoutMs: number }) => {
    active++;
    peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, timeoutMs));
    active--;
    return { outcome: 'applied' };
  });
  const run = reconcileAffiliationAccess();
  await vi.advanceTimersByTimeAsync(20_000);
  expect(await run).toEqual({ processed: 20, failed: 4 });
  expect(peak).toBe(4);
  expect(mocks.acknowledgeMapAccessChanges).toHaveBeenCalledWith(batch.slice(0, 20), batch.slice(20));
  expect(mocks.projectMapAccess.mock.calls.at(-1)?.[1]).toEqual({ timeoutMs: 3_000 });
});

it('skips the drain when a sign-in affects no map and delivers a corporation change', async () => {
  mocks.refreshAffiliationsWithOutcome.mockResolvedValueOnce({ accessChanged: false });
  await refreshAffiliationsAndReconcile([1]);
  // The character who just signed in waits on this read: the gate's interactive floor.
  expect(mocks.refreshAffiliationsWithOutcome).toHaveBeenCalledWith([1], { interactive: true });
  expect(mocks.readPendingMapAccessChanges).not.toHaveBeenCalled();
  mocks.refreshAffiliationsWithOutcome.mockResolvedValueOnce({ accessChanged: true });
  await refreshAffiliationsAndReconcile([1]);
  expect(mocks.readPendingMapAccessChanges).toHaveBeenCalledOnce();
});

it('restores a reconnected character\'s maps at sign-in when its corporation is unchanged', async () => {
  mocks.refreshAffiliationsWithOutcome.mockResolvedValue({ accessChanged: false });
  mocks.enqueueAffectedMapAccessChanges.mockResolvedValue([pending[0]]);
  mocks.readPendingMapAccessChanges.mockResolvedValue([pending[0]]);
  await refreshAffiliationsAndReconcile([1]);
  expect(mocks.enqueueAffectedMapAccessChanges).toHaveBeenCalledExactlyOnceWith(1);
  expect(mocks.enqueueAffectedMapAccessChanges).toHaveBeenCalledBefore(mocks.readPendingMapAccessChanges);
  expect(mocks.projectMapAccess).toHaveBeenCalledExactlyOnceWith('first-map', { timeoutMs: 4_000 });
  expect(mocks.acknowledgeMapAccessChanges).toHaveBeenCalledWith([pending[0]], []);
});

it("still delivers a corporation change when queueing the signed-in character's maps fails", async () => {
  mocks.refreshAffiliationsWithOutcome.mockResolvedValue({ accessChanged: true });
  mocks.enqueueAffectedMapAccessChanges.mockRejectedValue(new Error('database unavailable'));
  await expect(refreshAffiliationsAndReconcile([1])).rejects.toThrow('database unavailable');
  expect(mocks.projectMapAccess).toHaveBeenCalledTimes(2);
  expect(mocks.acknowledgeMapAccessChanges).toHaveBeenCalledWith(pending, []);
});

/** A module instance with no recent visit drain, since the coalescing window is per instance. */
async function freshInstance() {
  vi.resetModules();
  return import('./map-affiliation-access');
}

it('shares one visit drain until the interval passes, then drains again', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const { reconcileAffiliationAccessOnVisit } = await freshInstance();

  const [first, second] = await Promise.all([
    reconcileAffiliationAccessOnVisit(),
    reconcileAffiliationAccessOnVisit(),
  ]);
  expect(first).toEqual({ processed: 2, failed: 0 });
  expect(second).toBe(first);
  expect(mocks.readPendingMapAccessChanges).toHaveBeenCalledOnce();
  expect(mocks.projectMapAccess).toHaveBeenCalledTimes(2);

  vi.advanceTimersByTime(14_999);
  expect(await reconcileAffiliationAccessOnVisit()).toBe(first);
  expect(mocks.readPendingMapAccessChanges).toHaveBeenCalledOnce();

  vi.advanceTimersByTime(1);
  expect(await reconcileAffiliationAccessOnVisit()).toEqual({ processed: 2, failed: 0 });
  expect(mocks.readPendingMapAccessChanges).toHaveBeenCalledTimes(2);
  expect(mocks.projectMapAccess).toHaveBeenCalledTimes(4);
});

it('lets the next visit retry at once after a visit drain fails, and keeps a newer drain when an older one fails late', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const { reconcileAffiliationAccessOnVisit } = await freshInstance();

  mocks.readPendingMapAccessChanges.mockRejectedValueOnce(new Error('database unavailable'));
  await expect(reconcileAffiliationAccessOnVisit()).rejects.toThrow('database unavailable');
  expect(await reconcileAffiliationAccessOnVisit()).toEqual({ processed: 2, failed: 0 });
  expect(mocks.readPendingMapAccessChanges).toHaveBeenCalledTimes(2);

  vi.advanceTimersByTime(15_000);
  let failOldRead!: (error: Error) => void;
  mocks.readPendingMapAccessChanges.mockReturnValueOnce(new Promise((_, reject) => { failOldRead = reject; }));
  const older = reconcileAffiliationAccessOnVisit();
  vi.advanceTimersByTime(15_000);
  const newer = reconcileAffiliationAccessOnVisit();
  await expect(newer).resolves.toEqual({ processed: 2, failed: 0 });
  failOldRead(new Error('database unavailable'));
  await expect(older).rejects.toThrow('database unavailable');

  expect(await reconcileAffiliationAccessOnVisit()).toEqual({ processed: 2, failed: 0 });
  expect(mocks.readPendingMapAccessChanges).toHaveBeenCalledTimes(4);
});

it('never coalesces the post-enqueue drain, even while a visit drain is running', async () => {
  const { reconcileAffiliationAccess: drainNow, reconcileAffiliationAccessOnVisit } = await freshInstance();
  await Promise.all([reconcileAffiliationAccessOnVisit(), drainNow(), drainNow()]);
  expect(mocks.readPendingMapAccessChanges).toHaveBeenCalledTimes(3);
  expect(mocks.acknowledgeMapAccessChanges).toHaveBeenCalledTimes(3);
});
