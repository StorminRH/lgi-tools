import { and, desc, eq, lte, sql } from 'drizzle-orm';
import { APP_VERSION } from '@/config/app-version';
import { db } from '@/db';
import { bestEffort } from '@/lib/best-effort';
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
 * there is one. Repeats inside the window become one row of their own, with
 * the time and details of the last of them, when the same failure is next stored. A failed write is
 * only logged: reporting it would write again.
 */
export function createFailureSink(): FailureSink {
  const recent = new Map<string, { until: number; repeats: number; last: { report: FailureReport; at: Date } }>();
  return async (report: FailureReport) => {
    const key = [report.scope, report.step, report.service, report.errorClass, report.reason].join('|');
    const now = new Date();
    const previous = recent.get(key);
    if (previous && now.getTime() < previous.until) {
      previous.repeats += 1;
      previous.last = { report, at: now };
      return;
    }
    recent.set(key, { until: now.getTime() + REPEAT_WINDOW_MS, repeats: 0, last: { report, at: now } });
    const write = (count: number, failed: FailureReport, timestamp: Date) =>
      bestEffort('failure-report', 'write', null, () =>
        logUsageEvent({ action: 'job_failure', metadata: { ...failed, count, appVersion: APP_VERSION }, timestamp }));
    // Each write fails alone, so a lost count of old repeats does not lose the new failure.
    await deferWork(async () => {
      if (previous?.repeats) await write(previous.repeats, previous.last.report, previous.last.at);
      await write(1, report, now);
    });
  };
}

/** One kind of failure in one step, over a range. */
export interface StoredJobFailure {
  scope: string;
  step: string;
  service: string | null;
  errorClass: string;
  reason: string;
  /** Times it was seen. Repeats an instance had not stored when it stopped are missing. */
  count: number;
  lastSeen: Date;
}

/** Kept for each job, so a job that fails in many ways cannot push out another's. */
const MAX_GROUPS_PER_SCOPE = 25;

/** The failures in the range, grouped by what failed and why, latest first. */
export async function getJobFailures(range: DateRange): Promise<StoredJobFailure[]> {
  const field = (key: string) => sql<string>`${usageLogs.metadata} ->> ${sql.raw(`'${key}'`)}`;
  const groups = {
    scope: field('scope'),
    step: field('step'),
    service: field('service'),
    errorClass: field('errorClass'),
    reason: field('reason'),
  };
  const latest = sql`max(${usageLogs.timestamp})`;
  const grouped = db
    .select({
      scope: groups.scope.as('scope'),
      step: groups.step.as('step'),
      service: groups.service.as('service'),
      errorClass: groups.errorClass.as('error_class'),
      reason: groups.reason.as('reason'),
      count: summedInt('count').as('seen'),
      lastSeen: sql<Date>`${latest}`.mapWith(usageLogs.timestamp).as('last_seen'),
      place: sql<number>`row_number() over (partition by ${groups.scope} order by ${latest} desc)`.as('place'),
    })
    .from(usageLogs)
    .where(and(inRange(range), eq(usageLogs.action, 'job_failure')))
    .groupBy(...Object.values(groups))
    .as('grouped');
  const { scope, step, service, errorClass, reason, count, lastSeen } = grouped;
  return db
    .select({ scope, step, service, errorClass, reason, count, lastSeen })
    .from(grouped)
    .where(lte(grouped.place, MAX_GROUPS_PER_SCOPE))
    .orderBy(desc(lastSeen), scope, step);
}
