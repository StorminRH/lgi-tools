import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { SDE_MAX_DURATION_SECONDS } from '@/config/sde';
import { db } from '@/db';
import { sdeLockHolder } from '@/db/sde-session';
import type { AnyPgDb } from '@/lib/db-types';
import { withColdStartRetry } from '@/lib/neon-cold-start-retry';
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
  lastCheck: z.object({ startedAt: z.iso.datetime(), result: resultSchema }).nullish(),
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

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
const PRIMARY = 11 * 60 + 30;
const RECOVERY = [11 * 60 + 45, 12 * 60 + 15, 13 * 60 + 15, 15 * 60 + 15];

/** A run that died without a result counts as running until its time limit has passed. */
export function isRunning(attempt: SdeAttempt | null, now: number) {
  return attempt?.result === 'running'
    && now - Date.parse(attempt.startedAt) < SDE_MAX_DURATION_SECONDS * 1000;
}

function describeCheck(check: SdeAttempt['lastCheck'], hasRetry: boolean) {
  if (check?.result === 'complete') return 'Complete';
  if (check?.result === 'blocked') return 'Needs attention';
  if (check?.result === 'running') return 'Interrupted';
  return hasRetry ? 'Retry pending' : 'Exhausted';
}

/** The latest look at CCP's release, whatever an admin has restored since. */
export function releaseCheck(attempt: SdeAttempt | null): SdeAttempt['lastCheck'] {
  if (attempt?.trigger === 'rollback') return attempt.lastCheck;
  return attempt && { startedAt: attempt.startedAt, result: attempt.result };
}

function within<T extends { startedAt: string }>(attempt: T | null | undefined, from: number, now: number): T | null {
  if (!attempt) return null;
  const started = Date.parse(attempt.startedAt);
  return started >= from && started <= now ? attempt : null;
}

/** A missing check covers a primary that never ran or could not reach the DB.
 * A run claims its slot by recording its start under the ingest lock, which
 * prevents a second run in the same slot. */
function recoveryWindows(check: SdeAttempt['lastCheck'], midnight: number, now: number) {
  if (check?.result === 'complete' || check?.result === 'blocked') return { due: false, next: undefined };
  const windows = RECOVERY.map(minute => midnight + minute * MINUTE);
  const slot = windows.findLast(time => time <= now);
  return {
    due: slot !== undefined && !within(check, slot, now),
    next: windows.find(time => time > now),
  };
}

/** An interrupted transaction leaves its last durable stage. */
export function recoveryPlan(attempt: SdeAttempt | null, now: number) {
  const midnight = Math.floor(now / DAY) * DAY;
  const primary = midnight + PRIMARY * MINUTE;
  const early = now < primary;
  const today = within(attempt, midnight, now);
  const checked = within(releaseCheck(attempt), midnight, now);
  // Hobby can deliver the primary up to 30 minutes early, before CCP publishes
  // the day's release. Only a check from 11:30 on can settle the day.
  const check = within(checked, primary, now);
  const { due, next } = recoveryWindows(check, midnight, now);

  const retryState = () => {
    if (isRunning(today, now)) return 'Running';
    if (early && !checked) return 'Scheduled';
    // From 11:30 an early check that finished is stale. One that died is not.
    return describeCheck(early || checked?.result === 'running' ? checked : check, due || next !== undefined);
  };
  const nextOpportunity = () => {
    // An open window accepts the next delivery until midnight.
    if (due) return now;
    if (early && today?.trigger !== 'primary') return primary;
    return next ?? primary + DAY;
  };
  return {
    due,
    attempts: today?.attempts ?? 0,
    retryState: retryState(),
    nextOpportunity: new Date(nextOpportunity()).toISOString(),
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
  return {
    ...identity,
    holder: row?.holder ?? null,
    plannerPending: row?.plannerPending ?? true,
    lastSuccess: attempt?.lastSuccess ?? null,
    startedAt: attempt?.startedAt ?? null,
    stage: attempt?.stage ?? null,
    reason: attempt?.reason ?? null,
    trigger: attempt?.trigger ?? null,
    releaseStatus: identity.held ? 'held' : attempt?.releaseStatus ?? null,
    retryState: plan.retryState,
    nextOpportunity: plan.nextOpportunity,
    attempts: plan.attempts,
  };
}

export type SdeOperations = Awaited<ReturnType<typeof getSdeOperations>>;
