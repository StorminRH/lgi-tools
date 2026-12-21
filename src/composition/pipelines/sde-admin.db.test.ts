import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSdeOperations, readSdeAttempt } from '@/data/eve-data/sde-operations';
import { recordSdeState } from '@/data/eve-data/sde-state';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { ADVISORY_LOCKS, withAdvisoryLock } from '@/db/advisory-lock';
import { runAdminSde } from './sde-admin';

const mocks = vi.hoisted(() => ({ refreshSde: vi.fn(), rollbackSde: vi.fn(), drainSdeInvalidation: vi.fn() }));
vi.mock('./sde-refresh', () => mocks);
vi.mock('./sde-invalidation', () => mocks);

const harness = await createDbTestHarness({
  schema: 'test_sde_admin',
  tables: ['eve_data_meta'],
  steerDbProxy: true,
  resetBetweenTests: 'delete',
});
const retry = { action: 'retry', generation: '8' } as const;
const rollback = { ...retry, action: 'rollback', previous: 'zip' } as const;

describe.skipIf(!harness.reachable)('SDE operator controls', () => {
  beforeEach(async () => {
    vi.resetAllMocks();
    vi.setSystemTime(new Date('2026-12-20T12:03:00Z'));
    await recordSdeState(harness.db, {
      sde_generation: '8', sde_invalidated_generation: '8', sde_previous_release: 'zip',
      sde_installed_release: '20261217T111834Z', sde_version: '3857798',
    });
  });

  afterEach(() => vi.useRealTimers());

  it('contends with the scheduled ingest and rejects changed form targets after release', async () => {
    const lock = await withAdvisoryLock(harness.sql, ADVISORY_LOCKS.sdeIngest, () => runAdminSde(rollback));
    expect(lock).toEqual({ busy: false, result: 'busy' });
    expect(await runAdminSde({ ...rollback, generation: '7' })).toBe('stale');
    expect(await runAdminSde({ ...rollback, previous: '3857798' })).toBe('stale');
    expect(await readSdeAttempt(harness.db)).toBeNull();
    expect(mocks.rollbackSde).not.toHaveBeenCalled();
  });

  it('respects a hold, records successful checks and preserves last success on a failed retry', async () => {
    await recordSdeState(harness.db, { sde_status: 'held', sde_blocked_fingerprint: 'blocked' });
    mocks.refreshSde.mockResolvedValueOnce({ status: 'held', storedVersion: '3857798' });
    expect(await runAdminSde(retry)).toBe('held');
    expect(mocks.refreshSde.mock.calls[0]?.[1].policy).toBeUndefined();
    const held = await getSdeOperations();
    expect(held).toMatchObject({
      trigger: 'retry', attempts: 1, retryState: 'Complete', stage: 'complete',
      held: true, blocked: 'blocked', releaseStatus: 'held', cachePending: false,
      installed: '20261217T111834Z', build: '3857798', previous: 'zip',
      lastSuccess: '2026-12-20T12:03:00.000Z',
    });
    mocks.refreshSde.mockRejectedValueOnce(Object.assign(new Error('sensitive'), { code: '40001' }));
    expect(await runAdminSde(retry)).toBe('failed');
    expect(await getSdeOperations()).toMatchObject({
      lastSuccess: held.lastSuccess, attempts: 2, retryState: 'Retry pending',
      reason: 'Temporary database or connection failure', nextOpportunity: '2026-12-20T12:15:00.000Z',
    });
  });

  it.each([true, false])('consumes a rollback once and reports cache failure separately (%s)', async fails => {
    mocks.rollbackSde.mockImplementationOnce(() => recordSdeState(harness.db, {
      sde_generation: '9', sde_status: 'held', sde_blocked_fingerprint: 'held-hash',
    }));
    if (fails) mocks.drainSdeInvalidation.mockRejectedValueOnce(new Error('interrupted'));
    expect(await runAdminSde(rollback)).toBe(fails ? 'expiry-pending' : 'rolled-back');
    expect(await runAdminSde(rollback)).toBe('stale');
    expect(mocks.rollbackSde).toHaveBeenCalledOnce();
    expect(mocks.refreshSde).not.toHaveBeenCalled();
    expect(await getSdeOperations()).toMatchObject({
      stage: fails ? 'cache' : 'complete', cachePending: true, trigger: 'rollback', held: true,
    });
  });

  it('never automatically retries an unsuccessful rollback', async () => {
    mocks.rollbackSde.mockRejectedValueOnce(new Error('Invalid SDE candidate'));
    expect(await runAdminSde(rollback)).toBe('failed');
    expect(await getSdeOperations()).toMatchObject({ retryState: 'Needs attention', stage: 'restore' });
    expect(mocks.drainSdeInvalidation).not.toHaveBeenCalled();
  });

  it('treats an unreadable record as missing, not a completed check', async () => {
    await recordSdeState(harness.db, { sde_refresh_attempt: '{' });
    expect(await getSdeOperations()).toMatchObject({ attempts: 0, retryState: 'Retry pending' });
  });
});
