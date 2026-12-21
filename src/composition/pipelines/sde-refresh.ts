import { rm } from 'node:fs/promises';
import type { SdePipelineSummary } from '@/data/eve-data/api-contract';
import {
  SDE_EVALUATED_RELEASE, SDE_INSTALLED_RELEASE, SDE_META_KEY_FINGERPRINT,
  SDE_META_KEY_VERSION, SDE_STATUS,
} from '@/data/eve-data/constants';
import { ExpiredSdeRelease } from '@/data/eve-data/http-download';
import { getSdeManifest, SdeUnavailable, type SdeManifest } from '@/data/eve-data/http-manifest';
import { runIngest, type IngestSummary } from '@/data/eve-data/ingest';
import { hasSdeData, publication, readSdeState, recordSdeState } from '@/data/eve-data/sde-state';
import { downloadSdeJsonl } from '@/data/eve-data/source';
import type { PostgresJsDb } from '@/lib/db-types';
import { runSdePipeline } from './sde-pipeline';

export interface RefreshOptions {
  force?: boolean;
  zip?: boolean;
  rawOnly?: boolean;
  bootstrap?: boolean;
  keepCache?: boolean;
  manifest?: SdeManifest;
  onPublishedChange?: () => void;
}

export interface RefreshResult {
  status: 'remote-unreachable' | 'deferred' | 'up-to-date' | 'acknowledged' | 'reingested';
  storedVersion: string | null;
  remoteVersion: string | null;
  manifest: SdeManifest | null;
  summary?: SdePipelineSummary;
  ingest?: IngestSummary;
}

type State = Awaited<ReturnType<typeof readSdeState>>;

function decide(state: State, manifest: SdeManifest, complete: boolean, options: RefreshOptions) {
  if (options.force || !complete || !state.build || !state.installed || !state.fingerprint) return 'import';
  if (state.fingerprint !== manifest.fingerprint) return options.bootstrap ? 'deferred' : 'import';
  if (state.evaluated !== manifest.release || state.status !== 'current' ||
      state.published !== manifest.release || state.latest !== manifest.build) return 'acknowledged';
  return 'up-to-date';
}

async function install(
  db: PostgresJsDb,
  manifest: SdeManifest | null,
  options: RefreshOptions,
) {
  // Network and validation finish before any destructive database operation.
  const files = await downloadSdeJsonl(manifest);
  try {
    return await db.transaction(async tx => {
      const summary = options.rawOnly ? undefined : await runSdePipeline(tx, files.paths);
      const ingest = summary?.ingest ?? await runIngest(tx, files.paths);
      if (!await hasSdeData(tx, options.rawOnly)) throw new Error('Incomplete SDE import');
      await recordSdeState(tx, {
        [SDE_META_KEY_VERSION]: files.build,
        [SDE_INSTALLED_RELEASE]: manifest?.release ?? 'zip',
        [SDE_META_KEY_FINGERPRINT]: manifest?.fingerprint ?? '',
        ...(manifest
          ? { ...publication(manifest, 'current'), [SDE_EVALUATED_RELEASE]: manifest.release }
          : { [SDE_STATUS]: 'unverified' }),
      });
      return { summary, ingest, remoteVersion: files.build };
    });
  } finally {
    if (options.keepCache) console.log('SDE extracts retained at', files.directory);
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
  const complete = await hasSdeData(db, options.rawOnly);
  const status = decide(state, manifest, complete, options);
  const result = { storedVersion: state.build, remoteVersion: manifest.build, manifest };
  if (status === 'up-to-date') return { ...result, status };
  if (status === 'acknowledged') {
    await recordSdeState(db, {
      ...publication(manifest, 'current'),
      [SDE_EVALUATED_RELEASE]: manifest.release,
    });
    // A withdrawal can clear an earlier pending/failed announcement.
    if (state.status !== 'current') options.onPublishedChange?.();
    return { ...result, status };
  }
  await recordSdeState(db, publication(manifest, 'pending'));
  options.onPublishedChange?.();
  if (status === 'deferred') return { ...result, status };
  try {
    const installed = await install(db, manifest, options);
    return { ...result, ...installed, status: 'reingested' };
  } catch (error) {
    await recordSdeState(db, publication(manifest, 'failed'));
    throw error;
  }
}

/** Callers hold the existing SDE advisory lock (or use a private CI database).
 * An expired release restarts the entire decision, never individual tables. */
export async function refreshSde(db: PostgresJsDb, options: RefreshOptions = {}): Promise<RefreshResult> {
  const state = await readSdeState(db);
  if (options.zip) {
    const result = await install(db, null, options);
    return { ...result, manifest: null, storedVersion: state.build, status: 'reingested' };
  }
  try {
    const manifest = options.manifest ?? await getSdeManifest();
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
