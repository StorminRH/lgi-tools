import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createRetryBudget, NO_RETRIES } from './retry-budget';

const timeout = () => new DOMException('timed out', 'TimeoutError');

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it('repeats each unanswered request once, up to the shared cap', async () => {
  const budget = createRetryBudget({ retries: 2, withinMs: 1_000 });
  const flaky = () => vi.fn().mockRejectedValueOnce(timeout()).mockResolvedValue('answer');
  await expect(budget.run(flaky())).resolves.toBe('answer');
  await expect(budget.run(flaky())).resolves.toBe('answer');
  const third = flaky();
  await expect(budget.run(third)).rejects.toThrow('timed out');
  expect(third).toHaveBeenCalledOnce();
});

it('throws the second failure of one request, however much is left', async () => {
  const down = vi.fn().mockRejectedValue(timeout());
  await expect(createRetryBudget({ retries: 9, withinMs: 1_000 }).run(down)).rejects.toThrow('timed out');
  expect(down).toHaveBeenCalledTimes(2);
});

it('leaves an answered failure alone unless the caller calls it repeatable', async () => {
  const budget = createRetryBudget({ retries: 9, withinMs: 1_000 });
  const refused = vi.fn().mockRejectedValue(new Error('HTTP 503'));
  await expect(budget.run(refused)).rejects.toThrow('HTTP 503');
  expect(refused).toHaveBeenCalledOnce();
  await expect(budget.run(refused, () => true)).rejects.toThrow('HTTP 503');
  expect(refused).toHaveBeenCalledTimes(3);
});

it('ends at its time limit, when closed, and has nothing outside a job', () => {
  const budget = createRetryBudget({ retries: 9, withinMs: 1_000 });
  vi.advanceTimersByTime(999);
  expect(budget.take()).toBe(true);
  vi.advanceTimersByTime(1);
  expect(budget.take()).toBe(false);

  const closed = createRetryBudget({ retries: 9, withinMs: 1_000 });
  closed.close();
  expect(closed.take()).toBe(false);
  expect(NO_RETRIES.take()).toBe(false);
});
