import { isNoAnswerError } from './error-chain';

/** How many repeats one run may spend across all of its requests, and how long after it starts it may still spend them. */
export interface RetryPolicy {
  readonly retries: number;
  readonly withinMs: number;
}

export interface RetryBudget {
  /** Spends one retry if any is left, for a caller that repeats its own request. */
  take(): boolean;
  /** Ends the budget: the run has already failed, so requests still in flight must not repeat. */
  close(): void;
  /**
   * Runs one request and repeats it once if it failed in a way worth
   * repeating and the budget allows it. By default that is a request which
   * got no answer; a second failure is always thrown.
   */
  run<T>(request: () => Promise<T>, repeatable?: (error: unknown) => boolean): Promise<T>;
}

/**
 * One run's shared allowance. Each request is repeated at most once, so an
 * outage ends the run after two timeouts; the cap and the time limit bound a
 * run whose requests stall one by one.
 */
export function createRetryBudget({ retries, withinMs }: RetryPolicy): RetryBudget {
  const deadline = Date.now() + withinMs;
  let left = retries;
  const take = () => {
    if (left <= 0 || Date.now() >= deadline) return false;
    left -= 1;
    return true;
  };
  return {
    take,
    close: () => {
      left = 0;
    },
    run: async (request, repeatable = isNoAnswerError) => {
      try {
        return await request();
      } catch (error) {
        if (!repeatable(error) || !take()) throw error;
        return request();
      }
    },
  };
}

/** For a caller outside a job, which must answer on its first try. */
export const NO_RETRIES: RetryBudget = createRetryBudget({ retries: 0, withinMs: 0 });
