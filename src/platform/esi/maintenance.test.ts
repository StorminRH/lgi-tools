import { afterEach, beforeEach, expect, it } from 'vitest';
import { __resetEsiGateForTests, __setScoreboardForTests } from '@/platform/esi';
import { esiPausedFor, setEsiPause } from './maintenance';
import { createMemoryScoreboard } from './scoreboard/memory';

beforeEach(() => __resetEsiGateForTests());
afterEach(() => __resetEsiGateForTests());

it.each([
  ['sets', null, 300],
  ['clears', 300, null],
])('holds the pause it %s against a shared read that began during the write', async (_, before, after) => {
  const shared = createMemoryScoreboard();
  await shared.setPause!(before);
  const write = Promise.withResolvers<void>();
  const setShared = shared.setPause!.bind(shared);
  shared.setPause = async (seconds) => {
    await write.promise;
    await setShared(seconds);
  };
  __setScoreboardForTests(shared);

  const pausing = setEsiPause(after);
  await esiPausedFor();
  write.resolve();
  await pausing;

  expect(await esiPausedFor()).toBe(after);
});
