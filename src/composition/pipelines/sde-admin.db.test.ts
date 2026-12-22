import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSdeOperations, readSdeAttempt } from '@/data/eve-data/sde-operations';
import { PLANNER_FORMAT } from '@/data/eve-data/planner-assets';
import { sdeUniverseAssets } from '@/data/eve-data/schema';
import { recordSdeState } from '@/data/eve-data/sde-state';
import { configureSdePublication } from '@/db/sde-session';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { ADVISORY_LOCKS, withAdvisoryLock } from '@/db/advisory-lock';
import { runAdminSde } from './sde-admin';

const mocks = vi.hoisted(() => ({ refreshSde: vi.fn(), rollbackSde: vi.fn(), drainSdeInvalidation: vi.fn() }));
vi.mock('./sde-refresh', () => mocks);
vi.mock('./sde-invalidation', () => mocks);
vi.mock('./sde-publication', () => ({ ensurePlannerAssets: async () => false, ensureStationNames: async () => false }));

const harness = await createDbTestHarness({
  schema: 'test_sde_admin',
  tables: ['eve_data_meta', 'sde_universe_assets'],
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

  it('reports only the live holder and admits the next run after an abrupt disconnect', async () => {
    const key = ADVISORY_LOCKS.sdeIngest;
    await harness.withIsolatedSession(async client => {
      // No finally/unlock on this session, as when the process is killed.
      const [row] = await client`SELECT pg_advisory_lock(${key}), pg_backend_pid() AS pid`;
      const busy = await withAdvisoryLock(harness.sql, key, async () => 'unexpected');
      const { holder } = await getSdeOperations();
      expect(holder).toEqual({
        pid: row!.pid, backend_start: expect.any(String), state: 'idle', state_change: expect.any(String),
      });
      expect(busy).toEqual({ busy: true, holder });
    });
    await vi.waitFor(async () => expect((await getSdeOperations()).holder).toBeNull());
    const next = await withAdvisoryLock(harness.sql, key, async session => {
      const [row] = await session`
        SELECT current_setting('idle_in_transaction_session_timeout') AS idle,
          current_setting('idle_session_timeout') AS session,
          current_setting('statement_timeout') AS statement, current_setting('tcp_keepalives_idle') AS tcp
      `;
      return row;
    });
    expect(next).toEqual({ busy: false, result: { idle: '1min', session: '330s', statement: '315s', tcp: '30' } });
  });

  it('restores session settings after failed work before reusing the connection', async () => {
    await harness.withIsolatedSession(async client => {
      await client`SET statement_timeout = '17s'`;
      await expect(withAdvisoryLock(client, ADVISORY_LOCKS.sdeIngest, async () => {
        throw new Error('failed import');
      })).rejects.toThrow('failed import');
      expect(await client`SHOW statement_timeout`).toMatchObject([{ statement_timeout: '17s' }]);
    });
  });

  it('terminates an idle publication transaction and rolls back its writes', async () => {
    // A single explicit transaction models a stalled worker. A transaction
    // callback would try to send COMMIT after the server closed its socket.
    await harness.withIsolatedSession(async (client, tx) => {
      await client`BEGIN`;
      await configureSdePublication(tx);
      const [row] = await client`
        SELECT pg_backend_pid() AS pid, current_setting('idle_in_transaction_session_timeout') AS idle
      `;
      expect(row?.idle).toBe('1min');
      await recordSdeState(tx, { sde_generation: '999' });
      await client`SET LOCAL idle_in_transaction_session_timeout = '100ms'`;
      await vi.waitFor(async () => {
        expect(await harness.sql`SELECT pid FROM pg_stat_activity WHERE pid = ${row!.pid}`).toHaveLength(0);
      });
      expect((await getSdeOperations()).generation).toBe('8');
    });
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

  it('never automatically retries an unsuccessful rollback or loses the release check before it', async () => {
    mocks.refreshSde.mockResolvedValueOnce({ status: 'up-to-date', storedVersion: '3857798' });
    expect(await runAdminSde(retry)).toBe('up-to-date');
    mocks.drainSdeInvalidation.mockClear();
    mocks.rollbackSde.mockRejectedValue(new Error('Invalid SDE candidate'));
    expect(await runAdminSde(rollback)).toBe('failed');
    expect(await runAdminSde(rollback)).toBe('failed');
    expect((await readSdeAttempt(harness.db))?.lastCheck).toEqual({
      startedAt: '2026-12-20T12:03:00.000Z', result: 'complete',
    });
    expect(await getSdeOperations()).toMatchObject({
      retryState: 'Complete', stage: 'restore', reason: 'Unexpected SDE failure',
    });
    expect(mocks.drainSdeInvalidation).not.toHaveBeenCalled();
  });

  it('reports planner pages as pending until the installed trees have a complete current set', async () => {
    const { db } = harness;
    const pending = async () => (await getSdeOperations()).plannerPending;
    expect(await pending()).toBe(true);
    await recordSdeState(db, { tree_resolver_hash: 'tree' });
    await db.insert(sdeUniverseAssets).values({ name: 'planner:42', version: 'tree' + PLANNER_FORMAT, payload: {} });
    expect(await pending()).toBe(true);
    await db.insert(sdeUniverseAssets).values({ name: 'planner:search', version: 'tree' + PLANNER_FORMAT, payload: [] });
    expect(await pending()).toBe(false);
    await recordSdeState(db, { tree_resolver_hash: 'other' });
    expect(await pending()).toBe(true);
  });

  it('treats an unreadable record as missing, not a completed check', async () => {
    await recordSdeState(harness.db, { sde_refresh_attempt: '{' });
    expect(await getSdeOperations()).toMatchObject({ attempts: 0, retryState: 'Retry pending' });
  });
});
