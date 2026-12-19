import { expect, test, vi } from 'vitest';
import {
  addDependencyTiming,
  isThenable,
  setDependencyTimingSink,
  startDependencyTimer,
  timeDependency,
} from './dependency-timing';

test('dependency timing is a silent no-op before any sink is installed', () => {
  expect(() => addDependencyTiming('neon', 5)).not.toThrow();
  expect(() => addDependencyTiming('esi', 0)).not.toThrow();
});

test('addDependencyTiming forwards each measured call, with its status, to the last-installed sink', () => {
  const first = vi.fn();
  const sink = vi.fn();
  setDependencyTimingSink(first);
  setDependencyTimingSink(sink);

  addDependencyTiming('neon', 12);
  addDependencyTiming('esi', 9, { status: 404 });

  expect(first).not.toHaveBeenCalled();
  expect(sink.mock.calls).toEqual([
    ['neon', 12, undefined],
    ['esi', 9, { status: 404 }],
  ]);
});

test('startDependencyTimer records the elapsed monotonic time when a started timer is stopped', () => {
  const sink = vi.fn();
  setDependencyTimingSink(sink);
  vi.useFakeTimers();
  try {
    const stop = startDependencyTimer('redis');
    vi.advanceTimersByTime(7);
    // The wall clock steps back a minute (an NTP correction); the monotonic clock does not.
    vi.setSystemTime(Date.now() - 60_000);
    expect(sink).not.toHaveBeenCalled();

    stop();
    expect(sink.mock.calls).toEqual([['redis', 7, undefined]]);
  } finally {
    vi.useRealTimers();
  }
});

test('timeDependency times work that resolves or rejects, passing its result through and recording each run once', async () => {
  const sink = vi.fn();
  setDependencyTimingSink(sink);
  vi.useFakeTimers();
  try {
    const resolved = timeDependency(
      'neon',
      () => new Promise<string>((resolve) => setTimeout(() => resolve('rows'), 25)),
    );
    await vi.advanceTimersByTimeAsync(25);
    await expect(resolved).resolves.toBe('rows');
    expect(sink.mock.calls).toEqual([['neon', 25, undefined]]);

    sink.mockClear();
    const rejected = timeDependency(
      'esi',
      () => new Promise<never>((_, reject) => setTimeout(() => reject(new Error('esi down')), 40)),
    );
    const settled = expect(rejected).rejects.toThrow('esi down');
    await vi.advanceTimersByTimeAsync(40);
    await settled;
    expect(sink.mock.calls).toEqual([['esi', 40, undefined]]);
  } finally {
    vi.useRealTimers();
  }
});

test('isThenable recognises promises and hand-made thenables, and nothing else', () => {
  expect(isThenable(Promise.resolve(1))).toBe(true);
  expect(isThenable({ then: () => undefined })).toBe(true);

  expect(isThenable(null)).toBe(false);
  expect(isThenable(undefined)).toBe(false);
  expect(isThenable('then')).toBe(false);
  expect(isThenable(42)).toBe(false);
  expect(isThenable({ then: 'later' })).toBe(false);
});
