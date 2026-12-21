import { getEventListeners } from 'node:events';
import { expect, test, vi } from 'vitest';
import { readWithRetries, sleep } from './retry';

const NO_WAIT = [0, 0];

test('takes the first read that succeeds, counting a thrown read as a failed attempt, waits longer before each retry, and gives up after the third', async () => {
  const read = vi.fn().mockResolvedValueOnce(null).mockResolvedValueOnce('fees');
  await expect(readWithRetries(read, undefined, NO_WAIT)).resolves.toBe('fees');
  expect(read).toHaveBeenCalledTimes(2);

  const thrown = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce('fees');
  await expect(readWithRetries(thrown, undefined, NO_WAIT)).resolves.toBe('fees');

  vi.useFakeTimers();
  try {
    const failing = vi.fn().mockResolvedValue(null);
    const done = readWithRetries(failing);
    await vi.advanceTimersByTimeAsync(0);
    expect(failing).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(599);
    expect(failing).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(failing).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1800);
    expect(failing).toHaveBeenCalledTimes(3);
    await expect(done).resolves.toBeNull();
  } finally {
    vi.useRealTimers();
  }
});

test('stops retrying as soon as the read is abandoned, before, between or during a read, without waiting out the next pause', async () => {
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    const read = vi.fn().mockResolvedValue(null);
    const done = readWithRetries(read, controller.signal);
    await vi.advanceTimersByTimeAsync(0);
    controller.abort();
    await expect(done).resolves.toBeNull();
    expect(read).toHaveBeenCalledTimes(1);

    const during = new AbortController();
    const abandoning = vi.fn(async () => {
      during.abort();
      return null;
    });
    let result: string | null | undefined;
    void readWithRetries(abandoning, during.signal).then((value) => {
      result = value;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(result).toBeNull();
    expect(abandoning).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  } finally {
    vi.useRealTimers();
  }

  const aborted = new AbortController();
  aborted.abort();
  const read = vi.fn().mockResolvedValue('fees');
  await expect(readWithRetries(read, aborted.signal, NO_WAIT)).resolves.toBeNull();
  expect(read).not.toHaveBeenCalled();
});

test('sleep waits out its time, ends early when its signal aborts and at once when it already has, and leaves no abort listener behind', async () => {
  vi.useFakeTimers();
  try {
    const controller = new AbortController();
    let woke = false;
    void sleep(500, controller.signal).then(() => {
      woke = true;
    });
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(499);
    expect(woke).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(woke).toBe(true);
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);

    let cut = false;
    const done = sleep(500, controller.signal).then(() => {
      cut = true;
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(cut).toBe(false);
    controller.abort();
    await done;
    expect(vi.getTimerCount()).toBe(0);

    await expect(sleep(500, controller.signal)).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
    expect(getEventListeners(controller.signal, 'abort')).toHaveLength(0);
  } finally {
    vi.useRealTimers();
  }
});
