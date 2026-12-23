import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/db';
import { sdeLockHolder } from '@/db/sde-session';
import type { AnyPgDb } from '@/lib/db-types';
import { DAY_MS } from '@/lib/iso-date';
import { withColdStartRetry } from '@/lib/neon-cold-start-retry';
import { clockOn, isStillRunning, recoverySlots, startedWithin, utcMidnight, type RecoveryState } from '@/lib/recovery-schedule';
import {
  SDE_BLOCKED_FINGERPRINT, SDE_GENERATION, SDE_INSTALLED_RELEASE, SDE_INVALIDATED_GENERATION,
  SDE_META_KEY_LATEST_PUBLISHED, SDE_META_KEY_VERSION, SDE_PREVIOUS_RELEASE, SDE_PUBLISHED_RELEASE, SDE_STATUS,
} from './constants';
import { getSdeMetaValue } from './meta';
import { plannerPending } from './planner-assets';
import { eveDataMeta } from './schema';
import { recordSdeState } from './sde-state';

const ATTEMPT = 'sde_refresh_attempt';
const resultSchema = z.enum(['running', 'complete', 'retryable', 'blocked']);
const attemptSchema = z.object({
  startedAt: z.iso.datetime(),
  lastSuccess: z.iso.datetime().nullable(),
  attempts: z.int().positive(),
  trigger: z.enum(['primary', 'recovery', 'retry', 'rollback']),
  stage: z.enum(['manifest', 'download', 'prepare', 'publish', 'restore', 'cache', 'complete']),
  result: resultSchema,
  reason: z.string().nullable(),
  releaseStatus: z.string().nullable(),
  // Kept by a rollback, which replaces the record without checking CCP.
  lastCheck: z.object({
    startedAt: z.iso.datetime(), result: resultSchema, reason: z.string().nullable().default(null),
  }).nullish(),
});

export type SdeAttempt = z.infer<typeof attemptSchema>;

function parseAttempt(raw?: string | null): SdeAttempt | null {
  if (!raw) return null;
  try {
    return attemptSchema.safeParse(JSON.parse(raw)).data ?? null;
  } catch {
    // An unreadable record cannot establish that today's release was checked.
    return null;
  }
}

export async function readSdeAttempt(database: AnyPgDb) {
  return parseAttempt(await getSdeMetaValue(database, ATTEMPT));
}

export function saveSdeAttempt(database: AnyPgDb, attempt: SdeAttempt) {
  return recordSdeState(database, { [ATTEMPT]: JSON.stringify(attempt) });
}

const PRIMARY = '11:30';

function describeCheck(check: SdeAttempt['lastCheck'], hasRetry: boolean): RecoveryState {
  if (check?.result === 'complete') return 'Complete';
  if (check?.result === 'blocked') return 'Needs attention';
  if (check?.result === 'running') return 'Interrupted';
  return hasRetry ? 'Retry pending' : 'Exhausted';
}

/** The latest look at CCP's release, whatever an admin has restored since. */
export function releaseCheck(attempt: SdeAttempt | null): SdeAttempt['lastCheck'] {
  if (attempt?.trigger === 'rollback') return attempt.lastCheck;
  return attempt && { startedAt: attempt.startedAt, result: attempt.result, reason: attempt.reason };
}

/** A missing check covers a primary that never ran or could not reach the DB.
 * A run claims its slot by recording its start under the ingest lock, which
 * prevents a second run in the same slot. */
function recoveryWindows(check: SdeAttempt['lastCheck'], midnight: number, now: number) {
  if (check?.result === 'complete' || check?.result === 'blocked') return { due: false, next: undefined };
  const windows = recoverySlots(midnight);
  const open = windows.findLast(({ opens }) => opens <= now);
  return {
    due: open !== undefined && !startedWithin(check, open.opens, now),
    next: windows.find(({ opens }) => opens > now)?.at,
  };
}

/** An interrupted transaction leaves its last durable stage. */
export function recoveryPlan(attempt: SdeAttempt | null, now: number) {
  const midnight = utcMidnight(now);
  const primary = clockOn(midnight, PRIMARY);
  const early = now < primary;
  const today = startedWithin(attempt, midnight, now);
  const checked = startedWithin(releaseCheck(attempt), midnight, now);
  // Hobby can deliver the primary up to 30 minutes early, before CCP publishes
  // the day's release. Only a check from 11:30 on can settle the day.
  const check = startedWithin(checked, primary, now);
  const { due, next } = recoveryWindows(check, midnight, now);

  const retryState = (): RecoveryState => {
    if (isStillRunning(today, now)) return 'Running';
    if (early && !checked) return 'Scheduled';
    // From 11:30 an early check that finished is stale. One that died is not.
    return describeCheck(early || checked?.result === 'running' ? checked : check, due || next !== undefined);
  };
  const nextOpportunity = () => {
    // An open window accepts the next delivery until midnight.
    if (due) return now;
    if (early && today?.trigger !== 'primary') return primary;
    return next ?? primary + DAY_MS;
  };
  const nextAt = nextOpportunity();
  return {
    due,
    attempts: today?.attempts ?? 0,
    retryState: retryState(),
    nextOpportunity: new Date(nextAt).toISOString(),
    retriesToday: nextAt < midnight + DAY_MS,
  };
}

function installedData(values: Map<string, string>) {
  const generation = values.get(SDE_GENERATION);
  const held = values.get(SDE_STATUS) === 'held';
  return {
    installed: values.get(SDE_INSTALLED_RELEASE) ?? null,
    build: values.get(SDE_META_KEY_VERSION) ?? null,
    previous: values.get(SDE_PREVIOUS_RELEASE) ?? null,
    published: values.get(SDE_PUBLISHED_RELEASE) ?? null,
    latest: values.get(SDE_META_KEY_LATEST_PUBLISHED) ?? null,
    blocked: values.get(SDE_BLOCKED_FINGERPRINT) || null,
    held,
    generation: generation ?? '0',
    cachePending: generation !== values.get(SDE_INVALIDATED_GENERATION),
  };
}

function lastAttempt(attempt: SdeAttempt | null) {
  if (!attempt) {
    return { lastSuccess: null, startedAt: null, lastCheck: null, stage: null, reason: null, trigger: null, releaseStatus: null };
  }
  const { lastSuccess, startedAt, stage, reason, trigger, releaseStatus } = attempt;
  return { lastSuccess, startedAt, lastCheck: releaseCheck(attempt) ?? null, stage, reason, trigger, releaseStatus };
}

/** Admin-only, uncached and read in one HTTP statement. */
export async function getSdeOperations() {
  const [row] = await withColdStartRetry(() => db.select({
    metadata: sql<Record<string, string> | null>`jsonb_object_agg(${eveDataMeta.key}, ${eveDataMeta.value})`,
    holder: sdeLockHolder,
    plannerPending,
  }).from(eveDataMeta));
  const values = new Map(Object.entries(row?.metadata ?? {}));
  const attempt = parseAttempt(values.get(ATTEMPT));
  const plan = recoveryPlan(attempt, Date.now());
  const identity = installedData(values);
  const last = lastAttempt(attempt);
  return {
    ...identity,
    ...last,
    holder: row?.holder ?? null,
    plannerPending: row?.plannerPending ?? true,
    releaseStatus: identity.held ? 'held' : last.releaseStatus,
    retryState: plan.retryState,
    nextOpportunity: plan.nextOpportunity,
    attempts: plan.attempts,
  };
}

export type SdeOperations = Awaited<ReturnType<typeof getSdeOperations>>;
