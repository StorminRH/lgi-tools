import type { UtcClock } from '@/config/daily-jobs';
import type { SdeOperations } from '@/data/eve-data/sde-operations';
import { isStillRunning, planJobRecovery, type RecoveryState } from '@/lib/recovery-schedule';
import type { JobRun } from './queries';

/** What a job's own record says about its latest run, for the dashboard. */
export interface JobRecord {
  readonly state: RecoveryState;
  /** Why the latest run failed, or null when it succeeded or is still going. */
  readonly reason: string | null;
  readonly attempts: number;
  readonly startedAt: Date;
  /** When the next automatic run is expected. */
  readonly next: Date;
}

const DIED = 'The run stopped before it finished';

export function describeJobRun(run: JobRun, schedule: { readonly primary: UtcClock; readonly weekday?: number }, now: number): JobRecord {
  const { state, next } = planJobRecovery(run, schedule.primary, now, schedule.weekday);
  const died = run.result === 'running' && !isStillRunning(run, now);
  return { state, next, reason: died ? DIED : run.reason, attempts: run.attempts, startedAt: run.startedAt };
}

/** Why the SDE's check failed. A rollback shares the record, and its own reason says nothing about a check that finished. */
function sdeReason(state: RecoveryState, reason: string | null): string | null {
  if (state === 'Complete') return null;
  return state === 'Interrupted' ? DIED : reason;
}

/** The SDE keeps its own record; null before its first attempt. */
export function describeSdeRun(sde: Pick<SdeOperations, 'startedAt' | 'retryState' | 'reason' | 'attempts' | 'nextOpportunity'>): JobRecord | null {
  if (sde.startedAt === null) return null;
  return {
    state: sde.retryState,
    reason: sdeReason(sde.retryState, sde.reason),
    attempts: sde.attempts,
    startedAt: new Date(sde.startedAt),
    next: new Date(sde.nextOpportunity),
  };
}
