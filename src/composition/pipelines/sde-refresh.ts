import { randomBytes } from 'node:crypto';
import { rm } from 'node:fs/promises';
import type { SdePipelineSummary } from '@/data/eve-data/api-contract';
import {
  SDE_ASSET_IDENTITY, SDE_BLOCKED_FINGERPRINT, SDE_GENERATION, SDE_INSTALLED_RELEASE, SDE_META_KEY_FINGERPRINT,
  SDE_META_KEY_VERSION, SDE_STATUS,
} from '@/data/eve-data/constants';
import { ExpiredSdeRelease } from '@/data/eve-data/http-download';
import { getSdeManifest, SdeUnavailable, type SdeManifest } from '@/data/eve-data/http-manifest';
import { classifySdeFailure, SdeSuperseded } from '@/data/eve-data/sde-failure';
import { getSdeMetaValue } from '@/data/eve-data/meta';
import { runIngest, type IngestSummary } from '@/data/eve-data/ingest';
import { decide, hasSdeData, publication, readSdeState, recordSdeState, recordSdeStatus } from '@/data/eve-data/sde-state';
import { resolveNpcStationNames } from '@/data/eve-data/station-names';
import { ensurePlannerAssets, prepareCandidate, publicationTimings, restoreCandidate } from './sde-publication';
import { parseUniverse } from '@/data/eve-data/universe';
import { downloadSdeJsonl } from '@/data/eve-data/source';
import { configureSdePublication, withSdeWrite } from '@/db/sde-session';
import type { PostgresJsDb } from '@/lib/db-types';
import { runSdePipeline, seedTrackedTypes } from './sde-pipeline';
import { reportFailure } from '@/lib/failure-report';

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
  since: string | null,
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
      // Atlas URLs are immutable, and nothing a ZIP carries identifies its content.
      [SDE_ASSET_IDENTITY]: manifest ? '' : randomBytes(6).toString('hex'),
    };
    const status = manifest ? publication(manifest, 'current') : { [SDE_STATUS]: 'unverified' };
    if (rawOnly) {
      // The CI sidecar owns a private, disposable database.
      return await db.transaction(async tx => {
        const ingest = await runIngest(tx, files.paths);
        if (!await hasSdeData(tx, true)) throw new Error('Incomplete SDE import');
        await recordSdeState(tx, identity);
        await recordSdeStatus(tx, status);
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
      }, { timer, since });
      const seed = await seedTrackedTypes(tx);
      await recordSdeStatus(tx, status);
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
      reportFailure('sde', 'extract removal', error));
  }
}

type Ruling = {
  status: Exclude<RefreshResult['status'], 'remote-unreachable' | 'reingested'> | 'import';
  /** The publication status to record, when it changes. */
  record?: 'held' | 'current' | 'pending';
  /** Whether readers of the published status have something new to see. */
  announce?: boolean;
};

function rule(state: State, manifest: SdeManifest, complete: boolean, options: RefreshOptions): Ruling {
  const force = options.policy === 'seed' ? options.force : options.policy === 'force';
  if (complete && !force && state.blocked === manifest.fingerprint) {
    const known = state.published === manifest.release && state.status === 'held';
    return known ? { status: 'held' } : { status: 'held', record: 'held', announce: true };
  }
  const action = force ? 'import' : decide(state, manifest, complete);
  if (action === 'skip') return { status: 'up-to-date' };
  // A withdrawal can clear an earlier pending/failed announcement.
  if (action === 'acknowledge') return { status: 'acknowledged', record: 'current', announce: state.status !== 'current' };
  const status = options.policy === 'if-incomplete' && complete ? 'deferred' : 'import';
  return { status, record: 'pending', announce: true };
}

/** Rules on the manifest against the installation it was fetched for. A writer
 * since then may have installed a newer one. `since` is that installation's
 * generation, which publication checks again once it holds the lock. */
function ruleOnRelease(db: PostgresJsDb, manifest: SdeManifest, since: string | null, options: RefreshOptions) {
  return withSdeWrite(db, async tx => {
    if (await getSdeMetaValue(tx, SDE_GENERATION) !== since) throw new SdeSuperseded();
    const state = await readSdeState(tx);
    const ruling = rule(state, manifest, await hasSdeData(tx, options.policy === 'seed'), options);
    if (ruling.record) await recordSdeStatus(tx, publication(manifest, ruling.record));
    return { ...ruling, storedVersion: state.build };
  });
}

function recordFailure(db: PostgresJsDb, manifest: SdeManifest) {
  return withSdeWrite(db, async tx => {
    const { status, published } = await readSdeState(tx);
    // A rollback or another import may have settled the status since.
    if (status !== 'pending' || published !== manifest.release) return;
    await recordSdeStatus(tx, publication(manifest, 'failed'));
  });
}

async function evaluateRelease(db: PostgresJsDb, options: RefreshOptions, known?: SdeManifest): Promise<RefreshResult> {
  const since = await getSdeMetaValue(db, SDE_GENERATION);
  const manifest = known ?? await getSdeManifest();
  const { status, announce, storedVersion } = await ruleOnRelease(db, manifest, since, options);
  if (announce) options.onPublishedChange?.();
  const result = { storedVersion, remoteVersion: manifest.build, manifest };
  if (status !== 'import') return { ...result, status };
  try {
    const installed = await install(db, manifest, options.policy === 'seed', since, options);
    return { ...result, ...installed, status: 'reingested' };
  } catch (error) {
    // The import's own error decides what happens next, whatever recording it does.
    await recordFailure(db, manifest).catch((failure: unknown) =>
      reportFailure('sde', 'failed import record', failure));
    throw error;
  }
}

/** Never fetch CCP during rollback. `confirmed` is the generation an operator
 * agreed to replace. Another writer can get in before this takes the lock. */
export async function rollbackSde(
  db: PostgresJsDb,
  { plannerDeadline, confirmed }: { plannerDeadline?: number; confirmed?: string } = {},
) {
  const restored = await withSdeWrite(db, async tx => {
    if (confirmed !== undefined && (await getSdeMetaValue(tx, SDE_GENERATION) ?? '0') !== confirmed) throw new SdeSuperseded();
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
  const since = await getSdeMetaValue(db, SDE_GENERATION);
  const result = await install(db, null, false, since, { keepCache });
  return { ...result, manifest: null, storedVersion: build, status: 'reingested' };
}

/** Takes the ingest lock itself, to rule on the release and again to publish
 * it, and never while it downloads, asks ESI or validates. An expired release
 * or an installation changed meanwhile restarts the entire decision once,
 * never individual tables. */
export async function refreshSde(db: PostgresJsDb, options: RefreshOptions = {}): Promise<RefreshResult> {
  const { build } = await readSdeState(db);
  try {
    const known = options.policy === 'seed' ? options.manifest : undefined;
    return await evaluateRelease(db, options, known).catch(error => {
      if (!(error instanceof ExpiredSdeRelease || error instanceof SdeSuperseded)) throw error;
      return evaluateRelease(db, options);
    });
  } catch (error) {
    if (!(error instanceof SdeUnavailable) || !build) throw error;
    return { status: 'remote-unreachable', storedVersion: build, remoteVersion: null, manifest: null };
  }
}
