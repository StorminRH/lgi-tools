import { bestEffort } from '@/lib/best-effort';
import { isNeonColdStartError, isTimeoutError } from '@/lib/error-chain';
import { sleep } from '@/lib/retry';

const MAX_ATTEMPTS = 4;
const BASE_DELAY_MS = 500;
/** The metric is stored in the database that has just had trouble, so the read waits only this long for it. */
const METRIC_WAIT_MS = 1_000;

export interface NeonColdStartMetric {
  outcome: 'recovered' | 'exhausted';
  attempts: number;
  totalDelayMs: number;
}

export type NeonColdStartMetricSink = (metric: NeonColdStartMetric) => void | Promise<void>;

/** On `globalThis`, because `register()` sets it from a separate copy of this module (see deferred-work.ts). */
const slot = globalThis as typeof globalThis & { __lgiNeonRetrySink?: NeonColdStartMetricSink | null };

export function configureNeonColdStartMetricSink(
  sink: NeonColdStartMetricSink | null,
): void {
  slot.__lgiNeonRetrySink = sink;
}

async function emitMetric(metric: NeonColdStartMetric): Promise<void> {
  const sink = slot.__lgiNeonRetrySink;
  if (!sink) return;
  const write = bestEffort('neon-cold-start-retry', 'telemetry write', null, async () => sink(metric));
  const waited = Promise.withResolvers<void>();
  const timer = setTimeout(waited.resolve, METRIC_WAIT_MS);
  await Promise.race([write, waited.promise]);
  clearTimeout(timer);
}

function isRetryable(error: unknown, retryTimeouts: boolean): boolean {
  return isNeonColdStartError(error) || (retryTimeouts && isTimeoutError(error));
}

async function retryDelayFor(
  error: unknown,
  attempt: number,
  totalDelayMs: number,
  retryTimeouts: boolean,
): Promise<number> {
  if (!isRetryable(error, retryTimeouts)) throw error;
  if (attempt >= MAX_ATTEMPTS) {
    await emitMetric({ outcome: 'exhausted', attempts: attempt, totalDelayMs });
    throw error;
  }
  return BASE_DELAY_MS * 2 ** (attempt - 1);
}

async function pauseBeforeRetry(
  label: string,
  attempt: number,
  err: unknown,
  delayMs: number,
): Promise<void> {
  const summary = err instanceof Error ? err.message.split('\n')[0] : String(err);
  console.warn(
    `[${label}] attempt ${attempt}/${MAX_ATTEMPTS} failed (${summary}); retrying in ${delayMs}ms`,
  );
  await sleep(delayMs);
}

/**
 * Rebuild a standalone read on each attempt. A lost connection cannot tell
 * us whether a write committed, and a transaction cannot switch connections.
 * Allow four attempts with 500ms, 1s and 2s backoff. Timeout retries are opt-in.
 */
export async function withColdStartRetry<T>(
  read: () => Promise<T>,
  options: { readonly label?: string; readonly retryTimeouts?: boolean } = {},
): Promise<T> {
  const { label = 'neon-cold-start-retry', retryTimeouts = false } = options;
  let totalDelayMs = 0;
  for (let attempt = 1; ; attempt++) {
    try {
      const result = await read();
      if (attempt > 1) {
        await emitMetric({ outcome: 'recovered', attempts: attempt, totalDelayMs });
      }
      return result;
    } catch (err) {
      const delayMs = await retryDelayFor(err, attempt, totalDelayMs, retryTimeouts);
      totalDelayMs += delayMs;
      await pauseBeforeRetry(label, attempt, err, delayMs);
    }
  }
}
