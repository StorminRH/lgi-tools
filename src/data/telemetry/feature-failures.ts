import { and, desc, eq, sql } from 'drizzle-orm';
import { APP_VERSION } from '@/config/app-version';
import { db } from '@/db';
import { deferWork } from '@/lib/deferred-work';
import type { FailureReport, FailureSink } from '@/lib/failure-report';
import { logUsageEvent } from './log';
import { usageLogs } from './schema';
import { inRange, summedInt } from './sql';
import type { DateRange } from './types';

/** One failure is stored at most once in this long. An outage must not write a row for every request it breaks. */
const REPEAT_WINDOW_MS = 60_000;

/**
 * Stores each reported failure as a usage event, after the response when
 * there is one. Repeats inside the window are counted on the next row stored
 * for the same failure. A failed write is only logged: reporting it would
 * write again.
 */
export function createFailureSink(): FailureSink {
  const recent = new Map<string, { until: number; repeats: number }>();
  return async (report: FailureReport) => {
    const key = [report.scope, report.step, report.reason].join('|');
    const last = recent.get(key);
    if (last && Date.now() < last.until) {
      last.repeats += 1;
      return;
    }
    recent.set(key, { until: Date.now() + REPEAT_WINDOW_MS, repeats: 0 });
    const metadata = { ...report, count: 1 + (last?.repeats ?? 0), appVersion: APP_VERSION };
    await deferWork(() => logUsageEvent({ action: 'feature_failure', metadata }).catch((error: unknown) => {
      console.error('[failure-report] write failed', error);
    }));
  };
}

/** One kind of failure in one step, over a range. */
export interface FeatureFailure {
  scope: string;
  step: string;
  service: string | null;
  errorClass: string;
  reason: string;
  /** Times it was seen. Repeats an instance had not stored when it stopped are missing. */
  count: number;
  lastSeen: Date;
}

const MAX_GROUPS = 100;

/** Every failure in the range, grouped by what failed and why, latest first. */
export async function getFeatureFailures(range: DateRange): Promise<FeatureFailure[]> {
  const field = (key: string) => sql<string>`${usageLogs.metadata} ->> ${sql.raw(`'${key}'`)}`;
  const groups = {
    scope: field('scope'),
    step: field('step'),
    service: field('service'),
    errorClass: field('errorClass'),
    reason: field('reason'),
  };
  const lastSeen = sql<Date>`max(${usageLogs.timestamp})`.mapWith(usageLogs.timestamp);
  return db
    .select({ ...groups, count: summedInt('count'), lastSeen })
    .from(usageLogs)
    .where(and(inRange(range), eq(usageLogs.action, 'feature_failure')))
    .groupBy(...Object.values(groups))
    .orderBy(desc(lastSeen), groups.scope, groups.step)
    .limit(MAX_GROUPS);
}
