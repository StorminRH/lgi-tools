import type { SdeAdminCommand } from '@/data/eve-data/api-contract';
import { SDE_PLANNER_CUTOFF_SECONDS } from '@/config/sde';
import { SDE_GENERATION, SDE_PREVIOUS_RELEASE } from '@/data/eve-data/constants';
import { classifySdeFailure, SdeSuperseded } from '@/data/eve-data/sde-failure';
import { readSdeAttempt, recoveryPlan, releaseCheck, saveSdeAttempt, type SdeAttempt } from '@/data/eve-data/sde-operations';
import { getSdeMetaValue } from '@/data/eve-data/meta';
import { directDatabase } from '@/db/direct-database';
import { busyIfLocked, withSdeWrite } from '@/db/sde-session';
import type { AnyPgDb, PostgresJsDb } from '@/lib/db-types';
import { isStillRunning } from '@/lib/recovery-schedule';
import { drainSdeInvalidation } from './sde-invalidation';
import { runSdeCheck } from './sde-recovery';
import { rollbackSde } from './sde-refresh';

type Rollback = Extract<SdeAdminCommand, { action: 'rollback' }>;

/** Checks the form and records the start in one locked step, as a release check does. */
function claimRollback(db: PostgresJsDb, command: Rollback): Promise<SdeAttempt | 'stale' | 'busy'> {
  return withSdeWrite(db, async tx => {
    const previous = await getSdeMetaValue(tx, SDE_PREVIOUS_RELEASE);
    if (await isStale(tx, command) || !previous || command.previous !== previous) return 'stale';
    const last = await readSdeAttempt(tx);
    const now = Date.now();
    if (isStillRunning(last, now)) return 'busy';
    const attempt: SdeAttempt = {
      trigger: 'rollback', stage: 'restore', startedAt: new Date(now).toISOString(),
      lastSuccess: last?.lastSuccess ?? null, attempts: recoveryPlan(last, now).attempts + 1,
      result: 'running', reason: null, releaseStatus: null, lastCheck: releaseCheck(last),
    };
    await saveSdeAttempt(tx, attempt);
    return attempt;
  });
}

// Rollback is never automatically repeated. If the process dies after the
// commit, recovery can only expire caches and check the manifest under hold.
async function restore(db: PostgresJsDb, command: Rollback) {
  const plannerDeadline = performance.now() + SDE_PLANNER_CUTOFF_SECONDS * 1000;
  const attempt = await claimRollback(db, command).catch(busyIfLocked);
  if (typeof attempt === 'string') return attempt;
  try {
    await rollbackSde(db, { plannerDeadline, confirmed: command.generation });
  } catch (error) {
    await saveSdeAttempt(db, { ...attempt, result: 'blocked', reason: classifySdeFailure(error).reason });
    return error instanceof SdeSuperseded ? 'stale' as const : 'failed' as const;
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

async function isStale(db: AnyPgDb, command: SdeAdminCommand) {
  return (await getSdeMetaValue(db, SDE_GENERATION) ?? '0') !== command.generation;
}

export async function runAdminSde(command: SdeAdminCommand) {
  const db = directDatabase();
  if (command.action === 'rollback') return restore(db, command);
  if (await isStale(db, command)) return 'stale' as const;
  // Respect a rollback hold. A forced override remains a deliberate CLI operation.
  const result = await runSdeCheck(db, 'retry');
  if (result.telemetry?.releaseStatus === 'held') return 'held' as const;
  return result.body.status === 'skipped' ? 'up-to-date' : result.body.status;
}
