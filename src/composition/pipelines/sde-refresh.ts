import { rm } from 'node:fs/promises';
import type { SdePipelineSummary } from '@/data/eve-data/api-contract';
import {
  SDE_INSTALLED_RELEASE, SDE_META_KEY_FINGERPRINT,
  SDE_META_KEY_VERSION, SDE_STATUS,
} from '@/data/eve-data/constants';
import { ExpiredSdeRelease } from '@/data/eve-data/http-download';
import { getSdeManifest, SdeUnavailable, type SdeManifest } from '@/data/eve-data/http-manifest';
import { runIngest, type IngestSummary } from '@/data/eve-data/ingest';
import { decide, hasSdeData, publication, readSdeState, recordSdeState } from '@/data/eve-data/sde-state';
import { resolveNpcStationNames } from '@/data/eve-data/station-names';
import { downloadSdeJsonl } from '@/data/eve-data/source';
import type { PostgresJsDb } from '@/lib/db-types';
import { runSdePipeline } from './sde-pipeline';

export type RefreshOptions = {
  onPublishedChange?: () => void;
  keepCache?: boolean;
} & (
  | { policy?: 'automatic' | 'force' }
  | { policy: 'if-incomplete' }
  | { policy: 'seed'; manifest: SdeManifest; force: boolean }
);

export interface RefreshResult {
  status: 'remote-unreachable' | 'deferred' | 'up-to-date' | 'acknowledged' | 'reingested';
  storedVersion: string | null;
  remoteVersion: string | null;
  manifest: SdeManifest | null;
  summary?: SdePipelineSummary;
  ingest?: IngestSummary;
}

type State = Awaited<ReturnType<typeof readSdeState>>;

async function install(
  db: PostgresJsDb,
  manifest: SdeManifest | null,
  rawOnly: boolean,
  keepCache = false,
) {
  // Network and validation finish before any destructive database operation.
  const files = await downloadSdeJsonl(manifest);
  try {
    const start = Date.now();
    const installed = await db.transaction(async tx => {
      const summary = rawOnly ? undefined : await runSdePipeline(tx, files.paths);
      const ingest = summary?.ingest ?? await runIngest(tx, files.paths);
      if (!await hasSdeData(tx, rawOnly)) throw new Error('Incomplete SDE import');
      await recordSdeState(tx, {
        [SDE_META_KEY_VERSION]: files.build,
        [SDE_INSTALLED_RELEASE]: manifest?.release ?? 'zip',
        [SDE_META_KEY_FINGERPRINT]: manifest?.fingerprint ?? '',
        ...(manifest
          ? publication(manifest, 'current')
          : { [SDE_STATUS]: 'unverified' }),
      });
      return { summary, ingest, remoteVersion: files.build };
    });
    const { summary: outputs, ...result } = installed;
    if (!outputs) return { ...result, summary: undefined };
    // ESI and its best-effort writes must never hold the table locks or
    // turn an already committed release into a failed publication.
    const stationNames = await resolveNpcStationNames(db).catch(error => {
      console.warn('Station-name resolution skipped', error);
      return { resolved: 0 };
    });
    const summary = { ...outputs, stationNames, durationMs: Date.now() - start };
    return { ...result, summary };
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
    const installed = await install(db, manifest, rawOnly, options.keepCache);
    return { ...result, ...installed, status: 'reingested' };
  } catch (error) {
    await recordSdeState(db, publication(manifest, 'failed'));
    throw error;
  }
}

export async function installFromZip(db: PostgresJsDb, keepCache = false): Promise<RefreshResult> {
  const { build } = await readSdeState(db);
  const result = await install(db, null, false, keepCache);
  return { ...result, manifest: null, storedVersion: build, status: 'reingested' };
}

/** Callers hold the existing SDE advisory lock (or use a private CI database).
 * An expired release restarts the entire decision, never individual tables. */
export async function refreshSde(db: PostgresJsDb, options: RefreshOptions = {}): Promise<RefreshResult> {
  const state = await readSdeState(db);
  try {
    const manifest = options.policy === 'seed' ? options.manifest : await getSdeManifest();
    return await evaluateRelease(db, state, manifest, options);
  } catch (error) {
    if (error instanceof ExpiredSdeRelease) {
      const manifest = await getSdeManifest();
      return evaluateRelease(db, await readSdeState(db), manifest, options);
    }
    if (!(error instanceof SdeUnavailable) || !state.build) throw error;
    return { status: 'remote-unreachable', storedVersion: state.build, remoteVersion: null, manifest: null };
  }
}
