import { sql } from 'drizzle-orm';
import type { AnyPgDb, PostgresJsDb } from '@/lib/db-types';
import type { SdePipelineSummary } from '@/data/eve-data/api-contract';
import { SDE_BLOCKED_FINGERPRINT, SDE_GENERATION, SDE_PREVIOUS_RELEASE, SDE_STATION_NAMES_CHECKED, SDE_STATUS } from '@/data/eve-data/constants';
import { getSdeMetaValue } from '@/data/eve-data/meta';
import {
  activateCandidate, beginCandidate, clearBackup, keepStationNames, restoreRows, retainActive,
} from '@/data/eve-data/sde-publication';
import { bumpSdeGeneration, hasSdeData, readSdeState, recordSdeStatus } from '@/data/eve-data/sde-state';
import { applyStationNames, askPlannedNames, planStationNames } from '@/data/eve-data/station-names';
import { SdeSuperseded } from '@/data/eve-data/sde-failure';
import { validateSde } from '@/data/eve-data/sde-validation';
import { prepareBlueprints } from '@/features/industry-planner/prepared-blueprints';
import { lockSdeWrites, SdeLockBusy, withSdeWrite } from '@/db/sde-session';
import { ensureUniverseAssets, prepareUniverseAssets } from '@/data/eve-data/universe-assets';
import { reportFailure } from '@/lib/failure-report';

// Publication is sequential. Mark each boundary once using a monotonic clock.
export function publicationTimings() {
  const phaseMs: SdePipelineSummary['phaseMs'] = {
    download: 0, names: 0, prepare: 0, validate: 0, assets: 0, retain: 0, replace: 0, planner: 0,
  };
  let start = performance.now();
  return {
    phaseMs,
    finish(phase: keyof typeof phaseMs) {
      const now = performance.now();
      phaseMs[phase] = Math.round(now - start);
      start = now;
    },
  };
}

async function validateCandidate(
  tx: AnyPgDb,
  live: ReturnType<typeof sql.identifier>,
  timer: ReturnType<typeof publicationTimings>,
  expected?: string,
) {
  timer.finish('prepare');
  const incoming = await readSdeState(tx);
  if (!incoming.build || !await hasSdeData(tx)) throw new Error('Incomplete SDE import');
  if (expected && expected !== (incoming.installed ?? incoming.build)) {
    throw new Error('Retained SDE identity mismatch');
  }
  await validateSde(tx);
  timer.finish('validate');
  await prepareUniverseAssets(tx);
  timer.finish('assets');
  // Explicitly put pg_temp last. Omitting it implicitly searches it FIRST.
  await tx.execute(sql`SET LOCAL search_path TO ${live}, pg_temp`);
}

/** Takes the lock, then refuses work that was prepared from an older generation. */
async function claimInstallation(tx: AnyPgDb, since: string | null) {
  await lockSdeWrites(tx);
  if (await getSdeMetaValue(tx, SDE_GENERATION) !== since) throw new SdeSuperseded();
}

/** Builds and validates in private temporary tables, and takes the ingest lock
 * only to replace the live ones. `since` is the generation the decision to
 * import was made on. The caller owns the outer transaction, including
 * registration of missing market types, and its commit frees the lock. */
export async function prepareCandidate<T>(
  tx: AnyPgDb,
  prepare: () => Promise<T>,
  { timer = publicationTimings(), since }: { timer?: ReturnType<typeof publicationTimings>; since?: string | null } = {},
) {
  const generation = since === undefined ? await getSdeMetaValue(tx, SDE_GENERATION) : since;
  const live = await beginCandidate(tx);
  const result = await prepare();
  await keepStationNames(tx, live);
  await validateCandidate(tx, live, timer);

  await claimInstallation(tx, generation);
  const active = await readSdeState(tx);
  if (active.build && await hasSdeData(tx)) {
    await retainActive(tx, active.installed ?? active.build);
  } else {
    // Repairing an incomplete installation must not expose an older backup.
    await clearBackup(tx);
  }
  timer.finish('retain');
  await activateCandidate(tx);
  timer.finish('replace');
  return result;
}

/** Runs under the ingest lock. Restore uses only retained data and never reaches out to CCP. */
export async function restoreCandidate(tx: AnyPgDb) {
  const timer = publicationTimings();
  const previous = await getSdeMetaValue(tx, SDE_PREVIOUS_RELEASE);
  if (!previous) throw new Error('No retained SDE release');
  const active = await readSdeState(tx);
  const live = await beginCandidate(tx);
  await restoreRows(tx, live);
  await validateCandidate(tx, live, timer, previous);

  await clearBackup(tx);
  await recordSdeStatus(tx, {
    // A ZIP has no fingerprint to hold, so the hold from an earlier rollback stands.
    [SDE_STATUS]: 'held', [SDE_BLOCKED_FINGERPRINT]: active.fingerprint || active.blocked || '',
    // The restored names are older than the last weekly check, so it is due again.
    [SDE_STATION_NAMES_CHECKED]: '',
  });
  await activateCandidate(tx);
  timer.finish('replace');
  return timer.phaseMs;
}

function refreshAssets(db: PostgresJsDb, prepare: (tx: AnyPgDb) => Promise<boolean>) {
  return withSdeWrite(db, async tx => {
    const changed = await prepare(tx);
    if (changed) await bumpSdeGeneration(tx);
    return changed;
  });
}

const PLANNER_STATEMENT_MS = 15_000;

// The publication's statement timeout outlasts the route, so it cannot stop a
// slow rebuild. Check the time before each step and cap its statements.
function plannerCheckpoint(tx: AnyPgDb, deadline: number) {
  return async () => {
    const left = Math.ceil(deadline - performance.now());
    if (left <= 0) throw new Error('Planner preparation ran out of time');
    await tx.execute(sql`SELECT set_config('statement_timeout', ${String(Math.min(left, PLANNER_STATEMENT_MS))}, true)`);
  };
}

/** Runs after a publication or rollback has committed, in a locked write of its
 * own. The planner can always build a page from the installed release, so a failure here
 * never fails the caller. The next scheduled run tries again. `deadline` is a
 * performance.now() time. Command-line runs and deployments pass none. */
export async function ensurePlannerAssets(db: PostgresJsDb, deadline?: number): Promise<boolean> {
  try {
    return await refreshAssets(db, tx =>
      prepareBlueprints(tx, deadline === undefined ? undefined : plannerCheckpoint(tx, deadline)));
  } catch (error) {
    // Drizzle's own message repeats the statement and every payload in it.
    await reportFailure('sde', 'planner preparation', error instanceof Error ? error.cause ?? error : error);
    return false;
  }
}

/** Reads the installed release's missing station names from ESI, and the held
 * ones once a week, without importing anything. ESI is asked before the lock
 * is taken, so the answers are checked against the installation again. A
 * failure never fails the caller: the next scheduled run asks for whatever is
 * still missing. */
export async function ensureStationNames(db: PostgresJsDb): Promise<boolean> {
  try {
    const plan = await planStationNames(db, Date.now());
    if (plan === null) return false;
    const answers = await askPlannedNames(plan);
    let written = 0;
    const changed = await refreshAssets(db, async tx => {
      written = await applyStationNames(tx, plan, answers, Date.now());
      return written > 0;
    });
    console.info(JSON.stringify({
      scope: 'sde:station-names', missing: plan.missing.length, held: plan.held.length, written, batches: answers.batches,
      unresolved: plan.missing.filter(station => !answers.names.has(station.id)).length,
    }));
    return changed;
  } catch (error) {
    await reportFailure('sde', 'station name repair', error);
    return false;
  }
}

/** Scheduled runs never rebuild Atlas payloads for an installed release, so a
 * deployment that cannot prepare them must not go live. Meeting a longer write
 * by another run is not such a failure. */
export class AtlasPreparationError extends Error {}

/** Keep the active release, its timestamp and the retained rollback copy intact
 * when only a projection changes. */
export async function ensureSdeAssets(db: PostgresJsDb) {
  const universe = await refreshAssets(db, ensureUniverseAssets).catch((error: unknown) => {
    if (error instanceof SdeLockBusy) throw error;
    // As above, keep the payloads in Drizzle's message out of the build log.
    const cause = error instanceof Error ? error.cause ?? error : error;
    throw new AtlasPreparationError('Atlas preparation failed', { cause });
  });
  return { universe, planner: await ensurePlannerAssets(db) };
}
