import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SdeUnavailable } from '@/data/eve-data/http-manifest';
import { hashSdeSeedSources, SDE_SEED_SOURCE_FILES, sdeSeedDumpFileName } from './sde-seed-cache';
import './ci-sde-seed';

const seed = vi.hoisted(() => ({
  main: vi.fn<() => Promise<void>>(),
  db: { execute: vi.fn() },
  load: vi.fn(),
  refresh: vi.fn(),
  matches: vi.fn(),
  exists: vi.fn(),
  files: vi.fn(),
  rename: vi.fn(),
  docker: vi.fn(),
}));

vi.mock('./load-env', () => ({}));
vi.mock('./script-runtime', () => ({
  createScriptClient: () => ({}),
  runScript: (main: () => Promise<void>) => seed.main.mockImplementation(main),
}));
vi.mock('@/lib/env', () => ({
  requireEnv: () => 'postgres://fixture@localhost/test',
  readEnv: () => undefined,
}));
vi.mock('drizzle-orm/postgres-js', () => ({ drizzle: () => seed.db }));
vi.mock('@/data/eve-data/http-manifest', () => ({
  getSdeManifest: seed.load, SdeUnavailable: class extends Error {},
}));
vi.mock('@/composition/pipelines/sde-refresh', () => ({ refreshSde: seed.refresh }));
vi.mock('./sde-ingest-io', () => ({ seedMatchesManifest: seed.matches }));
vi.mock('node:fs', () => ({
  existsSync: seed.exists, readdirSync: seed.files, statSync: () => ({ mtimeMs: 1 }),
}));
vi.mock('node:fs/promises', () => ({
  readFile: async (path: string) => path,
  unlink: async () => undefined,
  rename: seed.rename,
}));
vi.mock('node:child_process', () => ({
  execFile: (_file: string, args: string[], _options: unknown, done: (error: Error | null) => void) => {
    done(seed.docker(args) ?? null);
  },
}));

const manifest = { release: '20261217T111834Z', fingerprint: 'a'.repeat(64) };
const argv = process.argv;
beforeEach(() => {
  process.argv = ['node', 'ci-sde-seed.ts', '--cache-dir', '/cache'];
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  seed.load.mockResolvedValue(manifest);
  seed.exists.mockReturnValue(true);
  seed.matches.mockResolvedValue(true);
  seed.refresh.mockResolvedValue({ status: 'up-to-date', manifest });
});

afterEach(() => {
  process.argv = argv;
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

it('reuses the same manifest to evaluate a verified restore and skips writing a dump', async () => {
  await seed.main();
  expect(seed.load).toHaveBeenCalledOnce();
  expect(seed.docker).toHaveBeenCalledExactlyOnceWith(expect.arrayContaining(['pg_restore']));
  expect(seed.matches).toHaveBeenCalledWith(seed.db, manifest.fingerprint);
  expect(seed.refresh).toHaveBeenCalledExactlyOnceWith(seed.db, { policy: 'seed', manifest, force: false });
  expect(seed.rename).not.toHaveBeenCalled();
});

it.each(['missing', 'incomplete', 'broken'])('rebuilds a %s dump and saves the actual imported fingerprint', async mode => {
  if (mode === 'missing') seed.exists.mockReturnValueOnce(false);
  if (mode === 'incomplete') seed.matches.mockResolvedValueOnce(false);
  if (mode === 'broken') seed.docker.mockReturnValueOnce(new Error('restore failed'));
  const replacement = { release: '20261218T111834Z', fingerprint: 'b'.repeat(64) };
  seed.refresh.mockResolvedValueOnce({ status: 'reingested', manifest: replacement });
  await seed.main();
  expect(seed.refresh).toHaveBeenCalledExactlyOnceWith(seed.db, { policy: 'seed', manifest, force: true });
  expect(seed.docker).toHaveBeenLastCalledWith(expect.arrayContaining(['pg_dump']));
  expect(seed.rename).toHaveBeenCalledWith(
    expect.stringMatching(/\.dump\.tmp$/),
    expect.stringMatching(new RegExp(`^/cache/sde-${replacement.fingerprint}-[a-f0-9]{12}\\.dump$`)),
  );
});

it('does not write a dump when the seed failed', async () => {
  seed.refresh.mockResolvedValueOnce({ status: 'remote-unreachable', manifest: null });
  await expect(seed.main()).rejects.toThrow('Could not install');
  expect(seed.rename).not.toHaveBeenCalled();
});

const sourceHash = hashSdeSeedSources(Object.fromEntries(SDE_SEED_SOURCE_FILES.map(path => [path, path])));
const dump = sdeSeedDumpFileName(manifest.fingerprint, sourceHash);

function offline(...names: string[]) {
  seed.load.mockRejectedValueOnce(new SdeUnavailable());
  seed.files.mockReturnValue(names.map(name => ({ name, isFile: () => true })));
}

it('restores a source-matched seed offline and verifies its embedded fingerprint without a refresh', async () => {
  offline(dump + '.tmp', dump, 'sde-invalid-' + sourceHash + '.dump');
  await seed.main();
  expect(seed.load).toHaveBeenCalledOnce();
  expect(seed.docker).toHaveBeenCalledExactlyOnceWith(expect.arrayContaining(['pg_restore', '/sde-cache/' + dump]));
  expect(seed.matches).toHaveBeenCalledWith(seed.db, manifest.fingerprint);
  expect(seed.refresh).not.toHaveBeenCalled();
  expect(seed.rename).not.toHaveBeenCalled();
});

it.each(['wrong source', 'missing cache', 'forced', 'incomplete', 'broken'])(
  'fails offline with a %s seed instead of accepting unchecked data', async mode => {
    offline(mode === 'wrong source' ? sdeSeedDumpFileName(manifest.fingerprint, '000000000000') : dump);
    if (mode === 'missing cache') seed.exists.mockReturnValueOnce(false);
    if (mode === 'forced') process.argv.push('--force');
    if (mode === 'incomplete') seed.matches.mockResolvedValueOnce(false);
    if (mode === 'broken') seed.docker.mockReturnValueOnce(new Error('restore failed'));
    await expect(seed.main()).rejects.toThrow('no verified seed');
    if (mode !== 'incomplete' && mode !== 'broken') expect(seed.docker).not.toHaveBeenCalled();
    expect(seed.refresh).not.toHaveBeenCalled();
    expect(seed.rename).not.toHaveBeenCalled();
  },
);

it('does not hide an invalid manifest behind the offline fallback', async () => {
  seed.load.mockRejectedValueOnce(new Error('invalid manifest'));
  await expect(seed.main()).rejects.toThrow('invalid manifest');
  expect(seed.files).not.toHaveBeenCalled();
  expect(seed.docker).not.toHaveBeenCalled();
});
