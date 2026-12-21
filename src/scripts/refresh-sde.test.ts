import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runManualSde } from './refresh-sde';

const command = vi.hoisted(() => ({
  work: vi.fn<() => Promise<void>>(),
  refresh: vi.fn(),
  zip: vi.fn(),
  rollback: vi.fn(),
  lock: vi.fn(),
  db: {},
}));

vi.mock('./load-env', () => ({}));
vi.mock('@/db', () => ({ resolveLockConnectionUrl: () => 'local' }));
vi.mock('drizzle-orm/postgres-js', () => ({ drizzle: () => command.db }));
vi.mock('@/db/advisory-lock', () => ({
  ADVISORY_LOCKS: { sdeIngest: 42 }, withAdvisoryLock: command.lock,
}));
vi.mock('./script-runtime', () => ({
  createScriptClient: () => ({}),
  runScript: (main: () => Promise<void>) => command.work.mockImplementation(main),
}));
vi.mock('@/composition/pipelines/sde-refresh', () => ({ rollbackSde: command.rollback, installFromZip: command.zip, refreshSde: command.refresh }));
vi.mock('@/composition/pipelines/sde-pipeline', () => ({ summarizeMarketPricesRowCount: vi.fn() }));

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  command.lock.mockImplementation(async (_client, _key, work) => ({ busy: false, result: await work() }));
  command.refresh.mockResolvedValue({ status: 'up-to-date' });
});

afterEach(() => {
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

it.each([
  { args: [], policy: 'automatic', keepCache: false },
  { args: ['--force', '--keep-cache'], policy: 'force', keepCache: true },
])('runs the shared SDE decision for $args', async ({ args, ...options }) => {
  runManualSde(args);
  await command.work();
  expect(command.lock).toHaveBeenCalledExactlyOnceWith({}, 42, expect.any(Function));
  expect(command.refresh).toHaveBeenCalledExactlyOnceWith(command.db, options);
});

it('runs ZIP recovery separately under the same lock', async () => {
  command.zip.mockResolvedValueOnce({ status: 'reingested' });
  runManualSde(['--zip', '--keep-cache']);
  await command.work();
  expect(command.lock).toHaveBeenCalledOnce();
  expect(command.zip).toHaveBeenCalledExactlyOnceWith(command.db, true);
  expect(command.refresh).not.toHaveBeenCalled();
});

it('leaves the manifest and database alone when another ingestion owns the lock', async () => {
  command.lock.mockResolvedValueOnce({ busy: true });
  runManualSde(['--force']);
  await command.work();
  expect(command.refresh).not.toHaveBeenCalled();
});

it('fails manual refresh when CCP is unreachable', async () => {
  command.refresh.mockResolvedValueOnce({ status: 'remote-unreachable' });
  runManualSde([]);
  await expect(command.work()).rejects.toThrow('manifest unavailable');
});

it('rolls back under the ingest lock without checking CCP', async () => {
  runManualSde(['--rollback']);
  await command.work();
  expect(command.lock).toHaveBeenCalledOnce();
  expect(command.rollback).toHaveBeenCalledExactlyOnceWith(command.db);
  expect(command.refresh).not.toHaveBeenCalled();
});

it('rejects ambiguous rollback and import requests', async () => {
  runManualSde(['--rollback', '--force']);
  await expect(command.work()).rejects.toThrow('alone');
  expect(command.rollback).not.toHaveBeenCalled();
});
