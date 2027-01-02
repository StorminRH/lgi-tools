import { createUpstashClient, resolveUpstashRest, type UpstashRedis } from '@/lib/upstash';

const COOLDOWN_REDIS_TIMEOUT_MS = 1_500;

let client: UpstashRedis | undefined;

function cooldownClient(): UpstashRedis | null {
  if (client) return client;
  const upstash = resolveUpstashRest();
  if (!upstash) return null;
  client = createUpstashClient({ ...upstash, timeoutMs: COOLDOWN_REDIS_TIMEOUT_MS, retries: 0 });
  return client;
}

/** Closes an open window early, so the next caller runs its task. Without Redis the window just runs out. */
export async function endCooldown(key: string): Promise<void> {
  await cooldownClient()?.del(key).catch(() => {});
}

/**
 * Runs `task` at most once per `seconds` for `key`, across instances. The
 * window opens before the task, so overlapping callers run it once, and a
 * failed task closes it again so the next caller retries. Without Redis, or
 * when Redis does not answer, the task runs: the cooldown only saves work.
 */
export async function oncePerCooldown(key: string, seconds: number, task: () => Promise<void>): Promise<void> {
  const redis = cooldownClient();
  if (redis === null) return task();
  const opened = await redis.set(key, 1, { ex: seconds, nx: true }).catch((error: unknown) => {
    console.warn('[cooldown] Redis unavailable; running without a cooldown', error);
    return 'OK' as const;
  });
  if (opened === null) return;
  try {
    await task();
  } catch (error) {
    await endCooldown(key);
    throw error;
  }
}
