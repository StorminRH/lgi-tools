import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { SDE_META_KEY_TREE_HASH, SDE_META_KEY_VERSION } from '@/data/eve-data/constants';
import { ExpiredSdeRelease } from '@/data/eve-data/http-download';
import { parseSdeManifest, SdeUnavailable, type SdeManifest } from '@/data/eve-data/http-manifest';
import { eveDataMeta } from '@/data/eve-data/schema';
import { readSdeState, recordSdeState } from '@/data/eve-data/sde-state';
import { SDE_JSONL_NAMES } from '@/data/eve-data/sde-tables';
import { createDbTestHarness } from '@/db/__tests__/support/db-test-harness';
import type { AnyPgDb, PostgresJsDb } from '@/lib/db-types';
import { refreshSde, type RefreshOptions, type RefreshResult } from './sde-refresh';

const mocks = vi.hoisted(() => ({
  getSdeManifest: vi.fn(),
  downloadSdeJsonl: vi.fn(),
  hasSdeData: vi.fn(),
  runSdePipeline: vi.fn(),
  runIngest: vi.fn(),
  onPublishedChange: vi.fn(),
}));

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
vi.mock('./sde-pipeline', () => ({ runSdePipeline: mocks.runSdePipeline }));

const harness = await createDbTestHarness({
  schema: 'test_sde_refresh',
  tables: ['eve_data_meta'],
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

const initial = manifest('20261217T111834Z', 3857798, 'v1');
const changed = manifest('20261218T111834Z', 3857798, 'v2');
const equivalent = manifest('20261219T111834Z', 3857800, 'v1');

function refresh(options: RefreshOptions = {}): Promise<RefreshResult> {
  return refreshSde(harness.db as PostgresJsDb, { onPublishedChange: mocks.onPublishedChange, ...options });
}

async function meta(key: string) {
  const [row] = await harness.db.select().from(eveDataMeta).where(eq(eveDataMeta.key, key));
  return row;
}

async function seedInstalled() {
  await refresh({ manifest: initial });
  vi.clearAllMocks();
}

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
    mocks.runSdePipeline.mockResolvedValue({ ingest: { typesWritten: 10 } });
  });

  it('bootstraps an empty database, skips a repeat and repairs missing outputs on the same release', async () => {
    mocks.hasSdeData.mockResolvedValueOnce(false);
    expect((await refresh({ bootstrap: true })).status).toBe('reingested');
    expect((await refresh()).status).toBe('up-to-date');
    expect(mocks.runSdePipeline).toHaveBeenCalledOnce();
    expect(mocks.onPublishedChange).toHaveBeenCalledOnce();

    mocks.hasSdeData.mockResolvedValueOnce(false);
    expect((await refresh({ bootstrap: true })).status).toBe('reingested');
    expect(mocks.runSdePipeline).toHaveBeenCalledTimes(2);
    expect(mocks.getSdeManifest).toHaveBeenCalledTimes(3);
  });

  it('reimports a legacy installation before trusting a matching build', async () => {
    await recordSdeState(harness.db, { [SDE_META_KEY_VERSION]: initial.build });
    expect((await refresh({ bootstrap: true })).status).toBe('reingested');
    expect(await readSdeState(harness.db)).toMatchObject({
      build: initial.build, installed: initial.release, evaluated: initial.release,
      fingerprint: initial.fingerprint, status: 'current',
    });
    expect(mocks.downloadSdeJsonl).toHaveBeenCalledWith(initial);
  });

  it('acknowledges an equivalent release without touching the installed build, import time or caches', async () => {
    await seedInstalled();
    const before = await meta(SDE_META_KEY_VERSION);
    mocks.getSdeManifest.mockResolvedValue(equivalent);
    expect((await refresh()).status).toBe('acknowledged');
    expect((await refresh()).status).toBe('up-to-date');
    expect(await meta(SDE_META_KEY_VERSION)).toEqual(before);
    expect(await readSdeState(harness.db)).toMatchObject({
      installed: initial.release, evaluated: equivalent.release, latest: equivalent.build,
      published: equivalent.release, status: 'current',
    });
    expect(mocks.downloadSdeJsonl).not.toHaveBeenCalled();
    expect(mocks.onPublishedChange).not.toHaveBeenCalled();
  });

  it('leaves a changed table pending at bootstrap and fully imports it at the next check despite equal builds', async () => {
    await seedInstalled();
    mocks.getSdeManifest.mockResolvedValue(changed);
    expect((await refresh({ bootstrap: true })).status).toBe('deferred');
    expect(mocks.downloadSdeJsonl).not.toHaveBeenCalled();
    expect(await readSdeState(harness.db)).toMatchObject({
      installed: initial.release, evaluated: initial.release, status: 'pending', published: changed.release,
    });

    expect((await refresh()).status).toBe('reingested');
    expect(mocks.runSdePipeline).toHaveBeenCalledOnce();
    expect(Object.keys(mocks.runSdePipeline.mock.calls[0]![1])).toEqual(SDE_JSONL_NAMES);
    expect(await readSdeState(harness.db)).toMatchObject({
      installed: changed.release, fingerprint: changed.fingerprint, evaluated: changed.release, status: 'current',
    });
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
    expect((await meta(SDE_META_KEY_TREE_HASH))?.value).toBe('old');
    expect(await readSdeState(harness.db)).toMatchObject({
      installed: initial.release, fingerprint: initial.fingerprint, evaluated: initial.release,
      status: 'failed', published: changed.release,
    });
    expect((await refresh()).status).toBe('reingested');
    expect(mocks.runSdePipeline).toHaveBeenCalledTimes(2);
    expect(await readSdeState(harness.db)).toMatchObject({ installed: changed.release, status: 'current' });
  });

  it('clears failure status when CCP withdraws an attempted release without downloading again', async () => {
    await seedInstalled();
    mocks.hasSdeData.mockResolvedValueOnce(true).mockResolvedValueOnce(false);
    await expect(refresh({ manifest: changed })).rejects.toThrow('Incomplete SDE import');
    vi.clearAllMocks();

    expect((await refresh()).status).toBe('acknowledged');
    expect(mocks.onPublishedChange).toHaveBeenCalledOnce();
    expect(mocks.downloadSdeJsonl).not.toHaveBeenCalled();
    expect(await readSdeState(harness.db)).toMatchObject({
      status: 'current', published: initial.release, installed: initial.release, evaluated: initial.release,
    });
  });

  it('forces a full import on demand even when every table matches', async () => {
    await seedInstalled();
    expect((await refresh({ force: true })).status).toBe('reingested');
    expect(mocks.runSdePipeline).toHaveBeenCalledOnce();
  });

  it('keeps a recovery ZIP unverified until an HTTP import establishes the fingerprint', async () => {
    await seedInstalled();
    await refresh({ zip: true });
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
    expect(await readSdeState(harness.db)).toMatchObject({ evaluated: changed.release, installed: changed.release });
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
    await refresh({ rawOnly: true });
    expect(mocks.runIngest).toHaveBeenCalledOnce();
    expect(mocks.runSdePipeline).not.toHaveBeenCalled();
    expect(mocks.hasSdeData).toHaveBeenLastCalledWith(expect.anything(), true);
    mocks.hasSdeData.mockResolvedValueOnce(false);
    expect((await refresh({ bootstrap: true })).status).toBe('reingested');
    expect(mocks.runSdePipeline).toHaveBeenCalledOnce();
  });
});
