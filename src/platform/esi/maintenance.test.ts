import { afterEach, beforeEach, expect, it } from 'vitest';
import { __resetEsiGateForTests, __setScoreboardForTests } from '@/platform/esi';
import { enforceBudget } from './dispatch';
import { esiPausedFor, setEsiPause } from './maintenance';
import { createMemoryScoreboard } from './scoreboard/memory';

beforeEach(() => __resetEsiGateForTests());
afterEach(() => __resetEsiGateForTests());

it.each([
  { effectiveRemaining: 0, blockedRetryAfter: null, reason: 'error_budget' },
  { effectiveRemaining: 100, blockedRetryAfter: 30, reason: 'rate_limited' },
])('preserves stored prices during a pause even with $reason', ({ reason, ...budget }) => {
  const pre = { ...budget, pausedFor: 300 };
  const orders = 'https://esi.evetech.net/markets/10000002/orders/';
  expect(() => enforceBudget(pre, orders)).toThrow(expect.objectContaining({ reason: 'maintenance' }));
  expect(() => enforceBudget(pre, orders, { interactive: true })).toThrow(expect.objectContaining({ reason }));
  expect(() => enforceBudget(pre, 'https://esi.evetech.net/status/')).toThrow(expect.objectContaining({ reason }));
});

it.each([
  ['sets', null, 300],
  ['clears', 300, null],
])('holds the pause it %s against a shared read that began during the write', async (_, before, after) => {
  const shared = createMemoryScoreboard();
  await shared.setPause!(before, 0);
  const write = Promise.withResolvers<void>();
  const setShared = shared.setPause!.bind(shared);
  shared.setPause = async (seconds, observedAt) => {
    await write.promise;
    return setShared(seconds, observedAt);
  };
  __setScoreboardForTests(shared);

  const pausing = setEsiPause(after);
  await esiPausedFor();
  write.resolve();
  await pausing;

  expect(await esiPausedFor()).toBe(after);
});

it('takes the pause from the check made last, not the one written last', async () => {
  __setScoreboardForTests(createMemoryScoreboard());
  await setEsiPause(null, 20);
  await setEsiPause(300, 10);
  expect(await esiPausedFor()).toBeNull();
  await setEsiPause(300, 30);
  await setEsiPause(null, 20);
  expect(await esiPausedFor()).toBe(300);
});
