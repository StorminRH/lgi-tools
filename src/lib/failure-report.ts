import { classifyFailure, type FailureDetail } from './failure-reason';

/** One failure, in the form every feature and job reports it. */
export interface FailureReport extends FailureDetail {
  /** The feature or job, as it appears in the server log: `cron:prices`, `esi-dispatch`. */
  readonly scope: string;
  /** What it was doing. */
  readonly step: string;
  /** Tries made, when the owner counts them. */
  readonly attempts: number | null;
}

/** Stores a report. It must never reject or report a failure of its own. */
export type FailureSink = (report: FailureReport) => Promise<void>;

/**
 * Next compiles instrumentation and route code as separate copies of this
 * module, so the sink lives on `globalThis` (see deferred-work.ts). Browsers,
 * scripts and Convex install none: there a report only reaches the log.
 */
const slot = globalThis as typeof globalThis & {
  __lgiFailures?: { readonly sink: FailureSink; readonly seen: WeakSet<object> } | null;
};

export function setFailureSink(sink: FailureSink | null): void {
  slot.__lgiFailures = sink && { sink, seen: new WeakSet() };
}

/** Stores a failure that is already described, such as part of a job that otherwise finished. */
export async function recordFailureDetail(report: FailureReport): Promise<void> {
  await slot.__lgiFailures?.sink(report);
}

/**
 * Stores a failure that something else logs. An error passing through several
 * layers is stored once, by the first of them.
 */
export async function recordFailure(
  scope: string,
  step: string,
  error: unknown,
  attempts: number | null = null,
): Promise<void> {
  const seen = slot.__lgiFailures?.seen;
  if (!seen) return;
  if (typeof error === 'object' && error !== null) {
    if (seen.has(error)) return;
    seen.add(error);
  }
  await recordFailureDetail({ scope, step, attempts, ...classifyFailure(error) });
}

/**
 * The one way to report a failure that is handled where it happens. It logs
 * `[scope] step failed`, with ` for subject` when one is given, and stores
 * the failure without the subject or the error's own text.
 */
export function reportFailure(
  scope: string,
  step: string,
  error: unknown,
  { subject = null, attempts = null }: { subject?: string | null; attempts?: number | null } = {},
): Promise<void> {
  const target = subject === null ? '' : ` for ${subject}`;
  console.error(`[${scope}] ${step} failed${target}`, error);
  return recordFailure(scope, step, error, attempts);
}
