import { SDE_PLANNER_CUTOFF_SECONDS } from '@/config/sde';
import type { CronRefreshSdeResponse } from '@/data/eve-data/api-contract';
import { SDE_VERSION_CACHE_TAG } from '@/data/eve-data/constants';
import { classifySdeFailure } from '@/data/eve-data/sde-failure';
import { readSdeAttempt, recoveryPlan, saveSdeAttempt, type SdeAttempt } from '@/data/eve-data/sde-operations';
import { busyIfLocked, withSdeWrite } from '@/db/sde-session';
import { expireNow } from '@/lib/cache-expiry';
import type { PostgresJsDb } from '@/lib/db-types';
import { reportFailure } from '@/lib/failure-report';
import { isStillRunning } from '@/lib/recovery-schedule';
import type { CronRunOutcome } from './cron-gate';
import { drainSdeInvalidation } from './sde-invalidation';
import { summarizeMarketPricesRowCount } from './sde-pipeline';
import { ensurePlannerAssets, ensureStationNames } from './sde-publication';
import { refreshSde, type RefreshResult } from './sde-refresh';

function telemetry(attempt: SdeAttempt) {
  const { retryState, nextOpportunity } = recoveryPlan(attempt, Date.now());
  return { ...attempt, retryState, nextOpportunity };
}

async function describeCheck(db: PostgresJsDb, result: RefreshResult): Promise<CronRunOutcome<CronRefreshSdeResponse>> {
  const { status, storedVersion, remoteVersion, summary } = result;
  if (status === 'reingested') {
    if (!summary) throw new Error('Missing SDE pipeline summary');
    const details = {
      sdeVersionBefore: storedVersion,
      sdeVersionAfter: remoteVersion,
      summary,
      marketPrices: await summarizeMarketPricesRowCount(db),
    };
    return { outcome: status, workDone: true, telemetry: details, body: { status, ...details } };
  }
  if (status === 'deferred' || storedVersion === null) throw new Error('Missing installed SDE build');
  const outcome = status === 'acknowledged' || status === 'held' ? 'up-to-date' : status;
  return {
    outcome,
    workDone: true,
    telemetry: { sdeVersion: storedVersion },
    body: { status: outcome, sdeVersion: storedVersion },
  };
}

async function checkRelease(
  db: PostgresJsDb,
  attempt: SdeAttempt,
  plannerDeadline: number,
): Promise<CronRunOutcome<CronRefreshSdeResponse>> {
  const result = await refreshSde(db, {
    plannerDeadline,
    onPublishedChange: () => expireNow(SDE_VERSION_CACHE_TAG),
    onStage: async stage => {
      attempt.stage = stage;
      await saveSdeAttempt(db, attempt);
    },
  });
  attempt.releaseStatus = result.status;
  if (result.status === 'reingested') {
    attempt.stage = 'cache';
    await drainSdeInvalidation(db);
  }
  const outcome = await describeCheck(db, result);
  if (result.status === 'remote-unreachable') {
    attempt.result = 'retryable';
    attempt.reason = 'CCP release manifest unavailable';
    outcome.failure = { reason: attempt.reason, retryable: true };
  } else {
    attempt.result = 'complete';
    attempt.stage = 'complete';
    attempt.lastSuccess = new Date().toISOString();
  }
  await saveSdeAttempt(db, attempt);
  return {
    ...outcome,
    retriesToday: recoveryPlan(attempt, Date.now()).retriesToday,
    telemetry: { ...outcome.telemetry, ...telemetry(attempt), sdeRelease: result.manifest?.release ?? null },
  };
}

async function attemptCheck(
  db: PostgresJsDb,
  attempt: SdeAttempt,
  plannerDeadline: number,
): Promise<CronRunOutcome<CronRefreshSdeResponse>> {
  try {
    // A completed check can still have lost its after() acknowledgement. Expiry
    // and the release check come first, so a slow rebuild cannot hold them up.
    await drainSdeInvalidation(db);
    return await checkRelease(db, attempt, plannerDeadline);
  } catch (error) {
    // An admin's own retry is counted apart from the scheduled check.
    await reportFailure(attempt.trigger === 'retry' ? 'sde' : 'cron:sde', attempt.stage, error, { attempts: attempt.attempts });
    const { reason, retryable } = classifySdeFailure(error);
    attempt.result = retryable ? 'retryable' : 'blocked';
    attempt.reason = reason;
    await saveSdeAttempt(db, attempt);
    return {
      outcome: 'failed', failure: { reason, retryable }, workDone: true,
      // An early check that failed is made again after 11:30, whatever stopped it.
      retriesToday: recoveryPlan(attempt, Date.now()).retriesToday,
      telemetry: telemetry(attempt), body: { status: 'failed' },
    };
  }
}

// Repair station names and planner pages that an earlier run failed or never
// reached, even when no check is due. A complete release costs two small lookups.
async function repairRelease(db: PostgresJsDb, plannerDeadline: number): Promise<boolean> {
  const stations = await ensureStationNames(db);
  const planner = await ensurePlannerAssets(db, plannerDeadline);
  if (stations || planner) await drainSdeInvalidation(db);
  return stations || planner;
}

/** One run at a time: the record of a start, made under the ingest lock, keeps
 * others out while this one downloads without holding the lock. */
function claimCheck(db: PostgresJsDb, trigger: SdeAttempt['trigger']): Promise<SdeAttempt | 'busy' | 'not-due'> {
  return withSdeWrite(db, async tx => {
    const previous = await readSdeAttempt(tx);
    const now = Date.now();
    if (isStillRunning(previous, now)) return 'busy';
    const plan = recoveryPlan(previous, now);
    if (trigger === 'recovery' && !plan.due) return 'not-due';
    const attempt: SdeAttempt = {
      trigger, stage: 'manifest', startedAt: new Date(now).toISOString(),
      lastSuccess: previous?.lastSuccess ?? null, attempts: plan.attempts + 1,
      result: 'running', reason: null, releaseStatus: null,
    };
    await saveSdeAttempt(tx, attempt);
    return attempt;
  });
}

/** Recovery always re-evaluates the live manifest and installation. Never
 * replay the batch or restore a backup here. */
export async function runSdeCheck(
  db: PostgresJsDb,
  trigger: Exclude<SdeAttempt['trigger'], 'rollback'>,
): Promise<CronRunOutcome<CronRefreshSdeResponse>> {
  const plannerDeadline = performance.now() + SDE_PLANNER_CUTOFF_SECONDS * 1000;
  const claim = await claimCheck(db, trigger).catch(busyIfLocked);
  if (claim === 'busy') {
    return { outcome: 'busy', workDone: false, body: { status: 'busy', message: 'Another SDE ingest in flight' } };
  }
  if (claim === 'not-due') {
    await drainSdeInvalidation(db);
    return { outcome: 'skipped', workDone: await repairRelease(db, plannerDeadline), body: { status: 'skipped' } };
  }

  const outcome = await attemptCheck(db, claim, plannerDeadline);
  // An import has just expired its caches and made its own repair attempt.
  if (outcome.outcome === 'reingested') return outcome;
  // The check may have changed the status. Expire it again once the response
  // closes and acknowledge it, rather than leave that to the next run.
  await drainSdeInvalidation(db);
  await repairRelease(db, plannerDeadline);
  return outcome;
}
