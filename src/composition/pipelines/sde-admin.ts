import type { SdeAdminCommand } from '@/data/eve-data/api-contract';
import { SDE_PLANNER_CUTOFF_SECONDS } from '@/config/sde';
import { SDE_GENERATION, SDE_PREVIOUS_RELEASE } from '@/data/eve-data/constants';
import { classifySdeFailure } from '@/data/eve-data/sde-failure';
import { readSdeAttempt, recoveryPlan, releaseCheck, saveSdeAttempt, type SdeAttempt } from '@/data/eve-data/sde-operations';
import { getSdeMetaValue } from '@/data/eve-data/meta';
import { directClient } from '@/db';
import { ADVISORY_LOCKS, withAdvisoryLock } from '@/db/advisory-lock';
import { directDatabase } from '@/db/direct-database';
import type { PostgresJsDb } from '@/lib/db-types';
import { drainSdeInvalidation } from './sde-invalidation';
import { runSdeCheck } from './sde-recovery';
import { rollbackSde } from './sde-refresh';

// Rollback is never automatically repeated. If the process dies after the
// commit, recovery can only expire caches and check the manifest under hold.
async function restore(db: PostgresJsDb) {
  const plannerDeadline = performance.now() + SDE_PLANNER_CUTOFF_SECONDS * 1000;
  const last = await readSdeAttempt(db);
  const now = Date.now();
  const attempt: SdeAttempt = {
    trigger: 'rollback', stage: 'restore', startedAt: new Date(now).toISOString(),
    lastSuccess: last?.lastSuccess ?? null, attempts: recoveryPlan(last, now).attempts + 1,
    result: 'running', reason: null, releaseStatus: null, lastCheck: releaseCheck(last),
  };
  await saveSdeAttempt(db, attempt);
  try {
    await rollbackSde(db, plannerDeadline);
  } catch (error) {
    await saveSdeAttempt(db, { ...attempt, result: 'blocked', reason: classifySdeFailure(error).reason });
    return 'failed' as const;
  }
  const restored: SdeAttempt = {
    ...attempt, stage: 'complete', result: 'complete', releaseStatus: 'held',
    lastSuccess: new Date().toISOString(),
  };
  try {
    await drainSdeInvalidation(db);
  } catch {
    await saveSdeAttempt(db, { ...restored, stage: 'cache', reason: 'Cache expiry pending' });
    return 'expiry-pending' as const;
  }
  await saveSdeAttempt(db, restored);
  return 'rolled-back' as const;
}

async function applyCommand(command: SdeAdminCommand) {
  const db = directDatabase();
  const generation = await getSdeMetaValue(db, SDE_GENERATION) ?? '0';
  if (generation !== command.generation) return 'stale' as const;
  if (command.action === 'rollback') {
    const previous = await getSdeMetaValue(db, SDE_PREVIOUS_RELEASE);
    if (!previous || command.previous !== previous) return 'stale' as const;
    return restore(db);
  }
  // Respect a rollback hold. A forced override remains a deliberate CLI operation.
  const result = await runSdeCheck(db, 'retry');
  if (result.telemetry?.releaseStatus === 'held') return 'held' as const;
  return result.body.status === 'skipped' ? 'up-to-date' : result.body.status;
}

export async function runAdminSde(command: SdeAdminCommand) {
  const outcome = await withAdvisoryLock(directClient, ADVISORY_LOCKS.sdeIngest, () => applyCommand(command));
  return outcome.busy ? 'busy' as const : outcome.result;
}
