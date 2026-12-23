import { createHash } from 'node:crypto';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi, type Mock } from 'vitest';
import { SDE_GENERATION, SDE_META_KEY_FINGERPRINT, SDE_META_KEY_TREE_HASH, SDE_META_KEY_VERSION, SDE_STATUS_REVISION } from '@/data/eve-data/constants';
import { ExpiredSdeRelease } from '@/data/eve-data/http-download';
import { parseSdeManifest, SdeUnavailable, type SdeManifest } from '@/data/eve-data/http-manifest';
import { InvalidSdeCandidate, SdeSuperseded } from '@/data/eve-data/sde-failure';
import { readSdeAttempt, saveSdeAttempt } from '@/data/eve-data/sde-operations';
import { readSdeVersion } from '@/data/eve-data/meta';
import { eveDataMeta } from '@/data/eve-data/schema';
import { bumpSdeGeneration, decide, readSdeState, recordSdeState } from '@/data/eve-data/sde-state';
import { SDE_JSONL_NAMES, SDE_REFERENCE_TABLES } from '@/data/eve-data/sde-tables';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import { ADVISORY_LOCKS } from '@/db/lock-keys';
import { silenceConsolePrefixes } from '@/lib/__tests__/console-tags';
import type { AnyPgDb, PostgresJsDb } from '@/lib/db-types';
import { setFailureSink, type FailureReport } from '@/lib/failure-report';
import { runSdeCheck } from './sde-recovery';
import { installFromZip, refreshSde, rollbackSde, type RefreshOptions, type RefreshResult } from './sde-refresh';

const mocks = vi.hoisted(() => ({
  getSdeManifest: vi.fn(),
  downloadSdeJsonl: vi.fn(),
  hasSdeData: vi.fn(),
  runSdePipeline: vi.fn(),
  stationNames: vi.fn(),
  seed: vi.fn(),
  validate: vi.fn(),
  assets: vi.fn(),
  planner: vi.fn(),
  runIngest: vi.fn(),
  onPublishedChange: vi.fn(),
}));

// Test files share one database, and an advisory lock covers all of it.
vi.mock('@/db/lock-keys', () => ({ ADVISORY_LOCKS: { sdeIngest: 918_273_701 } }));
vi.mock('@/data/eve-data/http-manifest', async importOriginal => ({
  ...await importOriginal<typeof import('@/data/eve-data/http-manifest')>(),
  getSdeManifest: mocks.getSdeManifest,
}));
vi.mock('@/data/eve-data/sde-state', async importOriginal => ({
  ...await importOriginal<typeof import('@/data/eve-data/sde-state')>(),
  hasSdeData: mocks.hasSdeData,
}));
vi.mock('@/data/eve-data/source', () => ({ downloadSdeJsonl: mocks.downloadSdeJsonl }));
vi.mock('@/data/eve-data/ingest', () => ({ runIngest: mocks.runIngest }));
vi.mock('@/data/eve-data/station-names', () => ({
  resolveNpcStationNames: mocks.stationNames, planStationNames: async () => null,
}));
vi.mock('@/data/eve-data/universe', () => ({ parseUniverse: async () => ({ stations: [] }) }));
vi.mock('@/data/eve-data/sde-validation', () => ({ validateSde: mocks.validate }));
vi.mock('@/features/industry-planner/prepared-blueprints', () => ({ prepareBlueprints: mocks.planner }));
vi.mock('@/data/eve-data/universe-assets', () => ({ prepareUniverseAssets: mocks.assets }));
vi.mock('./sde-invalidation', () => ({ drainSdeInvalidation: vi.fn() }));
vi.mock('@/lib/cache-expiry', () => ({ expireNow: vi.fn() }));
vi.mock('./sde-pipeline', () => ({
  runSdePipeline: mocks.runSdePipeline, seedTrackedTypes: mocks.seed,
  summarizeMarketPricesRowCount: async () => ({ total: 1, priced: 0 }),
}));

const harness = await createDbTestHarness({
  schema: 'test_sde_refresh',
  tables: [
    ...SDE_REFERENCE_TABLES, 'blueprint_trees', 'blueprint_flat_materials',
    'eve_data_meta', 'sde_universe_assets', 'sde_rollback_data',
  ],
  resetBetweenTests: 'delete',
});

function manifest(release: string, buildNumber: number, typeVersion: string) {
  return parseSdeManifest({
    release, buildNumber,
    tables: Object.fromEntries(SDE_JSONL_NAMES.map(name => [name, {
      version: name === 'types' ? typeVersion : name,
      jsonl: { url: `https://sde.evetech.net/tranquility/${release}/${name}.jsonl` },
    }])),
  });
}

const stationNames = { carried: 5, resolved: 2, unresolved: 1, batches: { answered: 1, failed: 0, skipped: 0 } };
const initial = manifest('20261217T111834Z', 3857798, 'v1');
const changed = manifest('20261218T111834Z', 3857798, 'v2');
const equivalent = manifest('20261219T111834Z', 3857800, 'v1');

function refresh(options: RefreshOptions = {}): Promise<RefreshResult> {
  return refreshSde(harness.db as PostgresJsDb, { onPublishedChange: mocks.onPublishedChange, ...options });
}

/** Whether another session could take the ingest lock right now. */
async function lockIsFree() {
  return harness.db.transaction(async tx => {
    const [row] = await tx.execute(sql`SELECT pg_try_advisory_xact_lock(${ADVISORY_LOCKS.sdeIngest}) AS free`);
    return row?.free === true;
  });
}

async function meta(key: string) {
  const [row] = await harness.db.select().from(eveDataMeta).where(eq(eveDataMeta.key, key));
  return row;
}

async function seedInstalled() {
  mocks.getSdeManifest.mockResolvedValueOnce(initial);
  await refresh();
  vi.clearAllMocks();
}

const current = {
  blocked: undefined,
  build: initial.build, installed: initial.release, fingerprint: initial.fingerprint,
  published: initial.release, status: 'current', latest: initial.build,
};

it.each([
  ['incomplete data', current, initial, false, 'import'],
  ['missing build', { ...current, build: null }, initial, true, 'import'],
  ['missing installed identity', { ...current, installed: undefined }, initial, true, 'import'],
  ['missing fingerprint', { ...current, fingerprint: undefined }, initial, true, 'import'],
  ['unverified ZIP', { ...current, fingerprint: '', status: 'unverified' }, initial, true, 'import'],
  ['same build, changed tables', current, changed, true, 'import'],
  ['retry failed change', { ...current, published: changed.release, status: 'failed' }, changed, true, 'import'],
  ['new equivalent release', current, equivalent, true, 'acknowledge'],
  ['withdrawn change', { ...current, status: 'pending' }, initial, true, 'acknowledge'],
  ['failed check recovered', { ...current, status: 'failed' }, initial, true, 'acknowledge'],
  ['display build differs', { ...current, latest: '1' }, initial, true, 'skip'],
  ['already current', current, initial, true, 'skip'],
] as const)('decides on %s', (_, state, release, complete, expected) => {
  expect(decide(state, release, complete)).toBe(expected);
});

describe.skipIf(!harness.reachable)('scheduled and bootstrap SDE decisions', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    mocks.getSdeManifest.mockResolvedValue(initial);
    mocks.hasSdeData.mockResolvedValue(true);
    mocks.downloadSdeJsonl.mockImplementation(async (release: SdeManifest | null) => ({
      directory: await mkdtemp(join(tmpdir(), 'sde-refresh-test-')),
      paths: Object.fromEntries(SDE_JSONL_NAMES.map(name => [name, release?.tables[name].url ?? name])),
      build: release?.build ?? initial.build,
    }));
    mocks.stationNames.mockResolvedValue(stationNames);
    mocks.runSdePipeline.mockResolvedValue({ ingest: { typesWritten: 10 } });
  });

  afterEach(() => { vi.useRealTimers(); });

  it.each([['primary', 'cron:sde'], ['recovery', 'cron:sde'], ['retry', 'sde']] as const)('counts a failed %s check against %s, on one shared record', async (trigger, scope) => {
    const db = harness.db as PostgresJsDb;
    await seedInstalled();
    const sink = vi.fn(async (_report: FailureReport) => {});
    setFailureSink(sink);
    onTestFinished(() => setFailureSink(null));
    mocks.getSdeManifest.mockResolvedValue(changed);
    mocks.validate.mockRejectedValueOnce(Object.assign(new Error('DB shutdown'), { code: '57P01' }));
    vi.setSystemTime('2026-12-20T12:05:00Z');
    await runSdeCheck(db, trigger);
    expect(sink.mock.calls.map(([report]) => [report.scope, report.step])).toEqual([[scope, 'publish']]);
    expect(await readSdeAttempt(db)).toMatchObject({ trigger, result: 'retryable', attempts: 1 });
  });

  it.each(['retryable', 'running'] as const)('publishes 20 minutes late after a %s primary and survives a lost completion record', async result => {
    const db = harness.db as PostgresJsDb;
    await seedInstalled();
    mocks.getSdeManifest.mockResolvedValue(changed);
    vi.setSystemTime('2026-12-20T11:30:00Z');
    mocks.validate.mockRejectedValueOnce(Object.assign(new Error('DB shutdown'), { code: '57P01' }));
    expect((await runSdeCheck(db, 'primary')).failure).toMatchObject({ retryable: expect.any(Boolean) });
    const failed = await readSdeAttempt(db);
    expect(failed).toMatchObject({ result: 'retryable', stage: 'publish', attempts: 1 });
    expect((await readSdeState(db)).installed).toBe(initial.release);

    // The interrupted variant never reached its catch/finally block.
    if (result === 'running') await saveSdeAttempt(db, { ...failed!, result, reason: null });
    vi.setSystemTime('2026-12-20T12:05:00Z');
    expect((await runSdeCheck(db, 'recovery')).outcome).toBe('reingested');
    expect((await readSdeState(db)).installed).toBe(changed.release);
    expect(mocks.seed).toHaveBeenCalledOnce();

    const completed = await readSdeAttempt(db);
    await saveSdeAttempt(db, { ...completed!, result: 'running', stage: 'publish' });
    // Nothing tells a lost record from a live run until its time limit has passed.
    expect((await runSdeCheck(db, 'recovery')).outcome).toBe('busy');
    vi.setSystemTime('2026-12-20T12:11:00Z');
    expect((await runSdeCheck(db, 'recovery')).outcome).toBe('skipped');
    vi.setSystemTime('2026-12-20T12:15:00Z');
    expect((await runSdeCheck(db, 'recovery')).outcome).toBe('up-to-date');
    expect(mocks.downloadSdeJsonl).toHaveBeenCalledTimes(2);
    expect(mocks.seed).toHaveBeenCalledOnce();
    vi.setSystemTime('2026-12-20T13:15:00Z');
    expect((await runSdeCheck(db, 'recovery')).outcome).toBe('skipped');
    expect(mocks.getSdeManifest).toHaveBeenCalledTimes(3);
  });

  it('retries an unknown error, then stops on a failed candidate check', async () => {
    const db = harness.db as PostgresJsDb;
    await seedInstalled();
    mocks.getSdeManifest.mockRejectedValueOnce(new Error('private detail')).mockResolvedValue(changed);
    vi.setSystemTime('2026-12-20T11:30:00Z');
    expect((await runSdeCheck(db, 'primary')).telemetry).toMatchObject({
      result: 'retryable', reason: 'Unexpected SDE failure', retryState: 'Retry pending',
    });
    mocks.validate.mockRejectedValueOnce(new InvalidSdeCandidate('gate pairs'));
    vi.setSystemTime('2026-12-20T12:05:00Z');
    expect((await runSdeCheck(db, 'recovery')).telemetry).toMatchObject({
      result: 'blocked', retryState: 'Needs attention', attempts: 2,
    });
    vi.setSystemTime('2026-12-20T12:35:00Z');
    expect((await runSdeCheck(db, 'recovery')).outcome).toBe('skipped');
    expect((await readSdeState(db)).installed).toBe(initial.release);
  });

  it('reports all publication phases and skips download and retention during restore', async () => {
    await seedInstalled();
    const { summary } = await refresh({ policy: 'force' });
    const phases = {
      download: expect.any(Number), names: expect.any(Number), prepare: expect.any(Number), validate: expect.any(Number),
      assets: expect.any(Number), retain: expect.any(Number), replace: expect.any(Number),
      planner: expect.any(Number),
    };
    expect(summary?.phaseMs).toEqual(phases);
    const restored = await rollbackSde(harness.db as PostgresJsDb);
    expect(mocks.planner).toHaveBeenCalledTimes(2);
    expect(restored.phaseMs).toEqual({ ...phases, download: 0, retain: 0 });
  });

  it('bootstraps an empty database, skips a repeat and repairs missing outputs on the same release', async () => {
    mocks.hasSdeData.mockResolvedValueOnce(false);
    expect((await refresh({ policy: 'if-incomplete' })).status).toBe('reingested');
    expect((await refresh()).status).toBe('up-to-date');
    expect(mocks.runSdePipeline).toHaveBeenCalledOnce();
    expect(mocks.onPublishedChange).toHaveBeenCalledOnce();

    mocks.hasSdeData.mockResolvedValueOnce(false);
    expect((await refresh({ policy: 'if-incomplete' })).status).toBe('reingested');
    expect(mocks.runSdePipeline).toHaveBeenCalledTimes(2);
    expect(mocks.getSdeManifest).toHaveBeenCalledTimes(3);
  });

  it('defers a complete legacy installation until the scheduled check verifies it once', async () => {
    await recordSdeState(harness.db, { [SDE_META_KEY_VERSION]: initial.build });
    const before = await meta(SDE_META_KEY_VERSION);
    expect((await refresh({ policy: 'if-incomplete' })).status).toBe('deferred');
    expect(await meta(SDE_META_KEY_VERSION)).toEqual(before);
    expect(await readSdeState(harness.db)).toMatchObject({ status: 'pending', installed: undefined });
    expect(mocks.downloadSdeJsonl).not.toHaveBeenCalled();
    expect((await refresh()).status).toBe('reingested');
    expect((await refresh()).status).toBe('up-to-date');
    expect(mocks.runSdePipeline).toHaveBeenCalledOnce();
    expect(await readSdeState(harness.db)).toMatchObject({
      build: initial.build, installed: initial.release,
      fingerprint: initial.fingerprint, status: 'current',
    });
    expect(mocks.downloadSdeJsonl).toHaveBeenCalledWith(initial);
  });

  it('acknowledges an equivalent release without touching the installed build, import time or caches', async () => {
    await seedInstalled();
    const before = await meta(SDE_META_KEY_VERSION);
    const shown = await meta(SDE_STATUS_REVISION);
    mocks.getSdeManifest.mockResolvedValue(equivalent);
    expect((await refresh()).status).toBe('acknowledged');
    expect((await refresh()).status).toBe('up-to-date');
    expect(await meta(SDE_STATUS_REVISION)).toEqual(shown);
    expect(await meta(SDE_META_KEY_VERSION)).toEqual(before);
    expect(await readSdeState(harness.db)).toMatchObject({
      installed: initial.release, latest: equivalent.build,
      published: equivalent.release, status: 'current',
    });
    expect(mocks.downloadSdeJsonl).not.toHaveBeenCalled();
    expect(mocks.onPublishedChange).not.toHaveBeenCalled();
  });

  it('leaves a changed table pending at bootstrap and fully imports it at the next check despite equal builds', async () => {
    await seedInstalled();
    mocks.getSdeManifest.mockResolvedValue(changed);
    expect((await refresh({ policy: 'if-incomplete' })).status).toBe('deferred');
    expect(mocks.downloadSdeJsonl).not.toHaveBeenCalled();
    expect(await readSdeState(harness.db)).toMatchObject({
      installed: initial.release, status: 'pending', published: changed.release,
    });

    expect((await refresh()).status).toBe('reingested');
    expect(mocks.runSdePipeline).toHaveBeenCalledOnce();
    expect(Object.keys(mocks.runSdePipeline.mock.calls[0]![1])).toEqual(SDE_JSONL_NAMES);
    expect(await readSdeState(harness.db)).toMatchObject({
      installed: changed.release, fingerprint: changed.fingerprint, status: 'current',
    });
  });

  it('resolves names before opening the import transaction and registers prices after validation', async () => {
    const result = await refresh();
    expect(result.summary?.stationNames).toEqual(stationNames);
    expect(mocks.stationNames).toHaveBeenCalledBefore(mocks.runSdePipeline);
    expect(mocks.validate).toHaveBeenCalledBefore(mocks.assets);
    expect(mocks.assets).toHaveBeenCalledBefore(mocks.seed);
    expect(mocks.seed).toHaveBeenCalledBefore(mocks.planner);
  });

  it('holds the ingest lock only to write: never to download, ask for names, import or validate', async () => {
    const db = harness.db as PostgresJsDb;
    const free: Record<string, boolean> = {};
    const watch = (step: string, mock: Mock) => {
      const work = mock.getMockImplementation() ?? (async () => undefined);
      mock.mockImplementation(async (...args: unknown[]) => {
        free[step] = await lockIsFree();
        return work(...args);
      });
    };
    watch('manifest', mocks.getSdeManifest);
    watch('download', mocks.downloadSdeJsonl);
    watch('names', mocks.stationNames);
    watch('import', mocks.runSdePipeline);
    watch('validate', mocks.validate);
    watch('assets', mocks.assets);
    watch('publish', mocks.seed);
    watch('planner', mocks.planner);
    vi.setSystemTime('2026-12-20T11:30:00Z');
    expect((await runSdeCheck(db, 'primary')).outcome).toBe('reingested');
    expect(free).toEqual({
      manifest: true, download: true, names: true, import: true, validate: true, assets: true, publish: false, planner: false,
    });
    expect(await lockIsFree()).toBe(true);
  });

  it('lets a rollback made during the download win over the import it rejects', async () => {
    const db = harness.db as PostgresJsDb;
    await seedInstalled();
    mocks.getSdeManifest.mockResolvedValue(changed);
    await refresh();
    // The installation needs a repair, and is rolled back while that downloads.
    const download = mocks.downloadSdeJsonl.getMockImplementation()!;
    mocks.downloadSdeJsonl.mockImplementationOnce(async release => {
      await rollbackSde(db);
      return download(release);
    });
    mocks.hasSdeData.mockResolvedValueOnce(false);

    expect((await refresh()).status).toBe('held');
    expect(mocks.downloadSdeJsonl).toHaveBeenCalledTimes(2);
    expect(await readSdeState(db)).toMatchObject({
      installed: initial.release, status: 'held', blocked: changed.fingerprint,
    });
  });

  it('discards an import another writer overtook, then decides and imports again from the new state', async () => {
    const db = harness.db as PostgresJsDb;
    await seedInstalled();
    mocks.getSdeManifest.mockResolvedValue(changed);
    mocks.validate.mockImplementationOnce(async () => { await bumpSdeGeneration(db); });
    expect((await refresh()).status).toBe('reingested');
    expect(mocks.runSdePipeline).toHaveBeenCalledTimes(2);
    expect(mocks.seed).toHaveBeenCalledOnce();
    expect(await readSdeState(db)).toMatchObject({ installed: changed.release, status: 'current' });

    // Overtaken again and again, it gives up and leaves the installation alone.
    mocks.validate.mockImplementation(async () => { await bumpSdeGeneration(db); });
    await expect(refresh({ policy: 'force' })).rejects.toBeInstanceOf(SdeSuperseded);
    expect(mocks.runSdePipeline).toHaveBeenCalledTimes(4);
    expect(await readSdeState(db)).toMatchObject({ installed: changed.release, status: 'failed' });
  });

  it('asks CCP again when another writer installs a newer release while the manifest is being read', async () => {
    await seedInstalled();
    mocks.getSdeManifest.mockImplementationOnce(async () => {
      mocks.getSdeManifest.mockResolvedValue(changed);
      await refresh();
      return initial;
    });
    expect((await refresh()).status).toBe('up-to-date');
    expect(mocks.downloadSdeJsonl).toHaveBeenCalledOnce();
    expect(await readSdeState(harness.db)).toMatchObject({ installed: changed.release, status: 'current' });
  });

  it('still restarts an expired release when its failure cannot be recorded', async () => {
    await seedInstalled();
    mocks.getSdeManifest.mockResolvedValue(changed);
    mocks.downloadSdeJsonl.mockRejectedValueOnce(new ExpiredSdeRelease());
    const warn = silenceConsolePrefixes('warn', ['[sde] could not record the failed import']);
    await harness.db.execute(sql`ALTER TABLE eve_data_meta ADD CONSTRAINT no_failed CHECK (value <> 'failed')`);
    try {
      expect((await refresh()).status).toBe('reingested');
    } finally {
      await harness.db.execute(sql`ALTER TABLE eve_data_meta DROP CONSTRAINT no_failed`);
      warn.mockRestore();
    }
  });

  it('imports once when two checks start together, and turns a third run away while one is going', async () => {
    const db = harness.db as PostgresJsDb;
    vi.setSystemTime('2026-12-20T11:30:00Z');
    const outcomes = await Promise.all([runSdeCheck(db, 'primary'), runSdeCheck(db, 'retry')]);
    expect(outcomes.map(({ outcome }) => outcome).sort()).toEqual(['busy', 'reingested']);
    expect(mocks.downloadSdeJsonl).toHaveBeenCalledOnce();
    expect(await readSdeAttempt(db)).toMatchObject({ attempts: 1, result: 'complete' });
  });

  it('leaves the status another import settled when this one fails', async () => {
    const db = harness.db as PostgresJsDb;
    await seedInstalled();
    mocks.getSdeManifest.mockResolvedValue(changed);
    mocks.downloadSdeJsonl.mockImplementationOnce(async () => {
      await refresh();
      throw new Error('late failure');
    });
    await expect(refresh()).rejects.toThrow('late failure');
    expect(await readSdeState(db)).toMatchObject({ installed: changed.release, status: 'current' });
  });

  it.each(['validate', 'assets', 'seed'] as const)('keeps the installed release when %s fails', async stage => {
    await seedInstalled();
    const before = await meta(SDE_META_KEY_VERSION);
    mocks.getSdeManifest.mockResolvedValue(changed);
    mocks[stage].mockRejectedValueOnce(new Error(stage));
    await expect(refresh()).rejects.toThrow(stage);
    expect(await meta(SDE_META_KEY_VERSION)).toEqual(before);
    expect((await readSdeState(harness.db)).installed).toBe(initial.release);
    expect((await refresh()).status).toBe('reingested');
  });

  it('publishes and rolls back when planner pages fail, then repairs them on a run with no check due', async () => {
    const db = harness.db as PostgresJsDb;
    await seedInstalled();
    const error = silenceConsolePrefixes('error', ['[sde] planner preparation failed']);
    mocks.getSdeManifest.mockResolvedValue(changed);
    mocks.planner.mockRejectedValue(new Error('unusual blueprint'));
    vi.setSystemTime('2026-12-20T11:30:00Z');
    expect(await runSdeCheck(db, 'primary')).toMatchObject({ outcome: 'reingested' });
    expect(await readSdeState(db)).toMatchObject({ installed: changed.release, status: 'current' });
    expect((await rollbackSde(db)).installed).toBe(initial.release);
    error.mockRestore();

    mocks.planner.mockResolvedValueOnce(true).mockResolvedValue(false);
    const before = Number((await meta(SDE_GENERATION))?.value);
    vi.setSystemTime('2026-12-20T11:45:00Z');
    expect(await runSdeCheck(db, 'recovery')).toMatchObject({ outcome: 'skipped', workDone: true });
    expect(Number((await meta(SDE_GENERATION))?.value)).toBe(before + 1);
    expect(await runSdeCheck(db, 'recovery')).toMatchObject({ outcome: 'skipped', workDone: false });
    expect(Number((await meta(SDE_GENERATION))?.value)).toBe(before + 1);
  });

  it('rolls back without CCP and holds the rejected content even if republished', async () => {
    await seedInstalled();
    const before = await meta(SDE_META_KEY_VERSION);
    mocks.getSdeManifest.mockResolvedValue(changed);
    await refresh();
    vi.clearAllMocks();
    await rollbackSde(harness.db as PostgresJsDb);
    expect(mocks.getSdeManifest).not.toHaveBeenCalled();
    expect(await meta(SDE_META_KEY_VERSION)).toEqual(before);
    expect((await refresh()).status).toBe('held');
    mocks.getSdeManifest.mockResolvedValue({ ...changed, release: equivalent.release });
    expect((await refresh({ policy: 'if-incomplete' })).status).toBe('held');
    expect(mocks.downloadSdeJsonl).not.toHaveBeenCalled();
    expect((await refresh({ policy: 'force' })).status).toBe('reingested');
    expect((await refresh()).status).toBe('up-to-date');
  });

  it('keeps holding rejected content through a ZIP import and a second rollback', async () => {
    const db = harness.db as PostgresJsDb;
    await seedInstalled();
    mocks.getSdeManifest.mockResolvedValue(changed);
    await refresh();
    await rollbackSde(db);
    await installFromZip(db);
    expect((await rollbackSde(db)).installed).toBe(initial.release);
    expect(await readSdeState(db)).toMatchObject({ blocked: changed.fingerprint, status: 'held' });
    vi.clearAllMocks();
    expect((await refresh()).status).toBe('held');
    expect(mocks.downloadSdeJsonl).not.toHaveBeenCalled();
    expect((await refresh({ policy: 'force' })).status).toBe('reingested');
    expect(await readSdeState(db)).toMatchObject({ blocked: '', installed: changed.release });
  });

  it('names each ZIP installation of a build separately and restores the name with it', async () => {
    const db = harness.db as PostgresJsDb;
    await seedInstalled();
    const identity = async () => {
      const { version, installedRelease, assetIdentity } = await readSdeVersion(db);
      return { version, installedRelease, assetIdentity };
    };
    const http = await identity();
    expect(http.assetIdentity).toBe('');
    mocks.getSdeManifest.mockResolvedValue(equivalent);
    expect((await refresh()).status).toBe('acknowledged');
    expect(await identity()).toEqual(http);

    await installFromZip(db);
    const first = await identity();
    await installFromZip(db);
    const second = await identity();
    expect(first).toEqual({ version: initial.build, installedRelease: 'zip', assetIdentity: expect.stringMatching(/^[0-9a-f]{12}$/) });
    expect(second).toEqual({ ...first, assetIdentity: expect.not.stringMatching(first.assetIdentity!) });
    await rollbackSde(db);
    expect(await identity()).toEqual(first);
    expect((await refresh()).status).toBe('reingested');
    expect((await identity()).assetIdentity).toBe('');
  });

  it('restores nothing when the installation is no longer the one that was confirmed', async () => {
    const db = harness.db as PostgresJsDb;
    await seedInstalled();
    const confirmed = (await meta(SDE_GENERATION))?.value;
    mocks.getSdeManifest.mockResolvedValue(changed);
    await refresh();
    await expect(rollbackSde(db, { confirmed })).rejects.toBeInstanceOf(SdeSuperseded);
    expect(await readSdeState(db)).toMatchObject({ installed: changed.release, status: 'current' });
    expect((await rollbackSde(db, { confirmed: (await meta(SDE_GENERATION))?.value })).installed).toBe(initial.release);
  });

  it('repairs an incomplete installation even when the available fingerprint is held', async () => {
    await seedInstalled();
    mocks.getSdeManifest.mockResolvedValue(changed);
    await refresh();
    await rollbackSde(harness.db as PostgresJsDb);
    expect((await refresh()).status).toBe('held');

    mocks.hasSdeData.mockResolvedValueOnce(false);
    expect((await refresh({ policy: 'if-incomplete' })).status).toBe('reingested');
    expect(await readSdeState(harness.db)).toMatchObject({ blocked: '', installed: changed.release });
    expect((await refresh()).status).toBe('up-to-date');
  });

  it('resumes automatic updates on different content after rollback', async () => {
    await seedInstalled();
    mocks.getSdeManifest.mockResolvedValue(changed);
    await refresh();
    await rollbackSde(harness.db as PostgresJsDb);
    mocks.getSdeManifest.mockResolvedValue(manifest('20261220T111834Z', 3857900, 'v3'));
    expect((await refresh()).status).toBe('reingested');
  });

  it('rolls derived writes back on failure and retries the same release without operator action', async () => {
    await seedInstalled();
    await recordSdeState(harness.db, { [SDE_META_KEY_TREE_HASH]: 'old' });
    mocks.getSdeManifest.mockResolvedValue(changed);
    mocks.runSdePipeline.mockImplementationOnce(async (tx: AnyPgDb) => {
      await recordSdeState(tx, { [SDE_META_KEY_TREE_HASH]: 'partial' });
      throw new Error('tree rebuild failed');
    });

    await expect(refresh()).rejects.toThrow('tree rebuild failed');
    expect(mocks.seed).not.toHaveBeenCalled();
    expect((await meta(SDE_META_KEY_TREE_HASH))?.value).toBe('old');
    expect(await readSdeState(harness.db)).toMatchObject({
      installed: initial.release, fingerprint: initial.fingerprint,
      status: 'failed', published: changed.release,
    });
    expect((await refresh()).status).toBe('reingested');
    expect(mocks.runSdePipeline).toHaveBeenCalledTimes(2);
    expect(await readSdeState(harness.db)).toMatchObject({ installed: changed.release, status: 'current' });
  });

  it('clears failure status when CCP withdraws an attempted release without downloading again', async () => {
    await seedInstalled();
    expect((await meta(SDE_STATUS_REVISION))?.value).toBe('2');
    mocks.hasSdeData.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    mocks.getSdeManifest.mockResolvedValueOnce(changed);
    await expect(refresh()).rejects.toThrow('Incomplete SDE import');
    expect((await meta(SDE_STATUS_REVISION))?.value).toBe('3');
    vi.clearAllMocks();

    expect((await refresh()).status).toBe('acknowledged');
    expect((await meta(SDE_STATUS_REVISION))?.value).toBe('4');
    expect(mocks.onPublishedChange).toHaveBeenCalledOnce();
    expect(mocks.downloadSdeJsonl).not.toHaveBeenCalled();
    expect(await readSdeState(harness.db)).toMatchObject({
      status: 'current', published: initial.release, installed: initial.release,
    });
  });

  it('replaces a pre-format fingerprint once even when the release has not changed', async () => {
    await seedInstalled();
    const versions = [...SDE_JSONL_NAMES].sort().map(name => [name, initial.tables[name].version]);
    const legacy = createHash('sha256').update(JSON.stringify(versions)).digest('hex');
    await recordSdeState(harness.db, { [SDE_META_KEY_FINGERPRINT]: legacy });
    expect((await refresh()).status).toBe('reingested');
    expect((await refresh()).status).toBe('up-to-date');
    expect(mocks.runSdePipeline).toHaveBeenCalledOnce();
  });

  it('forces a full import on demand even when every table matches', async () => {
    await seedInstalled();
    expect((await refresh({ policy: 'force' })).status).toBe('reingested');
    expect(mocks.runSdePipeline).toHaveBeenCalledOnce();
  });

  it('keeps a recovery ZIP unverified until an HTTP import establishes the fingerprint', async () => {
    await seedInstalled();
    await installFromZip(harness.db as PostgresJsDb);
    expect(mocks.getSdeManifest).not.toHaveBeenCalled();
    expect(mocks.downloadSdeJsonl).toHaveBeenCalledWith(null);
    expect(await readSdeState(harness.db)).toMatchObject({
      installed: 'zip', status: 'unverified', fingerprint: '',
    });
    expect((await refresh()).status).toBe('reingested');
    expect(mocks.runSdePipeline).toHaveBeenCalledTimes(2);
  });

  it('restarts from a fresh manifest after an expired URL and never publishes the abandoned release', async () => {
    mocks.getSdeManifest.mockResolvedValueOnce(initial).mockResolvedValueOnce(changed);
    mocks.downloadSdeJsonl.mockRejectedValueOnce(new ExpiredSdeRelease());
    await refresh();
    expect(mocks.getSdeManifest).toHaveBeenCalledTimes(2);
    expect(mocks.downloadSdeJsonl.mock.calls).toEqual([[initial], [changed]]);
    expect(mocks.runSdePipeline).toHaveBeenCalledOnce();
    expect(mocks.runSdePipeline.mock.calls[0]![1].types).toBe(changed.tables.types.url);
    expect(await readSdeState(harness.db)).toMatchObject({ published: changed.release, installed: changed.release });
  });

  it('reports CCP as unreachable when the replacement manifest is unavailable', async () => {
    await seedInstalled();
    mocks.getSdeManifest.mockResolvedValueOnce(changed).mockRejectedValueOnce(new SdeUnavailable());
    mocks.downloadSdeJsonl.mockRejectedValueOnce(new ExpiredSdeRelease());
    expect(await refresh()).toMatchObject({ status: 'remote-unreachable', storedVersion: initial.build });
    expect((await readSdeState(harness.db)).installed).toBe(initial.release);
    expect((await refresh()).status).toBe('acknowledged');
  });

  it('stops after a second expiry and leaves the previous installation intact', async () => {
    await seedInstalled();
    mocks.getSdeManifest.mockResolvedValue(changed);
    mocks.downloadSdeJsonl.mockRejectedValue(new ExpiredSdeRelease());
    await expect(refresh()).rejects.toBeInstanceOf(ExpiredSdeRelease);
    expect(mocks.getSdeManifest).toHaveBeenCalledTimes(2);
    expect(await readSdeState(harness.db)).toMatchObject({ installed: initial.release, status: 'failed' });
  });

  it('requires a manifest for initial import and keeps serving an installed build on an outage', async () => {
    mocks.getSdeManifest.mockRejectedValue(new SdeUnavailable());
    await expect(refresh()).rejects.toBeInstanceOf(SdeUnavailable);
    await seedInstalled();
    expect((await refresh()).status).toBe('remote-unreachable');
    expect(mocks.downloadSdeJsonl).not.toHaveBeenCalled();
    expect((await readSdeState(harness.db)).installed).toBe(initial.release);
  });

  it('allows the raw CI seed to omit derived rows and the full bootstrap to repair them later', async () => {
    mocks.runIngest.mockResolvedValue({ typesWritten: 10 });
    await refresh({ policy: 'seed', manifest: initial, force: true });
    expect(mocks.runIngest).toHaveBeenCalledOnce();
    expect(mocks.stationNames).not.toHaveBeenCalled();
    expect(mocks.runSdePipeline).not.toHaveBeenCalled();
    expect(mocks.hasSdeData).toHaveBeenLastCalledWith(expect.anything(), true);
    mocks.hasSdeData.mockResolvedValueOnce(false);
    expect((await refresh({ policy: 'if-incomplete' })).status).toBe('reingested');
    expect(mocks.runSdePipeline).toHaveBeenCalledOnce();
  });
});
