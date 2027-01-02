import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';

const redis = vi.hoisted(() => ({ set: vi.fn(), del: vi.fn() }));

vi.mock('@upstash/redis', () => ({
  Redis: class {
    set = redis.set;
    del = redis.del;
  },
}));

async function importHelper() {
  return (await import('./cooldown')).oncePerCooldown;
}

beforeEach(() => {
  vi.resetModules();
  redis.set.mockReset().mockResolvedValue('OK');
  redis.del.mockReset().mockResolvedValue(1);
  vi.stubEnv('KV_REST_API_URL', 'https://example.upstash.io');
  vi.stubEnv('KV_REST_API_TOKEN', 'token');
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

it('runs the task when it opens the window and skips it while the window is open', async () => {
  const oncePerCooldown = await importHelper();
  const task = vi.fn(async () => {});

  await oncePerCooldown('check:alice', 300, task);
  expect(redis.set).toHaveBeenCalledExactlyOnceWith('check:alice', 1, { ex: 300, nx: true });
  expect(task).toHaveBeenCalledOnce();

  redis.set.mockResolvedValueOnce(null);
  await oncePerCooldown('check:alice', 300, task);
  expect(task).toHaveBeenCalledOnce();
  expect(redis.del).not.toHaveBeenCalled();
});

it('closes the window after a failed task, so the next caller retries', async () => {
  const oncePerCooldown = await importHelper();
  const down = new Error('database unavailable');
  redis.del.mockRejectedValueOnce(new Error('Redis unavailable'));

  await expect(oncePerCooldown('check:alice', 300, () => Promise.reject(down))).rejects.toBe(down);
  expect(redis.del).toHaveBeenCalledExactlyOnceWith('check:alice');
});

it('ends a window early, and ignores a Redis failure', async () => {
  const { endCooldown } = await import('./cooldown');
  await endCooldown('check:alice');
  expect(redis.del).toHaveBeenCalledExactlyOnceWith('check:alice');
  redis.del.mockRejectedValueOnce(new Error('timeout'));
  await expect(endCooldown('check:alice')).resolves.toBeUndefined();
});

it('runs the task when Redis fails or is not configured', async () => {
  const warned = silenceConsolePrefixes('warn', ['[cooldown] Redis unavailable']);
  const oncePerCooldown = await importHelper();
  const task = vi.fn(async () => {});
  redis.set.mockRejectedValueOnce(new Error('timeout'));
  await oncePerCooldown('check:alice', 300, task);
  expect(task).toHaveBeenCalledOnce();
  expect(warned).toHaveBeenCalledOnce();

  vi.resetModules();
  vi.unstubAllEnvs();
  for (const name of ['KV_REST_API_URL', 'UPSTASH_REDIS_REST_URL']) vi.stubEnv(name, '');
  redis.set.mockClear();
  await (await importHelper())('check:alice', 300, task);
  expect(task).toHaveBeenCalledTimes(2);
  expect(redis.set).not.toHaveBeenCalled();
});
