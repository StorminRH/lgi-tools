import { rm } from 'node:fs/promises';
import type { SdePipelineSummary } from '@/data/eve-data/api-contract';
import {
  SDE_BLOCKED_FINGERPRINT, SDE_INSTALLED_RELEASE, SDE_META_KEY_FINGERPRINT,
  SDE_META_KEY_VERSION, SDE_STATUS,
} from '@/data/eve-data/constants';
import { ExpiredSdeRelease } from '@/data/eve-data/http-download';
import { getSdeManifest, SdeUnavailable, type SdeManifest } from '@/data/eve-data/http-manifest';
import { runIngest, type IngestSummary } from '@/data/eve-data/ingest';
import { decide, hasSdeData, publication, readSdeState, recordSdeState } from '@/data/eve-data/sde-state';
import { resolveNpcStationNames } from '@/data/eve-data/station-names';
import { ensurePlannerAssets, prepareCandidate, publicationTimings, restoreCandidate } from './sde-publication';
import { parseUniverse } from '@/data/eve-data/universe';
import { downloadSdeJsonl } from '@/data/eve-data/source';
import { configureSdePublication } from '@/db/sde-session';
import type { PostgresJsDb } from '@/lib/db-types';
import { runSdePipeline, seedTrackedTypes } from './sde-pipeline';

export type RefreshOptions = {
  onPublishedChange?: () => void;
  onStage?: (stage: 'download' | 'prepare' | 'publish') => Promise<void>;
  keepCache?: boolean;
  /** When to give up on planner pages, as a performance.now() time. */
  plannerDeadline?: number;
} & (
  | { policy?: 'automatic' | 'force' }
  | { policy: 'if-incomplete' }
  | { policy: 'seed'; manifest: SdeManifest; force: boolean }
);

export interface RefreshResult {
  status: 'remote-unreachable' | 'held' | 'deferred' | 'up-to-date' | 'acknowledged' | 'reingested';
  storedVersion: string | null;
  remoteVersion: string | null;
  manifest: SdeManifest | null;
  summary?: SdePipelineSummary;
  ingest?: IngestSummary;
}

type State = Awaited<ReturnType<typeof readSdeState>>;

// Outside the publication transaction: the release is already live.
async function preparePlanner(db: PostgresJsDb, phaseMs: SdePipelineSummary['phaseMs'], deadline?: number) {
  const start = performance.now();
  await ensurePlannerAssets(db, deadline);
  phaseMs.planner = Math.round(performance.now() - start);
}

async function install(
  db: PostgresJsDb,
  manifest: SdeManifest | null,
  rawOnly: boolean,
  { keepCache = false, onStage, plannerDeadline }: Pick<RefreshOptions, 'keepCache' | 'onStage' | 'plannerDeadline'>,
) {
  // Network and validation finish before any destructive database operation.
  await onStage?.('download');
  const timer = publicationTimings();
  const files = await downloadSdeJsonl(manifest);
  timer.finish('download');
  try {
    const identity = {
      [SDE_META_KEY_VERSION]: files.build,
      [SDE_INSTALLED_RELEASE]: manifest?.release ?? 'zip',
      [SDE_META_KEY_FINGERPRINT]: manifest?.fingerprint ?? '',
    };
    const status = manifest ? publication(manifest, 'current') : { [SDE_STATUS]: 'unverified' };
    if (rawOnly) {
      // The CI sidecar owns a private, disposable database.
      return await db.transaction(async tx => {
        const ingest = await runIngest(tx, files.paths);
        if (!await hasSdeData(tx, true)) throw new Error('Incomplete SDE import');
        await recordSdeState(tx, { ...identity, ...status });
        return { ingest, remoteVersion: files.build };
      });
    }

    await onStage?.('prepare');
    const start = Date.now();
    const universe = await parseUniverse(files.paths);
    const namesStart = performance.now();
    const stationNames = await resolveNpcStationNames(db, universe.stations);
    // Part of `prepare`, reported alone because it waits on ESI.
    timer.phaseMs.names = Math.round(performance.now() - namesStart);
    // The stage must survive a killed publication transaction.
    await onStage?.('publish');
    const installed = await db.transaction(async tx => {
      await configureSdePublication(tx);
      const outputs = await prepareCandidate(tx, async () => {
        const prepared = await runSdePipeline(tx, files.paths, universe);
        await recordSdeState(tx, identity);
        return prepared;
      }, timer);
      const seed = await seedTrackedTypes(tx);
      await recordSdeState(tx, status);
      if (manifest && (await readSdeState(tx)).blocked === manifest.fingerprint) {
        await recordSdeState(tx, { [SDE_BLOCKED_FINGERPRINT]: '' });
      }
      return { ...outputs, seed, stationNames };
    });
    await preparePlanner(db, timer.phaseMs, plannerDeadline);
    const summary = { ...installed, phaseMs: timer.phaseMs, durationMs: Date.now() - start };
    return { summary, ingest: summary.ingest, remoteVersion: files.build };
  } finally {
    if (keepCache) console.log('SDE extracts retained at', files.directory);
    else await rm(files.directory, { recursive: true, force: true }).catch(error =>
      console.warn('Could not remove SDE extracts', error));
  }
}

async function evaluateRelease(
  db: PostgresJsDb,
  state: State,
  manifest: SdeManifest,
  options: RefreshOptions,
): Promise<RefreshResult> {
  const rawOnly = options.policy === 'seed';
  const complete = await hasSdeData(db, rawOnly);
  const force = rawOnly ? options.force : options.policy === 'force';
  const action = force ? 'import' : decide(state, manifest, complete);
  const result = { storedVersion: state.build, remoteVersion: manifest.build, manifest };
  if (complete && !force && state.blocked === manifest.fingerprint) {
    if (state.published !== manifest.release || state.status !== 'held') {
      await recordSdeState(db, publication(manifest, 'held'));
      options.onPublishedChange?.();
    }
    return { ...result, status: 'held' };
  }
  if (action === 'skip') return { ...result, status: 'up-to-date' };
  if (action === 'acknowledge') {
    await recordSdeState(db, publication(manifest, 'current'));
    // A withdrawal can clear an earlier pending/failed announcement.
    if (state.status !== 'current') options.onPublishedChange?.();
    return { ...result, status: 'acknowledged' };
  }
  await recordSdeState(db, publication(manifest, 'pending'));
  options.onPublishedChange?.();
  if (options.policy === 'if-incomplete' && complete) return { ...result, status: 'deferred' };
  try {
    const installed = await install(db, manifest, rawOnly, options);
    return { ...result, ...installed, status: 'reingested' };
  } catch (error) {
    await recordSdeState(db, publication(manifest, 'failed'));
    throw error;
  }
}

/** Invoked by the same locked manual path. Never fetch CCP during rollback. */
export async function rollbackSde(db: PostgresJsDb, plannerDeadline?: number) {
  const restored = await db.transaction(async tx => {
    await configureSdePublication(tx);
    const phaseMs = await restoreCandidate(tx);
    const seed = await seedTrackedTypes(tx);
    const { build, installed, blocked } = await readSdeState(tx);
    return { status: 'rolled-back', build, installed, blocked, seed, phaseMs };
  });
  await preparePlanner(db, restored.phaseMs, plannerDeadline);
  return restored;
}

export async function installFromZip(db: PostgresJsDb, keepCache = false): Promise<RefreshResult> {
  const { build } = await readSdeState(db);
  const result = await install(db, null, false, { keepCache });
  return { ...result, manifest: null, storedVersion: build, status: 'reingested' };
}

/** Callers hold the existing SDE advisory lock (or use a private CI database).
 * An expired release restarts the entire decision, never individual tables. */
export async function refreshSde(db: PostgresJsDb, options: RefreshOptions = {}): Promise<RefreshResult> {
  const state = await readSdeState(db);
  try {
    const manifest = options.policy === 'seed' ? options.manifest : await getSdeManifest();
    return await evaluateRelease(db, state, manifest, options).catch(async error => {
      if (!(error instanceof ExpiredSdeRelease)) throw error;
      const fresh = await getSdeManifest();
      return evaluateRelease(db, await readSdeState(db), fresh, options);
    });
  } catch (error) {
    if (!(error instanceof SdeUnavailable) || !state.build) throw error;
    return { status: 'remote-unreachable', storedVersion: state.build, remoteVersion: null, manifest: null };
  }
}
