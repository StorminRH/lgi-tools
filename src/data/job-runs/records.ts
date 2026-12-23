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

/** Why the SDE's latest check of CCP's release failed. */
function sdeReason(state: RecoveryState, reason: string | null): string | null {
  if (state === 'Complete' || state === 'Running') return null;
  return state === 'Interrupted' ? DIED : reason;
}

/**
 * The SDE keeps its own record; null before its first attempt. An admin's
 * rollback shares that record, so the reason and the time come from the check
 * it kept, not from the rollback.
 */
export function describeSdeRun(
  sde: Pick<SdeOperations, 'startedAt' | 'retryState' | 'lastCheck' | 'attempts' | 'nextOpportunity'>,
): JobRecord | null {
  if (sde.startedAt === null) return null;
  const check = sde.retryState === 'Running' ? null : sde.lastCheck;
  return {
    state: sde.retryState,
    reason: sdeReason(sde.retryState, check?.reason ?? null),
    attempts: sde.attempts,
    startedAt: new Date(check?.startedAt ?? sde.startedAt),
    next: new Date(sde.nextOpportunity),
  };
}
