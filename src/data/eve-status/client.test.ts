import { expect, onTestFinished, test, vi } from 'vitest';
import { statusChip } from './client';

const read = vi.hoisted(() => vi.fn());
vi.mock('@/transport/api-fetch-data', () => ({ apiFetchData: read }));

test('a cold successful response is retried on the mounted header until status is known', async () => {
  vi.useFakeTimers();
  const known = { status: { state: 'offline' }, asOf: 2 };
  read.mockResolvedValueOnce({ status: { state: 'unknown' }, asOf: 1 }).mockResolvedValueOnce(known);
  const stop = statusChip.subscribe(() => {});
  onTestFinished(() => {
    stop();
    vi.useRealTimers();
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(statusChip.get().value).toBeNull();
  await vi.advanceTimersByTimeAsync(15_000);
  expect(statusChip.get().value).toEqual(known);
  await vi.advanceTimersByTimeAsync(60_000);
  expect(read).toHaveBeenCalledTimes(2);
});
