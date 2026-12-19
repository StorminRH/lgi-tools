import { bestEffort } from '@/lib/best-effort';
import { errorChainSome, isTimeoutError } from '@/lib/error-chain';
import { sleep } from '@/lib/retry';

const MAX_ATTEMPTS = 4;
const BASE_DELAY_MS = 500;

export interface NeonColdStartMetric {
  outcome: 'recovered' | 'exhausted';
  attempts: number;
  totalDelayMs: number;
}

export type NeonColdStartMetricSink = (metric: NeonColdStartMetric) => void | Promise<void>;

let metricSink: NeonColdStartMetricSink | null = null;

export function configureNeonColdStartMetricSink(
  sink: NeonColdStartMetricSink | null,
): void {
  metricSink = sink;
}

async function emitMetric(metric: NeonColdStartMetric): Promise<void> {
  if (!metricSink) return;
  const sink = metricSink;
  await bestEffort('neon-cold-start-retry', 'telemetry write', null, async () => sink(metric));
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

function isConnectionFailure(node: unknown): boolean {
  if (!(node instanceof Error)) return false;
  const code = (node as { code?: unknown }).code;
  // postgres.js reconnects on the next query after a socket closes.
  if (code === 'CONNECTION_CLOSED' || code === 'ECONNRESET' || code === 'EPIPE') return true;
  if (node.name === 'PostgresError') return code === '57P01';
  if (node.name !== 'NeonDbError') return false;
  return (
    node.message.startsWith('Error connecting to database') ||
    /^Server error \(HTTP status 5\d\d\)/.test(node.message) ||
    (typeof code === 'string' && (code.startsWith('08') || code === '57P03'))
  );
}

export function isNeonColdStartError(err: unknown): boolean {
  return !isTimeoutError(err) && errorChainSome(err, isConnectionFailure);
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
