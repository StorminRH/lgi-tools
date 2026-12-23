import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { runManualSde } from './refresh-sde';

const command = vi.hoisted(() => ({
  work: vi.fn<() => Promise<void>>(),
  refresh: vi.fn(),
  zip: vi.fn(),
  rollback: vi.fn(),
  generations: vi.fn(),
  post: vi.fn(),
  db: {},
}));

vi.mock('./load-env', () => ({}));
vi.mock('@/db', () => ({ resolveLockConnectionUrl: () => 'local' }));
vi.mock('drizzle-orm/postgres-js', () => ({ drizzle: () => command.db }));
vi.mock('./script-runtime', () => ({
  createScriptClient: () => ({}),
  runScript: (main: () => Promise<void>) => command.work.mockImplementation(main),
}));
vi.mock('@/composition/pipelines/sde-refresh', () => ({ rollbackSde: command.rollback, installFromZip: command.zip, refreshSde: command.refresh }));
vi.mock('@/composition/pipelines/sde-pipeline', () => ({ summarizeMarketPricesRowCount: vi.fn() }));
vi.mock('@/data/eve-data/sde-state', async importOriginal => ({
  ...await importOriginal<typeof import('@/data/eve-data/sde-state')>(),
  readSdeGenerations: command.generations,
}));
vi.mock('@/lib/fetch-with-timeout', () => ({ fetchWithTimeout: command.post }));
vi.mock('@/lib/retry', () => ({ sleep: vi.fn() }));

const done = { generation: '2', invalidated: '2' };
const pending = { generation: '2', invalidated: '1' };

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.stubEnv('SDE_DEPLOYMENT_URL', 'http://localhost:3000/');
  vi.stubEnv('CRON_SECRET', 'test-cron');
  vi.stubEnv('VERCEL_AUTOMATION_BYPASS_SECRET', 'test-bypass');
  command.generations.mockReset().mockResolvedValueOnce(pending).mockResolvedValue(done);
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
  command.generations.mockReset().mockResolvedValue(done);
  runManualSde(args);
  await command.work();
  expect(command.refresh).toHaveBeenCalledExactlyOnceWith(command.db, options);
  expect(command.generations).toHaveBeenCalledOnce();
  expect(command.post).not.toHaveBeenCalled();
});

it('runs ZIP recovery separately', async () => {
  command.zip.mockResolvedValueOnce({ status: 'reingested' });
  runManualSde(['--zip', '--keep-cache']);
  await command.work();
  expect(command.zip).toHaveBeenCalledExactlyOnceWith(command.db, true);
  expect(command.refresh).not.toHaveBeenCalled();
  expect(command.post).toHaveBeenCalledOnce();
});

it('fails manual refresh when CCP is unreachable', async () => {
  command.refresh.mockResolvedValueOnce({ status: 'remote-unreachable' });
  command.generations.mockReset().mockResolvedValue(done);
  runManualSde([]);
  await expect(command.work()).rejects.toThrow('manifest unavailable');
});

it('rolls back without checking CCP', async () => {
  command.generations.mockReset().mockResolvedValueOnce(pending).mockResolvedValueOnce(pending).mockResolvedValue(done);
  runManualSde(['--rollback']);
  await command.work();
  expect(command.rollback).toHaveBeenCalledExactlyOnceWith(command.db);
  expect(command.refresh).not.toHaveBeenCalled();
  expect(command.generations).toHaveBeenCalledBefore(command.post);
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

it.each(['held', 'acknowledged'])('skips cache expiry for %s releases that change nothing on display', async status => {
  command.generations.mockReset().mockResolvedValue({ ...done, displayed: 'true', invalidatedStatus: 'true' });
  command.refresh.mockResolvedValueOnce({ status });
  runManualSde([]);
  await command.work();
  expect(command.post).not.toHaveBeenCalled();
});

it('expires a status changed by an acknowledgement and confirms that status', async () => {
  command.generations.mockReset()
    .mockResolvedValueOnce({ ...done, displayed: 'true', invalidatedStatus: 'false' })
    .mockResolvedValue({ ...done, displayed: 'true', invalidatedStatus: 'true' });
  command.refresh.mockResolvedValueOnce({ status: 'acknowledged' });
  runManualSde([]);
  await command.work();
  expect(command.post).toHaveBeenCalledOnce();
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Expired.'));
});

it('expires the status a failed import recorded, then reports the failure', async () => {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  command.generations.mockReset()
    .mockResolvedValueOnce({ ...done, displayed: 'false', invalidatedStatus: 'true' })
    .mockResolvedValue({ ...done, displayed: 'false', invalidatedStatus: 'false' });
  command.refresh.mockRejectedValueOnce(new Error('Incomplete SDE'));
  runManualSde([]);
  await expect(command.work()).rejects.toThrow('Incomplete SDE');
  expect(command.post).toHaveBeenCalledOnce();
  expect(warn).toHaveBeenCalledExactlyOnceWith('SDE caches: Expired.');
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
  command.generations.mockReset().mockResolvedValueOnce({ generation: '2' }).mockResolvedValue(state);
  runManualSde(['--rollback']);
  await command.work();
  expect(command.generations).toHaveBeenCalledTimes(reads);
  expect(console.log).toHaveBeenCalledWith(expect.stringContaining('Pending.'));
});
