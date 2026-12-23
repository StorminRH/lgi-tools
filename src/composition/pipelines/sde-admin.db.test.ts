import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getSdeOperations, readSdeAttempt, saveSdeAttempt } from '@/data/eve-data/sde-operations';
import { PLANNER_FORMAT } from '@/data/eve-data/planner-assets';
import { sdeUniverseAssets } from '@/data/eve-data/schema';
import { SdeSuperseded } from '@/data/eve-data/sde-failure';
import { recordSdeState } from '@/data/eve-data/sde-state';
import { busyIfLocked, configureSdePublication, lockSdeWrites, SdeLockBusy, withSdeWrite } from '@/db/sde-session';
import type { PostgresJsDb } from '@/lib/db-types';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { ADVISORY_LOCKS } from '@/db/lock-keys';
import { runAdminSde } from './sde-admin';

const mocks = vi.hoisted(() => ({ refreshSde: vi.fn(), rollbackSde: vi.fn(), drainSdeInvalidation: vi.fn() }));
// Test files share one database, and an advisory lock covers all of it.
vi.mock('@/db/lock-keys', () => ({ ADVISORY_LOCKS: { sdeIngest: 918_273_702 } }));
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

  it.each([
    ['is still going', '2026-12-20T12:00:00.000Z', 'busy'],
    ['died and has passed its time limit', '2026-12-20T11:57:59.000Z', 'rolled-back'],
  ])('answers a rollback by whether the run that started %s', async (_, startedAt, expected) => {
    await saveSdeAttempt(harness.db, {
      trigger: 'primary', stage: 'download', startedAt, lastSuccess: null, attempts: 1,
      result: 'running', reason: null, releaseStatus: null,
    });
    expect(await runAdminSde(rollback)).toBe(expected);
    expect(mocks.rollbackSde).toHaveBeenCalledTimes(expected === 'busy' ? 0 : 1);
    if (expected === 'busy') expect(await runAdminSde(retry)).toBe('busy');
    expect(mocks.refreshSde).not.toHaveBeenCalled();
  });

  it('rejects a form whose target has changed', async () => {
    expect(await runAdminSde({ ...rollback, generation: '7' })).toBe('stale');
    expect(await runAdminSde({ ...rollback, previous: '3857798' })).toBe('stale');
    expect(await runAdminSde({ ...retry, generation: '7' })).toBe('stale');
    expect(await readSdeAttempt(harness.db)).toBeNull();
    expect(mocks.rollbackSde).not.toHaveBeenCalled();
    expect(mocks.refreshSde).not.toHaveBeenCalled();
  });

  it('shows the live holder, makes the next writer wait for it and lets it in when the holder dies', async () => {
    const db = harness.db as PostgresJsDb;
    let written = false;
    let waiting: Promise<void> | undefined;
    await harness.withIsolatedSession(async client => {
      // No commit on this session, as when the process is killed.
      await client`BEGIN`;
      const [row] = await client`SELECT pg_advisory_xact_lock(${ADVISORY_LOCKS.sdeIngest}), pg_backend_pid() AS pid`;
      expect((await getSdeOperations()).holder).toEqual({
        pid: row!.pid, backend_start: expect.any(String), state: 'idle in transaction', state_change: expect.any(String),
      });
      waiting = withSdeWrite(db, async () => { written = true; });
      await vi.waitFor(async () => {
        expect(await harness.sql`SELECT FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`).not.toHaveLength(0);
      });
      expect(written).toBe(false);
    });
    await waiting;
    expect(written).toBe(true);
    await vi.waitFor(async () => expect((await getSdeOperations()).holder).toBeNull());
  });

  it('tells a lock another writer kept from every other failure', async () => {
    let waited: unknown;
    await harness.withIsolatedSession(async client => {
      await client`SELECT pg_advisory_lock(${ADVISORY_LOCKS.sdeIngest})`;
      waited = await (harness.db as PostgresJsDb).transaction(async tx => {
        await tx.execute(`SET LOCAL lock_timeout = '50ms'`);
        await lockSdeWrites(tx);
      }).catch((error: unknown) => error);
    });
    expect(waited).toBeInstanceOf(SdeLockBusy);
    expect(busyIfLocked(waited)).toBe('busy');
    const other = new Error('connection');
    expect(() => busyIfLocked(other)).toThrow(other);
  });

  it('bounds the wait for the lock and every statement under it, for that transaction alone', async () => {
    const read = `SELECT current_setting('lock_timeout') AS lock, current_setting('statement_timeout') AS statement,
      current_setting('idle_in_transaction_session_timeout') AS idle, current_setting('tcp_keepalives_idle') AS tcp`;
    await harness.withIsolatedSession(async (client, session) => {
      const [before] = await client.unsafe(read);
      const inside = await withSdeWrite(session as PostgresJsDb, async tx => (await tx.execute(read))[0]);
      expect(inside).toEqual({ lock: '1min', statement: '315s', idle: '1min', tcp: '30' });
      expect((await client.unsafe(read))[0]).toEqual(before);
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

  it('asks for a new confirmation when another writer gets in before the restore', async () => {
    mocks.rollbackSde.mockRejectedValueOnce(new SdeSuperseded());
    expect(await runAdminSde(rollback)).toBe('stale');
    expect(mocks.rollbackSde.mock.calls[0]?.[1]).toMatchObject({ confirmed: '8' });
    expect(await readSdeAttempt(harness.db)).toMatchObject({ result: 'blocked', trigger: 'rollback' });
    expect(mocks.drainSdeInvalidation).not.toHaveBeenCalled();
  });

  it('never automatically retries an unsuccessful rollback or loses the release check before it', async () => {
    mocks.refreshSde.mockResolvedValueOnce({ status: 'up-to-date', storedVersion: '3857798' });
    expect(await runAdminSde(retry)).toBe('up-to-date');
    mocks.drainSdeInvalidation.mockClear();
    mocks.rollbackSde.mockRejectedValue(new Error('Invalid SDE candidate'));
    expect(await runAdminSde(rollback)).toBe('failed');
    expect(await runAdminSde(rollback)).toBe('failed');
    expect((await readSdeAttempt(harness.db))?.lastCheck).toEqual({
      startedAt: '2026-12-20T12:03:00.000Z', result: 'complete', reason: null,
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
