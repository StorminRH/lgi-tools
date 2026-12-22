import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runManualSde } from './refresh-sde';

const command = vi.hoisted(() => ({
  work: vi.fn<() => Promise<void>>(),
  refresh: vi.fn(),
  zip: vi.fn(),
  rollback: vi.fn(),
  lock: vi.fn(),
  released: vi.fn(),
  generations: vi.fn(),
  post: vi.fn(),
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
vi.mock('@/data/eve-data/sde-state', () => ({ readSdeGenerations: command.generations }));
vi.mock('@/lib/fetch-with-timeout', () => ({ fetchWithTimeout: command.post }));
vi.mock('@/lib/retry', () => ({ sleep: vi.fn() }));

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubEnv('SDE_DEPLOYMENT_URL', 'http://localhost:3000/');
  vi.stubEnv('CRON_SECRET', 'test-cron');
  vi.stubEnv('VERCEL_AUTOMATION_BYPASS_SECRET', 'test-bypass');
  command.lock.mockImplementation(async (_client, _key, work) => {
    const result = await work();
    command.released();
    return { busy: false, result };
  });
  command.generations.mockResolvedValue({ generation: '2', invalidated: '2' });
  command.post.mockResolvedValue(Response.json({ status: 'cache-only' }));
  command.rollback.mockResolvedValue({ status: 'rolled-back' });
  command.refresh.mockResolvedValue({ status: 'up-to-date' });
});

afterEach(() => {
  vi.unstubAllEnvs();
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
  expect(command.generations).not.toHaveBeenCalled();
  expect(command.post).not.toHaveBeenCalled();
});

it('runs ZIP recovery separately under the same lock', async () => {
  command.zip.mockResolvedValueOnce({ status: 'reingested' });
  runManualSde(['--zip', '--keep-cache']);
  await command.work();
  expect(command.lock).toHaveBeenCalledOnce();
  expect(command.zip).toHaveBeenCalledExactlyOnceWith(command.db, true);
  expect(command.refresh).not.toHaveBeenCalled();
  expect(command.post).toHaveBeenCalledOnce();
});

it('leaves the manifest and database alone when another ingestion owns the lock', async () => {
  command.lock.mockResolvedValueOnce({ busy: true });
  runManualSde(['--force']);
  await command.work();
  expect(command.refresh).not.toHaveBeenCalled();
  expect(command.post).not.toHaveBeenCalled();
});

it('fails manual refresh when CCP is unreachable', async () => {
  command.refresh.mockResolvedValueOnce({ status: 'remote-unreachable' });
  runManualSde([]);
  await expect(command.work()).rejects.toThrow('manifest unavailable');
});

it('rolls back under the ingest lock without checking CCP', async () => {
  command.generations
    .mockResolvedValueOnce({ generation: '2', invalidated: '1' })
    .mockResolvedValueOnce({ generation: '2', invalidated: '1' });
  runManualSde(['--rollback']);
  await command.work();
  expect(command.lock).toHaveBeenCalledOnce();
  expect(command.rollback).toHaveBeenCalledExactlyOnceWith(command.db);
  expect(command.refresh).not.toHaveBeenCalled();
  expect(command.generations).toHaveBeenCalledBefore(command.released);
  expect(command.released).toHaveBeenCalledBefore(command.post);
  expect(command.post).toHaveBeenCalledExactlyOnceWith('http://localhost:3000/api/cron/refresh-sde', {
    method: 'POST',
    redirect: 'error',
    headers: { Authorization: 'Bearer test-cron' },
  });
  expect(command.generations).toHaveBeenCalledTimes(3);
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Expired.'));
});

it('rejects ambiguous rollback and import requests', async () => {
  runManualSde(['--rollback', '--force']);
  await expect(command.work()).rejects.toThrow('alone');
  expect(command.rollback).not.toHaveBeenCalled();
});

it.each(['held', 'acknowledged'])('skips cache expiry for %s releases', async status => {
  command.refresh.mockResolvedValueOnce({ status });
  runManualSde([]);
  await command.work();
  expect(command.post).not.toHaveBeenCalled();
});

it.each(['https://staging.lgi.tools', 'https://lgi.tools'])('expires a forced publication on %s', async origin => {
  vi.stubEnv('SDE_DEPLOYMENT_URL', origin);
  command.refresh.mockResolvedValueOnce({ status: 'reingested', summary: {} });
  runManualSde(['--force']);
  await command.work();
  expect(command.post).toHaveBeenCalledExactlyOnceWith(`${origin}/api/cron/refresh-sde`, {
    method: 'POST',
    redirect: 'error',
    headers: {
      Authorization: 'Bearer test-cron',
      ...(origin === 'https://staging.lgi.tools' ? { 'x-vercel-protection-bypass': 'test-bypass' } : {}),
    },
  });
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Expired.'));
});

it.each([
  undefined, '', 'http://lgi.tools', 'https://lgi.tools.example.com', 'https://lgi.tools/path',
  'http://user@localhost:3000', 'http://localhost:3000/?test-cron',
])('leaves a reminder without sending credentials to %s', async value => {
  vi.stubEnv('SDE_DEPLOYMENT_URL', value);
  runManualSde(['--rollback']);
  await command.work();
  expect(command.post).not.toHaveBeenCalled();
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining('authenticated POST /api/cron/refresh-sde'));
  expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining('test-cron'));
});

it('leaves expiry pending without a cron secret', async () => {
  vi.stubEnv('CRON_SECRET', undefined);
  runManualSde(['--rollback']);
  await command.work();
  expect(command.post).not.toHaveBeenCalled();
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Pending.'));
});

it.each([
  new Response('test-cron', { status: 401 }), Response.json({ status: 'busy' }), new Error('test-cron'),
])('keeps a committed rollback and sanitizes unsuccessful expiry requests', async result => {
  if (result instanceof Error) command.post.mockRejectedValueOnce(result);
  else command.post.mockResolvedValueOnce(result);
  runManualSde(['--rollback']);
  await command.work();
  expect(command.generations).toHaveBeenCalledOnce();
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Pending.'));
  expect(console.log).not.toHaveBeenCalledWith(expect.stringContaining('test-cron'));
});

it.each([
  { generation: '2', invalidated: '1', reads: 11 },
  { generation: '3', invalidated: '3', reads: 2 },
])('only confirms this publication and bounds polling at $reads reads', async ({ reads, ...state }) => {
  command.generations.mockResolvedValueOnce({ generation: '2' }).mockResolvedValue(state);
  runManualSde(['--rollback']);
  await command.work();
  expect(command.generations).toHaveBeenCalledTimes(reads);
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Pending.'));
});
